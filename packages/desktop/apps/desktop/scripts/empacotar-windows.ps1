# Assina os programas e monta o instalador de Windows com o Inno Setup 6, que já vem na máquina do GitHub.
#   empacotar-windows.ps1 -Pasta "pronto\Quati Code" -Saida pronto -Nome quati-code-0.1.0-windows-x64 -Versao 0.1.0
#
# Sem os segredos abaixo, sai sem assinatura e o SmartScreen avisa:
#   WINDOWS_CERTIFICADO        o .pfx do certificado de assinatura de código, em base64
#   WINDOWS_CERTIFICADO_SENHA  a senha do .pfx
param([string]$Pasta, [string]$Saida, [string]$Nome, [string]$Versao)
$ErrorActionPreference = "Stop"
$iss = Join-Path $PSScriptRoot "..\instalador\quati.iss"
$pastaInteira = (Resolve-Path $Pasta).Path
$saidaInteira = (New-Item -ItemType Directory -Force $Saida).FullName
$numero = ($Versao -split "[-+]")[0]
$opcoes = "/Qp", "/DVersao=$Versao", "/DVersaoNumero=$numero", "/DPasta=$pastaInteira", "/DSaida=$saidaInteira", "/DNome=$Nome"
if ($env:WINDOWS_CERTIFICADO) {
  $pfx = Join-Path ([IO.Path]::GetTempPath()) "quati.pfx"
  [IO.File]::WriteAllBytes($pfx, [Convert]::FromBase64String($env:WINDOWS_CERTIFICADO))
  $senha = ConvertTo-SecureString $env:WINDOWS_CERTIFICADO_SENHA -AsPlainText -Force
  $certificado = Import-PfxCertificate $pfx -CertStoreLocation Cert:\CurrentUser\My -Password $senha
  Remove-Item $pfx
  $signtool = (Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" | Sort-Object FullName | Select-Object -Last 1).FullName
  $assinar = "sign", "/sha1", $certificado.Thumbprint, "/fd", "sha256", "/tr", "http://timestamp.digicert.com", "/td", "sha256"
  & $signtool @assinar (Get-ChildItem $pastaInteira -Filter *.exe).FullName
  if ($LASTEXITCODE) { throw "signtool falhou" }
  # No Inno Setup, $q é aspas e $f é o arquivo.
  $opcoes += "/DAssinar", ("/Squati=`$q$signtool`$q " + ($assinar -join " ") + " `$f")
}
& "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" @opcoes $iss
if ($LASTEXITCODE) { throw "o Inno Setup falhou" }
Get-Item "$saidaInteira\$Nome.exe"
