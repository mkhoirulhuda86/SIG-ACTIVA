"""Offline SAP session orchestration tests; no COM, SAP posting or real credentials."""
import json
import pathlib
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
        self.Busy=False; self.Children=NS(Count=1); self.created=0
    def CreateSession(self):
        self.created+=1
        self.conn.add('SESSION_MANAGER')

class Connection:
    def __init__(self,txn):
        self.rows=[]; self.ctr=0; self.closed=[];self.original=self.add(txn)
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
                if fault=='multiple': c.add('SMEN')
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
    def test_waits_busy_after_claim_without_create_until_ready(self):
        engine,c=self.engine('FBL3N')
        ready=lambda: (engine,c,c.original)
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
    def test_three_lanes_use_primary_and_only_close_created_children(self):
        for txn in ('SESSION_MANAGER','FBL3N'):
            with self.subTest(txn=txn):
                engine,c=self.engine(txn)
                with patch.object(p,'app',return_value=engine):
                    _,_,primary,owned=p.acquire_settlement_session(self.profile)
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
                    with patch.object(p.subprocess,'Popen',side_effect=Worker),patch.object(p.subprocess,'CREATE_NO_WINDOW',0,create=True),patch.object(p,'ThreadPoolExecutor',ImmediateExecutor),patch.object(p,'primary_return_home') as home:
                        result=p.run('7000',2026,12,self.profile,primary.Id)
                    self.assertEqual(result['status'],'OK')
                    self.assertEqual(result['executor_count'],3)
                    self.assertEqual(result['created'],2)
                    self.assertEqual(ids[0],primary.Id)
                    self.assertEqual(len(p.validate_result(result)),9)
                    home.assert_called_once_with(primary)
                    self.assertNotIn(primary.Id,c.closed)
                    self.assertNotIn(c.original.Id,c.closed)
                    self.assertEqual(len(c.closed),2)
                    if owned:
                        self.assertTrue(p.close_owned_session(c,primary,home_only=True))
                        self.assertEqual(c.original.Info.Transaction,'FBL3N')
    def test_never_close_ko8g_or_busy_owned_window(self):
        _,c=self.engine('FBL3N');s=c.add('KO8G')
        with patch.object(p,'sig',return_value=True):
            self.assertFalse(p.close_owned_session(c,s,home_only=True))
            s.Info.Transaction='SMEN';s.Busy=True
            self.assertFalse(p.close_owned_session(c,s,home_only=True))
        self.assertEqual(c.closed,[])

if __name__=='__main__':unittest.main()
