"""Synthetic TB2000 evidence tests; no files, SAP, network, or real values."""
import openpyxl
from extract_tb2000_adib_evidence import run, native_from_bytes

w=openpyxl.Workbook()
c=openpyxl.Workbook()
gl='91000001'
for name in ('CS SIG','Rincian Biaya','TB','cc_adm','cc_psr'):
    w.create_sheet(name)
    c.create_sheet(name)
for sheet,coord in [('cc_adm','K8'),('cc_psr','K8'),('TB','G5')]:
    c[sheet][coord]=gl
for sheet in ('cc_adm','cc_psr'):
    for k,v in {'A8':'   '+gl+'  X','K8':'=MID(A8,4,8)','L8':'=B8'}.items():
        w[sheet][k]=v
for k,v in {'C5':'DESC/'+gl,'G5':'=RIGHT(C5,8)','I5':'=F5'}.items():
    w['TB'][k]=v
for k,v in {'A4':int(gl),'D4':'Class A','E4':'Class B','L4':"=SUMIF(TB!$G$5:$I$99,'Rincian Biaya'!A4,TB!$I$5:$I$99)"}.items():
    w['Rincian Biaya'][k]=v
def subtotal(name):
    return f"SUMIF({name}!$K$2:$L$55,'Rincian Biaya'!A4,{name}!$L$2:$L$55)"
sub_adum=subtotal('cc_adm')
w['Rincian Biaya']['I4']=f"={sub_adum}+(L4-{sub_adum}-J4)"
w['Rincian Biaya']['J4']='='+subtotal('cc_psr')
s=w['CS SIG']
s['B23']='Class A'
s['B35']='Class B'
s['C23']="=SUMIF('Rincian Biaya'!$D$4:$D$90,'CS SIG'!B23,'Rincian Biaya'!$I$4:$I$90)/1000"
s['C35']="=SUMIF('Rincian Biaya'!$E$4:$E$90,'CS SIG'!B35,'Rincian Biaya'!$J$4:$J$90)/1000-cc_drv!C2"
cat=[{'group':'ADUM','label':'Class A','natureCode':'N01'},{'group':'PASAR','label':'Class B','natureCode':'N02','derivRow':2}]
adm={'source':'CC_ADUM','gl':gl}
psr={'source':'CC_PASAR','gl':gl}
missing={'source':'CC_ADUM','gl':'91000002'}
r=run(w,c,{'missingCoa':[adm],'missingMapping':[adm,psr,missing]},cat)
assert len(r)==3
assert all(e['status']=='SUGGEST_INCLUDE' for e in r[:2])
assert r[0]['issues']==['missingCoa','missingMapping']
assert r[-1]['cause']=='CC_GL_MISSING'
s['C35']=s['C35'].value.replace('!C2','!C3')
assert run(w,c,{'missingCoa':[psr]},cat)[0]['cause']=='SUMMARY_FORMULA_SCOPE'
w['Rincian Biaya']['A5']=gl
assert run(w,c,{'missingMapping':[adm]},cat)[0]['cause']=='DETAIL_GL_AMBIGUOUS'
try:
    native_from_bytes(b'not the workbook','0'*64,2026,9)
except ValueError as e:
    assert str(e)=='CAPTURE_SHA_MISMATCH'
else:
    raise AssertionError('unsafely accepted digest')
print('7 synthetic assertions passed')

