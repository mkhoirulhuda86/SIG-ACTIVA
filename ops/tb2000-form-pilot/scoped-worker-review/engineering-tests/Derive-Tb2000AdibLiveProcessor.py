import argparse,pathlib as P,re,hashlib,shutil,json
ap=argparse.ArgumentParser()
ap.add_argument('original',type=P.Path);ap.add_argument('out',type=P.Path);ap.add_argument('approved_manifest_sha256')
x=ap.parse_args()
src=x.original.resolve(strict=True);dst=x.out
def sha(f):return hashlib.sha256(f.read_bytes()).hexdigest()
def must(ok):
 if not ok:raise SystemExit('ADIB_SOURCE_UNVERIFIED_OR_UNEXPECTED_GOLDEN_BLOCK')
mfile=src/'tb2000-input-hashes.json'
must(re.fullmatch(r'[0-9a-f]{64}',x.approved_manifest_sha256) and sha(mfile)==x.approved_manifest_sha256)
m=json.loads(mfile.read_text(encoding='utf-8-sig'))
assets={'runtime/sap_pull_runtime.vbs':'runtimeSha256','TB_TEMPLATE_2000.xlsx':'templateSha256','tb_processor.ps1':'processorSha256'}
for fn,k in assets.items():
 p=src/fn
 must(p.is_file() and not p.is_symlink() and p.resolve(strict=True)==p and sha(p)==m[k])
p=src/'tb_processor.ps1'; before=p.read_bytes()
start=b'# Golden regression guard, only for the known August 2026 test case.'
end=b"$templateMap=Read-XlsxSheet $template 'Rincian Biaya'"
must(before.count(start)==1 and before.count(end)==1)
i=before.index(start);j=before.index(end)
must(i<j)
block=before[i:j]
must(re.search(rb'(?m)^if \(\$Year -eq 2026 -and \$Period -eq 8\) \{\r?$',block)!=None and
    len(re.findall(rb'\b(?:TB|ADM|PSR|DRV)=\d+\.\d+',block))==4 and
    block.count(b'Golden August check gagal')==1 and block.count(b'[math]::Abs')==1 and
    block.count(b'$gold=@{')==1 and block.count(b'$actual=@{')==1 and len(block.splitlines()) in (11,12,13,14))
must(b'Golden August' not in before[:i]+before[j:] and b'$gold=@{' not in before[:i]+before[j:])
nl=b'\r\n' if b'\r\n' in block else b'\n'
after=before[:i]+b'# Historical golden benchmark is test-only; live always uses current-source validations.'+nl+nl+before[j:]
must(not dst.exists() and dst.parent.resolve(strict=True)==dst.parent and src!=dst)
dst.mkdir();(dst/'runtime').mkdir()
for fn,k in assets.items():
 if fn!='tb_processor.ps1':shutil.copy2(src/fn,dst/fn);must(sha(dst/fn)==m[k])
(dst/'tb_processor.ps1').write_bytes(after)
must((dst/'tb_processor.ps1').read_bytes()==after)
m['processorSha256']=sha(dst/'tb_processor.ps1')
newm=dst/'tb2000-input-hashes.json';newm.write_text(json.dumps(m,separators=(',',':')),encoding='utf-8')
print('ONLY_GOLDEN_BLOCK_REMOVED=True')
print('PROCESSOR_SHA='+m['processorSha256'])
print('PRIVATE_DERIVED_MANIFEST_SHA='+sha(newm))
