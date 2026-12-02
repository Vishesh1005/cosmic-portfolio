# Optional: save Three.js locally so the 3D scenes also work offline (the site otherwise loads it from jsDelivr).
$dest = Join-Path $PSScriptRoot "..\frontend\vendor\three.module.js"
Invoke-WebRequest "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js" -OutFile $dest
Write-Host "Saved $dest"
