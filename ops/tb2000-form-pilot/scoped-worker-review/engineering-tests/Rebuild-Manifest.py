import hashlib,json,pathlib
d=pathlib.Path(__file__).resolve().parent.parent
names=['Ensure-SapSession.ps1','Export-Tb2000CcNative.vbs','Isolate-Tb2000ExcelCapture.py','Normalize-Tb2000Excel.py','package-scope.json','Prepare-Tb2000Inputs.py','Run-DesktopAgent.ps1','SapSessionGate.vbs','Start-Tb2000ScopedStage.ps1','Tb2000-PeriodAware.ps1','Tb2000-ScopedStageAdapter.ps1','Tb2000StageScope.py','Verify-Tb2000ScopedForm.mjs','portable/build-cost-structure-executable.cjs','portable/build-cost-structure-package.mjs','portable/engine-portable-manifest.json','portable/LICENSE-Prisma-Runtime','portable/LICENSE-SheetJS']
h=lambda x:hashlib.sha256((d/x).read_bytes()).hexdigest()
scope=json.loads((d/'package-scope.json').read_bytes())
assert all(h(n)==x for n,x in scope['files'].items())
assert h('portable/build-cost-structure-executable.cjs')=='f5435aad012a4c0c9cf5f0ecc81308afafe9ffc9b7e40866a6b9609d99b59c4d'
f=d/'files.json'
with f.open('x',encoding='utf-8') as g:json.dump({n:h(n) for n in names},g,separators=(',',':'))
print(h('files.json'))
