"""Run against loopback Next with synthetic Admin auth and GET-only HPP fixtures."""
import base64
import hashlib
import hmac
import json
import os
import time
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

ORIGIN = 'http://127.0.0.1:3118'
SECRET = 'synthetic-hpp-manager-fixture-only-offline-2026'
def b64(value):
    return base64.urlsafe_b64encode(value).decode().rstrip('=')

payload = b64(json.dumps({'uid':987654,'role':'ADMIN_SYSTEM','name':'HPP Fixture','exp':int(time.time())+600}).encode())
token = payload+'.'+b64(hmac.new(SECRET.encode(),payload.encode(),hashlib.sha256).digest())

def check(browser, width):
    ctx = browser.new_context(viewport={'width':width,'height':820}, reduced_motion='reduce')
    ctx.add_init_script("localStorage.setItem('isAuthenticated','true'); localStorage.setItem('userRole','ADMIN_SYSTEM'); localStorage.setItem('username','HPP Fixture')")
    ctx.add_cookies([{'name':'sigactiva_session','value':token,'url':ORIGIN}])
    mode = {'history':'error','sync':'error'}
    requests = []
    writes = []
    stamp = '2026-01-01T00:00:00.000Z'
    item = {'id':1,'fiscalYear':2025,'fiscalPeriod':9,'revision':1,'sourceType':'EXCEL','sourceName':'Bukti HPP sintetis','createdAt':stamp,'publishedAt':stamp,'isCurrent':True,'createdBy':None,'_count':{'observations':12}}
    device = {'id':'fixture','name':'Agent HPP sintetis','lastSeenAt':stamp,'revokedAt':None}
    def route_fixture(route):
        url = urlparse(route.request.url)
        if f'{url.scheme}://{url.netloc}' != ORIGIN:
            route.abort()
        elif not url.path.startswith('/api/'):
            route.continue_()
        elif route.request.method != 'GET':
            writes.append(url.path)
            route.fulfill(status=405,json={})
        elif url.path=='/api/auth/me':
            route.fulfill(json={'success':True,'user':{'id':987654,'role':'ADMIN_SYSTEM','name':'HPP Fixture','isApproved':True}})
        elif url.path in ('/api/hpp/import','/api/hpp/sync'):
            requests.append((url.path,url.query))
            current = mode['history' if url.path.endswith('/import') else 'sync']
            if current in ('error','denied'):
                route.fulfill(status=503 if current=='error' else 403,json={'error':'DO_NOT_EXPOSE_RAW'})
            elif url.path.endswith('/import'):
                year = int(url.query.split('=')[1]) if url.query else 2026
                route.fulfill(json={'year':year,'years':[2026,2025],'history':[item] if year==2025 else [],'truncated':False})
            else:
                route.fulfill(json={'devices':[device] if current=='populated' else [],'jobs':[],'isAdmin':True,'sapPublishEnabled':False,'autoFillEnabled':False})
        else:
            route.fulfill(json={})
    ctx.route('**/*', route_fixture)
    page = ctx.new_page()
    try:
        page.goto(ORIGIN+'/hpp-cost-intelligence/data-management',wait_until='domcontentloaded',timeout=150000)
        expect(page.get_by_text('Histori HPP tidak dapat dimuat',exact=True)).to_be_visible(timeout=25000)
        expect(page.get_by_text('Belum ada histori publikasi',exact=True)).to_have_count(0)
        mode['history']='empty'
        page.get_by_role('button',name='Coba lagi').press('Enter')
        expect(page.get_by_text('Belum ada histori publikasi',exact=True)).to_be_visible()
        mode['history']='error'
        page.get_by_role('combobox',name='Tahun histori').select_option('2025')
        expect(page.get_by_text('Histori HPP tidak dapat dimuat',exact=True)).to_be_visible()
        expect(page.get_by_role('combobox',name='Tahun histori')).to_have_value('2025')
        mode['history']='populated'
        page.get_by_role('button',name='Coba lagi').press('Enter')
        expect(page.get_by_role('cell',name='Bukti HPP sintetis')).to_be_visible()
        assert requests.count(('/api/hpp/import','year=2025'))==2
        mode['history']='denied'
        page.get_by_role('button',name='Perbarui histori').click()
        expect(page.get_by_text('Akses histori HPP tidak tersedia',exact=True)).to_be_visible()
        expect(page.get_by_role('cell',name='Bukti HPP sintetis')).to_have_count(0)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        page.goto(ORIGIN+'/hpp-cost-intelligence/sap-sync',wait_until='domcontentloaded',timeout=150000)
        expect(page.get_by_text('SAP Sync tidak dapat dimuat',exact=True)).to_be_visible(timeout=25000)
        expect(page.get_by_text('Belum ada perangkat terdaftar.')).to_have_count(0)
        expect(page.get_by_text('Penggantian data SAP masih terkunci.',exact=False)).to_have_count(0)
        mode['sync']='empty'
        page.get_by_role('button',name='Coba lagi').press('Enter')
        expect(page.get_by_text('Belum ada perangkat terdaftar.')).to_be_visible()
        expect(page.get_by_text('Belum ada job.')).to_be_visible()
        mode['sync']='populated'
        page.get_by_role('button',name='Perbarui SAP Sync').click()
        expect(page.get_by_role('cell',name='Agent HPP sintetis')).to_be_visible()
        mode['sync']='error'
        page.get_by_role('button',name='Perbarui SAP Sync').click()
        expect(page.get_by_text('Status belum diperbarui',exact=True)).to_be_visible()
        expect(page.get_by_role('cell',name='Agent HPP sintetis')).to_be_visible()
        mode['sync']='denied'
        page.get_by_role('button',name='Coba lagi').press('Enter')
        expect(page.get_by_text('Akses SAP Sync tidak tersedia',exact=True)).to_be_visible()
        expect(page.get_by_role('cell',name='Agent HPP sintetis')).to_have_count(0)
        expect(page.get_by_text('DO_NOT_EXPOSE_RAW')).to_have_count(0)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert not writes, writes
    finally:
        ctx.close()

if __name__=='__main__':
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('HPP_FIXTURE_CHROMIUM','/tmp/chromium'),args=['--no-sandbox'])
        for width in (375,1280):
            check(browser,width)
        browser.close()
    print('HPP_MANAGEMENT_FIXTURES_PASS_375PX_1280PX')
