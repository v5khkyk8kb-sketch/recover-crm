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
function fichaEnvioML(x) {   // hoja 10×15 con los datos del envío (para los que ya salieron: ML no da la etiqueta)
  const fila = (k, v) => v ? '<tr><th>' + escHTML(k) + '</th><td>' + escHTML(v) + '</td></tr>' : '';
  return '<!doctype html><html><head><meta charset="utf-8"><title>Envío ' + escHTML(x.envio_id) + '</title><style>@page{size:100mm 150mm;margin:6mm}body{font:14px/1.35 system-ui,sans-serif;color:#000;margin:0}'
    + 'h1{font-size:18px;margin:0 0 4px}p{margin:0 0 8px;font-size:12px}table{width:100%;border-collapse:collapse}th{text-align:left;width:38%;padding:4px 6px 4px 0;vertical-align:top;font-weight:600}td{padding:4px 0;border-bottom:1px solid #ccc}'
    + '.aviso{margin-top:10px;padding:6px;border:1px dashed #000;font-size:11px}</style></head><body>'
    + '<h1>' + escHTML(x.comprador || 'Comprador') + '</h1><p>Mercado Libre · ' + escHTML(ML_EST_ET[x.estado] || x.estado || '') + '</p><table>'
    + fila('Producto', x.items) + fila('Orden', x.orden) + fila('Envío', x.envio_id)
    + fila('Vendida', x.fecha && fhML(String(x.fecha).replace(' ', 'T') + '-03:00')) + fila('Despachar antes del', x.limite && fhML(x.limite))
    + fila('Despachada', x.despachado && fhML(x.despachado)) + fila('Entregada', x.entregado && fhML(x.entregado)) + fila('Llega aprox.', !x.entregado && x.llega && fhML(x.llega))
    + '</table><div class="aviso">Ficha del CRM de Recover. No es la etiqueta de Mercado Libre: ML solo la entrega antes de despachar.</div></body></html>';
}
const ML_SUB_ET = { ready_to_print: 'Etiqueta lista para imprimir', printed: 'Etiqueta ya impresa', in_packing_list: 'En preparación', invoice_pending: 'Falta la factura' };
async function vEtiquetas(app) {
  app.append(h('h2', {}, 'Etiquetas para imprimir'),
    h('small', { class: 'intro' }, 'Envíos listos para despachar. Elegí cuáles e "Imprimir": la etiqueta se abre acá mismo.'));
  const caja = h('div', {}, h('p', { class: 'vacio' }, 'Buscando los envíos en Mercado Libre…')); app.append(caja);
  let envios, recientes;
  try { const j = await llamarML({ accion: 'etiquetas_pendientes' }); envios = j.envios || []; recientes = j.recientes || []; }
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
