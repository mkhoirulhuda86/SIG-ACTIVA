import unittest

from settlement_test_adapter import (
    Hold, classify_basic_list, koc_output, order_keys, parse_orders, table_orders, validate, validate_variant, verify_saved,
)


def line(name, value, sign="I", option="EQ"):
    return ["1000", name, "S", sign, option, value, ""]


class SettlementTestAdapterTests(unittest.TestCase):
    def test_only_test_run_and_strict_company(self):
        base = {"mode": "TEST_RUN", "company": "7000", "year": 2026, "period": 12}
        self.assertEqual(validate(base), base)
        for patch in ({"mode": "ACTUAL"}, {"company": "7001"}, {"period": 0}, {"period": True}, {"script": "unsafe.vbs"}):
            with self.assertRaises(Hold):
                validate(base | patch)

    def test_requires_complete_marker_for_correct_company(self):
        self.assertEqual(koc_output("TRIAL_KOC4_COMPLETE company=7000 outcome=NO_ORDERS orders=0\n", "7000"), 0)
        for bad in ("KOC4 partial", "TRIAL_KOC4_COMPLETE company=2000 outcome=KOC4_EXPORTED orders=7",
                    "TRIAL_KOC4_COMPLETE company=7000 outcome=NO_ORDERS orders=7"):
            with self.assertRaises(Hold):
                koc_output(bad, "7000")

    def test_order_numbers_keep_leading_zeros_and_are_unique(self):
        self.assertEqual(parse_orders("filename\n00007\n00008\n", 2), ["00007", "00008"])
        with self.assertRaises(Hold):
            parse_orders("00007\n7\n", 2)

    def test_does_not_change_company_or_other_criteria(self):
        before = [line("Company code", "7000"), line("Order", "00004"), line("Plant", "7*")]
        verify_saved(before, [line("Company code", "7000"), line("Order", "00007"), line("Plant", "7*")], ["7"], "7000")
        with self.assertRaises(Hold):
            validate_variant([line("Company code", "2000")], "7000")
        with self.assertRaises(Hold):
            verify_saved(before, [line("Company code", "7000"), line("Order", "00007"), line("Plant", "2*")], ["7"], "7000")

    def test_paged_table_keeps_2500_orders_including_last_clamped_page(self):
        values = [str(i).zfill(12) for i in range(1, 2501)] + [""] * 3

        class Bar:
            value = 0
            Maximum = len(values) - 8

            @property
            def Position(self):
                return self.value

            @Position.setter
            def Position(self, requested):
                self.value = min(requested, len(values) - 8)

        class Cell:
            def __init__(self, value):
                self.Text = value

        class Table:
            RowCount = len(values)
            VisibleRowCount = 8
            VerticalScrollbar = Bar()

            def GetCell(self, index, column):
                assert column == 1 and index < self.VisibleRowCount
                return Cell(values[index + self.VerticalScrollbar.Position])

        table = Table()
        actual = table_orders(lambda: table)
        self.assertEqual(actual, values[:-3])
        self.assertEqual(len(order_keys(actual)), 2500)
        with self.assertRaises(Hold):
            order_keys(actual + ["1"])

    def test_live_sap_scroll_clamps_before_reserved_blank_rows(self):
        class Table:
            RowCount = 19
            VisibleRowCount = 8
            Maximum = 11
            position = 0

            def __init__(self, values):
                self.values = values
                self.VerticalScrollbar = self

            @property
            def Position(self):
                return self.position

            @Position.setter
            def Position(self, n):
                self.position = min(n, max(0, len(self.values) - 1))

            def GetCell(self, i, col):
                from types import SimpleNamespace
                assert col == 1 and 0 <= i < self.VisibleRowCount
                pos = self.position + i
                return SimpleNamespace(Text=self.values[pos] if pos < len(self.values) else "")

        for count in [0, 4, 7]:
            with self.subTest(count=count):
                values = [str(x).zfill(12) for x in range(1, count + 1)]
                table = Table(values)
                self.assertEqual(table_orders(lambda: table), values)
                self.assertEqual(table.Position, 0)

    def test_empty_reserved_sap_rows_do_not_materialize(self):
        class Table:
            RowCount = 15
            VisibleRowCount = 8
            Maximum = 7
            Position = 0

            def __init__(self):
                self.VerticalScrollbar = self

            def GetCell(self, i, column):
                from types import SimpleNamespace
                assert column == 1
                assert i < (1 if self.Position == 7 else 8)
                return SimpleNamespace(Text="")

        table = Table()
        self.assertEqual(table_orders(lambda: table, lambda t: 1 if t.Position == 7 else 8), [])
        self.assertEqual(table.Position, 0)

    def test_readback_does_not_move_grid_or_cap_order_count(self):
        from settlement_test_adapter import grid_values_without_scroll, single_selection_count

        class Grid:
            RowCount = 2500

            @property
            def FirstVisibleRow(self):
                return 0

            def GetCellValue(self, i, col):
                assert col == "AUFNR"
                return str(i + 1).zfill(12)

        got = grid_values_without_scroll(Grid(), ("AUFNR",))
        self.assertEqual(len(got), 2500)
        self.assertEqual(got[-1], ["000000002500"])
        self.assertEqual(single_selection_count("Select Single Values (2500)"), 2500)
        self.assertEqual(single_selection_count("Select Single Values"), 0)
        with self.assertRaises(Hold):
            single_selection_count("Selection")

    def test_never_infers_success_from_title_only_or_conflicting_evidence(self):
        self.assertEqual(classify_basic_list({"Text": "Actual Settlement: Orders Basic list"}), "TEST_UNVERIFIED")
        self.assertEqual(classify_basic_list([{"Text": "Processing completed with no errors"}]), "TEST_PASSED")
        self.assertEqual(classify_basic_list({"Text": "Processing completed with errors"}), "TEST_EXCEPTION")
        self.assertEqual(classify_basic_list([{"Text": "Processing completed with errors"}, {"Text": "Processing completed with no errors"}]), "TEST_UNVERIFIED")


if __name__ == "__main__":
    unittest.main()
