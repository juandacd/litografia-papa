# Backend en Google Sheets + Apps Script

Este backend reemplaza a Supabase. Los datos quedan en una hoja de cálculo de Google y un script publicado como "aplicación web" expone una API JSON. A diferencia del proyecto gratis de Supabase, nunca se pausa.

- `Code.gs`: la API, la configuración, el respaldo diario y la importación desde Supabase.
- `appsscript.json`: el manifiesto (zona horaria Bogotá, permisos, configuración de la aplicación web).

> **Regla de oro:** primero todo en una hoja de **PRUEBA** con datos falsos. La hoja de producción se crea solo cuando la de prueba funcione de punta a punta.

---

## 1. Crear la hoja de PRUEBA

1. Entra a <https://sheets.google.com> con la cuenta de Google que será la dueña de los datos. Idealmente la del negocio, no una personal que se pueda perder.
2. Haz clic en **En blanco** (hoja nueva).
3. Haz clic en el título "Hoja de cálculo sin título" y escribe **`Litografia PRUEBA`**. La palabra `PRUEBA` es obligatoria: sin ella, la función de datos falsos se niega a correr.

## 2. Pegar el código

1. En la hoja, menú **Extensiones → Apps Script**. Se abre el editor en otra pestaña.
2. Arriba a la izquierda, cambia el nombre del proyecto ("Proyecto sin título") a `API Litografia PRUEBA`.
3. En el panel izquierdo está el archivo **Código.gs**. Ábrelo, borra todo su contenido y pega el contenido completo de `apps-script/Code.gs` de este repositorio.
4. Muestra el manifiesto: ícono de **engranaje (Configuración del proyecto)** a la izquierda → marca **"Mostrar el archivo de manifiesto 'appsscript.json' en el editor"**.
5. Vuelve al editor (ícono `< >`), abre **appsscript.json**, borra su contenido y pega el de `apps-script/appsscript.json`.
6. Guarda con **Ctrl + S** (o el ícono de disquete).

## 3. Crear la clave de acceso

La clave funciona como contraseña de la API. **Nunca se escribe en el código** ni se sube a GitHub. Vive solo en las propiedades del script y en el celular de quien use la app.

**Opción A (recomendada): generarla en PowerShell.**
```powershell
$b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $_.ToString('x2') })
```
Copia el resultado (48 caracteres hexadecimales). Luego en Apps Script:
1. Ícono de **engranaje (Configuración del proyecto)**.
2. Baja hasta **Propiedades de la secuencia de comandos** → **Agregar propiedad de la secuencia de comandos**.
3. Propiedad: `CLAVE_ACCESO`. Valor: la clave copiada.
4. **Guardar propiedades de la secuencia de comandos**.

**Opción B:** en el editor, selecciona la función `generarClaveAcceso` en la lista desplegable de arriba y haz clic en **Ejecutar**. La clave aparece una sola vez en el **Registro de ejecución**: cópiala.

Guarda la clave en un gestor de contraseñas. La hoja de PRUEBA y la de producción deben tener **claves distintas**.

## 4. Ejecutar `setup()`

1. En la barra superior del editor, en el desplegable de funciones, elige **`setup`**.
2. Haz clic en **Ejecutar**.
3. La primera vez Google pide permisos:
   - **Revisar permisos** → elige tu cuenta.
   - Aparece "Google no ha verificado esta app": haz clic en **Configuración avanzada** → **Ir a API Litografia PRUEBA (no seguro)**. Es normal: la app es tuya y no está publicada en Google.
   - **Permitir**. Los permisos son: ver y editar esta hoja de cálculo, Google Drive (para los respaldos y para leer los CSV de importación) y activadores (para el respaldo diario).
4. En el Registro de ejecución debe salir `setup() terminado`.
5. Vuelve a la hoja: ahora tiene las pestañas `ordenes`, `cotizacion_items`, `gasto_items` y `abonos` con sus encabezados. La pestaña `_solicitudes` existe pero está oculta.

`setup()` también programa el **respaldo diario** a las 2 a. m. Lo puedes ver en el ícono de **reloj (Activadores)**. En la hoja de prueba puedes borrar ese activador si no lo quieres.

> Las pestañas tienen una protección "solo advertencia": si alguien intenta editarlas a mano, Google muestra un aviso. **No cambies el orden ni el nombre de las columnas.**

## 5. Cargar datos falsos

1. En el desplegable de funciones elige **`cargarDatosDePrueba`** → **Ejecutar**.
2. En la hoja aparecen 3 órdenes ficticias, un gasto y un abono. Una de ellas tiene como cliente `=HYPERLINK(...)`: debe verse **como texto**, no como un enlace. Así se comprueba la protección contra inyección de fórmulas.

## 6. Publicar como aplicación web

1. Arriba a la derecha: **Implementar → Nueva implementación**.
2. Junto a "Seleccionar tipo", haz clic en el **engranaje** → **Aplicación web**.
3. Descripción: `v1`.
4. **Ejecutar como:** `Yo (tu correo)`.
5. **Quién tiene acceso:** `Cualquier usuario`. Es necesario para que la app web pueda llamarla sin iniciar sesión en Google; la protección es la clave de acceso.
6. **Implementar** → copia la **URL de la aplicación web** (termina en `/exec`).

**Cuando cambies el código más adelante**, no crees una implementación nueva, porque la URL cambiaría. Ve a **Implementar → Administrar implementaciones → lápiz (Editar) → Versión: "Nueva versión" → Implementar**. La URL se mantiene.

## 7. Probar la API desde PowerShell

Abre PowerShell y define estas variables (con tus valores):
```powershell
$url   = "https://script.google.com/macros/s/XXXXXXXX/exec"
$clave = "tu-clave-de-acceso"

function Invoke-Api($accion, $datos = @{}, $requestId = $null) {
  $cuerpo = @{ accion = $accion; clave = $clave; datos = $datos }
  if ($requestId) { $cuerpo.request_id = $requestId }
  $json  = $cuerpo | ConvertTo-Json -Depth 10 -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  Invoke-RestMethod -Uri $url -Method Post -Body $bytes -ContentType "text/plain; charset=utf-8"
}
```

**Ping** (debe responder `ok: True`):
```powershell
Invoke-Api "ping"
```

**Listar órdenes:**
```powershell
(Invoke-Api "listarOrdenes").data | Format-Table id, numero_orden, cliente, estado, precio_sugerido, total_gastado
```

**Crear una cotización** y comprobar que repetir el mismo `request_id` no la duplica:
```powershell
$rid = [guid]::NewGuid().ToString()
$datos = @{
  orden = @{ cliente = "Cliente de prueba"; cantidad = 100; fecha_entrega = "2027-01-15"; aplica_retefuente = $true }
  items = @( @{ componente = "CTP"; valor = 100000 } )
}
$r1 = Invoke-Api "crearCotizacion" $datos $rid
$r1.data.orden | Format-List numero_orden, precio_sugerido     # precio_sugerido = 155000
$r2 = Invoke-Api "crearCotizacion" $datos $rid
$r2.repetida                                                   # True, y no se creó otra fila
```

**Ver el detalle, abonar y borrar (borrado lógico):**
```powershell
$id = $r1.data.orden.id
(Invoke-Api "obtenerOrden" @{ id = $id }).data.desglose
Invoke-Api "registrarAbono" @{ orden_id = $id; valor = 50000; nota = "Anticipo" } ([guid]::NewGuid().ToString())
Invoke-Api "eliminarOrden"  @{ id = $id } ([guid]::NewGuid().ToString())
Invoke-Api "restaurarOrden" @{ id = $id } ([guid]::NewGuid().ToString())
```

**Comprobar que una clave equivocada se rechaza:**
```powershell
$claveBuena = $clave; $clave = "mala"; Invoke-Api "ping"; $clave = $claveBuena   # error CLAVE_INVALIDA
```

Si en vez de JSON recibes una página HTML, revisa que la implementación tenga acceso **"Cualquier usuario"** y que estés usando la URL `/exec` (no `/dev`).

## 8. Importar los datos de Supabase

Hazlo **primero en la hoja de PRUEBA**. La hoja de prueba es privada en tu Drive, pero contendrá datos reales de clientes: bórrala al terminar las pruebas.

### 8.1 Exportar de Supabase
1. En el panel de Supabase → **Table Editor**.
2. Para cada tabla (`ordenes`, `cotizacion_items`, `gasto_items`, `abonos`): ábrela → botón **Export** (o el menú `...`) → **Export to CSV**.
3. Los archivos se descargan como `ordenes_rows.csv`, etc. **No los guardes dentro de la carpeta del repositorio.** El `.gitignore` bloquea `*.csv`, pero mejor no tentar la suerte.

### 8.2 Subirlos a Drive
1. En <https://drive.google.com> crea una carpeta, por ejemplo `importacion-supabase`.
2. Sube los 4 CSV. Debe haber **un solo archivo por tabla**: si hay versiones viejas, la importación se detiene para no mezclar exportaciones.
3. Abre la carpeta y copia su **id** de la barra de direcciones: lo que va después de `/folders/`.
4. En Apps Script → **engranaje** → **Propiedades de la secuencia de comandos** → agrega `CARPETA_IMPORTACION_ID` con ese id.

### 8.3 Ejecutar la importación
1. Desplegable de funciones → **`importarCSVs`** → **Ejecutar**.
2. Lee el **Registro de ejecución**. Por cada tabla verás `insertadas`, `actualizadas`, `columnas_ignoradas`, `huerfanas` (ítems cuyo `orden_id` no está en el CSV de órdenes) y `en_hoja_pero_no_en_csv`.
3. Revisa en la hoja que los ids, clientes, valores y fechas se vean bien.

La importación:
- **Conserva los ids** de Supabase y por lo tanto las relaciones (`orden_id`). Las órdenes nuevas toman el siguiente id libre.
- **Se puede repetir**: actualiza por id lo que ya existe y agrega lo nuevo, sin duplicar.
- Valida los 4 archivos **antes** de escribir: si algo está mal (id repetido, columna faltante), no escribe nada.
- Redondea el dinero a pesos enteros, guarda las fechas como `AAAA-MM-DD` y pasa `campos_pdf.formaPago` a `campos_pdf.pago`.

## 9. Pasar a producción

1. Repite los pasos 1 a 4 y 6 con una hoja nueva llamada **`Litografia`** (sin "PRUEBA"), con un proyecto `API Litografia` y una **clave distinta**. No ejecutes `cargarDatosDePrueba`.
2. Haz una primera importación (`importarCSVs`) para verificar.
3. **No crees órdenes de prueba en la hoja de producción** antes de la importación final. Sus ids podrían chocar con órdenes nuevas de Supabase y la importación final las sobrescribiría.
4. El día del cambio:
   1. Pide que nadie use la app vieja durante unos minutos.
   2. Exporta de nuevo los 4 CSV desde Supabase y reemplaza los de la carpeta de Drive (borra los viejos).
   3. Ejecuta **`importarCSVsFinal`**. Es igual que `importarCSVs`, pero además marca como eliminadas (borrado lógico, reversible) las órdenes que ya no existen en Supabase.
   4. Publica la versión del frontend que usa la nueva API.
   5. Verifica en el celular: lista, detalle, PDF, crear cotización.
5. Borra los CSV de Drive y la hoja de PRUEBA si tenía datos reales.
6. Deja Supabase sin tocar unas semanas como respaldo extra antes de eliminar el proyecto.

## 10. Respaldos

- Todos los días a las 2 a. m. se crea una copia en la carpeta `Respaldos - Litografia` de tu Drive. Se conservan las últimas 30; las más viejas van a la papelera.
- Para restaurar: abre la copia y copia las filas a la hoja original. O usa **Archivo → Historial de versiones** de la hoja original, que Google guarda automáticamente.
- Para un respaldo manual: ejecuta `respaldoDiario` desde el editor.

## Referencia rápida de la API

Todas las peticiones son `POST` a la URL `/exec`, con el cuerpo JSON enviado como **texto plano** (en `fetch`, no pongas cabecera `Content-Type` o usa `text/plain`):
```json
{ "accion": "crearCotizacion", "clave": "...", "request_id": "uuid", "datos": { } }
```
Respuesta: `{ "ok": true, "data": ... }` o `{ "ok": false, "error": { "codigo", "mensaje" } }`.

| Acción | Tipo | `datos` |
|---|---|---|
| `ping` | lectura | — |
| `listarOrdenes` | lectura | `{ incluirEliminadas? }` → órdenes con `total_gastado` |
| `obtenerOrden` | lectura | `{ id }` → `orden, items, gastos, abonos, desglose, totales` |
| `crearCotizacion` | escritura | `{ orden: {...}, items: [{componente, valor}] }` (el servidor calcula el precio) |
| `registrarGastos` | escritura | `{ orden_id, nota?, gastos: [{componente, valor}] }` |
| `registrarAbono` | escritura | `{ orden_id, valor, nota? }` |
| `cerrarOrden` | escritura | `{ id, cobrado_real? }` |
| `cambiarAprobacion` | escritura | `{ id, estado_aprobacion: "aprobada" \| "pendiente" }` |
| `eliminarOrden` | escritura | `{ id }` (borrado lógico) |
| `restaurarOrden` | escritura | `{ id }` |

Las escrituras exigen `request_id` (usa `crypto.randomUUID()` y **reutiliza el mismo id al reintentar** la misma operación).

Códigos de error: `PETICION_INVALIDA`, `CLAVE_INVALIDA`, `NO_CONFIGURADO`, `ACCION_DESCONOCIDA`, `DATOS_INVALIDOS`, `NO_ENCONTRADO`, `OCUPADO`, `REQUEST_ID_REPETIDO`, `METODO_NO_PERMITIDO`, `ERROR_INTERNO`.
