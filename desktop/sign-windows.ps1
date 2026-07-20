# Signs the unpacked Windows desktop executable after electron-builder creates it.
param(
  [string]$ExePath = "",
  [string]$CertPath = $env:WINDOWS_CERT_PATH,
  [string]$CertPassword = $env:WINDOWS_CERT_PASSWORD,
  [string]$Thumbprint = $env:WINDOWS_CERT_THUMBPRINT,
  [string]$Subject = "CN=SHHH Local Dev Code Signing"
)

$ErrorActionPreference = "Stop"

if (-not $ExePath) {
  $ExePath = Join-Path $PSScriptRoot "dist\win-unpacked\SHHH.exe"
}

if (-not (Test-Path -LiteralPath $ExePath)) {
  throw "Executable not found: $ExePath. Run npm run desktop:dist first."
}

function Find-Certificate {
  if ($Thumbprint) {
    $match = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
      Where-Object { $_.Thumbprint -eq $Thumbprint } |
      Select-Object -First 1
    if ($match) { return $match }
    throw "Code signing certificate thumbprint was not found in Cert:\CurrentUser\My: $Thumbprint"
  }

  $match = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
    Where-Object { $_.Subject -eq $Subject -and $_.HasPrivateKey } |
    Sort-Object NotAfter -Descending |
    Select-Object -First 1
  if ($match) { return $match }

  Write-Host "[sign-windows] creating local dev code-signing certificate: $Subject"
  return New-SelfSignedCertificate `
    -Type CodeSigningCert `
    -Subject $Subject `
    -CertStoreLocation Cert:\CurrentUser\My `
    -KeyUsage DigitalSignature `
    -KeyAlgorithm RSA `
    -KeyLength 2048 `
    -NotAfter (Get-Date).AddYears(3)
}

if ($CertPath) {
  if (-not (Test-Path -LiteralPath $CertPath)) {
    throw "WINDOWS_CERT_PATH does not exist: $CertPath"
  }
  if (-not $CertPassword) {
    throw "WINDOWS_CERT_PASSWORD is required when WINDOWS_CERT_PATH is set."
  }
  Write-Host "[sign-windows] importing PFX into CurrentUser\My"
  $secure = ConvertTo-SecureString $CertPassword -AsPlainText -Force
  $imported = Import-PfxCertificate -FilePath $CertPath -CertStoreLocation Cert:\CurrentUser\My -Password $secure
  $Thumbprint = $imported.Thumbprint
}

$cert = Find-Certificate
Write-Host "[sign-windows] signing $ExePath"
Write-Host "[sign-windows] certificate $($cert.Subject) $($cert.Thumbprint)"

$result = Set-AuthenticodeSignature -FilePath $ExePath -Certificate $cert
if ($result.Status -ne "Valid" -and $result.Status -ne "UnknownError") {
  throw "Signing failed: $($result.Status) $($result.StatusMessage)"
}

$verify = Get-AuthenticodeSignature -LiteralPath $ExePath
Write-Host "[sign-windows] signature status: $($verify.Status) - $($verify.StatusMessage)"
if ($verify.Status -eq "NotSigned") {
  throw "Signing did not attach a signature to $ExePath"
}

if ($verify.Status -ne "Valid") {
  Write-Host "[sign-windows] warning: signature is present but not fully trusted on this machine."
  Write-Host "[sign-windows] production release should use a trusted code-signing certificate."
}
