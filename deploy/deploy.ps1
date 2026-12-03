<#
.SYNOPSIS
  Sube el proyecto a un servidor (Oracle Cloud u otro Ubuntu) y lo instala/actualiza.

.EXAMPLE
  # Primera vez, con dominio propio:
  .\deploy\deploy.ps1 -Server ubuntu@129.146.1.2 -Key C:\keys\oci.key -Domain juego.miempresa.com -AdminPassword 'MiClaveSegura1'

  # Primera vez, sin dominio (usa 129-146-1-2.sslip.io y genera la clave de admin):
  .\deploy\deploy.ps1 -Server ubuntu@129.146.1.2 -Key C:\keys\oci.key

  # Actualizaciones posteriores (solo código; conserva dominio, clave y datos):
  .\deploy\deploy.ps1 -Server ubuntu@129.146.1.2 -Key C:\keys\oci.key
#>
param(
  [Parameter(Mandatory)][string]$Server,   # usuario@ip, p. ej. ubuntu@129.146.1.2
  [string]$Key = '',                       # ruta a la llave privada SSH
  [string]$Domain = '',
  [string]$AdminPassword = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$tgz = Join-Path $env:TEMP 'adivina.tgz'

foreach ($v in @($Domain, $AdminPassword)) {
  if ($v -match "['""\\`$]") { throw "Domain/AdminPassword no pueden contener comillas, \ ni `$." }
}

$sshOpts = @('-o', 'StrictHostKeyChecking=accept-new')
if ($Key) { $sshOpts += @('-i', $Key) }

Write-Host "==> Empaquetando proyecto" -ForegroundColor Green
tar -czf $tgz --exclude=node_modules --exclude=data --exclude=.git --exclude='*.jpeg' --exclude='logo dunarp.png' -C $root .
if ($LASTEXITCODE) { throw 'tar falló' }

Write-Host "==> Subiendo a $Server" -ForegroundColor Green
scp @sshOpts $tgz "${Server}:/tmp/adivina.tgz"
if ($LASTEXITCODE) { throw 'scp falló' }

Write-Host "==> Instalando en el servidor" -ForegroundColor Green
$remote = "rm -rf /tmp/adivina-src && mkdir -p /tmp/adivina-src && tar -xzf /tmp/adivina.tgz -C /tmp/adivina-src && " +
          "sudo env DOMAIN='$Domain' ADMIN_PASSWORD='$AdminPassword' bash /tmp/adivina-src/deploy/install.sh"
ssh @sshOpts $Server $remote
if ($LASTEXITCODE) { throw 'La instalación remota falló (revisa el mensaje de arriba)' }
