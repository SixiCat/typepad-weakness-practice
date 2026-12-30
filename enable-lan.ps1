$ErrorActionPreference = 'Stop'
try {
    $typepadNode = (Get-Command node -ErrorAction Stop).Source
    $typepadRuleName = 'Typepad-LAN-4173'
    $typepadRule = Get-NetFirewallRule -Name $typepadRuleName -ErrorAction SilentlyContinue
    if ($typepadRule) {
        Set-NetFirewallRule -Name $typepadRuleName -Enabled True -Direction Inbound -Action Allow -Protocol TCP -LocalPort 4173 -RemoteAddress LocalSubnet -Program $typepadNode -Profile Any | Out-Null
    } else {
        New-NetFirewallRule -Name $typepadRuleName -DisplayName 'Typepad LAN (TCP 4173)' -Description 'Allow nearby devices to use the local Typepad practice website.' -Enabled True -Direction Inbound -Action Allow -Protocol TCP -LocalPort 4173 -RemoteAddress LocalSubnet -Program $typepadNode -Profile Any | Out-Null
    }
    Write-Host 'Typepad port 4173 is open to devices on the local network.'
} catch {
    Write-Host ('Could not configure the firewall: ' + $_.Exception.Message)
    exit 1
}
