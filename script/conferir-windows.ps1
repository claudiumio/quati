# Instala o app de Windows, abre, mede a memória, tira telas, instala de novo por cima e desinstala.
#   conferir-windows.ps1 INSTALADOR.exe PASTA_DAS_TELAS
param([string]$Instalador, [string]$Telas)
$ErrorActionPreference = "Stop"
$Telas = (New-Item -ItemType Directory -Force $Telas).FullName
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function Tela($nome) {
  $r = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $b = New-Object System.Drawing.Bitmap $r.Width, $r.Height
  [System.Drawing.Graphics]::FromImage($b).CopyFromScreen($r.Location, [System.Drawing.Point]::Empty, $r.Size)
  $b.Save("$Telas\$nome.png")
}
function Processos { Get-Process | Where-Object { $_.Path -like "*quati*" -and $_.Path -ne $Instalador } }
function Instalar {
  $p = Start-Process $Instalador "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/LANG=br", "/LOG=$Telas\instalar.log" -Wait -PassThru
  if ($p.ExitCode) { Get-Content "$Telas\instalar.log" -Tail 40; throw "o instalador saiu com $($p.ExitCode)" }
}
$pasta = "$env:LOCALAPPDATA\Programs\Quati Code"
$atalho = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Quati Code.lnk"
$entrada = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\io.github.claudiumio.quati_is1"
$link = "HKCU:\Software\Classes\quati"

# O assistente, como a pessoa vê.
Start-Process $Instalador "/LANG=br"
Start-Sleep 6
Tela "windows-instalador"
Get-Process | Where-Object { $_.MainWindowTitle -like "*Quati*" -or $_.Name -like "quati-code-*" } | Stop-Process -Force
Start-Sleep 2

Instalar
foreach ($x in "$pasta\Quati Code.exe", "$pasta\quati-cli.exe", $atalho, $entrada, "$link\shell\open\command") {
  if (-not (Test-Path $x)) { throw "faltou depois de instalar: $x" }
}
Get-ItemProperty $entrada | Format-List DisplayName, DisplayVersion, Publisher, InstallLocation, UninstallString
(Get-ItemProperty "$link\shell\open\command").'(default)'
Get-ChildItem $pasta | Format-Table Name, Length
$alvo = (New-Object -ComObject WScript.Shell).CreateShortcut($atalho).TargetPath
if ($alvo -ne "$pasta\Quati Code.exe") { throw "o atalho aponta para $alvo" }

$app = Start-Process $alvo "--language", "br", "--size", "1200x760" -PassThru -RedirectStandardError "$Telas\app.log"
Start-Sleep 30
if ($app.HasExited) { Get-Content "$Telas\app.log" -Tail 50; throw "o app fechou sozinho, código $($app.ExitCode)" }
Tela "windows"
Processos | ForEach-Object { "{0} MB  {1}" -f [int]($_.WorkingSet64 / 1MB), $_.Path } | Tee-Object "$Telas\memoria.txt"
if (-not (Processos | Where-Object { $_.Path -like "*quati-cli*" })) { Get-Content "$Telas\app.log" -Tail 50; throw "o servidor não subiu" }

"Instalar por cima, com o app aberto"
Instalar
Start-Process $alvo "--language", "br"
Start-Sleep 15

"Desinstalar, com o app aberto"
Start-Process "$pasta\unins000.exe" "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART" -Wait
for ($i = 0; $i -lt 60 -and (Test-Path $pasta); $i++) { Start-Sleep 1 }
foreach ($x in $pasta, $atalho, $entrada, $link, "$env:APPDATA\quati.stable\cli") {
  if (Test-Path $x) { Get-ChildItem $x -Recurse -ErrorAction SilentlyContinue | Out-String; throw "sobrou depois de desinstalar: $x" }
}
$vivos = Processos
if ($vivos) { $vivos | Format-Table Id, Path; throw "sobrou programa rodando" }
if (-not (Test-Path "$env:APPDATA\quati.stable\quati.sqlite")) { throw "as conversas e as configurações deviam ficar" }
"saiu sem deixar arquivos, e as configurações ficaram"
