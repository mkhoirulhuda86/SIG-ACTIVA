import csv
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest

file=Path(__file__).with_name('Verify-Tb7000NoProductionGi.py')
spec=importlib.util.spec_from_file_location('proof',file)
proof=importlib.util.module_from_spec(spec)
spec.loader.exec_module(proof)
JOB='30303030-1234-1234-1234-123456789abc'
COLLECTOR='d'*64
NONCE='f'*32


class TestProof(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)/JOB
        self.native=self.root/'tb7000-native'
        self.native.mkdir(parents=True)
        self.scope=dict(companyCode='7000',fiscalYear=2026,fiscalPeriod=10)
        self.request=self.root/'request.json'
        self.write(self.request,self.scope)
        self.kob_row=dict(BUDAT='01.10.2026',PERIO='010',WERKS='7702',MATNR='112-100-0009',
                          AUFNR='11111111',MBGBTR='123,456',KSTAR='62110005',MEINB='TO',BUKRS='7000',WKGBTR='1.000')
        self.set_kob([self.kob_row])
        m1=self.native/'m1.raw.xlsx'
        m1.write_bytes(b'test-double, not a workbook')
        self.m1={'file':m1.name,'sha256':proof.digest(m1),'rowCount':1,'observedCompanyCode':'7000',
                 'observedFiscalYear':2026,'observedFiscalPeriod':10,'transaction':'S_PL0_86000028','selector':'7000'}
        self.balance={'62110004':(0,0,0)}
        self.capture()
        self.mb_row=dict(MATNR=proof.MATERIAL,WERKS=proof.PLANT,BUDAT='01.10.2026',BWART='102',
                         MBLNR='5000000011',MJAHR='2026',ZEILE='1',AUFNR='',MENGE='2.000,100-',MEINS='TO',DMBTR='0',WAERS='IDR',BUKRS='7000')
        self.set_mb([self.mb_row,self.mb_row|dict(BWART='311',ZEILE='2',MENGE='2.000,100')])

    def write(self,p,doc): p.write_text(json.dumps(doc))

    def tsv(self,p,rows):
        buf=io.StringIO()
        w=csv.DictWriter(buf,fieldnames=list(rows[0]),delimiter='\t')
        w.writeheader(); w.writerows(rows)
        p.write_bytes(buf.getvalue().encode('utf-16'))

    def set_kob(self,rows):
        p=self.native/'KOB1.raw.tsv'
        self.tsv(p,rows)
        self.kob=dict(file=p.name,sha256=proof.digest(p),rowCount=len(rows),observedCompanyCode='7000',
                      observedFiscalYear=2026,observedFiscalPeriod=10,transaction='KOB1',selector='COAL_GI',
                      observedPostingFrom='2026-10-01',observedPostingTo='2026-10-31')

    def capture(self):
        reports={'KOB1_COAL_GI':self.kob,'M1_TB':self.m1}
        for mod,key in [('KOB1','KOB1_COAL_GI'),('M1','M1_TB')]:
            self.write(self.native/(mod+'-module.json'),dict(nonce=NONCE,reports={key:reports[key]}))
        self.write(self.native/'verified-sap-capture.json',dict(protocol=1,status='SAP_CAPTURE_VERIFIED',nonce=NONCE,
                   startedEpoch=1,requestSha256=proof.digest(self.request),reports=reports,**self.scope))

    def set_mb(self,rows,**changes):
        p=self.native/'mb51.raw.tsv'
        table=[]
        for data in rows:
            cols=['']*len(proof.SAP_MB51_HEADER)
            for key,pos in proof.SAP_MB51_COLUMNS.items(): cols[pos]=data[key]
            cols[23]='10' if data['BWART']!='311' else ''
            table.append(cols)
        def locale(v):
            return format(v,',f').replace(',','~').replace('.',',').replace('~','.')
        totals=['']*25
        totals[1]='*';totals[11]='TO';totals[21]='IDR'
        totals[10]=locale(sum(proof.known_number(r['MENGE']) for r in rows))
        totals[14]=locale(sum(proof.known_number(r['DMBTR']) for r in rows))
        heading=['']*30;heading[0]='13.12.2026';heading[3]='Material Document List';heading[29]='1'
        lines=['13.12.2026   Dynamic List Display    1','','\t'.join(heading),'','',
               '\t'.join(proof.SAP_MB51_HEADER),'']+['\t'.join(r) for r in table]+['','\t'.join(totals)]
        p.write_bytes(('\r\n'.join(lines)+'\r\n').encode('utf-16'))
        doc=dict(protocol=1,jobId=JOB,nonce=NONCE,scope=self.scope,transaction='MB51',material=proof.MATERIAL,
                 plant=proof.PLANT,postingFrom='2026-10-01',postingTo='2026-10-31',movementSelection='ALL',
                 selectionVerified=True,exportComplete=True,countMethod='SAP_CLASSIC_LIST_STATUS',
                 collectorSha256=COLLECTOR,exportMethod='SAP_NATIVE_DETAIL_TSV',nativeLayout=proof.NATIVE_LAYOUT,nativeCount=len(rows),
                 file=p.name,sha256=proof.digest(p))
        self.write(self.native/'mb51-native-receipt.json',doc|changes)

    def verify(self):
        return proof.verify(self.root,JOB,2026,10,COLLECTOR,lambda *args,**kw:self.balance)

    def test_stock_is_not_production_gi_and_ids_are_not_shared(self):
        out=self.verify()
        self.assertEqual(out['mb51NativeRows'],2)
        self.assertEqual({x['movementType'] for x in out['rows']},{'102','311'})
        self.assertEqual(out['sourceSha256'],out['kob1Sha256'])
        self.assertNotIn(self.mb_row['MBLNR'],json.dumps(out))
        self.assertNotIn(self.mb_row['MENGE'],json.dumps(out))

    def test_collector_and_partial_controls(self):
        for changes in ({'nativeCount':3},{'collectorSha256':'a'*64},{'exportComplete':False},
                        {'countMethod':'BLANK_STATUS'},{'movementSelection':'261/262'}):
            with self.subTest(changes=changes):
                self.set_mb([self.mb_row],**changes)
                with self.assertRaises(ValueError):self.verify()

    def test_either_direction_prohibits_even_zero_or_offset(self):
        for movement in ('261','262'):
            with self.subTest(movement=movement):
                self.set_mb([self.mb_row|dict(BWART=movement,MENGE='0')])
                with self.assertRaisesRegex(ValueError,'production-GI'):self.verify()

    def test_wrong_material_plant_date_or_duplicate(self):
        for row in [self.mb_row|dict(WERKS='7710'),self.mb_row|dict(MATNR='112-100-0009'),
                    self.mb_row|dict(BUDAT='01.11.2026')]:
            self.set_mb([row])
            with self.assertRaisesRegex(ValueError,'outside'):self.verify()
        self.set_mb([self.mb_row,self.mb_row])
        with self.assertRaisesRegex(ValueError,'duplicate'):self.verify()

    def test_native_layout_cannot_fallback_to_po_item(self):
        path=self.native/'mb51.raw.tsv'
        source=path.read_text(encoding='utf-16').splitlines()
        source[5]='\t'.join(source[5].split('\t')[:-1])
        path.write_text('\r\n'.join(source),encoding='utf-16')
        with self.assertRaisesRegex(ValueError,'material-document Item'):
            proof.parse_native_export(path,2)
        with self.assertRaisesRegex(ValueError,'supported limit'):
            proof.parse_native_export(path,301)

    def test_changed_physical_bytes(self):
        with (self.native/'mb51.raw.tsv').open('ab') as f:f.write(b'-altered')
        with self.assertRaisesRegex(ValueError,'digests'):self.verify()

    def test_original_kob1_medium_or_missing_m1_blocks(self):
        self.balance={}
        with self.assertRaisesRegex(ValueError,'M1'):self.verify()
        self.balance={'62110004':(0,0,0)}
        self.set_kob([self.kob_row,self.kob_row|dict(KSTAR='62110004',MATNR=proof.MATERIAL)])
        self.capture()
        with self.assertRaisesRegex(ValueError,'KOB1 contains Medium'):self.verify()

    def test_partial_original_kob1_has_no_active_medium_and_requires_positive_low(self):
        full=self.native/'KOB1.raw.tsv'
        placeholder=self.kob_row|dict(MATNR='',KSTAR='62110004',MBGBTR='0',WKGBTR='0')
        self.set_kob([self.kob_row,placeholder])
        self.assertEqual(proof.validate_low_only_kob1_preview(full),1)
        self.set_kob([self.kob_row,self.kob_row|dict(KSTAR='62110004',MATNR=proof.MATERIAL,MBGBTR='0',WKGBTR='0')])
        with self.assertRaisesRegex(ValueError,'Medium'):proof.validate_low_only_kob1_preview(full)
        self.set_kob([self.kob_row|dict(MBGBTR='0')])
        with self.assertRaisesRegex(ValueError,'positive Low'):proof.validate_low_only_kob1_preview(full)

    def test_request_bytes_and_period_cannot_be_reused(self):
        self.request.write_text(self.request.read_text()+'\n')
        with self.assertRaisesRegex(ValueError,'different request'):self.verify()
        with self.assertRaisesRegex(ValueError,'outside|scope'):
            proof.verify(self.root,JOB,2026,11,COLLECTOR,lambda *args,**kw:self.balance)


if __name__=='__main__':
    unittest.main()
