#!/usr/bin/env python3
"""SIG Activa OTA: build a neutral ZIP once and seal the exact bytes per channel."""
import argparse, base64, datetime as dt, hashlib, io, json, os, pathlib, re, stat, subprocess, tempfile, uuid, zipfile
CAP=8*1024*1024
RESERVED={"CON","NUL","PRN","AUX",*(f"COM{i}" for i in range(10)),*(f"LPT{i}" for i in range(10))}
def sha(data): return hashlib.sha256(data).hexdigest()
def canonical_path(path):
    parts = path.split("/")
    if len(path)>180 or any(not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]*",p) or p.endswith(".") or p.split(".")[0].upper() in RESERVED for p in parts):
        raise ValueError("Unsafe Windows package path")
    return parts
def iso(v): return v.replace(microsecond=0).isoformat().replace("+00:00","Z")
def openssl(args,data=None):
    return subprocess.run(["openssl",*args],input=data,capture_output=True,check=True).stdout
def package(root,names):
    normalized=set(); out=io.BytesIO(); records=[]; total=0
    if not 1<=len(names)<=500: raise ValueError("Invalid package file count")
    with zipfile.ZipFile(out,"w",compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
        for name in sorted(names, key=str.lower):
            parts=canonical_path(name); lowered=name.lower()
            if lowered in normalized or any(lowered.startswith(p+"/") or p.startswith(lowered+"/") for p in normalized):
                raise ValueError("Conflicting package paths")
            normalized.add(lowered)
            cur=root
            for piece in parts:
                cur=cur/piece; meta=cur.lstat()
                if stat.S_ISLNK(meta.st_mode) or getattr(meta,"st_file_attributes",0)&0x400:
                    raise ValueError("Links and reparse points are not allowed")
            if not stat.S_ISREG(meta.st_mode) or meta.st_size>CAP-total:
                raise ValueError("Not a regular file or size limit exceeded")
            with cur.open("rb") as f: data=f.read(CAP-total+1)
            total+=len(data)
            if total>CAP or len(data)!=meta.st_size: raise ValueError("File changed or size limit exceeded")
            entry=zipfile.ZipInfo(name,(2026,1,1,0,0,0))
            entry.compress_type=zipfile.ZIP_DEFLATED; entry.create_system=0; entry.external_attr=32
            z.writestr(entry,data)
            records.append(dict(path=name, bytes=len(data), sha256=sha(data)))
    blob=out.getvalue()
    if len(blob)>CAP: raise ValueError("Compressed size limit exceeded")
    return blob,records

CONFIG=re.compile(r"(^\.|\.env(?:\.|$)|(?:catalog|profile|config|settings|token|credential|secret|key|status|presence|startup|pwsh-path|pause-agent|stay-online)(?:[._-]|$)|\.(?:pem|pfx|p12|key|dpapi|flag|signal)$)",re.I)
def ensure_payload_path(name):
    for p in canonical_path(name):
        if CONFIG.search(p): raise ValueError("Configuration or credential path forbidden")
def read_payload(p):
    if not p.is_file() or p.stat().st_size>CAP: raise ValueError("Bad payload size")
    blob=p.read_bytes()
    files=[]; seen=set(); total=0
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        members=z.infolist()
        if not 1<=len(members)<=500: raise ValueError("Bad file count")
        for f in members:
            name=f.filename; ensure_payload_path(name); lowered=name.lower()
            if f.is_dir() or f.create_system!=0 or f.external_attr!=32 or f.flag_bits & 1 or f.compress_type!=zipfile.ZIP_DEFLATED or lowered in seen or any(lowered.startswith(q+"/") or q.startswith(lowered+"/") for q in seen):
                raise ValueError("Unexpected ZIP layout")
            seen.add(lowered); total+=f.file_size
            if total>CAP: raise ValueError("Bad extracted size")
            data=z.read(f)
            if len(data)!=f.file_size: raise ValueError("Bad file length")
            files.append(dict(path=name,bytes=len(data),sha256=sha(data)))
    return blob,files
def main():
    ap=argparse.ArgumentParser()
    commands=ap.add_subparsers(dest="command",required=True)
    build=commands.add_parser("build")
    build.add_argument("--root",type=pathlib.Path,required=True)
    build.add_argument("--out",type=pathlib.Path,required=True)
    build.add_argument("files",nargs="+")
    seal=commands.add_parser("seal")
    for arg in ("payload","key","out"): seal.add_argument("--"+arg,type=pathlib.Path,required=True)
    seal.add_argument("--channel",choices=("staging","production"),required=True)
    seal.add_argument("--expected-sha256",required=True)
    seal.add_argument("--sequence",type=int,required=True)
    seal.add_argument("--version",required=True)
    seal.add_argument("--valid-hours",type=int,default=24)
    x=ap.parse_args()
    if x.command=="build":
        root=x.root.resolve(strict=True)
        if x.out.resolve().is_relative_to(root): raise ValueError("Output cannot be inside input root")
        for name in x.files: ensure_payload_path(name)
        blob,files=package(root,x.files)
        with x.out.open("xb") as out: out.write(blob)
        print(json.dumps(dict(packageSha256=sha(blob),packageBytes=len(blob),files=len(files))))
        return
    if not 1<=x.sequence<=2147483647 or not 1<=x.valid_hours<=48 or not re.fullmatch(r"(0|[1-9][0-9]{0,5})(\.(0|[1-9][0-9]{0,5})){2}",x.version):
        raise ValueError("Invalid release metadata")
    blob,files=read_payload(x.payload)
    if sha(blob)!=x.expected_sha256: raise ValueError("Approved Preview payload digest does not match")
    key=x.key.resolve(strict=True); out=x.out.absolute()
    if out.exists() or out.resolve()==key or not key.is_file(): raise ValueError("Invalid private key/output")
    if os.name!="nt" and key.stat().st_mode & 0o077: raise ValueError("Private key file permissions too broad")
    pub=openssl(["pkey","-in",str(key),"-pubout"])
    bits=re.search(rb"Public-Key: \(([0-9]+) bit\)",openssl(["rsa","-pubin","-text","-noout"],pub))
    if not bits or int(bits[1])<3072: raise ValueError("RSA 3072 or stronger required")
    keyid=("ota-prod-" if x.channel=="production" else "ota-staging-")+sha(openssl(["pkey","-pubin","-outform","DER"],pub))[:24]
    instant=dt.datetime.now(dt.timezone.utc)
    doc=dict(schemaVersion=1,platform="windows",architecture="x64",channel=x.channel,releaseId=str(uuid.uuid4()),
             version=x.version,sequence=x.sequence,notBefore=iso(instant-dt.timedelta(minutes=2)),
             expiresAt=iso(instant+dt.timedelta(hours=x.valid_hours)),packageSha256=sha(blob),packageBytes=len(blob),files=files)
    manifest=json.dumps(doc,separators=(",",":"),ensure_ascii=True).encode()
    if len(manifest)>131072: raise ValueError("Manifest size limit exceeded")
    sig=openssl(["dgst","-sha256","-sign",str(key)],manifest)
    with tempfile.TemporaryDirectory(dir=out.parent) as d:
        tmp=pathlib.Path(d); (tmp/"pin").write_bytes(pub);(tmp/"sig").write_bytes(sig)
        openssl(["dgst","-sha256","-verify",str(tmp/"pin"),"-signature",str(tmp/"sig")],manifest)
        release=tmp/"sealed";release.mkdir(mode=0o700)
        (release/"package.zip").write_bytes(blob); (release/"publisher.pem").write_bytes(pub); (release/"manifest.json").write_bytes(manifest); (release/"manifest.sig").write_bytes(sig)
        b64=lambda v:base64.b64encode(v).decode("ascii")
        (release/"release.json").write_text(json.dumps(dict(keyId=keyid,manifestSha256=sha(manifest),manifestBase64=b64(manifest),signatureBase64=b64(sig)),indent=2)+"\n",encoding="utf-8")
        if out.exists(): raise ValueError("Output path already exists")
        os.rename(release,out)
    print(json.dumps(dict(keyId=keyid,releaseId=doc["releaseId"],sequence=x.sequence,packageSha256=doc["packageSha256"])))
if __name__=="__main__":main()
