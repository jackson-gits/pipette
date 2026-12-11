param(
  [string]$DatabaseUrl = $env:DATABASE_URL,
  [string]$BackupDir = ".\backups",
  [string]$ContainerName = "pipette_postgres"
)

if (-not $DatabaseUrl) {
  $DatabaseUrl = "postgres://postgres:postgres@localhost:5433/pipette_gtm"
}

New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$Timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$OutFile = Join-Path $BackupDir "pipette_gtm_$Timestamp.sql"

$localPgDump = Get-Command pg_dump -ErrorAction SilentlyContinue
if ($localPgDump) {
  Write-Host "Running local pg_dump to $OutFile..."
  pg_dump "$DatabaseUrl" --no-owner --no-acl -f "$OutFile"
} else {
  Write-Host "Local pg_dump not found; running pg_dump via Docker container $ContainerName to $OutFile..."
  docker exec $ContainerName pg_dump -U postgres -d pipette_gtm --no-owner --no-acl | Out-File -FilePath $OutFile -Encoding utf8
}

if ($LASTEXITCODE -eq 0 -and (Test-Path $OutFile) -and (Get-Item $OutFile).Length -gt 0) {
  Write-Host "Backup complete: $OutFile"
} else {
  Write-Error "pg_dump failed with exit code $LASTEXITCODE"
  exit 1
}
