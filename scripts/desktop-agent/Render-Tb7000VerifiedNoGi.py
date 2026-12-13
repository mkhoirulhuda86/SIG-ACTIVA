"""Scoped October R1 overlay. Call only from the integrity-pinned private assembler.

Normal two-material rendering stays in the approved Adib producer. This module
does not fetch SAP, sign evidence, consume a token, or publish Excel.
"""
from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
from hashlib import sha256
import json,re,stat
from time import time_ns

LOW='112-100-0009'
MEDIUM='112-100-0010'
SCOPE={'companyCode':'7000','fiscalYear':2026,'fiscalPeriod':10}
DIGEST=re.compile(r'[a-f0-9]{64}')
MONTHS={'oct','okt','october','oktober'}
INPUTS='DMO Approved Inputs'
NOTE='DMO Verified No GI'

def must(ok, message):
    if not ok:
        raise ValueError(message)

def same_material(value, material):
    return isinstance(value,str) and value.strip().replace('-','')==material.replace('-','')

@dataclass(frozen=True)
class Omission:
    job_id:str
    source_sha:str
    m1_sha:str
    mb51_sha:str
    inputs_sha:str
    price:Decimal
    price_ref:str

def bind_omission(snapshot, receipt, recomputed_proof, capture, job_id):
    """The receipt is stdout of the pinned Node verifier, not user JSON.

    The same native proof must also have been freshly rebuilt with the pinned
    Python verifier. A worksheet marker or lone M1 zero is never sufficient.
    """
    proof=snapshot.get('dmoNoProductionGi')
    must(isinstance(proof,dict) and isinstance(recomputed_proof,dict) and
         all(isinstance(x.get('rows'),list) for x in (proof,recomputed_proof)),'Missing native no-GI proof')
    normalized=lambda p: {**p,'rows':sorted(p['rows'],key=lambda r:r['rowSha256'])}
    source=snapshot.get('sourceSha256','')
    inputs=snapshot.get('inputsSha256','')
    expected={'sourceSha256':source,'inputsSha256':inputs,'dmoNoProductionGiVerifiedSha256':inputs}
    must(receipt==expected and DIGEST.fullmatch(source) and DIGEST.fullmatch(inputs) and
         normalized(proof)==normalized(recomputed_proof) and snapshot.get('jobId')==job_id and
         proof.get('jobId')==job_id and snapshot.get('scope')==SCOPE and proof.get('scope')==SCOPE and
         capture.get('status')=='SAP_CAPTURE_VERIFIED' and {k:capture.get(k) for k in SCOPE}==SCOPE and
         proof.get('sourceSha256')==proof.get('kob1Sha256')==source==capture['reports']['KOB1_COAL_GI']['sha256'] and
         proof.get('m1Sha256')==capture['reports']['M1_TB']['sha256'] and
         same_material(proof.get('material'),MEDIUM) and proof.get('plant')=='7702' and
         proof.get('postingFrom')=='2026-10-01' and proof.get('postingTo')=='2026-10-31' and
         proof.get('movementSelection')=='ALL' and proof.get('exportComplete') is True and
         proof.get('selectionVerified') is True and proof.get('kob1DetailRows')==0 and
         proof.get('m1NonzeroRows')==0 and len(proof['rows'])==proof.get('mb51NativeRows') and
         len(proof['rows'])>0 and all(r.get('movementType') not in {'261','262'} for r in proof['rows']) and
         DIGEST.fullmatch(proof.get('mb51Sha256','')) and DIGEST.fullmatch(proof.get('m1Sha256','')),
         'No-GI proof differs from authenticated form, receipt, or original capture')
    prices=snapshot.get('prices')
    gi=snapshot.get('giCorrection')
    must(isinstance(gi,dict) and gi.get('rule')=='NO_GI_CORRECTION' and
         isinstance(prices,list) and len(prices)==1 and same_material(prices[0].get('material'),LOW)
         and prices[0].get('unit')=='IDR/TON','Exactly the verified Low price and no GI deduction are required')
    p=prices[0]
    must(isinstance(p.get('price'),str) and re.fullmatch(r'[1-9]\d{0,9}\.\d{4}',p['price']) and
         isinstance(p.get('reference'),str) and 5<=len(p['reference'].strip())<=160 and
         not p['reference'].lstrip().startswith(('=','+','-','@')),'Wrong price precision or reference')
    return Omission(job_id,source,proof['m1Sha256'],proof['mb51Sha256'],inputs,Decimal(p['price']),p['reference'])

def read_omission_from_job(job_root, snapshot, capture, job_id):
    """Read only the two reserved artifacts the pinned runner writes after verification."""
    root=job_root.absolute()
    must(root.resolve(strict=True)==root and root.name==job_id,'Untrusted original job root')
    window=time_ns()
    def artifact(name, limit, newest):
        p=root/name
        st=p.stat(follow_symlinks=False)
        must(p.resolve(strict=True)==p and stat.S_ISREG(st.st_mode) and
             not getattr(st,'st_file_attributes',0)&getattr(stat,'FILE_ATTRIBUTE_REPARSE_POINT',1024) and
             0<st.st_size<=limit and newest<=st.st_mtime_ns<=window+5_000_000_000,
             'Invalid or stale local verification artifact')
        return p,st.st_mtime_ns
    _,form_time=artifact('form-resume.json',512*1024,window-300_000_000_000)
    recomputed,proof_time=artifact('dmo-no-production-gi-recomputed.json',128*1024,form_time)
    verified,_=artifact('dmo-no-production-gi-verifier-receipt.json',4096,proof_time)
    return bind_omission(snapshot,json.loads(verified.read_text(encoding='utf-8-sig')),
                         json.loads(recomputed.read_text(encoding='utf-8-sig')),capture,job_id)


def october_row(sheet,material):
    starts=[r for r in range(1,sheet.max_row+1) if same_material(sheet.cell(r,1).value,material)]
    must(len(starts)==1,'R1 material section is missing or duplicated')
    start=starts[0]
    end=next((r for r in range(start+1,sheet.max_row+1)
        if isinstance(sheet.cell(r,1).value,str) and re.fullmatch(r'\d{3}-?\d{3}-?\d{4}',sheet.cell(r,1).value.strip())),sheet.max_row+1)
    rows=[r for r in range(start+1,end) if isinstance(sheet.cell(r,2).value,str)
         and sheet.cell(r,2).value.strip().lower() in MONTHS]
    if len(rows)==1:
        return start,rows[0]
    must(not rows,'R1 October appears twice within one material section')
    # Only the separately pinned reusable R1 geometry from the approved
    # October reference supports restoring a stripped structural month label.
    # Low October precedes the retained November label; Medium October
    # follows the retained September label in its shorter ledger block.
    offset, adjacent, labels=(9,1,{'nov','november'}) if material==LOW else (6,-1,{'sep','sept','september'})
    pos=start+offset
    adjacent_value=sheet.cell(pos+adjacent,2).value
    must(pos<end and pos+adjacent<end and sheet.cell(pos,2).value in (None,'') and
         isinstance(adjacent_value,str) and adjacent_value.strip().lower() in labels and
         all(sheet.cell(pos,c).value in (None,'') for c in range(3,10)),
         'Missing October month and unidentified reusable R1 geometry')
    sheet.cell(pos,2).value='Okt'
    return start,pos

def apply_verified_no_gi(workbook, omission, native_low, kob1_path):
    """Render one verified active KOB1 receipt. Native sources stay untouched.

    native_low is the original validated Low normalized receipt (not a caller
    price or a copied workbook cell). Price/amount lookups use material/month;
    the unposted Medium detail cells stay physically empty.
    """
    must(isinstance(omission,Omission) and sha256(kob1_path.read_bytes()).hexdigest()==omission.source_sha,
         'Original KOB1 bytes differ from the verified form source')
    company,year,period,material,qty,uom,amount,ccy,ref=native_low
    must((company,year,period,material,uom,ccy)==('7000',2026,10,LOW,'TON','IDR')
        and isinstance(ref,str) and omission.source_sha in ref and ref.startswith('KOB1 '),
         'Low KOB1 native source is out of scope')
    qty=Decimal(qty)
    amount=Decimal(amount)
    must(qty.is_finite() and amount.is_finite() and qty>0 and amount>0 and
         (qty*omission.price).quantize(Decimal('.01'),rounding=ROUND_HALF_UP)<=amount,
         'Low price would exceed native material value')
    must('DMO_SAP_SOURCE' not in workbook,'Workbook already contains DMO sources')
    native=workbook.create_sheet('DMO_SAP_SOURCE')
    native.append(['Company Code','Fiscal Year','Fiscal Period','Material','Quantity','Quantity Unit','SAP Amount','Currency','SAP Report Reference'])
    native.append(native_low)
    for cell in native[2]:
        if isinstance(cell.value,str):
            cell.data_type='s'
    coal=workbook['Batu bara']
    summary=workbook['GHoPO']
    for col,row in [('H',6),('I',7)]:
        must(isinstance(summary[f'B{row}'].value,str) and re.fullmatch(
            r"=\('Batu bara'!"+col+r"[1-9]\d*\+'Batu bara'!"+col+r"[1-9]\d*\)/1000",summary[f'B{row}'].value),
            'Unknown R1 summary formula')
    low_anchor,low=october_row(coal,LOW)
    medium_anchor,medium=october_row(coal,MEDIUM)
    must(INPUTS not in workbook and NOTE not in workbook and
      tuple(str(summary[f'B{r}'].value).strip() for r in (6,7))[0].startswith("=('Batu bara'!H") and
      tuple(str(summary[f'B{r}'].value).strip() for r in (6,7))[1].startswith("=('Batu bara'!I"),
      'Unknown or already revised R1 summary')
    approved=workbook.create_sheet(INPUTS)
    approved.append(['Material','Month','Period','Quantity (ton)','SAP amount (IDR)','Approved price (IDR/ton)','Price reference','KOB1 reference'])
    approved.append([LOW,coal[f'B{low}'].value,202610,qty,amount,omission.price,omission.price_ref,ref])
    for column in (1,2,7,8):
        approved.cell(2,column).data_type='s'
    proof_sheet=workbook.create_sheet(NOTE)
    proof_sheet.append(['Status','Period','Material','Plant','Original KOB1 SHA256','M1 SHA256','MB51 SHA256','Approved form SHA256','Medium anchor row','Medium month row'])
    proof_sheet.append(['No production GI: native evidence',202610,MEDIUM,'7702',omission.source_sha,omission.m1_sha,omission.mb51_sha,
                        omission.inputs_sha,medium_anchor,medium])
    for column in 'CDEFGHI':
        coal[f'{column}{medium}'].value=None
    for column in 'EF':
        coal[f'{column}{low}'].value=None
    for target,src in [('C','D'),('D','E'),('G','F')]:
        coal[f'{target}{low}']=f'=IF(AND(\'{INPUTS}\'!$A$2=$A${low_anchor},\'{INPUTS}\'!$B$2=B{low},\'{INPUTS}\'!$C$2=202610),\'{INPUTS}\'!{src}2,NA())'
    coal[f'H{low}']=f'=ROUND(C{low}*G{low},2)'
    coal[f'I{low}']=f'=D{low}-H{low}'
    # Detach any prior-period manual deduction without entering a zero quantity.
    existing=summary['L6'].value
    must(existing in (None,0) or (isinstance(existing,str) and
        existing.replace(' ','').replace('$','').upper()=="=-'BATUBARA'!D30/1000"),
        'Unexpected prior GI adjustment in the R1 basis')
    coal['D29']=f'=D{low}/C{low}'
    coal['D30']=None
    summary['B6']=f"=('Batu bara'!H{low}+'Batu bara'!H{medium})/1000"
    summary['B7']=f"=('Batu bara'!I{low}+'Batu bara'!I{medium})/1000"
    return low, medium

def read_verified_low_kob1(path, omission, native_reader, proof_verifier):
    """Use existing pinned parser/validator primitives on the original KOB1 bytes.

    Only the ordinary two-material parser's count requirement is replaced, and
    only after the external proof has been verified and bound to this source.
    """
    must(isinstance(omission,Omission) and path.is_file() and not path.is_symlink()
         and 0<path.stat().st_size<=25*1024*1024 and sha256(path.read_bytes()).hexdigest()==omission.source_sha,
         'Low-only KOB1 source was changed')
    quantity=Decimal(0)
    amount=Decimal(0)
    count=0
    for row in proof_verifier.rows(path,native_reader.REQUIRED,100000):
        gl=row['KSTAR']
        mat=row['MATNR']
        if gl not in {'62110005','62110004'} and not same_material(mat,LOW) and not same_material(mat,MEDIUM):
            continue
        qty=native_reader.actual(row['MBGBTR'],3)
        value=native_reader.actual(row['WKGBTR'],2)
        if not mat and qty==0 and value==0:
            continue
        must(gl=='62110005' and same_material(mat,LOW) and row['BUKRS']=='7000' and row['WERKS']=='7702'
            and row['PERIO'].lstrip('0')=='10' and row['MEINB']=='TO'
            and re.fullmatch(r'\d{6,13}',row['AUFNR']) and proof_verifier.postdate(row['BUDAT']).strftime('%Y-%m')=='2026-10',
            'KOB1 contains a mismatching or Medium production item')
        quantity+=qty
        amount+=value
        count+=1
    must(count>0 and quantity>0 and amount>0,'Original KOB1 Low basis is missing or non-positive')
    return ['7000',2026,10,LOW,format(quantity,'.3f'),'TON',format(amount,'.2f'),'IDR',
            f'KOB1 company 7000 2026-10; {count} verified Low rows; SHA256 {omission.source_sha}']
