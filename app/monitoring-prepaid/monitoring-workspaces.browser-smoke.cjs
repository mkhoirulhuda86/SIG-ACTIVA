/* Local/browser integration only. Point to a locally running Next dev with dummy
   DB settings. The fixture stubs financial requests and never writes a database. */
const assert = require('node:assert/strict');
const {createHmac} = require('node:crypto');
const {createRequire} = require('node:module');
const {join} = require('node:path');
const fixtureRoot=process.env.SIG_BROWSER_FIXTURE_ROOT;
const secret=process.env.AUTH_SECRET;
const url=process.env.SIG_MONITORING_FIXTURE_ORIGIN ?? 'http://127.0.0.1:43119';
if(!fixtureRoot||!secret||!/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) throw Error('Supply local fixture dependencies, origin, and test-only auth secret.');
const req=createRequire(join(fixtureRoot,'package.json'));
const {chromium}=req('playwright');
const browserRuntime=req('@sparticuz/chromium').default;
const prepaid={id:1,companyCode:'7000',alokasi:'Fixture',kdAkr:'18000001',namaAkun:'Prepaid sintetis',totalAmount:1000000,startDate:'2026-09-01',
  period:1,periodUnit:'Bulan',remaining:750000,totalAmortisasi:250000,amortisasiBulanIni:250000,pembagianType:'manual',vendor:'Fixture',type:'A'};
const accrual={id:2,companyCode:'7000',kdAkr:'23000001',kdAkunBiaya:'61000001',vendor:'Vendor fixture',deskripsi:'Accrual sintetis',
  startDate:'2026-09-01',totalAmount:1000000,saldoAwal:1000000,jumlahPeriode:1,pembagianType:'manual',
  periodes:[{id:3,periodeKe:1,bulan:'Sep 2026',tahun:2026,amountAccrual:1000000,saldo:1000000,totalRealisasi:0,realisasis:[],costcenters:[]}]};
const noOverflow=async(page,width)=>assert.ok(await page.locator('html').evaluate(e=>e.scrollWidth)<=width+1);
(async()=>{
 const browser=await chromium.launch({executablePath:await browserRuntime.executablePath(),args:browserRuntime.args,headless:true});
 try{
  for(const [width,height] of [[375,812],[812,375],[1440,900]]){
   const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'});
   page.setDefaultTimeout(15000); page.setDefaultNavigationTimeout(90000);
   const payload=Buffer.from(JSON.stringify({uid:1,role:'STAFF_ACCOUNTING',name:'UI Fixture',exp:Math.floor(Date.now()/1000)+600})).toString('base64url');
   await page.context().addCookies([{name:'sigactiva_session',value:payload+'.'+createHmac('sha256',secret).update(payload).digest('base64url'),url}]);
   await page.addInitScript(()=>{localStorage.setItem('isAuthenticated','true');localStorage.setItem('userRole','STAFF_ACCOUNTING');localStorage.setItem('username','UI Fixture');});
   await page.route('**/api/**', route=>route.fulfill({json:[]}));
   let main=0, details=0, cc=0, real=0;
   await page.route('**/api/prepaid**', route=>{
     const q=new URL(route.request().url()).searchParams;
     if(q.has('periodes'))return ++details===1?route.fulfill({status:503,body:'{}'}):route.fulfill({json:[]});
     return ++main===1?route.fulfill({status:503,body:'{}'}):route.fulfill({json:[prepaid]});
   });
   await page.route('**/api/accrual**', route=>{
     const p=new URL(route.request().url()).pathname;
     if(p.endsWith('/periode-costcenter'))return ++cc===1?route.fulfill({status:503,body:'{}'}):route.fulfill({json:[]});
     if(p.endsWith('/realisasi'))return ++real===1?route.fulfill({status:503,body:'{}'}):route.fulfill({json:[]});
     return route.fulfill({json:[accrual]});
   });
   await page.goto(url+'/monitoring-prepaid',{waitUntil:'domcontentloaded'});
   await page.getByRole('alert').getByText('Data prepaid gagal dimuat').waitFor();
   assert.equal(await page.getByText('Total Saldo',{exact:true}).count(),0);
   assert.equal(await page.getByText('Belum ada data prepaid',{exact:true}).count(),0);
   await page.getByRole('button',{name:'Coba lagi',exact:true}).press('Enter');
   await page.getByText('Prepaid sintetis',{exact:true}).waitFor();
   await page.getByRole('button',{name:'Detail periode 18000001'}).press('Enter');
   await page.getByRole('alert').getByText('Detail periode gagal dimuat').waitFor();
   assert.equal(await page.getByText('Belum ada jadwal amortisasi').count(),0);
   await page.getByRole('button',{name:'Coba lagi',exact:true}).press('Enter');
   await page.getByText('Belum ada jadwal amortisasi').waitFor();
   await page.getByRole('searchbox',{name:'Cari prepaid'}).fill('no-matching-fixture');
   await page.getByText('Tidak ada prepaid yang cocok dengan filter').waitFor();
   await page.getByRole('button',{name:'Hapus filter'}).press('Enter');
   await page.getByText('Prepaid sintetis',{exact:true}).waitFor();
   assert.ok((await page.getByRole('button',{name:'Laporan Prepaid'}).boundingBox()).height>=44);
   await noOverflow(page,width);
   await page.goto(url+'/monitoring-accrual',{waitUntil:'domcontentloaded'});
   await page.getByRole('searchbox',{name:'Cari accrual'}).fill('Vendor fixture');
   await page.getByRole('button',{name:'Grup akun accrual 23000001'}).press('Enter');
   await page.getByRole('button',{name:'Grup vendor accrual Vendor fixture'}).press('Enter');
   await page.getByRole('button',{name:'Detail periode accrual 23000001'}).press('Enter');
   await page.getByRole('button',{name:'Rincian Accrual',exact:true}).click();
   await page.getByRole('alert').getByText('Rincian cost center gagal dimuat').waitFor();
   await page.getByRole('button',{name:'Coba lagi',exact:true}).press('Enter');
   await page.getByText('Belum ada rincian untuk periode ini',{exact:true}).waitFor();
   await page.getByRole('button',{name:'Tutup rincian cost center'}).press('Enter');
   await page.getByRole('button',{name:'Input Realisasi',exact:true}).click();
   await page.getByRole('alert').getByText('Riwayat realisasi gagal dimuat').waitFor();
   await page.getByRole('button',{name:'Coba lagi',exact:true}).press('Enter');
   await page.getByText('Belum ada realisasi untuk periode ini',{exact:true}).waitFor();
   await page.getByRole('button',{name:'Tutup riwayat realisasi'}).press('Enter');
   await noOverflow(page,width);
   console.log('PASS: Prepaid and Accrual real-route error/retry, keyboard and layout',width,height);
   await page.close();
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
