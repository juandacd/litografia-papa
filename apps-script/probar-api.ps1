# Prueba la API de la hoja de PRUEBA. Pide la clave sin mostrarla ni guardarla.
# Crea una orden ficticia y al final la elimina (borrado logico).
param(
  [string]$Url = "https://script.google.com/macros/s/AKfycbx8rQHLBWzwRsbiT3g3ZC1h4JdfjtgQ8Rwi-CsuQZWAQYrj6O9MymmAsEnWvOaGBdM0/exec"
)

$segura = Read-Host "Clave de acceso (no se muestra)" -AsSecureString
$clave = (New-Object System.Net.NetworkCredential("", $segura)).Password.Trim()

function Invoke-Api($accion, $datos = @{}, $requestId = $null, $claveUsada = $clave) {
  $cuerpo = @{ accion = $accion; clave = $claveUsada; datos = $datos }
  if ($requestId) { $cuerpo.request_id = $requestId }
  $bytes = [System.Text.Encoding]::UTF8.GetBytes(($cuerpo | ConvertTo-Json -Depth 10 -Compress))
  $reloj = [System.Diagnostics.Stopwatch]::StartNew()
  $r = Invoke-RestMethod -Uri $Url -Method Post -Body $bytes -ContentType "text/plain; charset=utf-8"
  Write-Host ("  ({0}: {1:N1} s)" -f $accion, $reloj.Elapsed.TotalSeconds) -ForegroundColor DarkGray
  return $r
}

function Show-Resultado($nombre, $bien, $respuesta) {
  if ($bien) { Write-Host "OK     $nombre" -ForegroundColor Green }
  else { Write-Host "FALLA  $nombre  $($respuesta | ConvertTo-Json -Depth 5 -Compress)" -ForegroundColor Red }
}

$r = Invoke-Api "ping"
Show-Resultado "ping" $r.ok $r
if (-not $r.ok) { return }

$r = Invoke-Api "ping" @{} $null "clave-equivocada"
Show-Resultado "rechaza una clave equivocada" ($r.error.codigo -eq "CLAVE_INVALIDA") $r

$r = Invoke-Api "listarOrdenes"
Show-Resultado "listar ordenes ($(@($r.data).Count))" $r.ok $r

$rid = [guid]::NewGuid().ToString()
$datos = @{
  orden = @{ cliente = "Prueba API (FICTICIO)"; cantidad = 100; fecha_entrega = "2027-01-15"; aplica_retefuente = $true }
  items = @( @{ componente = "CTP"; valor = 100000 } )
}
$uno = Invoke-Api "crearCotizacion" $datos $rid
Show-Resultado "crear cotizacion, total 155000" ($uno.data.orden.precio_sugerido -eq 155000) $uno
if (-not $uno.ok) { return }

$dos = Invoke-Api "crearCotizacion" $datos $rid
Show-Resultado "repetir no duplica" ($dos.repetida -eq $true -and $dos.data.orden.id -eq $uno.data.orden.id) $dos

$id = $uno.data.orden.id
$r = Invoke-Api "obtenerOrden" @{ id = $id }
Show-Resultado "ver detalle, fecha 2027-01-15" ($r.data.orden.fecha_entrega -eq "2027-01-15") $r

$r = Invoke-Api "registrarAbono" @{ orden_id = $id; valor = 50000; nota = "Anticipo" } ([guid]::NewGuid().ToString())
Show-Resultado "registrar abono, queda en-proceso" ($r.data.orden.estado -eq "en-proceso") $r

$r = Invoke-Api "eliminarOrden" @{ id = $id } ([guid]::NewGuid().ToString())
Show-Resultado "eliminar la orden de prueba" $r.ok $r
