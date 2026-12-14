"""Optional Playwright fixture smoke. Never allows a real administrative API call."""
import base64
import hashlib
import hmac
import json
import os
import re
import time
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

ORIGIN=os.environ.get('ADMIN_FIXTURE_ORIGIN','http://127.0.0.1:3117')
assert urlparse(ORIGIN).hostname=='127.0.0.1'
SECRET='synthetic-admin-workspace-fixture-only-offline-2026'
def b64(value): return base64.urlsafe_b64encode(value).decode().rstrip('=')
payload=b64(json.dumps({'uid':987654,'role':'ADMIN_SYSTEM','name':'Admin Fixture','exp':int(time.time())+600}).encode())
token=payload+'.'+b64(hmac.new(SECRET.encode(),payload.encode(),hashlib.sha256).digest())

def main():
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('ADMIN_FIXTURE_CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox'])
        for width in (375,1280):
            run(browser,width)
        browser.close()
    print('ADMIN_WORKSPACE_FIXTURES_PASS_375PX_1280PX')

def run(browser,width):
    context=browser.new_context(viewport={'width':width,'height':820},reduced_motion='reduce')
    context.add_init_script("localStorage.setItem('isAuthenticated','true'); localStorage.setItem('userRole','ADMIN_SYSTEM'); localStorage.setItem('username','Admin Fixture')")
    context.add_cookies([{'name':'sigactiva_session','value':token,'url':ORIGIN}])
    mode={'users':'error','agent':'error'}
    requests=[]
    stamp='2026-12-13T00:00:00.000Z'
    fake={'success':True,'users':[{'id':1,'username':'syntheticuser','email':'test@example.invalid','name':'Pengguna Contoh','role':'STAFF_ACCOUNTING','isApproved':True,'createdAt':stamp,'updatedAt':stamp}]}
    device={'id':'synthetic-device','name':'Desktop Contoh','lastSeenAt':stamp,'runtimeState':'READY','revokedAt':None}
    job={'id':'synthetic-job','deviceId':device['id'],'kind':'TB','companyCode':'7000','fiscalYear':2026,'fiscalPeriod':9,'state':'queued','createdAt':stamp}
    def fixture(route):
        address=urlparse(route.request.url)
        if f'{address.scheme}://{address.netloc}'!=ORIGIN:
            route.abort();return
        if not address.path.startswith('/api/'):
            route.continue_();return
        # Intercept all API traffic, including unknown calls and write attempts.
        requests.append((address.path,route.request.method,address.query))
        if route.request.method!='GET':
            route.fulfill(status=405,json={'error':'Unexpected mutation in read-state fixture'});return
        if address.path=='/api/users': key='users'
        elif address.path=='/api/admin/desktop-agents': key='agent'
        else:
            route.fulfill(status=200,json={'success':True,'notifications':[]});return
        if mode[key] in ('error','denied'):
            route.fulfill(status=403 if mode[key]=='denied' else 500,json={'error':'private raw read error test'});return
        if key=='users': body={'success':True,'users':[]} if mode[key]=='empty' else fake
        else: body={'devices':[] if mode[key]=='empty' else [device],'jobs':[] if mode[key]=='empty' else [job],'login':None,'registrationEnabled':False}
        route.fulfill(status=200,json=body)
    context.route('**/*',fixture)
    page=context.new_page()
    try:
        page.goto(ORIGIN+'/user-management',wait_until='domcontentloaded',timeout=150000)
        expect(page.get_by_text('Daftar pengguna tidak bisa dimuat')).to_be_visible(timeout=25000)
        expect(page.get_by_text('Belum ada data pengguna.')).to_have_count(0)
        expect(page.get_by_text('private raw read error test')).to_have_count(0)
        mode['users']='empty'
        page.get_by_role('button',name='Coba lagi').press('Enter')
        expect(page.get_by_text('Belum ada data pengguna.')).to_be_visible()
        mode['users']='filled'
        page.get_by_role('button',name='Perbarui daftar').click()
        expect(page.get_by_text('Pengguna Contoh',exact=True)).to_be_visible()
        mode['users']='error'
        page.get_by_role('button',name='Perbarui daftar').click()
        expect(page.get_by_text('Menampilkan daftar terakhir',exact=False)).to_be_visible()
        expect(page.get_by_text('Pengguna Contoh',exact=True)).to_be_visible()
        mode['users']='filled'
        page.get_by_role('button',name='Coba lagi').press('Enter')
        expect(page.get_by_text('Menampilkan daftar terakhir',exact=False)).to_have_count(0)
        edit=page.get_by_role('button',name='Edit pengguna Pengguna Contoh')
        edit.press('Enter')
        dialog=page.get_by_role('dialog',name='Edit User')
        expect(dialog).to_be_visible()
        expect(dialog.get_by_label('Username')).to_have_value('syntheticuser')
        expect(dialog.get_by_role('button',name='Tampilkan password')).to_be_visible()
        page.keyboard.press('Escape')
        expect(dialog).to_have_count(0)
        expect(edit).to_be_focused()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        mode['users']='denied'
        page.get_by_role('button',name='Perbarui daftar').click()
        expect(page.get_by_text('Akses daftar pengguna tidak tersedia')).to_be_visible()
        expect(page.get_by_text('Pengguna Contoh',exact=True)).to_have_count(0)

        page.goto(ORIGIN+'/admin/desktop-agents',wait_until='domcontentloaded',timeout=150000)
        expect(page.get_by_text('Data Desktop Agent tidak bisa dimuat')).to_be_visible(timeout=25000)
        expect(page.get_by_text('Belum ada perangkat.')).to_have_count(0)
        mode['agent']='empty'
        page.get_by_role('button',name='Coba lagi').press('Enter')
        expect(page.get_by_text('Belum ada perangkat.')).to_be_visible()
        expect(page.get_by_text('Belum ada pekerjaan dalam antrean.')).to_be_visible()
        mode['agent']='filled'
        page.get_by_role('button',name='Perbarui',exact=True).click()
        expect(page.get_by_role('cell',name='Desktop Contoh').first).to_be_visible()
        page.get_by_role('combobox',name=re.compile('^Status')).select_option('working')
        expect(page.get_by_text('Tidak ada pekerjaan untuk filter ini.')).to_be_visible()
        page.get_by_role('button',name='Reset filter').press('Enter')
        expect(page.get_by_role('cell',name='Trial Balance',exact=False)).to_be_visible()
        page.get_by_role('combobox',name=re.compile('^Perangkat')).select_option(device['id'])
        expect(page.get_by_role('button',name='Perbarui',exact=True)).to_be_enabled()
        mode['agent']='error'
        page.get_by_role('button',name='Perbarui',exact=True).click()
        expect(page.get_by_text('Menampilkan data terakhir',exact=False)).to_be_visible()
        expect(page.get_by_role('cell',name='Trial Balance',exact=False)).to_be_visible()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        mode['agent']='filled'
        page.get_by_role('button',name='Coba lagi').press('Enter')
        expect(page.get_by_text('Menampilkan data terakhir',exact=False)).to_have_count(0)
        assert ('/api/admin/desktop-agents','GET','deviceId=synthetic-device') in requests
        assert all(r[1]=='GET' for r in requests)
    finally: context.close()

if __name__=='__main__': main()
