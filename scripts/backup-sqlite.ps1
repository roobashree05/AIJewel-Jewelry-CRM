# Backup local SQLite before cloud deploy. Does not upload secrets or .env.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$db = Join-Path $root "aijewel-whatsapp-integration\whatsapp-integration\data\whatsapp.db"
$outDir = Join-Path $root "backups"
if (-not (Test-Path $db)) { Write-Error "Database not found: $db"; exit 1 }
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$dest = Join-Path $outDir "whatsapp-$stamp.db"
Copy-Item -LiteralPath $db -Destination $dest -Force
# Also copy WAL/SHM if present (consistent-enough for a stopped or lightly used app).
foreach ($ext in @("-wal", "-shm")) {
  $side = "$db$ext"
  if (Test-Path $side) { Copy-Item -LiteralPath $side -Destination "$dest$ext" -Force }
}
Write-Output "Backup written to $dest"
Write-Output "Keep this file offline. Upload to Render disk only after the first empty deploy if you need local history."
