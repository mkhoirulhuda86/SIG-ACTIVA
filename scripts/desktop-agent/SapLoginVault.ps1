# Windows current-user Generic Credential: no secrets in environment, argv, or job files.
if (-not ('SigActivaSapVault' -as [type])) {
 Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Security;
using System.ComponentModel;
public static class SigActivaSapVault {
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
 struct Credential {
  public uint Flags, Type;
  public string TargetName, Comment;
  public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
  public uint Size;
  public IntPtr Blob;
  public uint Persist, Count;
  public IntPtr Attributes;
  public string TargetAlias, UserName;
 }
 [DllImport("advapi32.dll", EntryPoint="CredReadW", CharSet=CharSet.Unicode, SetLastError=true)]
 static extern bool Read(string target, uint type, uint flags, out IntPtr result);
 [DllImport("advapi32.dll", EntryPoint="CredWriteW", CharSet=CharSet.Unicode, SetLastError=true)]
 static extern bool Write(ref Credential credential, uint flags);
 [DllImport("advapi32.dll")] static extern void CredFree(IntPtr p);
 public static SecureString Load(string target, string user) {
  IntPtr p;
  if(!Read(target,1,0,out p)) {
   int error=Marshal.GetLastWin32Error(); if(error==1168) return null; throw new Win32Exception(error);
  }
  try {
   Credential c=(Credential)Marshal.PtrToStructure(p,typeof(Credential));
   if(!String.Equals(c.UserName,user,StringComparison.OrdinalIgnoreCase)||c.Size<2||c.Size>512||c.Size%2!=0) return null;
   SecureString s=new SecureString();
   for(int i=0;i<c.Size;i+=2) s.AppendChar((char)Marshal.ReadInt16(c.Blob,i));
   s.MakeReadOnly(); return s;
  } finally { CredFree(p); }
 }
 public static void Save(string target,string user,SecureString password) {
  if(password.Length<1||password.Length>256)throw new ArgumentException();
  IntPtr p=Marshal.SecureStringToGlobalAllocUnicode(password);
  try {
   Credential c=new Credential { Type=1, TargetName=target, UserName=user, Blob=p, Size=(uint)password.Length*2, Persist=2 };
   if(!Write(ref c,0)) throw new Win32Exception(Marshal.GetLastWin32Error());
  } finally { Marshal.ZeroFreeGlobalAllocUnicode(p); }
 }
}
'@
}
function Get-SapLoginVaultKey($Profile) {
 $sid=[string]$Profile.system
 $client=[string]$Profile.client
 $user=[string]$Profile.sapUser
 if($sid -cnotmatch '^[A-Z0-9]{3}$' -or $client -cnotmatch '^[0-9]{3}$' -or $user -notmatch '^[A-Z0-9_.@-]{1,64}$'){throw 'SAP_BLOCKED'}
 $text="SIGACTIVA_STAGING_LOGON_V1|$sid|$client|$($user.ToUpperInvariant())"
 $sha=[Security.Cryptography.SHA256]::Create()
 try{$key=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($text))).Replace('-','')}
 finally{$sha.Dispose()}
 return $key
}
function Get-SapLoginLatch([string]$Key){
 Join-Path $env:LOCALAPPDATA "SIGActiva\SapLogin\$Key.attempt"
}
