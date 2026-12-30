"""Offline SAP session orchestration tests; no COM, SAP posting or real credentials."""
import io
import json
import pathlib
import os
import subprocess
import sys
import tempfile
import unittest
from types import SimpleNamespace as NS
from unittest.mock import Mock, patch

import settlement_actual_adapter as actual
import settlement_koc4_parallel as p

class Collection:
    def __init__(self,values): self.values=values
    @property
    def Count(self): return len(self.values)
    def Item(self,i): return self.values[i]

class Session:
    def __init__(self,conn,sid,txn):
        self.conn=conn; self.Id=sid; self.Info=NS(Transaction=txn,SystemName='TST',Client='100',User='FIXTURE')
        self.Busy=False; self.Children=NS(Count=1); self.created=0; self.IsActive=False
    def CreateSession(self):
        self.created+=1
        if len(self.conn.rows)>=self.conn.capacity:
            raise OSError('fixture session capacity')
        self.conn.add('SESSION_MANAGER')

class Connection:
    def __init__(self,txn):
        self.rows=[]; self.ctr=0; self.closed=[];self.capacity=99;self.original=self.add(txn)
        self.Sessions=Collection(self.rows)
    def add(self,txn):
        self.ctr+=1;s=Session(self,f'fixture-{self.ctr}',txn);self.rows.append(s);return s
    def CloseSession(self,sid):
        self.closed.append(sid)
        self.rows[:]=[s for s in self.rows if s.Id!=sid]

class SessionSelection(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.profile=pathlib.Path(self.temp.name)/'profile.json'
        self.profile.write_text(json.dumps(dict(system='TST',client='100',sapUser='FIXTURE')))
    def engine(self,txn):
        c=Connection(txn);return NS(Connections=Collection([c])),c
    def test_home_source_is_first_executor_without_creating_primary(self):
        engine,c=self.engine('SESSION_MANAGER')
        with patch.object(p,'app',return_value=engine):
            got=p.acquire_settlement_session(self.profile)
        self.assertIs(got[2],c.original);self.assertFalse(got[3]);self.assertEqual(c.original.created,0)
    def test_other_transaction_gets_new_home_primary_without_touching_original(self):
        engine,c=self.engine('FBL3N')
        with patch.object(p,'app',return_value=engine):
            got=p.acquire_settlement_session(self.profile)
            self.assertTrue(got[3]);self.assertIsNot(got[2],c.original)
            self.assertEqual(c.original.Info.Transaction,'FBL3N')
            self.assertEqual(c.original.created,1)
            self.assertTrue(p.close_owned_session(c,got[2],home_only=True))
        self.assertEqual(c.closed,[got[2].Id]);self.assertEqual(c.rows,[c.original])
    def test_busy_modal_wrong_profile_and_ambiguous_probe_does_not_create_session(self):
        for fault in ('busy','modal','wrong','multiple'):
            with self.subTest(fault=fault):
                engine,c=self.engine('FBL3N')
                if fault=='busy': c.original.Busy=True
                if fault=='modal': c.original.Children.Count=2
                if fault=='wrong': c.original.Info.User='OTHER'
                if fault=='multiple': engine.Connections.values.append(Connection('SMEN'))
                with patch.object(p,'app',return_value=engine):
                    with self.assertRaises(RuntimeError):p.settlement_source(self.profile)
                self.assertEqual(c.original.created,0)
                self.assertEqual(c.closed,[])
    def test_multiple_existing_sessions_selects_only_verified_active(self):
        engine,c=self.engine('FBL3N')
        active=c.add('SMEN')
        engine.ActiveSession=active
        with patch.object(p,'app',return_value=engine):
            _,_,selected,owned=p.acquire_settlement_session(self.profile)
        self.assertIs(selected,active);self.assertFalse(owned)
        self.assertEqual(c.original.Info.Transaction,'FBL3N')
        self.assertEqual(c.closed,[])
    def test_active_nonhome_creates_new_even_if_other_preexisting_home(self):
        engine,c=self.engine('FBL3N');other=c.add('SMEN');engine.ActiveSession=c.original
        with patch.object(p,'app',return_value=engine):
            _,_,selected,owned=p.acquire_settlement_session(self.profile)
        self.assertTrue(owned);self.assertNotIn(selected,(c.original,other))
        self.assertEqual(c.original.Info.Transaction,'FBL3N')
        self.assertEqual(other.Info.Transaction,'SMEN')
    def test_background_multiple_never_reuses_existing_home(self):
        engine,c=self.engine('FBL3N');home=c.add('SMEN');engine.ActiveSession=None
        with patch.object(p,'app',return_value=engine):
            engine2,c2,source,reuse=p.settlement_source(self.profile)
            self.assertIs(source,home);self.assertFalse(reuse)
            self.assertEqual(home.created,0)
            _,_,primary,owned=p.acquire_settlement_session(self.profile)
            self.assertTrue(owned);self.assertNotIn(primary,(c.original,home))
            self.assertEqual(home.created,1)
            self.assertTrue(p.close_owned_session(c,primary,home_only=True))
        self.assertEqual([x.Info.Transaction for x in c.rows],['FBL3N','SMEN'])
        self.assertEqual(c.closed,[primary.Id])

    def test_unique_readonly_isactive_fallback_can_reuse_home(self):
        engine,c=self.engine('FBL3N');home=c.add('SMEN');engine.ActiveSession=None
        home.IsActive=True
        with patch.object(p,'app',return_value=engine):
            _,_,primary,owned=p.acquire_settlement_session(self.profile)
        self.assertIs(primary,home);self.assertFalse(owned)
        self.assertEqual(home.created,0);self.assertEqual(c.closed,[])

    def test_background_only_matching_idle_source_is_used_for_creation(self):
        engine,c=self.engine('FBL3N');c.original.Busy=True
        wrong=c.add('SMEN');wrong.Info.User='OTHER'
        ok=c.add('KOC4');engine.ActiveSession=None
        with patch.object(p,'app',return_value=engine):
            _,_,primary,owned=p.acquire_settlement_session(self.profile)
        self.assertTrue(owned);self.assertEqual(ok.created,1)
        self.assertEqual(wrong.created,0);self.assertEqual(c.original.created,0)
        self.assertNotIn(primary,(ok,wrong,c.original));self.assertEqual(c.closed,[])

    def test_no_safe_source_or_unmatched_explicit_active_remains_unclaimed(self):
        for mode in ('busy','unmatched'):
            with self.subTest(mode=mode):
                engine,c=self.engine('FBL3N');other=c.add('SMEN')
                if mode=='busy':
                    engine.ActiveSession=None
                    c.original.Busy=True;other.Children.Count=2
                else:engine.ActiveSession=NS(Id='not-existing')
                with patch.object(p,'app',return_value=engine):
                    with self.assertRaises(RuntimeError):p.acquire_settlement_session(self.profile,wait_seconds=0)
                self.assertEqual(c.original.created,0);self.assertEqual(other.created,0)

    def test_background_no_capacity_never_reuses_old_home(self):
        engine,c=self.engine('FBL3N');home=c.add('SMEN');engine.ActiveSession=None;c.capacity=2
        create=p.create_verified_session
        with patch.object(p,'app',return_value=engine),patch.object(p,'create_verified_session',side_effect=lambda *args,**kw:create(*args,timeout=.001,**kw)):
            output=io.StringIO()
            self.assertEqual(actual.prepare_and_run(self.config(),io.StringIO(''),output),3)
        self.assertEqual(output.getvalue(),'SAP_SESSION_WAIT\n')
        self.assertEqual(c.rows,[c.original,home]);self.assertEqual(c.closed,[])

    def test_waits_busy_when_explicit_wait_requested(self):
        engine,c=self.engine('FBL3N')
        ready=lambda: (engine,c,c.original,True)
        with patch.object(p,'settlement_source',side_effect=[RuntimeError('SESSION_NOT_READY'),ready()]),patch.object(p.time,'sleep'),patch.object(p,'ready'):
            with patch.object(p,'sig',return_value=True):
                got=p.acquire_settlement_session(self.profile)
        self.assertTrue(got[3])
        self.assertEqual(c.original.Info.Transaction,'FBL3N')
    def test_probe_config_read_only_even_if_not_home(self):
        engine,c=self.engine('FBL3N')
        config=self.profile.parent/'config.json'
        config.write_text(json.dumps({'allowActualRun':True,'actualCompanies':['2000','7000'],'sapProfile':str(self.profile)}))
        with patch.object(p,'app',return_value=engine):
            self.assertEqual(actual.probe_config(config),0)
        self.assertEqual(c.original.created,0)
    def test_preflight_failure_writes_actual_reason(self):
        root=self.profile.parent;req=root/'request.json';cfg=root/'config.json';work=root/'job'
        req.write_text(json.dumps({'id':'10000000-0000-0000-0000-000000000001','mode':'ACTUAL_RUN','company':'7000','year':2026,'period':12}))
        cfg.write_text(json.dumps({'allowActualRun':True,'actualCompanies':['7000'],'sapProfile':str(self.profile)}))
        with patch.object(actual,'acquire_settlement_session',side_effect=RuntimeError('SAP_NEW_SESSION_NOT_CREATED')),patch.object(actual,'extract_parallel') as koc:
            self.assertEqual(actual.run(NS(request=req,config=cfg,work=work)),2)
            koc.assert_not_called()
        report=json.loads((work/'result.json').read_text())
        self.assertEqual(report['reason'],'SAP_NEW_SESSION_NOT_CREATED')
        self.assertEqual(report['lastStage'],'SAP_READY')
        self.assertEqual(report['status'],'HELD')
        self.assertFalse((work/'posting-ready.json').exists())
    def test_adaptive_lanes_use_primary_and_only_close_created_children(self):
        for company,txn,count in ((co,txn,count) for co in ('2000','7000') for txn in ('SESSION_MANAGER','FBL3N') for count in (1,2,3)):
            with self.subTest(company=company,txn=txn,count=count):
                engine,c=self.engine(txn)
                with patch.object(p,'app',return_value=engine):
                    _,_,primary,owned=p.acquire_settlement_session(self.profile)
                    c.capacity=len(c.rows)+count-1
                    ids=[]
                    class Pipe:
                        closed=False
                        def __init__(self,worker): self.worker=worker
                        def write(self,line): self.worker.next=int(line)
                        def flush(self): pass
                        def close(self): self.closed=True
                        def readline(self):
                            ix=self.worker.next;lo,hi=p.GROUPS[ix]
                            return json.dumps(dict(batch=f'PM{lo:02d}-PM{hi:02d}',row_orders=1,empty_evidence=None,orders=[ix+1]))
                    class Worker:
                        def __init__(self,args,**kwargs):
                            ids.append(args[4]);self.stdin=Pipe(self);self.stdout=Pipe(self)
                        def poll(self): return 0 if self.stdin.closed else None
                        def wait(self,timeout): return 0
                    class ImmediateExecutor:
                        def __init__(self,**kwargs):pass
                        def submit(self,fn):return NS(done=lambda:True,result=fn)
                        def shutdown(self,**kwargs):pass
                    create=p.create_verified_session
                    with patch.object(p,'create_verified_session',side_effect=lambda *args,**kw:create(*args,timeout=.001,**kw)),patch.object(p.subprocess,'Popen',side_effect=Worker),patch.object(p.subprocess,'CREATE_NO_WINDOW',0,create=True),patch.object(p,'ThreadPoolExecutor',ImmediateExecutor),patch.object(p,'primary_return_home') as home:
                        result=p.run(company,2026,12,self.profile,primary.Id)
                    self.assertEqual(result['status'],'OK')
                    self.assertEqual(result['executor_count'],count)
                    self.assertEqual(result['created'],count-1)
                    self.assertEqual(ids[0],primary.Id)
                    self.assertEqual(len(p.validate_result(result)),9)
                    home.assert_called_once_with(primary)
                    self.assertNotIn(primary.Id,c.closed)
                    self.assertNotIn(c.original.Id,c.closed)
                    self.assertEqual(len(c.closed),count-1)
                    if owned:
                        self.assertTrue(p.close_owned_session(c,primary,home_only=True))
                        self.assertEqual(c.original.Info.Transaction,'FBL3N')
    def config(self):
        cfg=self.profile.parent/'config.json'
        cfg.write_text(json.dumps({'allowActualRun':True,'actualCompanies':['2000','7000'],'sapProfile':str(self.profile)}))
        return cfg

    def test_no_capacity_before_claim_leaves_queue_unclaimed(self):
        engine,c=self.engine('FBL3N');c.capacity=1
        create=p.create_verified_session
        output=io.StringIO()
        with patch.object(p,'app',return_value=engine),patch.object(p,'create_verified_session',side_effect=lambda *args,**kw:create(*args,timeout=.001,**kw)),patch.object(actual,'run') as run_job:
            self.assertEqual(actual.prepare_and_run(self.config(),io.StringIO(''),output),3)
        self.assertEqual(output.getvalue(),'SAP_SESSION_WAIT\n')
        run_job.assert_not_called()
        self.assertEqual(c.rows,[c.original]);self.assertEqual(c.closed,[])

    def test_busy_or_modal_preclaim_does_not_acquire_or_dispatch(self):
        for fault in ('busy','modal'):
            engine,c=self.engine('FBL3N');output=io.StringIO()
            if fault=='busy':c.original.Busy=True
            else:c.original.Children.Count=2
            with patch.object(p,'app',return_value=engine),patch.object(actual,'run') as run_job:
                self.assertEqual(actual.prepare_and_run(self.config(),io.StringIO(''),output),3)
            run_job.assert_not_called()
            self.assertEqual(output.getvalue(),'SAP_SESSION_WAIT\n')
            self.assertEqual(c.original.created,0)
            self.assertEqual(c.closed,[])

    def test_no_job_and_poll_disconnect_close_owned_but_not_existing(self):
        for txn in ('FBL3N','SMEN'):
            with self.subTest(txn=txn):
                engine,c=self.engine(txn);output=io.StringIO()
                with patch.object(p,'app',return_value=engine),patch.object(actual,'run') as run_job:
                    self.assertEqual(actual.prepare_and_run(self.config(),io.StringIO(''),output),0)
                self.assertEqual(output.getvalue(),'SAP_SESSION_READY\n')
                run_job.assert_not_called()
                self.assertEqual(c.rows,[c.original])
                self.assertNotIn(c.original.Id,c.closed)

    def test_prepared_exact_primary_reused_after_command_not_selected_again(self):
        engine,c=self.engine('FBL3N');cfg=self.config();root=self.profile.parent
        req=root/'request.json';job=root/'job'
        req.write_text(json.dumps({'id':'10000000-0000-0000-0000-000000000001','mode':'ACTUAL_RUN','company':'2000','year':2026,'period':12}))
        output=io.StringIO()
        class Input:
            def readline(self,_limit):
                self.assertion()
                return json.dumps({'request':str(req),'work':str(job)})+'\n'
        pipe=Input()
        def assert_ready():
            self.assertEqual(output.getvalue(),'SAP_SESSION_READY\n')
            self.assertEqual(len(c.rows),2)
        pipe.assertion=assert_ready
        def extract(sap,request,profile,work,report):
            report["status"]="NO_ORDERS"
            return []
        fake=Mock();fake.check.return_value=NS(Transaction='SMEN')
        with patch.object(p,'app',return_value=engine),patch.object(actual,'Sap',return_value=fake) as sap,patch.object(actual,'extract_parallel',side_effect=extract),patch.object(actual,'acquire_settlement_session',wraps=p.acquire_settlement_session) as acquire:
            self.assertEqual(actual.prepare_and_run(cfg,pipe,output),0)
        acquire.assert_called_once()
        self.assertEqual(sap.call_args.kwargs["session"].Id,c.closed[0])
        self.assertEqual(c.rows,[c.original])
        self.assertEqual(json.loads((job/'result.json').read_text())['status'],'NO_ORDERS')

    def test_cli_pipe_preclaim_marker_and_eof_cleanup(self):
        # Exercise the actual CLI on a synthetic COM module in a new process.
        root=self.profile.parent;package=root/'win32com';package.mkdir()
        (package/'__init__.py').write_text('')
        (package/'client.py').write_text("""
from types import SimpleNamespace as NS
from pathlib import Path
import os
class Collection:
    def __init__(self,values): self.values=values
    @property
    def Count(self): return len(self.values)
    def Item(self,i): return self.values[i]
class Session:
    def __init__(self,conn,sid,txn):
        self.conn=conn;self.Id=sid;self.Info=NS(Transaction=txn,SystemName='TST',Client='100',User='FIXTURE')
        self.Busy=False;self.Children=NS(Count=1)
    def CreateSession(self):
        self.conn.rows.append(Session(self.conn,'fixture-new','SMEN'))
class Connection:
    def __init__(self):
        self.rows=[Session(self,'fixture-original','FBL3N')];self.Sessions=Collection(self.rows)
    def CloseSession(self,sid):
        assert sid=='fixture-new'
        self.rows[:]=[s for s in self.rows if s.Id!=sid]
        Path(os.environ['FIXTURE_CLEANUP']).write_text(sid)
def GetObject(name):
    assert name=='SAPGUI'
    return NS(GetScriptingEngine=NS(Connections=Collection([Connection()])))
""")
        cleanup=root/'closed.txt'
        env={**os.environ,'PYTHONPATH':str(root),'PYTHONIOENCODING':'utf-8','FIXTURE_CLEANUP':str(cleanup)}
        adapter=pathlib.Path(actual.__file__).resolve()
        process=subprocess.Popen([sys.executable,'-B',str(adapter),'--prepare-config',str(self.config())],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,encoding='utf-8',env=env)
        try:
            stdout,stderr=process.communicate(input='',timeout=10)
            self.assertEqual(process.returncode,0,stderr)
            self.assertEqual(stdout,'SAP_SESSION_READY\n')
            self.assertEqual(cleanup.read_text(),'fixture-new')
        finally:
            if process.poll() is None: process.kill();process.communicate()

    def test_creation_error_with_new_window_or_modal_is_never_capacity_fallback(self):
        for fault in ('new','modal','timeout'):
            engine,c=self.engine('SMEN')
            def create():
                if fault=='new': c.add('SMEN')
                if fault=='modal': c.original.Children.Count=2
                if fault!='timeout':raise OSError('fixture ambiguous')
            with patch.object(c.original,'CreateSession',side_effect=create),patch.object(p,'sig',return_value=True):
                with self.assertRaises(RuntimeError) as err:
                    p.create_verified_session(c,c.original,home_required=True,timeout=.001)
            self.assertNotIsInstance(err.exception,p.SessionCreationRefused)
            self.assertEqual(c.closed,[])

    def test_koc4_failure_only_closes_owned_idle_primary_after_workers_drain(self):
        for drained,txn,original_txn,permit in ((True,'KOC4','FBL3N',False),(False,'KOC4','FBL3N',False),(True,'KO8G','FBL3N',False),(True,'KOC4','SMEN',False),(True,'KOC4','FBL3N',True)):
            with self.subTest(drained=drained,txn=txn,original_txn=original_txn,permit=permit):
                engine,c=self.engine(original_txn);root=self.profile.parent
                req=root/'request.json';cfg=self.config()
                work=root/f'job-{drained}-{txn}-{original_txn}-{permit}'
                req.write_text(json.dumps({'id':'10000000-0000-0000-0000-000000000001','mode':'ACTUAL_RUN','company':'7000','year':2026,'period':12}))
                fake=Mock()
                def extract(sap,request,profile,work,report):
                    sap.settlement_workers_drained=drained
                    c.rows[-1].Info.Transaction=txn
                    if permit:(work/'posting-permit.json').write_text('{}')
                    raise actual.Hold('KOC4_BATCH_FAILED')
                with patch.object(p,'app',return_value=engine),patch.object(actual,'Sap',return_value=fake),patch.object(actual,'extract_parallel',side_effect=extract):
                    self.assertEqual(actual.run(NS(request=req,config=cfg,work=work)),2)
                self.assertEqual(len(c.closed),int(drained and txn=='KOC4' and original_txn=='FBL3N' and not permit))
                self.assertNotIn(c.original.Id,c.closed)
                fake.prepare.assert_not_called()
                self.assertEqual(json.loads((work/'result.json').read_text())['reason'],'KOC4_BATCH_FAILED')

    def test_never_close_ko8g_or_busy_owned_window(self):
        _,c=self.engine('FBL3N');s=c.add('KO8G')
        with patch.object(p,'sig',return_value=True):
            self.assertFalse(p.close_owned_session(c,s,home_only=True))
            s.Info.Transaction='SMEN';s.Busy=True
            self.assertFalse(p.close_owned_session(c,s,home_only=True))
        self.assertEqual(c.closed,[])

if __name__=='__main__':unittest.main()
