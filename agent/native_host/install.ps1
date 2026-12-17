param(
  [string[]]$ExtraExtensionIds = @()
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AgentDir = Split-Path -Parent $ScriptDir
$PythonExe = Join-Path $AgentDir ".venv\Scripts\python.exe"
$HostPy = Join-Path $ScriptDir "host.py"
$BatPath = Join-Path $ScriptDir "ducky_host.bat"
$ManifestPath = Join-Path $ScriptDir "com.ducky.agent.json"

if (-not (Test-Path $PythonExe)) {
  Write-Host "Installing Python dependencies with uv..."
  Push-Location $AgentDir
  uv sync
  Pop-Location
}

Write-Host "Ensuring LiveKit agent model files are downloaded..."
Push-Location $AgentDir
uv run -m livekit.agents download-files
Pop-Location

$BatContent = "@echo off`r`n`"$PythonExe`" -u `"$HostPy`"`r`n"
[System.IO.File]::WriteAllText($BatPath, $BatContent, [System.Text.Encoding]::ASCII)

$DefaultId = "iccplcgomaancomnejfphffelgphflkp"
$AllowedOrigins = @("chrome-extension://$DefaultId/")
foreach ($Id in $ExtraExtensionIds) {
  if ($Id -and $Id.Trim()) {
    $AllowedOrigins += "chrome-extension://$($Id.Trim())/"
  }
}

$Manifest = @{
  name = "com.ducky.agent"
  description = "Mr Leet LeetCode Voice Mentor local Python agent launcher"
  path = $BatPath
  type = "stdio"
  allowed_origins = $AllowedOrigins
} | ConvertTo-Json -Depth 4

[System.IO.File]::WriteAllText($ManifestPath, $Manifest, [System.Text.UTF8Encoding]::new($false))

$RegistryTargets = @(
  "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.ducky.agent",
  "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.ducky.agent",
  "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.ducky.agent"
)

foreach ($RegPath in $RegistryTargets) {
  New-Item -Path $RegPath -Force | Out-Null
  Set-ItemProperty -Path $RegPath -Name "(Default)" -Value $ManifestPath
  Write-Host "Registered Native Messaging host at $RegPath"
}

Write-Host ""
Write-Host "Done! Mr Leet can now auto-launch the Python agent automatically from Chrome/Edge."
