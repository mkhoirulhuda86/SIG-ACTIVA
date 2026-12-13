"""Synthetic layout/native parser boundary for the typed R1 overlay."""
import hashlib
import importlib.util
import json
from datetime import date
from pathlib import Path
import sys
import tempfile
import unittest
from openpyxl import Workbook
from openpyxl.formula.tokenizer import Tokenizer

script=Path(__file__).with_name('Render-Tb7000ScopedCoal.py')
spec=importlib.util.spec_from_file_location('tb7000_scoped',script)
m=importlib.util.module_from_spec(spec)
sys.modules[spec.name]=m
spec.loader.exec_module(m)
LOW='999-000-0001'
MEDIUM='999-000-0002'
JOB='12345678-1234-1234-1234-123456789abc'

def digest(raw):
    return hashlib.sha256(raw).hexdigest()

def fixture(folder,year,month,omission=False,deduct=False):
    scope={'companyCode':'7000','fiscalYear':year,'fiscalPeriod':month}
    prof=folder/'profile.json';p={'materials':{'low':m.normalized(LOW),'medium':m.normalized(MEDIUM)}}
    prof.write_text(json.dumps(p),encoding='utf-8')
    raw=folder/'KOB1.raw.tsv';raw.write_bytes(b'synthetic current native KOB1')
    source=digest(raw.read_bytes())
    form=dict(protocol=1,jobId=JOB,scope=scope,sourceSha256=source,baselineAdjustmentSha256='e'*64,
      masterRevision=5,submittedAt=1,adjustments=[],giCorrection={'rule':'LOW_NET_OF_MEDIUM_GI' if deduct else 'NO_GI_CORRECTION','reference':'Synthetic explicit GI'},
      prices=[{'material':m.normalized(x),'price':'10.0000','unit':'IDR/TON','reference':'Synthetic tested price'}
        for x in ([LOW] if omission else [LOW,MEDIUM])])
    if omission:
        form['dmoNoProductionGi']=dict(jobId=JOB,scope=scope,sourceSha256=source,material=MEDIUM,plant='9001',
            kob1Sha256=source,m1Sha256='b'*64,mb51Sha256='c'*64,**m.scope_window(scope))
    def sign():
        form['inputsSha256']=digest(json.dumps({k:v for k,v in form.items() if k!='inputsSha256'},ensure_ascii=False,
                       sort_keys=True,separators=(',',':')).encode('utf-8'))
        receipt['inputsSha256']=form['inputsSha256']
        if 'dmoNoProductionGi' in form: receipt['dmoNoProductionGiVerifiedSha256']=form['inputsSha256']
    receipt={'protocol':1,'jobId':JOB,'scope':scope,'sourceSha256':source,'captureSha256':'a'*64,
        'profileSha256':digest(prof.read_bytes()),'window':m.scope_window(scope),
        'omittedMaterial':m.normalized(MEDIUM) if omission else None}
    sign()
    w=Workbook();s=w.active;s.title='Batu bara'
    s['A3']=LOW;s['A33']=MEDIUM
    for start in (3,33):
        for target in range(1,13):
            s.cell(start+target,2,date(year,target,1))
            s.cell(start+target,7,4)  # unrelated historical fixture cells must remain
    gh=w.create_sheet('GHoPO')
    gh['B6']="=('Batu bara'!H7+'Batu bara'!H37)/1000"
    gh['B7']="=('Batu bara'!I7+'Batu bara'!I37)/1000"
    gh['L6']="=-'Batu bara'!D30/1000"
    gh['D19']='=L3+L6'
    gh['A1']=f'{year}-{month:02d}'
    tb=w.create_sheet('tb');tb['A2']='FS ITEM/ACCOUNT';tb['D1']='VARIANCE'
    tb['B1']=f'FY {year} 1 - {month}'
    tb['C1']=f'FY {year} 1 - {month-1}' if month>1 else f'FY {year-1} 1 - 12'
    rows=[['7000',year,month,material,quantity,'TON',amount,'IDR',f'KOB1 synthetic SHA256 {source}']
          for material,quantity,amount in [(LOW,'100.500','5000.00'),(MEDIUM,'25.200','1400.00')]
          if not omission or material!=MEDIUM]
    def reader(path,exact_scope,omitted):
        if path!=raw or exact_scope!=scope or omitted!=receipt['omittedMaterial']:
            raise AssertionError('Must re-read exact local native source and month')
        return {'sourceSha256':source,'rows':rows}
    verify=lambda wb,s: wb['GHoPO']['A1'].value==f'{s["fiscalYear"]}-{s["fiscalPeriod"]:02d}'
    render=lambda: m.render_scoped_coal(w,form,receipt,scope,JOB,prof,raw,reader,verify)
    return w,scope,form,receipt,rows,sign,render

class TypedRender(unittest.TestCase):
    def test_regular_months_find_by_label_and_keep_live_formulas(self):
        for year,month in [(2026,3),(2026,4),(2026,6),(2026,9),(2028,2),(2100,2)]:
            with self.subTest(year=year,month=month),tempfile.TemporaryDirectory() as d:
                w,scope,_,_,_,_,render=fixture(Path(d),year,month,deduct=True)
                result=render();l=3+month;r=33+month
                self.assertEqual(result['materialRows'],{m.normalized(LOW):l,m.normalized(MEDIUM):r})
                self.assertEqual(result['period'],year*100+month)
                coal=w['Batu bara']; native=w['DMO_SAP_SOURCE']
                self.assertEqual(native.max_row,3);self.assertEqual(native['C2'].value,month)
                self.assertEqual(w['GHoPO']['B6'].value,f"=('Batu bara'!H{l}+'Batu bara'!H{r})/1000")
                self.assertTrue(coal[f'C{l}'].value.endswith(f'-C{r}'))
                self.assertTrue(coal[f'D{l}'].value.endswith('-D30'))
                self.assertEqual(coal['D30'].value,f'=ROUND(D29*C{r},2)')
                self.assertIn(f"$A$3",coal[f'G{l}'].value)
                self.assertNotIn('$$',coal[f'G{l}'].value)
                for cell in [coal[f'{c}{i}'] for i in (l,r) for c in 'CDGHI']+[coal['D29'],coal['D30']]:
                    self.assertGreater(len(Tokenizer(cell.value).items),0)
                unused=3+(12 if month!=12 else 1)
                self.assertEqual(coal[f'G{unused}'].value,4)
    def test_omission_is_scoped_and_medium_cells_remain_blank_only_after_proof(self):
        for year,month in [(2026,9),(2026,4),(2028,2)]:
            with tempfile.TemporaryDirectory() as d:
                w,scope,form,receipt,rows,sign,render=fixture(Path(d),year,month,omission=True)
                result=render()
                row=33+month
                self.assertEqual(result['omitted'],m.normalized(MEDIUM))
                self.assertEqual(w['DMO_SAP_SOURCE'].max_row,2)
                self.assertTrue(all(w['Batu bara'][f'{column}{row}'].value is None for column in 'CDEFGHI'))
                self.assertEqual(w['DMO Verified No GI']['B2'].value,year*100+month)
    def test_unknown_medium_wrong_date_missing_label_and_gi_invalid_fail_before_overlay(self):
        scenarios=[
          lambda w,s,f,r,rows,sign:rows.pop(),
          lambda w,s,f,r,rows,sign:rows[0].__setitem__(2,12),
          lambda w,s,f,r,rows,sign:setattr(w['Batu bara']['B42'],'value',None),
          lambda w,s,f,r,rows,sign:setattr(w['GHoPO']['A1'],'value','2026-08'),
          lambda w,s,f,r,rows,sign:setattr(w['tb']['C1'],'value','FY 2026 1 - 7'),
          lambda w,s,f,r,rows,sign:f['prices'][0].__setitem__('price','99999.0000'),
        ]
        for change in scenarios:
            with tempfile.TemporaryDirectory() as d:
                w,s,f,r,rows,sign,render=fixture(Path(d),2026,9)
                change(w,s,f,r,rows,sign)
                sign()
                with self.assertRaises(ValueError):render()
                self.assertNotIn('DMO_SAP_SOURCE',w)
        with tempfile.TemporaryDirectory() as d:
            w,s,f,r,rows,sign,render=fixture(Path(d),2026,9,omission=True,deduct=True)
            with self.assertRaisesRegex(ValueError,'Medium omission'):render()

    def test_opening_month_calendar_is_supported_but_prior_year_semantics_are_not_assumed(self):
        with tempfile.TemporaryDirectory() as d:
            w,s,_,_,_,_,render=fixture(Path(d),2026,1)
            self.assertEqual(m.scope_window(s)['postingTo'],'2026-01-31')
            with self.assertRaisesRegex(ValueError,'Workbook fiscal source'):render()
            self.assertTrue(m.exact_tb_fiscal_header(w,s,lambda _w,scope,comparator:
                scope==s and comparator==(2025,12)))
            self.assertNotIn('DMO_SAP_SOURCE',w)

if __name__=='__main__':
    unittest.main()
