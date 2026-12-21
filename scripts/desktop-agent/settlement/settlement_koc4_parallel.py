
import json, pathlib, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
PROFILE=None
COMPANY=None
YEAR=None
PERIOD=None
PLANTS={"2000":"2*", "7000":"7*"}
PRIORITY={
    "2000": (2,4,5,1,0,3,8,6,7),
    "7000": (1,5,0,8,2,4,3,6,7),
}
GROUPS=[(i,min(i+1,16)) for i in range(1,17,2)]+[(17,19)]
GRID="wnd[0]/usr/cntlGRID1/shellcont/shell/shellcont[1]/shell"
def need(ok, code):
    if not ok: raise RuntimeError(code)
def sig(s):
    i=s.Info
    return (str(i.SystemName).upper(),str(i.Client),str(i.User).upper())==(str(PROFILE['system']).upper(),str(PROFILE['client']),str(PROFILE['sapUser']).upper())
def items(x): return [x.Item(i) for i in range(x.Count)]
def app():
    import win32com.client
    return win32com.client.GetObject('SAPGUI').GetScriptingEngine
def sessions(c): return {str(s.Id):s for s in items(c.Sessions)}
def f(s,path): return s.FindById(path)
def ready(s,home=False):
    need(not s.Busy and s.Children.Count==1 and sig(s),'SESSION_NOT_READY')
    if home: need(str(s.Info.Transaction).upper() in ('SESSION_MANAGER','SMEN'),'NEW_SESSION_NOT_HOME')
def status(s):
    need(str(f(s,"wnd[0]/sbar").MessageType) not in ('E','A'),'KOC4_SAP_ERROR')
def batch(s,lo,hi):
    ready(s)
    begin=time.monotonic()
    prior=str(s.Info.Transaction).upper()
    need(prior in ('SESSION_MANAGER','SMEN','KOC4'),'SESSION_CHANGED')
    f(s,'wnd[0]/tbar[0]/okcd').Text='/nKOC4'
    f(s,'wnd[0]').SendVKey(0)
    need(str(s.Info.Transaction).upper()=='KOC4','KOC4_SCREEN')
    area=s.FindById("wnd[1]/usr/sub:SAPLSPO4:0300/ctxtSVALD-VALUE[0,21]",False)
    if area is not None:
        area.Text='SGG';f(s,"wnd[1]/tbar[0]/btn[0]").Press()
    ready(s)
    status(s)
    for control,value in {
      'ctxtRT_WERKS-LOW':PLANTS[COMPANY],'ctxtRT_AUART-LOW':f'PM{lo:02d}','ctxtRT_AUART-HIGH':f'PM{hi:02d}',
      'txtP_PERIOV':f'{PERIOD:02d}','txtP_PERIOB':f'{PERIOD:02d}','txtP_GJAHRV':str(YEAR),'txtP_GJAHRB':str(YEAR)
    }.items(): f(s,'wnd[0]/usr/'+control).Text=value
    f(s,'wnd[0]/tbar[1]/btn[8]').Press()
    ready(s)
    status(s)
    g=f(s,GRID)
    n,step=int(g.RowCount),int(g.VisibleRowCount)
    need(n==0 or step>0,'KOC4_GRID_NOT_VISIBLE')
    orders=[]
    for pos in range(0,n,max(step,1)):
        if n>step:
            g.FirstVisibleRow=pos
            first=int(g.FirstVisibleRow)
            need(first<=pos<first+step,'KOC4_PAGE_NOT_VISIBLE')
        for row in range(pos,min(pos+step,n)):
            v=str(g.GetCellValue(row,'AUFNR')).strip()
            if v:
                need(v.isascii() and v.isdigit() and len(v)<=12 and int(v)>0,'KOC4_INVALID_ORDER')
                orders.append(int(v))
    need(int(g.RowCount)==n and (n==0 or orders),'KOC4_GRID_INCOMPLETE')
    return {'batch':f'PM{lo:02d}-PM{hi:02d}','row_orders':len(orders),'seconds':round(time.monotonic()-begin,2),'orders':sorted(set(orders))}
def worker(sid,pick):
    a=app()
    found=[s for c in items(a.Connections) for key,s in sessions(c).items() if key==sid]
    need(len(found)==1,'EXACT_PILOT_SESSION_NOT_FOUND')
    s=found[0]; ready(s,True)
    for line in sys.stdin:
        ix=int(line.strip())
        need(0<=ix<len(GROUPS),'BAD_BATCH')
        print(json.dumps(batch(s,*GROUPS[ix])),flush=True)
def run(company, year, period, profile_path, main_session):
    scope(company,year,period,profile_path)
    a=app(); cs=items(a.Connections)
    need(len(cs)==1,'SAP_CONNECTION_AMBIGUOUS')
    c=cs[0]; old=sessions(c)
    need(len(old)==1,'SAP_EXISTING_SESSIONS_NOT_UNIQUE')
    seed=next(iter(old.values()))
    need(str(seed.Id)==main_session,'SAP_PRIMARY_SESSION_CHANGED')
    ready(seed,home=True)
    owned={}; workers=[]; fail=None; bundles=[]; readers=None; closed=set(); lanes={}
    try:
        for i in range(3):
            before=set(sessions(c))
            need(before==set(old)|set(owned),'CONCURRENT_SESSION_CHANGE')
            seed.CreateSession()
            until=time.monotonic()+8
            while time.monotonic()<until:
                seen=sessions(c)
                new=set(seen)-before
                if new: break
                time.sleep(.2)
            else: raise RuntimeError('SAP_NEW_SESSION_NOT_CREATED')
            need(len(new)==1 and before<=set(seen),'SAP_NEW_SESSION_AMBIGUOUS')
            sid=new.pop()
            s=seen[sid]
            owned[sid]=s
            ready(s,True)
        pending=list(PRIORITY[company])
        need(sorted(pending)==list(range(len(GROUPS))),'BATCH_PLAN_INVALID')
        begin=time.monotonic()
        workers=[subprocess.Popen([sys.executable,'-u',__file__,'--worker',sid,company,str(year),str(period),str(profile_path)],
                                  stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                                  text=True,bufsize=1,creationflags=subprocess.CREATE_NO_WINDOW) for sid in owned]
        readers=ThreadPoolExecutor(max_workers=3)
        active={}; closed=set(); lanes={i+1:[] for i in range(len(workers))}
        def dispatch(i):
            target=workers[i]
            ix=pending.pop(0)
            target.stdin.write(str(ix)+'\n')
            target.stdin.flush()
            active[i]=(ix,readers.submit(target.stdout.readline))
        for i in range(len(workers)): dispatch(i)
        deadline=begin+1100
        while active:
            if time.monotonic()>=deadline: raise RuntimeError('TIMEOUT')
            for i,(ix,future) in list(active.items()):
                if not future.done(): continue
                del active[i]
                raw=future.result()
                if not raw:
                    fail='BATCH_FAILED'
                else:
                    row=json.loads(raw)
                    lo,hi=GROUPS[ix]
                    need(row['batch']==f'PM{lo:02d}-PM{hi:02d}','BATCH_MISMATCH')
                    bundles.append(row); lanes[i+1].append(row['batch'])
                if pending and fail is None:
                    dispatch(i)
                else:
                    workers[i].stdin.close()
                    workers[i].wait(timeout=3)
                    sid=list(owned)[i]; s=owned[sid]
                    if not s.Busy and s.Children.Count==1 and sig(s) and str(s.Info.Transaction).upper() in ('SESSION_MANAGER','SMEN','KOC4'):
                        c.CloseSession(sid)
                        closed.add(sid)
            if active: time.sleep(.1)
        ready(seed,home=True)
        finish=time.monotonic()
    except Exception as e:
        fail=e.args[0] if type(e) is RuntimeError else type(e).__name__
        finish=time.monotonic()
    finally:
        for w in workers:
            if w.poll() is None: w.terminate()
        if readers is not None: readers.shutdown(wait=False)
        left=0
        for sid,s in owned.items():
            if sid in closed: continue
            try:
                # Do not close any pre-existing or busy SAP window. Don't answer unexpected dialogs.
                if s.Busy or s.Children.Count!=1: left+=1; continue
                need(sig(s) and str(s.Info.Transaction).upper() in ('SESSION_MANAGER','SMEN','KOC4'),'SESSION_CHANGED')
                c.CloseSession(sid)
            except Exception: left+=1
    unique={o for item in bundles for o in item.pop('orders')}
    result={'status':fail or ('OK' if len(bundles)==9 else 'INCOMPLETE'),'created':len(owned),'windows_left':left,'finished_batches':len(bundles),'unique_orders':len(unique),'parallel_seconds':round(finish-begin,2) if workers else None,'batches':sorted(bundles,key=lambda b:b['batch'])}
    result['lanes']=lanes
    result['early_close_count']=len(closed)
    result['orders']=sorted(unique)
    if set(sessions(c))!=set(old):
        result['status']='SAP_PARALLEL_SESSIONS_NOT_CLEAN'
    return result

def scope(company, year, period, profile_path):
    global COMPANY,YEAR,PERIOD,PROFILE
    need(company in PLANTS and type(year) is int and 2000<=year<=2099
         and type(period) is int and 1<=period<=16,'INVALID_KOC4_SCOPE')
    COMPANY,YEAR,PERIOD=company,year,period
    PROFILE=json.loads(pathlib.Path(profile_path).read_text(encoding='utf-8-sig'))

def validate_result(result):
    need(result['status']=='OK' and result['created']==3 and result['windows_left']==0
         and result['finished_batches']==len(GROUPS),'KOC4_PARALLEL_INCOMPLETE')
    expected={f'PM{lo:02d}-PM{hi:02d}' for lo,hi in GROUPS}
    batches=[row['batch'] for row in result['batches']]
    need(len(batches)==len(expected) and set(batches)==expected,'KOC4_BATCH_SET_MISMATCH')
    orders=result['orders']
    need(len(orders)==result['unique_orders']==len(set(orders)) and all(type(o) is int and 0<o<10**12 for o in orders),
         'KOC4_ORDER_SET_INVALID')
    return [str(o).zfill(12) for o in orders]

if __name__=='__main__':
    try:
        if len(sys.argv)==7 and sys.argv[1]=='--worker':
            scope(sys.argv[3],int(sys.argv[4]),int(sys.argv[5]),sys.argv[6])
            worker(sys.argv[2],None)
        else: raise RuntimeError('EXPLICIT_READONLY_MODE_REQUIRED')
    except Exception as e:
        print('STOP '+(str(e) if type(e) is RuntimeError else type(e).__name__),file=sys.stderr)
        sys.exit(1)
