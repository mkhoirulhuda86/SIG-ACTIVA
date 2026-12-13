from pathlib import Path
from decimal import Decimal
from openpyxl import Workbook,load_workbook
import re,sys,shutil
if len(sys.argv)!=5:
 raise ValueError('Usage: Prepare-Tb2000Inputs.py WORK_FOLDER ADIB_ROOT YEAR PERIOD')
root=Path(sys.argv[1]); local=Path(sys.argv[2]); year=int(sys.argv[3]); period=int(sys.argv[4])
if not 2000<=year<=2100 or not 2<=period<=12:raise ValueError('Adib TB 2000 supports periods 2–12 in this pilot')
ym=f'{year}{period:02}'
work=root/'raw-tb-attempt'
if root.name!='tb2000-native' or not root.is_dir():raise ValueError('expected private child folder named tb2000-native')
raw=work/'input/RAW_TB.xlsx'
tb=load_workbook(raw,read_only=True,data_only=True)
header=[' '.join(x.split()) for row in tb.active.iter_rows(max_row=2,values_only=True) for x in row if isinstance(x,str)]
if not {f'FY {year} 1 - {period}',f'FY {year} 1 - {period-1}','FS Item/Account'}.issubset(header):raise ValueError('wrong TB scope')
def parse(v):
 s=v.replace('\u2212','-').strip()
 if not s:return Decimal(0)
 if s.endswith('-'):s='-'+s[:-1].strip()
 if not re.fullmatch(r'[+-]?\d+(?:\.\d{3})*(?:,\d{1,3})?',s):
  raise ValueError('unrecognized SAP money format '+''.join('#' if c.isdecimal() else c if c in '+-., ' else '?' for c in s))
 return Decimal(s.replace('.','').replace(',','.'))
for source,name in [('ADUM','ADM'),('PSR','PSR'),('DRV','DRV')]:
 p=root/f'{source}-{ym}-native.tsv'
 rows=[l.split('\t') for l in p.read_text(encoding='utf-16').splitlines()]
 group='SI2000_'+name
 periods=[r for r in rows[:40] if len(r)>7 and re.search(r'Reporting Periods?:',r[1],re.I)]
 if len(periods)!=1 or [x.strip() for x in (periods[0][3],periods[0][6],periods[0][7])]!=[str(period),str(period),str(year)]:
  raise ValueError(f'{source}: wrong SAP reporting period')
 if not any(re.search(r'(?<!\w)'+group+r'(?!\w)',' '.join(r)) for r in rows[:40]):raise ValueError(f'{source}: wrong cost-center group')
 hs=[r for r in rows[:40] if len(r)>4 and r[1].strip()=='Cost Elements' and re.match(r'Act\.? Costs',r[4].strip(),re.I)]
 if len(hs)!=1: raise ValueError(f'{source}: wrong SAP columns')
 keys={}; debit=[]; before_debit=Decimal(0)
 for r in rows:
  if len(r)<5: continue
  if (m:=re.match(r'^\s*(\d{8})(?:\s|$)',r[1])):
   if m[1] in keys:raise ValueError('duplicate GL')
   keys[m[1]]=(r[1],parse(r[4]))
   if not debit:before_debit+=keys[m[1]][1]
  if re.fullmatch(r'\s*\*\s*Debit\s*',r[1],re.I):debit.append(parse(r[4]))
 if not keys or len(debit)!=1:raise ValueError(f'{source}: no accounts or independent debit control')
 gl6=sum((v for k,(_,v) in keys.items() if k.startswith('6')),Decimal(0))
 all_gl=sum((v for _,v in keys.values()),Decimal(0))
 if debit[0]!=before_debit:raise ValueError(f'{source}: subtotal differs from GL above the independent SAP Debit control')
 w=Workbook();s=w.active;s.title='Actual Postings';s.append(['Cost Center Group',group]);s.append(['Reporting Periods',f'{period} to {period}',str(year)]);s.append(['Cost Elements','Act. Costs'])
 for label,amount in keys.values():s.append([label,amount])
 s.append(['* Debit',debit[0]])
 out=work/'input'/f'RAW_{name}.xlsx'
 with out.open('xb') as f:w.save(f)
 print(f'CC_{source}_OK gl={len(keys)} debit_scope=ROWS_BEFORE_CONTROL')
for n in ['TB_TEMPLATE_2000.xlsx','tb_processor.ps1']:
 src=local/n; dest=work/n
 with src.open('rb') as inp,dest.open('xb') as out:shutil.copyfileobj(inp,out)
print('FRESH_4_INPUTS_READY')
