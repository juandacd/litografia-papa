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
// NAVEGACIÓN Y ESTADO
// =============================================
let ordenActualId = null; // orden abierta
let ordenActual = null;   // sus datos (respuesta de obtenerOrden), o null si no están cargados
let ordenesDashboard = [];

// Cambia con cada navegación: una respuesta que llega cuando el usuario ya
// está en otra pantalla se descarta.
let vista = 0;

function activarPantalla(id) {
  vista++;
  document.querySelectorAll('.pantalla').forEach(p => p.classList.remove('activa'));
  document.getElementById(id).classList.add('activa');
  window.scrollTo(0, 0);
}

function mostrarPantalla(id) {
  activarPantalla(id);
  if (id === 'pantalla-inicio') cargarOrdenes();
  if (id === 'pantalla-nueva-orden') inicializarFormulario();
  if (id === 'pantalla-dashboard') cargarDashboard();
}

function volverADetalle() {
  if (ordenActual) {
    activarPantalla('pantalla-detalle');
    pintarDetalle();
  } else {
    cargarDetalle(ordenActualId);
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
      <button class="btn-principal">🔄 Reintentar</button>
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
    if (error.codigo !== 'CANCELADO' && error.codigo !== 'CLAVE_INVALIDA') alert('❌ ' + error.message);
    return null;
  }
  return resultado;
}

function avisarGuardado(resultado, mensaje) {
  alert(resultado.yaEstaba
    ? '✅ Ya había quedado guardado en el intento anterior. No se duplicó.'
    : mensaje);
}

// =============================================
// PANTALLA: CLAVE DE ACCESO
// =============================================
let pantallaAntesDeClave = null;

function pedirClave(mensaje = '') {
  const activa = document.querySelector('.pantalla.activa');
  if (activa && activa.id !== 'pantalla-clave') pantallaAntesDeClave = activa.id;
  document.getElementById('clave').value = '';
  document.getElementById('clave-error').textContent = mensaje;
  activarPantalla('pantalla-clave');
}

alRechazarClave = () => {
  borrarClave();
  pedirClave('La clave guardada ya no es válida. Escríbela de nuevo.');
};

async function entrar(evento) {
  evento.preventDefault();
  if (ocupado) return;
  const campo = document.getElementById('clave');
  const error = document.getElementById('clave-error');
  const clave = campo.value.trim();
  if (!clave) { error.textContent = 'Escribe la clave de acceso.'; return; }

  error.textContent = '';
  marcarOcupado(true, 'Verificando la clave…');
  try {
    await probarClave(clave);
    guardarClave(clave);
  } catch (e) {
    error.textContent = e.codigo === 'CLAVE_INVALIDA' ? 'Clave incorrecta. Inténtalo de nuevo.' : e.message;
    return;
  } finally {
    marcarOcupado(false);
  }

  campo.value = '';
  const destino = pantallaAntesDeClave;
  pantallaAntesDeClave = null;
  // Si estaba llenando un formulario, vuelve a él sin perder lo escrito.
  if (destino === 'pantalla-nueva-orden' || (ordenActual && ['pantalla-gastos', 'pantalla-abonos'].includes(destino))) activarPantalla(destino);
  else if (['pantalla-detalle', 'pantalla-abonos'].includes(destino) && ordenActualId) cargarDetalle(ordenActualId);
  else mostrarPantalla(destino === 'pantalla-dashboard' ? destino : 'pantalla-inicio');
}

function cerrarSesion() {
  if (!confirm('¿Cerrar sesión en este dispositivo?\n\nPara volver a entrar tendrás que escribir la clave de acceso.')) return;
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
function inicializarFormulario() {
  document.getElementById('otros-lista').innerHTML = '';
  document.getElementById('campos-extra-pdf').innerHTML = '';
  pintarComponentes(document.getElementById('componentes-lista'), calcularTotal);
  resetearCampos('pantalla-nueva-orden');
  calcularTotal();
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
  if (!cliente) { alert('Por favor escribe el nombre del cliente'); return; }

  const d = leerDatosPrecio();
  const problema = revisarConceptos(d.items) || revisarNumeros([
    ['cantidad', 'La cantidad', 1, 10000000],
    ['pct-indirectos', 'El porcentaje de indirectos', 0, 1000],
    ['pct-margen', 'El margen', 0, 1000],
    ...(d.aplicaRete ? [['pct-rete', 'La retefuente', 0, 100]] : [])
  ]);
  if (problema) { alert(problema); return; }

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

  const { orden } = resultado.data;
  avisarGuardado(resultado, `✅ Cotización guardada!\nNúmero de orden: ${orden ? orden.numero_orden : ''}`);
  if (orden) cargarDetalle(orden.id);
  else mostrarPantalla('pantalla-inicio');
}

// =============================================
// PANTALLA: LISTA DE ÓRDENES
// =============================================
function cargarOrdenes() {
  const contenedor = document.getElementById('lista-ordenes');
  cargarEn(contenedor, () => leerApi('listarOrdenes'), ordenes => {
    if (ordenes.length === 0) {
      contenedor.innerHTML = '<p class="cargando">No hay órdenes aún. ¡Crea la primera!</p>';
      return;
    }
    contenedor.innerHTML = '';
    ordenes.forEach(orden => {
      const tarjeta = document.createElement('div');
      tarjeta.className = 'tarjeta-orden';
      tarjeta.onclick = () => cargarDetalle(orden.id);
      tarjeta.innerHTML = `
        <div class="orden-numero">${escapeHtml(orden.numero_orden)}</div>
        <div class="orden-cliente">${escapeHtml(orden.cliente)}</div>
        <div class="orden-descripcion">${escapeHtml(orden.descripcion)}</div>
        <div class="orden-footer">
          <span>${orden.fecha_entrega ? '📅 ' + escapeHtml(formatFecha(orden.fecha_entrega)) : ''}</span>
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
  ordenActualId = ordenId;
  ordenActual = null;
  activarPantalla('pantalla-detalle');
  document.getElementById('detalle-titulo').textContent = 'Orden';
  cargarEn(
    document.getElementById('detalle-contenido'),
    () => leerApi('obtenerOrden', { id: ordenId }),
    datos => { ordenActual = datos; pintarDetalle(); }
  );
}

function filaResumen(etiqueta, valor) {
  return `<div class="fila-resumen"><span>${escapeHtml(etiqueta)}</span><span>${escapeHtml(valor)}</span></div>`;
}

function pintarDetalle() {
  const { orden, items, desglose, totales } = ordenActual;
  const falta = (orden.precio_sugerido || 0) - totales.abonado;
  // Órdenes viejas: el precio guardado puede diferir en pesos del desglose redondeado.
  const ajuste = (orden.precio_sugerido || 0) - desglose.total;

  document.getElementById('detalle-titulo').textContent = orden.numero_orden;
  document.getElementById('detalle-contenido').innerHTML = `
    <button class="btn-principal" style="background:#e53e3e;font-size:14px;padding:10px" onclick="borrarOrden()">
      🗑️ Borrar esta cotización
    </button>
    <div class="analisis-card azul">
      <div>Cliente</div>
      <div class="valor" style="font-size:20px">${escapeHtml(orden.cliente)}</div>
    </div>
    ${orden.descripcion ? `<p>${escapeHtml(orden.descripcion)}</p>` : ''}
    ${orden.fecha_entrega ? `<p>📅 Entrega: ${escapeHtml(formatFecha(orden.fecha_entrega))}</p>` : ''}

    <h3>💰 Cotización</h3>
    <div class="resumen-cotizacion">
      ${items.map(i => filaResumen(i.componente, formatPesos(i.valor))).join('')}
      ${filaResumen('Costo base', formatPesos(desglose.costo_base))}
      ${filaResumen(`+ Indirectos (${orden.porcentaje_indirectos}%)`, formatPesos(desglose.indirectos))}
      ${filaResumen(`+ Margen (${orden.porcentaje_margen}%)`, formatPesos(desglose.margen))}
      ${orden.aplica_retefuente ? filaResumen(`+ Retefuente (${orden.porcentaje_retefuente}%)`, formatPesos(desglose.retefuente)) : ''}
      ${ajuste !== 0 ? filaResumen('Ajuste', formatPesos(ajuste)) : ''}
      <div class="fila-resumen total"><span>PRECIO A COBRAR</span><span>${formatPesos(orden.precio_sugerido)}</span></div>
    </div>
    <div class="resumen-cotizacion" style="margin-top:8px">
      ${filaResumen('💰 A cobrar', formatPesos(orden.precio_sugerido))}
      ${filaResumen('✅ Abonado', formatPesos(totales.abonado))}
      <div class="fila-resumen total" style="color:${falta > 0 ? '#e53e3e' : '#276749'}">
        <span>${falta > 0 ? '⏳ Falta' : '✅ Pagado'}</span><span>${formatPesos(Math.abs(falta))}</span>
      </div>
    </div>

    <button class="btn-principal" style="background:#c05621" onclick="generarPDF()">
      📄 Generar PDF Cotización
    </button>

    <button class="btn-whatsapp" onclick="compartirWhatsApp()">
      📱 Enviar por WhatsApp
    </button>

    <button class="btn-principal naranja" onclick="abrirGastos()">
      💸 Registrar Compra de Materiales
    </button>

    <button class="btn-principal" style="background:#6b46c1" onclick="abrirAbonos()">
      💵 Registrar Abono
    </button>

    ${orden.estado !== 'cerrada' ? `
    <button class="btn-principal verde" onclick="cerrarOrden()">
      🏁 Cerrar Orden
    </button>` : `
    <button class="btn-principal verde" onclick="abrirAnalisis()">
      📊 Ver Análisis de Ganancia
    </button>`}
    ${htmlEstadoCompras()}
  `;
}

function htmlEstadoCompras() {
  const { items, gastos, totales } = ordenActual;
  if (items.length === 0) return '';

  const gastadoPor = new Map();
  gastos.forEach(g => gastadoPor.set(g.componente, (gastadoPor.get(g.componente) || 0) + g.valor));
  const falta = items.reduce((suma, i) => suma + i.valor, 0) - totales.gastado;

  return `
    <h3>🛒 Estado de compras</h3>
    <div class="resumen-cotizacion">
      ${items.map(item => {
        const gastado = gastadoPor.get(item.componente) || 0;
        return `
          <div class="fila-resumen">
            <span>${escapeHtml(item.componente)}</span>
            <span style="color:${item.valor > gastado ? '#e53e3e' : '#276749'}">${gastado > 0 ? formatPesos(gastado) : '⏳ Pendiente'}</span>
          </div>`;
      }).join('')}
      <div class="fila-resumen total"><span>Total comprado</span><span>${formatPesos(totales.gastado)}</span></div>
      <div class="fila-resumen total" style="color:${falta > 0 ? '#e53e3e' : '#276749'}">
        <span>${falta > 0 ? 'Falta comprar' : '✅ Todo comprado'}</span>
        <span>${formatPesos(Math.abs(falta))}</span>
      </div>
    </div>
  `;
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
// PANTALLA: GASTOS REALES
// =============================================
function abrirGastos() {
  const { orden } = ordenActual;
  activarPantalla('pantalla-gastos');
  document.getElementById('gastos-orden-info').textContent = `${orden.numero_orden} - ${orden.cliente}`;
  document.getElementById('gastos-otros-lista').innerHTML = '';
  pintarComponentes(document.getElementById('gastos-lista'), calcularTotalGasto);
  resetearCampos('pantalla-gastos');
  calcularTotalGasto();
}

function agregarGastoOtro() {
  agregarFilaLibre(document.getElementById('gastos-otros-lista'), calcularTotalGasto);
}

function calcularTotalGasto() {
  const total = leerConceptos('gastos-lista', 'gastos-otros-lista').reduce((suma, g) => suma + g.valor, 0);
  document.getElementById('gasto-total').textContent = formatPesos(total);
}

async function guardarGastos() {
  const gastos = leerConceptos('gastos-lista', 'gastos-otros-lista');
  if (gastos.length === 0) { alert('Por favor registra al menos un gasto'); return; }
  const problema = revisarConceptos(gastos);
  if (problema) { alert(problema); return; }

  const resultado = await guardar('registrarGastos', {
    orden_id: ordenActualId,
    nota: document.getElementById('nota-gasto').value.trim(),
    gastos: soloDatos(gastos)
  }, 'Guardando compra…');
  if (!resultado) return;

  avisarGuardado(resultado, '✅ Gastos guardados correctamente');
  cargarDetalle(ordenActualId);
}

// =============================================
// PANTALLA: ANÁLISIS
// =============================================
function abrirAnalisis() {
  const { orden, totales } = ordenActual;
  const cobrado = orden.cobrado_real || 0;
  const ganancia = cobrado - totales.gastado;
  const margenReal = cobrado > 0 ? (ganancia / cobrado * 100) : 0;
  const margenEsperado = orden.porcentaje_margen;
  const cumplio = margenReal >= margenEsperado;

  activarPantalla('pantalla-analisis');
  document.getElementById('analisis-contenido').innerHTML = `
    <div class="analisis-card azul">
      <div>💰 Cobrado al cliente</div>
      <div class="valor">${formatPesos(cobrado)}</div>
    </div>
    <div class="analisis-card rojo">
      <div>💸 Total gastado</div>
      <div class="valor">${formatPesos(totales.gastado)}</div>
    </div>
    <div class="analisis-card ${ganancia >= 0 ? 'verde' : 'rojo'}">
      <div>✅ Ganancia neta</div>
      <div class="valor">${formatPesos(ganancia)}</div>
    </div>
    <div class="analisis-card ${cumplio ? 'verde' : 'rojo'}">
      <div>📊 Margen real vs esperado</div>
      <div class="valor">${margenReal.toFixed(1)}% vs ${escapeHtml(margenEsperado)}%</div>
      <div>${cumplio ? '✅ ¡Objetivo cumplido!' : '⚠️ Por debajo del objetivo'}</div>
    </div>
    <div class="resumen-cotizacion">
      ${filaResumen('Precio sugerido cotización', formatPesos(orden.precio_sugerido))}
      ${filaResumen('Cobrado real', formatPesos(cobrado))}
      <div class="fila-resumen total"><span>Diferencia</span><span>${formatPesos(cobrado - orden.precio_sugerido)}</span></div>
    </div>
  `;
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
    alertasHTML += `<div class="analisis-card rojo">
      <div>🚨 Órdenes vencidas (${vencidas.length})</div>
      ${vencidas.map(o => `<div style="margin-top:8px;font-weight:bold">${escapeHtml(o.numero_orden)} - ${escapeHtml(o.cliente)}</div>`).join('')}
    </div>`;
  }
  if (proximasAVencer.length > 0) {
    alertasHTML += `<div class="analisis-card" style="border-color:#f6ad55;background:#fffaf0">
      <div>⚠️ Próximas a vencer (${proximasAVencer.length})</div>
      ${proximasAVencer.map(o => `<div style="margin-top:8px;font-weight:bold;color:#c05621">${escapeHtml(o.numero_orden)} - ${escapeHtml(o.cliente)} → ${o.fecha_entrega === hoy ? 'HOY' : escapeHtml(formatFecha(o.fecha_entrega))}</div>`).join('')}
    </div>`;
  }

  document.getElementById('dashboard-contenido').innerHTML = `
    <h3>📅 Mes actual</h3>
    <div class="analisis-card azul">
      <div>💰 Cotizado este mes</div>
      <div class="valor">${formatPesos(sumar(ordenesMes, 'precio_sugerido'))}</div>
    </div>
    <div class="analisis-card verde">
      <div>✅ Cobrado este mes</div>
      <div class="valor">${formatPesos(sumar(ordenesMes, 'cobrado_real'))}</div>
    </div>

    <h3>📊 Resumen general</h3>
    <div class="resumen-cotizacion">
      <div class="fila-resumen"><span>Total órdenes</span><span>${total}</span></div>
      <div class="fila-resumen"><span>📝 En cotización</span><span>${pendientes}</span></div>
      <div class="fila-resumen"><span>✅ Aprobadas</span><span>${aprobadas}</span></div>
      <div class="fila-resumen"><span>🏁 Cerradas</span><span>${cerradas}</span></div>
      <div class="fila-resumen total"><span>Total cotizado</span><span>${formatPesos(sumar(ordenes, 'precio_sugerido'))}</span></div>
      <div class="fila-resumen total"><span>Total cobrado</span><span>${formatPesos(sumar(ordenes, 'cobrado_real'))}</span></div>
      <div class="fila-resumen total" style="color:#276749"><span>💚 Total utilidades</span><span>${formatPesos(totalUtilidades)}</span></div>
    </div>

    ${alertasHTML}

    <h3>📋 Todas las órdenes</h3>
    ${ordenes.map(o => {
      const aprobada = o.estado_aprobacion === 'aprobada';
      return `
      <div class="tarjeta-orden">
        <div class="orden-numero">${escapeHtml(o.numero_orden)}</div>
        <div class="orden-cliente">${escapeHtml(o.cliente)}</div>
        <div class="orden-descripcion">${escapeHtml(o.descripcion)}</div>
        <div class="orden-footer">
          <span class="badge ${escapeHtml(o.estado)}">${escapeHtml(o.estado)}</span>
          <span class="badge ${aprobada ? 'cerrada' : 'cotizacion'}">
            ${aprobada ? '✅ Aprobada' : '⏳ Pendiente'}
          </span>
        </div>
        ${o.estado !== 'cerrada' ? `
        <button class="btn-principal ${aprobada ? 'naranja' : 'verde'}"
          style="margin-top:10px;font-size:14px;padding:10px"
          onclick="cambiarAprobacion(${Number(o.id)}, '${aprobada ? 'pendiente' : 'aprobada'}')">
          ${aprobada ? '↩️ Marcar como pendiente' : '✅ Marcar como aprobada'}
        </button>` : ''}
      </div>`;
    }).join('')}

    <h3>📥 Exportar datos</h3>
    <button class="btn-principal" onclick="exportarExcel()">
      📊 Descargar Excel con todas las órdenes
    </button>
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
  if (ordenesDashboard.length === 0) { alert('No hay órdenes para exportar'); return; }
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
// BORRAR ORDEN
// =============================================
async function borrarOrden() {
  if (!confirm(`¿Estás seguro de que quieres borrar la cotización ${ordenActual.orden.numero_orden} de ${ordenActual.orden.cliente}?\n\nDejará de aparecer en la app.`)) return;

  const resultado = await guardar('eliminarOrden', { id: ordenActualId }, 'Borrando…');
  if (!resultado) return;
  ordenActual = null;
  ordenActualId = null;
  alert('✅ Cotización borrada correctamente');
  mostrarPantalla('pantalla-inicio');
}

// =============================================
// PANTALLA: ABONOS
// =============================================
function abrirAbonos() {
  activarPantalla('pantalla-abonos');
  resetearCampos('pantalla-abonos');
  pintarAbonos();
}

function pintarAbonos() {
  const { orden, abonos, totales } = ordenActual;
  const falta = (orden.precio_sugerido || 0) - totales.abonado;

  document.getElementById('abonos-orden-info').textContent = `${orden.numero_orden} - ${orden.cliente}`;
  document.getElementById('resumen-cobro').innerHTML = `
    ${filaResumen('💰 Valor a cobrar', formatPesos(orden.precio_sugerido))}
    ${filaResumen('✅ Total abonado', formatPesos(totales.abonado))}
    <div class="fila-resumen total" style="color:${falta > 0 ? '#e53e3e' : '#276749'}">
      <span>${falta > 0 ? '⏳ Falta por cobrar' : '✅ Pagado completo'}</span>
      <span>${formatPesos(Math.abs(falta))}</span>
    </div>
  `;
  document.getElementById('lista-abonos-detalle').innerHTML = abonos.length === 0
    ? '<p class="cargando">No hay abonos registrados</p>'
    : abonos.map(a => `
        <div class="tarjeta-orden">
          <div class="orden-cliente">${formatPesos(a.valor)}</div>
          <div class="orden-descripcion">${escapeHtml(a.nota || 'Sin nota')}</div>
          <div class="orden-numero">${a.created_at ? escapeHtml(new Date(a.created_at).toLocaleDateString('es-CO')) : ''}</div>
        </div>
      `).join('');
}

async function guardarAbono() {
  const valor = Math.round(Number(document.getElementById('valor-abono').value)) || 0;
  if (valor <= 0) { alert('Por favor escribe el valor del abono'); return; }

  const resultado = await guardar('registrarAbono', {
    orden_id: ordenActualId,
    valor,
    nota: document.getElementById('nota-abono').value.trim()
  }, 'Guardando abono…');
  if (!resultado) return;

  resetearCampos('pantalla-abonos');
  avisarGuardado(resultado, '✅ Abono guardado');

  // Los totales anteriores ya no valen: se vuelven a pedir.
  ordenActual = null;
  document.getElementById('resumen-cobro').innerHTML = '';
  const id = ordenActualId;
  cargarEn(
    document.getElementById('lista-abonos-detalle'),
    () => leerApi('obtenerOrden', { id }),
    datos => { ordenActual = datos; pintarAbonos(); }
  );
}

// =============================================
// CERRAR ORDEN
// =============================================
async function cerrarOrden() {
  const { orden, totales } = ordenActual;
  // Mismo criterio que accionCerrarOrden_ en el servidor.
  const cobradoFinal = totales.abonado > 0 ? totales.abonado : orden.cobrado_real || orden.precio_sugerido;
  const ganancia = cobradoFinal - totales.gastado;
  const margen = cobradoFinal > 0 ? (ganancia / cobradoFinal * 100).toFixed(1) : 0;

  const confirmado = confirm(
    `¿Cerrar esta orden?\n\n` +
    `💰 Cobrado: ${formatPesos(cobradoFinal)}\n` +
    `💸 Gastado en materiales: ${formatPesos(totales.gastado)}\n` +
    `✅ Ganancia: ${formatPesos(ganancia)}\n` +
    `📊 Margen: ${margen}%\n\n` +
    `Una vez cerrada quedará en el análisis de ganancia.`
  );
  if (!confirmado) return;

  const resultado = await guardar('cerrarOrden', { id: ordenActualId }, 'Cerrando orden…');
  if (!resultado) return;
  alert('✅ Orden cerrada correctamente');
  cargarDetalle(ordenActualId);
}

// =============================================
// INICIAR APP
// =============================================
function iniciarApp() {
  document.getElementById('franja-prueba').hidden = !ES_PRUEBA;
  if (!URL_API) activarPantalla('pantalla-sin-configurar');
  else if (!claveActual()) pedirClave();
  else mostrarPantalla('pantalla-inicio');
}

iniciarApp();
