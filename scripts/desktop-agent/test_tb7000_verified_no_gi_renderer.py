import copy
from hashlib import sha256
from importlib.util import module_from_spec,spec_from_file_location
from pathlib import Path
import sys,tempfile,unittest
from openpyxl import Workbook

self_dir=Path(__file__).resolve().parent
spec=spec_from_file_location('no_gi_render',self_dir/'Render-Tb7000VerifiedNoGi.py')
g=module_from_spec(spec)
sys.modules[spec.name]=g
spec.loader.exec_module(g)
jid='12345678-abcd-1234-abcd-1234567890ab'
blob=b'synthetic Low-only KOB1'
digest=sha256(blob).hexdigest()
inputs='d'*64

def context():
    capture={**g.SCOPE,'status':'SAP_CAPTURE_VERIFIED','reports':{'KOB1_COAL_GI':{'sha256':digest},'M1_TB':{'sha256':'b'*64}}}
    proof={'scope':g.SCOPE,'jobId':jid,'material':g.MEDIUM,'plant':'7702','sourceSha256':digest,'kob1Sha256':digest,
       'm1Sha256':'b'*64,'mb51Sha256':'c'*64,'postingFrom':'2026-10-01','postingTo':'2026-10-31',
       'movementSelection':'ALL','exportComplete':True,'selectionVerified':True,
       'kob1DetailRows':0,'m1NonzeroRows':0,'mb51NativeRows':1,'rows':[{'rowSha256':'e'*64,'movementType':'101'}]}
    snap={'jobId':jid,'scope':g.SCOPE,'sourceSha256':digest,'inputsSha256':inputs,'dmoNoProductionGi':proof,
          'giCorrection':{'rule':'NO_GI_CORRECTION'},'prices':[{'material':g.LOW,'price':'10.0000','unit':'IDR/TON','reference':'Synthetic'}]}
    receipt={'sourceSha256':digest,'inputsSha256':inputs,'dmoNoProductionGiVerifiedSha256':inputs}
    return capture,proof,snap,receipt

def fixture():
    w=Workbook()
    s=w.active
    s.title='Batu bara'
    s['A4']=g.LOW;s['B13']='Okt'
    s['A17']=g.MEDIUM;s['B18']='Feb';s['B23']='Oktober';s['G18']=999
    s['D30']=999
    for col in 'CDEFGHI': s[f'{col}23']=999
    h=w.create_sheet('GHoPO');h['B6']="=('Batu bara'!H13+'Batu bara'!H18)/1000";h['B7']="=('Batu bara'!I13+'Batu bara'!I18)/1000"
    x=w.create_sheet('TB');x['A1']='Synthetic raw sheet'
    return w

class Tests(unittest.TestCase):
    def test_exact_month_low_and_no_fabricated_medium(self):
        cap,p,s,r=context()
        proof=g.bind_omission(s,r,copy.deepcopy(p),cap,jid)
        with tempfile.TemporaryDirectory() as tmp:
            asset=Path(tmp)/'source.tsv';asset.write_bytes(blob)
            low=['7000',2026,10,g.LOW,'10.000','TON','200.00','IDR','KOB1 '+digest]
            w=fixture()
            self.assertEqual(g.apply_verified_no_gi(w,proof,low,asset),(13,23))
            self.assertEqual(w['GHoPO']['B6'].value,"=('Batu bara'!H13+'Batu bara'!H23)/1000")
            self.assertEqual(w['Batu bara']['H13'].value,'=ROUND(C13*G13,2)')
            self.assertIn("$A$2=$A$4",w['Batu bara']['G13'].value)
            self.assertIn("$B$2=B13",w['Batu bara']['G13'].value)
            self.assertTrue(all(w['Batu bara'][c+'23'].value is None for c in 'CDEFGHI'))
            self.assertEqual(w['Batu bara']['G18'].value,999)
            self.assertIsNone(w['DMO_SAP_SOURCE']['D3'].value)
            self.assertIsNone(w['Batu bara']['D30'].value)
            self.assertEqual(w['TB']['A1'].value,'Synthetic raw sheet')
            asset.write_bytes(b'different')
            with self.assertRaisesRegex(ValueError,'Original KOB1'):
                g.apply_verified_no_gi(fixture(),proof,low,asset)
    def test_sanitized_geometry_restores_only_the_month_label(self):
        coal=fixture()['Batu bara']
        coal['B13']=None;coal['B14']='Nov'
        coal['B23']=None;coal['B22']='Sept'
        for col in 'CDEFGHI':coal[f'{col}23']=None
        self.assertEqual(g.october_row(coal,g.LOW),(4,13))
        self.assertEqual(g.october_row(coal,g.MEDIUM),(17,23))
        self.assertEqual(coal['B13'].value,'Okt')
        self.assertEqual(coal['B23'].value,'Okt')
        coal['B23']=None;coal['B22']='Feb'
        with self.assertRaisesRegex(ValueError,'geometry'):
            g.october_row(coal,g.MEDIUM)

    def test_reject_absent_mismatch_or_gi(self):
        a,p,s,r=context()
        for receipt,reproof in [({},p),(r,{**p,'m1Sha256':'f'*64})]:
            with self.assertRaises(ValueError): g.bind_omission(s,receipt,reproof,a,jid)
        with self.assertRaisesRegex(ValueError,'no GI deduction'):
            g.bind_omission({**s,'giCorrection':{'rule':'LOW_NET_OF_MEDIUM_GI'}},r,p,a,jid)
        with self.assertRaisesRegex(ValueError,'original capture'):
            g.bind_omission(s,r,p,a,'cccccccc-abcd-1234-abcd-1234567890ab')

if __name__=='__main__': unittest.main()
