/* Mercado Libre (8/12): solo el estado de cada venta de ML. Se actualiza solo: la sincronización consulta a Mercado Libre
   cada 30 minutos (base: ml_actualizar_envios) y esta pantalla trae los cambios cada minuto mientras está abierta. */
const ML_EST = { pending: 'Pendiente', handling: 'Preparando el envío', ready_to_ship: 'Listo para despachar', shipped: 'En camino', delivered: 'Entregado', not_delivered: 'No entregado', cancelled: 'Cancelado' };
const ML_SUB = { ready_to_print: 'etiqueta lista para imprimir', printed: 'etiqueta impresa', in_hub: 'en el centro de distribución', out_for_delivery: 'en reparto (llega hoy)',
  waiting_for_withdrawal: 'esperando que lo retire', soon_deliver: 'llega pronto', in_packing_list: 'en preparación', picked_up: 'retirado por el correo', delayed: 'demorado',
  receiver_absent: 'no había nadie', returning_to_sender: 'volviendo al vendedor', returned: 'devuelto', stolen: 'robado', lost: 'perdido', damaged: 'dañado', claimed_me: 'el comprador reclamó', bad_address: 'dirección incorrecta' };
const ML_GRUPOS = [['despachar', 'Para despachar', 'warn'], ['camino', 'En camino', ''], ['problema', 'Con problemas', 'bad'], ['entregadas', 'Entregadas (últimos 30 días)', 'ok'], ['canceladas', 'Canceladas', '']];
let ML_TIMER = null;
const sinMEestado = (v, m) => (m.tags || []).includes('no_shipping') ? ((m.tags || []).includes('delivered') || v.estado === 'Entregado' ? 'Entregado' : 'A coordinar con el comprador') : null;

const esVentaML = v => /^o:/.test(String(v.externo_id || '')) || v.pago === 'Mercado Libre';
function grupoML(v) {
  const s = (v.ml_envio || {}).estado;
  if (v.estado === 'Cancelado') return 'canceladas';
  if (s === 'not_delivered' || ['returning_to_sender', 'returned', 'lost', 'stolen', 'damaged', 'bad_address', 'claimed_me', 'delayed'].includes((v.ml_envio || {}).subestado)) return 'problema';
  if (v.estado === 'Entregado') return 'entregadas';
  if (v.estado === 'Enviado' || s === 'shipped') return 'camino';
  return 'despachar';
}
const haceRato = iso => { if (!iso) return ''; const m = Math.round((Date.now() - Date.parse(iso)) / 6e4); return m < 1 ? 'recién' : m < 60 ? 'hace ' + m + ' min' : m < 1440 ? 'hace ' + Math.round(m / 60) + ' h' : 'hace ' + Math.round(m / 1440) + ' d'; };
const fechaML = iso => iso ? fmtF(String(fechaLocalML(iso)).slice(0, 10)) : '';
const fechaLocalML = iso => { const d = new Date(iso); return isNaN(d) ? String(iso) : d.toLocaleString('sv-SE', { timeZone: 'America/Montevideo' }); };

function tarjetaML(v) {
  const m = v.ml_envio || {}, g = grupoML(v);
  const estado = v.estado === 'Cancelado' ? 'Cancelada' : ML_EST[m.estado] || (sinMEestado(v, m)) || (v.estado === 'Entregado' ? 'Entregado' : v.estado === 'Enviado' ? 'En camino' : 'Esperando datos de Mercado Libre');
  const sinME = (m.tags || []).includes('no_shipping');   // sin Mercado Envíos: la entrega se acuerda con el comprador
  const sub = sinME ? 'entrega acordada con el comprador (sin Mercado Envíos)' + ((m.tags || []).includes('delivered') ? ' · ML la tiene como entregada' : v.estado === 'Entregado' ? ' · en ML todavía figura sin confirmar' : '') : ML_SUB[m.subestado] || '';
  const linea = [
    'Vendida el ' + fmtF(v.fecha),
    g === 'entregadas' && (m.entregado || v.entregado_en) ? 'entregada el ' + (m.entregado ? fechaML(m.entregado) : fmtF(v.entregado_en)) : null,
    g === 'camino' && m.despachado ? 'despachada el ' + fechaML(m.despachado) : null,
    (g === 'despachar' || g === 'camino') && m.entrega_estimada ? 'llega aprox. el ' + fechaML(m.entrega_estimada) : null,
  ].filter(Boolean).join(' · ');
  return h('div', { class: 'card ml-venta ml-' + g },
    h('div', { class: 'row' }, h('div', { class: 'sp' }, h('b', {}, v.cliente), h('small', {}, resumenItems(v.items))), h('b', {}, pesos(v.total))),
    h('div', { class: 'ml-estado' }, h('span', { class: 'chip ml-chip-' + g }, estado), sub ? h('small', {}, sub) : null),
    h('small', {}, linea),
    h('small', { class: 'ml-meta' }, ['Orden ' + String(v.externo_id || '').replace(/^o:/, ''), m.seguimiento && 'seguimiento ' + m.seguimiento, m.actualizado && 'actualizado ' + haceRato(m.actualizado)].filter(Boolean).join(' · ')),
    v.empresa_id != null ? h('a', { href: '#/empresa/' + v.empresa_id }, 'Ver comprador') : null);
}

function vMercadoLibre(app) {
  app.append(volver('#/ventas', 'Ventas'), h('h2', {}, 'Mercado Libre'),
    h('small', { class: 'directo' }, 'Estado de cada venta de Mercado Libre. Se actualiza solo: el CRM consulta a Mercado Libre cada 30 minutos y esta pantalla se refresca cada minuto. Cuando ML marca una venta como entregada o cancelada, también cambia en Ventas.'));
  const l = S.ventas.filter(esVentaML), hace30 = sumar(hoy(), -30);
  if (!l.length) return app.append(vacio('Todavía no hay ventas de Mercado Libre.', 'cart'));
  const grupos = {}; for (const v of l) (grupos[grupoML(v)] = grupos[grupoML(v)] || []).push(v);
  if (grupos.entregadas) grupos.entregadas = grupos.entregadas.filter(v => String(v.entregado_en || v.fecha) >= hace30);
  const ult = l.map(v => (v.ml_envio || {}).actualizado).filter(Boolean).sort().pop();
  app.append(h('div', { class: 'kpis' }, ...ML_GRUPOS.filter(([k]) => k !== 'canceladas').map(([k, n, tono]) => kpi((grupos[k] || []).length, n.replace(' (últimos 30 días)', ' (30 días)').toLowerCase(), (grupos[k] || []).length ? tono : ''))),
    h('small', {}, ult ? 'Última consulta a Mercado Libre: ' + haceRato(ult) + '.' : 'Todavía no se consultó el estado a Mercado Libre: aparece después de la próxima sincronización (cada 30 min).'));
  for (const [k, n] of ML_GRUPOS) {
    const g = (grupos[k] || []).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) * (k === 'despachar' ? 1 : -1));
    if (!g.length) continue;
    app.append(h('h3', {}, n + ' (' + g.length + ')'), ...g.slice(0, k === 'canceladas' ? 5 : 30).map(tarjetaML));
  }
  // se refresca sola cada minuto mientras esta pantalla esté abierta
  clearInterval(ML_TIMER);
  ML_TIMER = setInterval(() => { if (!location.hash.startsWith('#/mercadolibre')) return clearInterval(ML_TIMER); if (document.visibilityState === 'visible' && typeof refrescarVentas === 'function') refrescarVentas(true, true); }, 60000);
  if (typeof refrescarVentas === 'function') refrescarVentas(false, true);
}
VISTAS.mercadolibre = vMercadoLibre;

/* ---------- 22/12 (pedido de Joaquín): "una sección que aparezcan las preguntas de mercado libre y los chats de las ventas"
   y "otra sección que lleguen las etiquetas para imprimir de las ventas". Todo adentro del CRM: responder abre la conversación
   del CRM (#/hilo) y la etiqueta se ve e imprime acá mismo, sin abrir Mercado Libre. ---------- */
const mlMsgs = () => todosMsgs().filter(m => m.canal === 'mercadolibre' && m.externo_id);
const nomML = id => (POR_ID.get(id) || {}).nombre || 'Comprador de Mercado Libre';
// los textos llegan como 'Pregunta sobre "Producto": texto', 'Respuesta sobre "…": …', 'Mensaje: …', 'Compra: 1 × … — total 790 UYU'
const RE_ML = /^(Pregunta|Mensaje|Compra|Respuesta)(?:\s+sobre\s+"([^"]*)")?\s*(?:\([^)]*\))?\s*[:·-]\s*/i;
const sinPrefijoML = t => String(t || '').replace(RE_ML, '').trim();
const productoML = t => (String(t || '').match(RE_ML) || [])[2] || '';

// preguntas: q:ID (la del comprador) y a:ID (la respuesta, la traiga la sincronización o la mande el CRM)
function preguntasML() {
  const l = mlMsgs(), resp = new Set(l.filter(m => /^a:/.test(m.externo_id)).map(m => m.externo_id.slice(2)));
  return l.filter(m => /^q:/.test(m.externo_id)).map(m => {
    const id = m.externo_id.slice(2), r = l.find(x => x.externo_id === 'a:' + id);
    return { m, id, respondida: resp.has(id), respuesta: r };
  }).sort((a, b) => (a.respondida - b.respondida) || String(b.m.fecha).localeCompare(String(a.m.fecha)));
}
// chats de las ventas: m:ORDEN:MSJ (los de la sincronización) y r:ORDEN:… (los que se mandan desde el CRM), agrupados por compra
function chatsVentasML() {
  const l = mlMsgs(), g = new Map();
  for (const m of l) {
    const k = (m.externo_id.match(/^[mr]:(\d+):/) || [])[1]; if (!k) continue;
    if (!g.has(k)) g.set(k, []); g.get(k).push(m);
  }
  return [...g].map(([orden, ms]) => {
    ms.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
    const ult = ms[ms.length - 1], compra = l.find(x => x.externo_id === 'o:' + orden);
    return { orden, ms, ult, empresa_id: ult.empresa_id, espera: ult.direccion === 'in', compra };
  }).sort((a, b) => (b.espera - a.espera) || String(b.ult.fecha).localeCompare(String(a.ult.fecha)));
}
const pendientesML = () => preguntasML().filter(p => !p.respondida).length + chatsVentasML().filter(c => c.espera).length;

function vMLChats(app, arg) {
  const tab = arg === 'chats' ? 'chats' : 'preguntas', P = preguntasML(), C = chatsVentasML();
  const pq = P.filter(p => !p.respondida).length, pc = C.filter(c => c.espera).length;
  app.append(h('h2', {}, 'Mercado Libre: preguntas y chats'),
    h('small', { class: 'intro' }, 'Primero lo que espera tu respuesta. "Responder" contesta desde el CRM. Se actualiza cada 30 min.'),
    h('div', { class: 'chips-filtro', role: 'group', 'aria-label': 'Ver' },
      [['preguntas', 'Preguntas', pq], ['chats', 'Chats de ventas', pc]].map(([k, n, c]) => h('a', { class: 'chip ml-tab' + (tab === k ? ' activo' : ''), href: '#/ml/' + k, 'aria-current': tab === k ? 'page' : null, 'aria-label': n + (c ? ', ' + c + ' sin responder' : '') }, n, c ? h('em', { class: 'ml-num' }, c) : null))));
  if (tab === 'preguntas') {
    if (!P.length) return app.append(vacio('Todavía no hay preguntas de Mercado Libre.', 'cart'));
    for (const p of P.slice(0, 80)) app.append(h('div', { class: 'card ml-preg' + (p.respondida ? '' : ' ml-espera') },
      h('div', { class: 'row' }, h('b', { class: 'sp' }, nomML(p.m.empresa_id)), h('small', {}, cuando(p.m.fecha))),
      h('div', { class: 'row' }, h('span', { class: 'chip' + (p.respondida ? '' : ' warn') }, p.respondida ? 'Respondida' : 'Sin responder'), productoML(p.m.resumen) ? h('small', {}, productoML(p.m.resumen)) : null),
      h('p', { class: 'ml-texto' }, sinPrefijoML(p.m.resumen)),
      p.respuesta ? h('small', { class: 'ml-resp' }, 'Respuesta: ' + sinPrefijoML(p.respuesta.resumen)) : null,
      h('div', { class: 'row' }, h('a', { class: 'btn' + (p.respondida ? ' sec' : ''), href: '#/hilo/' + p.m.empresa_id }, p.respondida ? 'Ver conversación' : 'Responder'))));
    return;
  }
  if (!C.length) return app.append(vacio('Todavía no hay chats de ventas de Mercado Libre.', 'cart'));
  for (const c of C.slice(0, 80)) app.append(h('div', { class: 'card ml-chat' + (c.espera ? ' ml-espera' : '') },
    h('div', { class: 'row' }, h('b', { class: 'sp' }, nomML(c.empresa_id)), h('small', {}, cuando(c.ult.fecha))),
    c.compra ? h('small', {}, 'Compra: ' + sinPrefijoML(c.compra.resumen).slice(0, 140)) : h('small', {}, 'Orden ' + c.orden),
    h('div', { class: 'row' }, h('span', { class: 'chip' + (c.espera ? ' warn' : '') }, c.espera ? 'Te escribió: falta tu respuesta' : 'Le contestaste'), h('small', {}, c.ms.length + (c.ms.length === 1 ? ' mensaje' : ' mensajes'))),
    h('p', { class: 'ml-texto' }, (c.ult.direccion === 'in' ? '' : 'Vos: ') + sinPrefijoML(c.ult.resumen)),
    h('div', { class: 'row' }, h('a', { class: 'btn' + (c.espera ? '' : ' sec'), href: '#/hilo/' + c.empresa_id }, c.espera ? 'Responder' : 'Ver conversación'))));
}
VISTAS.ml = vMLChats;

/* Etiquetas de envío: el Apps Script de Recover (misma cuenta de Mercado Libre) lista los envíos listos para despachar y trae el PDF. */
async function llamarML(cuerpo) {
  if (!CFG.mlUrl || !db) throw new Error('Mercado Libre no está conectado en este CRM');
  const r = await fetch(CFG.mlUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ token: await tokenSesion() }, cuerpo)) });
  const j = await r.json().catch(() => ({ ok: false, error: 'Respuesta rara de Google (' + r.status + ')' }));
  if (!j.ok) throw new Error(j.error || 'Mercado Libre no respondió');
  return j;
}
function verPDF(b64, nombre) {   // visor dentro del CRM: ver, imprimir o bajar la etiqueta sin abrir otra pestaña
  const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)), url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const marco = h('iframe', { src: url, title: 'Etiqueta de Mercado Libre', class: 'visor-pdf-marco' });
  const cerrar = () => { capa.remove(); URL.revokeObjectURL(url); };
  const capa = h('div', { class: 'visor-pdf', role: 'dialog', 'aria-label': 'Etiqueta para imprimir' },
    h('div', { class: 'row visor-pdf-barra' },
      h('button', { type: 'button', onclick: () => { try { marco.contentWindow.focus(); marco.contentWindow.print(); } catch (_) { toast('Usá el botón de imprimir de la etiqueta'); } } }, 'Imprimir'),
      h('a', { class: 'btn sec', href: url, download: nombre }, ico('download', 18), ' Bajar PDF'),
      h('button', { type: 'button', class: 'sec', onclick: cerrar }, 'Cerrar')),
    marco);
  document.body.append(capa);
}
// fechas de ML (ISO con zona) → "mar 23/12 14:00" en hora de Uruguay; y cuánto falta para despachar
const fhML = iso => { if (!iso) return ''; const t = fechaLocalML(iso); const d = new Date(String(t).slice(0, 10) + 'T12:00:00');
  return ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][d.getDay()] + ' ' + t.slice(8, 10) + '/' + t.slice(5, 7) + ' ' + t.slice(11, 16); };
const faltaML = iso => { const ms = Date.parse(iso) - Date.now(); if (!iso || isNaN(ms)) return ''; if (ms < 0) return 'ya venció el plazo';
  const hs = Math.floor(ms / 36e5); return hs < 1 ? 'queda menos de 1 h' : hs < 48 ? 'quedan ' + hs + ' h' : 'quedan ' + Math.floor(hs / 24) + ' días'; };
const ML_EST_ET = { shipped: 'En camino', delivered: 'Entregado', not_delivered: 'No entregado', ready_to_ship: 'Listo para despachar', handling: 'Preparando', pending: 'Pendiente' };
function verHTML(html, titulo) {   // la ficha del envío, en el mismo visor del CRM
  const marco = h('iframe', { title: titulo || 'Ficha del envío', class: 'visor-pdf-marco' }); marco.srcdoc = html;
  const capa = h('div', { class: 'visor-pdf', role: 'dialog', 'aria-label': titulo || 'Ficha del envío' },
    h('div', { class: 'row visor-pdf-barra' },
      h('button', { type: 'button', onclick: () => { try { marco.contentWindow.focus(); marco.contentWindow.print(); } catch (_) { toast('No pude abrir la impresión'); } } }, 'Imprimir'),
      h('button', { type: 'button', class: 'sec', onclick: () => capa.remove() }, 'Cerrar')),
    marco);
  document.body.append(capa);
}
const escHTML = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Code 128 igual al de la etiqueta de Mercado Libre (22/12, leído de una etiqueta real: arranca en modo C con los dígitos de a pares
// y, si queda uno suelto, pasa a modo B para el último; ej. 48812846370 → 105 48 81 28 46 37 100 16 + control 38 + stop)
const C128 = '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232'.split(' ');
function valoresCode128(num) {
  const d = String(num || '').replace(/\D/g, ''); if (!d) return [];
  const v = [105]; let i = 0;
  for (; i + 1 < d.length; i += 2) v.push(+d.slice(i, i + 2));
  if (i < d.length) v.push(100, d.charCodeAt(i) - 32);
  v.push(v.reduce((a, x, k) => a + (k ? k * x : x), 0) % 103);
  return v;
}
function svgCode128(num, alto = 70) {
  const v = valoresCode128(num); if (!v.length) return '';
  const anchos = v.map(x => C128[x]).concat('2331112').join('').split('').map(Number), q = 10;
  let x = q, barras = '';
  anchos.forEach((w, k) => { if (k % 2 === 0) barras += '<rect x="' + x + '" y="0" width="' + w + '" height="' + alto + '"/>'; x += w; });
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + (x + q) + ' ' + alto + '" preserveAspectRatio="none" class="cb">' + barras + '</svg>';
}
const despacharML = iso => { if (!iso) return ''; const t = fechaLocalML(iso), d = new Date(t.slice(0, 10) + 'T12:00:00');
  return ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][d.getDay()] + ' ' + (+t.slice(8, 10)) + '/' + ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][+t.slice(5, 7) - 1]; };
function fichaEnvioML(x) {   // hoja 10×15 armada como la etiqueta de ML (sin el QR de seguridad, que solo genera ML)
  const id = String(x.envio_id || ''), d = x.destino || {}, e = escHTML;
  const numero = e(id.slice(0, -5)) + '<b>' + e(id.slice(-5)) + '</b>';
  const llega = x.entregado || x.llega, fl = llega ? fechaLocalML(llega) : '', dl = fl ? new Date(fl.slice(0, 10) + 'T12:00:00') : null;
  const llegaTxt = dl ? ['DOM', 'LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB'][dl.getDay()] + ' ' + fl.slice(8, 10) + '/' + fl.slice(5, 7) + '/' + fl.slice(0, 4) : '';
  const lugar = [d.barrio, d.ciudad].filter(Boolean).join(', ') + (d.depto && d.depto !== d.ciudad ? ' (' + d.depto + ')' : '');
  return '<!doctype html><html><head><meta charset="utf-8"><title>Envío ' + e(id) + '</title><style>'
    + '@page{size:100mm 150mm;margin:0}*{box-sizing:border-box}body{margin:0;font:13px/1.3 Arial,Helvetica,sans-serif;color:#000;background:#fff}'
    + '.hoja{width:100mm;min-height:150mm;padding:5mm;border:1px solid #000;display:flex;flex-direction:column}'
    + '.cab{display:flex;justify-content:space-between;gap:3mm;align-items:flex-start}.cab b{font-size:16px}.chico{font-size:11px}'
    + '.desp{border:1.5px solid #000;padding:2mm 3mm;font-weight:700;white-space:nowrap}'
    + '.cb{display:block;width:78mm;height:22mm;margin:6mm auto 1mm;fill:#000}.num{text-align:center;font-size:18px;letter-spacing:.5px}.num b{font-size:26px}'
    + '.llega{text-align:center;font-weight:700;font-size:16px;margin:5mm 0}.dest{border-top:1px solid #000;padding-top:3mm;margin-top:auto}.dest p{margin:0 0 1.5mm}'
    + '.aviso{margin-top:3mm;padding:2mm;border:1px dashed #000;font-size:10px}'
    + '</style></head><body><div class="hoja">'
    + '<div class="cab"><div><div class="chico">Mercado Libre · ' + e(ML_EST_ET[x.estado] || x.estado || '') + '</div><div>Envío: ' + numero + '</div><div class="chico">Orden ' + e(x.orden) + '</div></div>'
    + (x.limite ? '<div class="desp">Despachar: ' + e(despacharML(x.limite)) + '</div>' : '') + '</div>'
    + svgCode128(id) + '<div class="num">' + numero + '</div>'
    + (llegaTxt ? '<div class="llega">' + e(llegaTxt) + '</div>' : '')
    + '<div class="dest"><p><b>' + e(d.nombre || '') + (x.comprador ? ' (' + e(x.comprador) + ')' : '') + '</b></p>'
    + (d.direccion ? '<p><b>Dirección:</b> ' + e(d.direccion) + '</p>' : '') + (d.cp ? '<p><b>CP: ' + e(d.cp) + '</b></p>' : '')
    + (lugar ? '<p><b>Localidad de destino:</b> ' + e(lugar) + '</p>' : '') + (d.ref ? '<p><b>Referencia:</b> ' + e(String(d.ref).replace(/^\s*referencia\s*:\s*/i, '')) + '</p>' : '')
    + '<p class="chico">' + e(x.items || '') + '</p></div>'
    + '<div class="aviso">Ficha del CRM de Recover con el mismo código de barras del envío. No tiene el QR de seguridad de Mercado Libre: para despachar en la agencia usá la etiqueta oficial.</div>'
    + '</div></body></html>';
}
// 22/12: cuántos envíos de ML hay para despachar, para el cuadro de Hoy. Se consulta a Mercado Libre como mucho cada 15 min
// (queda guardado en este navegador) y, cuando llega la respuesta, Hoy se vuelve a dibujar.
const ENV_ML_KEY = 'recover-envios-ml';
let ENV_ML_PIDIENDO = false;
function guardarEnviosML(envios) { try { localStorage.setItem(ENV_ML_KEY, JSON.stringify({ t: Date.now(), n: envios.length, limite: envios.map(x => x.limite).filter(Boolean).sort()[0] || null })); } catch (_) {} }
function enviosMLPendientes() {
  let c = null; try { c = JSON.parse(localStorage.getItem(ENV_ML_KEY) || 'null'); } catch (_) {}
  if ((!c || Date.now() - c.t > 15 * 6e4) && !ENV_ML_PIDIENDO && CFG.mlUrl && db) {
    ENV_ML_PIDIENDO = true;
    llamarML({ accion: 'etiquetas_pendientes' }).then(j => { const antes = c ? c.n : 0; guardarEnviosML(j.envios || []); if ((j.envios || []).length !== antes && /^#\/(hoy)?$|^$/.test(location.hash)) ruta(); })
      .catch(() => {}).finally(() => { ENV_ML_PIDIENDO = false; });
  }
  return c || { n: 0 };
}
const ML_SUB_ET = { ready_to_print: 'Etiqueta lista para imprimir', printed: 'Etiqueta ya impresa', in_packing_list: 'En preparación', invoice_pending: 'Falta la factura' };
async function vEtiquetas(app) {
  app.append(h('h2', {}, 'Etiquetas para imprimir'),
    h('small', { class: 'intro' }, 'Envíos listos para despachar. Elegí cuáles e "Imprimir": la etiqueta se abre acá mismo.'));
  const caja = h('div', {}, h('p', { class: 'vacio' }, 'Buscando los envíos en Mercado Libre…')); app.append(caja);
  let envios, recientes;
  try { const j = await llamarML({ accion: 'etiquetas_pendientes' }); envios = j.envios || []; recientes = j.recientes || []; guardarEnviosML(envios); }
  catch (err) { return caja.replaceChildren(h('div', { class: 'banner bad', role: 'alert' }, 'No pude traer los envíos: ' + err.message)); }
  if (!location.hash.startsWith('#/etiquetas')) return;
  // últimos envíos que ya salieron (para ver cómo quedan y cuándo se despacharon)
  const tarjetaReciente = x => h('div', { class: 'card ml-etiqueta ml-reciente' },
    h('div', { class: 'row' }, h('b', { class: 'sp' }, x.comprador || 'Comprador'), h('span', { class: 'chip' + (x.estado === 'delivered' ? ' ok' : '') }, ML_EST_ET[x.estado] || x.estado || '')),
    h('small', {}, x.items || ''),
    h('small', { class: 'ml-fechas' }, [x.fecha && 'Vendida: ' + fhML(String(x.fecha).replace(' ', 'T') + '-03:00'), x.limite && 'Despachar antes del: ' + fhML(x.limite),
      x.despachado && 'Despachada: ' + fhML(x.despachado), x.entregado ? 'Entregada: ' + fhML(x.entregado) : x.llega && 'Llega aprox.: ' + fhML(x.llega)].filter(Boolean).join('\n')),
    h('small', { class: 'ml-meta' }, 'Orden ' + x.orden + ' · envío ' + x.envio_id),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'sec', onclick: () => verHTML(fichaEnvioML(x), 'Ficha del envío de ' + (x.comprador || '')) }, 'Imprimir ficha'),
      h('small', {}, 'Mercado Libre ya no da la etiqueta: el envío salió')));
  const bloqueRecientes = recientes.length ? [h('h3', {}, 'Últimos envíos (ya salieron)'), ...recientes.map(tarjetaReciente)] : [];
  if (!envios.length) return caja.replaceChildren(vacio('No hay envíos para despachar ahora.', 'check'), ...bloqueRecientes);
  const elegidos = new Set(envios.filter(x => x.subestado !== 'printed').map(x => x.envio_id));
  const boton = h('button', { type: 'button' });
  const pintarBoton = () => { boton.textContent = elegidos.size ? 'Imprimir ' + (elegidos.size === 1 ? '1 etiqueta' : elegidos.size + ' etiquetas') : 'Elegí al menos una'; boton.disabled = !elegidos.size; };
  const imprimir = async (ids, b) => {
    const antes = b.textContent; b.disabled = true; b.textContent = 'Trayendo la etiqueta…';
    try { const j = await llamarML({ accion: 'etiqueta_pdf', envio_ids: ids }); verPDF(j.pdf, 'etiquetas-ml-' + hoy() + '.pdf'); }
    catch (err) { toast('No pude traer la etiqueta: ' + err.message); }
    finally { b.disabled = false; b.textContent = antes; if (b === boton) pintarBoton(); }
  };
  boton.onclick = () => imprimir([...elegidos], boton);
  pintarBoton();
  caja.replaceChildren(h('div', { class: 'row' }, boton), ...envios.map(x => {
    const tilde = h('input', { type: 'checkbox', checked: elegidos.has(x.envio_id), 'aria-label': 'Elegir el envío de ' + (x.comprador || 'este comprador'),
      onchange: ev => { ev.target.checked ? elegidos.add(x.envio_id) : elegidos.delete(x.envio_id); pintarBoton(); } });
    const uno = h('button', { type: 'button', class: 'sec' }, 'Imprimir esta');
    uno.onclick = () => imprimir([x.envio_id], uno);
    return h('div', { class: 'card ml-etiqueta' },
      h('label', { class: 'row' }, tilde, h('b', { class: 'sp' }, x.comprador || 'Comprador')),
      h('small', {}, x.items || ''),
      h('div', { class: 'row' }, h('span', { class: 'chip' + (x.subestado === 'printed' ? '' : ' warn') }, ML_SUB_ET[x.subestado] || 'Listo para despachar')),
      h('small', { class: 'ml-fechas' }, [x.fecha && 'Vendida: ' + fhML(String(x.fecha).replace(' ', 'T') + '-03:00'), x.limite && 'Despachar antes del: ' + fhML(x.limite)].filter(Boolean).join('\n')),
      x.limite ? h('b', { class: 'ml-falta' + (Date.parse(x.limite) - Date.now() < 12 * 36e5 ? ' urgente' : '') }, faltaML(x.limite)) : null,
      h('small', { class: 'ml-meta' }, 'Orden ' + x.orden + ' · envío ' + x.envio_id),
      h('div', { class: 'row' }, uno));
  }), ...bloqueRecientes);
}
VISTAS.etiquetas = vEtiquetas;
