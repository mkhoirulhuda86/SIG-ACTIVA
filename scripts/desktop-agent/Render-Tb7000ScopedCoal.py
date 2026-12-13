"""Pure offline typed R1 coal overlay. Caller owns pinned native parsing/scope
checks, exclusive output, Excel recalculation, reconciliation and archival.
This module has no SAP UI, I/O beyond original bound artifacts, or network.
"""
from calendar import monthrange
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal, ROUND_HALF_UP
from hashlib import sha256
import json
from pathlib import Path
import re
import stat

HASH=re.compile(r'[a-f0-9]{64}')
UUID=re.compile(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}')
CENT=Decimal('.01')
INPUTS='DMO Approved Inputs'
SOURCE='DMO_SAP_SOURCE'
HEADER=['Company Code','Fiscal Year','Fiscal Period','Material','Quantity','Quantity Unit','SAP Amount','Currency','SAP Report Reference']
MONTH_LABELS=(
 ('jan','january','januari'),('feb','february','februari'),('mar','march','maret'),
 ('apr','april'),('mei','may'),('jun','june','juni'),('jul','july','juli'),
 ('agu','agt','ags','aug','august','agustus'),('sep','sept','september'),
 ('okt','oct','oktober','october'),('nov','november'),('des','dec','desember','december'),
)

def check(condition, message):
    if not condition:
        raise ValueError(message)

def match(pattern, text):
    return isinstance(text,str) and re.fullmatch(pattern,text) is not None

def normalized(text):
    return text.replace('-','') if isinstance(text,str) else ''

def scope_window(scope):
    check(isinstance(scope,dict) and set(scope)=={'companyCode','fiscalYear','fiscalPeriod'} and
          scope['companyCode']=='7000' and type(scope['fiscalYear']) is int and 2000<=scope['fiscalYear']<=2100 and
          type(scope['fiscalPeriod']) is int and 1<=scope['fiscalPeriod']<=12,'Invalid typed TB7000 scope')
    year,month=scope['fiscalYear'],scope['fiscalPeriod']
    return {'postingFrom':date(year,month,1).isoformat(),
            'postingTo':date(year,month,monthrange(year,month)[1]).isoformat()}

def artifact(path, max_size):
    path=Path(path).absolute()
    details=path.stat(follow_symlinks=False)
    check(path.resolve(strict=True)==path and stat.S_ISREG(details.st_mode) and
          not getattr(details,'st_file_attributes',0)&getattr(stat,'FILE_ATTRIBUTE_REPARSE_POINT',1024) and
          0<details.st_size<=max_size,'Unexpected local artifact')
    return path,path.read_bytes()

def safe_ref(value):
    return isinstance(value,str) and 5<=len(value.strip())<=160 and not value.lstrip().startswith(('=','+','-','@')) and not re.search(r'[\x00-\x1f\x7f]',value)

def typed_decimal(val, integer, scale):
    check(match(rf'(?:0|[1-9]\d{{0,{integer-1}}})(?:\.\d{{1,{scale}}})?',val),
          'Native coal amount/quantity or approved price has invalid precision')
    value=Decimal(val)
    check(value>0,'Missing or non-positive coal data is not zero')
    return value

@dataclass(frozen=True)
class ActiveMaterial:
    material:str
    quantity:Decimal
    amount:Decimal
    price:Decimal
    price_reference:str
    report_reference:str
    native_row:tuple

def bind_sources(snapshot, receipt, request_scope, job_id, profile_path, kob1_path, load_native_rows):
    """`load_native_rows` is an injected, already pinned native KOB1 parser.
    It must re-read the provided original file for exact scope and report ID;
    the omission key is permitted only after the offline proof verifier passes.
    Return existing native parser output: sourceSha256 and DMO_SAP_SOURCE rows.
    No worksheet cache, supplied arbitrary row list, or zero placeholders.
    """
    window=scope_window(request_scope)
    check(match(UUID,job_id) and isinstance(snapshot,dict) and isinstance(receipt,dict),'Invalid original job evidence')
    profile_path,profile_bytes=artifact(profile_path,65536)
    profile=json.loads(profile_bytes.decode('utf-8-sig'))
    check(isinstance(profile,dict) and set(profile.get('materials',{}))=={'low','medium'},'Missing approved material roles')
    low,medium=(profile['materials'][k] for k in ('low','medium'))
    check(all(match(r'\d{10}',m) for m in (low,medium)) and low!=medium,'Invalid approved material roles')
    source=snapshot.get('sourceSha256'); inputs=snapshot.get('inputsSha256')
    known={'protocol','jobId','scope','sourceSha256','captureSha256','profileSha256','window','inputsSha256','omittedMaterial'}
    has_omission='dmoNoProductionGi' in snapshot
    if has_omission:
        known.add('dmoNoProductionGiVerifiedSha256')
    check(set(receipt)==known and receipt.get('protocol')==1 and receipt.get('jobId')==job_id==snapshot.get('jobId') and
          receipt.get('scope')==request_scope==snapshot.get('scope') and receipt.get('window')==window and
          all(match(HASH,x) for x in (source,inputs,receipt.get('captureSha256'))) and
          receipt.get('sourceSha256')==source and receipt.get('inputsSha256')==inputs and
          receipt.get('profileSha256')==sha256(profile_bytes).hexdigest() and
          not any(k in snapshot for k in ('provenance','dmoInactivity')),'Authenticated form or native receipt changed')
    declared={k:v for k,v in snapshot.items() if k!='inputsSha256'}
    match_digest=sha256(json.dumps(declared,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False)
                        .encode('utf-8')).hexdigest()
    check(match_digest==inputs,'Canonical authenticated form digest changed')
    gi=snapshot.get('giCorrection')
    check(isinstance(gi,dict) and set(gi)=={'rule','reference'} and safe_ref(gi.get('reference')) and
          gi.get('rule') in ('NO_GI_CORRECTION','LOW_NET_OF_MEDIUM_GI'),'GI rule must be explicitly approved')
    omitted=receipt['omittedMaterial']
    if has_omission:
        proof=snapshot['dmoNoProductionGi']
        check(omitted==medium and gi['rule']=='NO_GI_CORRECTION' and receipt['dmoNoProductionGiVerifiedSha256']==inputs and
              isinstance(proof,dict) and proof.get('jobId')==job_id and proof.get('scope')==request_scope and
              proof.get('sourceSha256')==source and normalized(proof.get('material'))==medium and
              all(proof.get(k)==v for k,v in window.items()),'No independently verified same-period Medium omission')
    else:
        check(omitted is None,'Omission was not part of the signed form')
    kob1_path,raw=artifact(kob1_path,25*1024*1024)
    check(sha256(raw).hexdigest()==source,'Original KOB1 bytes differ')
    parsed=load_native_rows(kob1_path,dict(request_scope),omitted)
    check(isinstance(parsed,dict) and parsed.get('sourceSha256')==source and isinstance(parsed.get('rows'),list) and
          not parsed.get('inactiveWithM1Sha256'),'No complete trusted KOB1 rows')
    active={low} if omitted else {low,medium}
    prices={}
    for p in snapshot.get('prices',[]):
        check(isinstance(p,dict) and set(p)=={'material','price','unit','reference'} and
              normalized(p['material']) in active and normalized(p['material']) not in prices and
              p['unit']=='IDR/TON' and safe_ref(p['reference']),'Missing or ambiguous signed price')
        prices[normalized(p['material'])]=p
    check(set(prices)==active,'All proven active prices are required')
    values={}
    for row in parsed['rows']:
        check(isinstance(row,(tuple,list)) and len(row)==9,'Wrong KOB1 audit row shape')
        company,year,month,mat,q,unit,a,currency,evidence=row
        aid=normalized(mat)
        check((company,year,month,unit,currency)==('7000',request_scope['fiscalYear'],request_scope['fiscalPeriod'],'TON','IDR') and
              aid in active and aid not in values and safe_ref(evidence) and source in evidence and evidence.startswith('KOB1 '),
              'Wrong KOB1 scope or unverified native material')
        p=prices[aid]
        values[aid]=ActiveMaterial(mat,typed_decimal(q,9,6),typed_decimal(a,16,2),typed_decimal(p['price'],10,4),
                                   p['reference'],evidence,tuple(row))
    check(set(values)==active,'Native material is missing and cannot be treated as zero')
    return values, low, medium, gi

def find_month(sheet, material, scope, expected_materials):
    anchors=[r for r in range(1,sheet.max_row+1) if normalized(sheet.cell(r,1).value)==material]
    check(len(anchors)==1,'R1 material section is missing or duplicated')
    start=anchors[0]
    end=next((r for r in range(start+1,sheet.max_row+1)
              if normalized(sheet.cell(r,1).value) in expected_materials or
                 match(r'\d{3}-?\d{3}-?\d{4}',sheet.cell(r,1).value)),sheet.max_row+1)
    month,year=scope['fiscalPeriod'],scope['fiscalYear']
    def selected(value):
        if isinstance(value,(date,datetime)):
            return value.year==year and value.month==month
        return isinstance(value,str) and value.strip().lower().rstrip('.') in MONTH_LABELS[month-1]
    matches=[r for r in range(start+1,end) if selected(sheet.cell(r,2).value)]
    check(len(matches)==1,'R1 month label must be explicit and unique; never infer blanks or row offsets')
    return start,matches[0]

def exact_tb_fiscal_header(workbook, scope, verify_opening_comparator=None):
    """Keep fiscal-period and comparator checks separate from dispatch.
    January requires an independently proven opening comparator, never an
    assumed 1–0 column or silently imported prior workbook.
    """
    scope_window(scope)
    names=[name for name in workbook.sheetnames if name.strip().upper()=='TB']
    if len(names)!=1:
        return False
    tb=workbook[names[0]]
    lookup=[c.column for c in tb[2] if isinstance(c.value,str) and c.value.strip().upper()=='FS ITEM/ACCOUNT']
    if len(lookup)!=1:
        return False
    i=lookup[0]
    if str(tb.cell(1,i+3).value).strip().upper()!='VARIANCE':
        return False
    def header(column):
        val=tb.cell(1,column).value
        r=re.fullmatch(r'\s*FY\s+(\d{4})\s+0?1\s*-\s*(\d{1,2})\s*',val,re.I) if isinstance(val,str) else None
        return tuple(int(x) for x in r.groups()) if r else None
    year,month=scope['fiscalYear'],scope['fiscalPeriod']
    if header(i+1)!=(year,month):
        return False
    if month>1:
        return header(i+2)==(year,month-1)
    return callable(verify_opening_comparator) and verify_opening_comparator(workbook,dict(scope),header(i+2)) is True

def render_scoped_coal(workbook, snapshot, receipt, scope, job_id, profile_path, kob1_path,
                        load_native_rows, verify_workbook_scope, verify_opening_comparator=None):
    values,low,medium,gi=bind_sources(snapshot,receipt,scope,job_id,profile_path,kob1_path,load_native_rows)
    check(exact_tb_fiscal_header(workbook,scope,verify_opening_comparator) and verify_workbook_scope(workbook,dict(scope)) is True,'Workbook fiscal source did not match the authenticated job')
    check(INPUTS not in workbook and SOURCE not in workbook and 'DMO Verified No GI' not in workbook,'Workbook already contains coal inputs')
    coal,summary=workbook['Batu bara'],workbook['GHoPO']
    for col,row in [('H',6),('I',7)]:
        check(match(r"=\('Batu bara'!"+col+r"[1-9]\d*\+'Batu bara'!"+col+r"[1-9]\d*\)/1000",summary[f'B{row}'].value),
              'R1 summary formula shape changed')
    positions={m:find_month(coal,m,scope,{low,medium}) for m in (low,medium)}
    check(all(r not in (29,30) for _,r in positions.values()),'R1 coal month conflicts with fixed GI control cells')
    current_l6=summary['L6'].value
    check(current_l6 in (None,0) or (isinstance(current_l6,str) and
          current_l6.replace(' ','').replace('$','').upper()=="=-'BATUBARA'!D30/1000"),'Unknown R1 GI summary formula')
    current_d19=summary['D19'].value
    check(isinstance(current_d19,str) and current_d19.replace(' ','').replace('$','').upper() in ('=L3','=L3+L6'),
          'Unknown R1 HPP GI summary inclusion')
    deduct=gi['rule']=='LOW_NET_OF_MEDIUM_GI'
    base_low_q=values[low].quantity; base_low_a=values[low].amount
    if deduct:
        med=values[medium]
        check(base_low_q>med.quantity,'Approved GI deduction would remove Low production basis')
        base_low_a-=(base_low_a/base_low_q*med.quantity).quantize(CENT,rounding=ROUND_HALF_UP)
        base_low_q-=med.quantity
    for m,x in values.items():
        q,a=(base_low_q,base_low_a) if m==low else (x.quantity,x.amount)
        dmo=(q*x.price).quantize(CENT,rounding=ROUND_HALF_UP)
        check(dmo>0 and dmo<=a,'Approved prices or GI basis would create inconsistent landed values')

    # Mutate only after all fiscal, evidence, template and arithmetic gates pass.
    approvals=workbook.create_sheet(INPUTS)
    approvals.append(['Material','Month','Period','Quantity (ton)','SAP amount (IDR)','Approved price (IDR/ton)','Price reference','KOB1 reference'])
    native=workbook.create_sheet(SOURCE);native.append(HEADER)
    period_key=scope['fiscalYear']*100+scope['fiscalPeriod']
    for m,x in values.items():
        anchor,r=positions[m]
        approvals.append([x.material,coal[f'B{r}'].value,period_key,x.quantity,x.amount,x.price,x.price_reference,x.report_reference])
        ar=approvals.max_row
        native.append(x.native_row)
        for c in list(approvals[ar])+list(native[native.max_row]):
            if isinstance(c.value,str):
                c.data_type='s'
        coal[f'E{r}']=None;coal[f'F{r}']=None
        for target,src in [('C','D'),('D','E'),('G','F')]:
            # Accept hyphenated/compact material IDs but preserve the visible layout.
            expr=f"=IF(AND(SUBSTITUTE('{INPUTS}'!$A${ar},\"-\",\"\")=SUBSTITUTE($A${anchor},\"-\",\"\"),'{INPUTS}'!$B${ar}=B{r},'{INPUTS}'!$C${ar}={period_key}),'{INPUTS}'!{src}{ar},NA())"
            if deduct and m==low and target in 'CD':
                expr+=f'-C{positions[medium][1]}' if target=='C' else '-D30'
            coal[f'{target}{r}']=expr
        coal[f'H{r}']=f'=ROUND(C{r}*G{r},2)'
        coal[f'I{r}']=f'=D{r}-H{r}'
    l=positions[low][1];m=positions[medium][1]
    if medium not in values:
        for col in 'CDEFGHI':
            coal[f'{col}{m}']=None
        note=workbook.create_sheet('DMO Verified No GI')
        note.append(['Status','Period','Material','Plant','Original KOB1 SHA256','M1 SHA256','MB51 SHA256','Approved form SHA256'])
        p=snapshot['dmoNoProductionGi']
        note.append(['No production GI: native evidence',period_key,p['material'],p['plant'],p['kob1Sha256'],
                     p['m1Sha256'],p['mb51Sha256'],snapshot['inputsSha256']])
    ar=list(values).index(low)+2
    coal['D29']=f"='{INPUTS}'!E{ar}/'{INPUTS}'!D{ar}"
    coal['D30']=f'=ROUND(D29*C{m},2)' if deduct else None
    summary['L6']="=-'Batu bara'!D30/1000" if deduct else None
    summary['D19']='=L3+L6' if deduct else '=L3'
    summary['B6']=f"=('Batu bara'!H{l}+'Batu bara'!H{m})/1000"
    summary['B7']=f"=('Batu bara'!I{l}+'Batu bara'!I{m})/1000"
    return {'period':period_key,'materialRows':{k:r for k,(_,r) in positions.items()},'omitted':medium if medium not in values else None}
