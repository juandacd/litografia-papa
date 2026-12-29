// =============================================
// CLIENTE DE LA API (Google Apps Script)
// =============================================
const CLAVE_GUARDADA = 'litografia_clave';
const ESPERA_LECTURA_MS = 45000;
const ESPERA_ESCRITURA_MS = 60000; // el servidor puede esperar 20 s por el bloqueo
const PAUSA_REINTENTO_MS = 1500;

/**
 * incierto: true => no sabemos si el servidor alcanzó a procesar la petición
 * (se cayó la red, se agotó el tiempo...).
 */
class ErrorApi extends Error {
  constructor(codigo, mensaje, incierto = false) {
    super(mensaje);
    this.codigo = codigo;
    this.incierto = incierto;
  }
}

function claveActual() {
  return localStorage.getItem(CLAVE_GUARDADA) || '';
}

function guardarClave(clave) {
  localStorage.setItem(CLAVE_GUARDADA, clave);
}

function borrarClave() {
  localStorage.removeItem(CLAVE_GUARDADA);
}

/** Lo define app.js: qué hacer cuando el servidor rechaza la clave guardada. */
let alRechazarClave = () => {};

async function enviarPeticion(cuerpo, esperaMs) {
  const control = new AbortController();
  const reloj = setTimeout(() => control.abort(), esperaMs);
  let texto;
  try {
    // Un cuerpo de tipo string se envía como text/plain: así no hay preflight CORS.
    const respuesta = await fetch(URL_API, {
      method: 'POST',
      body: JSON.stringify(cuerpo),
      credentials: 'omit',
      cache: 'no-store',
      signal: control.signal
    });
    texto = await respuesta.text();
  } catch (_) {
    if (control.signal.aborted) {
      throw new ErrorApi('TIEMPO_AGOTADO', 'El servidor tardó demasiado en responder.', true);
    }
    throw new ErrorApi('RED', 'No hay conexión con el servidor. Revise el internet.', true);
  } finally {
    clearTimeout(reloj);
  }

  let r;
  try {
    r = JSON.parse(texto);
  } catch (_) { /* Google devolvió una página HTML de error */ }
  if (!r || typeof r.ok !== 'boolean') {
    throw new ErrorApi('RESPUESTA_INVALIDA', 'El servidor respondió algo inesperado.', true);
  }
  if (!r.ok) {
    const e = r.error || {};
    throw new ErrorApi(e.codigo || 'DESCONOCIDO', e.mensaje || 'Error desconocido del servidor.', e.codigo === 'ERROR_INTERNO');
  }
  return r;
}

/** Envía con la clave guardada y reintenta una vez si falla la red o está ocupado. */
async function enviarConClave(cuerpo, esperaMs) {
  const clave = claveActual();
  const completo = { ...cuerpo, clave };
  try {
    try {
      return await enviarPeticion(completo, esperaMs);
    } catch (e) {
      if (e.codigo !== 'RED' && e.codigo !== 'OCUPADO') throw e;
      await new Promise(listo => setTimeout(listo, PAUSA_REINTENTO_MS));
      try {
        return await enviarPeticion(completo, esperaMs);
      } catch (e2) {
        e2.incierto = e2.incierto || e.incierto;
        throw e2;
      }
    }
  } catch (e) {
    if (e.codigo === 'CLAVE_INVALIDA' && clave === claveActual()) alRechazarClave();
    throw e;
  }
}

/** Comprueba una clave sin guardarla. Lanza ErrorApi si no sirve. */
async function probarClave(clave) {
  await enviarPeticion({ accion: 'ping', clave }, ESPERA_LECTURA_MS);
}

async function leerApi(accion, datos = {}) {
  return (await enviarConClave({ accion, datos }, ESPERA_LECTURA_MS)).data;
}

// Escrituras cuyo resultado no se conoce: operación -> { firma, requestId }.
// Al repetir la MISMA operación se envía el mismo request_id, y el servidor
// devuelve lo que ya guardó en lugar de duplicarlo.
const escriturasInciertas = new Map();

const claveOperacion = (accion, datos) => `${accion}:${datos.id || datos.orden_id || ''}`;

/** true si un intento anterior quedó en duda y ahora se quiere guardar algo diferente. */
function hayIntentoDistinto(accion, datos) {
  const previa = escriturasInciertas.get(claveOperacion(accion, datos));
  return !!previa && previa.firma !== JSON.stringify(datos);
}

/** Devuelve { data, yaEstaba }. yaEstaba: la había guardado un intento anterior. */
async function escribirApi(accion, datos) {
  const operacion = claveOperacion(accion, datos);
  const firma = JSON.stringify(datos);
  const previa = escriturasInciertas.get(operacion);
  const esRepeticion = !!previa && previa.firma === firma;

  const requestId = esRepeticion ? previa.requestId : crypto.randomUUID();
  try {
    const r = await enviarConClave({ accion, datos, request_id: requestId }, ESPERA_ESCRITURA_MS);
    escriturasInciertas.delete(operacion);
    return { data: r.data || {}, yaEstaba: esRepeticion && r.repetida === true };
  } catch (e) {
    if (e.incierto) {
      escriturasInciertas.set(operacion, { firma, requestId });
      e.message += '\n\nNo sabemos si alcanzó a guardarse. Intente otra vez sin cambiar los datos: no se va a duplicar.';
    }
    throw e;
  }
}
