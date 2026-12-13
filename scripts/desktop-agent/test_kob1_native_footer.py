"""Synthetic fixtures for the strict V23 native footer (no SAP or workbook source data)."""
from pathlib import Path
import csv
import runpy
import tempfile
import unittest

v=runpy.run_path(str(Path(__file__).with_name("Verify-Tb7000NoProductionGi.py")))
fb=['BUDAT','PERIO','WERKS','MATNR','MAT_TXT','AUFNR','MBGBTR','USNAM','KSTAR','PRTKO','MEINB','BUKRS','CEL_KTXT','WOGBTR','WKGBTR','GKONT','GKONT_KTXT','OBJID','OBJ_TXT','EBELN']
fb0={k:'' for k in fb}
a=dict(fb0,BUDAT='03.10.2026',PERIO='010',WERKS='7702',MATNR='112-100-0009',AUFNR='1234567',MBGBTR='10,500',KSTAR='62110005',MEINB='TO',BUKRS='7000',WOGBTR='2600',WKGBTR='2600')
b=dict(a,AUFNR='1234568',MBGBTR='-1,500',WOGBTR='-100',WKGBTR='-100')
f=dict(fb0,MBGBTR='9,000',MEINB='TO',WOGBTR='25,00',WKGBTR='25,00')
sf=['row_index','BUDAT','AUFNR','KSTAR','BUKRS','WOGBTR']
native=[[str(i),*[r[k] for k in sf[1:-1]],s] for i,(r,s) in enumerate(zip([a,b,f],['2.600','-100','2.500']))]

class TestKob1NativeFooter(unittest.TestCase):
 def test_strict_footer_and_receipts(self):
  with tempfile.TemporaryDirectory(prefix='SyntheticKob1Foot-') as root:
   p=Path(root)
   def write(name,rows):
    with (p/name).open('w',encoding='utf-16',newline='') as h: csv.writer(h,delimiter='\t').writerows(rows)
   def case(rows,expected,side=native,orders=['1234567','1234568'],counts=None):
    write('KOB1.raw.tsv',[fb]+[[r[k] for k in fb] for r in rows])
    for name in ('KOB1.raw.tsv.meta.tsv','KOB1.bulk.XML.meta.tsv'):
     write(name,[[counts or len(rows),20]])
    write('KOB1.bulk.XML.sample.tsv',[sf]+side)
    write('COOIS.raw.tsv',[['AUFNR']]+[[x] for x in orders])
    try: actual=v['validate_low_only_kob1_preview'](p/'KOB1.raw.tsv')
    except (ValueError,OSError):actual=None
    assert actual==expected,(actual,expected)
   case([a,b,f],2)
   case([a,b],2)
   case([a,f,b],None)
   case([a,b,f,f],None)
   case([a,b,dict(f,WERKS='7702')],None)
   case([a,b,dict(f,WKGBTR='24,99')],None)
   case([a,b,dict(f,MBGBTR='9,001')],None)
   case([a,dict(b,KSTAR='62110004'),f],None)
   case([a,b,f],None,native[:-1]+[['2','','','','','2.499']])
   case([a,b,f],None,orders=['1234567'])
   case([a,b,f],None,counts=4)
   case([a,b,f],None,side=native[:-1])
