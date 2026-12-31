"""Windows CI: exact synthetic runtime, ephemeral signing key, verify-only install; no SAP/network."""
import datetime as dt, hashlib, json, os, pathlib, subprocess, sys, tempfile, uuid, zipfile

ROOT=pathlib.Path(__file__).resolve().parents[2]
BASE=ROOT/"scripts"/"desktop-agent"
HELPERS=BASE/"installer"
COMMIT=subprocess.check_output(["git","-C",str(ROOT),"rev-parse","HEAD"],text=True).strip()
PS="pwsh"
def run(*args, **kw):
 result=subprocess.run([str(a) for a in args],capture_output=True,text=True,**kw)
 if result.returncode:
  print(result.stdout,file=sys.stderr)
  print(result.stderr,file=sys.stderr)
  result.check_returncode()
 return result.stdout
def sha(data): return hashlib.sha256(data).hexdigest()
def dump(path,obj): path.write_text(json.dumps(obj,separators=(",",":")),encoding="utf-8")
def path(marker):
 return r"$"+"{AGENT_ROOT}\\"+marker.replace("/","\\")
def iso(t): return t.replace(microsecond=0).isoformat().replace("+00:00","Z")
def main():
 name="SIGActiva-OTA-Staging-CI-"+uuid.uuid4().hex
 create=f"$c=[Security.Cryptography.CngKeyCreationParameters]::new();$c.ExportPolicy=[Security.Cryptography.CngExportPolicies]::None;$k=[Security.Cryptography.CngKey]::Create([Security.Cryptography.CngAlgorithm]::Rsa,'{name}',$c);$k.Dispose()"
 # Default CNG key length may be too small; use an explicit 3072-bit key.
 create=create.replace("$k=[", "$c.Parameters.Add([Security.Cryptography.CngProperty]::new('Length',[BitConverter]::GetBytes([int]3072),[Security.Cryptography.CngPropertyOptions]::None));$k=[")
 run(PS,"-NoProfile","-NonInteractive","-Command",create)
 try:
  with tempfile.TemporaryDirectory(prefix="sig-installer-fixture-") as td:
   tmp=pathlib.Path(td); inputs=tmp/"approved"; inputs.mkdir()
   def fixture(n,data=b"CI FIXTURE ONLY"):
    p=inputs/n;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data);return p
   for n in ["engines/hpp/RUN_DASHBOARD_HPP.ps1","engines/tb/compact/build-cost-structure-package.mjs",
    "engines/tb/compact/build-cost-structure-executable.cjs","engines/tb/live/Tb2000-AdibFinal.ps1",
    "engines/tb/live/Tb7000-AdibFinal.ps1","engines/tb/live/live-manifest.json","engines/tb/live/adib/runtime/sap_pull_runtime.vbs",
    "engines/tb/live/adib/tb_processor.ps1","engines/tb/live/adib/TB_TEMPLATE_2000.xlsx",
    "engines/tb/live/adib/tb2000-input-hashes.json","runtime/python/python.exe","runtime/node/node.exe","prerequisites/pwsh/pwsh.exe","engines/tb/templates/template.xlsx","engines/tb/collector/collector.json","engines/tb/collector/modules.json"]:
    fixture(n)
   for n in ("GHOPO.py","SAP_GHOPO.vbs","GHOPO_WINDOWS_SAVE.py","Close-GHOPO-TempExcel.ps1","Close-GHOPO-TempExcel.vbs","Template_GHOPO.xlsx"):
    fixture("engines/tb/live/ghopo/"+n)
   run(PS,"-NoProfile","-File",BASE/"ota"/"Build-MainOtaCandidate.ps1","-SourceCommit",COMMIT,"-OutputParent",tmp)
   source=tmp/"desktop-agent-candidate"/"package.zip"
   data=source.read_bytes(); seed=fixture("ota-bootstrap/package.zip",data)
   with zipfile.ZipFile(seed) as z:
    entries=[dict(path=n,bytes=len(z.read(n)),sha256=sha(z.read(n))) for n in sorted(z.namelist())]
   now=dt.datetime.now(dt.timezone.utc)
   manifest=dict(schemaVersion=1,platform="windows",architecture="x64",channel="staging",releaseId=str(uuid.uuid4()),
    version="1.0.12",sequence=13,notBefore=iso(now-dt.timedelta(minutes=2)),expiresAt=iso(now+dt.timedelta(hours=2)),
    packageSha256=sha(data),packageBytes=len(data),files=entries)
   mf=fixture("ota-bootstrap/manifest.json",json.dumps(manifest,separators=(",",":")).encode())
   sf=inputs/"ota-bootstrap/manifest.sig"
   sign=HELPERS/"Invoke-WindowsInstallerSeal.ps1"
   public=json.loads(run(PS,"-NoProfile","-File",sign,"-KeyName",name,"-Operation","Public"))
   fixture("ota-bootstrap/publisher.pub",public["pub"].encode("ascii"))
   run(PS,"-NoProfile","-File",sign,"-KeyName",name,"-Operation","Sign","-Manifest",mf,"-Signature",sf)
   lock=tmp/"lock.json"
   dump(lock,[dict(path=p.relative_to(inputs).as_posix(),sha256=sha(p.read_bytes())) for p in sorted(inputs.rglob("*")) if p.is_file()])
   env=dict(NodeExe=path("runtime/node/node.exe"),SIG_ACTIVA_TB_SAP_LIVE_MANIFEST=path("engines/tb/live/live-manifest.json"),
    SIG_ACTIVA_TB2000_ADIB_ROOT=path("engines/tb/live/adib"),SIG_ACTIVA_TB2000_PYTHON=path("runtime/python/python.exe"),
    SIG_ACTIVA_TB2000_PYTHON_SHA256=sha((inputs/"runtime/python/python.exe").read_bytes()),
    SIG_ACTIVA_TB7000_DMO_APPROVAL=path("approved-data/dmo.json"),SIG_ACTIVA_TB7000_DMO_APPROVAL_SHA256="1"*64,SIG_ACTIVA_TB7000_GHOPO_ROOT=path("engines/tb/live/ghopo"))
   env["SIG_ACTIVA_TB7000_PYTHON"]=env["SIG_ACTIVA_TB2000_PYTHON"]
   for key,rel in (("SIG_ACTIVA_TB7000_R1_TEMPLATE","engines/tb/templates/template.xlsx"),("SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST","engines/tb/collector/collector.json"),("SIG_ACTIVA_TB7000_MODULE_MANIFEST","engines/tb/collector/modules.json")):
    env[key]=path(rel);env[key+"_SHA256"]=sha((inputs/rel).read_bytes())
   vars={k:v for k,v in env.items() if k!="NodeExe"};vars["SIG_ACTIVA_TB7000_NODE"]=env["NodeExe"]
   # Match the git blob bytes, as the packager does, not checkout-specific line endings.
   adapter=subprocess.check_output(["git","-C",str(ROOT),"show",COMMIT+":scripts/desktop-agent/Run-TbSapLiveAdapter.ps1"])
   defaults=tmp/"defaults.json"
   dump(defaults,dict(schemaVersion=1,environment=env,sapProfile=dict(connection="CI",system="CI1",client="000",openOnDemand=False),
    catalog=dict(protocol=1,handlers=dict(HPP_EXTRACT=dict(mode="LocalAdapter",adapterPath=path("HppExistingScript.ps1")),
     COST_TB_EXTRACT=dict(mode="SAP_LIVE",productionOrigin="https://sigactiva.vercel.app/",companyCodes=["2000","7000"],
      adapterPath=path("Run-TbSapLiveAdapter.ps1"),adapterSha256=sha(adapter),
      engineEntry=path("engines/tb/compact/build-cost-structure-package.mjs"),
      engineSha256=sha((inputs/"engines/tb/compact/build-cost-structure-executable.cjs").read_bytes()),
      configurationSha256="DERIVE_FROM_SIGNED_LOCAL_CONFIGURATION"))),
    configFiles={"settlement.production.json":dict(allowActualRun=True,actualCompanies=["2000","7000"],pythonExe=env["SIG_ACTIVA_TB2000_PYTHON"],
      sapProfile=path("sap-profile.production.json"),koc4Script=path("settlement/Settlement_Uji_KOC4.vbs")),
     "hpp-engine.local.json":dict(enginePath=path("engines/hpp/RUN_DASHBOARD_HPP.ps1")),
     "TB2000-November-2026/production-tb-local.json":vars}))
   distribution=tmp/"distribution";outer=tmp/"CI-DO-NOT-DISTRIBUTE.zip"
   args=[sys.executable,BASE/"assemble-windows-installer.py","--repo",ROOT,"--commit",COMMIT,"--approved-root",inputs,
    "--lock",lock,"--defaults",defaults,"--installer-source",HELPERS,"--cng-key-name",name,"--channel","staging",
    "--origin","https://sig-activa-aaaaaaaaa-hudas-projects-b6a5213c.vercel.app",
    "--version","1.0.12","--sequence","13","--out",distribution,"--archive",outer]
   run(*args)
   with zipfile.ZipFile(outer) as z:
    assert set(z.namelist())=={"Install-SIG-Activa.bat","Install-SIG-Activa.ps1","manifest.json","manifest.sig","package.zip"}
   # Same bootstrap entry point as the BAT, but verify-only: no shortcuts, credentials, agent, or SAP.
   winps=pathlib.Path(os.environ["WINDIR"])/"System32/WindowsPowerShell/v1.0/powershell.exe"
   command=[str(winps),"-NoLogo","-NoProfile","-NonInteractive","-File",str(distribution/"Install-SIG-Activa.ps1"),"-VerifyOnly"]
   assert "INSTALLER_PACKAGE_VERIFIED_ONLY" in run(*command)
   with (distribution/"package.zip").open("ab") as f: f.write(b"tamper")
   refused=subprocess.run(command,capture_output=True,text=True)
   assert refused.returncode!=0 and "INSTALLER_PACKAGE_VERIFIED_ONLY" not in refused.stdout
   # Permanent installer may deliberately carry an expired baseline: approval is a different signed object.
   # Normal OTA activation must still reject this exact expired package.
   manifest["notBefore"]=iso(now-dt.timedelta(days=2));manifest["expiresAt"]=iso(now-dt.timedelta(days=1))
   dump(mf,manifest);sf.unlink()
   run(PS,"-NoProfile","-File",sign,"-KeyName",name,"-Operation","Sign","-Manifest",mf,"-Signature",sf)
   dump(lock,[dict(path=p.relative_to(inputs).as_posix(),sha256=sha(p.read_bytes())) for p in sorted(inputs.rglob("*")) if p.is_file()])
   perm=tmp/"permanent";registration=tmp/"registration.json"
   nextargs=[str(x) for x in args];nextargs[nextargs.index("--out")+1]=str(perm);nextargs[nextargs.index("--archive")+1]=str(tmp/"PERMANENT-FIXTURE.zip")
   run(*nextargs,"--permanent","--bootstrap-registration",registration)
   doc=json.loads((perm/"manifest.json").read_text());assert doc["schemaVersion"]==2 and "expiresAt" not in doc
   assert "INSTALLER_PACKAGE_VERIFIED_ONLY" in run(str(winps),"-NoLogo","-NoProfile","-NonInteractive","-File",perm/"Install-SIG-Activa.ps1","-VerifyOnly")
   with zipfile.ZipFile(perm/"package.zip") as z:
    auth=tmp/"authorization.json";authsig=tmp/"authorization.sig"
    auth.write_bytes(z.read("ota-bootstrap/permanent-authorization.json"));authsig.write_bytes(z.read("ota-bootstrap/permanent-authorization.sig"))
   stage=tmp/"verified-seed";stage.mkdir()
   script=tmp/"verify-permanent.ps1"
   script.write_text(". '"+str(BASE/"ota"/"Verify-DesktopAgentPackage.ps1")+"'\n"+
     "$p=@{ManifestBytes=[IO.File]::ReadAllBytes('"+str(mf)+"');SignatureBytes=[IO.File]::ReadAllBytes('"+str(sf)+"');LocalTrustedKeyModulusBase64='"+public["modulus"]+"';LocalTrustedKeyExponentBase64='"+public["exponent"]+"';ExpectedReleaseId=[guid]'"+manifest["releaseId"]+"';ExpectedSequence=13;LastInstalledSequence=0;ExpectedVersion='1.0.12';ExpectedManifestSha256='"+sha(mf.read_bytes())+"';LocalPackagePath='"+str(seed)+"';LocalStagingRoot='"+str(stage)+"';ExpectedChannel='staging'}\n"+
     "$rejected=$false;try{$null=Test-DesktopAgentOtaPackage @p}catch{$rejected=$_.Exception.Message -match 'PACKAGE_EXPIRED'};if(-not $rejected){throw 'Expired update was accepted'}\n"+
     "$p.PermanentSeedAuthorizationBytes=[IO.File]::ReadAllBytes('"+str(auth)+"');$p.PermanentSeedAuthorizationSignature=[IO.File]::ReadAllBytes('"+str(authsig)+"');$r=Test-DesktopAgentOtaPackage @p;if($r.version -cne '1.0.12'){throw 'Permanent seed not accepted'};Write-Output 'PERMANENT_SEED_OK'\n"+
     "$p.LastInstalledSequence=1;try{$null=Test-DesktopAgentOtaPackage @p;throw 'unexpected success'}catch{if($_.Exception.Message -notmatch 'PERMANENT_SEED_AUTHORIZATION_INVALID'){throw}}\n",encoding="utf8")
   assert "PERMANENT_SEED_OK" in run(PS,"-NoProfile","-NonInteractive","-File",script)
   # Missing asset fails before publishing an installer.
   missing=inputs/"runtime/python/python.exe";missing.unlink()
   rejected=subprocess.run([str(x) for x in args],capture_output=True,text=True)
   assert rejected.returncode!=0
   print("Installer CI passed: exact seed, signed ZIP, verify-only, tampered ZIP refused, missing asset refused. No SAP.")
 finally:
  run(PS,"-NoProfile","-NonInteractive","-Command",f"$k=[Security.Cryptography.CngKey]::Open('{name}');$k.Delete();$k.Dispose()")
if __name__=="__main__": main()
