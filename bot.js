'use strict';
/* Bot de ventas · etapa 1 (25/12, pedido de Joaquín: "precios, stock y productos salen de la base del CRM o de un archivo que yo
   pueda editar desde el panel. Nunca inventar"). Esta pantalla es SOLO lo que el bot va a saber; todavía no responde a nadie.
   1) Información del negocio: textos por tema, guardados en la base (config 'bot_info'). Tema vacío = el bot no tiene el dato y deriva.
   2) Productos y precios: precio, si se ofrece y notas de cada producto (tabla productos). El stock es el mismo de Más → Stock.
   3) "Lo que va a leer el bot": el texto armado con todo lo anterior, para revisarlo de un vistazo.
   Necesita db/conexiones/bot-01-base.sql. Se carga después de secciones.js (usa MENU, TITULOS, VISTAS, h, ico, kpi, esqueleto, toast, pesos, PROD). */

const BOT_SQL = 'db/conexiones/bot-01-base.sql';
const BOT_CAMPOS = [
  ['horarios', 'Horarios de atención', 'Días y horas en que atienden, entregan o se puede retirar.'],
  ['retiro', 'Dirección y retiro', 'Dónde se retira y cómo coordinar.'],
  ['envios', 'Envíos y zonas', 'A dónde llegan, con qué y cuánto cuesta en cada zona.'],
  ['plazos', 'Plazos de entrega', 'Cuánto demora cada tipo de producto desde que se confirma el pago.'],
  ['pagos', 'Formas de pago', 'Medios de pago, recargos, seña. Si querés que el bot pase él mismo los datos para transferir, pegalos acá completos (banco, titular, cuenta, moneda): los copia tal cual. Si no están, le pasa el chat a una persona.'],
  ['garantia', 'Garantía y devoluciones', 'Qué cubre y por cuánto tiempo. Un reclamo siempre pasa a una persona.'],
  ['gimnasios', 'Oferta para gimnasios y clubes', 'El bot la cuenta sin prometer un porcentaje: el número lo confirmás vos.'],
  ['otros', 'Otros datos', 'Instalación, uso, mantenimiento, sesiones a domicilio… lo que te pregunten seguido.']];
const BOT_CAT = { piscina: 'Piscinas de agua fría', sauna: 'Saunas', sesion: 'Sesiones a domicilio' };

// Lo último que se leyó y lo que escribiste sin guardar: si la pantalla se redibuja (llegó un mensaje nuevo) no se pierde nada.
let BOT = null;   // { info: {campo: texto}, prod: [filas], estado: {…} | null, sinGuardar: {campo: texto}, t }

const botFalta = m => /does not exist|schema cache|column .* not|relation/i.test(String(m || ''));
async function botCargar() {
  const [inf, prod, est] = await Promise.all([
    db.from('config').select('valor').eq('clave', 'bot_info').maybeSingle(),
    db.from('productos').select('codigo,nombre,categoria,precio_lista,promo_precio,promo_hasta,ofrecible,bot_notas,stock').order('id'),   // precio_lista: el mismo precio de lista del resto del CRM
    db.from('config').select('valor').eq('clave', 'bot').maybeSingle()]);
  if (prod.error) throw new Error(botFalta(prod.error.message) ? 'Todavía no está instalada la base del bot (falta correr ' + BOT_SQL + ').' : prod.error.message);
  if (inf.error) throw new Error(inf.error.message);
  const campos = (inf.data && inf.data.valor && inf.data.valor.campos) || {};
  return { info: Object.fromEntries(BOT_CAMPOS.map(([k]) => [k, String(campos[k] || '')])), prod: (prod.data || []).map(({ precio_lista, ...p }) => ({ ...p, precio: precio_lista ?? null })),
    estado: est.data && est.data.valor && typeof est.data.valor === 'object' ? est.data.valor : null, sinGuardar: (BOT && BOT.sinGuardar) || {}, t: Date.now() };
}

/* El texto que va a leer el bot. Regla: lo que no está acá, el bot no lo sabe (y entonces deriva a una persona). */
function botStockTexto(p) {
  if (p.ofrecible === false) return 'NO SE OFRECE';
  if (p.categoria === 'sesion') return 'servicio: día y hora se coordinan con una persona';
  if (p.stock == null) return 'stock sin controlar: no afirmar disponibilidad, se confirma con una persona';
  return p.stock > 0 ? 'hay stock' : 'SIN STOCK';
}
/* Promoción con vencimiento: mientras vale, el bot dice ese precio; el día después del vencimiento vuelve solo al precio de lista. */
const botHoyUy = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);   // el día de hoy en Uruguay
function botPromo(p) {
  if (p.promo_precio == null || p.promo_precio === '' || !(Number(p.promo_precio) > 0)) return null;
  const hasta = p.promo_hasta ? String(p.promo_hasta).slice(0, 10) : null;
  if (hasta && botHoyUy() > hasta) return null;
  return { precio: Number(p.promo_precio), hasta };
}
function botPrecioTexto(p) {
  if (p.precio == null) return 'precio: sin dato (derivar)';
  const pr = botPromo(p);
  if (!pr) return pesos(p.precio);
  const dia = pr.hasta ? ' hasta el ' + Number(pr.hasta.slice(8, 10)) + '/' + Number(pr.hasta.slice(5, 7)) + ' inclusive' : '';
  return 'PROMOCIÓN ' + pesos(pr.precio) + dia + ' (precio de lista ' + pesos(p.precio) + ')';
}
/* Con 3 unidades o menos el bot lo sabe y lo puede decir (igual que conocimiento.mjs → pocasUnidades). */
function botPocasUnidades(p) {
  const n = Number(p.stock);
  if (p.ofrecible === false || p.categoria === 'sesion' || p.stock == null || !(n > 0) || n > 3) return '';
  return n === 1 ? ' (queda 1 unidad)' : ' (quedan ' + n + ' unidades)';
}
function botContexto(info, prod) {
  const out = ['PRODUCTOS (precios en pesos uruguayos; lo que no figura acá no existe)'];
  const cats = [...new Set(prod.map(p => p.categoria || 'otros'))];
  for (const c of cats) {
    out.push('', (BOT_CAT[c] || 'Otros') + ':');
    for (const p of prod.filter(x => (x.categoria || 'otros') === c)) {
      out.push('- ' + p.nombre + ' · ' + botPrecioTexto(p) + ' · ' + botStockTexto(p) + botPocasUnidades(p));
      if ((p.bot_notas || '').trim()) out.push('  ' + p.bot_notas.trim().replace(/\n+/g, '\n  '));
    }
  }
  out.push('', 'INFORMACIÓN DEL NEGOCIO');
  for (const [k, t] of BOT_CAMPOS) out.push('', t + ':', (info[k] || '').trim() || '(sin dato: derivar a una persona)');
  return out.join('\n');
}

async function vBot(app, op) {   // op.sinTitulo: la dibuja el panel (bot-panel.js) como pestaña "Lo que sabe"
  if (!(op && op.sinTitulo)) app.append(h('h2', {}, 'Bot de ventas'));
  app.append(
    h('small', { class: 'intro' }, 'Lo que el bot va a saber para responder por WhatsApp, Instagram y Facebook. Lo que no esté escrito acá, no lo dice: le avisa al cliente y te lo pasa a vos.'));
  const zona = h('div', {}, esqueleto(4)); app.append(zona);
  if (!db) return zona.replaceChildren(vacio('Necesita la base conectada.'));
  if (BOT) botPintar(zona);
  if (BOT && Date.now() - BOT.t < 60e3) return;
  let fresco;
  try { fresco = await botCargar(); }
  catch (err) { if (!BOT && zona.isConnected) zona.replaceChildren(h('div', { class: 'banner bad', role: 'alert' }, ico('ban', 18), h('div', {}, textoError(err.message)))); return; }
  // si estás escribiendo en esta pantalla, lo recién leído se descarta (se vuelve a pedir la próxima vez): las casillas siguen atadas a lo que ves
  if (BOT && zona.isConnected && zona.contains(document.activeElement)) return;
  BOT = fresco;
  if (zona.isConnected) botPintar(zona);
}

function botPintar(zona) {
  const B = BOT, e = B.estado;
  const textoDe = k => k in B.sinGuardar ? B.sinGuardar[k] : B.info[k];
  const vacios = BOT_CAMPOS.filter(([k]) => !textoDe(k).trim()).length;
  const ofrece = B.prod.filter(p => p.ofrecible !== false), sinPrecio = ofrece.filter(p => p.precio == null).length;

  // ----- cómo está el bot (solo lectura: los interruptores están en la pestaña Control, bot-panel.js) -----
  const canales = e && e.canales ? Object.entries(e.canales).filter(([, v]) => v === true).map(([k]) => (CANALES[k] || [k])[0]) : [];
  const estado = h('div', { class: 'banner ' + (e && e.activo ? 'warn' : 'info') }, ico('bell', 18), h('div', {},
    e && e.activo ? 'El bot está prendido' + (e.modo === 'automatico' ? ' en modo automático' : ' en modo borrador') + (canales.length ? ' para ' + canales.join(', ') : '') + '. Lo que cambies acá lo usa en la próxima respuesta.'
      : 'El bot está apagado: no responde ni sugiere nada. Acá cargás lo que va a saber cuando lo prendas.'));

  const resumen = h('div', { class: 'kpis' }, kpi(ofrece.length, 'productos que ofrece'), kpi(sinPrecio, 'sin precio', sinPrecio ? 'bad' : 'ok'), kpi(vacios, 'temas sin dato', vacios ? 'warn' : 'ok'));

  // ----- información del negocio -----
  const guardarB = h('button', { type: 'button' }, 'Guardar información');
  const pend = h('small', { class: 'directo', 'aria-live': 'polite' });
  const marcar = () => { const n = Object.keys(B.sinGuardar).length; pend.textContent = n ? (n === 1 ? 'Hay 1 tema sin guardar.' : 'Hay ' + n + ' temas sin guardar.') : ''; guardarB.disabled = !n; };
  const campos = BOT_CAMPOS.map(([k, t, ayuda]) => {
    const ta = h('textarea', { rows: 3, id: 'bot-' + k, placeholder: 'Sin dato: si le preguntan esto, el bot deriva a una persona.' }, textoDe(k));
    ta.addEventListener('input', () => { ta.dataset.editado = '1'; if (ta.value === B.info[k]) delete B.sinGuardar[k]; else B.sinGuardar[k] = ta.value; marcar(); });
    return h('div', { class: 'bot-campo' }, h('label', { for: 'bot-' + k }, t), h('small', {}, ayuda), ta);
  });
  guardarB.onclick = async () => {
    const nuevo = Object.fromEntries(BOT_CAMPOS.map(([k]) => [k, textoDe(k).trim()]));
    guardarB.disabled = true; guardarB.textContent = 'Guardando…';
    const { error } = await db.from('config').upsert({ clave: 'bot_info', valor: { campos: nuevo, actualizado: new Date().toISOString() } });
    guardarB.textContent = 'Guardar información';
    if (error) { guardarB.disabled = false; return toast('No se guardó: ' + textoError(error.message) + ' Lo que escribiste sigue acá.'); }   // acá no hay reintento solo: se vuelve a tocar Guardar
    B.info = nuevo; B.sinGuardar = {}; toast('Información guardada');
    botPintar(zona);
  };
  const tarjetaInfo = h('div', { class: 'card bot-info' }, h('h3', {}, 'Información del negocio'),
    h('small', {}, 'Escribilo como se lo dirías a alguien nuevo del equipo. Si un tema queda vacío, el bot no inventa: deriva.'),
    ...campos, h('div', { class: 'row' }, guardarB, pend));
  marcar();

  // ----- productos y precios -----
  const fila = p => {
    const guardar = async (cambio, okTxt) => {
      const { precio, ...resto } = cambio, fila = 'precio' in cambio ? { ...resto, precio_lista: precio } : resto;   // en la base el precio se llama precio_lista
      const { error } = await db.from('productos').update(fila).eq('codigo', p.codigo);
      if (error) { toast('No se guardó: ' + textoError(error.message)); return false; }
      Object.assign(p, cambio); toast(okTxt); pintarAvisos(); refrescarResto(); return true;
    };
    const iP = h('input', { type: 'number', min: 0, step: 1, inputmode: 'numeric', placeholder: '—', value: p.precio ?? '', 'aria-label': 'Precio de ' + p.nombre });
    iP.addEventListener('input', () => { iP.dataset.editado = '1'; });
    iP.addEventListener('change', async () => {
      const v = iP.value.trim() === '' ? null : Math.round(+iP.value);
      if (v != null && !(v >= 0)) { iP.value = p.precio ?? ''; return toast('Precio inválido'); }
      if (v === p.precio) return;
      if (v == null) { iP.value = p.precio ?? ''; return toast('El precio no puede quedar vacío: es el precio de lista de todo el CRM. Para que el bot no lo ofrezca, apagá el interruptor.'); }
      if (v != null && p.precio > 0 && (v > p.precio * 1.5 || v < p.precio * 0.5) && !confirm(p.nombre + ': pasa de ' + pesos(p.precio) + ' a ' + pesos(v) + '. ¿Está bien?')) { iP.value = p.precio ?? ''; return; }
      if (!(await guardar({ precio: v }, 'Precio guardado'))) iP.value = p.precio ?? '';
      delete iP.dataset.editado;
    });
    // Promoción: precio y último día. Se guarda al salir de cualquiera de las dos casillas; vaciar el precio la quita.
    const iPr = h('input', { type: 'number', min: 0, step: 1, inputmode: 'numeric', placeholder: 'sin promo', value: p.promo_precio ?? '', 'aria-label': 'Precio de promoción de ' + p.nombre });
    const iHa = h('input', { type: 'date', value: p.promo_hasta ? String(p.promo_hasta).slice(0, 10) : '', 'aria-label': 'Último día de la promoción de ' + p.nombre });
    const promoAtras = () => { iPr.value = p.promo_precio ?? ''; iHa.value = p.promo_hasta ? String(p.promo_hasta).slice(0, 10) : ''; };
    const guardarPromo = async () => {
      const v = iPr.value.trim() === '' ? null : Math.round(+iPr.value), hasta = v == null ? null : (iHa.value || null);
      if (v != null && !(v > 0)) { promoAtras(); return toast('Precio de promoción inválido'); }
      if (v === (p.promo_precio ?? null) && hasta === (p.promo_hasta ? String(p.promo_hasta).slice(0, 10) : null)) return;
      if (v != null && p.precio != null && v >= p.precio && !confirm(p.nombre + ': la promoción (' + pesos(v) + ') no es más barata que el precio de lista (' + pesos(p.precio) + '). ¿Está bien?')) return promoAtras();
      if (v != null && !hasta && !confirm(p.nombre + ': la promoción queda sin fecha de fin (vale hasta que la quites). ¿Está bien?')) return promoAtras();
      if (!(await guardar({ promo_precio: v, promo_hasta: hasta }, v == null ? 'Promoción quitada' : 'Promoción guardada'))) return promoAtras();
      promoAtras();
    };
    iPr.addEventListener('change', guardarPromo); iHa.addEventListener('change', guardarPromo);
    const sw = h('input', { type: 'checkbox', role: 'switch', checked: p.ofrecible !== false, 'aria-label': 'El bot ofrece ' + p.nombre, onchange: async ev => {
      const on = ev.target.checked; ev.target.disabled = true;
      if (!(await guardar({ ofrecible: on }, on ? 'El bot lo ofrece' : 'El bot ya no lo ofrece'))) ev.target.checked = !on;
      ev.target.disabled = false;
    } });
    const notas = h('textarea', { rows: 2, placeholder: 'Medidas, capacidad, qué incluye, para quién sirve… Lo único que el bot sabe de este producto.', 'aria-label': 'Notas para el bot sobre ' + p.nombre }, p.bot_notas || '');
    notas.addEventListener('input', () => { notas.dataset.editado = '1'; });
    notas.addEventListener('change', async () => {
      const v = notas.value.trim() || null;
      if (v === (p.bot_notas || null)) return;
      if (await guardar({ bot_notas: v }, 'Notas guardadas')) delete notas.dataset.editado;
    });
    const coti = typeof PROD === 'object' && PROD[p.codigo];
    const stockTxt = p.categoria === 'sesion' ? 'Servicio' : p.stock == null ? 'Stock sin controlar' : p.stock > 0 ? 'Hay ' + p.stock : 'Sin stock';
    const avisos = h('div', { class: 'bot-avisos' });
    const caja = h('div', { class: 'bot-prod' },
      h('div', { class: 'row' }, h('span', { class: 'sp' }, h('b', {}, p.nombre), h('small', {}, p.codigo + ' · ' + stockTxt)), h('label', { class: 'bot-precio' }, '$', iP), sw),
      h('div', { class: 'row bot-promo' }, h('label', { class: 'bot-precio' }, 'Promo $', iPr), h('label', { class: 'bot-precio' }, 'hasta', iHa)),
      avisos, notas);
    function pintarAvisos() {   // se rehacen después de cada cambio: el aviso se va apenas lo corregís
      const on = p.ofrecible !== false;
      caja.classList.toggle('off', !on);
      avisos.replaceChildren(...sinVacios(
        coti && p.precio != null && coti.p !== p.precio ? h('small', { class: 'bot-aviso' }, '⚠️ El cotizador del CRM usa ' + pesos(coti.p) + ' para este producto. Tienen que decir lo mismo.') : null,
        on && botPromo(p) ? h('small', { class: 'bot-aviso' }, 'En promoción: el bot dice ' + pesos(botPromo(p).precio) + (botPromo(p).hasta ? ' hasta el ' + Number(p.promo_hasta.slice(8, 10)) + '/' + Number(p.promo_hasta.slice(5, 7)) + ' inclusive; al otro día vuelve solo a ' + pesos(p.precio) + '.' : ' hasta que quites la promoción.')) : null,
        on && p.promo_precio != null && !botPromo(p) ? h('small', { class: 'bot-aviso' }, 'La promoción venció: el bot usa el precio de lista.') : null,
        on && p.precio == null ? h('small', { class: 'bot-aviso' }, 'Sin precio: si preguntan cuánto sale, el bot deriva a una persona.') : null,
        on && p.stock === 0 && p.categoria !== 'sesion' ? h('small', { class: 'bot-aviso' }, 'Sin stock: el bot lo nombra pero avisa que no hay. Si no querés que lo nombre, apagalo.') : null));
    }
    pintarAvisos();
    return caja;
  };
  const lista = h('div', {}, B.prod.length ? B.prod.map(fila) : vacio('No hay productos cargados en la base.'));
  const tarjetaProd = h('div', { class: 'card bot-prods' }, h('h3', {}, 'Productos y precios'),
    h('small', {}, 'El precio se guarda al salir de la casilla, en pesos. El interruptor dice si el bot lo ofrece. El stock es el de Más → Stock: se cambia allá.'), lista);

  // ----- lo que va a leer el bot -----
  const pre = h('pre', { class: 'bot-pre' });
  const previa = h('details', { class: 'card bot-previa' }, h('summary', {}, 'Ver lo que va a leer el bot'),
    h('small', {}, 'Es todo lo que sabe de productos y del negocio. Muestra lo guardado, no lo que estás escribiendo.'), pre);
  const refrescarResto = () => {   // después de guardar algo: números de arriba y vista previa al día, sin redibujar las casillas
    pre.textContent = botContexto(B.info, B.prod);
    const o = B.prod.filter(p => p.ofrecible !== false), sp = o.filter(p => p.precio == null).length, v = BOT_CAMPOS.filter(([k]) => !B.info[k].trim()).length;
    resumen.replaceChildren(kpi(o.length, 'productos que ofrece'), kpi(sp, 'sin precio', sp ? 'bad' : 'ok'), kpi(v, 'temas sin dato', v ? 'warn' : 'ok'));
  };
  pre.textContent = botContexto(B.info, B.prod);

  const abierta = !!zona.querySelector('details.bot-previa[open]');
  zona.replaceChildren(estado, resumen, tarjetaInfo, tarjetaProd, previa);
  if (abierta) previa.open = true;
}

/* ---------- se anota sola en el menú (Sistema) y en las pantallas ---------- */
VISTAS.bot = vBot;
TITULOS.bot = 'Bot de ventas';
(() => { const sis = MENU.find(([t]) => t === 'Sistema'); if (sis && !sis[1].some(x => x[0] === 'bot')) sis[1].splice(1, 0, ['bot', 'message', 'Bot de ventas (borradores y control)']); })();
