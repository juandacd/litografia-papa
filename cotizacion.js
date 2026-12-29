// =============================================
// PANTALLA: NUEVA COTIZACIÓN
// =============================================
// Lo escrito vive en el objeto "cotizacion"; la pantalla se pinta a partir de
// él. Al escribir solo se actualizan los textos que cambian (refrescar...),
// para no perder el cursor.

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

// Los que se ofrecen de entrada; el resto sale con "Ver más".
const COSTOS_PRINCIPALES = [
  'Diseño', 'CTP', 'Papel carátula', 'Papel interior',
  'Impresión litográfica', 'Impresión digital', 'Acabado', 'Cortes y ref.'
];

// Costos que además son un dato del PDF. Se escriben juntos, una sola vez. Si
// el trabajo no lleva ese costo, el dato se puede escribir en "Datos para el PDF".
const DETALLES = {
  'Papel carátula': { campo: 'papelCaratula', titulo: 'Material', pregunta: '¿Qué material?', ejemplo: 'Ej: Propalcote 150 grs' },
  'Papel interior': { campo: 'papelCaratula', titulo: 'Material', pregunta: '¿Qué material?', ejemplo: 'Ej: Propalcote 150 grs' },
  'Acabado': { campo: 'acabado', titulo: 'Acabados', pregunta: '¿Cuáles acabados?', ejemplo: 'Ej: Laminado mate' }
};

// Los mismos valores por defecto que DEFECTOS en apps-script/Code.gs
const PORCENTAJES_DEFECTO = { indirectos: 12, margen: 30, retefuente: 6 };
const PAGO_DEFECTO = '50% al contratar y 50% contra entrega.';

let cotizacion = null;
let cotizacionTocada = false; // hay algo escrito sin guardar
let seccionesCotizacion = new Set();
let clientesConocidos = [];   // para sugerir mientras se escribe

function cotizacionVacia() {
  return {
    cliente: '', descripcion: '', cantidad: '', fecha: '',
    items: [], // { componente, valor, libre }  libre: el nombre lo escribe el usuario
    pdf: {
      trabajo: '', tamano: '', tintaInterna: '',
      papelCaratula: '', acabado: '', pago: PAGO_DEFECTO, notas: ''
    },
    trabajoEditado: false, // mientras sea false, "Servicio" copia la descripción
    extras: [], // { nombre, valor }
    indirectos: String(PORCENTAJES_DEFECTO.indirectos),
    margen: String(PORCENTAJES_DEFECTO.margen),
    aplicaRete: false,
    retefuente: String(PORCENTAJES_DEFECTO.retefuente),
    verMas: false,
    copiadaDe: '' // número de la orden, si viene de "Hacer otra igual"
  };
}

function abrirCotizacion(inicial = cotizacionVacia(), secciones = ['pedido']) {
  cotizacion = inicial;
  cotizacionTocada = false;
  seccionesCotizacion = new Set(secciones);
  navegar('nueva');
}

/** Copia la orden abierta, menos la fecha y los pagos. No guarda nada todavía. */
function hacerOtraIgual() {
  const { orden, items } = ordenActual;
  const c = cotizacionVacia();
  const viejos = orden.campos_pdf || {};
  const texto = valor => String(valor ?? '');
  const porcentaje = (valor, defecto) => String(valor ?? defecto).replace('.', ',');

  c.copiadaDe = orden.numero_orden;
  c.cliente = texto(orden.cliente);
  c.descripcion = texto(orden.descripcion);
  c.cantidad = orden.cantidad > 1 ? formatMiles(orden.cantidad) : '';

  const usados = new Set();
  c.items = items.map(({ componente, valor }) => {
    // Un nombre propio o repetido se copia como "Otro costo".
    const libre = !COMPONENTES.includes(componente) || usados.has(componente);
    usados.add(componente);
    return { componente, valor: Math.round(valor), libre };
  });

  Object.keys(c.pdf).forEach(campo => { c.pdf[campo] = texto(viejos[campo]); });
  c.pdf.pago = texto(viejos.pago || viejos.formaPago || PAGO_DEFECTO); // formaPago: nombre antiguo
  c.pdf.papelCaratula = c.pdf.papelCaratula || texto(viejos.papelInterior); // órdenes antiguas
  const trabajoAutomatico = c.descripcion.slice(0, 300);
  c.pdf.trabajo = c.pdf.trabajo || trabajoAutomatico;
  c.trabajoEditado = c.pdf.trabajo !== trabajoAutomatico;
  c.extras = (viejos.extras || []).map(x => ({ nombre: texto(x.nombre || x.label), valor: texto(x.valor) }));

  c.indirectos = porcentaje(orden.porcentaje_indirectos, PORCENTAJES_DEFECTO.indirectos);
  c.margen = porcentaje(orden.porcentaje_margen, PORCENTAJES_DEFECTO.margen);
  c.aplicaRete = Boolean(orden.aplica_retefuente);
  c.retefuente = porcentaje(orden.porcentaje_retefuente, PORCENTAJES_DEFECTO.retefuente);

  abrirCotizacion(c, ['pedido', 'costos']);
}

function olvidarCotizacion() {
  cotizacion = null;
  cotizacionTocada = false;
}

// ---------------------------------------------
// Pintar
// ---------------------------------------------
function htmlCampo(id, etiqueta, valor, atributos) {
  return `<label>${escapeHtml(etiqueta)}
    <input class="campo" type="text" id="${id}" value="${escapeHtml(valor)}" ${atributos} /></label>`;
}

function htmlCosto(item, n) {
  let detalle = !item.libre && DETALLES[item.componente];
  // Dos costos pueden compartir un dato (los dos papeles): se pregunta una sola vez.
  if (detalle && cotizacion.items.findIndex(i => !i.libre && DETALLES[i.componente]?.campo === detalle.campo) !== n) detalle = null;
  return `
    <div class="costo">
      <div class="titulo">
        <label for="${item.libre ? 'nombre' : 'costo'}-${n}">${item.libre ? 'Otro costo' : escapeHtml(item.componente)}</label>
        <button class="btn-quitar" data-quitar-costo="${n}" aria-label="Quitar ${escapeHtml(item.componente || 'costo')}">✕</button>
      </div>
      ${item.libre ? `<input class="campo" type="text" id="nombre-${n}" data-nombre="${n}" maxlength="200"
        placeholder="¿Qué es?" value="${escapeHtml(item.componente)}" />` : ''}
      ${htmlPlata(`costo-${n}`, item.valor, `Valor de ${item.componente || 'otro costo'}`, `data-costo="${n}"`)}
      ${detalle ? `<label>${detalle.pregunta} <small>sale en el PDF</small>
        <input class="campo" type="text" id="pdf-${detalle.campo}" data-pdf="${detalle.campo}" maxlength="300"
          placeholder="${detalle.ejemplo}" value="${escapeHtml(cotizacion.pdf[detalle.campo])}" /></label>` : ''}
    </div>`;
}

function pintarCotizacion() {
  const c = cotizacion;
  const contenedor = document.getElementById('cotizacion-contenido');
  const altura = window.scrollY;
  const usados = new Set(c.items.filter(i => !i.libre).map(i => i.componente));
  const ofrecidos = c.verMas
    ? [...COSTOS_PRINCIPALES, ...COMPONENTES.filter(x => !COSTOS_PRINCIPALES.includes(x))]
    : COSTOS_PRINCIPALES;
  const pdf = (campo, etiqueta, ejemplo) =>
    htmlCampo(`pdf-${campo}`, etiqueta, c.pdf[campo], `data-pdf="${campo}" maxlength="300" placeholder="${ejemplo}"`);
  const seccion = (clave, titulo, contenido) =>
    htmlSeccion(clave, titulo, '', contenido, seccionesCotizacion.has(clave));

  document.getElementById('cotizacion-titulo').textContent = c.copiadaDe ? 'Otra igual' : 'Nueva cotización';
  contenedor.innerHTML = `
    ${c.copiadaDe ? `<div class="alerta naranja">📋 Copiada de ${escapeHtml(c.copiadaDe)}
      <p>Revise la cantidad, los costos y la fecha.</p></div>` : ''}
    ${seccion('pedido', '1. El pedido', `
      ${htmlCampo('cot-cliente', 'Cliente', c.cliente, 'data-campo="cliente" maxlength="200" placeholder="Nombre del cliente" list="clientes" autocomplete="off"')}
      <datalist id="clientes">${clientesConocidos.map(x => `<option value="${escapeHtml(x)}"></option>`).join('')}</datalist>
      ${htmlCampo('cot-descripcion', '¿Qué hay que hacer?', c.descripcion, 'data-campo="descripcion" maxlength="1000" placeholder="Ej: Volantes media carta"')}
      ${htmlCampo('cot-cantidad', 'Cantidad', c.cantidad, 'data-campo="cantidad" data-miles inputmode="numeric" autocomplete="off" placeholder="Ej: 1.000"')}
      <label>Fecha de entrega <input class="campo" type="date" id="cot-fecha" data-campo="fecha" value="${escapeHtml(c.fecha)}" /></label>
    `)}
    ${seccion('costos', '2. Los costos', `
      ${c.items.map((item, n) => htmlCosto(item, n)).join('')}
      <p><b>${c.items.length ? '¿Lleva algo más?' : 'Toque lo que lleva este trabajo'}</b></p>
      <div class="chips">
        ${ofrecidos.filter(x => !usados.has(x)).map(x => `<button class="chip" data-agregar="${escapeHtml(x)}">+ ${escapeHtml(x)}</button>`).join('')}
        ${c.verMas ? '' : '<button class="chip" data-hacer="verMas">Ver más…</button>'}
        <button class="chip" data-hacer="otroCosto">+ Otro costo</button>
      </div>
      <p class="error" id="error-costos" role="alert"></p>
    `)}
    ${seccion('pdf', '3. Datos para el PDF', `
      ${pdf('trabajo', 'Servicio', 'Ej: Volantes full color')}
      ${pdf('tamano', 'Tamaño', 'Ej: 22 x 17 cms')}
      ${pdf('tintaInterna', 'Tintas', 'Ej: Full color 4x0')}
      ${[...new Map(Object.values(DETALLES).map(x => [x.campo, x])).values()]
        .filter(x => ![...usados].some(u => DETALLES[u]?.campo === x.campo))
        .map(x => pdf(x.campo, x.titulo, x.ejemplo)).join('')}
      ${pdf('pago', 'Forma de pago', 'Ej: 50% al contratar, 50% entrega')}
      ${pdf('notas', 'Notas adicionales', 'Ej: Diseño suministrado por el cliente')}
      ${c.extras.map((x, n) => `
        <div class="costo">
          <div class="titulo"><label for="extra-nombre-${n}">Otro dato</label>
            <button class="btn-quitar" data-quitar-extra="${n}" aria-label="Quitar este dato">✕</button></div>
          <input class="campo" type="text" id="extra-nombre-${n}" data-extra="${n}" data-parte="nombre" maxlength="100"
            placeholder="Nombre. Ej: Empaque" value="${escapeHtml(x.nombre)}" />
          <input class="campo" type="text" id="extra-valor-${n}" data-extra="${n}" data-parte="valor" maxlength="300"
            placeholder="Ej: Paquetes de 50" aria-label="Valor del dato" value="${escapeHtml(x.valor)}" />
        </div>`).join('')}
      <button class="btn claro" data-hacer="otroDato">+ Agregar otro dato</button>
    `)}
    ${seccion('porcentajes', '4. Ganancia', `
      ${htmlCampo('cot-indirectos', 'Costos indirectos (%)', c.indirectos, `data-campo="indirectos" inputmode="decimal" autocomplete="off" placeholder="${PORCENTAJES_DEFECTO.indirectos}"`)}
      ${htmlCampo('cot-margen', 'Margen de ganancia (%)', c.margen, `data-campo="margen" inputmode="decimal" autocomplete="off" placeholder="${PORCENTAJES_DEFECTO.margen}"`)}
      <label class="marcar"><input type="checkbox" id="cot-aplica-rete" ${c.aplicaRete ? 'checked' : ''} /> Aplicar retefuente</label>
      ${c.aplicaRete ? htmlCampo('cot-retefuente', 'Retefuente (%)', c.retefuente, `data-campo="retefuente" inputmode="decimal" autocomplete="off" placeholder="${PORCENTAJES_DEFECTO.retefuente}"`) : ''}
    `)}
  `;
  recordarSecciones(contenedor, seccionesCotizacion);
  refrescarCotizacion();
  window.scrollTo(0, altura);
}

// ---------------------------------------------
// Precio
// ---------------------------------------------
/** "12,5" -> 12.5. Vacío = valor por defecto. El 0 es válido. NaN si no es un número. */
function leerPorcentaje(texto, defecto) {
  const t = String(texto).trim().replace(',', '.');
  return t === '' ? defecto : Number(t);
}

/** Lo que afecta el precio. Lo usan la vista previa y el guardado, para que siempre coincidan. */
function leerDatosPrecio() {
  const c = cotizacion;
  return {
    items: c.items.filter(i => i.valor > 0),
    cantidad: c.cantidad === '' ? 1 : leerMiles(c.cantidad),
    pctIndirectos: leerPorcentaje(c.indirectos, PORCENTAJES_DEFECTO.indirectos),
    pctMargen: leerPorcentaje(c.margen, PORCENTAJES_DEFECTO.margen),
    aplicaRete: c.aplicaRete,
    pctRete: leerPorcentaje(c.retefuente, PORCENTAJES_DEFECTO.retefuente)
  };
}

function precioCotizacion(d) {
  const base = d.items.reduce((suma, i) => suma + i.valor, 0);
  return calcularPrecio(base, d.pctIndirectos, d.pctMargen, d.aplicaRete, d.pctRete);
}

function refrescarCotizacion() {
  const c = cotizacion;
  const d = leerDatosPrecio();
  const precio = precioCotizacion(d);
  const resumen = (clave, texto) => { document.querySelector(`#cotizacion-contenido [data-resumen="${clave}"]`).textContent = texto; };

  document.getElementById('cot-total').textContent = formatPesos(precio.total);
  document.getElementById('cot-unitario').textContent = d.cantidad > 1 ? `${formatPesos(precio.total / d.cantidad)} cada uno` : '';

  resumen('pedido', [c.cliente, c.descripcion].filter(Boolean).join(' · ') || 'Cliente, cantidad y fecha');
  resumen('costos', d.items.length
    ? `${d.items.length} ${d.items.length === 1 ? 'costo' : 'costos'} por ${formatPesos(precio.costo_base)}`
    : 'Papel, impresión, acabados…');
  resumen('pdf', [c.pdf.trabajo, c.pdf.tamano, c.pdf.tintaInterna].filter(Boolean).join(' · ') || 'Tamaño, tintas y forma de pago');
  resumen('porcentajes', `Indirectos ${d.pctIndirectos || 0}% · Margen ${d.pctMargen || 0}% · ${d.aplicaRete ? `Retefuente ${d.pctRete || 0}%` : 'Sin retefuente'}`);
}

function verCuenta() {
  const d = leerDatosPrecio();
  const precio = precioCotizacion(d);
  abrirHoja(`
    <h2>Así va la cuenta</h2>
    <div>
      ${d.items.map(i => htmlLinea(i.componente || 'Otro costo', formatPesos(i.valor))).join('')}
      ${htmlLinea('Costo base', formatPesos(precio.costo_base))}
      ${htmlLinea(`+ Indirectos (${d.pctIndirectos || 0}%)`, formatPesos(precio.indirectos))}
      ${htmlLinea(`+ Margen (${d.pctMargen || 0}%)`, formatPesos(precio.margen))}
      ${d.aplicaRete ? htmlLinea(`+ Retefuente (${d.pctRete || 0}%)`, formatPesos(precio.retefuente)) : ''}
      ${precio.redondeo ? htmlLinea('+ Redondeo', formatPesos(precio.redondeo)) : ''}
      ${htmlLinea('Total', formatPesos(precio.total), 'total')}
      ${d.cantidad > 1 ? htmlLinea('Cada uno', formatPesos(precio.total / d.cantidad)) : ''}
    </div>
    <button class="btn" onclick="cerrarHoja()">Entendido</button>
  `);
}

// ---------------------------------------------
// Escribir y tocar
// ---------------------------------------------
document.getElementById('cotizacion-contenido').addEventListener('input', e => {
  const c = cotizacion;
  const campo = e.target;
  const d = campo.dataset;
  cotizacionTocada = true;

  if (campo.id === 'cot-aplica-rete') {
    c.aplicaRete = campo.checked;
    pintarCotizacion();
    return;
  }
  if (d.campo) c[d.campo] = campo.value;
  else if (d.pdf) c.pdf[d.pdf] = campo.value;
  else if (d.costo) c.items[d.costo].valor = leerMiles(campo.value);
  else if (d.nombre) c.items[d.nombre].componente = campo.value;
  else if (d.extra) c.extras[d.extra][d.parte] = campo.value;

  if (d.pdf === 'trabajo') c.trabajoEditado = true;
  if (d.campo === 'descripcion' && !c.trabajoEditado) {
    c.pdf.trabajo = c.descripcion.slice(0, 300);
    document.getElementById('pdf-trabajo').value = c.pdf.trabajo;
  }
  if (d.costo) document.getElementById('error-costos').textContent = '';
  refrescarCotizacion();
});

document.getElementById('cotizacion-contenido').addEventListener('click', e => {
  const boton = e.target.closest('button');
  if (!boton) return;
  const c = cotizacion;
  const d = boton.dataset;
  let enfocar = '';

  if (d.agregar) {
    c.items.push({ componente: d.agregar, valor: 0, libre: false });
    enfocar = `costo-${c.items.length - 1}`;
  } else if (d.quitarCosto) {
    const [quitado] = c.items.splice(d.quitarCosto, 1);
    // El papel o acabado que se quita tampoco debe salir en el PDF.
    const campo = !quitado.libre && DETALLES[quitado.componente]?.campo;
    if (campo && !c.items.some(i => !i.libre && DETALLES[i.componente]?.campo === campo)) c.pdf[campo] = '';
  } else if (d.quitarExtra) {
    c.extras.splice(d.quitarExtra, 1);
  } else if (d.hacer === 'verMas') {
    c.verMas = true;
  } else if (d.hacer === 'otroCosto') {
    c.items.push({ componente: '', valor: 0, libre: true });
    enfocar = `nombre-${c.items.length - 1}`;
  } else if (d.hacer === 'otroDato') {
    c.extras.push({ nombre: '', valor: '' });
    enfocar = `extra-nombre-${c.extras.length - 1}`;
  }
  if (d.hacer !== 'verMas') cotizacionTocada = true;
  pintarCotizacion();
  if (enfocar) document.getElementById(enfocar).focus();
});

// ---------------------------------------------
// Guardar
// ---------------------------------------------
/** Lista de [id del campo, mensaje]. Vacía si todo está bien. */
function revisarCotizacion() {
  const c = cotizacion;
  const d = leerDatosPrecio();
  const errores = [];
  if (!c.cliente.trim()) errores.push(['cot-cliente', 'Escriba el nombre del cliente.']);
  if (d.cantidad < 1 || d.cantidad > 10000000) errores.push(['cot-cantidad', 'La cantidad debe estar entre 1 y 10.000.000.']);
  c.items.forEach((item, n) => {
    if (item.libre && item.valor > 0 && !item.componente.trim()) errores.push([`nombre-${n}`, 'Escriba qué es este costo, o quítelo.']);
  });
  if (d.items.length === 0) errores.push(['error-costos', 'Agregue por lo menos un costo con su valor.']);
  c.extras.forEach((x, n) => {
    if (!x.nombre.trim() && x.valor.trim()) errores.push([`extra-nombre-${n}`, 'Escriba el nombre del dato, o quítelo.']);
    if (x.nombre.trim() && !x.valor.trim()) errores.push([`extra-valor-${n}`, 'Escriba el dato, o quítelo.']);
  });
  const porcentaje = (id, valor, maximo) => {
    if (!(valor >= 0 && valor <= maximo)) errores.push([id, `Escriba un número entre 0 y ${maximo}.`]);
  };
  porcentaje('cot-indirectos', d.pctIndirectos, 1000);
  porcentaje('cot-margen', d.pctMargen, 1000);
  if (d.aplicaRete) porcentaje('cot-retefuente', d.pctRete, 100);
  return errores;
}

async function guardarCotizacion() {
  const errores = revisarCotizacion();
  if (errores.length) {
    errores.forEach(([id, texto]) => {
      const campo = document.getElementById(id);
      if (id === 'error-costos') {
        campo.textContent = texto;
        campo.closest('details').open = true;
      } else {
        marcarError(campo, texto);
      }
    });
    const primero = document.getElementById(errores[0][0]);
    primero.scrollIntoView({ block: 'center' });
    if (primero.matches('input')) primero.focus({ preventScroll: true });
    return;
  }

  const c = cotizacion;
  const d = leerDatosPrecio();
  const campos = {};
  Object.keys(c.pdf).forEach(k => { campos[k] = c.pdf[k].trim(); });
  campos.extras = c.extras
    .map(x => ({ nombre: x.nombre.trim(), valor: x.valor.trim() }))
    .filter(x => x.nombre && x.valor);

  const resultado = await guardar('crearCotizacion', {
    orden: {
      cliente: c.cliente.trim(),
      descripcion: c.descripcion.trim(),
      fecha_entrega: c.fecha || null,
      cantidad: d.cantidad,
      porcentaje_indirectos: d.pctIndirectos,
      porcentaje_margen: d.pctMargen,
      aplica_retefuente: d.aplicaRete,
      porcentaje_retefuente: d.aplicaRete ? d.pctRete : null,
      campos_pdf: campos
    },
    items: d.items.map(i => ({ componente: i.componente.trim(), valor: i.valor }))
  }, 'Guardando cotización…');
  if (!resultado) return;

  cotizacionTocada = false;
  ordenActual = null;
  const { orden } = resultado.data;
  if (orden) navegar('detalle', orden.id, { reemplazar: true }); // atrás ya no vuelve al formulario
  else await irAInicio();
  avisarGuardado(resultado, 'Cotización guardada. Ya la puede enviar.');
}
