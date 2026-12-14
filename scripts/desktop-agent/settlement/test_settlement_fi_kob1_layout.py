import unittest
from types import SimpleNamespace

from settlement_fi_sap_transport import LAY, ReadOnlyFI


BASE = {'AUFNR','BUKRS','GJAHR','PERIO','BUDAT'}


class KOB1Layout(unittest.TestCase):
    def setup_transport(self, labels, transferred):
        trace = []
        obj = ReadOnlyFI.__new__(ReadOnlyFI)
        available = SimpleNamespace(RowCount=len(labels), GetCellValue=lambda i, column: labels[i])
        obj.press=lambda control, label: trace.append(('press', label))
        obj.check=lambda **kwargs: trace.append(('check', kwargs))
        obj.f=lambda control: available if control == LAY+'cntlCONTAINER1_LAYO/shellcont/shell' else self.fail(control)
        result = SimpleNamespace(ColumnOrder=transferred)
        obj.ready_grid=lambda: result
        return obj, available, trace

    def test_missing_area_not_requested_when_only_document_labels_available(self):
        obj, available, trace = self.setup_transport(['Business Transaction','Document Number'], BASE|{'BELNR','VRGNG'})
        grid, seen_area = obj.ensure_kob1_document_layout(SimpleNamespace(ColumnOrder=BASE))
        self.assertFalse(seen_area)
        self.assertEqual(grid.ColumnOrder, BASE|{'BELNR','VRGNG'})
        self.assertEqual(available.SelectedRows, '0,1')
        self.assertEqual([x[1] for x in trace if x[0]=='press'], ['Change Layout','Show selected fields','Transfer'])

    def test_area_visible_when_initial_layout_has_it(self):
        obj, _, trace = self.setup_transport([], None)
        grid = SimpleNamespace(ColumnOrder=BASE|{'BELNR','VRGNG','KOKRS'})
        self.assertEqual(obj.ensure_kob1_document_layout(grid), (grid, True))
        self.assertEqual(trace, [])

    def test_duplicate_layout_label_does_not_substitute_for_other_missing_label(self):
        obj, available, trace = self.setup_transport(['Document Number','Document Number'], None)
        with self.assertRaises(RuntimeError):
            obj.ensure_kob1_document_layout(SimpleNamespace(ColumnOrder=BASE))
        self.assertFalse(hasattr(available,'SelectedRows'))
        self.assertEqual([x[1] for x in trace if x[0]=='press'], ['Change Layout'])

    def test_company_period_order_and_date_are_still_mandatory(self):
        obj, _, _ = self.setup_transport([], None)
        with self.assertRaises(RuntimeError):
            obj.ensure_kob1_document_layout(SimpleNamespace(ColumnOrder=(BASE-{'BUKRS'})|{'BELNR','VRGNG'}))


if __name__=='__main__':
    unittest.main()
