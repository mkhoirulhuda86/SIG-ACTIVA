import json, pathlib, re, subprocess, sys, time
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
KOC4_NO_DATA = "no data could be selected in controlling area sgg"
SELECTION = "wnd[0]/usr/ctxtRT_WERKS-LOW"
def error_code(exc):
    code=str(exc) if isinstance(exc,RuntimeError) else type(exc).__name__.upper()
    return code if re.fullmatch(r'[A-Z][A-Z0-9_]{1,75}',code) else 'KOC4_SAP_CALL_FAILED'
def wait_idle(s, stage, timeout=12):
    until=time.monotonic()+timeout
    while s.Busy:
        need(time.monotonic()<until, 'KOC4_BUSY_'+stage)
        time.sleep(.15)
def selection(s, stage, timeout=12):
    until=time.monotonic()+timeout
    while True:
        wait_idle(s,stage,timeout=max(0,until-time.monotonic()))
        ready(s)
        status(s)
        if s.FindById(SELECTION,False) is not None: return
        need(time.monotonic()<until,'KOC4_SELECTION_'+stage)
        time.sleep(.15)
def dialog_fields(modal):
    fields=[]
    pending=items(modal.Children)
    seen=0
    while pending:
        node=pending.pop()
        seen+=1
        need(seen<=64,'KOC4_DIALOG_UNRECOGNIZED')
        kind=str(node.Type)
        if kind in ('GuiLabel','GuiTextField','GuiCTextField','GuiTextedit'):
            need(kind=='GuiLabel' or not bool(node.Changeable),'KOC4_DIALOG_UNRECOGNIZED')
            content=' '.join(str(node.Text).split()).casefold()
            if content: fields.append(content)
        if kind in ('GuiUserArea','GuiToolbar','GuiSimpleContainer','GuiScrollContainer'):
            pending.extend(items(node.Children))
    return fields
def report_result(s):
    """An empty grid or this exact non-editable Information popup is empty."""
    until=time.monotonic()+15
    while True:
        wait_idle(s,'AFTER_EXECUTE',timeout=max(0,until-time.monotonic()))
        need(sig(s) and str(s.Info.Transaction).upper()=='KOC4','KOC4_REPORT_SCOPE')
        count=s.Children.Count
        if count>1:
            need(count==2,'KOC4_DIALOG_UNRECOGNIZED')
            modal=s.FindById('wnd[1]',False)
            need(modal is not None and str(modal.Type)=='GuiModalWindow'
                 and str(modal.Text).strip().casefold()=='information'
                 and dialog_fields(modal)==[KOC4_NO_DATA],'KOC4_DIALOG_UNRECOGNIZED')
            button=s.FindById('wnd[1]/tbar[0]/btn[0]',False)
            need(button is not None and str(button.Type)=='GuiButton'
                 and not s.Busy and s.Children.Count==2,'KOC4_NO_DATA_CONFIRM_UNVERIFIED')
            button.Press()
            selection(s,'AFTER_NO_DATA')
            return None
        need(count==1,'SESSION_NOT_READY')
        status(s)
        grid=s.FindById(GRID,False)
        if grid is not None: return grid
        need(time.monotonic()<until,'KOC4_RESULT_GRID_MISSING')
        time.sleep(.15)
def ready(s,home=False):
    need(not s.Busy and s.Children.Count==1 and sig(s),'SESSION_NOT_READY')
    if home: need(str(s.Info.Transaction).upper() in ('SESSION_MANAGER','SMEN'),'NEW_SESSION_NOT_HOME')
def status(s):
    need(str(f(s,"wnd[0]/sbar").MessageType) not in ('E','A'),'KOC4_SAP_ERROR')
MATERIAL_BUTTON = "wnd[0]/usr/btn%_RT_MATNR_%_APP_%-VALU_PUSH"
MATERIAL_LOW = "wnd[0]/usr/ctxtRT_MATNR-LOW"
MATERIAL_HIGH = "wnd[0]/usr/ctxtRT_MATNR-HIGH"
MATERIAL_TABS = {
    'SIVA': (3010,'tblSAPLALDBSINGLE', ('RSCSEL-SLOW_I',)),
    'INTL': (3020,'tblSAPLALDBINTERVAL', ('RSCSEL-ILOW_I','RSCSEL-IHIGH_I')),
    'NOSV': (3030,'tblSAPLALDBSINGLE_E', ('RSCSEL-SLOW_E',)),
    'NOINT': (3040,'tblSAPLALDBINTERVAL_E', ('RSCSEL-ILOW_E','RSCSEL-IHIGH_E')),
}
def material_modal(s):
    wait_idle(s,'MATERIAL_DIALOG')
    m=s.FindById('wnd[1]',False)
    need(s.Children.Count==2 and sig(s) and str(s.Info.Transaction).upper()=='KOC4'
         and m is not None and str(m.Type)=='GuiModalWindow'
         and str(m.Text).strip().casefold()=='multiple selection for material number',
         'KOC4_MATERIAL_DIALOG_UNVERIFIED')
def material_action(s, number, label):
    material_modal(s)
    b=f(s,f'wnd[1]/tbar[0]/btn[{number}]')
    tool=' '.join(str(b.Tooltip).split()).split(' (',1)[0].casefold()
    need(str(b.Type)=='GuiButton' and tool==label,'KOC4_MATERIAL_BUTTON_UNVERIFIED')
    b.Press()
def open_material(s):
    selection(s,'MATERIAL_OPEN')
    b=f(s,MATERIAL_BUTTON)
    need(str(b.Type)=='GuiButton','KOC4_MATERIAL_BUTTON_UNVERIFIED')
    b.Press()
    material_modal(s)
def material_value(s, tab, screen, table, columns):
    material_modal(s)
    base=f'wnd[1]/usr/tabsTAB_STRIP/tabp{tab}'
    target=f(s,base)
    need(str(target.Type)=='GuiTab','KOC4_MATERIAL_TAB_UNVERIFIED')
    target.Select()
    material_modal(s)
    path=f'{base}/ssubSCREEN_HEADER:SAPLALDB:{screen}/{table}'
    position=0
    pages=0
    while True:
        g=f(s,path)
        need(str(g.Type)=='GuiTableControl','KOC4_MATERIAL_TABLE_UNVERIFIED')
        g.VerticalScrollbar.Position=position
        material_modal(s)
        g=f(s,path)
        top=int(g.VerticalScrollbar.Position)
        maximum,step=int(g.VerticalScrollbar.Maximum),int(g.VisibleRowCount)
        need(top==position and 0<=maximum<=1000 and 0<step<=100,
             'KOC4_MATERIAL_PAGE_UNVERIFIED')
        fields=[x for x in items(g.Children) if str(x.Type)=='GuiCTextField']
        need({str(x.Name) for x in fields}==set(columns),'KOC4_MATERIAL_FIELD_UNVERIFIED')
        for field in fields:
            if str(field.Text).strip(): return field
        if top==maximum: return None
        position=min(maximum,top+step)
        pages+=1
        need(pages<=130,'KOC4_MATERIAL_PAGE_UNVERIFIED')
def scan_material(s, clear):
    for tab,(screen,table,columns) in MATERIAL_TABS.items():
        for attempt in range(65):
            field=material_value(s,tab,screen,table,columns)
            if field is None: break
            need(clear and bool(field.Changeable),'KOC4_MATERIAL_FILTER_NOT_EMPTY')
            need(attempt<64,'KOC4_MATERIAL_FILTER_LIMIT')
            field.Text=''
            need(not str(field.Text).strip(),'KOC4_MATERIAL_FILTER_NOT_EMPTY')
            # Check entries before reading another page: ALDB compacts rows after edits.
            material_action(s,0,'check entries')
def verify_material_main(s):
    selection(s,'MATERIAL_VERIFY')
    for path in (MATERIAL_LOW,MATERIAL_HIGH):
        field=f(s,path)
        need(str(field.Type)=='GuiCTextField' and not str(field.Text).strip(),
             'KOC4_MATERIAL_FILTER_NOT_EMPTY')
def clear_material_filter(s):
    # Clear all four tabs (include/exclude singles/ranges), not just the main fields.
    open_material(s)
    scan_material(s,True)
    material_action(s,8,'copy')
    verify_material_main(s)
    # Re-open and verify persisted input; Copy the unchanged empty selection.
    open_material(s)
    scan_material(s,False)
    material_action(s,8,'copy')
    verify_material_main(s)
def batch(s,lo,hi):
    wait_idle(s,'BEFORE_START')
    ready(s)
    begin=time.monotonic()
    prior=str(s.Info.Transaction).upper()
    need(prior in ('SESSION_MANAGER','SMEN','KOC4'),'SESSION_CHANGED')
    f(s,'wnd[0]/tbar[0]/okcd').Text='/nKOC4'
    f(s,'wnd[0]').SendVKey(0)
    wait_idle(s,'AFTER_START')
    need(str(s.Info.Transaction).upper()=='KOC4','KOC4_SCREEN')
    area=s.FindById("wnd[1]/usr/sub:SAPLSPO4:0300/ctxtSVALD-VALUE[0,21]",False)
    if area is not None:
        area.Text='SGG';f(s,"wnd[1]/tbar[0]/btn[0]").Press()
    selection(s,'BEFORE_INPUT')
    clear_material_filter(s)
    for control,value in {
      'ctxtRT_WERKS-LOW':PLANTS[COMPANY],'ctxtRT_AUART-LOW':f'PM{lo:02d}','ctxtRT_AUART-HIGH':f'PM{hi:02d}',
      'txtP_PERIOV':f'{PERIOD:02d}','txtP_PERIOB':f'{PERIOD:02d}','txtP_GJAHRV':str(YEAR),'txtP_GJAHRB':str(YEAR)
    }.items():
        wait_idle(s,'WRITE_INPUT')
        ready(s)
        f(s,'wnd[0]/usr/'+control).Text=value
    verify_material_main(s)
    wait_idle(s,'BEFORE_EXECUTE')
    ready(s)
    f(s,'wnd[0]/tbar[1]/btn[8]').Press()
    g=report_result(s)
    batch_id=f'PM{lo:02d}-PM{hi:02d}'
    if g is None:
        return {'batch':batch_id,'row_orders':0,'empty_evidence':'KOC4_NO_DATA_DIALOG',
                'seconds':round(time.monotonic()-begin,2),'orders':[]}
    n,step=int(g.RowCount),int(g.VisibleRowCount)
    need(n==0 or step>0,'KOC4_GRID_NOT_VISIBLE')
    orders=[]
    for pos in range(0,n,max(step,1)):
        wait_idle(s,'READ_GRID')
        ready(s)
        if n>step:
            g.FirstVisibleRow=pos
            wait_idle(s,'PAGE_GRID')
            ready(s)
            first=int(g.FirstVisibleRow)
            need(first<=pos<first+step,'KOC4_PAGE_NOT_VISIBLE')
        for row in range(pos,min(pos+step,n)):
            v=str(g.GetCellValue(row,'AUFNR')).strip()
            if v:
                need(v.isascii() and v.isdigit() and len(v)<=12 and int(v)>0,'KOC4_INVALID_ORDER')
                orders.append(int(v))
    need(int(g.RowCount)==n and (n==0 or orders),'KOC4_GRID_INCOMPLETE')
    return {'batch':batch_id,'row_orders':len(orders),
            'empty_evidence':'KOC4_EMPTY_GRID' if n==0 else None,
            'seconds':round(time.monotonic()-begin,2),'orders':sorted(set(orders))}
def worker(sid,pick):
    a=app()
    found=[s for c in items(a.Connections) for key,s in sessions(c).items() if key==sid]
    need(len(found)==1,'EXACT_PILOT_SESSION_NOT_FOUND')
    s=found[0]; ready(s,True)
    for line in sys.stdin:
        ix=int(line.strip())
        need(0<=ix<len(GROUPS),'BAD_BATCH')
        lo,hi=GROUPS[ix]
        try:
            result=batch(s,lo,hi)
        except Exception as exc:
            print(json.dumps({'batch':f'PM{lo:02d}-PM{hi:02d}','error':error_code(exc)}),flush=True)
            return
        print(json.dumps(result),flush=True)
HOME_TRANSACTIONS=('SESSION_MANAGER','SMEN')
def settlement_source(profile_path):
    """Read-only selection. Return whether reuse of the source is authorized.

    SAP GUI can return no ActiveSession while its windows are in the background.
    With more than one session and no verified active window, select an idle
    matching source solely for CreateSession, never as an existing executor.
    """
    global PROFILE
    PROFILE=json.loads(pathlib.Path(profile_path).read_text(encoding='utf-8-sig'))
    engine=app()
    cs=items(engine.Connections)
    need(len(cs)==1,'SAP_CONNECTION_AMBIGUOUS')
    c=cs[0]; existing=sessions(c)
    need(bool(existing),'SAP_NO_SESSION')
    if len(existing)==1:
        source=next(iter(existing.values()))
        ready(source)
        return engine,c,source,True

    # ActiveSession is the SAP topmost-session property, and can be None.
    try:
        active=engine.ActiveSession
    except Exception:
        active=None
    if active is not None:
        try:
            selected=str(active.Id)
        except Exception as exc:
            raise RuntimeError('SAP_ACTIVE_SESSION_UNVERIFIED') from exc
        need(selected in existing,'SAP_ACTIVE_SESSION_UNVERIFIED')
        source=existing[selected]
        ready(source)
        return engine,c,source,True

    # Read-only IsActive is the alternative documented by SAP. A busy or
    # inaccessible session makes the activity inventory incomplete. Never
    # reuse any window unless the active identity is unambiguous.
    flags={}; candidates=[]
    for sid,s in existing.items():
        try:
            if s.Busy:
                continue
            flags[sid]=bool(s.IsActive)
        except Exception:
            pass
        try:
            ready(s)
            candidates.append((str(s.Info.Transaction).upper() not in HOME_TRANSACTIONS,sid,s))
        except Exception:
            continue
    active_ids=[sid for sid,flag in flags.items() if flag]
    need(set(sessions(c))==set(existing),'CONCURRENT_SESSION_CHANGE')
    if len(flags)==len(existing) and len(active_ids)==1:
        source=existing[active_ids[0]]
        ready(source)
        return engine,c,source,True

    # Background/no unique active session: creating a new window on the one
    # verified connection is safe without choosing an old user window for work.
    # Prefer an idle home source, then a stable session ID, and reverify it
    # immediately before CreateSession. No navigation/close on this source.
    need(bool(candidates),'SESSION_NOT_READY')
    source=min(candidates,key=lambda item:item[:2])[2]
    ready(source)
    return engine,c,source,False

class SessionCreationRefused(RuntimeError):
    """Explicit refusal, unchanged session inventory and verified idle source."""

def create_verified_session(c, source, *, home_required, timeout=12, shared_wait=False):
    # CreateSession is the only action on an occupied original session.
    # Never send /n, press buttons, or close an original user window.
    before=set(sessions(c))
    wait_idle(source,'CREATE_SESSION',timeout=timeout)
    ready(source,home_required)
    need(before==set(sessions(c)) and str(source.Id) in before,'CONCURRENT_SESSION_CHANGE')
    rejected=False
    try:
        source.CreateSession()
    except Exception:
        # A COM error alone does not prove that no session was opened.
        # Observe the inventory for the same bounded creation window.
        rejected=True
    until=time.monotonic()+timeout
    while time.monotonic()<until:
        seen=sessions(c); new=set(seen)-before
        need(before<=set(seen),'CONCURRENT_SESSION_CHANGE')
        if new:
            need(not rejected and len(new)==1,'SAP_NEW_SESSION_AMBIGUOUS')
            return seen[new.pop()]
        time.sleep(.2)
    # Only a definite rejection with no new/removed sessions and no modal
    # permits reduced parallelism. A quiet timeout is an unknown outcome.
    if rejected:
        need(set(sessions(c))==before,'CONCURRENT_SESSION_CHANGE')
        ready(source,home_required)
        raise SessionCreationRefused('SAP_CREATE_SESSION_REJECTED')
    if shared_wait:
        # A read-only shared runner may wait for a later poll, but never
        # claim work or reuse another window after a silent creation timeout.
        need(set(sessions(c))==before,'CONCURRENT_SESSION_CHANGE')
        ready(source,home_required)
        raise RuntimeError('SAP_NEW_SESSION_WAIT')
    raise RuntimeError('SAP_NEW_SESSION_NOT_CREATED')

def acquire_settlement_session(profile_path, *, wait_seconds=30, creation_timeout=12, shared_wait=False):
    """Use a free home session or create an isolated primary without navigation."""
    deadline=time.monotonic()+wait_seconds
    while True:
        try:
            engine,c,source,reuse_allowed=settlement_source(profile_path)
            break
        except RuntimeError as exc:
            # Only readiness can become ready with time. Identity or ambiguity
            # requires no SAP actions and is held before posting.
            if str(exc)!='SESSION_NOT_READY' or time.monotonic()>=deadline:
                raise
            time.sleep(.25)
    if reuse_allowed and str(source.Info.Transaction).upper() in HOME_TRANSACTIONS:
        return engine,c,source,False
    # Preserve the already-piloted Settlement path and its default timing.
    primary=(create_verified_session(c,source,home_required=False,timeout=creation_timeout,shared_wait=shared_wait)
             if shared_wait or creation_timeout!=12 else
             create_verified_session(c,source,home_required=False))
    try:
        wait_idle(primary,'NEW_PRIMARY')
        ready(primary,True)
    except Exception:
        close_owned_session(c,primary,home_only=True)
        raise
    return engine,c,primary,True

def close_owned_session(c,s,*,home_only=False):
    """Close only a caller-owned, idle, same-profile, recognized session."""
    try:
        allowed=HOME_TRANSACTIONS if home_only else (*HOME_TRANSACTIONS,'KOC4')
        if not s.Busy and s.Children.Count==1 and sig(s) and str(s.Info.Transaction).upper() in allowed:
            sid=str(s.Id)
            if sid in sessions(c):
                c.CloseSession(sid)
                # CloseSession is asynchronous on some GUI versions.
                # Verify removal without retrying the close action.
                until=time.monotonic()+3
                while sid in sessions(c) and time.monotonic()<until:
                    time.sleep(.1)
            return sid not in sessions(c)
    except Exception:
        pass
    return False

def primary_return_home(s):
    wait_idle(s,'PRIMARY_RETURN')
    ready(s)
    current=str(s.Info.Transaction).upper()
    if current not in HOME_TRANSACTIONS:
        need(current=='KOC4','SAP_PRIMARY_SESSION_CHANGED')
        command=f(s,'wnd[0]/tbar[0]/okcd')
        need(not str(command.Text).strip(),'SAP_COMMAND_FIELD_IN_USE')
        command.Text='/n'
        f(s,'wnd[0]').SendVKey(0)
        wait_idle(s,'PRIMARY_HOME')
    ready(s,True)

def run(company, year, period, profile_path, main_session, *, expected_existing_ids=None):
    scope(company,year,period,profile_path)
    a=app(); cs=items(a.Connections)
    need(len(cs)==1,'SAP_CONNECTION_AMBIGUOUS')
    c=cs[0]; old=sessions(c)
    need(main_session in old,'SAP_PRIMARY_SESSION_CHANGED')
    if expected_existing_ids is not None:
        need(set(old)==set(expected_existing_ids),'CONCURRENT_SESSION_CHANGE')
    seed=old[main_session]
    ready(seed,home=True)
    owned={}; workers=[]; worker_sids=[]; fail=None; failures=[]; bundles=[]; readers=None; closed=set(); close_attempted=set(); lanes={}
    begin=None
    try:
        # Up to three executors: primary plus available additional lanes.
        # Only a confirmed session creation refusal permits fewer lanes.
        for i in range(2):
            need(set(sessions(c))==set(old)|set(owned),'CONCURRENT_SESSION_CHANGE')
            try:
                child=create_verified_session(c,seed,home_required=True)
            except SessionCreationRefused:
                break
            sid=str(child.Id)
            owned[sid]=child
            wait_idle(child,'NEW_SESSION')
            ready(child,True)
        pending=list(PRIORITY[company])
        need(sorted(pending)==list(range(len(GROUPS))),'BATCH_PLAN_INVALID')
        begin=time.monotonic()
        worker_sids=[main_session,*owned]
        for sid in worker_sids:
            workers.append(subprocess.Popen([sys.executable,'-u',__file__,'--worker',sid,company,str(year),str(period),str(profile_path)],
                                  stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                                  text=True,bufsize=1,creationflags=subprocess.CREATE_NO_WINDOW))
        readers=ThreadPoolExecutor(max_workers=len(workers))
        active={}; closed=set(); lanes={i+1:[] for i in range(len(workers))}
        def dispatch(i):
            target=workers[i]
            ix=pending.pop(0)
            target.stdin.write(str(ix)+'\n')
            target.stdin.flush()
            active[i]=(ix,readers.submit(target.stdout.readline))
        for i in range(len(workers)): dispatch(i)
        deadline=begin+1100*((3+len(workers)-1)//len(workers))
        while active:
            if time.monotonic()>=deadline: raise RuntimeError('TIMEOUT')
            for i,(ix,future) in list(active.items()):
                if not future.done(): continue
                del active[i]
                raw=future.result()
                lo,hi=GROUPS[ix]
                expected=f'PM{lo:02d}-PM{hi:02d}'
                row=json.loads(raw) if raw else {'batch':expected,'error':'KOC4_WORKER_NO_RESPONSE'}
                need(row['batch']==expected,'BATCH_MISMATCH')
                if 'error' in row:
                    code=str(row['error'])
                    need(re.fullmatch(r'[A-Z][A-Z0-9_]{1,75}',code),'KOC4_WORKER_FAILURE_INVALID')
                    failures.append({'batch':expected,'lane':i+1,'reason':code})
                    if fail is None: fail=code
                else:
                    bundles.append(row); lanes[i+1].append(row['batch'])
                if pending and fail is None:
                    dispatch(i)
                else:
                    workers[i].stdin.close()
                    workers[i].wait(timeout=8)
                    sid=worker_sids[i]
                    if sid in owned:
                        close_attempted.add(sid)
                        if close_owned_session(c,owned[sid]):
                            closed.add(sid)
            if active: time.sleep(.1)
        if fail is None: primary_return_home(seed)
        finish=time.monotonic()
    except Exception as exc:
        if fail is None: fail=error_code(exc)
        finish=time.monotonic()
    finally:
        # Stop dispatch and let a current SAP read finish before touching its window.
        for w in workers:
            if w.stdin and not w.stdin.closed:
                try: w.stdin.close()
                except OSError: pass
        drain_until=time.monotonic()+20
        while any(w.poll() is None for w in workers) and time.monotonic()<drain_until:
            time.sleep(.15)
        in_flight={sid for i,sid in enumerate(worker_sids) if i<len(workers) and workers[i].poll() is None}
        if readers is not None: readers.shutdown(wait=False)
        left=0
        for sid,s in owned.items():
            if sid in closed: continue
            if sid in in_flight: left+=1; continue
            if sid in close_attempted:
                # A close was already requested or the screen was unsafe.
                # Check disappearance only, do not send a second close.
                try:
                    if sid in sessions(c): left+=1
                except Exception:
                    left+=1
                continue
            if not close_owned_session(c,s): left+=1
    unique={o for item in bundles for o in item.pop('orders')}
    result={'status':fail or ('OK' if len(bundles)==9 else 'INCOMPLETE'),'created':len(owned),'executor_count':len(worker_sids),'windows_left':left,'finished_batches':len(bundles),'unique_orders':len(unique),'parallel_seconds':round(finish-begin,2) if workers else None,'batches':sorted(bundles,key=lambda b:b['batch'])}
    result['lanes']=lanes
    result['batch_failures']=failures
    result['failure_reason']=fail
    result['early_close_count']=len(closed)
    result['orders']=sorted(unique)
    result['workers_drained']=not in_flight
    try: clean=set(sessions(c))==set(old)
    except Exception: clean=False
    if not clean or in_flight:
        result['status']='SAP_PARALLEL_SESSIONS_NOT_CLEAN'
    return result

def scope(company, year, period, profile_path):
    global COMPANY,YEAR,PERIOD,PROFILE
    need(company in PLANTS and type(year) is int and 2000<=year<=2099
         and type(period) is int and 1<=period<=16,'INVALID_KOC4_SCOPE')
    COMPANY,YEAR,PERIOD=company,year,period
    PROFILE=json.loads(pathlib.Path(profile_path).read_text(encoding='utf-8-sig'))

def validate_result(result):
    count=result.get('executor_count')
    need(result['status']=='OK' and type(count) is int and 1<=count<=3
         and type(result['created']) is int and result['created']==count-1 and result['windows_left']==0
         and result.get('workers_drained') is True
         and result['finished_batches']==len(GROUPS),'KOC4_PARALLEL_INCOMPLETE')
    expected={f'PM{lo:02d}-PM{hi:02d}' for lo,hi in GROUPS}
    batches=[row['batch'] for row in result['batches']]
    need(len(batches)==len(expected) and set(batches)==expected,'KOC4_BATCH_SET_MISMATCH')
    need(all(type(row.get('row_orders')) is int
             and ((row['row_orders']>0 and row.get('empty_evidence') is None)
                  or (row['row_orders']==0 and row.get('empty_evidence') in ('KOC4_NO_DATA_DIALOG','KOC4_EMPTY_GRID')))
             for row in result['batches']),'KOC4_EMPTY_BATCH_NOT_VERIFIED')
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
