"""Project current SAP ReportWriter actual values into fixed R1 CC formula ranges.

Only amount cells are edited. Each Debit/Credit GL or total is matched in the
native section and tied independently; absent detail is zero only after the
complete SAP section has been validated. Unmapped nonzero GLs stop the plan.
"""
from collections import Counter
from decimal import Decimal
from importlib.util import spec_from_file_location, module_from_spec
from pathlib import Path
import re

GL = re.compile(r'^\s*([0-9]{8})(?:\s|$)')
TOTALS = { '* DEBIT':'DEBIT', '* CREDIT':'CREDIT', '** OVER/UNDERABSORPTION':'ACTUAL' }


def read_cc_source(path: Path, selector: str, year=2026, period=11):
    if not path.is_file() or path.is_symlink() or not 0 < path.stat().st_size <= 25 * 1024 * 1024:
        raise ValueError('Invalid native CC evidence')
    spec=spec_from_file_location('cc_source', Path(__file__).with_name('Validate-Tb7000CcNative.py'))
    mod=module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.inspect(path.read_bytes(), selector, year, period)


def plan_cc_amounts(label_rows, actual, controls):
    """Input rows are (label, writable flag); result is {one-based row: decimal}."""
    edits = {}
    used = {'DEBIT':set(), 'CREDIT':set()}
    summed = Counter()
    header_found = False
    section = None
    milestones = []
    for row, (label, can_write) in enumerate(label_rows,1):
        normalized = ' '.join(str(label).upper().split())
        if normalized == 'COST ELEMENTS':
            if not header_found:
                header_found = True
                section = 'DEBIT'
                continue
            if section is not None:
                raise ValueError('Duplicate CC detail header before actual section ended')
            break
        if section is None:
            continue
        if normalized in TOTALS:
            key=TOTALS[normalized]
            if key not in controls or key in milestones or (key!='ACTUAL' and key!=section):
                raise ValueError('CC R1 template section does not match the native controls')
            if not can_write:
                # Preserve actual formula subtotals, numerically tied below.
                pass
            else:
                edits[row]=controls[key]
            milestones.append(key)
            if key=='DEBIT':
                section='CREDIT'
            elif key=='CREDIT':
                section='AFTER_CREDIT'
            else:
                section=None
            continue
        gl=GL.match(str(label))
        if gl and section in used:
            code=gl[1]
            if code in used[section] or not can_write:
                raise ValueError('Duplicate GL or formula in CC actual input lane')
            used[section].add(code)
            amount=actual[section].get(code,('',Decimal(0)))[1]
            edits[row]=amount
            summed[section]+=amount
    if not header_found or 'DEBIT' not in milestones:
        raise ValueError('CC R1 actual Debit block was not found')
    for side in ('DEBIT','CREDIT'):
        unseen=set(actual[side])-used[side]
        if any(actual[side][code][1] for code in unseen):
            raise ValueError(f'{side} native nonzero GL missing an R1 row: {len(unseen)} unmatched')
        if summed[side] != controls.get(side,Decimal(0)):
            raise ValueError(f'{side} current actual does not reconcile to all R1 slots')
    if summed['DEBIT'] + summed['CREDIT'] != controls['ACTUAL']:
        raise ValueError('Projected current actual fails the Debit/Credit total')
    return edits

# Exact R1 names; the derivative SI2000 input lives in BE:BF for November,
# independently of the legacy month bands to its left and right.
CC_SHEETS = {
 'M2_PROD': ('cc_prod', None), 'M2_ADUM': ('cc_adm', None),
 'M2_PASAR': ('cc pasar', None), 'M2_WHRPG': ('WHRPG', 2),
 'M2_DRV': ('cc_drv', None), 'M2_DRV2000': ('SI2000_DRV', 57),
}


def norm(value):
    return ' '.join(str(value).strip().upper().split())


def choose_cc_lane(sheet, label_column=None):
    choices=[]
    for row in sheet.iter_rows(min_row=1,max_row=min(sheet.max_row,200),values_only=True):
        for i,(col,amt) in enumerate(zip(row,row[1:]),1):
            if (label_column is None or i==label_column) and norm(col)=='COST ELEMENTS' and norm(amt) in ('ACT. COSTS','ACTUAL COSTS'):
                choices.append(i)
        if choices:
            if len(set(choices))!=1:
                raise ValueError('R1 CC actual input lane is not unique')
            return choices[0]
    raise ValueError('R1 CC actual input header not found')


def fiscal_meta_edits(sheet,label_column,year=2026,period=11):
    """Update only the fiscal cover for this lane; never rewrite another month band."""
    edits=[]
    fields={'FISCAL YEAR':year,'FROM PERIOD':period,'TO PERIOD':period}
    seen=set()
    for row in range(1,min(sheet.max_row,30)+1):
        c=sheet.cell(row,label_column)
        word=norm(c.value)
        if word=='COST ELEMENTS':
            break
        for label,num in fields.items():
            if word==label or re.fullmatch(re.escape(label)+r'\s+(?:\d+)',word):
                if label in seen:
                    raise ValueError('R1 CC fiscal cover has duplicated scope')
                seen.add(label)
                if word==label:
                    cell=sheet.cell(row,label_column+1)
                    if cell.data_type=='f':
                        raise ValueError('R1 CC fiscal field is not writable')
                    edits.append((cell.coordinate,num))
                else:
                    edits.append((c.coordinate,label.title()+' '+str(num)))
    if seen and seen!=set(fields):
        raise ValueError('R1 CC fiscal cover is incomplete')
    return edits, bool(seen)


def plan_sheet(sheet, actual, controls, preferred=None, must_have_cover=False, year=2026, period=11):
    label=choose_cc_lane(sheet,preferred)
    cover,has_cover=fiscal_meta_edits(sheet,label,year,period)
    if must_have_cover and not has_cover:
        raise ValueError('Expected a period-specific R1 CC cover')
    labels=[]
    for desc, amount in sheet.iter_rows(min_row=1,min_col=label,max_col=label+1):
        labels.append((desc.value,amount.data_type not in ('f','e')))
    out=dict(cover)
    for row,v in plan_cc_amounts(labels,actual,controls).items():
        out[sheet.cell(row,label+1).coordinate]=v
    return out


def plan_job_cc(workbook, sources, raw, year=2026, period=11):
    plans={}
    for key,(name,preferred) in CC_SHEETS.items():
        candidate=[s for s in workbook if s.title.casefold()==name.casefold()]
        if len(candidate)!=1:
            raise ValueError('Missing or duplicate R1 worksheet: '+name)
        receipt=sources[key]
        actual,controls,_=read_cc_source(raw(key),receipt['selector'],year,period)
        if sum(map(len,actual.values()))!=receipt['rowCount']:
            raise ValueError('R1 CC source row count changed')
        if (year,period)==(2026,10) and key=='M2_PASAR':
            replace_lookup_cc(workbook,key,actual,controls,year,period,layout=('cc pasar',99))
            # O401 is a check row, not an account. Tie to the exact debit
            # projection rather than the old positional subset of raw entries.
            check=workbook['rincian biaya']['O401']
            if check.value!="=SUM('cc pasar'!C14:C35)":
                raise ValueError('Unexpected PASAR control formula; no automatic rewrite')
            check.value="=SUM('cc pasar'!M14:M99)"
            continue
        if (year,period)==(2026,10) and key=='M2_WHRPG':
            replace_october_whrpg(workbook,actual,controls)
            continue
        if key in DYNAMIC_R1:
            replace_lookup_cc(workbook,key,actual,controls,year,period)
            continue
        plans[candidate[0].title]=plan_sheet(candidate[0],actual,controls,preferred,
                                            must_have_cover=(key not in ('M2_DRV','M2_DRV2000')),year=year,period=period)
    return plans

# In R1, these two tabs are looked up exclusively by G/L from Rincian Biaya.
# Replace their source lanes rather than trying to fit November into October's
# physical account rows. The ledger of raw native Debit and Credit stays intact.
DYNAMIC_R1 = {'M2_PROD': ('cc_prod',931), 'M2_ADUM': ('cc_adm',143)}


def replace_lookup_cc(wb,source_key,actual,totals,year=2026,period=11,*,layout=None):
    sheet_name, fixed_last = layout if layout is not None else DYNAMIC_R1[source_key]
    prior=wb[sheet_name]
    if len(actual['DEBIT']) + 13 > fixed_last:
        raise ValueError('Current native CC data exceeds the reviewed R1 lookup range')
    for side in ('DEBIT','CREDIT'):
        if sum((x[1] for x in actual[side].values()),Decimal(0)) != totals.get(side,Decimal(0)):
            raise ValueError('Current CC source does not reconcile to the native '+side+' subtotal')
    if totals['ACTUAL']!=totals['DEBIT']+totals.get('CREDIT',Decimal(0)):
        raise ValueError('Current CC source does not reconcile to total actual')
    position=wb.index(prior)
    wb.remove(prior)
    tab=wb.create_sheet(sheet_name,position)
    for row, label in ((5,f'Fiscal Year {year}'),(6,f'From Period {period}'),(7,f'To Period {period}')):
        tab.cell(row,2,label)
    tab.cell(13,2,'Cost Elements')
    tab.cell(13,3,'Act. Costs')
    tab.cell(13,12,'COA')
    tab.cell(13,13,'Amount')
    row=14
    for side in ('DEBIT','CREDIT'):
        for code,(desc,amount) in actual[side].items():
            tab.cell(row,2,desc).data_type='s'
            tab.cell(row,3,amount)
            if side=='DEBIT':
                tab.cell(row,12,int(code))
                tab.cell(row,13,f'=C{row}')
            row+=1
        if side in totals:
            tab.cell(row,2,'* '+side.title())
            tab.cell(row,3,totals[side])
            row+=1
    tab.cell(row,2,'** Over/Underabsorption')
    tab.cell(row,3,totals['ACTUAL'])
    return tab


# Adib October WHRPG!C6,C8:C12 reference the cost elements in F2:F35.
# G36 / GL97000476 is the displayed offset; the October expense summary
# does not include it. Do not classify an unknown, nonzero expense as zero.
OCT_WHRPG_GROUPS={
    17: ('62140001',),
    19: ('63110001','63110003','63120001','63130003','63130010','63130011',
         '63130012','63130013','63130016','63140001','63140002','63140003',
         '63140004','63140006','63160001','63170001','63170002','63220001','63240001'),
    20: ('65330001','65350001','65510001','65510003','65810001','65810002','65810003','65810005'),
    21: ('66210001','66220001','66240001'),
    22: ('67110001','67120001'),
    23: (),
    24: ('67620001',),
}


def replace_october_whrpg(wb,actual,totals):
    expected={8:17,9:26,10:19,11:20,12:21,13:22,14:23,15:24}
    for row,target in expected.items():
        formula=wb['GHoPO'][f'B{row}'].value
        if not isinstance(formula,str) or not re.search(r'WHRPG!J'+str(target)+r'\b',formula,re.I):
            raise ValueError('Unexpected WHRPG GHoPO output reference')
    mapped=set().union(*map(set,OCT_WHRPG_GROUPS.values()))
    if any(value[1] and code not in mapped and code not in {'97000476','97000479','97000484'} for code,value in actual['DEBIT'].items()):
        raise ValueError('Unclassified nonzero October WHRPG debit; Adib mapping review required')
    if any(value[1] and code not in {'90000001','90000002','90000003','90000004','90000005','90000007','97000476','97000479','97000484'} for code,value in actual['CREDIT'].items()):
        raise ValueError('Unclassified nonzero October WHRPG offset; Adib mapping review required')
    tab=replace_lookup_cc(wb,'M2_WHRPG',actual,totals,2026,10,layout=('WHRPG',120))
    end=13+len(actual['DEBIT'])
    lookup_end=max(14,end)
    for row,group in OCT_WHRPG_GROUPS.items():
        parts=['SUMIF(L14:L{e},{code},M14:M{e})'.format(e=lookup_end,code=code) for code in group]
        tab[f'J{row}']='=('+'+'.join(parts)+')/1000' if parts else '=0'
    tab['J26']='=SUM(J17,J19:J24)'
    tab['J27']=f'=J26-(SUM(M14:M{lookup_end})-SUMIF(L14:L{lookup_end},97000476,M14:M{lookup_end})-SUMIF(L14:L{lookup_end},97000479,M14:M{lookup_end})-SUMIF(L14:L{lookup_end},97000484,M14:M{lookup_end}))/1000'
    return tab
