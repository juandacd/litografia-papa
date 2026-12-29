// =============================================
// COMPONENTES DE LITOGRAFÍA
// =============================================
const COMPONENTES = [
  'Diseño',
  'CTP',
  'Papel carátula',
  'Papel interior',
  'Impresión litográfica',
  'Impresión digital',
  'Numeración',
  'Acabado',
  'Troquel',
  'Troquelado',
  'Laminado',
  'Cortes y ref.',
  'Sanduchado',
  'Argollado',
  'Levantado',
  'Plegado',
  'Estampado',
  'Instalación',
  'Fletes'
];

// Los mismos valores por defecto que DEFECTOS en apps-script/Code.gs
const PORCENTAJES_DEFECTO = { indirectos: 12, margen: 30, retefuente: 6 };

// =============================================
// UTILIDADES
// =============================================
/** Todo dato que venga del servidor o del usuario pasa por aquí antes de ir a innerHTML. */
function escapeHtml(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function formatPesos(valor) {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    minimumFractionDigits: 0
  }).format(valor || 0);
}

/** Date -> 'AAAA-MM-DD' en hora local (toISOString daría la fecha en UTC). */
function fechaLocalISO(fecha) {
  const mes = String(fecha.getMonth() + 1).padStart(2, '0');
  const dia = String(fecha.getDate()).padStart(2, '0');
  return `${fecha.getFullYear()}-${mes}-${dia}`;
}

/** 'AAAA-MM-DD' -> Date a medianoche local (new Date(texto) la leería en UTC). */
function parseFechaLocal(texto) {
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto || '');
  return partes ? new Date(+partes[1], partes[2] - 1, +partes[3]) : null;
}

function formatFecha(texto) {
  const fecha = parseFechaLocal(texto);
  return fecha
    ? fecha.toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' })
    : (texto || '');
}

/**
 * Copia EXACTA de calcularPrecio_ en apps-script/Code.gs. El precio que vale
 * es el del servidor; esta es la vista previa. Si cambia una, cambia la otra.
 */
function calcularPrecio(costoBase, pctInd, pctMar, aplicaRete, pctRete) {
  const base = Math.round(costoBase || 0);
  const indirectos = Math.round(base * (pctInd || 0) / 100);
  const margen = Math.round((base + indirectos) * (pctMar || 0) / 100);
  const subtotal = base + indirectos + margen;
  const retefuente = aplicaRete ? Math.round(subtotal * (pctRete || 0) / 100) : 0;
  return { costo_base: base, indirectos, margen, subtotal, retefuente, total: subtotal + retefuente };
}

// =============================================
// CAMPOS DE DINERO Y ERRORES JUNTO AL CAMPO
// =============================================
const formatMiles = numero => Number(numero).toLocaleString('es-CO', { maximumFractionDigits: 0, useGrouping: 'always' });

/** "1.500.000" -> 1500000. Lo que vaya después de una coma (centavos) se ignora. */
function leerMiles(texto) {
  return Number(String(texto).split(',')[0].replace(/\D/g, '').slice(0, 12)) || 0;
}

/** Los campos con data-miles se formatean mientras se escribe, sin mover el cursor. */
document.addEventListener('input', e => {
  const campo = e.target;
  if (!('miles' in campo.dataset)) return;
  let porContar = campo.value.slice(campo.selectionStart).replace(/\D/g, '').length;
  const numero = leerMiles(campo.value);
  campo.value = numero ? formatMiles(numero) : '';
  let posicion = campo.value.length;
  while (porContar > 0 && posicion > 0) {
    posicion--;
    if (/\d/.test(campo.value[posicion])) porContar--;
  }
  campo.setSelectionRange(posicion, posicion);
}, true);

function htmlPlata(id, valor, etiqueta, atributos = '') {
  return `<div class="plata"><input class="campo" id="${id}" data-miles inputmode="numeric" autocomplete="off"
    placeholder="0" value="${valor ? formatMiles(valor) : ''}" aria-label="${escapeHtml(etiqueta)}" ${atributos} /></div>`;
}

/** Muestra el error debajo del campo y lleva al usuario hasta él. */
function marcarError(campo, texto) {
  quitarError(campo);
  campo.classList.add('mal');
  (campo.closest('.plata') || campo).insertAdjacentHTML('afterend', `<p class="error" role="alert">${escapeHtml(texto)}</p>`);
  const seccion = campo.closest('details');
  if (seccion) seccion.open = true;
}

function quitarError(campo) {
  if (!campo.classList.contains('mal')) return;
  campo.classList.remove('mal');
  const mensaje = (campo.closest('.plata') || campo).nextElementSibling;
  if (mensaje && mensaje.classList.contains('error')) mensaje.remove();
}

document.addEventListener('input', e => quitarError(e.target));

// =============================================
// PANTALLAS Y ESTADO
// =============================================
let ordenActualId = null; // orden abierta
let ordenActual = null;   // sus datos (respuesta de obtenerOrden), o null si no están cargados
let ordenesDashboard = [];
const seccionesAbiertas = new Set(); // secciones desplegadas del detalle

// Cambia con cada navegación: una respuesta que llega cuando el usuario ya
// está en otra pantalla se descarta.
let vista = 0;

function activarPantalla(nombre) {
  vista++;
  document.querySelectorAll('.pantalla').forEach(p => p.classList.remove('activa'));
  document.getElementById(`pantalla-${nombre}`).classList.add('activa');
  window.scrollTo(0, 0);
}

/** Pinta la pantalla en la que está el usuario según el historial (navegacion.js). */
function pintarRuta() {
  const { pantalla, id } = actual;
  // Solo se reutilizan los datos de la orden al volver a ella desde el formulario.
  if (pantalla === 'inicio' || pantalla === 'dashboard') ordenActual = null;
  if (!claveActual()) { pedirClave(); return; }

  if (pantalla === 'nueva') {
    activarPantalla('nueva');
    inicializarFormulario();
  } else if (pantalla === 'detalle') {
    if (ordenActual && ordenActualId === id) {
      activarPantalla('detalle');
      pintarDetalle();
    } else {
      cargarDetalle(id);
    }
  } else if (pantalla === 'dashboard') {
    activarPantalla('dashboard');
    cargarDashboard();
  } else {
    activarPantalla('inicio');
    cargarOrdenes();
  }
}

/**
 * Pide datos y los pinta en el contenedor. Mientras tanto muestra "Cargando…"
 * en lugar de lo que hubiera antes; si falla, el error y un botón para reintentar.
 */
async function cargarEn(contenedor, pedir, pintar) {
  const miVista = vista;
  contenedor.innerHTML = '<p class="cargando"><span class="girador"></span> Cargando…</p>';
  try {
    const datos = await pedir();
    if (miVista === vista) pintar(datos);
  } catch (e) {
    if (miVista !== vista) return;
    console.error(e);
    contenedor.innerHTML = `
      <p class="cargando">⚠️ No se pudo cargar.<br>${escapeHtml(e.message)}</p>
      <button class="btn">🔄 Reintentar</button>
    `;
    contenedor.querySelector('button').onclick = () => cargarEn(contenedor, pedir, pintar);
  }
}

// =============================================
// GUARDAR: BLOQUEO DE PANTALLA Y ERRORES
// =============================================
let ocupado = false;

function marcarOcupado(valor, texto = '') {
  ocupado = valor;
  document.getElementById('app').inert = valor; // desactiva todos los botones y campos
  document.getElementById('ocupado-texto').textContent = texto;
  document.getElementById('ocupado').classList.toggle('activo', valor);
}

window.addEventListener('beforeunload', e => { if (ocupado) e.preventDefault(); });

/**
 * Ejecuta una escritura con la pantalla bloqueada. Devuelve la respuesta, o
 * null si falló (el error ya se mostró y el formulario queda como estaba).
 */
async function guardar(accion, datos, texto = 'Guardando…') {
  if (ocupado) return null;
  if (hayIntentoDistinto(accion, datos)) {
    const seguir = await preguntar({
      titulo: 'Puede quedar repetido',
      texto: 'El intento anterior falló y no sabemos si alcanzó a guardarse. Ahora los datos son distintos.',
      si: 'Guardar de todas formas',
      no: 'No guardar',
      peligro: true
    });
    if (!seguir || ocupado) return null;
  }

  let resultado = null;
  let error = null;
  marcarOcupado(true, texto);
  try {
    resultado = await escribirApi(accion, datos);
  } catch (e) {
    error = e;
  } finally {
    marcarOcupado(false);
  }
  if (error) {
    console.error(error);
    // Con la clave rechazada ya se está mostrando la pantalla de la clave.
    if (error.codigo !== 'CLAVE_INVALIDA') mostrarMensaje('No se pudo guardar', error.message);
    return null;
  }
  return resultado;
}

function avisarGuardado(resultado, mensaje) {
  avisar(resultado.yaEstaba
    ? 'Ya había quedado guardado en el intento anterior. No se duplicó.'
    : mensaje);
}

// =============================================
// PANTALLA: CLAVE DE ACCESO
// =============================================
/** Se muestra encima de donde esté el usuario, sin borrar lo que tenía escrito. */
function pedirClave(mensaje = '') {
  document.getElementById('clave').value = '';
  document.getElementById('clave-error').textContent = mensaje;
  document.body.classList.add('pidiendo-clave');
  document.getElementById('pantallas').inert = false;
  activarPantalla('clave');
}

alRechazarClave = () => {
  borrarClave();
  pedirClave('La clave guardada ya no es válida. Escríbala de nuevo.');
};

async function entrar(evento) {
  evento.preventDefault();
  if (ocupado) return;
  const campo = document.getElementById('clave');
  const error = document.getElementById('clave-error');
  const clave = campo.value.trim();
  if (!clave) { error.textContent = 'Escriba la clave de acceso.'; return; }

  error.textContent = '';
  marcarOcupado(true, 'Verificando la clave…');
  try {
    await probarClave(clave);
    guardarClave(clave);
  } catch (e) {
    error.textContent = e.codigo === 'CLAVE_INVALIDA' ? 'Clave incorrecta. Inténtelo de nuevo.' : e.message;
    return;
  } finally {
    marcarOcupado(false);
  }

  campo.value = '';
  document.body.classList.remove('pidiendo-clave');
  soloLaDeEncima();
  // Si estaba escribiendo algo, vuelve a ello tal como estaba.
  if (hojas.length || cotizacionTocada) activarPantalla(actual.pantalla);
  else pintarRuta();
}

async function cerrarSesion() {
  const salir = await preguntar({
    titulo: '¿Cerrar sesión en este celular?',
    texto: 'Para volver a entrar tendrá que escribir la clave de acceso.',
    si: 'Cerrar sesión',
    peligro: true
  });
  if (!salir) return;
  borrarClave();
  location.reload(); // borra también los datos que estaban en pantalla
}

// =============================================
// FILAS DE CONCEPTO + VALOR (cotización y gastos)
// =============================================
function pintarComponentes(contenedor, alCambiar) {
  contenedor.innerHTML = '';
  COMPONENTES.forEach(comp => {
    const fila = document.createElement('div');
    fila.className = 'componente-fila';
    fila.dataset.componente = comp;
    fila.innerHTML = `
      <label>${escapeHtml(comp)}</label>
      <input type="number" class="valor" placeholder="$0" min="0" />
    `;
    fila.querySelector('.valor').addEventListener('input', alCambiar);
    contenedor.appendChild(fila);
  });
}

function agregarFilaLibre(contenedor, alCambiar) {
  const fila = document.createElement('div');
  fila.className = 'componente-fila';
  fila.innerHTML = `
    <input type="text" class="nombre" placeholder="Concepto" maxlength="200" style="flex:1;text-align:left;margin-right:8px" />
    <input type="number" class="valor" placeholder="$0" min="0" style="width:110px" />
    <button type="button" class="btn-quitar">✕</button>
  `;
  fila.querySelector('.valor').addEventListener('input', alCambiar);
  fila.querySelector('.btn-quitar').addEventListener('click', () => { fila.remove(); alCambiar(); });
  contenedor.appendChild(fila);
}

/** Conceptos con valor, en pesos enteros igual que los guarda el servidor. */
function leerConceptos(...contenedores) {
  return contenedores
    .flatMap(id => [...document.querySelectorAll(`#${id} .componente-fila`)])
    .map(fila => {
      const campo = fila.querySelector('.valor');
      return {
        componente: fila.dataset.componente || fila.querySelector('.nombre').value.trim(),
        valor: Math.round(Number(campo.value)) || 0,
        ilegible: campo.validity.badInput
      };
    })
    .filter(c => c.valor !== 0 || c.ilegible);
}

/** Mensaje de error, o '' si todo está bien. */
function revisarConceptos(conceptos) {
  for (const c of conceptos) {
    const nombre = c.componente || 'un concepto';
    if (c.ilegible) return `El valor de ${nombre} no es un número. Escríbelo sin puntos ni comas.`;
    if (c.valor < 0) return `El valor de ${nombre} no puede ser negativo.`;
    if (!c.componente) return `Escribe el nombre del concepto de ${formatPesos(c.valor)}, o quítalo.`;
  }
  return '';
}

const soloDatos = conceptos => conceptos.map(({ componente, valor }) => ({ componente, valor }));

/** Devuelve todos los campos de una pantalla a su valor inicial del HTML. */
function resetearCampos(idPantalla) {
  document.querySelectorAll(`#${idPantalla} input`).forEach(campo => {
    if (campo.type === 'checkbox') campo.checked = campo.defaultChecked;
    else campo.value = campo.defaultValue;
  });
}

// =============================================
// PANTALLA: NUEVA COTIZACIÓN
// =============================================
let cotizacionTocada = false; // hay algo escrito sin guardar

function inicializarFormulario() {
  document.getElementById('pantalla-nueva').oninput = () => { cotizacionTocada = true; };
  document.getElementById('otros-lista').innerHTML = '';
  document.getElementById('campos-extra-pdf').innerHTML = '';
  pintarComponentes(document.getElementById('componentes-lista'), calcularTotal);
  resetearCampos('pantalla-nueva');
  calcularTotal();
  cotizacionTocada = false;
}

function agregarOtro() {
  agregarFilaLibre(document.getElementById('otros-lista'), calcularTotal);
}

function agregarCampoPDF() {
  const fila = document.createElement('div');
  fila.className = 'componente-fila';
  fila.innerHTML = `
    <input type="text" placeholder="Nombre del campo" maxlength="100" style="flex:1;text-align:left;margin-right:8px" />
    <input type="text" placeholder="Valor" maxlength="300" style="flex:1;text-align:left;margin-right:8px" />
    <button type="button" class="btn-quitar">✕</button>
  `;
  fila.querySelector('.btn-quitar').addEventListener('click', () => fila.remove());
  document.getElementById('campos-extra-pdf').appendChild(fila);
}

function recopilarCamposPDF() {
  const texto = id => document.getElementById(id).value.trim();
  const campos = {
    trabajo: texto('pdf-trabajo'),
    tamano: texto('pdf-tamano'),
    tintaInterna: texto('pdf-tinta-interna'),
    tintaCaratula: texto('pdf-tinta-caratula'),
    papelCaratula: texto('pdf-papel-caratula'),
    papelInterior: texto('pdf-papel-interior'),
    acabado: texto('pdf-acabado'),
    pago: texto('pdf-pago'),
    extras: []
  };
  document.querySelectorAll('#campos-extra-pdf .componente-fila').forEach(fila => {
    const [nombre, valor] = [...fila.querySelectorAll('input')].map(i => i.value.trim());
    if (nombre && valor) campos.extras.push({ nombre, valor });
  });
  return campos;
}

/** Número de un campo; vacío = valor por defecto. El 0 es un valor válido. */
function leerNumero(id, defecto) {
  const valor = document.getElementById(id).value;
  return valor === '' ? defecto : Number(valor);
}

/** Lo que afecta el precio. Lo usan la vista previa y el guardado, para que siempre coincidan. */
function leerDatosPrecio() {
  return {
    items: leerConceptos('componentes-lista', 'otros-lista'),
    cantidad: leerNumero('cantidad', 1),
    pctIndirectos: leerNumero('pct-indirectos', PORCENTAJES_DEFECTO.indirectos),
    pctMargen: leerNumero('pct-margen', PORCENTAJES_DEFECTO.margen),
    aplicaRete: document.getElementById('aplica-rete').checked,
    pctRete: leerNumero('pct-rete', PORCENTAJES_DEFECTO.retefuente)
  };
}

function calcularTotal() {
  const d = leerDatosPrecio();
  const base = d.items.reduce((suma, i) => suma + i.valor, 0);
  const precio = calcularPrecio(base, d.pctIndirectos, d.pctMargen, d.aplicaRete, d.pctRete);

  document.getElementById('fila-rete').style.display = d.aplicaRete ? 'flex' : 'none';
  document.getElementById('fila-res-rete').style.display = d.aplicaRete ? 'flex' : 'none';

  document.getElementById('res-costo-base').textContent = formatPesos(precio.costo_base);
  document.getElementById('res-indirectos').textContent = `+${formatPesos(precio.indirectos)}`;
  document.getElementById('res-margen').textContent = `+${formatPesos(precio.margen)}`;
  document.getElementById('res-rete').textContent = `+${formatPesos(precio.retefuente)}`;
  document.getElementById('res-total').textContent = formatPesos(precio.total);
  document.getElementById('res-unitario').textContent = formatPesos(d.cantidad > 0 ? precio.total / d.cantidad : 0);
}

function revisarNumeros(ids) {
  for (const [id, nombre, min, max] of ids) {
    const campo = document.getElementById(id);
    if (campo.validity.badInput) return `${nombre} no es un número válido.`;
    if (campo.value !== '' && (Number(campo.value) < min || Number(campo.value) > max)) {
      return `${nombre} debe estar entre ${min} y ${max}.`;
    }
  }
  return '';
}

async function guardarCotizacion() {
  const cliente = document.getElementById('cliente').value.trim();
  if (!cliente) { mostrarMensaje('Falta un dato', 'Escriba el nombre del cliente.'); return; }

  const d = leerDatosPrecio();
  const problema = revisarConceptos(d.items) || revisarNumeros([
    ['cantidad', 'La cantidad', 1, 10000000],
    ['pct-indirectos', 'El porcentaje de indirectos', 0, 1000],
    ['pct-margen', 'El margen', 0, 1000],
    ...(d.aplicaRete ? [['pct-rete', 'La retefuente', 0, 100]] : [])
  ]);
  if (problema) { mostrarMensaje('Revise la cotización', problema); return; }

  const resultado = await guardar('crearCotizacion', {
    orden: {
      cliente,
      descripcion: document.getElementById('descripcion').value.trim(),
      fecha_entrega: document.getElementById('fecha-entrega').value || null,
      cantidad: d.cantidad,
      porcentaje_indirectos: d.pctIndirectos,
      porcentaje_margen: d.pctMargen,
      aplica_retefuente: d.aplicaRete,
      porcentaje_retefuente: d.aplicaRete ? d.pctRete : null,
      campos_pdf: recopilarCamposPDF()
    },
    items: soloDatos(d.items)
  }, 'Guardando cotización…');
  if (!resultado) return;

  cotizacionTocada = false;
  const { orden } = resultado.data;
  if (orden) navegar('detalle', orden.id, { reemplazar: true });
  else irAInicio();
  avisarGuardado(resultado, 'Cotización guardada. Ya la puede enviar.');
}

// =============================================
// PANTALLA: LISTA DE ÓRDENES
// =============================================
function cargarOrdenes() {
  const contenedor = document.getElementById('lista-ordenes');
  cargarEn(contenedor, () => leerApi('listarOrdenes'), ordenes => {
    if (ordenes.length === 0) {
      contenedor.innerHTML = '<p class="cargando">No hay órdenes aún. ¡Cree la primera!</p>';
      return;
    }
    contenedor.innerHTML = '';
    ordenes.forEach(orden => {
      const tarjeta = document.createElement('button');
      tarjeta.className = 'tarjeta';
      tarjeta.onclick = () => navegar('detalle', orden.id);
      tarjeta.innerHTML = `
        <div class="chico suave">${escapeHtml(orden.numero_orden)}</div>
        <div class="cliente">${escapeHtml(orden.cliente)}</div>
        <div>${escapeHtml(orden.descripcion)}</div>
        <div class="pie-tarjeta">
          <span class="chico">${orden.fecha_entrega ? '📅 ' + escapeHtml(formatFecha(orden.fecha_entrega)) : ''}</span>
          <span class="badge ${escapeHtml(orden.estado)}">${escapeHtml(orden.estado)}</span>
        </div>
      `;
      contenedor.appendChild(tarjeta);
    });
  });
}

// =============================================
// PANTALLA: DETALLE DE ORDEN
// =============================================
/** Olvida la orden anterior y carga esta desde el servidor. */
function cargarDetalle(ordenId) {
  if (ordenId !== ordenActualId) seccionesAbiertas.clear();
  ordenActualId = ordenId;
  ordenActual = null;
  activarPantalla('detalle');
  document.getElementById('detalle-titulo').textContent = 'Orden';
  cargarEn(
    document.getElementById('detalle-contenido'),
    () => leerApi('obtenerOrden', { id: ordenId }),
    datos => { ordenActual = datos; pintarDetalle(); }
  );
}

function htmlLinea(etiqueta, valor, clase = '') {
  return `<div class="linea ${clase}"><span>${escapeHtml(etiqueta)}</span><span>${escapeHtml(valor)}</span></div>`;
}

/** El contenido llega ya escapado; el título y el resumen se escapan aquí. */
function htmlSeccion(clave, titulo, resumen, contenido, abierta) {
  return `
    <details class="seccion" data-seccion="${clave}" ${abierta ? 'open' : ''}>
      <summary><span>${escapeHtml(titulo)}<small data-resumen="${clave}">${escapeHtml(resumen)}</small></span></summary>
      <div class="cuerpo">${contenido}</div>
    </details>`;
}

/** Recuerda qué secciones están abiertas para cuando se vuelva a pintar. */
function recordarSecciones(contenedor, abiertas) {
  contenedor.querySelectorAll('details').forEach(d => {
    d.addEventListener('toggle', () => {
      if (d.open) abiertas.add(d.dataset.seccion);
      else abiertas.delete(d.dataset.seccion);
    });
  });
}

function pintarDetalle() {
  const { orden, items, abonos, desglose, totales } = ordenActual;
  const precio = orden.precio_sugerido || 0;
  const cerrada = orden.estado === 'cerrada';
  const aprobada = orden.estado_aprobacion === 'aprobada';
  // Una orden cerrada sin abonos se cuenta como cobrada (cobrado_real).
  const falta = precio - (cerrada ? Math.max(totales.abonado, orden.cobrado_real || 0) : totales.abonado);
  // Órdenes viejas: el precio guardado puede diferir en pesos del desglose redondeado.
  const ajuste = precio - desglose.total;
  const seccion = (clave, titulo, resumen, contenido) =>
    htmlSeccion(clave, titulo, resumen, contenido, seccionesAbiertas.has(clave));

  document.getElementById('detalle-titulo').textContent = orden.cliente;
  const contenedor = document.getElementById('detalle-contenido');
  contenedor.innerHTML = `
    <div>
      <p class="chico suave">${escapeHtml(orden.numero_orden)}</p>
      ${orden.descripcion ? `<p style="font-size:20px">${escapeHtml(orden.descripcion)}</p>` : ''}
      ${orden.fecha_entrega ? `<p>📅 Entrega: ${escapeHtml(formatFecha(orden.fecha_entrega))}</p>` : ''}
      <div class="chips" style="margin-top:8px">
        <span class="badge ${escapeHtml(orden.estado)}">${escapeHtml(orden.estado)}</span>
        <span class="badge ${aprobada ? 'cerrada' : 'cotizacion'}">${aprobada ? '✅ Aprobada' : '⏳ Pendiente'}</span>
      </div>
    </div>

    <div class="tarjeta">
      <p class="suave">${falta <= 0 ? '✅ Pagada completa' : totales.abonado > 0 || cerrada ? 'Falta por cobrar' : 'Precio a cobrar'}</p>
      <p class="cifra">${formatPesos(falta > 0 ? falta : precio)}</p>
      ${totales.abonado > 0 ? `
        <div class="barra"><i style="width:${precio > 0 ? Math.min(100, totales.abonado / precio * 100) : 100}%"></i></div>
        <p class="chico">Ha abonado ${formatPesos(totales.abonado)} de ${formatPesos(precio)}</p>` : ''}
      ${falta > 0 ? '<button class="btn" style="margin-top:14px" onclick="abrirAbono()">💵 Registrar abono</button>' : ''}
    </div>

    ${cerrada ? htmlAnalisis() : ''}

    <div class="dos-botones">
      <button class="btn whatsapp" onclick="compartirWhatsApp()">📱 WhatsApp</button>
      <button class="btn claro" onclick="generarPDF()">📄 Ver PDF</button>
    </div>

    ${seccion('compras', 'Compras de materiales',
      totales.gastado > 0 ? `Ha comprado ${formatPesos(totales.gastado)}` : 'Todavía no hay compras', htmlEstadoCompras())}

    ${seccion('precio', 'Cómo se calculó el precio', `${formatPesos(precio)} en total`, `<div>
      ${items.map(i => htmlLinea(i.componente, formatPesos(i.valor))).join('')}
      ${htmlLinea('Costo base', formatPesos(desglose.costo_base))}
      ${htmlLinea(`+ Indirectos (${orden.porcentaje_indirectos}%)`, formatPesos(desglose.indirectos))}
      ${htmlLinea(`+ Margen (${orden.porcentaje_margen}%)`, formatPesos(desglose.margen))}
      ${orden.aplica_retefuente ? htmlLinea(`+ Retefuente (${orden.porcentaje_retefuente}%)`, formatPesos(desglose.retefuente)) : ''}
      ${ajuste !== 0 ? htmlLinea('Ajuste', formatPesos(ajuste)) : ''}
      ${htmlLinea('Precio a cobrar', formatPesos(precio), 'total')}
    </div>`)}

    ${abonos.length ? seccion('abonos', 'Abonos recibidos', `${abonos.length} por ${formatPesos(totales.abonado)}`, `<div>
      ${abonos.map(a => {
        const fecha = a.created_at ? new Date(a.created_at).toLocaleDateString('es-CO') : '';
        return htmlLinea([fecha, a.nota].filter(Boolean).join(' · ') || 'Abono', formatPesos(a.valor));
      }).join('')}
    </div>`) : ''}

    <button class="btn texto" onclick="abrirMasOpciones()">Más opciones</button>
  `;
  recordarSecciones(contenedor, seccionesAbiertas);
}

function htmlEstadoCompras() {
  const { items, gastos, totales } = ordenActual;
  const gastadoPor = new Map();
  gastos.forEach(g => gastadoPor.set(g.componente, (gastadoPor.get(g.componente) || 0) + g.valor));
  const falta = items.reduce((suma, i) => suma + i.valor, 0) - totales.gastado;

  return `
    ${items.length ? `<div>
      ${items.map(i => {
        const gastado = gastadoPor.get(i.componente) || 0;
        return htmlLinea(i.componente, gastado > 0 ? formatPesos(gastado) : 'Sin comprar');
      }).join('')}
      ${htmlLinea('Total comprado', formatPesos(totales.gastado), 'total')}
      ${htmlLinea(falta > 0 ? 'Falta comprar' : '✅ Todo comprado', formatPesos(Math.abs(falta)))}
    </div>` : ''}
    <button class="btn claro" onclick="abrirCompra()">🛒 Registrar compra</button>
  `;
}

/** Análisis de ganancia de una orden cerrada. */
function htmlAnalisis() {
  const { orden, totales } = ordenActual;
  const cobrado = orden.cobrado_real || 0;
  const ganancia = cobrado - totales.gastado;
  const margenReal = cobrado > 0 ? (ganancia / cobrado * 100) : 0;
  const cumplio = margenReal >= orden.porcentaje_margen;
  return `
    <div class="tarjeta">
      <h3>Cómo le fue con esta orden</h3>
      ${htmlLinea('Cobró', formatPesos(cobrado))}
      ${htmlLinea('Gastó en materiales', formatPesos(totales.gastado))}
      ${htmlLinea('Le quedó', formatPesos(ganancia), 'total')}
      ${htmlLinea('Margen real', `${margenReal.toFixed(1)}%`)}
      ${htmlLinea('Margen esperado', `${orden.porcentaje_margen}%`)}
      ${htmlLinea('Cobrado menos precio cotizado', formatPesos(cobrado - (orden.precio_sugerido || 0)))}
      <p><b>${cumplio ? '✅ ¡Objetivo cumplido!' : '⚠️ Por debajo del objetivo'}</b></p>
    </div>
  `;
}

function abrirMasOpciones() {
  const { orden, totales } = ordenActual;
  const cerrada = orden.estado === 'cerrada';
  const conBotonDeAbono = !cerrada && totales.abonado < (orden.precio_sugerido || 0);
  abrirHoja(`
    <h2>Más opciones</h2>
    <p class="suave">${escapeHtml(orden.numero_orden)} · ${escapeHtml(orden.cliente)}</p>
    ${cerrada ? '' : '<button class="btn claro" onclick="cerrarOrden()">🏁 Cerrar la orden</button>'}
    ${conBotonDeAbono ? '' : '<button class="btn claro" onclick="abrirAbono()">💵 Registrar otro abono</button>'}
    <button class="btn claro peligro" onclick="borrarOrden()">🗑️ Borrar la orden</button>
    <button class="btn texto" onclick="cerrarHoja()">Cancelar</button>
  `);
}

/** Después de guardar algo: cierra las hojas y vuelve a pedir la orden. */
async function recargarOrden(resultado, mensaje) {
  ordenActual = null;
  if (hojas.length) await moverHistorial(-hojas.length);
  cargarDetalle(ordenActualId);
  avisarGuardado(resultado, mensaje);
}

// =============================================
// ABONOS
// =============================================
function abrirAbono() {
  const { orden, totales } = ordenActual;
  const falta = (orden.precio_sugerido || 0) - totales.abonado;
  const hoja = abrirHoja(`
    <h2>Registrar abono</h2>
    <p>${escapeHtml(orden.cliente)}<br>${falta > 0 ? `Falta por cobrar: <b>${formatPesos(falta)}</b>` : 'Ya está pagada completa.'}</p>
    <div><label for="valor-abono">¿Cuánto le pagaron?</label>${htmlPlata('valor-abono', 0, 'Valor del abono')}</div>
    ${falta > 0 ? `<button class="chip" id="pago-todo" style="align-self:flex-start">Pagó todo: ${formatPesos(falta)}</button>` : ''}
    <label>Nota <small>(si quiere)</small>
      <input class="campo" type="text" id="nota-abono" maxlength="500" placeholder="Ej: Transferencia" /></label>
    <button class="btn verde" onclick="guardarAbono()">Guardar abono</button>
    <button class="btn texto" onclick="cerrarHoja()">Cancelar</button>
  `);
  if (falta > 0) {
    hoja.querySelector('#pago-todo').onclick = () => {
      const campo = hoja.querySelector('#valor-abono');
      campo.value = formatMiles(falta);
      quitarError(campo);
    };
  }
}

async function guardarAbono() {
  const campo = document.getElementById('valor-abono');
  const valor = leerMiles(campo.value);
  if (valor <= 0) { marcarError(campo, 'Escriba cuánto le pagaron.'); campo.focus(); return; }

  const resultado = await guardar('registrarAbono', {
    orden_id: ordenActualId,
    valor,
    nota: document.getElementById('nota-abono').value.trim()
  }, 'Guardando abono…');
  if (!resultado) return;

  const { orden } = resultado.data;
  const falta = orden ? (orden.precio_sugerido || 0) - (orden.total_abonado || 0) : 0;
  recargarOrden(resultado, falta > 0
    ? `Abono guardado. Falta ${formatPesos(falta)}.`
    : 'Abono guardado. La orden quedó pagada y cerrada.');
}

// =============================================
// COMPRAS DE MATERIALES
// =============================================
function abrirCompra() {
  const componentes = [...new Set(ordenActual.items.map(i => i.componente))];
  const hoja = abrirHoja(`
    <h2>Registrar compra</h2>
    <p>${escapeHtml(ordenActual.orden.cliente)}<br>Escriba solo lo que compró esta vez.</p>
    ${componentes.map((nombre, n) => {
      const cotizado = ordenActual.items.filter(i => i.componente === nombre).reduce((suma, i) => suma + i.valor, 0);
      return `<div data-compra="${escapeHtml(nombre)}"><label for="compra-${n}">${escapeHtml(nombre)}
        <small>cotizado en ${formatPesos(cotizado)}</small></label>${htmlPlata(`compra-${n}`, 0, nombre, 'data-valor')}</div>`;
    }).join('')}
    <div id="otras-compras" class="lista"></div>
    <datalist id="nombres-compra">${COMPONENTES.map(c => `<option value="${escapeHtml(c)}"></option>`).join('')}</datalist>
    <button class="btn claro" onclick="agregarOtraCompra()">+ Agregar otro gasto</button>
    <label>Nota <small>(si quiere)</small>
      <input class="campo" type="text" id="nota-gasto" maxlength="500" placeholder="Ej: Compra del martes" /></label>
    <p>Total de esta compra: <b id="gasto-total">${formatPesos(0)}</b></p>
    <p class="error" id="compra-error" role="alert"></p>
    <button class="btn verde" onclick="guardarGastos()">Guardar compra</button>
    <button class="btn texto" onclick="cerrarHoja()">Cancelar</button>
  `);
  hoja.addEventListener('input', () => {
    const total = leerCompras().reduce((suma, g) => suma + g.valor, 0);
    hoja.querySelector('#gasto-total').textContent = formatPesos(total);
    hoja.querySelector('#compra-error').textContent = '';
  });
  agregarOtraCompra();
}

function agregarOtraCompra() {
  document.getElementById('otras-compras').insertAdjacentHTML('beforeend', `
    <div data-compra="" class="costo"><label>Otro gasto
      <input class="campo" type="text" data-nombre list="nombres-compra" autocomplete="off" maxlength="200" placeholder="¿Qué compró?" /></label>
      ${htmlPlata('', 0, 'Valor del otro gasto', 'data-valor')}</div>`);
}

function leerCompras() {
  return [...document.querySelectorAll('.hoja [data-compra]')].map(fila => {
    const nombre = fila.querySelector('[data-nombre]');
    return {
      componente: nombre ? nombre.value.trim() : fila.dataset.compra,
      valor: leerMiles(fila.querySelector('[data-valor]').value),
      campoNombre: nombre
    };
  }).filter(g => g.valor > 0);
}

async function guardarGastos() {
  const compras = leerCompras();
  if (compras.length === 0) {
    document.getElementById('compra-error').textContent = 'Escriba el valor de lo que compró.';
    return;
  }
  const sinNombre = compras.find(g => !g.componente);
  if (sinNombre) { marcarError(sinNombre.campoNombre, 'Escriba qué compró.'); sinNombre.campoNombre.focus(); return; }

  const resultado = await guardar('registrarGastos', {
    orden_id: ordenActualId,
    nota: document.getElementById('nota-gasto').value.trim(),
    gastos: compras.map(({ componente, valor }) => ({ componente, valor }))
  }, 'Guardando compra…');
  if (!resultado) return;
  seccionesAbiertas.add('compras');
  recargarOrden(resultado, 'Compra guardada.');
}

// =============================================
// CERRAR Y BORRAR LA ORDEN
// =============================================
async function cerrarOrden() {
  const { orden, totales } = ordenActual;
  // Mismo criterio que accionCerrarOrden_ en el servidor.
  const cobradoFinal = totales.abonado > 0 ? totales.abonado : orden.cobrado_real || orden.precio_sugerido;
  const ganancia = cobradoFinal - totales.gastado;
  const margen = cobradoFinal > 0 ? (ganancia / cobradoFinal * 100).toFixed(1) : 0;

  const confirmado = await preguntar({
    titulo: '¿Cerrar esta orden?',
    html: `<div>
        ${htmlLinea('Cobrado', formatPesos(cobradoFinal))}
        ${htmlLinea('Gastado en materiales', formatPesos(totales.gastado))}
        ${htmlLinea('Ganancia', formatPesos(ganancia), 'total')}
        ${htmlLinea('Margen', `${margen}%`)}
      </div>
      ${totales.abonado > 0 ? '' : '<p>No hay abonos registrados: se cuenta como pagada completa.</p>'}`,
    si: 'Sí, cerrar',
    no: 'Todavía no'
  });
  if (!confirmado) return;

  const resultado = await guardar('cerrarOrden', { id: ordenActualId }, 'Cerrando orden…');
  if (resultado) recargarOrden(resultado, 'Orden cerrada.');
}

async function borrarOrden() {
  const { orden } = ordenActual;
  const confirmado = await preguntar({
    titulo: '¿Borrar esta orden?',
    texto: `${orden.numero_orden} · ${orden.cliente}\n${orden.descripcion || ''}`,
    si: 'Sí, borrar',
    no: 'No, dejarla',
    peligro: true
  });
  if (!confirmado) return;

  const resultado = await guardar('eliminarOrden', { id: orden.id }, 'Borrando…');
  if (!resultado) return;
  await irAInicio();
  avisar(`Se borró la orden de ${orden.cliente}.`);
}

// =============================================
// WHATSAPP
// =============================================
function compartirWhatsApp() {
  const { orden, items } = ordenActual;
  let mensaje = `*COTIZACIÓN LITOGRAFÍA*\n`;
  mensaje += `━━━━━━━━━━━━━━━━━━\n`;
  mensaje += `📋 Orden: ${orden.numero_orden}\n`;
  mensaje += `👤 Cliente: ${orden.cliente}\n`;
  if (orden.descripcion) mensaje += `📦 Pedido: ${orden.descripcion}\n`;
  if (orden.fecha_entrega) mensaje += `📅 Entrega: ${formatFecha(orden.fecha_entrega)}\n`;
  mensaje += `━━━━━━━━━━━━━━━━━━\n`;
  mensaje += `*DETALLE DE COSTOS:*\n`;
  items.forEach(item => {
    mensaje += `• ${item.componente}: ${formatPesos(item.valor)}\n`;
  });
  mensaje += `━━━━━━━━━━━━━━━━━━\n`;
  mensaje += `💰 *TOTAL A COBRAR: ${formatPesos(orden.precio_sugerido)}*\n`;
  mensaje += `\n_Gracias por su preferencia_ 🙏`;

  const url = `https://wa.me/?text=${encodeURIComponent(mensaje)}`;
  window.open(url, '_blank');
}

// =============================================
// DASHBOARD / CUADRO DE CONTROL
// =============================================
function cargarDashboard() {
  ordenesDashboard = [];
  cargarEn(document.getElementById('dashboard-contenido'), () => leerApi('listarOrdenes'), ordenes => {
    ordenesDashboard = ordenes;
    pintarDashboard();
  });
}

function pintarDashboard() {
  // Por fecha de entrega; las que no tienen fecha, al final.
  const ordenes = [...ordenesDashboard].sort((a, b) =>
    (a.fecha_entrega || '9999').localeCompare(b.fecha_entrega || '9999'));

  const total = ordenes.length;
  const pendientes = ordenes.filter(o => o.estado === 'cotizacion').length;
  const aprobadas = ordenes.filter(o => o.estado_aprobacion === 'aprobada').length;
  const cerradas = ordenes.filter(o => o.estado === 'cerrada').length;

  // Se comparan días completos ('AAAA-MM-DD'): lo que se entrega hoy no está vencido.
  const ahora = new Date();
  const hoy = fechaLocalISO(ahora);
  const en3dias = fechaLocalISO(new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() + 3));
  const abiertas = ordenes.filter(o => o.fecha_entrega && o.estado !== 'cerrada');
  const vencidas = abiertas.filter(o => o.fecha_entrega < hoy);
  const proximasAVencer = abiertas.filter(o => o.fecha_entrega >= hoy && o.fecha_entrega <= en3dias);

  const sumar = (lista, campo) => lista.reduce((suma, o) => suma + (o[campo] || 0), 0);
  const totalUtilidades = ordenes
    .filter(o => o.cobrado_real > 0 && o.total_gastado)
    .reduce((suma, o) => suma + (o.cobrado_real - o.total_gastado), 0);

  const ordenesMes = ordenes.filter(o => {
    const fecha = new Date(o.created_at);
    return fecha.getMonth() === ahora.getMonth() && fecha.getFullYear() === ahora.getFullYear();
  });

  let alertasHTML = '';
  if (vencidas.length > 0) {
    alertasHTML += `<div class="alerta roja">🚨 Órdenes vencidas (${vencidas.length})
      ${vencidas.map(o => `<p>${escapeHtml(o.numero_orden)} - ${escapeHtml(o.cliente)}</p>`).join('')}
    </div>`;
  }
  if (proximasAVencer.length > 0) {
    alertasHTML += `<div class="alerta naranja">⚠️ Próximas a vencer (${proximasAVencer.length})
      ${proximasAVencer.map(o => `<p>${escapeHtml(o.numero_orden)} - ${escapeHtml(o.cliente)} → ${o.fecha_entrega === hoy ? 'HOY' : escapeHtml(formatFecha(o.fecha_entrega))}</p>`).join('')}
    </div>`;
  }

  document.getElementById('dashboard-contenido').innerHTML = `
    ${alertasHTML}

    <div class="tarjeta">
      <p class="suave">Cobrado este mes</p>
      <p class="cifra positiva">${formatPesos(sumar(ordenesMes, 'cobrado_real'))}</p>
      <p style="margin-top:6px">Cotizado este mes: <b>${formatPesos(sumar(ordenesMes, 'precio_sugerido'))}</b></p>
    </div>

    <div class="tarjeta">
      <h3>Resumen general</h3>
      ${htmlLinea('Total órdenes', total)}
      ${htmlLinea('📝 En cotización', pendientes)}
      ${htmlLinea('✅ Aprobadas', aprobadas)}
      ${htmlLinea('🏁 Cerradas', cerradas)}
      ${htmlLinea('Total cotizado', formatPesos(sumar(ordenes, 'precio_sugerido')))}
      ${htmlLinea('Total cobrado', formatPesos(sumar(ordenes, 'cobrado_real')))}
      ${htmlLinea('💚 Total utilidades', formatPesos(totalUtilidades), 'total')}
    </div>

    <button class="btn claro" onclick="exportarExcel()">📊 Descargar Excel con todas las órdenes</button>

    <h3>Todas las órdenes</h3>
    ${ordenes.map(o => {
      const aprobada = o.estado_aprobacion === 'aprobada';
      return `
      <div class="tarjeta">
        <div class="chico suave">${escapeHtml(o.numero_orden)}</div>
        <div class="cliente">${escapeHtml(o.cliente)}</div>
        <div>${escapeHtml(o.descripcion)}</div>
        <div class="pie-tarjeta">
          <span class="badge ${escapeHtml(o.estado)}">${escapeHtml(o.estado)}</span>
          <span class="badge ${aprobada ? 'cerrada' : 'cotizacion'}">${aprobada ? '✅ Aprobada' : '⏳ Pendiente'}</span>
        </div>
        ${o.estado !== 'cerrada' ? `
        <button class="btn ${aprobada ? 'claro' : 'verde'}" style="margin-top:10px"
          onclick="cambiarAprobacion(${Number(o.id)}, '${aprobada ? 'pendiente' : 'aprobada'}')">
          ${aprobada ? '↩️ Marcar como pendiente' : '✅ Marcar como aprobada'}
        </button>` : ''}
      </div>`;
    }).join('')}
  `;
}

async function cambiarAprobacion(ordenId, nuevoEstado) {
  const resultado = await guardar('cambiarAprobacion', { id: ordenId, estado_aprobacion: nuevoEstado });
  if (!resultado) return;
  ordenesDashboard = ordenesDashboard.map(o => o.id === ordenId ? { ...o, ...resultado.data.orden } : o);
  pintarDashboard();
}

// =============================================
// EXPORTAR A EXCEL
// =============================================
/** Excel ejecuta como fórmula un texto que empiece por = + - @: se antepone un apóstrofo. */
function celdaCsv(valor) {
  let texto = String(valor ?? '');
  if (typeof valor === 'string' && /^[=+\-@\t\r]/.test(texto)) texto = "'" + texto;
  return `"${texto.replace(/"/g, '""')}"`;
}

function generarCsv(ordenes) {
  const filas = [
    ['Número Orden', 'Cliente', 'Descripción', 'Fecha Entrega', 'Estado', 'Aprobación', 'Precio Sugerido', 'Cobrado Real', 'Ganancia', 'Margen Real %', 'Fecha Creación']
  ];
  ordenes.forEach(o => {
    const cobrado = o.cobrado_real || 0;
    const ganancia = cobrado - (o.total_gastado || 0);
    filas.push([
      o.numero_orden,
      o.cliente,
      o.descripcion,
      o.fecha_entrega,
      o.estado,
      o.estado_aprobacion || 'pendiente',
      o.precio_sugerido || 0,
      cobrado,
      ganancia,
      cobrado > 0 ? Number((ganancia / cobrado * 100).toFixed(1)) : '',
      o.created_at ? new Date(o.created_at).toLocaleDateString('es-CO') : ''
    ]);
  });
  return filas.map(fila => fila.map(celdaCsv).join(',')).join('\n');
}

function exportarExcel() {
  if (ordenesDashboard.length === 0) { avisar('No hay órdenes para descargar.'); return; }
  const blob = new Blob(['\ufeff' + generarCsv(ordenesDashboard)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `litografia_ordenes_${fechaLocalISO(new Date())}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

// =============================================
// GENERAR PDF
// =============================================

function cargarImagenBase64(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = function() {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = reject;
    img.src = url;
  });
}

/** Quita lo que Windows o Android no aceptan en un nombre de archivo. */
function nombreArchivoSeguro(texto) {
  const limpio = String(texto ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Se corta por caracteres completos para no partir un emoji.
  return Array.from(limpio).slice(0, 60).join('').replace(/[. ]+$/, '');
}

async function generarPDF() {
  const { orden } = ordenActual;

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  const margenIzq = 20;
  const margenDer = 190;
  const ancho = margenDer - margenIzq;
  let y = 15;

  // El pie de página empieza en y=280: nada del contenido pasa de aquí.
  const LIMITE_Y = 272;
  const asegurarEspacio = alto => {
    if (y + alto <= LIMITE_Y) return;
    doc.addPage(); // conserva la letra y el tamaño actuales
    y = 20;
  };

  // Logo centrado a la izquierda con NIT debajo
  const logoX = margenIzq;
  const logoAncho = 28;
  const logoAlto = 24;
  try {
    const logoImg = await cargarImagenBase64('./Logo_Digital_Center.png');
    doc.addImage(logoImg, 'PNG', logoX, y, logoAncho, logoAlto);
  } catch(e) { console.log('Logo no cargado:', e); }

  // NIT centrado debajo del logo
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  const nitTexto = 'NIT: 1152467424-7';
  const nitAncho = doc.getTextWidth(nitTexto);
  const nitX = logoX + (logoAncho / 2) - (nitAncho / 2);
  doc.text(nitTexto, nitX, y + logoAlto + 4);

  y += logoAlto + 10;

  // Fecha y cliente
  // Fecha en que se creó la cotización, siempre en hora de Colombia
  const creada = orden.created_at ? new Date(orden.created_at) : new Date();
  const fechaCotizacion = creada.toLocaleDateString('es-CO', {
    year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Bogota'
  });
  doc.setFontSize(10);
  doc.text(`Medellín, ${fechaCotizacion}`, margenIzq, y);
  y += 8;
  doc.text('Señores', margenIzq, y);
  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.splitTextToSize(orden.cliente.toUpperCase(), ancho).forEach((linea, i) => {
    if (i > 0) y += 5;
    doc.text(linea, margenIzq, y);
  });
  y += 8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text('De acuerdo a su amable solicitud estamos cotizando el siguiente trabajo:', margenIzq, y);
  y += 10;

  // Línea separadora
  doc.setDrawColor(200, 200, 200);
  doc.line(margenIzq, y, margenDer, y);
  y += 6;

  // Campos del PDF
  const campos = orden.campos_pdf || {};
  const camposBase = [
    { label: 'TRABAJO', valor: campos.trabajo },
    { label: 'TAMAÑO', valor: campos.tamano },
    { label: 'TINTA INTERNA', valor: campos.tintaInterna },
    { label: 'TINTA CARÁTULA', valor: campos.tintaCaratula },
    { label: 'PAPEL CARÁT.', valor: campos.papelCaratula },
    { label: 'PAPEL INT.', valor: campos.papelInterior },
    { label: 'ACABADO', valor: campos.acabado },
  ];

  // Campos extras
  const extras = campos.extras || [];
  const todosLosCampos = [
    ...camposBase.filter(c => c.valor),
    ...extras.map(e => ({ label: e.nombre?.toUpperCase() || e.label?.toUpperCase(), valor: e.valor }))
  ];

  // Nombre y valor se parten en líneas, cada uno en su columna.
  todosLosCampos.forEach(campo => {
    doc.setFont('helvetica', 'bold');
    const etiqueta = doc.splitTextToSize(`${campo.label}:`, 42);
    doc.setFont('helvetica', 'normal');
    const valor = doc.splitTextToSize(String(campo.valor), ancho - 45);
    const lineas = Math.max(etiqueta.length, valor.length);

    for (let i = 0; i < lineas; i++) {
      asegurarEspacio(0);
      if (etiqueta[i]) {
        doc.setFont('helvetica', 'bold');
        doc.text(etiqueta[i], margenIzq, y);
      }
      if (valor[i]) {
        doc.setFont('helvetica', 'normal');
        doc.text(valor[i], margenIzq + 45, y);
      }
      y += i < lineas - 1 ? 5 : 7;
    }
  });

  // Cantidad y valores van juntos en la misma página
  asegurarEspacio(orden.cantidad > 1 ? 14 : 0);

  // Cantidad
  if (orden.cantidad && orden.cantidad > 1) {
    doc.setFont('helvetica', 'bold');
    doc.text('CANTIDAD:', margenIzq, y);
    doc.setFont('helvetica', 'normal');
    doc.text(String(orden.cantidad), margenIzq + 45, y);
    y += 7;
  }

  // Valores
  const valorUnit = orden.cantidad > 1 ? orden.precio_sugerido / orden.cantidad : null;
  doc.setFont('helvetica', 'bold');

  if (valorUnit) {
    doc.text('VALOR UNIT.:', margenIzq, y);
    doc.setFont('helvetica', 'normal');
    doc.text(formatPesos(valorUnit), margenIzq + 45, y);
    y += 7;
    doc.setFont('helvetica', 'bold');
  }

  doc.text('VALOR TOTAL:', margenIzq, y);
  doc.setFont('helvetica', 'normal');
  doc.text(formatPesos(orden.precio_sugerido), margenIzq + 45, y);
  y += 10;

  // Línea separadora
  doc.line(margenIzq, y, margenDer, y);
  y += 8;

  // Notas
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  asegurarEspacio(0);
  doc.text('LOS DISEÑOS ANTERIORES SERAN SUMINISTRADOS POR EL CLIENTE', margenIzq, y);
  y += 8;

  // formaPago: nombre antiguo del campo
  const formaPago = campos.pago || campos.formaPago || '50% al contratar y 50% contra entrega.';
  const lineasPago = doc.splitTextToSize(`FORMA DE PAGO: ${formaPago}`, ancho);
  asegurarEspacio((lineasPago.length - 1) * 4);
  doc.text(lineasPago, margenIzq, y);
  y += (lineasPago.length - 1) * 4;
  y += 10;

  doc.setFont('helvetica', 'normal');
  const notaRst = '"Digital Center se encuentra inscrita en el Régimen Simple de Tributación (RST), por lo tanto, los valores aquí relacionados no causan IVA"';
  const lineasNota = doc.splitTextToSize(notaRst, ancho);
  asegurarEspacio((lineasNota.length - 1) * 5);
  doc.text(lineasNota, margenIzq, y);
  y += lineasNota.length * 5 + 15;

  // Firma (completa en una sola página)
  asegurarEspacio(17);
  doc.setFont('helvetica', 'bold');
  doc.text('Cordialmente,', margenIzq, y);
  y += 12;
  doc.text('EDWIN CORREA', margenIzq, y);
  y += 5;
  doc.setFont('helvetica', 'normal');
  doc.text('Gerente', margenIzq, y);

  // Pie de página, en todas las hojas
  const paginas = doc.getNumberOfPages();
  for (let pagina = 1; pagina <= paginas; pagina++) {
    doc.setPage(pagina);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setDrawColor(200, 200, 200);
    doc.line(margenIzq, 280, margenDer, 280);
    doc.text('dc.digitalcenter / TEL. 319 392 0654 / MEDELLIN- COLOMBIA / E-MAIL.: dc.digitalcenter7@gmail.com', margenIzq, 285);
  }

  // Descargar
  doc.save(`Cotizacion_${orden.numero_orden}_${nombreArchivoSeguro(orden.cliente)}.pdf`);
}

// =============================================
// INICIAR APP
// =============================================
function iniciarApp() {
  document.getElementById('franja-prueba').hidden = !ES_PRUEBA;
  if (!URL_API) { activarPantalla('sin-configurar'); return; }

  // Al recargar se vuelve a la misma pantalla, menos al formulario: ya está vacío.
  if (history.state && history.state.pantalla) actual = history.state;
  if (actual.pantalla === 'nueva') actual = { ...actual, pantalla: 'inicio', id: null };
  history.replaceState(actual, '');
  history.scrollRestoration = 'manual';
  pintarRuta();
}

iniciarApp();
