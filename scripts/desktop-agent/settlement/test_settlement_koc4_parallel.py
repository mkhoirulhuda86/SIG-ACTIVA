"""Offline tests of both production KOC4 scopes."""
import unittest
from unittest.mock import Mock, patch
from types import SimpleNamespace as NS
import settlement_koc4_parallel as p
import settlement_test_adapter as shared

class ParallelTest(unittest.TestCase):
    def fixture(self, orders):
        return dict(status="OK", created=3, windows_left=0, finished_batches=9,
                    unique_orders=len(orders), orders=orders,
                    batches=[dict(batch=f"PM{lo:02d}-PM{hi:02d}") for lo,hi in p.GROUPS])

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
                        dict(windows_left=1),dict(orders=[23,23],unique_orders=2),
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
        s=Mock(); s.Info.Transaction="KOC4"
        controls={}
        def gui(path):
            if path==p.GRID: return NS(RowCount=0,VisibleRowCount=0)
            if path not in controls: controls[path]=Mock()
            return controls[path]
        for company, plant in (("2000","2*"),("7000","7*")):
            with patch.multiple(p,COMPANY=company,YEAR=2027,PERIOD=3), patch.object(p,"f",side_effect=lambda _s,path:gui(path)), patch.object(p,"ready"), patch.object(p,"status"):
                s.FindById.return_value=None
                self.assertEqual(0,p.batch(s,1,2)["row_orders"])
                self.assertEqual(plant,controls["wnd[0]/usr/ctxtRT_WERKS-LOW"].Text)
                self.assertEqual("2027",controls["wnd[0]/usr/txtP_GJAHRV"].Text)
                self.assertEqual("03",controls["wnd[0]/usr/txtP_PERIOV"].Text)

if __name__ == "__main__":
    unittest.main()
