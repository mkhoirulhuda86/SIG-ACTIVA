from decimal import Decimal
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from unittest import TestCase, main
from zipfile import ZipFile
import sys

from openpyxl import Workbook, load_workbook

HERE = Path(__file__).parent
NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'


class Tb2000Bridge(TestCase):
    def setUp(self):
        self.scratch = TemporaryDirectory()
        self.addCleanup(self.scratch.cleanup)
        self.root = Path(self.scratch.name) / 'tb2000-native'
        self.raw = self.root / 'raw-tb-attempt' / 'input'
        self.raw.mkdir(parents=True)
        self.adib = Path(self.scratch.name) / 'adib'
        self.adib.mkdir()
        for name in ('tb_processor.ps1', 'TB_TEMPLATE_2000.xlsx'):
            (self.adib / name).write_text('fixture only')
        book = Workbook()
        book.active.append([None, None, None, 'FY 2026 1 - 11', 'FY 2026 1 - 10', 'Variance'])
        book.active.append(['Currency', 'Currency Type', 'FS Item/Account', '1 IDR'])
        book.save(self.raw / 'RAW_TB.xlsx')
        for src, group in [('ADUM','ADM'), ('PSR','PSR'), ('DRV','DRV')]:
            rows = [
                ['', 'Reporting Periods:', '', '11', 'to', '', '11', '2026'],
                ['', 'Cost Centers/Groups', '', 'SI2000_' + group, ''],
                ['', 'Cost Elements', '', '', 'Act. Costs'],
                ['', '  60000001 GL6', '', '', '100.000'],
                ['', '  60000002 GL6', '', '', '25.000-'],
                ['', '*  Debit', '', '', '75.000'],
                ['', '  70000001 statistical', '', '', '-200'],
            ]
            (self.root / f'{src}-202611-native.tsv').write_text(
                '\n'.join('\t'.join(row) for row in rows), encoding='utf-16'
            )

    def prepare(self,period='11'):
        return run([sys.executable,str(HERE / 'Prepare-Tb2000Inputs.py'),
                    str(self.root),str(self.adib),'2026',period],capture_output=True,text=True)

    def test_preparation_checks_control_and_keeps_statistical_evidence(self):
        result = self.prepare()
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertIn('FRESH_4_INPUTS_READY',result.stdout)
        sheet=load_workbook(self.raw/'RAW_ADM.xlsx',read_only=True,data_only=True).active
        vals=dict(sheet.iter_rows(min_row=4,max_col=2,values_only=True))
        self.assertEqual(vals['* Debit'],75000)
        self.assertEqual(vals['  70000001 statistical'],-200)
        self.assertEqual(Decimal(vals['  60000001 GL6'])+Decimal(vals['  60000002 GL6']),75000)

    def test_fails_wrong_scope_and_detects_bad_independent_control(self):
        self.assertIn('wrong TB scope',self.prepare(period='10').stderr)
        path=self.root/'ADUM-202611-native.tsv'
        path.write_text(path.read_text(encoding='utf-16').replace('75.000','76.000'),encoding='utf-16')
        self.assertIn('subtotal differs',self.prepare().stderr)
        self.assertFalse((self.raw/'RAW_ADM.xlsx').exists())

    def test_namespace_normalization_preserves_workbook_cells(self):
        old=self.root/'legacy.xlsx'
        new=self.root/'normalized.xlsx'
        with ZipFile(old,'w') as z:
            for n in range(1,8):
                z.writestr(f'xl/worksheets/sheet{n}.xml',
                    f'<x:worksheet xmlns:x="{NS}"><x:sheetData><x:row r="1">'
                    f'<x:c r="A1" t="inlineStr"><is xmlns="{NS}"><t>FY 2026 1 - 11</t></is></x:c>'
                    f'<x:c r="B1"><f xmlns="{NS}">1+2</f><v xmlns="{NS}">3</v></x:c>'
                    '</x:row></x:sheetData></x:worksheet>')
        res=run([sys.executable,str(HERE/'Normalize-Tb2000Excel.py'),str(old),str(new)],
                capture_output=True,text=True)
        self.assertEqual(res.returncode,0,res.stderr)
        with ZipFile(new) as z:
            xml=z.read('xl/worksheets/sheet1.xml')
            self.assertIn(b'<x:is><x:t>FY 2026 1 - 11</x:t></x:is>',xml)
            self.assertIn(b'<x:f>1+2</x:f><x:v>3</x:v>',xml)


if __name__=='__main__':
    main()
