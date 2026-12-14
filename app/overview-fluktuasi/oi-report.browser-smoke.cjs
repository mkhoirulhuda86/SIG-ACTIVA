/* Offline app-route smoke; no real app credentials or financial writes. */
const assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const {createRequire}=require('node:module');
const {join}=require('node:path');
const fixtureRoot=process.env.SIG_BROWSER_FIXTURE_ROOT, secret=process.env.AUTH_SECRET;
const url=process.env.SIG_OI_FIXTURE_ORIGIN??'http://127.0.0.1:43139';
if(!fixtureRoot||!secret||!/^http:\/\/127\.0\.0\.1:\d+$/.test(url))throw Error('Use a local origin and test-only fixture settings.');
const req=createRequire(join(fixtureRoot,'package.json'));
const {chromium}=req('playwright');
const runtime=req('@sparticuz/chromium').default;
const data=['2026-08','2026-09'].map((periode,i)=>({accountCode:'71510101',periode,amount:10000000*(i+1),klasifikasi:'Contoh sintetis'}));
(async()=>{
 const browser=await chromium.launch({executablePath:await runtime.executablePath(),args:runtime.args,headless:true});
 try{
  for(const [width,route] of [[375,'overview-fluktuasi'],[1440,'detail-akun-fluktuasi']]){
   const page=await browser.newPage({viewport:{width,height:860},reducedMotion:'reduce'});
   page.setDefaultTimeout(15000);
   page.setDefaultNavigationTimeout(90000);
   const payload=Buffer.from(JSON.stringify({uid:1,role:'STAFF_ACCOUNTING',name:'Fixture',exp:Math.floor(Date.now()/1000)+600})).toString('base64url');
   await page.context().addCookies([{name:'sigactiva_session',value:payload+'.'+createHmac('sha256',secret).update(payload).digest('base64url'),url}]);
   await page.addInitScript(()=>{localStorage.setItem('isAuthenticated','true');localStorage.setItem('userRole','STAFF_ACCOUNTING');});
   let mode='required-error', writes=0;
   await page.route('**/api/**',r=>r.fulfill({json:[]}));
   await page.route('**/api/fluktuasi**',r=>{
    if(r.request().method()!=='GET'){writes++;return r.abort();}
    const path=new URL(r.request().url()).pathname;
    if(path==='/api/fluktuasi/akun-periodes'){
     if(mode==='required-error')return r.fulfill({status:503,json:{success:false,error:'synthetic private backend error'}});
     return r.fulfill({json:{success:true,data:mode==='empty'?[]:data}});
    }
    if(path==='/api/fluktuasi/keywords'&&mode==='denied')return r.fulfill({status:403,json:{success:false}});
    if(path==='/api/fluktuasi/sheet-rows'&&mode==='partial')return r.fulfill({status:503,json:{}});
    if(path==='/api/fluktuasi')return r.fulfill({status:404,json:{success:false,message:'Tidak ada data fluktuasi tersimpan'}});
    return r.fulfill({json:{success:true,data:[]}});
   });
   await page.goto(url+'/'+route,{waitUntil:'domcontentloaded'});
   const retry=page.getByRole('button',{name:'Coba lagi',exact:true});
   const alert=page.getByRole('alert');
   const periods=page.getByRole('combobox',{name:'Periode fluktuasi'});
   await alert.getByText('Laporan OI/EXP gagal dimuat').waitFor();
   assert.equal(await page.getByText('Belum ada data fluktuasi',{exact:true}).count(),0);
   assert.equal(await page.getByText('synthetic private backend error').count(),0);
   mode='partial';await retry.press('Enter');
   await alert.getByText('Sumber laporan OI/EXP belum lengkap').waitFor();
   await alert.getByText(/Rincian transaksi/).waitFor();
   await periods.selectOption('2026-08');
   mode='required-error';await retry.press('Enter');
   await alert.getByText('Laporan OI/EXP gagal diperbarui').waitFor();
   assert.equal(await periods.inputValue(),'2026-08');
   mode='partial';await retry.press('Enter');
   await alert.getByText('Sumber laporan OI/EXP belum lengkap').waitFor();
   assert.equal(await periods.inputValue(),'2026-08');
   mode='denied';await retry.press('Enter');
   await alert.getByText('Laporan OI/EXP tidak dapat diakses').waitFor();
   assert.equal(await periods.count(),0);
   mode='empty';await retry.press('Enter');
   await page.getByText('Belum ada data fluktuasi',{exact:true}).waitFor();
   assert.equal(await alert.getByText(/Laporan OI\/EXP|Sumber laporan OI\/EXP/).count(),0);
   assert.equal(writes,0);
   assert.ok(await page.locator('html').evaluate(el=>el.scrollWidth)<=width+1);
   console.log('PASS',route,width,'required, optional, stale, denied, valid empty, retained period and GET-only');
   await page.close();
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
