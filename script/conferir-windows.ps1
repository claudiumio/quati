# Abre o app de Windows, mede a memória e tira uma tela.
#   conferir-windows.ps1 "Quati Code.exe" PASTA_DAS_TELAS
param([string]$Exe, [string]$Telas)
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force $Telas | Out-Null
$casa = New-Item -ItemType Directory -Force (Join-Path $env:TEMP "quati-limpo")
$env:QUATI_CONFIG_DIR = Join-Path $casa "config"
$app = Start-Process (Resolve-Path $Exe) -ArgumentList "--language", "br", "--size", "1200x760" -PassThru -RedirectStandardError "$Telas\app.log"
Start-Sleep 30
if ($app.HasExited) { Get-Content "$Telas\app.log" -Tail 50; throw "o app fechou sozinho, código $($app.ExitCode)" }
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$r = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$b = New-Object System.Drawing.Bitmap $r.Width, $r.Height
[System.Drawing.Graphics]::FromImage($b).CopyFromScreen($r.Location, [System.Drawing.Point]::Empty, $r.Size)
$b.Save("$PWD\$Telas\windows.png")
Get-Process | Where-Object { $_.Path -like "*quati*" } | ForEach-Object { "{0} MB  {1}" -f [int]($_.WorkingSet64 / 1MB), $_.Path } | Tee-Object "$Telas\memoria.txt"
Get-Process | Where-Object { $_.Path -like "*quati*" } | Stop-Process -Force
