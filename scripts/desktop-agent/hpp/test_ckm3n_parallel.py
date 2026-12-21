import pathlib
import tempfile
import unittest

from ckm3n_parallel import price, read_queue


class QueueTests(unittest.TestCase):
    def test_material_in_different_plants_is_not_a_duplicate(self):
        with tempfile.TemporaryDirectory() as scratch:
            d = pathlib.Path(scratch).resolve()
            batch = d / "CKM3N_LIST.tsv"
            batch.write_text(
                "".join(f"M001\t{p}\t{d / f'CKM3N_{p}_M001.tsv'}\n" for p in ("7301", "7302")),
                encoding="utf-16",
            )
            _, items = read_queue(batch)
            self.assertEqual([(m, p) for m, p, _ in items], [("M001", "7301"), ("M001", "7302")])
            batch.write_text(batch.read_text(encoding="utf-16") * 2, encoding="utf-16")
            with self.assertRaisesRegex(RuntimeError, "HPP_BATCH_DUPLICATE"):
                read_queue(batch)

    def test_existing_or_external_output_is_rejected(self):
        with tempfile.TemporaryDirectory() as scratch:
            d = pathlib.Path(scratch).resolve()
            batch = d / "CKM3N_LIST.tsv"
            target = d / "CKM3N_7301_M001.tsv"
            target.touch()
            batch.write_text(f"M001\t7301\t{target}\n", encoding="utf-16")
            with self.assertRaisesRegex(RuntimeError, "HPP_BATCH_TARGET"):
                read_queue(batch)
            batch.write_text(f"M001\t7301\t{d.parent / target.name}\n", encoding="utf-16")
            with self.assertRaisesRegex(RuntimeError, "HPP_BATCH_TARGET"):
                read_queue(batch)

    def test_missing_duplicate_or_non_idr_ending_is_rejected(self):
        with tempfile.TemporaryDirectory() as scratch:
            f = pathlib.Path(scratch) / "result.tsv"
            head = "Category\tPrice\tCurrency\n"
            valid = "Ending Inventory\t12.300,40\tIDR\n"
            for rows in ("", valid * 2, valid.replace("IDR", "USD")):
                f.write_text(head + rows, encoding="utf-16")
                with self.assertRaisesRegex(RuntimeError, "ENDING_INVENTORY_MISSING"):
                    price(f)
            f.write_text(head + valid, encoding="utf-16")
            self.assertEqual(price(f), ("12.300,40", "IDR"))


if __name__ == "__main__":
    unittest.main()
