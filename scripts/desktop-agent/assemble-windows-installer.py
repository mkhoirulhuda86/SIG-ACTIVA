#!/usr/bin/env python3
"""Build a signed first-install ZIP from a pinned checkout and an approved input lock. No deployment."""
import argparse, base64, datetime as dt, hashlib, json, os, pathlib, re, stat, subprocess, tempfile, uuid, zipfile

BASE='scripts/desktop-agent/'
BASE_FILES="""AgentControlPanel.ps1 Ensure-SapSession.ps1 HppExistingScript.ps1 Open-AgentPanel.vbs
RemoteSapLogin.ps1 Return-HppSapHome.vbs Run-DesktopAgent.ps1 Run-SettlementActual.ps1
Run-TbSapLiveAdapter.ps1 SapSessionGate.vbs Show-AgentStatus.ps1 StayOnlinePreference.ps1
SapLoginVault.ps1 Set-SapLoginCredential.ps1 Submit-StoredSapLogin.vbs Invoke-SapLoginLocal.ps1
Run-SettlementPilot.ps1 Settlement-FiHandoff.ps1 settlement/Settlement_Uji_KOC4.vbs""".split()
SEED_FILE_ORDER=json.loads(pathlib.Path(__file__).with_name('ota').joinpath('shared-session-files.json').read_text(encoding='utf8'))
SEED_FILES=set(SEED_FILE_ORDER)
LOCK_GROUPS={
 "hpp":("engines/hpp/","RUN_DASHBOARD_HPP.ps1"),
 "tbEngine":("engines/tb/compact/","build-cost-structure-package.mjs"),
 "tb2000":("engines/tb/live/","Tb2000-AdibFinal.ps1"),
 "tb7000":("engines/tb/live/","Tb7000-AdibFinal.ps1"),
 "tb2000Runtime":("engines/tb/live/adib/runtime/","sap_pull_runtime.vbs"),
 "tb2000Processor":("engines/tb/live/adib/","tb_processor.ps1"),
 "tb2000Template":("engines/tb/live/adib/","TB_TEMPLATE_2000.xlsx"),
 "tb2000Pins":("engines/tb/live/adib/","tb2000-input-hashes.json"),
}
REQUIRED_CONFIG={"catalog","sapProfile","configFiles","schemaVersion","environment"}
REQUIRED_ENV={"NodeExe","SIG_ACTIVA_TB_SAP_LIVE_MANIFEST","SIG_ACTIVA_TB2000_ADIB_ROOT","SIG_ACTIVA_TB2000_PYTHON","SIG_ACTIVA_TB2000_PYTHON_SHA256","SIG_ACTIVA_TB7000_DMO_APPROVAL","SIG_ACTIVA_TB7000_DMO_APPROVAL_SHA256","SIG_ACTIVA_TB7000_PYTHON","SIG_ACTIVA_TB7000_R1_TEMPLATE","SIG_ACTIVA_TB7000_R1_TEMPLATE_SHA256","SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST","SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST_SHA256","SIG_ACTIVA_TB7000_MODULE_MANIFEST","SIG_ACTIVA_TB7000_MODULE_MANIFEST_SHA256","SIG_ACTIVA_TB7000_GHOPO_ROOT"}
STEM_DENY={"con","aux","nul","prn",*(f"com{i}" for i in range(10)),*(f"lpt{i}" for i in range(10))}
FORBIDDEN=re.compile(r"(^\.env|^device-token|^sap-profile|^pause-agent|^status\.json$|^ota-profile|^ota-activation|^current\.json$|^credentials?\.(json|txt|xml)$|^secrets?\.(json|txt|xml)$|^passwords?\.(json|txt|xml)$|\.dpapi$|\.pfx$|\.p12$|\.pem$|\.key$|\.private\.|\.log$)",re.I)
BOOTSTRAP_NAME="PowerShell-7.7.1-win-x64.zip"
BOOTSTRAP_SHA256="8f4c3878c8da9a5a599c23294fd585ab3c4269a4ec140cf18b7904cdca132a48"
CAP=192*1024**2
MAX_EXTRACTED=512*1024**2
def sha(x): return hashlib.sha256(x).hexdigest()
def jsonbytes(x): return json.dumps(x,ensure_ascii=True,separators=(",",":")).encode()
def safe(name):
 if not isinstance(name,str) or len(name)>180: raise ValueError("bad package path")
 for part in name.split("/"):
  if not (re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]*",part) or part==".signature.p7s" and re.fullmatch(r"prerequisites/pwsh/Modules/[A-Za-z0-9_.-]+/\.signature\.p7s",name)) or part.endswith(".") or part.split(".")[0].casefold() in STEM_DENY or (FORBIDDEN.search(part) and not re.fullmatch(r"prerequisites/pwsh/System\.Private\.(CoreLib|DataContractSerialization|Uri|Windows\.Core|Windows\.GdiPlus|Xml|Xml\.Linq)\.dll",name)): raise ValueError("unsafe package path: "+name)
 return name
def source_file(root,name):
 p=root
 for part in safe(name).split("/"):
  p=p/part
  mode=p.lstat()
  if stat.S_ISLNK(mode.st_mode) or getattr(mode,"st_file_attributes",0)&0x400: raise ValueError("input link rejected")
 if not p.is_file() or p.stat().st_size>MAX_EXTRACTED: raise ValueError("invalid input")
 return p.read_bytes()
def shell(command,cwd=None,data=None):
 return subprocess.run(command,cwd=cwd,input=data,capture_output=True,check=True).stdout
def source_tree(repo,commit):
 raw=shell(["git","ls-tree","-rz","--name-only",commit,BASE],repo).decode()
 names=[p[len(BASE):] for p in raw.split("\0") if p.startswith(BASE)]
 required=set(BASE_FILES)|SEED_FILES|{'ota/shared-session-files.json','ota/shared-session-legacy-files.json'}
 required.update(n for n in names if n.startswith("settlement/settlement_") and n.endswith(".py"))
 required.update(n for n in names if n.startswith("ota/") and not n.endswith((".test.mjs",".test.ps1")) and (n.endswith(".ps1") or n.endswith(".mjs")) and not n.split("/")[-1].startswith(("Build-","Prepare-","Test-","Add-")))
 if "ota/Start-DesktopAgentOtaHost.ps1" not in required: raise ValueError("shared OTA runtime is missing")
 # A callable coordinator alone is not an installer: the production-safe local adapter
 # must actually bridge the running agent, authenticated server arm, and one-shot worker.
 handoff_files={"ota/Invoke-DesktopAgentOtaOnce.ps1","ota/Invoke-DesktopAgentOtaHandoffHost.ps1","ota/Invoke-DesktopAgentOtaHeartbeat.ps1","ota/Start-DesktopAgentOtaReplacement.ps1","ota/Get-DesktopAgentOtaBootObservation.ps1","ota/Invoke-DesktopAgentOtaOneShotProcess.ps1"}
 if not handoff_files.issubset(required): raise ValueError("agent-triggered one-shot OTA is not wired; do not ship this installer")
 if "ota/Invoke-DesktopAgentOtaOneShot.mjs" not in required: raise ValueError("one-shot OTA transport is missing")
 if "ota/Start-VerifiedDesktopAgentSlot.ps1" not in required: raise ValueError("signed OTA boot selection and bootstrap are not wired; do not ship this installer")
 if not required.issubset(names) or "settlement/settlement_actual_adapter.py" not in required: raise ValueError("pinned revision lacks the real Desktop Agent")
 return {name:shell(["git","show",commit+":"+BASE+name],repo) for name in required}
def config(raw,artifacts):
 c=json.loads(raw)
 if set(c)!=REQUIRED_CONFIG or c["schemaVersion"]!=1: raise ValueError("invalid signed defaults shape")
 if set(c["sapProfile"])!={"connection","system","client","openOnDemand"} or c["sapProfile"]["openOnDemand"] is not False: raise ValueError("nonpersonal SAP system fields only")
 if not str(c["sapProfile"]["client"]).isdigit() or len(str(c["sapProfile"]["client"]))!=3: raise ValueError("invalid SAP client")
 if set(c["environment"])!=REQUIRED_ENV: raise ValueError("exact TB toolchain env settings required")
 if set(c["configFiles"])!={"settlement.production.json","hpp-engine.local.json","TB2000-November-2026/production-tb-local.json"}: raise ValueError("invalid local config write destinations")
 tbvars=c["configFiles"]["TB2000-November-2026/production-tb-local.json"]
 if set(tbvars)!=REQUIRED_ENV-{"NodeExe"}|{"SIG_ACTIVA_TB7000_NODE"} or tbvars["SIG_ACTIVA_TB7000_NODE"]!=c["environment"]["NodeExe"] or any(tbvars[k]!=c["environment"][k] for k in REQUIRED_ENV-{"NodeExe"}):
  raise ValueError("TB local configuration must match signed runtime settings")
 settling=c["configFiles"]["settlement.production.json"]
 if not isinstance(settling,dict) or set(settling)-{"actualCompanies","allowActualRun","pythonExe","sapProfile","koc4Script"} or not {"pythonExe","sapProfile","koc4Script"}.issubset(settling): raise ValueError("invalid Settlement defaults")
 # Approved shared starter capability; SAP roles and server placement/posting
 # authorization remain independent controls. Do not silently override a conflicting input policy.
 settling.setdefault("allowActualRun",True)
 settling.setdefault("actualCompanies",["2000","7000"])
 company=settling["actualCompanies"]
 if settling["allowActualRun"] is not True or not isinstance(company,list) or sorted(company)!=["2000","7000"]: raise ValueError("starter Settlement requires company codes 2000 and 7000 enabled")
 settling["actualCompanies"]=["2000","7000"]
 if c["catalog"]["protocol"]!=1 or set(c["catalog"]["handlers"])!={"HPP_EXTRACT","COST_TB_EXTRACT"}: raise ValueError("both real handlers required")
 h,t=c["catalog"]["handlers"]["HPP_EXTRACT"],c["catalog"]["handlers"]["COST_TB_EXTRACT"]
 if h.get("mode")!="LocalAdapter" or t.get("mode")!="SAP_LIVE" or t.get("productionOrigin")!="https://sigactiva.vercel.app/" or set(t.get("companyCodes",[]))!={"2000","7000"}: raise ValueError("invalid business modes")
 if t.get("adapterSha256")!=sha(artifacts["Run-TbSapLiveAdapter.ps1"]): raise ValueError("TB adapter pin does not match source")
 if t.get("configurationSha256")!="DERIVE_FROM_SIGNED_LOCAL_CONFIGURATION": raise ValueError("TB configuration digest must be derived from signed local configuration")
 marker="$"+"{AGENT_ROOT}"
 def ref(x):
  if not isinstance(x,str) or not x.startswith(marker+"\\"): raise ValueError("expected local relative path marker")
  n=x[len(marker)+1:].replace("\\","/")
  return safe(n)
 for p in (h["adapterPath"],t["adapterPath"],t["engineEntry"],settling["pythonExe"],settling["koc4Script"],c["configFiles"]["hpp-engine.local.json"]["enginePath"],c["environment"]["SIG_ACTIVA_TB_SAP_LIVE_MANIFEST"],c["environment"]["SIG_ACTIVA_TB2000_PYTHON"],c["environment"]["NodeExe"]):
  if ref(p) not in artifacts: raise ValueError("required runtime input missing: "+p)
 for key in ("SIG_ACTIVA_TB7000_R1_TEMPLATE","SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST","SIG_ACTIVA_TB7000_MODULE_MANIFEST"):
  n=ref(c["environment"][key])
  if n not in artifacts or sha(artifacts[n])!=c["environment"][key+"_SHA256"]: raise ValueError("missing or unverified TB 7000 input: "+key)
 if c["environment"]["SIG_ACTIVA_TB7000_PYTHON"]!=c["environment"]["SIG_ACTIVA_TB2000_PYTHON"]: raise ValueError("TB toolchain must use the same pinned Python")
 engine_body=str(pathlib.PurePosixPath(ref(t["engineEntry"])).parent/"build-cost-structure-executable.cjs")
 if engine_body not in artifacts or t.get("engineSha256")!=sha(artifacts[engine_body]): raise ValueError("TB portable engine pin mismatch")
 if pathlib.PurePosixPath(ref(c["environment"]["NodeExe"])).name!="node.exe": raise ValueError("approved portable Node required")
 if pathlib.PurePosixPath(ref(settling["koc4Script"])).name!="Settlement_Uji_KOC4.vbs": raise ValueError("approved KOC4 extractor required")
 if settling["sapProfile"] != marker+"\\sap-profile.production.json": raise ValueError("invalid fresh profile location")
 if not any(n.startswith(ref(c["environment"]["SIG_ACTIVA_TB2000_ADIB_ROOT"])+"/") for n in artifacts): raise ValueError("missing approved TB2000 inputs")
 ghopo_root=ref(c["environment"]["SIG_ACTIVA_TB7000_GHOPO_ROOT"])
 for filename in ("GHOPO.py","SAP_GHOPO.vbs","GHOPO_WINDOWS_SAVE.py","Close-GHOPO-TempExcel.ps1","Close-GHOPO-TempExcel.vbs","Template_GHOPO.xlsx"):
  if ghopo_root+"/"+filename not in artifacts: raise ValueError("missing approved GHoPO input: "+filename)
 if not re.fullmatch(r"[a-f0-9]{64}",c["environment"]["SIG_ACTIVA_TB7000_DMO_APPROVAL_SHA256"]): raise ValueError("centrally approved DMO hash missing")
 # DMO is business data; this reference must point to a centrally managed local file,
 # never ship the prices in the installer.
 if ref(c["environment"]["SIG_ACTIVA_TB7000_DMO_APPROVAL"]) in artifacts: raise ValueError("DMO business input must not be bundled")
 if sha(artifacts[ref(c["environment"]["SIG_ACTIVA_TB2000_PYTHON"])])!=c["environment"]["SIG_ACTIVA_TB2000_PYTHON_SHA256"]: raise ValueError("unverified Python runtime")
 return jsonbytes(c)
def verify_seed_source(seed,artifacts,channel,version,sequence,permanent=False):
 """A fresh install starts the same complete signed worker as the OTA release."""
 import io
 now=dt.datetime.now(dt.timezone.utc)
 raw=artifacts["ota-bootstrap/package.zip"]
 if (seed.get("schemaVersion")!=1 or seed.get("platform")!="windows" or seed.get("architecture")!="x64"
     or seed.get("channel")!=channel or seed.get("version")!=version or seed.get("sequence")!=sequence
     or seed.get("packageSha256")!=sha(raw) or seed.get("packageBytes")!=len(raw)):
  raise ValueError("seed channel/version/digest differs from installer")
 start=dt.datetime.fromisoformat(seed["notBefore"].replace("Z","+00:00"))
 end=dt.datetime.fromisoformat(seed["expiresAt"].replace("Z","+00:00"))
 if not start<=now or end<=start or (not permanent and now>=end-dt.timedelta(minutes=15)) or end-start>dt.timedelta(days=30):
  raise ValueError("seed not valid for a fresh installation")
 entries=seed.get("files",[])
 if len(entries)!=len(SEED_FILES) or {x["path"] for x in entries}!=SEED_FILES:
  raise ValueError("seed must contain the current complete managed worker")
 def norm(b): return b.decode("utf-8-sig").replace("\r\n","\n")
 with zipfile.ZipFile(io.BytesIO(raw)) as z:
  if len(z.infolist())!=len(SEED_FILES) or set(z.namelist())!=SEED_FILES: raise ValueError("seed archive scope")
  target={}
  for e in entries:
   b=z.read(e["path"])
   if len(b)!=e["bytes"] or sha(b)!=e["sha256"]: raise ValueError("seed file hash")
   target[e["path"]]=b
  for name in sorted(SEED_FILES-{"Run-DesktopAgent.ps1"}):
   if norm(target[name])!=norm(artifacts[name]): raise ValueError("seed differs from pinned main: "+name)
  # The generated runner is exactly the pinned source with the checked-in companion
  # guard and slot-relative Settlement invocation; no other source changes.
  runner=norm(artifacts["Run-DesktopAgent.ps1"])
  # Main generator is not shipped; its reviewed guard literal is reproduced here.
  guard="""$settlementOtaFiles=@{
@@ENTRIES@@
}
foreach($settlementOtaFile in $settlementOtaFiles.Keys){
 $settlementOtaPath=Join-Path $PSScriptRoot $settlementOtaFile
 $settlementOtaItem=Get-Item -LiteralPath $settlementOtaPath -Force -ErrorAction Stop
 if($settlementOtaItem.PSIsContainer -or
    ($settlementOtaItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    ($settlementOtaItem.Directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    (Get-FileHash -LiteralPath $settlementOtaPath).Hash -cne $settlementOtaFiles[$settlementOtaFile]){
  throw 'OTA_SETTLEMENT_PAYLOAD_INTEGRITY'
 }
}"""
  names=[name for name in SEED_FILE_ORDER if name!="Run-DesktopAgent.ps1"]
  guard=guard.replace("@@ENTRIES@@","\n".join(" '"+name+"' = '"+sha(target[name]).upper()+"'" for name in names))
  a="(Join-Path $agentRuntimeRoot 'Run-SettlementActual.ps1')";b="Set-StrictMode -Version Latest"
  if runner.count(a)!=1 or runner.count(b)!=1: raise ValueError("main runner generator anchors changed")
  expected=runner.replace(a,"(Join-Path $PSScriptRoot 'Run-SettlementActual.ps1')").replace(b,b+"\n"+guard)
  if norm(target["Run-DesktopAgent.ps1"])!=expected: raise ValueError("seed runner differs from pinned main recipe")

def main():
 a=argparse.ArgumentParser()
 for k in ("repo","approved-root","lock","defaults","installer-source","out"): a.add_argument("--"+k,type=pathlib.Path,required=True)
 keys=a.add_mutually_exclusive_group(required=True)
 keys.add_argument("--key",type=pathlib.Path);keys.add_argument("--cng-key-name")
 a.add_argument("--archive",type=pathlib.Path,help="New outer ZIP containing the signed installer directory")
 a.add_argument("--bootstrap-pwsh-zip",type=pathlib.Path,help="Exact official PowerShell archive for the production one-click entry point")
 a.add_argument("--permanent",action="store_true",help="Explicitly sign a permanent installer and exact initial seed authorization")
 a.add_argument("--bootstrap-registration",type=pathlib.Path,help="New local server configuration file containing only the signed seed authorization and public manifest")
 a.add_argument("--commit",required=True);a.add_argument("--channel",required=True,choices=("staging","production"))
 a.add_argument("--origin",required=True)
 a.add_argument("--version",required=True);a.add_argument("--sequence",type=int,required=True)
 x=a.parse_args()
 if x.permanent != (x.bootstrap_registration is not None): raise ValueError("permanent installer requires separate bootstrap registration output")
 if x.bootstrap_registration and x.bootstrap_registration.exists(): raise ValueError("registration output already exists")
 if not re.fullmatch(r"[a-f0-9]{40}",x.commit) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+",x.version) or not 1<=x.sequence<=2147483647: raise ValueError("invalid release metadata")
 if (x.channel=="production" and x.origin!="https://sigactiva.vercel.app") or (x.channel=="staging" and not re.fullmatch(r"https://sig-activa-[a-z0-9]{9}-hudas-projects-b6a5213c\.vercel\.app",x.origin)):
  raise ValueError("exact environment origin required")
 artifacts=source_tree(x.repo,x.commit)
 lock=json.loads(x.lock.read_text(encoding="utf8"))
 if not isinstance(lock,list) or not 1<=len(lock)<=4000: raise ValueError("invalid reviewed input lock")
 root=x.approved_root.resolve(strict=True)
 for row in lock:
  if set(row)!={"path","sha256"}: raise ValueError("unexpected lock fields")
  n=safe(row["path"])
  if not n.startswith(("engines/","runtime/","prerequisites/","ota-bootstrap/")) or n in artifacts: raise ValueError("invalid locked asset scope")
  b=source_file(root,n)
  if sha(b)!=row["sha256"]: raise ValueError("asset hash mismatch: "+n)
  artifacts[n]=b
 for group,(prefix,leaf) in LOCK_GROUPS.items():
  hits=[n for n in artifacts if n.startswith(prefix) and n.rsplit("/",1)[-1]==leaf]
  if len(hits)!=1: raise ValueError("missing or ambiguous approved asset group: "+group)
 src=x.installer_source.resolve(strict=True)
 def installer_file(name):
  b=source_file(src,name)
  expected=shell(["git","show",x.commit+":"+BASE+"installer/"+name],x.repo)
  if b.replace(b"\r\n",b"\n")!=expected.replace(b"\r\n",b"\n"): raise ValueError("installer source differs from pinned commit: "+name)
  return b
 for helper in ("Start-AtLogon.vbs","Start-AtLogon.ps1","Open-SIG-Activa.vbs","Use-SignedRuntimeEnvironment.ps1","Complete-DesktopAgentSapProfile.ps1","Complete-DesktopAgentPairing.ps1","Enable-DesktopAgentOtaAfterPairing.ps1","Get-InstallerBootstrapSeed.ps1"):
  artifacts[helper]=installer_file(helper)
 required_seed={"ota-bootstrap/manifest.json","ota-bootstrap/manifest.sig","ota-bootstrap/package.zip","ota-bootstrap/publisher.pub"}
 if not required_seed.issubset(artifacts): raise ValueError("approved signed OTA seed missing; do not distribute a reduced-feature installer")
 if x.channel=="production" and x.bootstrap_pwsh_zip is None: raise ValueError("official portable PowerShell bootstrap archive required for production")
 if x.bootstrap_pwsh_zip is not None:
  bootstrap=x.bootstrap_pwsh_zip.resolve(strict=True)
  if bootstrap.name!=BOOTSTRAP_NAME or sha(bootstrap.read_bytes())!=BOOTSTRAP_SHA256: raise ValueError("official PowerShell archive digest mismatch")
  with zipfile.ZipFile(bootstrap) as ps:
   expected={i.filename for i in ps.infolist() if not i.is_dir()}
   actual={n[len("prerequisites/pwsh/"):] for n in artifacts if n.startswith("prerequisites/pwsh/")}
   if expected!=actual or any(ps.read(n)!=artifacts["prerequisites/pwsh/"+n] for n in expected): raise ValueError("bootstrap differs from signed PowerShell runtime")
 seed=json.loads(artifacts["ota-bootstrap/manifest.json"])
 verify_seed_source(seed,artifacts,x.channel,x.version,x.sequence,x.permanent)
 artifacts["deployment-defaults.json"]=config(x.defaults.read_bytes(),artifacts)
 seen=set(); entries=[];total=0
 if x.cng_key_name:
  installer_file("Invoke-WindowsInstallerSeal.ps1")
  if os.name!="nt": raise ValueError("CNG signing requires the authorized Windows publisher account")
  cng=["pwsh","-NoLogo","-NoProfile","-NonInteractive","-File",str(src/"Invoke-WindowsInstallerSeal.ps1"),"-KeyName",x.cng_key_name,"-Operation"]
  info=json.loads(shell(cng+["Public"]).decode("utf-8-sig"))
  mod,exp=info["modulus"],info["exponent"]
  pub=info["pub"].encode("ascii")
 else:
  key=x.key.resolve(strict=True)
  if key.is_relative_to(root) or (os.name!="nt" and key.stat().st_mode&0o077): raise ValueError("private key access/scope invalid")
  pub=shell(["openssl","pkey","-in",str(key),"-pubout"])
  info=shell(["openssl","rsa","-pubin","-text","-noout"],data=pub)
  rawmod=shell(["openssl","rsa","-pubin","-modulus","-noout"],data=pub).strip()
  e=re.search(rb"Exponent: ([0-9]+)",info,re.I)
  if not rawmod.startswith(b"Modulus=") or not e: raise ValueError("invalid RSA public key")
  n=int(rawmod.split(b"=",1)[1],16);v=int(e[1])
  mod=base64.b64encode(n.to_bytes((n.bit_length()+7)//8,"big")).decode()
  exp=base64.b64encode(v.to_bytes((v.bit_length()+7)//8,"big")).decode()
 if int.from_bytes(base64.b64decode(mod,validate=True),"big").bit_length()<3072: raise ValueError("minimum RSA 3072")
 if int.from_bytes(base64.b64decode(exp,validate=True),"big")<65537: raise ValueError("invalid RSA exponent")
 # Pin the seed to the same trusted publisher as this installer, before sealing the envelope.
 if artifacts["ota-bootstrap/publisher.pub"].replace(b"\r\n",b"\n").strip()!=pub.replace(b"\r\n",b"\n").strip():
  raise ValueError("OTA seed publisher differs from installer publisher")
 with tempfile.TemporaryDirectory() as seedverify:
  p=pathlib.Path(seedverify)
  mf=p/"manifest.json";sf=p/"manifest.sig";pk=p/"publisher.pub"
  mf.write_bytes(artifacts["ota-bootstrap/manifest.json"]);sf.write_bytes(artifacts["ota-bootstrap/manifest.sig"]);pk.write_bytes(pub)
  if x.cng_key_name: shell(cng+["Verify","-Manifest",str(mf),"-Signature",str(sf)])
  else: shell(["openssl","dgst","-sha256","-verify",str(pk),"-signature",str(sf),str(mf)])
  if x.permanent:
   authorization=jsonbytes(dict(schemaVersion=1,purpose="desktop-agent-permanent-seed",channel=x.channel,origin=x.origin,releaseId=seed["releaseId"],sequence=seed["sequence"],version=seed["version"],manifestSha256=sha(artifacts["ota-bootstrap/manifest.json"]),packageSha256=seed["packageSha256"]))
   af=p/"permanent-authorization.json";asg=p/"permanent-authorization.sig";af.write_bytes(authorization)
   if x.cng_key_name:
    shell(cng+["Sign","-Manifest",str(af),"-Signature",str(asg)])
    shell(cng+["Verify","-Manifest",str(af),"-Signature",str(asg)])
    signature=asg.read_bytes()
   else:
    signature=shell(["openssl","dgst","-sha256","-sign",str(key)],data=authorization)
    asg.write_bytes(signature);shell(["openssl","dgst","-sha256","-verify",str(pk),"-signature",str(asg)],data=authorization)
   artifacts["ota-bootstrap/permanent-authorization.json"]=authorization
   artifacts["ota-bootstrap/permanent-authorization.sig"]=signature
   registration={k:base64.b64encode(v).decode("ascii") for k,v in {"authorizationBase64":authorization,"authorizationSignatureBase64":signature,"manifestBase64":artifacts["ota-bootstrap/manifest.json"],"signatureBase64":artifacts["ota-bootstrap/manifest.sig"]}.items()}
 x.out=x.out.absolute()
 if x.out.exists() or x.out.is_relative_to(root): raise ValueError("use a fresh independent output path")
 with tempfile.TemporaryDirectory(dir=x.out.parent) as td:
  tmp=pathlib.Path(td); bundle=tmp/"bundle";bundle.mkdir();package=bundle/"package.zip"
  with zipfile.ZipFile(package,"w",compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
   for n,b in sorted(artifacts.items()):
    k=safe(n).casefold()
    if k in seen or any(k.startswith(q+"/") or q.startswith(k+"/") for q in seen): raise ValueError("colliding package paths")
    seen.add(k);total+=len(b)
    if total>MAX_EXTRACTED: raise ValueError("expanded size limit exceeded")
    info=zipfile.ZipInfo(n,(2026,1,1,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED;info.create_system=0;info.external_attr=32
    z.writestr(info,b);entries.append(dict(path=n,bytes=len(b),sha256=sha(b)))
  if package.stat().st_size>CAP: raise ValueError("install ZIP size limit exceeded")
  now=dt.datetime.now(dt.timezone.utc);iso=lambda t:t.replace(microsecond=0).isoformat().replace("+00:00","Z")
  seed_expiry=dt.datetime.fromisoformat(seed["expiresAt"].replace("Z","+00:00"))
  doc=dict(schemaVersion=2 if x.permanent else 1,platform="windows",architecture="x64",channel=x.channel,origin=x.origin,purpose="desktop-agent-install",releaseId=str(uuid.uuid4()),sourceCommit=x.commit,version=x.version,sequence=x.sequence,notBefore=iso(now-dt.timedelta(minutes=2)),packageSha256=sha(package.read_bytes()),packageBytes=package.stat().st_size,files=entries)
  if not x.permanent: doc["expiresAt"]=iso(min(now+dt.timedelta(hours=48),seed_expiry))
  raw=jsonbytes(doc)
  (bundle/"manifest.json").write_bytes(raw)
  if x.cng_key_name:
   shell(cng+["Sign","-Manifest",str(bundle/"manifest.json"),"-Signature",str(bundle/"manifest.sig")])
  else:
   sig=shell(["openssl","dgst","-sha256","-sign",str(key)],data=raw)
   (tmp/"pin.pem").write_bytes(pub);(bundle/"manifest.sig").write_bytes(sig)
   shell(["openssl","dgst","-sha256","-verify",str(tmp/"pin.pem"),"-signature",str(bundle/"manifest.sig")],data=raw)
  for name in ("Install-SIG-Activa.bat","Install-SIG-Activa.ps1"):
   b=installer_file(name)
   if name=="Install-SIG-Activa.ps1":
    pins={"__SIG_INSTALL_CHANNEL__":x.channel,"__SIG_INSTALL_RSA_MODULUS_B64__":mod,"__SIG_INSTALL_RSA_EXPONENT_B64__":exp,"__SIG_INSTALL_ORIGIN__":x.origin}
    for placeholder,value in pins.items():
     marker=placeholder.encode("ascii")
     if b.count(marker)!=1: raise ValueError("bootstrap must have one exact pin placeholder: "+placeholder)
     b=b.replace(marker,value.encode("ascii"))
   if name=="Install-SIG-Activa.bat" and x.bootstrap_pwsh_zip is None:
    pass # staging fixture uses the Windows script directly, never the production BAT.
   (bundle/name).write_bytes(b)
  if x.bootstrap_pwsh_zip is not None:
   (bundle/BOOTSTRAP_NAME).write_bytes(bootstrap.read_bytes())
  if x.out.exists(): raise ValueError("output path already exists")
  os.rename(bundle,x.out)
  if x.archive:
   outzip=x.archive.absolute()
   if outzip.is_relative_to(root) or outzip.is_relative_to(x.out): raise ValueError("outer archive must be separate")
   with zipfile.ZipFile(outzip,"x",compression=zipfile.ZIP_DEFLATED,compresslevel=6) as outer:
    for name in ("Install-SIG-Activa.bat","Install-SIG-Activa.ps1","package.zip","manifest.json","manifest.sig"):
     outer.write(x.out/name,arcname=name)
    if x.bootstrap_pwsh_zip is not None: outer.write(x.out/BOOTSTRAP_NAME,arcname=BOOTSTRAP_NAME)
  if x.permanent:
   with x.bootstrap_registration.open("xb") as reg: reg.write(jsonbytes(registration))
  print(json.dumps({"commit":x.commit,"releaseId":doc["releaseId"],"packageSha256":doc["packageSha256"],"permanent":x.permanent}))
if __name__=="__main__":main()
