"""Two dedicated SAP GUI sessions for the read-only HPP CKM3N stage."""
import concurrent.futures as cf
import csv, json, os, pathlib, re, subprocess, sys, time

def need(ok, code):
    if not ok:
        raise RuntimeError(code)

def read_queue(batch):
    batch = pathlib.Path(batch).resolve(strict=True)
    root = batch.parent
    need(batch.name == 'CKM3N_LIST.tsv' and 0 < batch.stat().st_size <= 2_000_000, 'HPP_BATCH_SCOPE')
    entries = []
    pairs, targets = set(), set()
    for line in batch.read_text(encoding='utf-16').splitlines():
        cols = line.split('\t')
        need(len(cols) == 3, 'HPP_BATCH_COLUMNS')
        material, plant, raw = cols
        need(re.fullmatch(r'[A-Za-z0-9_-]{1,40}', material) and re.fullmatch(r'7[0-9]{3}', plant), 'HPP_BATCH_KEY')
        target = pathlib.Path(raw)
        expected = root / f'CKM3N_{plant}_{material}.tsv'
        need(target.is_absolute() and target == expected and not target.exists() and not target.is_symlink(), 'HPP_BATCH_TARGET')
        for suffix in ('.view.log','.columns.log'):
            side = pathlib.Path(str(target)+suffix)
            need(not side.exists() and not side.is_symlink(), 'HPP_BATCH_TARGET')
        key = (material.upper(), plant)
        need(key not in pairs and target not in targets, 'HPP_BATCH_DUPLICATE')
        pairs.add(key)
        targets.add(target)
        entries.append((material, plant, target))
    need(0 < len(entries) <= 1000, 'HPP_BATCH_COUNT')
    return root, entries

def P(args, **kw):
    host = pathlib.Path(os.environ['SystemRoot'])/'System32'/'cscript.exe'
    worker = pathlib.Path(__file__).resolve().with_name('CKM3N_Worker.vbs')
    return subprocess.Popen([str(host),'//nologo',str(worker),*args],creationflags=subprocess.CREATE_NO_WINDOW,cwd=OUT,**kw)

def matched(s):
 i=s.Info
 return (str(i.SystemName).upper(),str(i.Client),str(i.User).upper())==(str(profile['system']).upper(),str(profile['client']),str(profile['sapUser']).upper())
def home(s): return str(s.Info.Transaction).upper() in ('SMEN','SESSION_MANAGER')
def price(f):
 with f.open(encoding='utf-16',newline='') as stream:
  data=list(csv.DictReader(stream,delimiter='\t'))
 end=[r for r in data if r['Category'].strip().casefold()=='ending inventory']
 need(len(end)==1 and end[0]['Currency'].strip() == 'IDR','ENDING_INVENTORY_MISSING')
 raw=end[0]['Price'].strip().replace(' ','').replace('\xa0','')
 need(re.fullmatch(r'[0-9.,\-]+',raw),'PRICE_INVALID')
 # Both reads use the same SAP locale; compare the exact displayed numeric string and currency.
 return (raw,end[0]['Currency'].strip().upper())
def wait_idle(s, stage):
 until=time.monotonic()+12
 while s.Busy:
  need(time.monotonic()<until,'SAP_READY_TIMEOUT:'+stage)
  time.sleep(.15)
 need(s.Children.Count==1 and matched(s),'SAP_NOT_READY:'+stage)
def suite(label,n):
 from win32com.client import GetObject
 app=GetObject('SAPGUI').GetScriptingEngine
 conns=list(app.Connections)
 need(len(conns)==1,'SAP_CONNECTION_AMBIGUOUS')
 c=conns[0]
 current=lambda:{str(s.Id):s for s in c.Sessions}
 old=current()
 need(len(old)==1,'SAP_EXISTING_SESSIONS_NOT_UNIQUE')
 seed=next(iter(old.values()))
 need(not seed.Busy and seed.Children.Count==1 and matched(seed) and str(seed.Info.Transaction).upper() in ('COOIS','SMEN','SESSION_MANAGER'),'SAP_PRIMARY_NOT_READY')
 dest=OUT/label
 dest.mkdir()
 assigned={}; closed=set(); workers={}; executor=cf.ThreadPoolExecutor(max_workers=n)
 start=time.monotonic()
 workStart=None
 output={}; lanes={}; reason=None
 try:
  for i in range(n):
   before=set(current())
   need(before==set(old)|set(assigned),'SAP_CONCURRENT_SESSION_CHANGE')
   wait_idle(seed,'CREATE_SESSION')
   seed.CreateSession()
   until=time.monotonic()+12
   while True:
    after=current()
    diff=set(after)-before
    if diff: break
    need(time.monotonic()<until,'SAP_CREATE_SESSION_TIMEOUT')
    time.sleep(.15)
   need(len(diff)==1 and before<=set(after),'SAP_NEW_SESSION_AMBIGUOUS')
   sid=next(iter(diff)); assigned[sid]=after[sid]
   wait_idle(after[sid],'NEW_SESSION')
   need(home(after[sid]),'SAP_NEW_SESSION_UNVERIFIED')
  sids=list(assigned)
  ready={}
  for i,sid in enumerate(sids):
   workers[i]=P(['--bench-session',sid,str(period),str(year)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,encoding='ascii',errors='replace',bufsize=1)
   ready[i]=executor.submit(workers[i].stdout.readline)
   lanes[i]=0
  for i,res in ready.items(): need(res.result(timeout=65).strip()=='BENCH_READY','WORKER_START_FAILED')
  active={}
  pending=iter(enumerate(items))
  workStart=time.monotonic()
  def dispatch(i):
   arg=next(pending,None)
   if arg is None: return False
   idx,(material,plant,filename)=arg
   w=workers[i]
   w.stdin.write(f'{material}\t{plant}\t{filename.name}\n'); w.stdin.flush()
   active[executor.submit(w.stdout.readline)]=(i,idx,filename)
   return True
  for i in workers: dispatch(i)
  deadline=workStart+1050
  while active:
   done,_=cf.wait(active,timeout=max(.1,min(10,deadline-time.monotonic())),return_when=cf.FIRST_COMPLETED)
   need(done or time.monotonic()<deadline,'HPP_BENCH_TIMEOUT')
   accepted=[]
   for f in done:
    i,idx,p=active.pop(f)
    result=f.result().strip()
    code=result[13:] if re.fullmatch(r'BENCH_FAILED SAP_[A-Z0-9_:]+',result) else 'CKM3N_CAPTURE_FAILED'
    need(result=='BENCH_DONE',code)
    output[idx]=price(p);lanes[i]+=1
    accepted.append(i)
   for i in accepted:
    if not dispatch(i):
     w=workers[i];w.stdin.close();w.wait(timeout=8)
     sid=sids[i];s=assigned[sid]
     need(not s.Busy and s.Children.Count==1 and matched(s) and str(s.Info.Transaction).upper()=='CKM3N','SAP_CLOSE_UNVERIFIED')
     c.CloseSession(sid);closed.add(sid)
    if len(output)%15==0: print(json.dumps({'phase':label,'finished':len(output),'scope':len(items)}),flush=True)
  need(len(output)==len(items),'HPP_PARTIAL_RESULT')
 except Exception as e:
  reason=e.args[0] if type(e) is RuntimeError else type(e).__name__
 finally:
  for w in workers.values():
   if w.stdin and not w.stdin.closed: w.stdin.close()
  drain_until=time.monotonic()+75
  while any(w.poll() is None for w in workers.values()) and time.monotonic()<drain_until:
   time.sleep(.15)
  pending_sids={sid for i,sid in enumerate(assigned) if i in workers and workers[i].poll() is None}
  executor.shutdown(wait=False)
  for sid,s in assigned.items():
   if sid in closed or sid in pending_sids: continue
   try:
    if not s.Busy and s.Children.Count==1 and matched(s) and (home(s) or str(s.Info.Transaction).upper()=='CKM3N'):
     c.CloseSession(sid);closed.add(sid)
   except Exception: pass
  all_closed=False
  try: all_closed=(len(closed)==len(assigned) and set(current())==set(old))
  except Exception: pass
  print(json.dumps({'phase':label,'status':reason or 'OK','total_seconds':round(time.monotonic()-start,2),'ckm_seconds':round(time.monotonic()-workStart,2) if workStart else None,'size':len(items),'finished':len(output),'by_session':list(lanes.values()),'all_closed':all_closed}),flush=True)
 need(not reason and all_closed,'BENCH_PHASE_INCOMPLETE')
 return output


def main(argv):
    global OUT, items, period, year, profile
    need(len(argv) == 5, 'HPP_PARALLEL_ARGS')
    OUT, items = read_queue(argv[1])
    period, year = int(argv[2]), int(argv[3])
    need(1 <= period <= 12 and 2000 <= year <= 2100, 'HPP_PARALLEL_PERIOD')
    profile = json.loads(pathlib.Path(argv[4]).read_text(encoding='utf-8-sig'))
    suite('dual', 2)
    return 0

if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv))
    except Exception as exc:
        code = str(exc)
        print(code if re.fullmatch(r'[A-Z0-9_:]+', code) else 'HPP_PARALLEL_FAILED', file=sys.stderr)
        sys.exit(1)