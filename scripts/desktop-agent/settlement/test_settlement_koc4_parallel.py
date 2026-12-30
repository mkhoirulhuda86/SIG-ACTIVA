"""Offline tests of both production KOC4 scopes."""
import unittest
from unittest.mock import Mock, patch
from types import SimpleNamespace as NS
import settlement_koc4_parallel as p
import settlement_test_adapter as shared

class ParallelTest(unittest.TestCase):
    def fixture(self, orders):
        return dict(status="OK", created=2, executor_count=3, workers_drained=True, windows_left=0, finished_batches=9,
                    unique_orders=len(orders), orders=orders,
                    batches=[dict(batch=f"PM{lo:02d}-PM{hi:02d}", row_orders=0 if i or not orders else len(orders), empty_evidence="KOC4_EMPTY_GRID" if i or not orders else None) for i,(lo,hi) in enumerate(p.GROUPS)])

    def test_queues_and_priority(self):
        for company, plant in (("2000", "2*"), ("7000", "7*")):
            self.assertEqual(plant,p.PLANTS[company])
            self.assertEqual(list(range(9)),sorted(p.PRIORITY[company]))
        self.assertEqual(1,p.PRIORITY["7000"][0])

    def test_empty_and_populated(self):
        self.assertEqual([],p.validate_result(self.fixture([])))
        self.assertEqual(["000000000023"],p.validate_result(self.fixture([23])))

    def test_partial_failed_duplicate_or_leaked_session_holds(self):
        for changes in (dict(status="BATCH_FAILED"),dict(finished_batches=8),
                        dict(windows_left=1),dict(workers_drained=False),dict(executor_count=2),dict(executor_count=0),dict(orders=[23,23],unique_orders=2),
                        dict(batches=[{"batch":"PM01-PM02"}]*9)):
            with self.subTest(changes=changes):
                payload=self.fixture([23]);payload.update(changes)
                with self.assertRaises(RuntimeError): p.validate_result(payload)

    def test_scope_guards(self):
        for scope in (("1000",2026,12),("2000",2026,17),("7000",1999,12),("7000",2026,True)):
            with self.assertRaises(RuntimeError): p.scope(*scope,"unused")

    def test_no_ko8g_without_home(self):
        s=object.__new__(shared.Sap)
        s.home=Mock(side_effect=shared.Hold("NOT_HOME"))
        s.command=Mock()
        with self.assertRaises(shared.Hold):
            s.prepare({"company":"7000"},["23"],None,from_home=True)
        s.command.assert_not_called()

    def test_batch_uses_scope(self):
        s=Mock(Busy=False); s.Info.Transaction="KOC4"
        controls={}
        def gui(path):
            if path==p.GRID: return NS(RowCount=0,VisibleRowCount=0)
            if path not in controls: controls[path]=Mock()
            return controls[path]
        for company, plant in (("2000","2*"),("7000","7*")):
            with patch.multiple(p,COMPANY=company,YEAR=2027,PERIOD=3), patch.object(p,"f",side_effect=lambda _s,path:gui(path)), patch.object(p,"ready"), patch.object(p,"status"), patch.object(p,"selection"), patch.object(p,"clear_material_filter"), patch.object(p,"verify_material_main"), patch.object(p,"report_result",return_value=NS(RowCount=0,VisibleRowCount=0)):
                s.FindById.return_value=None
                self.assertEqual(0,p.batch(s,1,2)["row_orders"])
                self.assertEqual(plant,controls["wnd[0]/usr/ctxtRT_WERKS-LOW"].Text)
                self.assertEqual("2027",controls["wnd[0]/usr/txtP_GJAHRV"].Text)
                self.assertEqual("03",controls["wnd[0]/usr/txtP_PERIOV"].Text)

    def test_known_information_popup_is_only_empty_after_verified_close(self):
        modal = NS(Type='GuiModalWindow', Text='Information')
        button = Mock(Type='GuiButton')
        for company in ('2000','7000'):
            with self.subTest(company=company), patch.multiple(p,COMPANY=company,YEAR=2026,PERIOD=12):
                s=Mock(Busy=False, Children=NS(Count=2), Info=NS(Transaction='KOC4'))
                s.FindById.side_effect=lambda path,_exists: {'wnd[1]':modal,'wnd[1]/tbar[0]/btn[0]':button}.get(path)
                button.reset_mock()
                with patch.object(p,'sig',return_value=True), patch.object(p,'dialog_fields',return_value=[p.KOC4_NO_DATA]), patch.object(p,'selection') as closed:
                    self.assertIsNone(p.report_result(s))
                    button.Press.assert_called_once()
                    closed.assert_called_once_with(s,'AFTER_NO_DATA')

    def test_unknown_or_similar_popup_never_gets_confirmed(self):
        for title, fields in [('Information',['No data for other area']),('Warning',[p.KOC4_NO_DATA]),('Information',[p.KOC4_NO_DATA,'confirmation'])]:
            modal=NS(Type='GuiModalWindow',Text=title)
            s=Mock(Busy=False,Children=NS(Count=2),Info=NS(Transaction='KOC4'))
            s.FindById.return_value=modal
            with patch.object(p,'sig',return_value=True), patch.object(p,'dialog_fields',return_value=fields):
                with self.assertRaisesRegex(RuntimeError,'KOC4_DIALOG_UNRECOGNIZED'):
                    p.report_result(s)
            s.FindById.assert_called_once_with('wnd[1]',False)

    def test_busy_is_waited_before_inspecting_result(self):
        class Waiting:
            checks=iter((True,True,False))
            @property
            def Busy(self): return next(self.checks)
        with patch.object(p.time,'sleep') as sleep:
            p.wait_idle(Waiting(),'AFTER_EXECUTE')
            self.assertEqual(sleep.call_count,2)

    def test_mixed_batches_empty_receipt_required_for_both_companies(self):
        for company in ('2000','7000'):
            with self.subTest(company=company):
                data=self.fixture([23])
                data['batches'][p.PRIORITY[company][0]].update(row_orders=0,empty_evidence='KOC4_NO_DATA_DIALOG')
                self.assertEqual(p.validate_result(data),['000000000023'])
                data['batches'][p.PRIORITY[company][0]]['empty_evidence']=None
                with self.assertRaisesRegex(RuntimeError,'KOC4_EMPTY_BATCH_NOT_VERIFIED'):
                    p.validate_result(data)

    def test_material_clear_covers_all_four_selection_tabs(self):
        picked=[]
        values={tab:NS(Text='populated',Changeable=True) for tab in p.MATERIAL_TABS}
        def field(_s,tab,*_args):
            picked.append(tab)
            slot=values[tab]
            return slot if slot.Text else None
        with patch.object(p,'material_value',side_effect=field),patch.object(p,'material_action') as check:
            p.scan_material(object(),True)
            self.assertEqual(check.call_count,4)
            self.assertEqual(set(picked),set(p.MATERIAL_TABS))
            self.assertTrue(all(x.Text=='' for x in values.values()))

    def test_material_reverification_rejects_hidden_value_without_editing(self):
        field=NS(Text='populated',Changeable=True)
        with patch.object(p,'material_value',side_effect=[None,None,None,field]),patch.object(p,'material_action') as action:
            with self.assertRaisesRegex(RuntimeError,'KOC4_MATERIAL_FILTER_NOT_EMPTY'):
                p.scan_material(object(),False)
            self.assertEqual(field.Text,'populated')
            action.assert_not_called()

if __name__ == "__main__":
    unittest.main()
