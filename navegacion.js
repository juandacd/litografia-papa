// =============================================
// NAVEGACIÓN, HOJAS Y AVISOS
// =============================================
// Cada pantalla y cada hoja abierta es una entrada del historial. Así el botón
// atrás del celular cierra la hoja o vuelve a la pantalla anterior, en vez de
// salirse de la app. La primera entrada (n = 0) siempre es el inicio.

let actual = { n: 0, pantalla: 'inicio', id: null }; // dónde está el usuario
const hojas = [];      // hojas abiertas, la última es la de encima
let esperaPop = null;  // movimiento del historial pedido por la app

function navegar(pantalla, id = null, { reemplazar = false } = {}) {
  quitarAviso();
  actual = { n: reemplazar ? actual.n : actual.n + 1, pantalla, id };
  history[reemplazar ? 'replaceState' : 'pushState'](actual, '');
  pintarRuta();
}

/** Mueve el historial y espera a que termine. enSilencio: no repinta nada. */
function moverHistorial(delta, enSilencio = false) {
  return new Promise(listo => {
    esperaPop = { listo, enSilencio };
    history.go(delta);
  });
}

/** Igual que el botón atrás del celular. */
function volver() {
  if (esperaPop || ocupado) return; // un doble toque no debe retroceder dos veces
  if (actual.n > 0) moverHistorial(-1);
}

async function irAInicio() {
  if (actual.n > 0) await moverHistorial(-actual.n);
  else pintarRuta();
}

window.addEventListener('popstate', async evento => {
  const espera = esperaPop;
  esperaPop = null;
  if (espera && espera.enSilencio) { espera.listo(); return; }

  const destino = evento.state || { n: 0, pantalla: 'inicio', id: null };
  const delta = actual.n - destino.n;
  const cambiaPantalla = destino.pantalla !== actual.pantalla || destino.id !== actual.id;

  // Mientras se guarda no se puede salir de la pantalla.
  if (ocupado) { await moverHistorial(delta, true); return; }

  if (cambiaPantalla && actual.pantalla === 'nueva' && cotizacionTocada) {
    await moverHistorial(delta, true);
    if (espera) espera.listo();
    const salir = await preguntar({
      titulo: '¿Salir sin guardar?',
      texto: 'Lo que escribió en esta cotización se pierde.',
      si: 'Salir sin guardar',
      no: 'Seguir escribiendo',
      peligro: true
    });
    if (salir) {
      cotizacionTocada = false;
      await moverHistorial(-delta);
    }
    return;
  }

  while (hojas.length && hojas[hojas.length - 1].n > destino.n) quitarHoja();
  actual = destino;
  if (cambiaPantalla) {
    quitarAviso();
    pintarRuta();
  }
  if (espera) espera.listo();
});

// =============================================
// HOJAS (ventanas que suben desde abajo)
// =============================================
/**
 * Abre una hoja con el HTML dado (ya escapado). Se cierra con cerrarHoja(),
 * tocando afuera o con el botón atrás. alCerrar recibe el valor de cerrarHoja.
 */
function abrirHoja(html, alCerrar = () => {}) {
  const velo = document.createElement('div');
  velo.className = 'velo';
  velo.innerHTML = `<div class="hoja" role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
  velo.addEventListener('click', e => { if (e.target === velo) cerrarHoja(); });
  document.getElementById('hojas').appendChild(velo);

  actual = { ...actual, n: actual.n + 1 };
  history.pushState(actual, '');
  hojas.push({ n: actual.n, velo, alCerrar, valor: undefined, cerrando: false });
  soloLaDeEncima();
  const hoja = velo.firstElementChild;
  hoja.focus();
  return hoja;
}

async function cerrarHoja(valor) {
  const hoja = hojas[hojas.length - 1];
  if (!hoja || hoja.cerrando || esperaPop || ocupado) return;
  hoja.cerrando = true;
  hoja.valor = valor;
  await moverHistorial(-1);
}

function quitarHoja() {
  const hoja = hojas.pop();
  hoja.velo.remove();
  soloLaDeEncima();
  hoja.alCerrar(hoja.valor);
}

/** Lo que queda debajo de una hoja no se puede tocar. */
function soloLaDeEncima() {
  document.getElementById('pantallas').inert = hojas.length > 0;
  hojas.forEach((h, i) => { h.velo.inert = i < hojas.length - 1; });
}

/** Pregunta de sí o no. Cerrar la hoja o ir atrás equivale a "no". */
function preguntar({ titulo, texto = '', html = '', si, no = 'Cancelar', peligro = false }) {
  return new Promise(responder => {
    const boton = (valor, etiqueta, clase) => `<button class="btn ${clase}" data-valor="${valor}">${escapeHtml(etiqueta)}</button>`;
    const hoja = abrirHoja(`
      <h2>${escapeHtml(titulo)}</h2>
      ${texto ? `<p>${escapeHtml(texto)}</p>` : ''}
      ${html}
      ${peligro
        ? boton('no', no, '') + boton('si', si, 'claro peligro')
        : boton('si', si, 'verde') + boton('no', no, 'texto')}
    `, valor => responder(valor === true));
    hoja.querySelectorAll('[data-valor]').forEach(b => {
      b.onclick = () => cerrarHoja(b.dataset.valor === 'si');
    });
  });
}

/** Mensaje importante: se queda hasta que el usuario lo cierre. */
function mostrarMensaje(titulo, texto) {
  const hoja = abrirHoja(`
    <h2>${escapeHtml(titulo)}</h2>
    <p>${escapeHtml(texto)}</p>
    <button class="btn">Entendido</button>
  `);
  hoja.querySelector('button').onclick = () => cerrarHoja();
}

// =============================================
// AVISOS (desaparecen solos)
// =============================================
let relojAviso = null;

/** accion: { texto, hacer } agrega un botón, p. ej. "Deshacer". */
function avisar(texto, accion = null, segundos = 5) {
  quitarAviso();
  const aviso = document.createElement('div');
  aviso.className = 'aviso';
  aviso.setAttribute('role', 'status');
  const mensaje = document.createElement('span');
  mensaje.textContent = texto;
  aviso.appendChild(mensaje);
  if (accion) {
    const boton = document.createElement('button');
    boton.textContent = accion.texto;
    boton.onclick = () => { quitarAviso(); accion.hacer(); };
    aviso.appendChild(boton);
  } else {
    aviso.onclick = quitarAviso;
  }
  document.getElementById('avisos').appendChild(aviso);
  relojAviso = setTimeout(quitarAviso, segundos * 1000);
}

function quitarAviso() {
  clearTimeout(relojAviso);
  document.getElementById('avisos').innerHTML = '';
}
