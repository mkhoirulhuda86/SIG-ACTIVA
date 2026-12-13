"""Offline parser for a future integrity-pinned native MB51 all-movement export.

No SAP UI, no upload, no production claims, no simulation-to-official conversion.
The caller must supply a native same-job receipt, the separately approved capture
collector pin, and the already verified native M1 workbook parser.
"""
import argparse
from calendar import monthrange
from collections import Counter
import csv
from datetime import date, datetime
from decimal import Decimal
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import re
import stat

MATERIAL = '112-100-0010'
PLANT = '7702'
MATERIAL_GL = '62110004'
PIN = re.compile(r'[0-9a-f]{64}')
UUID = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}')
BASENAME = re.compile(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,123}')
MB51_FIELDS = {'MATNR','WERKS','BUDAT','BWART','MBLNR','MJAHR','ZEILE','AUFNR','MENGE','MEINS','BUKRS','DMBTR','WAERS'}
MAX_NATIVE_ROWS = 300
NATIVE_LAYOUT = 'MB51_EN_MATDOC_ITEM_LAST_V1'
# Exact locally verified SAP Local File > Spreadsheet heading. SAP F1 verified
# terminal Item = Item in Material Document; the earlier Item is purchasing.
# The collector must prove this temporary field-catalog selection, not just rename an Item.
SAP_MB51_HEADER = (
    '', '', 'Material', '', 'Material Description', 'Mat. Doc.', 'Pstng Date', 'Order',
    'User Name', 'Time', 'Quantity', 'BUn', 'Doc.Header Text', 'Plnt', 'Amount in LC', 'PO',
    'MvT', 'Mvt Type Text', 'CoCd', 'Name 1', 'Vendor', 'Crcy', 'Entry Dte', 'Item',
    'Qty OPUn', 'MatYr', 'Asset', 'SLoc', 'Doc. Date', 'Item',
)
SAP_MB51_COLUMNS = dict(MATNR=2,MBLNR=5,BUDAT=6,AUFNR=7,MENGE=10,MEINS=11,
                        WERKS=13,DMBTR=14,BWART=16,BUKRS=18,WAERS=21,MJAHR=25,ZEILE=29)
KOB1_FIELDS = {'MATNR','KSTAR','BUKRS','WERKS','BUDAT','PERIO','AUFNR','MBGBTR','MEINB','WKGBTR'}


def must(condition, reason):
    if not condition:
        raise ValueError(reason)


def artifact(root, filename, started, limit):
    must(isinstance(filename,str) and BASENAME.fullmatch(filename), 'Invalid original artifact name')
    p = root / filename
    st = p.stat(follow_symlinks=False)
    must(p.resolve(strict=True).parent == root and stat.S_ISREG(st.st_mode)
         and not getattr(st,'st_file_attributes',0)&getattr(stat,'FILE_ATTRIBUTE_REPARSE_POINT',1024)
         and 0 < st.st_size <= limit and st.st_mtime >= started,
         'Original evidence is untrusted or stale')
    return p


def read_json(path):
    def unique(pairs):
        result = {}
        for key,value in pairs:
            must(key not in result,'Duplicate native receipt key')
            result[key] = value
        return result
    return json.loads(path.read_text(encoding='utf-8-sig'),object_pairs_hook=unique)


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def rows(path, expected, maximum):
    raw=path.read_bytes()
    enc='utf-16' if raw.startswith((b'\xff\xfe',b'\xfe\xff')) else 'utf-8-sig'
    reader=csv.DictReader(raw.decode(enc).splitlines(),delimiter='\t',strict=True)
    must(reader.fieldnames and len(set(reader.fieldnames))==len(reader.fieldnames)
         and expected.issubset(reader.fieldnames),'Unexpected native table columns')
    out=[]
    for row in reader:
        must(len(out)<maximum and None not in row and not any(value is None for value in row.values()),
             'Truncated, unbounded or malformed native table')
        out.append({k:v.strip() for k,v in row.items()})
    return out


def postdate(value):
    if re.fullmatch(r'\d{2}\.\d{2}\.\d{4}',value):
        return datetime.strptime(value,'%d.%m.%Y').date()
    must(re.fullmatch(r'\d{4}-\d{2}-\d{2}',value),'Unknown SAP posting-date format')
    return date.fromisoformat(value)


def normalized(material):
    return material.replace('-','')


def known_number(value):
    if value.endswith('-'):
        value='-'+value[:-1]
    must(re.fullmatch(r'-?\d{1,16}(?:\.\d{3})*(?:,\d{1,3})?',value),'Invalid native numeric evidence')
    return Decimal(value.replace('.','').replace(',','.'))


KOB1_FOOTER_FIELDS=frozenset(('MBGBTR','MEINB','WOGBTR','WKGBTR'))
KOB1_FULL_ALV_FIELDS=frozenset(('BUDAT','PERIO','WERKS','MATNR','MAT_TXT','AUFNR','MBGBTR','USNAM',
 'KSTAR','PRTKO','MEINB','BUKRS','CEL_KTXT','WOGBTR','WKGBTR','GKONT','GKONT_KTXT','OBJID','OBJ_TXT','EBELN'))
KOB1_ALV_SAMPLE_FIELDS=frozenset(('row_index','BUDAT','AUFNR','KSTAR','BUKRS','WOGBTR'))

def verify_kob1_native_footer(path, raw, quantity, amount):
    # The pinned GHoPO SpreadsheetML exporter retains the native ALV grand
    # total as a single final control. Its two IDR money cells are scaled by
    # 100, unlike the separately sampled rendered ALV and canonical details.
    # Accept only when all three sources reconcile exactly; never add the
    # control to the transaction count or calculated amounts.
    total=raw[-1]
    must(path.name=='KOB1.raw.tsv' and len(raw)>1 and set(total)==KOB1_FULL_ALV_FIELDS
         and {k for k,v in total.items() if v}==KOB1_FOOTER_FIELDS and total['MEINB']=='TO',
         'Unrecognized native KOB1 terminal control')
    must(known_number(total['MBGBTR'])==quantity and
         all(re.fullmatch(r'[0-9]{1,16},[0-9]{2}',total[k]) and known_number(total[k])*100==amount
             for k in ('WOGBTR','WKGBTR')),
         'KOB1 quantity or IDR grand total does not reconcile')
    for name in ('KOB1.raw.tsv.meta.tsv','KOB1.bulk.XML.meta.tsv'):
        side=artifact(path.parent,name,0,16384)
        reader=csv.reader(side.read_text(encoding='utf-16').splitlines(),delimiter='\t',strict=True)
        must(next(reader,None)==[str(len(raw)),str(len(total))],'KOB1 native and canonical row counts differ')
    sample_path=artifact(path.parent,'KOB1.bulk.XML.sample.tsv',0,2*1024*1024)
    sample=rows(sample_path,KOB1_ALV_SAMPLE_FIELDS,20000)
    must(len(sample)==len(raw) and all(set(r)==KOB1_ALV_SAMPLE_FIELDS and r['row_index']==str(i)
          for i,r in enumerate(sample)),'KOB1 requires the complete ordered ALV sample for a native footer')
    for true,view in zip(raw[:-1],sample[:-1],strict=True):
        must(all(true[k]==view[k] for k in ('BUDAT','AUFNR','KSTAR','BUKRS')) and
             known_number(view['WOGBTR'])==known_number(true['WOGBTR'])==known_number(true['WKGBTR']),
             'KOB1 canonical posting differs from its native ALV sample')
    must(not any(sample[-1][k] for k in ('BUDAT','AUFNR','KSTAR','BUKRS')) and
         known_number(sample[-1]['WOGBTR'])==amount,'Native KOB1 grand total is not independently corroborated')
    coois=rows(artifact(path.parent,'COOIS.raw.tsv',0,25*1024*1024),{'AUFNR'},10000)
    orders={r['AUFNR'] for r in coois if re.fullmatch(r'\d{6,13}',r['AUFNR'])}
    must(orders and all(r['AUFNR'] in orders for r in raw[:-1]),
         'KOB1 contains a posting outside the saved original COOIS scope')


def validate_low_only_kob1_preview(path):
    raw=rows(path,KOB1_FIELDS,20000)
    first=date(2026,10,1)
    last=date(2026,10,31)
    quantity=amount=Decimal(0);details=0
    has_footer=bool(raw and not raw[-1]['KSTAR'])
    for row in (raw[:-1] if has_footer else raw):
        must(row['KSTAR'] in {'62110005','62110004'},'Unexpected G/L in the two-material KOB1 scope')
        q=known_number(row['MBGBTR']); a=known_number(row['WKGBTR'])
        if not row['MATNR'] and q==a==0:
            continue
        must(row['KSTAR']=='62110005' and normalized(row['MATNR'])=='1121000009',
             'Partial capture is restricted to original Low only; Medium is not actively suppressed')
        must(row['BUKRS']=='7000' and row['WERKS']==PLANT and row['PERIO'].lstrip('0')=='10'
             and row['MEINB']=='TO' and first<=postdate(row['BUDAT'])<=last
             and re.fullmatch(r'\d{6,13}',row['AUFNR']),'Partial KOB1 posting scope does not match')
        quantity+=q; amount+=a; details+=1
    must(details>0 and quantity>0 and amount>0,'KOB1 does not prove a positive Low control')
    if has_footer:
        must(details==len(raw)-1,'Native KOB1 footer requires only verified detail before it')
        verify_kob1_native_footer(path,raw,quantity,amount)
    return details


def parse_native_export(path, native_count):
    must(type(native_count) is int and 1<=native_count<=MAX_NATIVE_ROWS,'MB51 native count is outside supported limit')
    body=Path(path).read_bytes()
    must(0<len(body)<=8*1024*1024 and body.startswith((b'\xff\xfe',b'\xfe\xff')),
         'Expected original SAP UTF-16 local spreadsheet export')
    lines=body.decode('utf-16').splitlines()
    must(len(lines)<=MAX_NATIVE_ROWS+20,'Unexpected SAP page boundary or size')
    table=[tuple(c.strip() for c in line.split('\t')) for line in lines]
    matches=[i for i,row in enumerate(table) if row==SAP_MB51_HEADER]
    must(len(matches)==1,'Strict SAP header or proven material-document Item column not found')
    h=matches[0]
    must(2<=h<=9,'Unexpected native report preamble')
    pre=[(lines[i],row) for i,row in enumerate(table[:h]) if lines[i].strip()]
    must(len(pre)==2 and bool(re.fullmatch(r'\d{2}\.\d{2}\.\d{4}\s+Dynamic List Display\s+1',pre[0][0].strip())),
         'Unexpected native SAP report preamble')
    caption=pre[1][1]
    must(len(caption)==len(SAP_MB51_HEADER) and caption[3]=='Material Document List' and caption[-1]=='1'
         and all(not value for i,value in enumerate(caption) if i not in {0,3,len(caption)-1})
         and bool(re.fullmatch(r'\d{2}\.\d{2}\.\d{4}',caption[0])),
         'Expected original Material Document List title')
    records=[];summary=None
    for row in table[h+1:]:
        if not any(row):
            continue
        if len(row)==25 and row[1]=='*' and all(not c for i,c in enumerate(row) if i not in {1,10,11,14,21,24}):
            must(summary is None and len(records)==native_count and row[11]=='TO' and row[21]=='IDR',
                 'Unexpected or inconsistent MB51 total row')
            summary=(known_number(row[10]),known_number(row[14]))
            if row[24]:
                known_number(row[24])
            continue
        must(summary is None and len(row)==len(SAP_MB51_HEADER) and len(records)<native_count
             and not row[0] and not row[1] and not row[3] and re.fullmatch(r'\d{10}',row[5]),
             'Unexpected structural row or incomplete MB51 export')
        records.append({key:row[pos] for key,pos in SAP_MB51_COLUMNS.items()})
    must(len(records)==native_count and summary is not None,
         'Native detail and total must match SAP List Status count')
    must(summary==(sum(known_number(r['MENGE']) for r in records),sum(known_number(r['DMBTR']) for r in records)),
         'SAP native detail amounts or quantities do not reconcile to its totals')
    return records


def verify(job_root, job_id, year, month, approved_collector, m1_detail):
    """Return only minimized evidence for a verified, original same-job source set.

    m1_detail is the existing integrity-pinned native tb_detail validator, not a
    user-supplied template. Original report bytes and receipt remain on the PC.
    The server will independently restrict which exact period can be enabled.
    """
    root=Path(job_root).absolute()
    must(root==root.resolve(strict=True) and isinstance(job_id,str) and UUID.fullmatch(job_id)
         and root.name==job_id,'Wrong capture job directory')
    must(type(year) is int and type(month) is int and 2000<=year<=2099 and 2<=month<=12,
         'Unverified fiscal month')
    must(isinstance(approved_collector,str) and PIN.fullmatch(approved_collector),'Collector is not approved')
    scope={'companyCode':'7000','fiscalYear':year,'fiscalPeriod':month}
    first=date(year,month,1)
    last=date(year,month,monthrange(year,month)[1])
    native=root/'tb7000-native'
    must(native.resolve(strict=True)==native,'Untrusted native capture workspace')
    cap_path=artifact(native,'verified-sap-capture.json',0,65536)
    capture=read_json(cap_path)
    started=capture.get('startedEpoch')
    nonce=capture.get('nonce')
    must(capture.get('status')=='SAP_CAPTURE_VERIFIED' and capture.get('protocol')==1
         and all(capture.get(k)==v for k,v in scope.items()) and isinstance(nonce,str)
         and re.fullmatch(r'[0-9a-f]{32}',nonce) and type(started) is int and started>0
         and cap_path.stat().st_mtime>=started,'Original checkpoint is missing or out of scope')
    request=artifact(root,'request.json',0,4096)
    must(read_json(request)==scope and digest(request)==capture.get('requestSha256'),
         'Evidence belongs to a different request')
    reports={}
    for key,mod,txn,sel in [('KOB1_COAL_GI','KOB1','KOB1','COAL_GI'),('M1_TB','M1','S_PL0_86000028','7000')]:
        marked=capture['reports'][key]
        receipt=read_json(artifact(native,mod+'-module.json',started,65536))
        must(receipt.get('nonce')==nonce and receipt['reports'][key]==marked,
             'Evidence differs from the original module receipt')
        must((marked.get('observedCompanyCode'),marked.get('observedFiscalYear'),marked.get('observedFiscalPeriod'),
              marked.get('transaction'),marked.get('selector'))==('7000',year,month,txn,sel),
             'Original report does not match SAP fiscal scope')
        src=artifact(native,marked['file'],started,25*1024*1024)
        must(digest(src)==marked.get('sha256'),'Original report bytes changed')
        reports[key]=(marked,src)
    kob,kob_x=reports['KOB1_COAL_GI']
    must((kob.get('observedPostingFrom'),kob.get('observedPostingTo'))==(first.isoformat(),last.isoformat()),
         'Original KOB1 posting dates not proved')
    kb=rows(kob_x,KOB1_FIELDS,20000)
    must(type(kob.get('rowCount')) is int,'KOB1 detail is incomplete')
    if kob.get('mediumProductionGiEvidenceRequired') is True and (year,month)==(2026,10):
        must(kob['rowCount']==validate_low_only_kob1_preview(kob_x),'KOB1 detail count changed')
    else:
        must(kb and kob['rowCount']==len(kb),'KOB1 detail count changed')
    low=0
    for row in kb:
        if row['KSTAR']==MATERIAL_GL or normalized(row['MATNR'])==normalized(MATERIAL):
            must(row['KSTAR']==MATERIAL_GL and not row['MATNR'] and known_number(row['MBGBTR'])==0
                 and known_number(row['WKGBTR'])==0,'Original KOB1 contains Medium evidence')
        if row['KSTAR']=='62110005' and normalized(row['MATNR'])=='1121000009':
            must(row['BUKRS']=='7000' and row['WERKS']==PLANT and row['PERIO'].lstrip('0')==str(month)
                 and row['MEINB']=='TO' and first<=postdate(row['BUDAT'])<=last
                 and re.fullmatch(r'\d{6,13}',row['AUFNR']),'KOB1 Low order scope does not match')
            low+=1
    must(low>0,'KOB1 has no valid Adib production controls')
    m1,m1_x=reports['M1_TB']
    amounts=m1_detail(m1_x,native=True,year=year,period=month)
    must(type(m1.get('rowCount')) is int and len(amounts)==m1['rowCount']
         and MATERIAL_GL in amounts and len(amounts[MATERIAL_GL])==3
         and all(x==0 for x in amounts[MATERIAL_GL]),'M1 does not explicitly verify Medium P&L zero')
    expected={'protocol':1,'jobId':job_id,'nonce':nonce,'scope':scope,'transaction':'MB51',
              'material':MATERIAL,'plant':PLANT,'postingFrom':first.isoformat(),'postingTo':last.isoformat(),
              'movementSelection':'ALL','selectionVerified':True,'exportComplete':True,
              'countMethod':'SAP_CLASSIC_LIST_STATUS','collectorSha256':approved_collector,
              'exportMethod':'SAP_NATIVE_DETAIL_TSV','nativeLayout':NATIVE_LAYOUT}
    mb=read_json(artifact(native,'mb51-native-receipt.json',started,16384))
    must(set(mb)==set(expected)|{'nativeCount','file','sha256'} and all(mb[k]==v for k,v in expected.items())
         and type(mb['selectionVerified']) is bool and type(mb['exportComplete']) is bool,
         'MB51 requires pinned full native export and verified all-movement selectors')
    n=mb['nativeCount']
    must(type(n) is int and 1<=n<=MAX_NATIVE_ROWS,'MB51 native positive list count not established')
    mb_x=artifact(native,mb['file'],started,8*1024*1024)
    mb_sha=digest(mb_x)
    must(mb_sha==mb['sha256'] and len({mb_sha,kob['sha256'],m1['sha256']})==3,
         'Independent MB51, KOB1 and M1 digests are required')
    raw=parse_native_export(mb_x,n)
    must(len(raw)==n,'MB51 detail differs from the native records count')
    minimized=[]; keys=set()
    for row in raw:
        when=postdate(row['BUDAT']); kind=row['BWART']
        key=tuple(row[k] for k in ('MBLNR','MJAHR','ZEILE'))
        must(re.fullmatch(r'\d{10}',key[0]) and re.fullmatch(r'\d{4}',key[1]) and re.fullmatch(r'[0-9]{1,4}',key[2]) and int(key[2])>0
             and key not in keys,'Missing or duplicate MB51 document item')
        keys.add(key)
        must(normalized(row['MATNR'])==normalized(MATERIAL) and row['WERKS']==PLANT
             and row['BUKRS']=='7000' and first<=when<=last and re.fullmatch(r'\d{3}',kind),
             'MB51 report contains a row outside the original material, plant or posting dates')
        must(kind not in {'261','262'},'MB51 contains a production-GI or reversal item')
        must(row['MEINS']=='TO' and row['WAERS']=='IDR','MB51 unit or currency does not match the native scope')
        known_number(row['MENGE']); known_number(row['DMBTR'])
        stable=json.dumps({k:row[k] for k in sorted(MB51_FIELDS)},separators=(',',':')).encode()
        minimized.append({'rowSha256':sha256(stable).hexdigest(),'material':MATERIAL,'plant':PLANT,
                          'postingDate':when.isoformat(),'movementType':kind})
    # Native stock movement rows retained as digests; no netting, IDs, prices or amounts exported.
    return {k:expected[k] for k in ('protocol','jobId','scope','collectorSha256','material','plant',
                                    'postingFrom','postingTo','movementSelection','selectionVerified','exportComplete')} | {
        'sourceSha256':kob['sha256'],'kob1Sha256':kob['sha256'],'m1Sha256':m1['sha256'],'mb51Sha256':mb_sha,
        'mb51NativeRows':n,'kob1DetailRows':0,'m1NonzeroRows':0,'m1ExplicitRows':1,'rows':minimized}


def main():
    parser=argparse.ArgumentParser()
    sub=parser.add_subparsers(dest='action',required=True)
    check=sub.add_parser('check-native-export')
    check.add_argument('file',type=Path)
    check.add_argument('count',type=int)
    partial=sub.add_parser('check-kob1-preview-partial')
    partial.add_argument('file',type=Path)
    # The caller must separately integrity-pin this executable before use.
    recompute=sub.add_parser('recompute')
    recompute.add_argument('job_root',type=Path)
    recompute.add_argument('job_id')
    recompute.add_argument('year',type=int)
    recompute.add_argument('month',type=int)
    recompute.add_argument('collector',type=Path)
    recompute.add_argument('collector_sha256')
    recompute.add_argument('m1_validator',type=Path)
    recompute.add_argument('m1_validator_sha256')
    args=parser.parse_args()
    if args.action=='check-native-export':
        rows=parse_native_export(args.file,args.count)
        print(json.dumps({'nativeRows':len(rows),'movementCounts':Counter(r['BWART'] for r in rows)},sort_keys=True))
        return
    if args.action=='check-kob1-preview-partial':
        p=artifact(args.file.absolute().parent.resolve(strict=True),args.file.name,0,25*1024*1024)
        print(json.dumps({'sourceSha256':digest(p),'detailRows':validate_low_only_kob1_preview(p),
                          'mediumProductionGiEvidenceRequired':True}))
        return
    for asset,expected in ((args.collector,args.collector_sha256),(args.m1_validator,args.m1_validator_sha256)):
        must(PIN.fullmatch(expected),'Missing approved executable digest')
        safe=artifact(asset.absolute().parent.resolve(strict=True),asset.name,0,8*1024*1024)
        must(safe==asset.absolute() and digest(safe)==expected,'Pinned executable changed')
    must(args.m1_validator.name=='Validate-Tb7000Live.py','Unrecognized approved M1 validator')
    mod=importlib.util.spec_from_file_location('approved_tb7000_m1',args.m1_validator)
    validator=importlib.util.module_from_spec(mod)
    mod.loader.exec_module(validator)
    out=verify(args.job_root,args.job_id,args.year,args.month,args.collector_sha256,validator.tb_detail)
    if (args.job_root/'form-resume.json').is_file():
        with (args.job_root/'dmo-no-production-gi-recomputed.json').open('x',encoding='utf-8') as f:
            json.dump(out,f,sort_keys=True,separators=(',',':'))
    else:
        print(json.dumps(out,sort_keys=True,separators=(',',':')))


if __name__=='__main__':
    try:
        main()
    except (ValueError, OSError, KeyError, TypeError, AttributeError) as err:
        raise SystemExit(f'MB51 local verification rejected: {err}') from None
