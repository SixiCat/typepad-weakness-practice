$ErrorActionPreference = 'Stop'
$typepadRoot = $PSScriptRoot
$typepadUrl = 'http://127.0.0.1:4173'
try {
    $typepadNode = (Get-Command node -ErrorAction Stop).Source
    $typepadRunning = $false
    try {
        $typepadResponse = Invoke-WebRequest -Uri $typepadUrl -UseBasicParsing -TimeoutSec 2
        $typepadRunning = $typepadResponse.Content -match 'weakness.css'
    } catch {}
    if (-not $typepadRunning) {
        Start-Process -FilePath $typepadNode -ArgumentList ('"' + (Join-Path $typepadRoot 'server.cjs') + '"') -WorkingDirectory $typepadRoot -WindowStyle Hidden
        for ($typepadAttempt = 0; $typepadAttempt -lt 20; $typepadAttempt++) {
            Start-Sleep -Milliseconds 200
            try {
                $typepadResponse = Invoke-WebRequest -Uri $typepadUrl -UseBasicParsing -TimeoutSec 1
                if ($typepadResponse.Content -match 'weakness.css') { $typepadRunning = $true; break }
            } catch {}
        }
    }
    if (-not $typepadRunning) { throw 'Could not start Typepad on port 4173.' }
    Start-Process $typepadUrl
} catch { Write-Host $_.Exception.Message; Read-Host 'Press Enter to close' }
