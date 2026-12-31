"""TB7000 2026-11 two-session report collector; no posting or SAP credentials.

The signed worker owns the outer reservation. A second session is created from
the exact leased home session and closed as soon as its work queue is exhausted.
All private module receipts and the existing financial validator remain required.
"""
from __future__ import annotations
import collections
import concurrent.futures as futures
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import threading
import time
import xml.etree.ElementTree as ET

GLS=("68140005","68140006","68140007")
HALVES=((1,15),(16,30))
EXPORT_MUTEX=r"Local\SIGActiva-TB7000-Split-FBL3N-Export"
REPORTS={
    "M1": {"M1_TB"},
    "M2": {"M2_PROD","M2_ADUM","M2_PASAR","M2_DRV","M2_DRV2000","M2_WHRPG"},
    "M4_STAT": {"M4_STAT_GHOPO","M4_STAT_DRV"},
    "M4_FBL3N": {"M4_FBL3N_"+gl for gl in GLS},
    "KOB1":{"KOB1_COAL_GI"},
    "CLINKER":{"CLINKER_RECEIPTS"},
}
# Both initial reports run concurrently. Thereafter either free executor takes
# the next pending item without a group barrier. STAT is an offline M2 derivative.
TASKS=("M1","M2","FBL_1","FBL_2","CLINKER","KOB1")


def require(ok, code):
    if not ok:
        raise ValueError(code)


def sha(path):
    require(path.is_file() and not path.is_symlink(),"TB_PARALLEL_FILE")
    with path.open("rb") as fd:
        return hashlib.file_digest(fd,"sha256").hexdigest()


def once(text, old, new):
    require(text.count(old)==1,"TB_SPLIT_PATCH_MARKER")
    return text.replace(old,new,1)


def split_suffix(low,high,nonce):
    require((low,high) in HALVES,"TB_SPLIT_RANGE")
    require(re.fullmatch(r"[a-f0-9]{32}",nonce),"TB_SPLIT_NONCE")
    return f"-{low:02d}-{high:02d}-{nonce[:12]}"


def split_vbs(text,low,high,nonce):
    suffix=split_suffix(low,high,nonce)
    text=text.replace("01.11.2026",f"{low:02d}.11.2026").replace("30.11.2026",f"{high:02d}.11.2026")
    text=once(text,'If gcode="68140007" And LCase(Trim(CStr(b.Text)))="no items selected (see long text)" Then',
                   'If LCase(Trim(CStr(b.Text)))="no items selected (see long text)" Then')
    text=once(text,'fso.BuildPath(base,"FBL3N-68140007-no-items.txt")','fso.BuildPath(base,"FBL3N-" & gcode & "-no-items.txt")')
    text=once(text,'stream.WriteLine "7000|2026-11-01|2026-11-30|68140007|ALL_ITEMS"',
              f'stream.WriteLine "7000|2026-11-{low:02d}|2026-11-{high:02d}|" & gcode & "|ALL_ITEMS"')
    text=once(text,' Err.Clear\n e.Select',''' Dim gateReq,gatePermit,gateStart
 gateReq=fso.BuildPath(base,"FBL3N-" & gcode & ".export-request")
 gatePermit=fso.BuildPath(base,"FBL3N-" & gcode & ".export-permit")
 Set stream=fso.CreateTextFile(gateReq,False,False)
 stream.Write "EXPORT"
 stream.Close
 gateStart=Now
 Do While Not fso.FileExists(gatePermit)
  If DateDiff("s",gateStart,Now)>180 Then WScript.Echo "EXPORT_GATE_TIMEOUT":Exit Function
  WScript.Sleep 200
 Loop
 If Not IdleSingle(10) Then Exit Function
 Err.Clear
 e.Select''')
    text=once(text,'  If fso.FileExists(full) And Not s.Busy And s.Children.Count=1 Then ExportFbl=True:Exit Function',
                    '''  If fso.FileExists(full) And Not s.Busy And s.Children.Count=1 Then
   Set stream=fso.CreateTextFile(fso.BuildPath(base,"FBL3N-" & gcode & ".export-done"),False,False)
   stream.Write "DONE"
   stream.Close
   ExportFbl=True
   Exit Function
  End If''')
    # Excel uses workbook basename as identity, not the directory. Two native
    # exports of the same GL must never share a basename, even across runs.
    text=once(text,'FBL3N-68140005.XML',f'FBL3N-68140005{suffix}.XML')
    text=once(text,'fn="FBL3N-" & gcode & ".XML"',f'fn="FBL3N-" & gcode & "{suffix}.XML"')
    for marker in (".save-ready",".export-request",".export-permit",".export-done"):
        text=once(text,f'& gcode & "{marker}"',f'& gcode & "{suffix}{marker}"')
    return text


def split_save(text,low,high,nonce):
    suffix=split_suffix(low,high,nonce)
    """Serialize native export only; permit the independent F8 calls in parallel."""
    text=once(text,"f'FBL3N-{x}.XML'",f"f'FBL3N-{{x}}{suffix}.XML'")
    text=once(text,'    try:\n        while child.poll() is None:', '''    import win32event,win32api
    mutex=win32event.CreateMutex(None,False,r"Local\\SIGActiva-TB7000-Split-FBL3N-Export")
    target=None
    pending_cleanup={}
    cleanup_done=set()
    closer=script.with_name("Close-SavedTbExports.vbs")
    try:
        while child.poll() is None:
            if target is not None and target.with_suffix(".export-done").is_file():
                outcome=subprocess.run([str(cscript),"//nologo","//T:10",str(closer),str(target)],
                    capture_output=True,text=True,timeout=15)
                if outcome.returncode!=0: raise ValueError("Scoped export cleanup failed")
                if "closed=1" in outcome.stdout: cleanup_done.add(target)
                win32event.ReleaseMutex(mutex)
                target=None
            if target is None:
                requests=[p for p in paths if p.with_suffix(".export-request").is_file()
                          and not p.with_suffix(".export-permit").exists()]
                if len(requests)>1: raise ValueError("Ambiguous export intent")
                if requests and win32event.WaitForSingleObject(mutex,0) in (0,0x80):
                    target=requests[0]
                    with target.with_suffix(".export-permit").open("xb") as fd: fd.write(b"PERMIT")
            # The native SAP call can wait for its exact XML workbook to close.
            # Never close Excel globally or a file from another worker.
            for p,m in zip(paths,markers):
                if p!=target or p in cleanup_done or not m.is_file() or m.is_symlink() or m.read_bytes()!=b"XML":
                    continue
                if not p.is_file() or p.is_symlink() or p.stat().st_size<256:
                    continue
                st=p.stat()
                key=(st.st_size,st.st_mtime_ns)
                previous=pending_cleanup.get(p)
                if previous is None or previous[0]!=key:
                    pending_cleanup[p]=(key,time.monotonic(),0)
                    continue
                if time.monotonic()-previous[1]<2 or previous[2]>=3:
                    continue
                result=subprocess.run([str(cscript),"//nologo","//T:10",str(closer),str(p)],
                    capture_output=True,text=True,timeout=15)
                if result.returncode==0 and "closed=1" in result.stdout:
                    cleanup_done.add(p)
                else:
                    pending_cleanup[p]=(key,time.monotonic(),previous[2]+1)
''')
    text=once(text,"active = [p for p,m in zip(paths,markers) if not p.exists()",
                    "active = [p for p,m in zip(paths,markers) if p==target and not p.exists()")
    text=once(text,'''    finally:
        if child.poll() is None:
            # A bounded stop only on the child we launched. Never terminate SAP.
            child.terminate()
            child.wait(timeout=10)''','''    finally:
        try:
            if child.poll() is None:
                child.terminate()
                child.wait(timeout=10)
            if target is not None and target.with_suffix(".export-done").is_file():
                result=subprocess.run([str(cscript),"//nologo","//T:10",str(closer),str(target)],
                    capture_output=True,text=True,timeout=15)
                if result.returncode!=0: raise ValueError("Scoped export cleanup failed")
        finally:
            if target is not None: win32event.ReleaseMutex(mutex)
            win32api.CloseHandle(mutex)''')
    compile(text,"Save-Tb7000Fbl3nWindows.py","exec")
    return text


def prepare_half(code, root, request, low, high,nonce):
    job=root/f"fbl-days-{low:02d}-{high:02d}"
    job.mkdir()
    dest=job/"tb7000-native"; dest.mkdir()
    hreq=job/"request.json"; shutil.copyfile(request,hreq)
    stage=job/"code"; stage.mkdir()
    vbs=code/"Export-Tb7000Fbl3nNative.vbs"
    (stage/vbs.name).write_text(split_vbs(vbs.read_text("ascii"),low,high,nonce),encoding="ascii")
    save=code/"Save-Tb7000Fbl3nWindows.py"
    (stage/save.name).write_text(split_save(save.read_text("utf-8"),low,high,nonce),encoding="utf-8")
    closer=code/"Close-SavedTbExports.vbs"
    suffix=split_suffix(low,high,nonce)
    text=once(closer.read_text("ascii"),r"^FBL3N-6814000[567]\.XML$",rf"^FBL3N-6814000[567]{suffix}\.XML$")
    (stage/closer.name).write_text(text,encoding="ascii")
    return stage,dest,hreq


def canonical(row):
    return tuple((k,v) for k,v in row.items() if k not in ("sourceSheet","sourceRow"))


def load_module(name,path):
    spec=importlib.util.spec_from_file_location(name,path)
    mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
    return mod


def merge_fbl(halves,evidence,code,root,nonce):
    """Prove both precise date scopes and preserve the original row multiset."""
    parser=load_module("tb_split_native_parser",code/"Read-Tb7000Fbl3n.py")
    provenance={}
    for gl in GLS:
        allrows=[];books=[];parts=[]
        for (low,high),(_,dest,_) in zip(HALVES,halves):
            suffix=split_suffix(low,high,nonce)
            xml=dest/f"FBL3N-{gl}{suffix}.XML";empty=dest/f"FBL3N-{gl}-no-items.txt"
            require(xml.is_file()!=empty.is_file(),"TB_SPLIT_MISSING_OR_DUPLICATE_SOURCE")
            part=xml if xml.is_file() else empty
            digest=sha(part)
            if xml.is_file():
                rows=parser.document_rows(xml,gl)
                require(all(low<=int(r["Posting Date"][8:10])<=high for r in rows),"TB_SPLIT_DATE_OUTSIDE_SCOPE")
                books.append(ET.parse(xml).getroot())
            else:
                require(empty.read_text("ascii").splitlines()==[
                    f"7000|2026-11-{low:02d}|2026-11-{high:02d}|{gl}|ALL_ITEMS",
                    "No items selected (see long text)"],"TB_SPLIT_EMPTY_SCOPE")
                rows=[]
            require(sha(part)==digest,"TB_SPLIT_SOURCE_CHANGED")
            allrows.extend(rows)
            parts.append({"from":f"2026-11-{low:02d}","to":f"2026-11-{high:02d}",
                          "artifact":part.relative_to(root).as_posix(),"sha256":digest,"rows":len(rows)})
        if not books:
            # Preserve the existing full-month contract (explicit railway zero).
            require(gl=="68140007","TB_SPLIT_UNSUPPORTED_FULL_MONTH_ZERO")
            target=evidence/f"FBL3N-{gl}-no-items.txt"
            with target.open("x",encoding="ascii") as fd:
                fd.write(f"7000|2026-11-01|2026-11-30|{gl}|ALL_ITEMS\nNo items selected (see long text)\n")
        else:
            ns=parser.NS;merged=ET.Element(ns+"Workbook")
            for book in books:
                for sheet in book.findall(ns+"Worksheet"):
                    cp=copy.deepcopy(sheet);cp.set(ns+"Name",f"part-{len(merged)+1}");merged.append(cp)
            target=evidence/f"FBL3N-{gl}.XML"
            with target.open("xb") as fd:ET.ElementTree(merged).write(fd,encoding="utf-8",xml_declaration=True)
            require(collections.Counter(map(canonical,parser.document_rows(target,gl)))==
                    collections.Counter(map(canonical,allrows)),"TB_SPLIT_ROW_RECONCILIATION")
        provenance[gl]={"parts":parts,"rows":len(allrows),"derivedSha256":sha(target)}
    with (evidence/"split-source-provenance.json").open("x",encoding="utf-8") as fd:
        json.dump(provenance,fd,separators=(",",":"))


def dynamic_tasks(run, lanes, release, tasks=TASKS):
    """No inter-module barrier: an idle lane takes the next work item."""
    todo=collections.deque(tasks)
    running={}
    failed=None
    with futures.ThreadPoolExecutor(max_workers=len(lanes)) as pool:
        def assign(lane):
            if todo and failed is None:
                task=todo.popleft();running[pool.submit(run,task,lane)]=lane
            else:
                release(lane)
        for lane in lanes:assign(lane)
        while running:
            done,_=futures.wait(running,return_when=futures.FIRST_COMPLETED)
            # Check the completed wave for failure before assigning further work.
            completed=[]
            for job in done:
                lane=running.pop(job);completed.append(lane)
                try:job.result()
                except Exception as exc:failed=failed or exc
            for lane in completed:assign(lane)
        if failed is not None:raise failed


def run_collector(request, profile, evidence, nonce, started, shell):
    import win32api,win32event
    code=Path(__file__).resolve().parent
    require(request.parent==evidence.parent and evidence.name=="tb7000-native","TB_PARALLEL_SCOPE")
    job=json.loads(request.read_text("utf-8-sig"))
    require(job=={"companyCode":"7000","fiscalYear":2026,"fiscalPeriod":11} or
            (job.get("companyCode"),job.get("fiscalYear"),job.get("fiscalPeriod"))==("7000",2026,11),"TB_PARALLEL_SCOPE")
    require(re.fullmatch(r"[a-f0-9]{32}",nonce),"TB_PARALLEL_NONCE")
    source=load_module("tb_shared_session_source",code/"settlement_koc4_parallel.py")
    source.PROFILE=json.loads(profile.read_text("utf-8-sig"))
    primary_id=os.environ.get("SIG_ACTIVA_SAP_SESSION_ID","")
    require(re.fullmatch(r"/app/con\[\d+\]/ses\[\d+\]",primary_id),"TB_PARALLEL_RESERVATION")
    app=source.app();connections=source.items(app.Connections)
    require(len(connections)==1,"TB_PARALLEL_CONNECTION")
    conn=connections[0];original=source.sessions(conn)
    require(primary_id in original,"TB_PARALLEL_RESERVATION")
    primary=original[primary_id];source.ready(primary,True)
    require(str(primary.FindById("wnd[0]").Handle)==os.environ.get("SIG_ACTIVA_TB_SAP_WINDOW_HANDLE"),"TB_PARALLEL_WINDOW")
    base=os.environ.copy()
    base.update(TB_TEST_SID=source.PROFILE["system"],TB_TEST_CLIENT=source.PROFILE["client"],
                TB_TEST_USER=source.PROFILE["sapUser"])
    def env_for(s):
        e=base.copy();e.update(SIG_ACTIVA_SAP_SESSION_ID=str(s.Id),
                      SIG_ACTIVA_TB_SAP_WINDOW_HANDLE=str(s.FindById("wnd[0]").Handle));return e
    primary_env=env_for(primary)
    other=None;released=False
    halves=[prepare_half(code,request.parent,request,*span,nonce) for span in HALVES]
    def execute(args,env,timeout,log):
        with (evidence/(log+".log")).open("xb") as fd:
            subprocess.run(args,env=env,stdout=fd,stderr=fd,timeout=timeout,check=True,
                           creationflags=subprocess.CREATE_NO_WINDOW)
    def validate(module,env):
        receipt=evidence/(module+"-module.json")
        rr=json.loads(receipt.read_text("utf-8-sig"))
        require(rr["nonce"]==nonce and set(rr["reports"])==REPORTS[module],"TB_PARALLEL_REPORT_SCOPE")
        execute([base["SIG_ACTIVA_TB7000_PYTHON"],"-I","-B",str(code/"Validate-Tb7000Live.py"),
                 str(evidence),nonce,str(receipt),module],env,120,module+"-validate")
    def module(key,env):
        args=[shell,"-NoLogo","-NoProfile","-NonInteractive","-File",str(code/f"Tb7000-{key}.ps1"),
              "-RequestPath",str(request),"-SapProfilePath",str(profile),"-EvidenceDirectory",str(evidence),
              "-RunNonce",nonce,"-ModuleReceiptPath",str(evidence/(key+"-module.json"))]
        if key=="ASSEMBLE":args+=["-JobStartedEpoch",str(started)]
        execute(args,env,1000,key)
        if key!="ASSEMBLE":validate(key,env)
    def run_task(key,lane):
        env=lane[1]
        if key.startswith("FBL_"):
            stage,dest,hreq=halves[int(key[-1])-1]
            try:
                execute([sys.executable,"-I","-B",str(stage/"Save-Tb7000Fbl3nWindows.py"),str(dest),str(hreq)],
                        env,1375,key)
            finally:
                low,high=HALVES[int(key[-1])-1]
                # Native per-lane cleanup visits every exact completed export, even
                # if Office opened it asynchronously after the earlier close attempt.
                # No export mutex or SAP query is held here; no global Excel Quit.
                # A cleanup warning must not conceal the original export outcome.
                with (evidence/(key+"-excel-cleanup.log")).open("xb") as fd:
                    try:
                        subprocess.run([shell,"-NoProfile","-NonInteractive","-File",str(code/"Capture-Tb7000Excel.ps1"),
                                        "-Mode","close-saved","-SavedDirectory",str(dest),"-SavedSuffix",split_suffix(low,high,nonce)],
                                       env=env,stdout=fd,stderr=fd,timeout=15,check=True,
                                       creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
                    except (OSError,subprocess.SubprocessError):
                        fd.write(b"TB_EXPORT_LANE_CLEANUP_WARNING\n")
        elif key in ("M1","KOB1"):
            # M1 uses Excel COM; KOB1 uses clipboard and native Excel export.
            # Only those phases share the export gate with each FBL3N export.
            # CC TSV, CKM3N direct reads and SAP queries remain parallel.
            mutex=win32event.CreateMutex(None,False,EXPORT_MUTEX);held=False
            try:
                held=win32event.WaitForSingleObject(mutex,180000) in (0,0x80)
                require(held,"TB_PARALLEL_EXPORT_WAIT")
                module(key,env)
            finally:
                if held:win32event.ReleaseMutex(mutex)
                win32api.CloseHandle(mutex)
        else:module(key,env)
    timeline=[]
    timeline_lock=threading.Lock()
    clock=time.monotonic()
    def event(kind,lane,task=None):
        with timeline_lock:
            timeline.append({"event":kind,"lane":lane[0],"task":task,
                             "elapsedSeconds":round(time.monotonic()-clock,3)})
    def task(key,lane):
        event("START",lane,key)
        try:
            run_task(key,lane)
            event("COMPLETE",lane,key)
        except Exception:
            event("FAILED",lane,key)
            raise
    def release(lane):
        nonlocal released
        if lane[0]=="secondary" and not released:
            released=source.close_owned_session(conn,other,home_only=True)
            require(released,"TB_SECONDARY_SESSION_CLEANUP_PENDING")
        event("RELEASED" if lane[0]=="secondary" else "PRIMARY_IDLE",lane)
    try:
        other=source.create_verified_session(conn,primary,home_required=True,timeout=30,shared_wait=True)
        dynamic_tasks(task,[("primary",primary_env),("secondary",env_for(other))],release)
        module("M4_STAT",primary_env)
        merge_fbl(halves,evidence,code,request.parent,nonce)
        execute([base["SIG_ACTIVA_TB7000_PYTHON"],"-I","-B",str(code/"Record-Tb7000Fbl3nNative.py"),
                 str(evidence),nonce,str(evidence/"M4_FBL3N-module.json")],primary_env,120,"FBL-record")
        rpath=evidence/"M4_FBL3N-module.json"
        rr=json.loads(rpath.read_text("utf-8"))
        for report in rr["reports"].values():
            report["resultEvidence"]="Derived from both verified native FBL3N date scopes; split-source-provenance.json retained."
        rpath.write_text(json.dumps(rr,separators=(",",":")),encoding="utf-8")
        validate("M4_FBL3N",primary_env)
        module("ASSEMBLE",primary_env)
        reports={}
        for key,labels in REPORTS.items():
            rr=json.loads((evidence/(key+"-module.json")).read_text("utf-8-sig"))
            require(rr["nonce"]==nonce and set(rr["reports"])==labels and not reports.keys()&labels,"TB_PARALLEL_REPORT_SCOPE")
            reports.update(rr["reports"])
        ar=json.loads((evidence/"ASSEMBLE-module.json").read_text("utf-8-sig"))
        require(ar["nonce"]==nonce and sha(evidence/"result.xlsx")==ar["workbookSha256"],"TB_PARALLEL_ASSEMBLY")
        with (evidence/"source-receipt.json").open("x",encoding="utf-8") as fd:
            json.dump({"protocol":1,"mode":"SAP_LIVE","nonce":nonce,"companyCode":"7000",
                "fiscalYear":2026,"fiscalPeriod":11,"reports":reports,"workbookSha256":ar["workbookSha256"]},fd)
    finally:
        try:
            if other is not None and not released:
                require(source.close_owned_session(conn,other,home_only=True),"TB_SECONDARY_SESSION_CLEANUP_PENDING")
        finally:
            with (evidence/"parallel-timeline.json").open("x",encoding="utf-8") as fd:
                json.dump(timeline,fd,separators=(",",":"))


TASKS_2000=("M1","ADUM","PSR","DRV")

def run_2000(request,profile,evidence,raw,shell):
    code=Path(__file__).resolve().parent
    job=json.loads(request.read_text("utf-8-sig"))
    require((job.get("companyCode"),job.get("fiscalYear"),job.get("fiscalPeriod"))==("2000",2026,11),"TB2000_SCOPE")
    require(evidence==request.parent/"tb2000-native" and raw==evidence/"raw-tb-attempt","TB2000_SCOPE")
    source=load_module("tb_shared_session_source",code/"settlement_koc4_parallel.py")
    source.PROFILE=json.loads(profile.read_text("utf-8-sig"))
    primary_id=os.environ.get("SIG_ACTIVA_SAP_SESSION_ID","")
    require(re.fullmatch(r"/app/con\[\d+\]/ses\[\d+\]",primary_id),"TB_PARALLEL_RESERVATION")
    app=source.app();connections=source.items(app.Connections)
    require(len(connections)==1,"TB_PARALLEL_CONNECTION")
    conn=connections[0];existing=source.sessions(conn)
    require(primary_id in existing,"TB_PARALLEL_RESERVATION")
    primary=existing[primary_id];source.ready(primary,True)
    require(str(primary.FindById("wnd[0]").Handle)==os.environ.get("SIG_ACTIVA_TB_SAP_WINDOW_HANDLE"),"TB_PARALLEL_WINDOW")
    base=os.environ.copy()
    base.update(TB_TEST_SID=source.PROFILE["system"],TB_TEST_CLIENT=source.PROFILE["client"],TB_TEST_USER=source.PROFILE["sapUser"])
    def env_for(session):
        e=base.copy();e.update(SIG_ACTIVA_SAP_SESSION_ID=str(session.Id),SIG_ACTIVA_TB_SAP_WINDOW_HANDLE=str(session.FindById("wnd[0]").Handle));return e
    other=None;released=False;timeline=[];guard=threading.Lock();clock=time.monotonic()
    def event(event,lane,task=None):
        with guard:timeline.append({"event":event,"lane":lane[0],"task":task,"elapsedSeconds":round(time.monotonic()-clock,3)})
    def run(task,lane):
        event("START",lane,task)
        try:
            e=lane[1]
            if task=="M1":
                args=[shell,"-NoProfile","-NonInteractive","-File",str(code/"Run-Tb2000NativeM1.ps1"),"-Raw",str(raw)]
            else:
                require(task in ("ADUM","PSR","DRV"),"TB2000_TASK")
                args=[str(Path(e["WINDIR"])/"System32"/"cscript.exe"),"//nologo","//T:180",str(code/"Export-Tb2000CcNative.vbs"),str(evidence),"2026","11",task]
            with (evidence/(task+".log")).open("xb") as fd:
                subprocess.run(args,env=e,stdout=fd,stderr=fd,timeout=330 if task=="M1" else 190,check=True,creationflags=subprocess.CREATE_NO_WINDOW)
            output=raw/"input"/"RAW_TB.xlsx" if task=="M1" else evidence/f"{task}-202611-native.tsv"
            require(output.is_file() and output.stat().st_size>=256,"TB2000_MISSING_SOURCE")
            event("COMPLETE",lane,task)
        except Exception:
            event("FAILED",lane,task);raise
    def release(lane):
        nonlocal released
        # Only the exact reserved report session, with no modal and no user
        # command in progress, can return home after an early extraction failure.
        session=primary if lane[0]=="primary" else other
        if session is not None:
            try:
                source.ready(session)
                transaction=str(session.Info.Transaction).upper()
                if transaction in ("S_PL0_86000028","S_ALR_87013611"):
                    command=session.FindById("wnd[0]/tbar[0]/okcd")
                    if not str(command.Text).strip():
                        command.Text="/n"
                        session.FindById("wnd[0]").SendVKey(0)
                        source.wait_idle(session,"TB2000_RETURN_HOME",timeout=10)
                        source.ready(session,True)
            except Exception:
                pass
        if lane[0]=="secondary" and not released:
            released=source.close_owned_session(conn,other,home_only=True)
            require(released,"TB_SECONDARY_SESSION_CLEANUP_PENDING")
        event("RELEASED" if lane[0]=="secondary" else "PRIMARY_IDLE",lane)
    try:
        other=source.create_verified_session(conn,primary,home_required=True,timeout=30,shared_wait=True)
        dynamic_tasks(run,[("primary",env_for(primary)),("secondary",env_for(other))],release,TASKS_2000)
        require(all((evidence/f"{t}-202611-native.tsv").is_file() for t in TASKS_2000[1:]) and (raw/"input"/"RAW_TB.xlsx").is_file(),"TB2000_SOURCE_SET")
    finally:
        try:
            if other is not None and not released:
                require(source.close_owned_session(conn,other,home_only=True),"TB_SECONDARY_SESSION_CLEANUP_PENDING")
        finally:
            with (evidence/"parallel-timeline.json").open("x",encoding="utf-8") as fd:json.dump(timeline,fd,separators=(",",":"))


if __name__=="__main__":
    try:
        if len(sys.argv)==7 and sys.argv[1]=="--tb2000":
            run_2000(Path(sys.argv[2]),Path(sys.argv[3]),Path(sys.argv[4]),Path(sys.argv[5]),sys.argv[6])
            sys.exit(0)
        require(len(sys.argv)==7,"TB_PARALLEL_ARGUMENTS")
        run_collector(Path(sys.argv[1]),Path(sys.argv[2]),Path(sys.argv[3]),sys.argv[4],int(sys.argv[5]),sys.argv[6])
    except Exception as exc:
        print("TB_PARALLEL_COLLECTOR_FAILED",type(exc).__name__,file=sys.stderr)
        sys.exit(1)
