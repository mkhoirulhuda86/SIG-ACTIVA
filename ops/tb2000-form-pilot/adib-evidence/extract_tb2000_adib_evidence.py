"""Strict local TB2000 Adib mapping evidence. Never writes mappings or workbook."""
import argparse, hashlib, io, json, re
from datetime import date, datetime
from pathlib import Path
import openpyxl

SOURCES = {'CC_ADUM': ('ADUM','cc_adm','D','I',range(23,32)),
           'CC_PASAR': ('PASAR','cc_psr','E','J',range(35,44))}
def vocab(s): return ' '.join(s.casefold().split()) if isinstance(s,str) else ''
def formula(s): return re.sub(r"\s+", "", s).replace("'","").upper() if isinstance(s,str) and s.startswith('=') else ''
def unique(rows, code, gl):
    if len(rows)!=1: raise ValueError(f'{code}_MISSING' if not rows else f'{code}_AMBIGUOUS')
    return rows[0]
def exact(w, coord, expected):
    if formula(w[coord].value) != expected.upper(): raise ValueError('NATIVE_FORMULA_MISMATCH')
def glrows(w,col,gl):
    return [c.row for (c,) in w.iter_rows(min_col=col,max_col=col) if str(c.value or '').strip()==gl]
def native_from_bytes(raw,expected_hash,year,period):
    if not re.fullmatch('[0-9a-f]{64}',expected_hash) or hashlib.sha256(raw).hexdigest()!=expected_hash:
        raise ValueError('CAPTURE_SHA_MISMATCH')
    w=openpyxl.load_workbook(io.BytesIO(raw),data_only=False,keep_links=False)
    c=openpyxl.load_workbook(io.BytesIO(raw),data_only=True,keep_links=False)
    if not {'CS SIG','Rincian Biaya','TB','cc_adm','cc_psr','cc_drv','Control'}.issubset(w.sheetnames): raise ValueError('NATIVE_SHEETS_MISMATCH')
    dt=c['CS SIG']['C2'].value
    if not isinstance(dt,(date,datetime)) or (dt.year,dt.month,dt.day)!=(year,period,1) or str(c['Control']['B4'].value)!='2000' or c['Control']['B5'].value!=f'{period:02}/{year}':
        raise ValueError('WORKBOOK_SCOPE_MISMATCH')
    return w,c
def suggest(w,c,source,gl,catalog):
    if source not in SOURCES or not isinstance(gl,str) or not re.fullmatch(r'\d{8}',gl): raise ValueError('INVALID_TYPED_GL')
    group,ccname,labelcol,amountcol,summaryrows=SOURCES[source]
    cc,detail,tb,summary=[w[n] for n in (ccname,'Rincian Biaya','TB','CS SIG')]
    nc=unique(glrows(c[ccname],11,gl),'CC_GL',gl)
    ni=unique(glrows(detail,1,gl),'DETAIL_GL',gl)
    nt=unique(glrows(c['TB'],7,gl),'TB_GL',gl)
    if not isinstance(cc[f'A{nc}'].value,str) or cc[f'A{nc}'].value[3:11]!=gl: raise ValueError('CC_RAW_GL_MISMATCH')
    if not isinstance(tb[f'C{nt}'].value,str) or tb[f'C{nt}'].value[-8:]!=gl: raise ValueError('TB_RAW_GL_MISMATCH')
    exact(cc,f'K{nc}',f'=MID(A{nc},4,8)'); exact(cc,f'L{nc}',f'=B{nc}')
    exact(tb,f'G{nt}',f'=RIGHT(C{nt},8)'); exact(tb,f'I{nt}',f'=F{nt}')
    label=detail[f'{labelcol}{ni}'].value
    ns=unique([i for i in summaryrows if vocab(summary[f'B{i}'].value)==vocab(label) and vocab(label)],'SUMMARY_LABEL',gl)
    canon=unique([entry for entry in catalog if entry.get('group')==group and vocab(entry.get('label'))==vocab(label)],'CANONICAL_NATURE',gl)
    nature=canon.get('natureCode')
    if not isinstance(nature,str) or not re.fullmatch('[A-Z][A-Z0-9_]{0,15}',nature): raise ValueError('INVALID_NATURE')
    af=formula(detail[f'{amountcol}{ni}'].value)
    s=re.search(rf'SUMIF\({ccname.upper()}!\$K\$2:\$L\$(\d+),RINCIANBIAYA!A{ni},{ccname.upper()}!\$L\$2:\$L\$\1\)',af)
    if s is None or not 2<=nc<=int(s[1]): raise ValueError('CC_FORMULA_SCOPE')
    expected='='+s[0] if group=='PASAR' else f'={s[0]}+(L{ni}-{s[0]}-J{ni})'
    if af!=expected: raise ValueError('ADIB_ALLOCATION_FORMULA')
    t=re.fullmatch(rf'=SUMIF\(TB!\$G\$5:\$I\$(\d+),RINCIANBIAYA!A{ni},TB!\$I\$5:\$I\$\1\)',formula(detail[f'L{ni}'].value))
    if t is None or not 5<=nt<=int(t[1]): raise ValueError('TB_FORMULA_SCOPE')
    allowed_drv=canon.get('derivRow')
    if group=='PASAR' and (type(allowed_drv) is not int or allowed_drv<=0): raise ValueError('PASAR_DERIV_POLICY_MISSING')
    suffix='' if group=='ADUM' else rf'-CC_DRV!C{allowed_drv}'
    a=re.fullmatch(rf'=SUMIF\(RINCIANBIAYA!\${labelcol}\$4:\${labelcol}\$(\d+),CSSIG!B{ns},RINCIANBIAYA!\${amountcol}\$4:\${amountcol}\$\1\)/1000{suffix}',formula(summary[f'C{ns}'].value))
    if a is None or not 4<=ni<=int(a[1]): raise ValueError('SUMMARY_FORMULA_SCOPE')
    return {'status':'SUGGEST_INCLUDE','source':source,'gl':gl,'group':group,'natureCode':nature,'natureLabel':label,
            'evidence':{'cc':f'{ccname}!K{nc}:L{nc}','detail':f'Rincian Biaya!{labelcol}{ni}/{amountcol}{ni}/L{ni}',
                        'tb':f'TB!G{nt}/I{nt}','summary':f'CS SIG!B{ns}:C{ns}'}}
def run(w,c,lists,catalog):
    targets={}
    for issue, rows in lists.items():
        if issue not in ('missingCoa','missingMapping') or not isinstance(rows,list): raise ValueError('INVALID_ISSUE_LIST')
        for row in rows:
            k=(row['source'],row['gl'])
            if not all(isinstance(v,str) for v in k): raise ValueError('INVALID_TYPED_GL')
            targets.setdefault(k,set()).add(issue)
    result=[]
    for (source,gl), issues in targets.items():
        try: evidence=suggest(w,c,source,gl,catalog)
        except ValueError as err: evidence={'status':'REJECT','source':source,'gl':gl,'cause':str(err)}
        result.append({**evidence,'issues':sorted(issues)})
    return result
if __name__=='__main__':
    ap=argparse.ArgumentParser();ap.add_argument('workbook',type=Path);ap.add_argument('receipt',type=Path)
    ap.add_argument('issues',type=Path);ap.add_argument('catalog',type=Path);ap.add_argument('--job',required=True);ns=ap.parse_args()
    r=json.loads(ns.receipt.read_text(encoding='utf-8-sig')); scope=r.get('scope',{})
    if r.get('jobId')!=ns.job or scope.get('companyCode')!='2000' or not 1<=scope.get('fiscalPeriod',0)<=12: raise ValueError('RECEIPT_SCOPE_MISMATCH')
    w,c=native_from_bytes(ns.workbook.read_bytes(),r['sourceSha256'],scope['fiscalYear'],scope['fiscalPeriod'])
    out=run(w,c,json.loads(ns.issues.read_text(encoding='utf-8-sig')),json.loads(ns.catalog.read_text(encoding='utf-8-sig')))
    print(json.dumps({'jobId':ns.job,'sourceSha256':r['sourceSha256'],'scope':scope,'pendingEvidence':out},ensure_ascii=False))

