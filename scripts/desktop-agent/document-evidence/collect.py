"""Collect read-only FBL3N evidence and return only non-identifying aggregates."""
import argparse
import calendar
from collections import defaultdict
from datetime import date
from decimal import Decimal
import json
import os
from pathlib import Path
import re
import subprocess
import time
from uuid import uuid4
import xml.etree.ElementTree as ET

from normal_save import windows_api

NS = '{urn:schemas-microsoft-com:office:spreadsheet}'
REQUIRED = ('Company Code','G/L Account','Posting Period','Document Number','Document Type',
            'Posting Date','Amount in local currency','Document Header Text','Text','Cost Center')
MONEY = re.compile(r'-?[0-9]{1,18}(?:\.[0-9]{1,2})?\Z')
CUES = [
    ('VEHICLE_TAX', r'\b(?:PKB|STNK|SWDKLLJ|PAJAK KENDARAAN)\b'),
    ('WATER_BILL', r'\b(?:PDAM|TAGIHAN AIR)\b'),
    ('SOCIAL_PROGRAM', r'\b(?:TJSL|CSR|KEG RMDHN|KAMPUNG RAMADAN)\b'),
    ('FREIGHT', r'\b(?:FREIGHT|ANGKUTAN|ONGKOS ANGKUT|TRUCK FREIGHT)\b'),
    ('CORRECTION', r'\b(?:KOREKSI|KOR|CORRECTION|REKLASIFIKASI|RECLASS)\b'),
    ('ACCRUAL', r'\b(?:AKRUAL|ACCRUAL|ACCRUED|PCD)\b'),
    ('INVOICE', r'\b(?:TAGIHAN|FAKTUR|INVOICE|BILLING)\b'),
]
def classify(header, item):
    combined = ' '.join((header, item)).upper()
    return next((kind for kind,pattern in CUES if re.search(pattern,combined)), 'OTHER')

def normalize(s):
    s = s.strip().upper()
    s = re.sub(r'\b(?:JANUARI|FEBRUARI|MARET|APRIL|MEI|JUNI|JULI|AGUSTUS|SEPTEMBER|OKTOBER|NOVEMBER|DESEMBER|JUNE|JULY|JUN|JUL)\b','[MONTH]',s)
    s = re.sub(r'\b(?:[0-3]?\d[./-])?(?:0[1-9]|1[0-2])[./-](?:20\d{2}|\d{2})\b','[PERIOD]',s)
    return ' '.join(s.split())

def validate_period(p):
    y,m=p.get('fiscalYear'),p.get('fiscalPeriod')
    if type(y) is not int or type(m) is not int or not 2000<=y<=2100 or not 1<=m<=12:
        raise ValueError('INVALID_FISCAL_PERIOD')
    return date(y,m,1),date(y,m,calendar.monthrange(y,m)[1])

def parse_xml(path, company, gl, low, high):
    if path.is_symlink() or not 0<path.stat().st_size<=30*1024*1024:
        raise ValueError('INVALID_FBL_FILE')
    raw=path.read_bytes()
    if re.search(rb'<!\s*(?:DOCTYPE|ENTITY)',raw.replace(b'\x00',b''),re.I):
        raise ValueError('UNEXPECTED_DECLARATION')
    root=ET.fromstring(raw)
    if root.tag!=NS+'Workbook': raise ValueError('INVALID_FBL_LAYOUT')
    rows=[]; tables=0
    for table in root.findall('./'+NS+'Worksheet/'+NS+'Table'):
        header=None
        for node in table.findall(NS+'Row'):
            vals=['']*80;cursor=0
            for cell in node.findall(NS+'Cell'):
                ix=int(cell.get(NS+'Index',str(cursor+1)))-1
                if not cursor<=ix<len(vals):raise ValueError('INVALID_FBL_COLUMN')
                data=cell.find(NS+'Data')
                vals[ix]=(data.text or '').strip() if data is not None else ''
                cursor=ix+1
            if all(col in vals for col in REQUIRED):
                if header or any(vals.count(col)!=1 for col in REQUIRED):raise ValueError('AMBIGUOUS_HEADERS')
                header={col:vals.index(col) for col in REQUIRED};tables+=1
                continue
            if not any(vals):continue
            if header is None:raise ValueError('UNKNOWN_POPULATED_SHEET')
            r={k:vals[i] for k,i in header.items()}
            doc=r['Document Number']
            if not doc and (not r['Company Code'] and not r['G/L Account'] or r['Company Code'] in ('Total','Subtotal') and not r['G/L Account']):continue
            if not re.fullmatch(r'\d{1,14}',doc) or (r['Company Code'],r['G/L Account'])!=(company,gl):
                raise ValueError('SCOPE_MISMATCH')
            stamp=r['Posting Date']
            if not re.fullmatch(r'\d{4}-\d{2}-\d{2}(?:T[0-9:.]+)?',stamp):raise ValueError('INVALID_POSTING_DATE')
            if not low<=date.fromisoformat(stamp[:10])<=high or not r['Posting Period'].isdigit() or int(r['Posting Period'])!=low.month:
                raise ValueError('POSTING_PERIOD_MISMATCH')
            if not MONEY.fullmatch(r['Amount in local currency']) or not re.fullmatch(r'[A-Z0-9]{2}',r['Document Type']):
                raise ValueError('INVALID_AMOUNT_OR_TYPE')
            header_text,item_text=r['Document Header Text'],r['Text']
            key=(r['Cost Center'],normalize(header_text),normalize(item_text),r['Document Type'],classify(header_text,item_text))
            rows.append((key,Decimal(r['Amount in local currency'])))
    if tables!=1 or not 0<len(rows)<=50000: raise ValueError('EMPTY_OR_PARTIAL_FBL_EXPORT')
    return rows

def compact(gl, before, after):
    totals=defaultdict(lambda:[Decimal(0),Decimal(0)])
    for ix, rows in enumerate((before,after)):
        for key,amount in rows: totals[key][ix]+=amount
    ranked=sorted(totals.items(),key=lambda item:(-abs(item[1][1]-item[1][0]),item[0]))
    keep=ranked[:159]; tail=ranked[159:]
    if tail:
        keep.append((('','','','ZZ','OTHER'),[sum((v[ix] for _,v in tail),Decimal(0)) for ix in (0,1)]))
    return {'gl':gl,'status':'EXPORTED','before':format(sum((a for _,a in before),Decimal(0)),'.2f'),
            'after':format(sum((a for _,a in after),Decimal(0)),'.2f'),'beforeCount':len(before),'afterCount':len(after),
            'items':[{'kind':k[-1],'type':k[-2],'before':format(v[0],'.2f'),'after':format(v[1],'.2f')} for k,v in keep]}

def extract(directory, company, gl, low, high):
    name=f'SIG-FBL3N-{gl}-{low:%Y%m}-{uuid4().hex[:12]}.XML'
    target=directory/name
    marker=target.with_suffix('.save-ready')
    dialogs,save=windows_api()
    if dialogs() or target.exists() or marker.exists():raise RuntimeError('SAVE_WINDOW_NOT_CLEAR')
    cscript=Path(os.environ['WINDIR'])/'System32'/'cscript.exe'
    script=Path(__file__).with_name('Export-DocumentEvidence.vbs')
    log=directory/(name+'.log')
    with log.open('x',encoding='ascii') as stream:
        p=subprocess.Popen([str(cscript),'//nologo','//T:105',str(script),str(directory),gl,company,
                           low.strftime('%d.%m.%Y'),high.strftime('%d.%m.%Y'),name],stdout=stream,stderr=stream)
        started=time.monotonic(); handled=False
        try:
            while p.poll() is None:
                if time.monotonic()-started>115:raise TimeoutError('SAP_EXPORT_TIMEOUT')
                if not handled and not target.exists() and marker.is_file() and not marker.is_symlink() and marker.read_bytes()==b'XML':
                    found=dialogs()
                    if len(found)==1:
                        handle,owner=next(iter(found.items()));save(handle,owner,target);handled=True
                time.sleep(.2)
        finally:
            if p.poll() is None:
                p.terminate()
                p.wait(timeout=10)
        if p.returncode!=0:raise RuntimeError('FBL3N_DID_NOT_RETURN_HOME')
    steps=log.read_text(encoding='ascii',errors='replace').splitlines()
    if 'FBL_EXPORTS_AND_HOME' not in steps or 'FBL_SCOPE_OK '+gl not in steps:raise RuntimeError('MISSING_SAP_RECEIPT')
    if 'FBL_EXACT_NO_ITEMS' in steps and not target.exists():return []
    count=[int(m.group(1).replace(',','').replace('.','')) for line in steps
           if (m:=re.fullmatch(r'FBL_RESULT=([0-9.,]+) items displayed',line,re.I))]
    if len(count)!=1:raise RuntimeError('MISSING_SAP_ROW_COUNT')
    rows=parse_xml(target,company,gl,low,high)
    if len(rows)!=count[0]:raise RuntimeError('FBL3N_ROW_COUNT_MISMATCH')
    # Excel may never register itself in the ROT. Never close on uncertain ownership.
    try:
        from win32com.client import GetActiveObject
        book=next((w for w in GetActiveObject('Excel.Application').Workbooks if Path(w.FullName).resolve()==target and w.Saved),None)
        if book is not None:book.Close(False)
    except Exception:
        pass
    return rows

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--request',type=Path,required=True);p.add_argument('--result',type=Path,required=True)
    a=p.parse_args()
    if os.name!='nt':raise ValueError('WINDOWS_REQUIRED')
    request=a.request.resolve(strict=True);output=a.result.absolute()
    if output.parent.resolve(strict=True)!=request.parent or output.name!='result.json' or output.exists():
        raise ValueError('INVALID_OUTPUT_PATH')
    if request.stat().st_size>65536:raise ValueError('REQUEST_TOO_LARGE')
    plan=json.loads(request.read_text(encoding='utf-8-sig'))
    company=plan.get('companyCode'); accounts=plan.get('accounts')
    if plan.get('version')!=1 or company not in ('7000','2000') or plan.get('currency')!='IDR' or not isinstance(accounts,list) or not 1<=len(accounts)<=8:
        raise ValueError('INVALID_PLAN')
    gls=[x.get('gl') for x in accounts]
    if len(set(gls))!=len(gls) or any(not isinstance(g,str) or not re.fullmatch(r'\d{6,10}',g) for g in gls):raise ValueError('INVALID_ACCOUNTS')
    old,new=validate_period(plan['previous']),validate_period(plan['current'])
    if 12*new[0].year+new[0].month-(12*old[0].year+old[0].month)!=1:raise ValueError('INVALID_COMPARATOR')
    results=[]; ready=True; overall=time.monotonic()
    for gl in gls:
        if time.monotonic()-overall>23*60:ready=False
        try:
            entry=compact(gl,extract(request.parent,company,gl,*old),extract(request.parent,company,gl,*new)) if ready else {'gl':gl,'status':'NO_EXPORT'}
        except (ValueError,OSError,RuntimeError,TimeoutError):
            entry={'gl':gl,'status':'NO_EXPORT'}
            ready=False  # No further SAP commands when successful return is not established.
        results.append(entry)
    with output.open('x',encoding='utf-8') as f:json.dump({'format':'SIG_FBL3N_JOURNAL_V1','accounts':results},f,separators=(',',':'))

if __name__=='__main__':
    main()
