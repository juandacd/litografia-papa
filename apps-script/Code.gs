/**
 * API JSON de la litografía sobre Google Sheets + Apps Script.
 *
 * - Script VINCULADO a una hoja de cálculo (Extensiones > Apps Script).
 * - Un único punto de entrada: doPost. El cliente envía el cuerpo como
 *   text/plain (sin cabecera Content-Type: application/json) para evitar el
 *   preflight CORS. Cuerpo:
 *     { "accion": "...", "clave": "...", "request_id": "...", "datos": { ... } }
 * - Respuesta siempre HTTP 200 (Apps Script no permite otro código):
 *     { "ok": true,  "data": ..., "version": "..." }
 *     { "ok": false, "error": { "codigo": "...", "mensaje": "...", "detalles": ... }, "version": "..." }
 *
 * Funciones para ejecutar a mano desde el editor (sin "_" al final):
 *   setup, generarClaveAcceso, instalarRespaldoDiario, respaldoDiario,
 *   importarCSVs, importarCSVsFinal, cargarDatosDePrueba
 */

const VERSION_API = '1.1.0';
const ZONA = 'America/Bogota';

const PROP_CLAVE = 'CLAVE_ACCESO';
const PROP_CARPETA_RESPALDOS = 'CARPETA_RESPALDOS_ID';
const PROP_CARPETA_IMPORTACION = 'CARPETA_IMPORTACION_ID';

const RESPALDOS_A_CONSERVAR = 30;
const DIAS_CONSERVAR_SOLICITUDES = 30;
const ESPERA_BLOQUEO_MS = 20000;

// ---------------------------------------------------------------------------
// ESQUEMA
// El orden de las columnas es el orden real en la hoja. Para agregar una
// columna nueva, agréguela AL FINAL de la lista y vuelva a ejecutar setup().
// ---------------------------------------------------------------------------
const ESQUEMA = {
  ordenes: [
    'id', 'numero_orden', 'cliente', 'descripcion', 'fecha_entrega', 'cantidad',
    'porcentaje_indirectos', 'porcentaje_margen', 'aplica_retefuente', 'porcentaje_retefuente',
    'precio_sugerido', 'campos_pdf', 'estado', 'estado_aprobacion',
    'cobrado_real', 'total_abonado', 'created_at', 'updated_at', 'eliminada_en'
  ],
  cotizacion_items: ['id', 'orden_id', 'componente', 'valor', 'created_at'],
  gasto_items: ['id', 'orden_id', 'componente', 'valor', 'nota', 'created_at'],
  abonos: ['id', 'orden_id', 'valor', 'nota', 'created_at'],
  // Interna: registro de request_id ya procesados (idempotencia).
  _solicitudes: ['request_id', 'accion', 'created_at', 'respuesta']
};

const TABLAS_DATOS = ['ordenes', 'cotizacion_items', 'gasto_items', 'abonos'];

// Tipo de cada campo. Lo que no aparece aquí es 'texto'.
const TIPOS = {
  id: 'entero',
  orden_id: 'entero',
  cantidad: 'numero',
  porcentaje_indirectos: 'numero',
  porcentaje_margen: 'numero',
  porcentaje_retefuente: 'numero',
  aplica_retefuente: 'bool',
  valor: 'dinero',
  precio_sugerido: 'dinero',
  cobrado_real: 'dinero',
  total_abonado: 'dinero',
  fecha_entrega: 'fecha',
  campos_pdf: 'json',
  created_at: 'marca',
  updated_at: 'marca',
  eliminada_en: 'marca'
};

const ESTADOS = ['cotizacion', 'en-proceso', 'cerrada'];
const ESTADOS_APROBACION = ['pendiente', 'aprobada'];
const DEFECTOS = { porcentaje_indirectos: 12, porcentaje_margen: 30, porcentaje_retefuente: 6 };

// ---------------------------------------------------------------------------
// ACCIONES DE LA API
// escritura: true => requiere request_id, corre dentro de LockService y la
// respuesta queda registrada para devolverla igual si se repite el request_id.
// ---------------------------------------------------------------------------
const ACCIONES = {
  ping:              { escritura: false, fn: accionPing_ },
  listarOrdenes:     { escritura: false, fn: accionListarOrdenes_ },
  obtenerOrden:      { escritura: false, fn: accionObtenerOrden_ },
  crearCotizacion:   { escritura: true,  fn: accionCrearCotizacion_ },
  registrarGastos:   { escritura: true,  fn: accionRegistrarGastos_ },
  registrarAbono:    { escritura: true,  fn: accionRegistrarAbono_ },
  cerrarOrden:       { escritura: true,  fn: accionCerrarOrden_ },
  cambiarAprobacion: { escritura: true,  fn: accionCambiarAprobacion_ },
  eliminarOrden:     { escritura: true,  fn: accionEliminarOrden_ },
  restaurarOrden:    { escritura: true,  fn: accionRestaurarOrden_ }
};

// ===========================================================================
// PUNTOS DE ENTRADA HTTP
// ===========================================================================
function doPost(e) {
  let respuesta;
  try {
    const peticion = parsearPeticion_(e);
    verificarClave_(peticion.clave);
    const accion = ACCIONES[peticion.accion];
    if (!accion) {
      throw errorApi_('ACCION_DESCONOCIDA', 'Acción desconocida: ' + peticion.accion, { acciones: Object.keys(ACCIONES) });
    }
    const datos = peticion.datos || {};
    respuesta = accion.escritura
      ? ejecutarEscritura_(peticion, accion, datos)
      : ok_(accion.fn(datos));
  } catch (err) {
    respuesta = respuestaError_(err);
  }
  return json_(respuesta);
}

function doGet() {
  return json_(respuestaError_(errorApi_('METODO_NO_PERMITIDO', 'Use POST con un cuerpo JSON enviado como text/plain.')));
}

function parsearPeticion_(e) {
  if (!e || !e.postData || typeof e.postData.contents !== 'string' || !e.postData.contents) {
    throw errorApi_('PETICION_INVALIDA', 'La petición no tiene cuerpo.');
  }
  if (e.postData.contents.length > 1000000) {
    throw errorApi_('PETICION_INVALIDA', 'La petición es demasiado grande.');
  }
  let p;
  try {
    p = JSON.parse(e.postData.contents);
  } catch (_) {
    throw errorApi_('PETICION_INVALIDA', 'El cuerpo no es JSON válido.');
  }
  if (!esObjeto_(p)) throw errorApi_('PETICION_INVALIDA', 'El cuerpo debe ser un objeto JSON.');
  if (typeof p.accion !== 'string' || !p.accion) throw errorApi_('PETICION_INVALIDA', 'Falta "accion".');
  if (p.datos != null && !esObjeto_(p.datos)) throw errorApi_('PETICION_INVALIDA', '"datos" debe ser un objeto.');
  return p;
}

function verificarClave_(clave) {
  const guardada = PropertiesService.getScriptProperties().getProperty(PROP_CLAVE);
  if (!guardada) {
    throw errorApi_('NO_CONFIGURADO', 'El servidor no tiene clave de acceso configurada (propiedad ' + PROP_CLAVE + ').');
  }
  if (typeof clave !== 'string' || !compararSeguro_(clave, guardada)) {
    Utilities.sleep(1000); // frena intentos de adivinar la clave
    throw errorApi_('CLAVE_INVALIDA', 'Clave de acceso inválida.');
  }
}

/** Comparación de tiempo constante (para cadenas de igual longitud). */
function compararSeguro_(a, b) {
  if (a.length !== b.length) return false;
  let dif = 0;
  for (let i = 0; i < a.length; i++) dif |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return dif === 0;
}

function ejecutarEscritura_(peticion, accion, datos) {
  const requestId = validarRequestId_(peticion.request_id);
  return conBloqueo_(() => {
    const previa = buscarSolicitud_(requestId);
    if (previa) {
      if (previa.accion !== peticion.accion) {
        throw errorApi_('REQUEST_ID_REPETIDO', 'Ese request_id ya se usó para otra acción (' + previa.accion + ').');
      }
      const r = previa.respuesta;
      r.repetida = true;
      return r;
    }
    const resultado = ok_(accion.fn(datos));
    registrarSolicitud_(requestId, peticion.accion, resultado);
    SpreadsheetApp.flush();
    return resultado;
  });
}

function conBloqueo_(fn) {
  const bloqueo = LockService.getScriptLock();
  if (!bloqueo.tryLock(ESPERA_BLOQUEO_MS)) {
    throw errorApi_('OCUPADO', 'El servidor está ocupado. Intenta de nuevo en unos segundos.');
  }
  try {
    return fn();
  } finally {
    bloqueo.releaseLock();
  }
}

function validarRequestId_(id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(id)) {
    throw errorApi_('PETICION_INVALIDA', 'Las escrituras requieren "request_id" (8-100 caracteres: letras, números, "-" o "_"). Use crypto.randomUUID() en el cliente.');
  }
  return id;
}

// ===========================================================================
// RESPUESTAS Y ERRORES
// ===========================================================================
function ok_(data) {
  return { ok: true, data: data, version: VERSION_API };
}

function errorApi_(codigo, mensaje, detalles) {
  const e = new Error(mensaje);
  e.codigoApi = codigo;
  if (detalles !== undefined) e.detalles = detalles;
  return e;
}

function respuestaError_(err) {
  if (err && err.codigoApi) {
    const error = { codigo: err.codigoApi, mensaje: err.message };
    if (err.detalles !== undefined) error.detalles = err.detalles;
    return { ok: false, error: error, version: VERSION_API };
  }
  console.error(err && err.stack ? err.stack : err);
  return {
    ok: false,
    error: { codigo: 'ERROR_INTERNO', mensaje: 'Error interno del servidor. Intenta de nuevo; si continúa, revisa las ejecuciones en Apps Script.' },
    version: VERSION_API
  };
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ===========================================================================
// ACCIONES
// ===========================================================================
function accionPing_() {
  return { version: VERSION_API, hora: new Date().toISOString(), hoja: libro_().getName() };
}

/**
 * Todas las órdenes (más recientes primero), con total_gastado calculado.
 * datos: { incluirEliminadas?: boolean }
 */
function accionListarOrdenes_(datos) {
  const incluirEliminadas = datos.incluirEliminadas === true;
  const gastadoPorOrden = {};
  leerTabla_('gasto_items').forEach(g => {
    gastadoPorOrden[g.orden_id] = (gastadoPorOrden[g.orden_id] || 0) + (g.valor || 0);
  });
  return leerTabla_('ordenes')
    .filter(o => incluirEliminadas || !o.eliminada_en)
    .map(o => Object.assign(limpiar_(o), { total_gastado: gastadoPorOrden[o.id] || 0 }))
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
}

/**
 * Una orden con sus ítems, gastos, abonos y el desglose del precio.
 * datos: { id, incluirEliminadas?: boolean }
 */
function accionObtenerOrden_(datos) {
  const id = idRequerido_(datos.id, 'id');
  const orden = buscarOrden_(id, datos.incluirEliminadas === true);
  const deOrden = t => leerTabla_(t).filter(r => r.orden_id === id).map(limpiar_);
  const items = deOrden('cotizacion_items');
  const gastos = deOrden('gasto_items');
  const abonos = deOrden('abonos').sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
  const costoBase = sumar_(items, 'valor');
  return {
    orden: limpiar_(orden),
    items: items,
    gastos: gastos,
    abonos: abonos,
    desglose: calcularPrecio_(costoBase, orden.porcentaje_indirectos, orden.porcentaje_margen,
      orden.aplica_retefuente, orden.porcentaje_retefuente),
    totales: { gastado: sumar_(gastos, 'valor'), abonado: sumar_(abonos, 'valor') }
  };
}

/**
 * Crea la orden y sus ítems en una sola petición. El precio lo calcula el
 * servidor (fuente única de verdad); los porcentajes en 0 se respetan.
 * datos: {
 *   orden: { cliente, descripcion?, fecha_entrega?, cantidad?, porcentaje_indirectos?,
 *            porcentaje_margen?, aplica_retefuente?, porcentaje_retefuente?, campos_pdf? },
 *   items: [{ componente, valor }]
 * }
 */
function accionCrearCotizacion_(datos) {
  const o = esObjeto_(datos.orden) ? datos.orden : {};
  const cliente = texto_(o.cliente, 'cliente', 200, true);
  const descripcion = texto_(o.descripcion, 'descripcion', 1000, false);
  const fechaEntrega = fecha_(o.fecha_entrega, 'fecha_entrega');
  const cantidad = numero_(o.cantidad, 'cantidad', 1, 1, 10000000);
  const pctInd = numero_(o.porcentaje_indirectos, 'porcentaje_indirectos', DEFECTOS.porcentaje_indirectos, 0, 1000);
  const pctMar = numero_(o.porcentaje_margen, 'porcentaje_margen', DEFECTOS.porcentaje_margen, 0, 1000);
  const aplicaRete = o.aplica_retefuente === true;
  const pctRete = numero_(o.porcentaje_retefuente, 'porcentaje_retefuente', DEFECTOS.porcentaje_retefuente, 0, 100);
  const camposPdf = normalizarCamposPdf_(o.campos_pdf);
  const items = listaValores_(datos.items, 'items', 200).filter(i => i.valor > 0);

  const precio = calcularPrecio_(sumar_(items, 'valor'), pctInd, pctMar, aplicaRete, pctRete);
  const ahora = new Date().toISOString();

  const orden = {
    numero_orden: generarNumeroOrden_(),
    cliente: cliente,
    descripcion: descripcion,
    fecha_entrega: fechaEntrega,
    cantidad: cantidad,
    porcentaje_indirectos: pctInd,
    porcentaje_margen: pctMar,
    aplica_retefuente: aplicaRete,
    porcentaje_retefuente: pctRete,
    precio_sugerido: precio.total,
    campos_pdf: camposPdf,
    estado: 'cotizacion',
    estado_aprobacion: 'pendiente',
    cobrado_real: 0,
    total_abonado: 0,
    created_at: ahora,
    updated_at: ahora,
    eliminada_en: null
  };

  const insercion = insertarFilas_('ordenes', [orden]);
  try {
    const filasItems = items.map(i => ({ orden_id: orden.id, componente: i.componente, valor: i.valor, created_at: ahora }));
    insertarFilas_('cotizacion_items', filasItems);
    return { orden: orden, items: filasItems, desglose: precio };
  } catch (err) {
    // Compensación: sin ítems la orden no sirve; se quita la fila recién agregada.
    hoja_('ordenes').deleteRows(insercion.fila, 1);
    throw err;
  }
}

/**
 * Registra una compra de materiales (varias filas) para una orden.
 * datos: { orden_id, nota?, gastos: [{ componente, valor }] }
 */
function accionRegistrarGastos_(datos) {
  const ordenId = idRequerido_(datos.orden_id, 'orden_id');
  buscarOrden_(ordenId, false);
  const nota = texto_(datos.nota, 'nota', 500, false);
  const gastos = listaValores_(datos.gastos, 'gastos', 200).filter(g => g.valor > 0);
  if (gastos.length === 0) throw errorApi_('DATOS_INVALIDOS', 'Registra al menos un gasto con valor mayor que 0.');
  const ahora = new Date().toISOString();
  const filas = gastos.map(g => ({ orden_id: ordenId, componente: g.componente, valor: g.valor, nota: nota, created_at: ahora }));
  insertarFilas_('gasto_items', filas);
  const totalOrden = sumar_(leerTabla_('gasto_items').filter(g => g.orden_id === ordenId), 'valor');
  return { gastos: filas, total_gastado: totalOrden };
}

/**
 * Agrega un abono y actualiza total_abonado, cobrado_real y estado.
 * Si lo abonado cubre el precio, la orden se cierra. Una orden ya cerrada
 * no se reabre por un abono.
 * datos: { orden_id, valor, nota? }
 */
function accionRegistrarAbono_(datos) {
  const ordenId = idRequerido_(datos.orden_id, 'orden_id');
  const orden = buscarOrden_(ordenId, false);
  const valor = dinero_(datos.valor, 'valor', true);
  if (valor <= 0) throw errorApi_('DATOS_INVALIDOS', 'El valor del abono debe ser mayor que 0.');
  const nota = texto_(datos.nota, 'nota', 500, false);
  const ahora = new Date().toISOString();

  const abono = { orden_id: ordenId, valor: valor, nota: nota, created_at: ahora };
  const insercion = insertarFilas_('abonos', [abono]);
  try {
    const totalAbonado = sumar_(leerTabla_('abonos').filter(a => a.orden_id === ordenId), 'valor');
    let estado;
    if (totalAbonado >= (orden.precio_sugerido || 0)) estado = 'cerrada';
    else estado = orden.estado === 'cerrada' ? 'cerrada' : 'en-proceso';
    const actualizada = actualizarOrden_(orden, { total_abonado: totalAbonado, cobrado_real: totalAbonado, estado: estado });
    return { abono: abono, orden: limpiar_(actualizada) };
  } catch (err) {
    hoja_('abonos').deleteRows(insercion.fila, 1);
    throw err;
  }
}

/**
 * Cierra la orden. cobrado_real: el enviado, si no lo abonado, si no el
 * cobrado previo o el precio sugerido (mismo criterio que la app actual).
 * datos: { id, cobrado_real? }
 */
function accionCerrarOrden_(datos) {
  const id = idRequerido_(datos.id, 'id');
  const orden = buscarOrden_(id, false);
  const totalAbonado = sumar_(leerTabla_('abonos').filter(a => a.orden_id === id), 'valor');
  const totalGastado = sumar_(leerTabla_('gasto_items').filter(g => g.orden_id === id), 'valor');
  const enviado = dinero_(datos.cobrado_real, 'cobrado_real', false);
  const cobrado = enviado !== null ? enviado
    : (totalAbonado > 0 ? totalAbonado : (orden.cobrado_real || orden.precio_sugerido || 0));
  const actualizada = actualizarOrden_(orden, { estado: 'cerrada', cobrado_real: cobrado, total_abonado: totalAbonado });
  const ganancia = cobrado - totalGastado;
  return {
    orden: limpiar_(actualizada),
    resumen: {
      cobrado: cobrado,
      gastado: totalGastado,
      ganancia: ganancia,
      margen_pct: cobrado > 0 ? Math.round(ganancia / cobrado * 1000) / 10 : 0
    }
  };
}

/** datos: { id, estado_aprobacion: 'aprobada' | 'pendiente' } (valor explícito, no alterna). */
function accionCambiarAprobacion_(datos) {
  const id = idRequerido_(datos.id, 'id');
  if (ESTADOS_APROBACION.indexOf(datos.estado_aprobacion) < 0) {
    throw errorApi_('DATOS_INVALIDOS', 'estado_aprobacion debe ser "aprobada" o "pendiente".');
  }
  const orden = buscarOrden_(id, false);
  return { orden: limpiar_(actualizarOrden_(orden, { estado_aprobacion: datos.estado_aprobacion })) };
}

/** Borrado lógico: marca eliminada_en; no borra filas ni hijos. datos: { id } */
function accionEliminarOrden_(datos) {
  const id = idRequerido_(datos.id, 'id');
  const orden = buscarOrden_(id, true);
  if (orden.eliminada_en) return { orden: limpiar_(orden) };
  return { orden: limpiar_(actualizarOrden_(orden, { eliminada_en: new Date().toISOString() })) };
}

/** Saca una orden de la papelera. datos: { id } */
function accionRestaurarOrden_(datos) {
  const id = idRequerido_(datos.id, 'id');
  const orden = buscarOrden_(id, true);
  return { orden: limpiar_(actualizarOrden_(orden, { eliminada_en: null })) };
}

// ===========================================================================
// REGLAS DE NEGOCIO
// ===========================================================================
/**
 * Fórmula de precio (la misma que usa la app hoy). Cada parte se redondea a
 * pesos y el total es la suma de las partes, para que el desglose cuadre.
 * PENDIENTE (PLAN M4): decidir si la retefuente debe ser subtotal / (1 - %).
 */
function calcularPrecio_(costoBase, pctInd, pctMar, aplicaRete, pctRete) {
  const base = Math.round(costoBase || 0);
  const indirectos = Math.round(base * (pctInd || 0) / 100);
  const margen = Math.round((base + indirectos) * (pctMar || 0) / 100);
  const subtotal = base + indirectos + margen;
  const retefuente = aplicaRete ? Math.round(subtotal * (pctRete || 0) / 100) : 0;
  // El precio a cobrar se redondea hacia ARRIBA al mil siguiente.
  const total = Math.ceil((subtotal + retefuente) / 1000) * 1000;
  const redondeo = total - subtotal - retefuente;
  return { costo_base: base, indirectos: indirectos, margen: margen, subtotal: subtotal, retefuente: retefuente, redondeo: redondeo, total: total };
}

/**
 * Consecutivo por día con el formato histórico ORD-AAMMDD-NNN.
 * Se llama dentro del bloqueo; salta números ya usados (p. ej. importados).
 */
function generarNumeroOrden_() {
  const prefijo = 'ORD-' + Utilities.formatDate(new Date(), ZONA, 'yyMMdd') + '-';
  const usados = {};
  let maximo = 0;
  leerTabla_('ordenes').forEach(o => {
    const num = String(o.numero_orden || '');
    usados[num] = true;
    if (num.indexOf(prefijo) === 0) {
      const n = parseInt(num.slice(prefijo.length), 10);
      if (n > maximo) maximo = n;
    }
  });
  let n = maximo;
  let numero;
  do {
    n++;
    numero = prefijo + String(n).padStart(3, '0');
  } while (usados[numero]);
  return numero;
}

function normalizarCamposPdf_(c) {
  if (c == null) return {};
  if (!esObjeto_(c)) throw errorApi_('DATOS_INVALIDOS', 'campos_pdf debe ser un objeto.');
  const claves = ['trabajo', 'tamano', 'tintaInterna', 'tintaCaratula', 'papelCaratula', 'papelInterior', 'acabado', 'pago', 'notas'];
  const r = {};
  claves.forEach(k => { r[k] = texto_(c[k], 'campos_pdf.' + k, 300, false) || ''; });
  if (!r.pago && c.formaPago) r.pago = texto_(c.formaPago, 'campos_pdf.formaPago', 300, false) || '';
  const extras = c.extras == null ? [] : c.extras;
  if (!Array.isArray(extras) || extras.length > 30) throw errorApi_('DATOS_INVALIDOS', 'campos_pdf.extras debe ser una lista de máximo 30 elementos.');
  r.extras = extras
    .filter(esObjeto_)
    .map(e => ({ nombre: texto_(e.nombre, 'extras.nombre', 100, false) || '', valor: texto_(e.valor, 'extras.valor', 300, false) || '' }))
    .filter(e => e.nombre && e.valor);
  return r;
}

function buscarOrden_(id, incluirEliminadas) {
  const orden = leerTabla_('ordenes').filter(o => o.id === id)[0];
  if (!orden || (orden.eliminada_en && !incluirEliminadas)) {
    throw errorApi_('NO_ENCONTRADO', 'No existe la orden ' + id + '.');
  }
  return orden;
}

function actualizarOrden_(orden, cambios) {
  const nueva = Object.assign({}, orden, cambios, { updated_at: new Date().toISOString() });
  escribirFila_('ordenes', orden._fila, nueva);
  return nueva;
}

// ===========================================================================
// VALIDACIÓN DE ENTRADA
// ===========================================================================
function esObjeto_(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function texto_(v, campo, max, requerido) {
  if (v === undefined || v === null) v = '';
  if (typeof v === 'number') v = String(v);
  if (typeof v !== 'string') throw errorApi_('DATOS_INVALIDOS', campo + ' debe ser texto.');
  const t = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  if (requerido && !t) throw errorApi_('DATOS_INVALIDOS', 'Falta ' + campo + '.');
  if (t.length > max) throw errorApi_('DATOS_INVALIDOS', campo + ' supera ' + max + ' caracteres.');
  return t || null;
}

function numero_(v, campo, defecto, min, max) {
  if (v === undefined || v === null || v === '') return defecto;
  const n = Number(v);
  if (!isFinite(n) || n < min || n > max) throw errorApi_('DATOS_INVALIDOS', campo + ' debe ser un número entre ' + min + ' y ' + max + '.');
  return n;
}

function dinero_(v, campo, requerido) {
  if (v === undefined || v === null || v === '') {
    if (requerido) throw errorApi_('DATOS_INVALIDOS', 'Falta ' + campo + '.');
    return null;
  }
  const n = Number(v);
  if (!isFinite(n) || n < 0 || n > 1e12) throw errorApi_('DATOS_INVALIDOS', campo + ' debe ser un valor en pesos entre 0 y 1.000.000.000.000.');
  return Math.round(n);
}

function idRequerido_(v, campo) {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw errorApi_('DATOS_INVALIDOS', campo + ' debe ser un id entero positivo.');
  return n;
}

function fecha_(v, campo) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw errorApi_('DATOS_INVALIDOS', campo + ' debe tener formato AAAA-MM-DD.');
  const p = v.split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  if (d.getUTCFullYear() !== p[0] || d.getUTCMonth() !== p[1] - 1 || d.getUTCDate() !== p[2]) {
    throw errorApi_('DATOS_INVALIDOS', campo + ' no es una fecha válida.');
  }
  return v;
}

/** Lista de { componente, valor } validada. */
function listaValores_(lista, campo, max) {
  if (lista == null) return [];
  if (!Array.isArray(lista)) throw errorApi_('DATOS_INVALIDOS', campo + ' debe ser una lista.');
  if (lista.length > max) throw errorApi_('DATOS_INVALIDOS', campo + ' tiene más de ' + max + ' elementos.');
  return lista.map((x, i) => {
    if (!esObjeto_(x)) throw errorApi_('DATOS_INVALIDOS', campo + '[' + i + '] debe ser un objeto.');
    return {
      componente: texto_(x.componente, campo + '[' + i + '].componente', 200, true),
      valor: dinero_(x.valor, campo + '[' + i + '].valor', false) || 0
    };
  });
}

// ===========================================================================
// ACCESO A LA HOJA DE CÁLCULO
// ===========================================================================
const hojasVerificadas_ = {};

function libro_() {
  const libro = SpreadsheetApp.getActiveSpreadsheet();
  if (!libro) throw errorApi_('NO_CONFIGURADO', 'El script debe estar vinculado a una hoja de cálculo.');
  return libro;
}

function hoja_(nombre) {
  if (hojasVerificadas_[nombre]) return hojasVerificadas_[nombre];
  const hoja = libro_().getSheetByName(nombre);
  if (!hoja) throw errorApi_('NO_CONFIGURADO', 'Falta la hoja "' + nombre + '". Ejecuta setup() en el editor de Apps Script.');
  const cols = ESQUEMA[nombre];
  const encabezado = hoja.getRange(1, 1, 1, cols.length).getValues()[0].map(String);
  if (encabezado.join('|') !== cols.join('|')) {
    throw errorApi_('NO_CONFIGURADO', 'Los encabezados de la hoja "' + nombre + '" no coinciden con el esquema. No reordenes ni renombres columnas; ejecuta setup().');
  }
  hojasVerificadas_[nombre] = hoja;
  return hoja;
}

/** Lee una tabla completa como objetos. Cada objeto trae _fila (fila real en la hoja). */
function leerTabla_(nombre) {
  const hoja = hoja_(nombre);
  const cols = ESQUEMA[nombre];
  const n = hoja.getLastRow() - 1;
  if (n <= 0) return [];
  return hoja.getRange(2, 1, n, cols.length).getValues()
    .map((fila, i) => {
      const o = { _fila: i + 2 };
      cols.forEach((c, j) => { o[c] = deCelda_(c, fila[j]); });
      return o;
    })
    .filter(o => nombre === '_solicitudes' ? o.request_id : o.id !== null);
}

/** Agrega filas al final. Asigna id = máximo + 1 a las que no lo traen. */
function insertarFilas_(nombre, objetos) {
  const hoja = hoja_(nombre);
  const fila = hoja.getLastRow() + 1;
  if (!objetos.length) return { fila: fila, objetos: objetos };
  const cols = ESQUEMA[nombre];
  let siguiente = cols[0] === 'id' ? siguienteId_(hoja) : 0;
  const valores = objetos.map(o => {
    if (cols[0] === 'id' && (o.id === undefined || o.id === null)) o.id = siguiente++;
    return cols.map(c => aCelda_(c, o[c]));
  });
  hoja.getRange(fila, 1, valores.length, cols.length).setValues(valores);
  return { fila: fila, objetos: objetos };
}

function escribirFila_(nombre, fila, objeto) {
  const cols = ESQUEMA[nombre];
  hoja_(nombre).getRange(fila, 1, 1, cols.length).setValues([cols.map(c => aCelda_(c, objeto[c]))]);
}

function siguienteId_(hoja) {
  const n = hoja.getLastRow() - 1;
  if (n <= 0) return 1;
  return hoja.getRange(2, 1, n, 1).getValues().reduce((max, r) => Math.max(max, Number(r[0]) || 0), 0) + 1;
}

/**
 * Valor JS -> celda. Todo texto (incluidas fechas, marcas de tiempo y JSON)
 * se escribe con un apóstrofo inicial: Sheets lo guarda como texto literal,
 * nunca como fórmula (=, +, -, @) ni lo convierte en fecha o número. El
 * apóstrofo no forma parte del valor leído con getValues().
 */
function aCelda_(campo, v) {
  if (v === undefined || v === null || v === '') return '';
  switch (TIPOS[campo] || 'texto') {
    case 'entero':
    case 'dinero': return Math.round(Number(v)) || 0;
    case 'numero': return Number(v) || 0;
    case 'bool':   return v === true || v === 'true';
    case 'json':   return "'" + (typeof v === 'string' ? v : JSON.stringify(v));
    default:       return "'" + String(v);
  }
}

/** Celda -> valor JS. Tolera celdas editadas a mano (fechas convertidas, números como texto). */
function deCelda_(campo, v) {
  if (v === '' || v === null || v === undefined) return null;
  switch (TIPOS[campo] || 'texto') {
    case 'entero':
    case 'dinero': {
      const n = Math.round(Number(v));
      return isFinite(n) ? n : null;
    }
    case 'numero': {
      const n = Number(v);
      return isFinite(n) ? n : null;
    }
    case 'bool':
      return v === true || String(v).toLowerCase() === 'true';
    case 'fecha':
      return v instanceof Date ? Utilities.formatDate(v, ZONA, 'yyyy-MM-dd') : String(v).slice(0, 10);
    case 'marca':
      return v instanceof Date ? v.toISOString() : String(v);
    case 'json':
      try { return JSON.parse(String(v)); } catch (_) { return {}; }
    default:
      return v instanceof Date ? Utilities.formatDate(v, ZONA, 'yyyy-MM-dd') : String(v);
  }
}

function limpiar_(o) {
  const r = Object.assign({}, o);
  delete r._fila;
  return r;
}

function sumar_(lista, campo) {
  return lista.reduce((s, x) => s + (Number(x[campo]) || 0), 0);
}

// ===========================================================================
// IDEMPOTENCIA (request_id)
// ===========================================================================
function buscarSolicitud_(requestId) {
  const hoja = hoja_('_solicitudes');
  if (hoja.getLastRow() < 2) return null;
  const celda = hoja.getRange(2, 1, hoja.getLastRow() - 1, 1)
    .createTextFinder(requestId).matchEntireCell(true).matchCase(true).findNext();
  if (!celda) return null;
  const fila = hoja.getRange(celda.getRow(), 1, 1, ESQUEMA._solicitudes.length).getValues()[0];
  let respuesta;
  try { respuesta = JSON.parse(String(fila[3])); } catch (_) { respuesta = ok_(null); }
  return { accion: String(fila[1]), respuesta: respuesta };
}

function registrarSolicitud_(requestId, accion, respuesta) {
  let texto = JSON.stringify(respuesta);
  if (texto.length > 45000) texto = JSON.stringify(ok_({ nota: 'Respuesta original demasiado grande para guardarla; la operación sí se realizó.' }));
  insertarFilas_('_solicitudes', [{ request_id: requestId, accion: accion, created_at: new Date().toISOString(), respuesta: texto }]);
}

function limpiarSolicitudes_() {
  conBloqueo_(() => {
    const limite = new Date(Date.now() - DIAS_CONSERVAR_SOLICITUDES * 86400000).toISOString();
    const filas = leerTabla_('_solicitudes');
    let viejas = 0;
    while (viejas < filas.length && String(filas[viejas].created_at) < limite) viejas++;
    if (viejas > 0) hoja_('_solicitudes').deleteRows(2, viejas);
  });
}

// ===========================================================================
// CONFIGURACIÓN (ejecutar desde el editor)
// ===========================================================================
/**
 * Crea las hojas y encabezados que falten. Es seguro ejecutarlo varias veces:
 * nunca borra datos. Si una hoja existe con encabezados distintos, se detiene.
 */
function setup() {
  const libro = libro_();
  libro.setSpreadsheetTimeZone(ZONA);
  Object.keys(ESQUEMA).forEach(nombre => prepararHoja_(libro, nombre, ESQUEMA[nombre]));

  ['Hoja 1', 'Hoja1', 'Sheet1'].forEach(n => {
    const h = libro.getSheetByName(n);
    if (h && h.getLastRow() === 0 && libro.getSheets().length > 1) libro.deleteSheet(h);
  });

  instalarRespaldoDiario();

  const tieneClave = !!PropertiesService.getScriptProperties().getProperty(PROP_CLAVE);
  Logger.log('setup() terminado. Hojas listas: ' + Object.keys(ESQUEMA).join(', ') + '.');
  Logger.log(tieneClave
    ? 'La clave de acceso ya está configurada.'
    : 'FALTA la clave de acceso: crea la propiedad ' + PROP_CLAVE + ' o ejecuta generarClaveAcceso().');
}

function prepararHoja_(libro, nombre, cols) {
  let hoja = libro.getSheetByName(nombre);
  if (!hoja) hoja = libro.insertSheet(nombre);

  const ultimaCol = hoja.getLastColumn();
  let actuales = ultimaCol > 0 ? hoja.getRange(1, 1, 1, ultimaCol).getValues()[0].map(v => String(v).trim()) : [];
  while (actuales.length && !actuales[actuales.length - 1]) actuales.pop();

  const esPrefijo = actuales.every((c, i) => c === cols[i]);
  if (!esPrefijo) {
    throw new Error('La hoja "' + nombre + '" tiene encabezados distintos a los esperados: [' + actuales.join(', ') +
      ']. Esperados: [' + cols.join(', ') + ']. Corrígelos a mano; setup() no modifica datos existentes.');
  }
  if (actuales.length < cols.length) {
    hoja.getRange(1, actuales.length + 1, 1, cols.length - actuales.length).setValues([cols.slice(actuales.length)]);
  }
  hoja.getRange(1, 1, 1, cols.length).setFontWeight('bold').setBackground('#e2e8f0');
  hoja.setFrozenRows(1);

  // Formato de visualización para dinero (los valores siguen siendo enteros).
  if (hoja.getMaxRows() < 2) hoja.insertRowsAfter(1, 999);
  cols.forEach((c, i) => {
    if (TIPOS[c] === 'dinero') hoja.getRange(2, i + 1, hoja.getMaxRows() - 1, 1).setNumberFormat('"$"#,##0');
  });

  // Protección "solo advertencia": avisa antes de editar a mano.
  if (hoja.getProtections(SpreadsheetApp.ProtectionType.SHEET).length === 0) {
    hoja.protect()
      .setDescription('Datos de la app: editar a mano solo si sabes lo que haces')
      .setWarningOnly(true);
  }
  if (nombre.charAt(0) === '_') hoja.hideSheet();
}

/**
 * Genera una clave aleatoria y la guarda en Script Properties, solo si no
 * existe. La muestra una vez en el registro de ejecución: cópiala.
 */
function generarClaveAcceso() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(PROP_CLAVE)) {
    Logger.log('Ya existe una clave. Para cambiarla, edítala en Configuración del proyecto > Propiedades de la secuencia de comandos.');
    return;
  }
  const clave = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  props.setProperty(PROP_CLAVE, clave);
  Logger.log('Clave de acceso creada (cópiala y guárdala en un lugar seguro): ' + clave);
}

// ===========================================================================
// RESPALDO DIARIO
// ===========================================================================
/** Instala (o reinstala) el activador diario de respaldoDiario a las 2 a. m. */
function instalarRespaldoDiario() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'respaldoDiario')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('respaldoDiario').timeBased().everyDays(1).atHour(2).inTimezone(ZONA).create();
  Logger.log('Respaldo diario programado (2 a. m., ' + ZONA + ').');
}

/**
 * Copia la hoja de cálculo a la carpeta de respaldos y deja solo las últimas
 * RESPALDOS_A_CONSERVAR copias. También limpia request_id viejos.
 * (La copia incluye el código del script, pero no la implementación web.)
 */
function respaldoDiario() {
  const libro = libro_();
  const carpeta = carpetaRespaldos_();
  const nombre = libro.getName() + ' - respaldo ' + Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd HHmm');
  DriveApp.getFileById(libro.getId()).makeCopy(nombre, carpeta);

  const archivos = [];
  const it = carpeta.getFiles();
  while (it.hasNext()) archivos.push(it.next());
  archivos
    .sort((a, b) => b.getDateCreated().getTime() - a.getDateCreated().getTime())
    .slice(RESPALDOS_A_CONSERVAR)
    .forEach(f => f.setTrashed(true));

  limpiarSolicitudes_();
  Logger.log('Respaldo creado: ' + nombre);
}

function carpetaRespaldos_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(PROP_CARPETA_RESPALDOS);
  if (id) {
    try {
      const c = DriveApp.getFolderById(id);
      if (!c.isTrashed()) return c;
    } catch (_) { /* se crea de nuevo */ }
  }
  const carpeta = DriveApp.createFolder('Respaldos - ' + libro_().getName());
  props.setProperty(PROP_CARPETA_RESPALDOS, carpeta.getId());
  return carpeta;
}

// ===========================================================================
// IMPORTACIÓN DESDE CSV EXPORTADOS DE SUPABASE
// Los CSV se suben a una carpeta de Google Drive (NUNCA al repositorio) cuyo
// id se guarda en la propiedad CARPETA_IMPORTACION_ID. Archivos esperados:
// ordenes*.csv, cotizacion_items*.csv, gasto_items*.csv, abonos*.csv
// (p. ej. "ordenes_rows.csv", como los nombra Supabase).
//
// Es seguro repetirla: hace "upsert" por id (actualiza las filas existentes,
// agrega las nuevas, conserva los ids). Primero valida los 4 archivos y solo
// si todo está bien escribe.
// ===========================================================================
function importarCSVs() {
  return importar_(false);
}

/**
 * Importación final antes de salir a producción: igual que importarCSVs(),
 * y además marca como eliminadas (borrado lógico, reversible) las órdenes que
 * están en la hoja pero ya no en el CSV (borradas en Supabase entre exportaciones).
 */
function importarCSVsFinal() {
  return importar_(true);
}

function importar_(marcarFaltantes) {
  const idCarpeta = PropertiesService.getScriptProperties().getProperty(PROP_CARPETA_IMPORTACION);
  if (!idCarpeta) throw new Error('Falta la propiedad ' + PROP_CARPETA_IMPORTACION + ' con el id de la carpeta de Drive que tiene los CSV.');
  const carpeta = DriveApp.getFolderById(idCarpeta);

  // 1) Leer y validar todo antes de escribir.
  const lotes = {};
  TABLAS_DATOS.forEach(tabla => { lotes[tabla] = leerCsvTabla_(carpeta, tabla); });

  const idsOrdenes = {};
  lotes.ordenes.filas.forEach(o => { idsOrdenes[o.id] = true; });

  // 2) Escribir con bloqueo.
  const reporte = conBloqueo_(() => {
    const r = {};
    TABLAS_DATOS.forEach(tabla => {
      r[tabla] = upsertTabla_(tabla, lotes[tabla].filas, tabla === 'ordenes' && marcarFaltantes);
      r[tabla].archivo = lotes[tabla].archivo;
      r[tabla].columnas_ignoradas = lotes[tabla].ignoradas;
      if (tabla !== 'ordenes') {
        r[tabla].huerfanas = lotes[tabla].filas.filter(f => !idsOrdenes[f.orden_id]).map(f => f.id);
      }
    });
    SpreadsheetApp.flush();
    return r;
  });

  Logger.log('Importación terminada:\n' + JSON.stringify(reporte, null, 2));
  Logger.log('Recuerda borrar los CSV de Drive cuando verifiques los datos.');
  return reporte;
}

function leerCsvTabla_(carpeta, tabla) {
  const patron = new RegExp('^' + tabla + '([ _.\\-(].*)?\\.csv$', 'i');
  const candidatos = [];
  const it = carpeta.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (patron.test(f.getName())) candidatos.push(f);
  }
  if (candidatos.length === 0) throw new Error('No encontré el CSV de "' + tabla + '" en la carpeta de importación.');
  if (candidatos.length > 1) {
    throw new Error('Hay más de un CSV para "' + tabla + '": ' + candidatos.map(f => f.getName()).join(', ') + '. Deja solo el más reciente.');
  }

  const archivo = candidatos[0];
  const texto = archivo.getBlob().getDataAsString('UTF-8').replace(/^\uFEFF/, '');
  const filas = Utilities.parseCsv(texto);
  if (filas.length === 0) throw new Error('El CSV de "' + tabla + '" está vacío (ni siquiera tiene encabezados).');

  const encabezado = filas[0].map(h => String(h).trim().toLowerCase());
  const cols = ESQUEMA[tabla];
  const requeridas = tabla === 'ordenes' ? ['id'] : ['id', 'orden_id'];
  requeridas.forEach(c => {
    if (encabezado.indexOf(c) < 0) throw new Error('El CSV de "' + tabla + '" no tiene la columna "' + c + '".');
  });
  const ignoradas = encabezado.filter(h => h && cols.indexOf(h) < 0);

  const vistos = {};
  const objetos = filas.slice(1)
    .filter(f => f.some(v => String(v).trim() !== ''))
    .map((f, i) => {
      const o = {};
      encabezado.forEach((h, j) => { if (cols.indexOf(h) >= 0) o[h] = normalizarImportado_(h, f[j]); });
      if (!Number.isInteger(o.id) || o.id <= 0) throw new Error(tabla + ': la fila ' + (i + 2) + ' tiene un id inválido.');
      if (vistos[o.id]) throw new Error(tabla + ': el id ' + o.id + ' está repetido en el CSV.');
      vistos[o.id] = true;
      if (tabla !== 'ordenes' && (!Number.isInteger(o.orden_id) || o.orden_id <= 0)) {
        throw new Error(tabla + ': la fila ' + (i + 2) + ' tiene un orden_id inválido.');
      }
      return o;
    });

  return { archivo: archivo.getName(), filas: objetos, ignoradas: ignoradas };
}

/** Convierte un valor de CSV de Supabase al tipo del esquema. */
function normalizarImportado_(campo, crudo) {
  const s = crudo === undefined || crudo === null ? '' : String(crudo).trim();
  if (s === '' || s.toUpperCase() === 'NULL') return null;
  switch (TIPOS[campo] || 'texto') {
    case 'entero':
    case 'dinero': {
      const n = Math.round(Number(s));
      return isFinite(n) ? n : null;
    }
    case 'numero': {
      const n = Number(s);
      return isFinite(n) ? n : null;
    }
    case 'bool':
      return ['true', 't', '1', 'yes', 'si', 'sí'].indexOf(s.toLowerCase()) >= 0;
    case 'fecha':
      return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
    case 'marca':
      return normalizarMarca_(s);
    case 'json':
      try { return JSON.parse(s); } catch (_) { return s; }
    default:
      return s;
  }
}

/**
 * Marca de tiempo de un CSV de Supabase -> ISO en UTC.
 *   "2026-01-05 14:22:31.123456+00" -> "2026-01-05T14:22:31.123Z"  (con offset: se respeta)
 *   "2026-01-05 14:22:31.123456"    -> "2026-01-05T14:22:31.123Z"  (sin offset: ya es UTC)
 * Las columnas "timestamp without time zone" llenadas con now() se exportan
 * en UTC sin offset. Sin el "Z", new Date() las leería en la zona del script
 * (America/Bogota) y las correría 5 horas. Un valor solo con fecha
 * ("2026-01-05") se toma como medianoche UTC.
 */
function normalizarMarca_(s) {
  let t = s.trim().replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1');
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) t += 'T00:00:00';
  const m = t.match(/(Z|[+-]\d{2}(?::?\d{2})?)$/i);
  if (m && t.indexOf('T') > 0) {
    if (m[1].toUpperCase() !== 'Z') {
      // "+00" -> "+00:00", "+0530" -> "+05:30"
      const o = m[1].replace(':', '');
      t = t.slice(0, t.length - m[1].length) + o.slice(0, 3) + ':' + (o.slice(3) || '00');
    }
  } else {
    t += 'Z';
  }
  const d = new Date(t);
  return isNaN(d.getTime()) ? s : d.toISOString();
}

/**
 * Upsert por id en memoria y escritura en un solo setValues.
 * Las columnas que el CSV no trae (p. ej. eliminada_en) se conservan.
 */
function upsertTabla_(tabla, filasCsv, marcarFaltantes) {
  const hoja = hoja_(tabla);
  const cols = ESQUEMA[tabla];
  const existentes = leerTabla_(tabla);
  const porId = {};
  existentes.forEach((o, i) => { porId[o.id] = i; });

  const resultado = existentes.map(limpiar_);
  let insertadas = 0, actualizadas = 0;
  const enCsv = {};
  const ahora = new Date().toISOString();

  filasCsv.forEach(f => {
    enCsv[f.id] = true;
    if (porId[f.id] !== undefined) {
      resultado[porId[f.id]] = Object.assign({}, resultado[porId[f.id]], f);
      actualizadas++;
    } else {
      resultado.push(Object.assign({}, f));
      insertadas++;
    }
  });

  const faltantes = existentes.filter(o => !enCsv[o.id]).map(o => o.id);
  let marcadas = 0;
  if (marcarFaltantes) {
    resultado.forEach(o => {
      if (!enCsv[o.id] && !o.eliminada_en) { o.eliminada_en = ahora; marcadas++; }
    });
  }
  if (tabla === 'ordenes') {
    resultado.forEach(o => {
      if (enCsv[o.id] && !o.updated_at) o.updated_at = o.created_at || ahora;
      if (o.campos_pdf && typeof o.campos_pdf === 'object' && !o.campos_pdf.pago && o.campos_pdf.formaPago) {
        o.campos_pdf.pago = o.campos_pdf.formaPago;
      }
    });
  }

  resultado.sort((a, b) => a.id - b.id);
  if (resultado.length > 0) {
    hoja.getRange(2, 1, resultado.length, cols.length).setValues(resultado.map(o => cols.map(c => aCelda_(c, o[c]))));
  }
  return {
    filas_csv: filasCsv.length,
    insertadas: insertadas,
    actualizadas: actualizadas,
    en_hoja_pero_no_en_csv: faltantes,
    marcadas_como_eliminadas: marcadas
  };
}

// ===========================================================================
// DATOS DE PRUEBA (solo en hojas cuyo nombre contiene "PRUEBA")
// ===========================================================================
function cargarDatosDePrueba() {
  const nombre = libro_().getName();
  if (!/PRUEBA/i.test(nombre)) {
    throw new Error('Por seguridad, cargarDatosDePrueba() solo funciona si el nombre de la hoja de cálculo contiene "PRUEBA". Nombre actual: ' + nombre);
  }
  conBloqueo_(() => {
    const ejemplos = [
      { cliente: 'Papelería El Lápiz (FICTICIO)', descripcion: '1000 volantes carta', cantidad: 1000, fecha: 5,
        items: [['Diseño', 50000], ['Papel interior', 80000], ['Impresión digital', 120000]] },
      { cliente: 'Colegio San Ejemplo (FICTICIO)', descripcion: '200 cuadernos 80 hojas', cantidad: 200, fecha: 12, rete: true,
        items: [['CTP', 90000], ['Papel carátula', 150000], ['Papel interior', 400000], ['Impresión litográfica', 300000], ['Argollado', 100000]] },
      { cliente: '=HYPERLINK("http://ejemplo.invalid","prueba de inyección")', descripcion: '+1+1 debe verse como texto', cantidad: 1, fecha: -2,
        items: [['Fletes', 20000]] }
    ];
    ejemplos.forEach((e, i) => {
      const fecha = Utilities.formatDate(new Date(Date.now() + e.fecha * 86400000), ZONA, 'yyyy-MM-dd');
      const r = accionCrearCotizacion_({
        orden: {
          cliente: e.cliente, descripcion: e.descripcion, cantidad: e.cantidad, fecha_entrega: fecha,
          aplica_retefuente: !!e.rete,
          campos_pdf: { trabajo: e.descripcion, pago: '50% al contratar y 50% contra entrega.' }
        },
        items: e.items.map(x => ({ componente: x[0], valor: x[1] }))
      });
      if (i === 0) {
        accionRegistrarGastos_({ orden_id: r.orden.id, nota: 'Compra de prueba', gastos: [{ componente: 'Papel interior', valor: 75000 }] });
        accionRegistrarAbono_({ orden_id: r.orden.id, valor: Math.round(r.orden.precio_sugerido / 2), nota: 'Anticipo de prueba' });
      }
    });
  });
  Logger.log('Datos de prueba cargados.');
}
