Option Explicit
Dim sh, fs, root, f, pwsh, loader, mode
Set sh=CreateObject("WScript.Shell")
Set fs=CreateObject("Scripting.FileSystemObject")
root=fs.GetParentFolderName(WScript.ScriptFullName)
If Not fs.FileExists(fs.BuildPath(root,"pwsh-path.txt")) Then WScript.Quit 1
Set f=fs.OpenTextFile(fs.BuildPath(root,"pwsh-path.txt"),1)
pwsh=Trim(f.ReadLine)
f.Close
loader=fs.BuildPath(root,"Start-AtLogon.ps1")
If Not fs.FileExists(pwsh) Or Not fs.FileExists(loader) Then WScript.Quit 1
mode=1
If fs.FileExists(fs.BuildPath(root,"ota-activation.json")) Then mode=0
sh.Run Chr(34)&pwsh&Chr(34)&" -NoLogo -NoProfile -STA -File "&Chr(34)&loader&Chr(34)&" -InteractiveSetup",mode,False
