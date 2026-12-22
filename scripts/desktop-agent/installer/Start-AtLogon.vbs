Option Explicit
Dim sh, fs, root, f, pwsh, loader
Set sh=CreateObject("WScript.Shell")
Set fs=CreateObject("Scripting.FileSystemObject")
root=fs.GetParentFolderName(WScript.ScriptFullName)
If Not fs.FileExists(fs.BuildPath(root,"device-token.dpapi")) Then WScript.Quit 0
If fs.FileExists(fs.BuildPath(root,"pause-agent.flag")) Then WScript.Quit 0
If Not fs.FileExists(fs.BuildPath(root,"pwsh-path.txt")) Then WScript.Quit 1
Set f=fs.OpenTextFile(fs.BuildPath(root,"pwsh-path.txt"),1)
pwsh=Trim(f.ReadLine)
f.Close
loader=fs.BuildPath(root,"Start-AtLogon.ps1")
If Not fs.FileExists(pwsh) Or Not fs.FileExists(loader) Then WScript.Quit 1
sh.Run Chr(34)&pwsh&Chr(34)&" -NoLogo -NoProfile -STA -NonInteractive -File "&Chr(34)&loader&Chr(34),0,False
