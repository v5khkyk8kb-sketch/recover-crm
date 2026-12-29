'use strict';
/* Bot de ventas · etapa 4: el panel de control (25/12, pedido: "Interruptor general y por canal, y por conversación. Modo borrador
   (sugiere la respuesta y yo la apruebo) y modo automático. Arranca en modo borrador. Lista de quienes pidieron no recibir más
   mensajes. Registro de cada respuesta, errores y gasto de la API, con un tope diario.").
   Pantallas (#/bot/…):  Control · Borradores · Chats · Bajas · Registro y gasto · Lo que sabe (la de bot.js).
   Reglas de esta pantalla:
   - Nada sale solo: un borrador se manda únicamente cuando tocás "Aprobar y enviar" (5 s para deshacer), con el mismo envío que usa
     el resto del CRM (whatsapp-enviar / meta-enviar). Antes de mandar, la base lo revisa de nuevo (bot_borrador_tomar): que siga
     pendiente, que el cliente no haya escrito otra cosa, que nadie le haya respondido, que sigan las 24 h de Meta.
   - Lo que se cambia acá se guarda en la base en el momento (config 'bot', bot_chats). No hay botón "Guardar" general.
   Necesita db/conexiones/bot-01-base.sql, bot-02-enganche.sql y bot-04-panel.sql. Se carga después de bot.js. */

const BP_SQL = { base: 'db/conexiones/bot-01-base.sql', enganche: 'db/conexiones/bot-02-enganche.sql', panel: 'db/conexiones/bot-04-panel.sql' };
const BP_CANALES = ['whatsapp', 'instagram', 'facebook'];
const BP_TABS = [['', 'Control'], ['ventas', 'Ventas'], ['borradores', 'Borradores'], ['chats', 'Chats'], ['mejoras', 'Mejoras del bot'], ['mejoras-crm', 'Mejoras del CRM'], ['bajas', 'Bajas'], ['registro', 'Registro y gasto'], ['sabe', 'Lo que sabe']];
const BP_BASE = { activo: false, modo: 'borrador', canales: { whatsapp: false, instagram: false, facebook: false }, modelo: 'claude-haiku-5-5', espera_segundos: 20, tope_diario_usd: 1, pausa_manual_horas: 12, solo_contactos: [], automatico_solo: [] };
const BP_MOTIVO = { respuesta_manual: 'Respondiste a mano', reclamo: 'Reclamo', devolucion: 'Devolución', pago: 'Problema con un pago', salud: 'Pregunta de salud o contraindicaciones',
  descuento: 'Pide un descuento', adjunto: 'Mandó un audio o una imagen', pide_persona: 'Pidió hablar con una persona', falta_dato: 'Faltaba un dato en la base', cierre: 'Quiere cerrar la compra',
  duda: 'El bot tuvo una duda', baja: 'Pidió no recibir más mensajes', bucle: 'Puede ser otro bot (bucle)', derivar: 'Lo pasó a una persona', fuera_de_ventana: 'Pasaron las 24 h de Meta' };
const BP_TIPO = { respuesta: ['Enviada', 'cli'], borrador: ['Borrador', ''], derivado: ['Derivado', 'gab'], baja: ['Baja', 'nc'], error: ['Error', 'nc'], salteado: ['No respondió', 'p3'], fuera_de_ventana: ['Fuera de 24 h', 'gab'], tope: ['Tope diario', 'gab'], prueba: ['Prueba', 'p3'] };

let BP = null;          // lo último leído: { cfg, borradores, chats, gasto, falta, t }
let BP_CARGA = null;    // lectura en curso (para no pedir dos veces lo mismo)
let BPR = null;         // registro: { filas, dias, t }
let BPR_F = '';         // filtro del registro
let BAJAS_F = { q: '', bot: false, n: 60 };
const BP_EDIT = {};               // id de borrador → texto que estás editando (no se pierde si la pantalla se redibuja)
const BP_CUENTA = new Map();      // id → { n, t }: cuenta regresiva antes de mandar
const BP_SALIENDO = new Set();    // ids que se están mandando ahora

const bpNombre = id => { const e = POR_ID.get(+id); return e ? e.nombre : 'Contacto ' + id; };
const bpCanal = k => (CANALES[k] || [k])[0];
const bpLocal = v => { const d = new Date(v); if (isNaN(d)) return ''; const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
const bpCuando = v => v ? cuandoLargo(bpLocal(v)) : '';
const bpFecha = f => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(String(f)) ? f : String(f).replace(' ', 'T') + (String(f).length > 10 ? '-03:00' : ''));   // "2026-12-25 14:32" (hora de acá) o ISO con zona
const bpUsd = n => 'US$ ' + (+n || 0).toFixed((+n || 0) > 0 && (+n || 0) < 0.1 ? 4 : 2);
const bpIds = v => Array.isArray(v) ? v.map(Number).filter(Number.isFinite) : [];
const bpNormal = v => { const o = v && typeof v === 'object' ? v : {}; return { ...BP_BASE, ...o, canales: { ...BP_BASE.canales, ...(o.canales || {}) }, solo_contactos: bpIds(o.solo_contactos), automatico_solo: bpIds(o.automatico_solo) }; };
// Modo automático: el bot manda solo. Con `automatico_solo` (lista de fichas) manda solo en esos chats y en el resto deja borradores.
const bpAutoEn = (c, id) => c.modo === 'automatico' && (!c.automatico_solo.length || c.automatico_solo.includes(+id));
const bpQueHace = c => c.modo !== 'automatico' ? 'Lee lo que entra y deja la respuesta sugerida en Borradores. No se manda nada hasta que lo aprobás.'
  : c.automatico_solo.length ? 'Responde solo, sin esperarte, únicamente en: ' + c.automatico_solo.map(bpNombre).join(', ') + '. En los demás chats deja la respuesta en Borradores para que la apruebes.'
  : 'Responde solo, sin esperarte. Si tiene que pasarle el chat a una persona, le avisa al cliente, se pausa en ese chat y te deja la alerta.';
const bpFaltaFn = m => /function .* does not exist|could not find the function|schema cache/i.test(String(m || ''));
const bpEnPantalla = () => /^#\/(bot|hilo)/.test(location.hash);
const bpRepintar = () => { if (bpEnPantalla()) ruta(); };

/* ---------- lectura ---------- */
function bpCargar(forzar) {
  if (!db) return Promise.resolve(null);
  if (!forzar && BP && Date.now() - BP.t < 20e3) return Promise.resolve(BP);
  if (BP_CARGA) return BP_CARGA;
  BP_CARGA = (async () => {
    const [cfg, borr, chats, gasto, sonda, vent] = await Promise.all([
      db.from('config').select('valor').eq('clave', 'bot').maybeSingle(),
      db.from('bot_borradores').select('id,empresa_id,canal,texto,razon,nota_equipo,tipo,hasta_mensaje,estado,detalle,creado,resuelto_en').in('estado', ['pendiente', 'enviando', 'error']).order('creado', { ascending: false }).limit(200),
      db.from('bot_chats').select('empresa_id,canal,activo,pausado,pausa_motivo,pausado_en,pausa_hasta,revisar,revisar_motivo,actualizado').order('actualizado', { ascending: false }).limit(500),
      db.rpc('bot_gasto_hoy'),
      db.rpc('bot_resumen_dias', { p_dias: 1 }),   // de paso avisa si falta instalar bot-04-panel.sql
      // Ventas que cerró el bot (bot-05-ventas.sql). Las que todavía se están armando no se muestran.
      db.from('bot_ventas').select('id,empresa_id,canal,estado,nombre,telefono,direccion,productos,forma_pago,pago_avisado,pago_avisado_en,nota,creado,cerrada_en,actualizado').neq('estado', 'armando').order('id', { ascending: false }).limit(150)]);
    if (cfg.error) throw new Error(cfg.error.message);
    const err = (borr.error && borr.error.message) || (chats.error && chats.error.message) || '';
    let falta = null;
    if (err) {
      if (/relation .* does not exist|bot_borradores|bot_chats/i.test(err) && !/column/i.test(err)) falta = 'base';
      else if (botFalta(err)) falta = 'enganche';
      else throw new Error(err);
    }
    const antes = BP, nAntes = botPendientes();
    BP = { cfg: bpNormal(cfg.data && cfg.data.valor), hayCfg: !!(cfg.data && cfg.data.valor), borradores: borr.data || [], chats: chats.data || [], gasto: gasto.error ? null : +gasto.data || 0, ventas: vent.error ? [] : vent.data || [], faltaVentas: !!vent.error, falta, faltaPanel: !falta && !!sonda.error && bpFaltaFn(sonda.error.message), t: Date.now() };
    bpAvisarNuevos(antes);
    if (botPendientes() !== nAntes && typeof marcarMenu === 'function') marcarMenu(location.hash.split('/')[1] || 'hoy');   // el número del menú
    return BP;
  })().finally(() => { BP_CARGA = null; });
  return BP_CARGA;
}
/* El número del menú: borradores esperando + chats que el bot te pasó. */
function botPendientes() { return BP ? BP.borradores.filter(b => b.estado === 'pendiente').length + BP.chats.filter(c => c.revisar).length + (BP.ventas || []).filter(v => v.estado === 'nueva').length : 0; }
function bpAvisarNuevos(antes) {
  if (!antes) return;
  const clave = c => c.empresa_id + '|' + c.canal, ya = new Set(antes.chats.filter(c => c.revisar).map(clave));
  const nuevos = BP.chats.filter(c => c.revisar && !ya.has(clave(c)));
  if (nuevos.length) toast('El bot te pasó ' + (nuevos.length === 1 ? 'el chat de ' + bpNombre(nuevos[0].empresa_id) : nuevos.length + ' chats') + ' para que lo veas vos', 6000);
}
// Mientras el CRM está abierto se fija cada minuto (cada 5 si el bot está apagado). Si cambió el número, actualiza el menú.
let bpVuelta = 0;
async function bpLatido() {
  if (!db || document.hidden) return;
  bpVuelta++;
  if (BP && (BP.falta || (!BP.cfg.activo && !botPendientes())) && bpVuelta % 5) return;
  const antes = botPendientes();
  try { await bpCargar(true); } catch (_) { return; }
  if (botPendientes() !== antes && bpEnPantalla() && !bpEscribiendo()) ruta();
}
const bpEscribiendo = () => { const a = document.activeElement; return !!a && /^(TEXTAREA|INPUT|SELECT)$/.test(a.tagName) && !!a.closest('#app'); };
setInterval(bpLatido, 60e3);
window.addEventListener('load', () => setTimeout(bpLatido, 4000));

/* ---------- guardar los interruptores (config 'bot'): se lee lo último de la base, se cambia solo lo tocado y se guarda ---------- */
async function bpGuardarCfg(cambiar_, okTxt) {
  const r = await db.from('config').select('valor').eq('clave', 'bot').maybeSingle();
  if (r.error) { toast('No se guardó: ' + textoError(r.error.message)); return false; }
  const v = bpNormal(r.data && r.data.valor); cambiar_(v);
  const { error } = await db.from('config').upsert({ clave: 'bot', valor: v });
  if (error) { toast('No se guardó: ' + textoError(error.message)); return false; }
  if (BP) { BP.cfg = v; BP.hayCfg = true; }
  if (okTxt) toast(okTxt);
  return true;
}
function bpSwitch(on, titulo, ayuda, alCambiar) {
  const i = h('input', { type: 'checkbox', role: 'switch', checked: !!on, 'aria-label': titulo, onchange: async ev => {
    const v = ev.target.checked; ev.target.disabled = true;
    let ok = false; try { ok = await alCambiar(v); } catch (err) { toast('No se guardó: ' + textoError(err.message)); }
    if (ev.target.isConnected) { if (!ok) ev.target.checked = !v; ev.target.disabled = false; }
  } });
  return h('label', { class: 'bp-sw' }, h('span', { class: 'sp' }, h('b', {}, titulo), ayuda ? h('small', {}, ayuda) : null), i);
}
/* Buscador de contactos (por nombre, teléfono o Instagram): al tocar uno llama a alElegir. */
function bpBuscador(placeholder, alElegir, filtro) {
  const q = h('input', { type: 'search', placeholder, 'aria-label': placeholder }), res = h('div', { class: 'bp-res' });
  q.addEventListener('input', () => {
    const t = q.value.trim().toLowerCase(); res.replaceChildren(); if (t.length < 2) return;
    const lista = EMP.filter(e => (!filtro || filtro(e)) && (e.nombre + ' ' + (e.telefono || '') + ' ' + (e.instagram || '')).toLowerCase().includes(t)).slice(0, 6);
    if (!lista.length) return res.append(h('small', {}, 'No encontré a nadie con eso.'));
    lista.forEach(e => res.append(h('button', { class: 'sec', type: 'button', onclick: () => { q.value = ''; res.replaceChildren(); alElegir(e); } }, e.nombre + (e.telefono ? ' · ' + e.telefono : ''))));
  });
  return h('div', { class: 'bp-buscar' }, q, res);
}

/* ---------- la pantalla ---------- */
async function vBotPanel(app, arg) {
  const tab = BP_TABS.some(([k]) => k === (arg || '')) ? (arg || '') : '';
  const tabs = h('nav', { class: 'chips-filtro bp-tabs', 'aria-label': 'Secciones del bot' });
  const pintarTabs = () => {
    const n = { borradores: BP ? BP.borradores.filter(b => b.estado === 'pendiente').length : 0, chats: BP ? BP.chats.filter(c => c.revisar).length : 0, ventas: BP ? (BP.ventas || []).filter(v => v.estado === 'nueva').length : 0 };
    tabs.replaceChildren(...BP_TABS.map(([k, t]) => h('a', { href: '#/bot' + (k ? '/' + k : ''), class: 'chip' + (k === tab ? ' activo' : ''), 'aria-current': k === tab ? 'page' : null }, t, n[k] ? h('em', {}, n[k]) : null)));
  };
  pintarTabs();
  const aviso = h('div', {});   // arriba de todo: si falta instalar las funciones del panel
  app.append(h('h2', {}, 'Bot de ventas'), tabs, aviso);
  if (tab === 'sabe') { if (db) bpCargar().then(pintarTabs).catch(() => {}); return vBot(app, { sinTitulo: true }); }
  const zona = h('div', { class: 'bp-zona' }, esqueleto(4)); app.append(zona);
  if (!db) return zona.replaceChildren(vacio('Necesita la base conectada.'));
  const vistas = { '': bpControl, ventas: bpVentas, borradores: bpBorradores, chats: bpChats, mejoras: bpMejoras, 'mejoras-crm': zona => cmMejoras(zona), bajas: bpBajas, registro: bpRegistro };
  const pintar = () => {
    if (!zona.isConnected) return; pintarTabs(); if (BP.falta) return zona.replaceChildren(bpFaltaAviso());
    aviso.replaceChildren(...(BP.faltaPanel ? [h('div', { class: 'banner bad', role: 'alert' }, ico('ban', 18), h('div', {}, 'Falta correr ' + BP_SQL.panel + ' en Supabase (SQL Editor). Sin eso no se pueden aprobar ni descartar borradores, ni reanudar chats.'))] : []));
    vistas[tab](zona, pintar);
  };
  if (BP) pintar();
  try { await bpCargar(); }
  catch (err) { if (!BP && zona.isConnected) zona.replaceChildren(h('div', { class: 'banner bad', role: 'alert' }, ico('ban', 18), h('div', {}, 'No pude leer el estado del bot: ' + textoError(err.message)))); return; }
  if (zona.isConnected && !(zona.contains(document.activeElement) && bpEscribiendo())) pintar();   // si estás escribiendo, no te lo redibuja encima
}
function bpFaltaAviso() {
  const cual = BP.falta === 'base' ? BP_SQL.base + ', después ' + BP_SQL.enganche + ' y ' + BP_SQL.panel : BP_SQL.enganche + ' y después ' + BP_SQL.panel;
  return h('div', { class: 'banner bad', role: 'alert' }, ico('ban', 18), h('div', {}, 'Todavía no está instalada esta parte del bot en la base. Falta correr en Supabase (SQL Editor): ' + cual + '.'));
}
const bpActualizar = pintar => h('button', { class: 'sec', type: 'button', onclick: async ev => { const b = ev.currentTarget; b.disabled = true; try { await bpCargar(true); BPR = null; } catch (err) { toast('No se pudo actualizar: ' + textoError(err.message)); } pintar(); } }, 'Actualizar');

/* ===== Control: interruptores, modo, límites y modo de prueba ===== */
function bpControl(zona, pintar) {
  const c = BP.cfg, on = BP_CANALES.filter(k => c.canales[k]), solo = c.solo_contactos;
  const pend = BP.borradores.filter(b => b.estado === 'pendiente').length, rev = BP.chats.filter(x => x.revisar).length;
  const quienes = solo.length ? solo.map(bpNombre).join(', ') : '';
  const estado = !c.activo ? h('div', { class: 'banner info' }, ico('bell', 18), h('div', {}, 'El bot está apagado: no lee ni sugiere nada.' + (pend ? ' Quedaron ' + pend + ' borradores de antes: los podés aprobar o descartar igual.' : '')))
    : !on.length ? h('div', { class: 'banner warn', role: 'alert' }, ico('bell', 18), h('div', {}, 'El bot está prendido pero no tiene ningún canal prendido: no va a hacer nada.'))
    : h('div', { class: 'banner warn' }, ico('bell', 18), h('div', {}, 'Prendido en modo ' + (c.modo === 'automatico' ? 'automático' : 'borrador') + ' para ' + on.map(bpCanal).join(', ') + (quienes ? ', solo para ' + quienes + ' (modo de prueba)' : ', para todos los chats') + '. ' + bpQueHace(c)));
  const tope = +c.tope_diario_usd || 0, g = BP.gasto;
  const kpis = h('div', { class: 'kpis' }, kpi(pend, pend === 1 ? 'borrador para aprobar' : 'borradores para aprobar', pend ? 'warn' : 'ok', '#/bot/borradores'),
    kpi(rev, rev === 1 ? 'chat para que veas vos' : 'chats para que veas vos', rev ? 'bad' : 'ok', '#/bot/chats'),
    kpi(g == null ? '—' : bpUsd(g), 'gastado hoy · tope ' + bpUsd(tope), g != null && tope && g >= tope ? 'bad' : g != null && tope && g >= tope * 0.8 ? 'warn' : 'ok', '#/bot/registro'));

  // ----- encendido -----
  const general = bpSwitch(c.activo, 'Bot prendido', 'El interruptor general. Apagado, no lee ni sugiere nada en ningún canal.', async v => {
    if (v && !BP_CANALES.some(k => BP.cfg.canales[k])) { toast('Prendé primero al menos un canal'); return false; }
    if (v && !confirm('Vas a prender el bot en modo ' + (BP.cfg.modo === 'automatico' ? 'automático' : 'borrador') + ' para ' + BP_CANALES.filter(k => BP.cfg.canales[k]).map(bpCanal).join(', ')
      + (BP.cfg.solo_contactos.length ? ', solo para: ' + BP.cfg.solo_contactos.map(bpNombre).join(', ') + '.' : ', para TODOS los chats que escriban.')
      + '\n\n' + bpQueHace(BP.cfg) + '\n\n¿Lo prendo?')) return false;
    const ok = await bpGuardarCfg(x => { x.activo = v; }, v ? 'Bot prendido' : 'Bot apagado'); if (ok) pintar(); return ok;
  });
  const porCanal = BP_CANALES.map(k => bpSwitch(c.canales[k], bpCanal(k), null, async v => {
    const ok = await bpGuardarCfg(x => { x.canales[k] = v; if (!BP_CANALES.some(q => x.canales[q])) x.activo = false; }, bpCanal(k) + (v ? ' prendido' : ' apagado')); if (ok) pintar(); return ok;
  }));
  const modoB = (k, t) => h('button', { type: 'button', class: c.modo === k ? '' : 'sec', 'aria-pressed': String(c.modo === k), onclick: async () => {
    if (BP.cfg.modo === k) return;
    if (k === 'automatico' && !confirm('En modo automático el bot le manda la respuesta al cliente sin esperarte'
      + (BP.cfg.automatico_solo.length ? ', únicamente en: ' + BP.cfg.automatico_solo.map(bpNombre).join(', ') + ' (en los demás chats sigue dejando borradores).'
        : BP.cfg.solo_contactos.length ? ', en los chats del modo de prueba: ' + BP.cfg.solo_contactos.map(bpNombre).join(', ') + '.' : ', en TODOS los chats que escriban por los canales prendidos.')
      + '\n\n¿Lo paso a automático?')) return;
    if (await bpGuardarCfg(x => { x.modo = k; }, 'Modo ' + t.toLowerCase())) pintar();
  } }, t);
  const encendido = h('div', { class: 'card bp-card' }, h('h3', {}, 'Encendido'), general,
    h('div', { class: 'bp-sub' }, h('small', {}, 'Por canal'), ...porCanal),
    h('div', { class: 'bp-sub' }, h('small', {}, 'Modo'), h('div', { class: 'row' }, modoB('borrador', 'Borrador'), modoB('automatico', 'Automático')),
      h('small', {}, c.modo === 'automatico' ? 'Automático: ' + bpQueHace(c).replace(/^R/, 'r') : 'Borrador: el bot propone y vos aprobás, editás o descartás cada respuesta.')),
    h('small', {}, 'Por conversación: se apaga desde la pestaña Chats o desde la conversación misma. Si respondés a mano en un chat, el bot se pausa solo ahí. Ojo: las Respuestas automáticas del CRM cuentan como respuesta a mano; en los canales donde uses el bot conviene tenerlas apagadas.'));

  // ----- límites -----
  const numero = (clave, etiqueta, ayuda, min, max, paso) => {
    const i = h('input', { type: 'number', min, max, step: paso, inputmode: 'decimal', value: c[clave], 'aria-label': etiqueta });
    i.addEventListener('change', async () => {
      const v = +i.value;
      if (i.value.trim() === '' || !Number.isFinite(v) || v < min || v > max) { i.value = BP.cfg[clave]; return toast('Valor inválido: tiene que estar entre ' + min + ' y ' + max); }
      if (v === +BP.cfg[clave]) return;
      if (clave === 'tope_diario_usd' && v > 5 && !confirm('Tope de ' + bpUsd(v) + ' por día. Con el modelo actual una respuesta cuesta menos de un centavo de dólar: ¿seguro que querés un tope tan alto?')) { i.value = BP.cfg[clave]; return; }
      if (!(await bpGuardarCfg(x => { x[clave] = v; }, etiqueta + ' guardado'))) i.value = BP.cfg[clave]; else pintar();
    });
    return h('label', { class: 'bp-lim' }, h('span', { class: 'sp' }, h('b', {}, etiqueta), h('small', {}, ayuda)), i);
  };
  const iModelo = h('input', { type: 'text', value: c.modelo, 'aria-label': 'Modelo de Claude', spellcheck: 'false', autocapitalize: 'off' });
  iModelo.addEventListener('change', async () => {
    const v = iModelo.value.trim();
    if (!/^claude-[a-z0-9.-]+$/.test(v)) { iModelo.value = BP.cfg.modelo; return toast('Modelo inválido: tiene que ser un id de Claude, por ejemplo claude-haiku-5-5'); }
    if (v === BP.cfg.modelo) return;
    if (!confirm('Cambiar el modelo a ' + v + '. Un modelo más grande responde mejor pero cuesta varias veces más por respuesta. ¿Cambiar?')) { iModelo.value = BP.cfg.modelo; return; }
    if (!(await bpGuardarCfg(x => { x.modelo = v; }, 'Modelo guardado'))) iModelo.value = BP.cfg.modelo;
  });
  const limites = h('div', { class: 'card bp-card' }, h('h3', {}, 'Límites'),
    numero('tope_diario_usd', 'Tope diario (US$)', 'Lo máximo que puede gastar por día en la API de Claude. Al llegar, deja de responder hasta el otro día y te pasa los chats.', 0, 50, 0.1),
    numero('espera_segundos', 'Espera antes de responder (segundos)', 'Si el cliente manda varios mensajes seguidos, espera esto desde el último y contesta una sola vez.', 3, 300, 1),
    numero('pausa_manual_horas', 'Pausa cuando respondés a mano (horas)', 'Cuánto se queda callado el bot en un chat después de que respondés vos. 0 = hasta que lo reanudes.', 0, 168, 1),
    h('label', { class: 'bp-lim' }, h('span', { class: 'sp' }, h('b', {}, 'Modelo'), h('small', {}, 'El modelo de Claude que usa. La clave de la API no va acá: está guardada en el servidor.')), iModelo));

  // ----- modo de prueba -----
  const lista = solo.length ? h('div', { class: 'row' }, solo.map(id => h('span', { class: 'chip bp-quien' }, bpNombre(id), h('button', { type: 'button', class: 'bp-x', 'aria-label': 'Sacar a ' + bpNombre(id) + ' del modo de prueba', onclick: async () => {
    if (BP.cfg.solo_contactos.length === 1 && BP.cfg.activo && !confirm('Si sacás al último, el bot pasa a atender TODOS los chats que escriban (sigue en modo ' + BP.cfg.modo + '). ¿Seguro?')) return;
    if (await bpGuardarCfg(x => { x.solo_contactos = x.solo_contactos.filter(q => q !== id); }, 'Listo')) pintar();
  } }, '×')))) : h('small', {}, 'Lista vacía: el bot atiende a todos los chats de los canales prendidos.');
  const prueba = h('div', { class: 'card bp-card' }, h('h3', {}, 'Modo de prueba'),
    h('small', {}, 'Con alguien en esta lista, el bot atiende solo a esos contactos y a nadie más: sirve para probarlo con tu propio chat antes de abrirlo a los clientes.'),
    lista, bpBuscador('Buscar tu contacto para agregarlo…', async e => { if (await bpGuardarCfg(x => { if (!x.solo_contactos.includes(e.id)) x.solo_contactos.push(e.id); }, e.nombre + ' agregado al modo de prueba')) pintar(); }, e => !solo.includes(e.id)));

  zona.replaceChildren(...sinVacios(estado, BP.gasto == null ? h('div', { class: 'banner warn' }, ico('bell', 18), h('div', {}, 'No pude leer el gasto de hoy.')) : null, kpis, encendido, limites, prueba));
}

/* ===== Borradores ===== */
function bpUltimosDelCliente(b) {   // lo último que dijo el cliente en ese canal, con lo que el CRM ya tiene cargado
  const ms = todosMsgs().filter(m =>+m.empresa_id === +b.empresa_id && m.canal === b.canal && (m.direccion === 'in' || m.direccion === 'out')).sort((x, y) => String(x.fecha || '').localeCompare(String(y.fecha || '')));
  const ins = []; for (let i = ms.length - 1; i >= 0 && ms[i].direccion === 'in' && ins.length < 4; i--) ins.unshift(ms[i]);
  const ult = [...ms].reverse().find(m => m.direccion === 'in');
  return { ins, ult };
}
function bpEtiquetaAprobar(btn, b) {
  const cuenta = BP_CUENTA.get(b.id), saliendo = BP_SALIENDO.has(b.id), editado = b.id in BP_EDIT;
  btn.disabled = saliendo; btn.classList.toggle('ok', !cuenta); btn.classList.toggle('sec', !!cuenta);
  btn.replaceChildren(...(saliendo ? ['Enviando…'] : cuenta ? ['Deshacer (' + cuenta.n + ')'] : [ico('check', 18), editado ? ' Enviar lo que edité' : ' Aprobar y enviar']));
}
const bpBotones = id => document.querySelectorAll('[data-bp-ap="' + id + '"]');
function bpAprobar(b) {
  if (BP_SALIENDO.has(b.id)) return;
  const cuenta = BP_CUENTA.get(b.id);
  if (cuenta) { clearInterval(cuenta.t); BP_CUENTA.delete(b.id); bpBotones(b.id).forEach(x => bpEtiquetaAprobar(x, b)); return toast('No se envió'); }
  const texto = (b.id in BP_EDIT ? BP_EDIT[b.id] : b.texto).trim();
  if (!texto) return toast('El mensaje está vacío');
  const c = { n: 5, t: setInterval(() => {   // 5 segundos para arrepentirse, como el resto de los envíos del CRM. No depende de la pantalla: si se redibuja, sigue.
    if (--c.n > 0) return bpBotones(b.id).forEach(x => bpEtiquetaAprobar(x, b));
    clearInterval(c.t); BP_CUENTA.delete(b.id); bpEnviar(b, texto);
  }, 1000) };
  BP_CUENTA.set(b.id, c); bpBotones(b.id).forEach(x => bpEtiquetaAprobar(x, b));
}
async function bpMandar(empresaId, canal, texto) {   // el mismo envío que usa la conversación del CRM
  if (canal === 'whatsapp') { if (!CFG.waUrl) return { ok: false, error: 'El envío por WhatsApp no está configurado en este CRM.' }; return llamarWA({ empresa_id: empresaId, texto }); }
  if (!CFG.metaUrl) return { ok: false, error: 'El envío por ' + bpCanal(canal) + ' no está configurado en este CRM.' };
  const r = await fetch(CFG.metaUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await tokenSesion(), apikey: CFG.key }, body: JSON.stringify({ empresa_id: empresaId, canal, texto }) });
  return r.json();
}
async function bpEnviar(b, texto) {
  BP_SALIENDO.add(b.id); bpBotones(b.id).forEach(x => bpEtiquetaAprobar(x, b));
  const nom = bpCanal(b.canal), e = POR_ID.get(+b.empresa_id);
  try {
    const t = await db.rpc('bot_borrador_tomar', { p_id: b.id, p_texto: texto !== b.texto.trim() ? texto : null });
    if (t.error) throw new Error(bpFaltaFn(t.error.message) ? 'Falta instalar ' + BP_SQL.panel + ' en la base (Supabase → SQL Editor).' : t.error.message);
    if (!t.data || !t.data.ok) { delete BP_EDIT[b.id]; toast((t.data && t.data.detalle) || 'No se pudo aprobar', 7000); return; }
    let j; try { j = await bpMandar(b.empresa_id, b.canal, t.data.texto); } catch (err) { j = { ok: false, error: err.message }; }
    j = j || { ok: false, error: nom + ' no respondió' };
    const f = j.fila || {}, idMsj = f.id != null && Number.isFinite(+f.id) ? +f.id : null;
    const c = await db.rpc('bot_borrador_cerrar', { p_id: b.id, p_ok: !!j.ok, p_mensaje_id: idMsj, p_detalle: j.ok ? null : String(j.error || '').slice(0, 400), p_codigo: j.codigo || null });
    const salio = !!j.ok || !!(c.data && c.data.estado === 'enviado');
    if (salio) {
      delete BP_EDIT[b.id];
      if (j.ok && (!f.id || !S.mensajes.some(m => String(m.id) === String(f.id)))) agregarEnviado({ id: f.id || 'n' + Date.now(), empresa_id: +b.empresa_id, canal: b.canal, direccion: 'out', fecha: f.fecha || ahora(), resumen: f.resumen || t.data.texto.slice(0, 300), externo_id: f.externo_id || null }, j.aviso);
      if (e) cambiar(e.id, { ultimo_contacto: ahora() });
      toast('Enviado por ' + nom + ' a ' + bpNombre(b.empresa_id));
    } else alert('No se envió por ' + nom + ':\n' + textoError(j.error) + (j.codigo === 'fuera_de_ventana' ? '\n\nPasaron las 24 h: el chat quedó marcado para que lo veas vos.' : '\n\nEl borrador sigue en la lista para reintentar.'));
    if (c.error) toast('El mensaje ' + (salio ? 'salió' : 'no salió') + ', pero no pude anotarlo: ' + textoError(c.error.message), 7000);
  } catch (err) { alert('No se pudo aprobar el borrador:\n' + textoError(err.message)); }
  finally { BP_SALIENDO.delete(b.id); try { await bpCargar(true); } catch (_) {} bpRepintar(); }
}
async function bpDescartar(b) {
  if (!confirm('¿Descartar esta respuesta para ' + bpNombre(b.empresa_id) + '? No se le manda nada.' + (b.tipo === 'aviso' ? '' : ' El cliente queda sin respuesta del bot: contestale vos desde la conversación.'))) return;
  const r = await db.rpc('bot_borrador_descartar', { p_id: b.id, p_motivo: null });
  if (r.error) return toast('No se pudo descartar: ' + (bpFaltaFn(r.error.message) ? 'falta instalar ' + BP_SQL.panel : textoError(r.error.message)));
  delete BP_EDIT[b.id]; toast(r.data && r.data.ok ? 'Descartado' : (r.data && r.data.detalle) || 'Ya no estaba pendiente');
  try { await bpCargar(true); } catch (_) {} bpRepintar();
}
async function bpDestrabar(b, salio) {
  const r = await db.rpc('bot_borrador_cerrar', { p_id: b.id, p_ok: salio, p_mensaje_id: null, p_detalle: salio ? null : 'No se confirmó el envío', p_codigo: null });
  if (r.error) return toast('No se pudo: ' + textoError(r.error.message));
  toast(salio ? 'Anotado como enviado' : 'Volvió a la lista de pendientes'); try { await bpCargar(true); } catch (_) {} bpRepintar();
}
function bpTarjeta(b, op = {}) {
  const nom = bpNombre(b.empresa_id), { ins, ult } = bpUltimosDelCliente(b);
  const colgado = b.estado === 'enviando' && Date.now() - new Date(b.resuelto_en || b.creado) > 3 * 60e3;
  const cab = h('div', { class: 'row' }, op.sinNombre ? null : h('a', { class: 'sp bp-nombre', href: '#/hilo/' + b.empresa_id }, nom), h('span', { class: 'chip' }, bpCanal(b.canal)),
    b.tipo === 'aviso' ? h('span', { class: 'chip gab' }, 'Aviso al cliente') : null, h('small', { class: op.sinNombre ? 'sp' : '' }, bpCuando(b.creado)));
  const dijo = ins.length ? h('div', { class: 'bp-dijo' }, h('small', {}, 'El cliente escribió:'), ...ins.map(m => h('p', { class: 'cita' }, m.resumen || '(sin texto)'))) : null;
  if (b.estado === 'enviando' && !colgado)
    return h('div', { class: 'card bp-borr' }, cab, dijo, h('p', { class: 'bp-texto' }, b.texto), h('small', {}, 'Enviando…'));
  if (colgado)
    return h('div', { class: 'card bp-borr' }, cab, dijo, h('p', { class: 'bp-texto' }, b.texto),
      h('div', { class: 'banner warn' }, ico('bell', 18), h('div', {}, 'Quedó a medio enviar ' + bpCuando(b.resuelto_en) + ' y no sé si salió. Mirá la conversación antes de tocar nada.')),
      h('div', { class: 'row' }, h('a', { class: 'btn sec', href: '#/hilo/' + b.empresa_id }, 'Ver conversación'), h('button', { class: 'sec', type: 'button', onclick: () => bpDestrabar(b, true) }, 'Sí salió'), h('button', { class: 'sec', type: 'button', onclick: () => bpDestrabar(b, false) }, 'No salió: volver a pendiente')));
  if (b.estado === 'error')
    return h('div', { class: 'card bp-borr' }, cab, dijo, h('p', { class: 'bp-texto' }, b.texto), h('div', { class: 'banner bad' }, ico('ban', 18), h('div', {}, 'No salió: ' + (b.detalle || 'sin detalle'))),
      h('div', { class: 'row' }, h('a', { class: 'btn sec', href: '#/hilo/' + b.empresa_id }, 'Ver conversación'), h('button', { class: 'sec', type: 'button', onclick: () => bpDescartar(b) }, 'Descartar')));

  const ta = h('textarea', { rows: 3, 'aria-label': 'Respuesta sugerida para ' + nom }, b.id in BP_EDIT ? BP_EDIT[b.id] : b.texto);
  const aprobar = h('button', { type: 'button', class: 'ok', 'data-bp-ap': b.id, onclick: () => bpAprobar(b) });
  ta.addEventListener('input', () => { if (ta.value.trim() === b.texto.trim()) delete BP_EDIT[b.id]; else BP_EDIT[b.id] = ta.value; bpEtiquetaAprobar(aprobar, b); restaurar.hidden = !(b.id in BP_EDIT); });
  const restaurar = h('button', { class: 'sec', type: 'button', hidden: !(b.id in BP_EDIT), onclick: () => { delete BP_EDIT[b.id]; ta.value = b.texto; restaurar.hidden = true; bpEtiquetaAprobar(aprobar, b); } }, 'Volver al texto del bot');
  bpEtiquetaAprobar(aprobar, b);
  let ventana = null;
  if (ult && ult.fecha) {
    const hs = 24 - (Date.now() - bpFecha(ult.fecha)) / 3600e3;
    if (Number.isFinite(hs)) ventana = hs <= 0 ? h('small', { class: 'bp-mal' }, 'Pasaron las 24 h desde su último mensaje: Meta no deja mandarlo. Al aprobar queda marcado para que lo veas vos.')
      : hs < 3 ? h('small', { class: 'bot-aviso' }, 'Queda' + (hs < 1 ? 'n ' + Math.max(1, Math.round(hs * 60)) + ' minutos' : hs < 1.5 ? ' 1 hora' : 'n ' + Math.round(hs) + ' horas') + ' de las 24 h para responderle.') : null;
  }
  const blq = POR_ID.get(+b.empresa_id), nc = blq && blq.no_contactar && b.tipo !== 'aviso' ? h('small', { class: 'bp-mal' }, 'Está en No contactar: no se le va a mandar.') : null;
  return h('div', { class: 'card bp-borr' }, cab, dijo, ta,
    b.detalle ? h('small', { class: 'bp-mal' }, b.detalle) : null, ventana, nc,
    b.razon ? h('small', {}, h('b', {}, b.tipo === 'aviso' ? 'Por qué te lo pasa: ' : 'Por qué responde esto: '), b.razon) : null,
    b.nota_equipo ? h('small', {}, h('b', {}, 'Nota para vos: '), b.nota_equipo) : null,
    h('div', { class: 'row bp-acc' }, aprobar, h('button', { class: 'sec', type: 'button', onclick: () => bpDescartar(b) }, 'Descartar'), restaurar,
      op.sinNombre ? null : h('a', { class: 'btn sec', href: '#/hilo/' + b.empresa_id }, 'Ver conversación')));
}
function bpBorradores(zona, pintar) {
  const pend = BP.borradores.filter(b => b.estado === 'pendiente'), otros = BP.borradores.filter(b => b.estado !== 'pendiente');
  const cab = h('div', { class: 'row' }, h('small', { class: 'sp' }, 'Lo que el bot propone responder. Podés cambiar el texto antes de aprobar. Al tocar "Aprobar y enviar" tenés 5 segundos para deshacer; después sale por el canal del cliente.'), bpActualizar(pintar));
  zona.replaceChildren(cab, ...(otros.length ? [h('h3', {}, 'Para mirar'), ...otros.map(b => bpTarjeta(b))] : []),
    ...(pend.length ? pend.map(b => bpTarjeta(b)) : [vacio(BP.cfg.activo ? 'No hay borradores para aprobar.' : 'No hay borradores. El bot está apagado.', 'check')]));
}

/* ===== Chats: los que el bot te pasó, los pausados y los apagados a mano ===== */
async function bpChatCambiar(c, cambios, okTxt) {
  const { error } = await db.from('bot_chats').upsert({ empresa_id: c.empresa_id, canal: c.canal, ...cambios, actualizado: new Date().toISOString() }, { onConflict: 'empresa_id,canal' });
  if (error) { toast('No se guardó: ' + textoError(error.message)); return false; }
  const mio = BP.chats.find(x => +x.empresa_id === +c.empresa_id && x.canal === c.canal);
  if (mio) Object.assign(mio, cambios); else BP.chats.unshift({ empresa_id: c.empresa_id, canal: c.canal, activo: true, pausado: false, revisar: false, ...cambios });
  if (okTxt) toast(okTxt);
  return true;
}
async function bpReanudar(c) {
  const r = await db.rpc('bot_chat_reanudar', { p_empresa: c.empresa_id, p_canal: c.canal });
  if (r.error) return toast('No se pudo reanudar: ' + (bpFaltaFn(r.error.message) ? 'falta instalar ' + BP_SQL.panel : textoError(r.error.message)));
  toast(r.data && r.data.ok ? 'Bot reanudado en ese chat' + (r.data.responde_ahora ? ': hay un mensaje sin responder, va a dejar un borrador' : '') : (r.data && r.data.detalle) || 'No se pudo reanudar', 5000);
  try { await bpCargar(true); } catch (_) {} bpRepintar();
}
function bpEstadoChat(c) {   // en castellano: qué pasa con el bot en ese chat
  if (!c) return null;
  const partes = [];
  if (c.revisar) partes.push('Te lo pasó el bot' + (c.revisar_motivo ? ': ' + String(BP_MOTIVO[c.revisar_motivo] || c.revisar_motivo).replace(/[.\s]+$/, '') : '') + '.');
  if (c.pausado) partes.push('Pausado' + (c.pausa_motivo ? ' (' + (BP_MOTIVO[c.pausa_motivo] || c.pausa_motivo).toLowerCase() + ')' : '') + (c.pausado_en ? ' ' + bpCuando(c.pausado_en) : '')
    + (c.pausa_hasta ? '. Vuelve solo ' + bpCuando(c.pausa_hasta) + '.' : '. Queda así hasta que lo reanudes.'));
  if (c.activo === false) partes.push('Apagado a mano en este chat.');
  return partes.join(' ');
}
function bpFilaChat(c, pintar) {
  const sw = h('input', { type: 'checkbox', role: 'switch', checked: c.activo !== false, 'aria-label': 'Bot en el chat de ' + bpNombre(c.empresa_id) + ' por ' + bpCanal(c.canal), onchange: async ev => {
    const v = ev.target.checked; ev.target.disabled = true;
    if (!(await bpChatCambiar(c, { activo: v }, v ? 'Bot prendido en ese chat' : 'Bot apagado en ese chat'))) { ev.target.checked = !v; ev.target.disabled = false; return; }
    pintar();
  } });
  return h('div', { class: 'card bp-chat' },
    h('div', { class: 'row' }, h('a', { class: 'sp bp-nombre', href: '#/hilo/' + c.empresa_id }, bpNombre(c.empresa_id)), h('span', { class: 'chip' }, bpCanal(c.canal)),
      c.revisar ? h('span', { class: 'chip nc' }, 'Para ver') : null, c.pausado ? h('span', { class: 'chip gab' }, 'Pausado') : null, c.activo === false ? h('span', { class: 'chip p3' }, 'Apagado') : null, sw),
    h('small', {}, bpEstadoChat(c)),
    h('div', { class: 'row bp-acc' }, h('a', { class: 'btn sec', href: '#/hilo/' + c.empresa_id }, 'Abrir conversación'),
      c.pausado ? h('button', { type: 'button', onclick: () => bpReanudar(c) }, 'Reanudar el bot') : null,
      c.revisar ? h('button', { class: 'sec', type: 'button', onclick: async () => { if (await bpChatCambiar(c, { revisar: false, revisar_motivo: null }, 'Listo')) pintar(); } }, c.pausado ? 'Ya lo vi (dejarlo pausado)' : 'Ya lo vi') : null));
}
function bpChats(zona, pintar) {
  const rev = BP.chats.filter(c => c.revisar), pau = BP.chats.filter(c => c.pausado && !c.revisar), apa = BP.chats.filter(c => c.activo === false && !c.pausado && !c.revisar);
  const canalSel = h('select', { 'aria-label': 'Canal' }, BP_CANALES.map(k => h('option', { value: k }, bpCanal(k))));
  const apagar = h('div', { class: 'card bp-card' }, h('h3', {}, 'Apagar el bot en una conversación'),
    h('small', {}, 'Para un cliente que querés atender siempre vos. El bot no le responde ni le sugiere nada por ese canal hasta que lo vuelvas a prender.'),
    h('div', { class: 'row' }, canalSel), bpBuscador('Buscar el contacto…', async e => { if (await bpChatCambiar({ empresa_id: e.id, canal: canalSel.value }, { activo: false }, 'Bot apagado para ' + e.nombre + ' por ' + bpCanal(canalSel.value))) pintar(); }));
  const sec = (t, ayuda, l) => l.length ? [h('h3', {}, t + ' (' + l.length + ')'), h('small', { class: 'bp-ayuda' }, ayuda), ...l.map(c => bpFilaChat(c, pintar))] : [];
  zona.replaceChildren(h('div', { class: 'row' }, h('small', { class: 'sp' }, 'Los chats donde el bot no está respondiendo y por qué.'), bpActualizar(pintar)),
    ...sec('Para que veas vos', 'El bot los dejó para una persona: reclamos, pagos, salud, descuentos, audios o imágenes, o algo que no supo. Al cliente le queda el aviso en Borradores.', rev),
    ...sec('Pausados', 'Respondiste a mano o el bot lo derivó. Mientras está pausado, el bot no hace nada en ese chat.', pau),
    ...sec('Apagados a mano', 'Chats donde apagaste el bot.', apa),
    ...(rev.length + pau.length + apa.length ? [] : [vacio('El bot no tiene ningún chat pausado ni para pasarte.', 'check')]), apagar);
}

/* ===== Ventas: lo que cerró el bot, para verificar el pago y pasárselo a quien entrega (27/12) =====
   Pedido: "que el bot nos marque todo en una sección de ventas cerradas: nombre, teléfono, dirección, qué quiere y cómo lo va a
   abonar, para que lo vayamos verificando y se lo pasemos a la persona que lo entrega o despacha".
   No toca la sección Ventas del CRM (esa descuenta stock y cuenta la ganancia): la venta de verdad la cargan ustedes al verificar. */
const BP_VENTA_ESTADO = { nueva: ['Para verificar', 'nc'], verificada: ['Verificada', 'cli'], despachada: ['Despachada', 'p3'], cancelada: ['Cancelada', 'p3'] };
const bpVentaPago = v => (v.estado === 'verificada' || v.estado === 'despachada' ? 'Pago verificado por el equipo' : v.pago_avisado ? 'Avisó que pagó' + (v.pago_avisado_en ? ' ' + bpCuando(v.pago_avisado_en) : '') + ': falta verificarlo' : /pos|recibir|efectivo/i.test(v.forma_pago || '') ? 'Paga al recibir' : 'Todavía no avisó que pagó');
function bpVentaTexto(v) {   // lo que se le pasa a quien entrega o despacha
  return ['Pedido Recover #' + v.id, 'Lleva: ' + (v.productos || 'sin dato'), 'Nombre: ' + (v.nombre || bpNombre(v.empresa_id)), 'Teléfono: ' + (v.telefono || 'sin dato'),
    'Dirección: ' + (v.direccion || 'sin dato'), 'Pago: ' + (v.forma_pago || 'sin dato') + ' (' + bpVentaPago(v).toLowerCase() + ')', v.nota ? 'Nota: ' + v.nota : null].filter(Boolean).join('\n');
}
async function bpVentaCambiar(v, cambios, okTxt) {
  const { error } = await db.from('bot_ventas').update({ ...cambios, actualizado: new Date().toISOString() }).eq('id', v.id);
  if (error) { toast('No se guardó: ' + textoError(error.message)); return false; }
  Object.assign(v, cambios); if (okTxt) toast(okTxt);
  if (typeof marcarMenu === 'function') marcarMenu(location.hash.split('/')[1] || 'hoy');   // el número del menú
  return true;
}
function bpFilaVenta(v, pintar) {
  const [et, cl] = BP_VENTA_ESTADO[v.estado] || [v.estado, ''];
  const dato = (t, x) => h('div', { class: 'bp-dato' }, h('small', {}, t), x ? h('span', {}, x) : h('span', { class: 'bp-falta' }, 'Falta'));
  const paso = (txt, estado, ok, clase) => h('button', { type: 'button', class: clase || null, onclick: async () => { if (await bpVentaCambiar(v, { estado }, ok)) pintar(); } }, txt);
  const nota = h('input', { type: 'text', value: v.nota || '', placeholder: 'Nota para el equipo o para quien entrega (opcional)', 'aria-label': 'Nota de la venta de ' + (v.nombre || bpNombre(v.empresa_id)),
    onchange: async ev => { await bpVentaCambiar(v, { nota: ev.target.value.trim() || null }, 'Nota guardada'); } });
  return h('div', { class: 'card bp-chat bp-venta' },
    h('div', { class: 'row' }, h('a', { class: 'sp bp-nombre', href: '#/hilo/' + v.empresa_id }, v.nombre || bpNombre(v.empresa_id)), h('span', { class: 'chip' }, bpCanal(v.canal)),
      h('span', { class: 'chip ' + cl }, et), v.pago_avisado && v.estado === 'nueva' ? h('span', { class: 'chip gab' }, 'Avisó que pagó') : null),
    dato('Lleva', v.productos), dato('Cómo paga', v.forma_pago ? v.forma_pago + ' · ' + bpVentaPago(v) : ''), dato('Teléfono', v.telefono), dato('Dirección', v.direccion),
    h('small', {}, 'Contacto: ' + bpNombre(v.empresa_id) + ' · anotada ' + bpCuando(v.cerrada_en || v.creado)), nota,
    h('div', { class: 'row bp-acc' }, h('a', { class: 'btn sec', href: '#/hilo/' + v.empresa_id }, 'Abrir conversación'),
      h('button', { class: 'sec', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(bpVentaTexto(v)); toast('Copiado: pegalo en el chat de quien entrega'); } catch (_) { toast('No se pudo copiar'); } } }, 'Copiar para la entrega'),
      v.estado === 'nueva' ? paso('Pago verificado', 'verificada', 'Marcada como verificada') : null,
      v.estado === 'verificada' ? paso('Ya se despachó', 'despachada', 'Marcada como despachada') : null,
      v.estado === 'nueva' || v.estado === 'verificada' ? paso('Cancelar', 'cancelada', 'Venta cancelada', 'sec') : paso('Volver a "para verificar"', 'nueva', 'Volvió a la lista', 'sec')));
}
function bpVentas(zona, pintar) {
  if (BP.faltaVentas) return zona.replaceChildren(h('div', { class: 'banner bad', role: 'alert' }, ico('ban', 18), h('div', {}, 'Falta correr db/conexiones/bot-05-ventas.sql en Supabase (SQL Editor) para que el bot pueda anotar las ventas.')));
  const de = e => BP.ventas.filter(v => v.estado === e);
  const sec = (t, ayuda, l) => l.length ? [h('h3', {}, t + ' (' + l.length + ')'), h('small', { class: 'bp-ayuda' }, ayuda), ...l.map(v => bpFilaVenta(v, pintar))] : [];
  zona.replaceChildren(h('div', { class: 'row' }, h('small', { class: 'sp' }, 'Las ventas que cerró el bot: quién compra, qué lleva, cómo paga y a dónde va. Verificá el pago y pasale los datos a quien entrega.'), bpActualizar(pintar)),
    ...sec('Para verificar y entregar', 'El cliente confirmó la compra. Si avisó que pagó, revisá que el pago haya entrado antes de entregar o despachar.', de('nueva')),
    ...sec('Verificadas: falta despachar', 'El pago está bien. Falta entregar o despachar. Acordate de cargar la venta en Ventas del CRM para que descuente el stock.', de('verificada')),
    ...sec('Despachadas', 'Ya salieron.', de('despachada').slice(0, 30)),
    ...sec('Canceladas', 'No se concretaron.', de('cancelada').slice(0, 15)),
    ...(BP.ventas.length ? [] : [vacio('Todavía no hay ventas cerradas por el bot.', 'check')]));
}

/* ===== Mejoras: probar el bot sin mandarle nada a nadie y dejarle indicaciones (28/12) =====
   Pedido: "quiero que el bot tenga una sección de mejoras en el CRM para poder ir puliendo el bot con Joaquín, mismo desde el CRM.
   Así no tenemos que depender de mi chat contigo y ambos podemos probarlo y pulirlo mismo desde ahí".
   Dos partes:
   - Probar el bot: una conversación de mentira. Responde el mismo bot que atiende los chats (función bot-responder, modo "probar"),
     con lo que sabe hoy y con las indicaciones cargadas. No se envía nada ni se toca ningún chat; queda en el Registro como "Prueba".
   - Indicaciones para el bot (tabla bot_mejoras): correcciones escritas por el equipo. El bot las lee antes de cada respuesta.
   Necesita db/conexiones/bot-06-mejoras.sql y la función bot-responder publicada con el modo "probar". */
const BPM_SQL = 'db/conexiones/bot-06-mejoras.sql', BPM_MAX = 30, BPM_LARGO = 500;
const BPM = { canal: 'instagram', nombre: '', msgs: [], venta: null, ocupado: false, error: '', borrador: '', gasto: null, tope: null,
  filas: null, falta: false, t: 0, form: { id: null, texto: '', ejemplo: '' }, enfocar: 0, dibujar: () => {} };
const bpmUrl = () => CFG.botProbarUrl || (CFG.url ? CFG.url + '/functions/v1/bot-responder' : '');
async function bpmQuien() { try { const s = db.auth && (await db.auth.getSession()); return (s && s.data && s.data.session && s.data.session.user && s.data.session.user.email) || ''; } catch (_) { return ''; } }
async function bpmCargar(forzar) {
  if (!forzar && BPM.filas && Date.now() - BPM.t < 20e3) return;
  const r = await db.from('bot_mejoras').select('id,texto,ejemplo,activa,autor,creado').order('id', { ascending: false }).limit(200);
  if (r.error) {
    if (!/bot_mejoras|does not exist|schema cache/i.test(r.error.message)) throw new Error(r.error.message);
    BPM.falta = true; BPM.filas = []; BPM.t = Date.now(); return;
  }
  BPM.falta = false; BPM.filas = r.data || []; BPM.t = Date.now();
}
/* Le pide al servidor qué respondería el bot a la conversación de prueba. No manda nada a ningún cliente. */
async function bpmPedir() {
  const url = bpmUrl(); if (!url) throw new Error('La prueba necesita el CRM conectado a la base.');
  const cuerpo = { modo: 'probar', canal: BPM.canal, nombre: BPM.nombre.trim(), venta: BPM.venta,
    mensajes: BPM.msgs.filter(m => m.direccion === 'in' || m.direccion === 'out').map(m => ({ direccion: m.direccion, texto: m.texto, t: m.t })) };
  let r; try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await tokenSesion(), apikey: CFG.key }, body: JSON.stringify(cuerpo) }); }
  catch (err) { throw new Error(textoError(err.message)); }
  let j = null; try { j = await r.json(); } catch (_) { /* no vino JSON */ }
  if (!j) throw new Error('El servidor del bot no respondió' + (r.status ? ' (' + r.status + ')' : '') + '.');
  if (!j.ok && r.status === 401 && j.error === 'No autorizado.') throw new Error('Falta publicar en Supabase la última versión de la función bot-responder (la que trae la prueba).');
  if (!j.ok) throw new Error(j.error || 'No se pudo hacer la prueba.');
  return j;
}
async function bpmMandar(texto, dibujar) {
  if (BPM.ocupado) return;
  if (texto) BPM.msgs.push({ direccion: 'in', texto, t: Date.now() });
  if (!BPM.msgs.length || BPM.msgs[BPM.msgs.length - 1].direccion !== 'in') return;
  BPM.ocupado = true; BPM.error = ''; dibujar();
  const ventaAntes = BPM.venta;
  try {
    const j = await bpmPedir();
    BPM.venta = j.venta || null; BPM.gasto = j.gasto_hoy_usd; BPM.tope = j.tope_diario_usd;
    BPM.msgs.push({ direccion: j.texto ? 'out' : 'nota', texto: j.texto || '', t: Date.now(), r: j, ventaAntes });
  } catch (err) { BPM.error = err.message; }
  BPM.ocupado = false; dibujar();
}
/* Vuelve a pedir la última respuesta (por ejemplo, después de agregar una indicación) con la misma conversación. */
function bpmRepetir(dibujar) {
  if (BPM.ocupado) return;
  let ultimo = null;
  while (BPM.msgs.length && BPM.msgs[BPM.msgs.length - 1].direccion !== 'in') ultimo = BPM.msgs.pop();
  if (ultimo && 'ventaAntes' in ultimo) BPM.venta = ultimo.ventaAntes;
  bpmMandar('', dibujar);
}
/* Arma una indicación nueva a partir de una respuesta del bot (de la prueba o del Registro) y lleva a escribirla. */
function bpmCorregir({ cliente, bot }) {
  const c = String(cliente || '').replace(/\s+/g, ' ').trim(), b = String(bot || '').trim();
  BPM.form = { id: null, texto: c ? 'Cuando el cliente dice "' + c.slice(0, 140) + '", ' : '', ejemplo: ((c ? 'Cliente: ' + c + '\n' : '') + (b ? 'Bot: ' + b : '')).slice(0, 1500) };
  BPM.enfocar = Date.now() + 2500;
  if (location.hash === '#/bot/mejoras') ruta(); else location.hash = '#/bot/mejoras';
}
function bpmBurbuja(m, i, dibujar) {
  if (m.direccion === 'in') return h('div', { class: 'bpm-b in' }, h('small', {}, 'Cliente'), h('p', {}, m.texto));
  const r = m.r || {}, desc = r.descartados || [];
  const queHizo = r.accion === 'derivar' ? 'Se lo pasa a una persona' + (r.motivo ? ' (' + String(BP_MOTIVO[r.motivo] || r.motivo).toLowerCase() + ')' : '') : r.accion === 'baja' ? 'Lo anota como baja' : null;
  const meta = [queHizo, m.texto ? m.texto.length + ' caracteres' : null, r.duracion_ms ? (r.duracion_ms / 1000).toFixed(1).replace('.', ',') + ' s' : null, r.costo_usd ? bpUsd(r.costo_usd) : null].filter(Boolean).join(' · ');
  const real = r.pausar ? 'En un chat real, acá el bot queda en pausa en ese chat y te llega el aviso.' : r.notificar ? 'En un chat real, acá te llega un aviso y el bot sigue atendiendo.' : null;
  let cliente = ''; for (let k = i - 1; k >= 0 && BPM.msgs[k].direccion === 'in'; k--) cliente = BPM.msgs[k].texto + (cliente ? ' / ' + cliente : '');
  return h('div', { class: 'bpm-b out' + (m.texto ? '' : ' nota') }, h('small', {}, 'Bot'),
    m.texto ? h('p', {}, m.texto) : h('p', { class: 'bpm-callo' }, 'No le respondió nada al cliente.'),
    meta ? h('small', {}, meta) : null,
    r.razon ? h('small', {}, h('b', {}, 'Por qué: '), r.razon) : null,
    r.nota_equipo ? h('small', {}, h('b', {}, 'Nota para el equipo: '), r.nota_equipo) : null,
    real ? h('small', { class: 'bot-aviso' }, real) : null,
    r.venta_cerrada ? h('small', { class: 'bot-aviso' }, 'En un chat real, esta venta queda anotada en la pestaña Ventas.') : null,
    desc.length ? h('details', { class: 'bpm-det' }, h('summary', {}, desc.length === 1 ? 'Antes escribió otra respuesta y no pasó el control' : 'Antes escribió ' + desc.length + ' respuestas que no pasaron el control'),
      ...desc.map(d => h('div', { class: 'bpm-desc' }, d.mensaje ? h('p', { class: 'cita' }, d.mensaje) : null, h('small', { class: 'bp-mal' }, (d.problemas || []).join(' '))))) : null,
    r.aviso ? h('small', { class: 'bp-mal' }, r.aviso) : null,
    h('div', { class: 'row' }, h('button', { class: 'sec', type: 'button', onclick: () => bpmCorregir({ cliente, bot: m.texto || '(no respondió)' }) }, 'Corregir esta respuesta')));
}
async function bpmGuardar(dibujar) {
  const f = BPM.form, texto = f.texto.replace(/\s+/g, ' ').trim();
  if (texto.length < 5) return toast('Escribí la indicación para el bot');
  if (texto.length > BPM_LARGO) return toast('La indicación es muy larga: máximo ' + BPM_LARGO + ' caracteres');
  const r = f.id ? await db.from('bot_mejoras').update({ texto, actualizado: new Date().toISOString() }).eq('id', f.id)
    : await db.from('bot_mejoras').insert({ texto, ejemplo: f.ejemplo || null, autor: (await bpmQuien()) || null });
  if (r.error) return toast('No se guardó: ' + textoError(r.error.message));
  BPM.form = { id: null, texto: '', ejemplo: '' };
  toast(f.id ? 'Indicación cambiada: el bot la usa desde el próximo mensaje' : 'Indicación guardada: el bot la usa desde el próximo mensaje', 4000);
  try { await bpmCargar(true); } catch (_) { /* queda la lista anterior */ }
  dibujar();
}
function bpmFilaIndicacion(x, dibujar) {
  const sw = h('input', { type: 'checkbox', role: 'switch', checked: x.activa !== false, 'aria-label': 'Indicación activa: ' + x.texto.slice(0, 60), onchange: async ev => {
    const v = ev.target.checked; ev.target.disabled = true;
    const { error } = await db.from('bot_mejoras').update({ activa: v, actualizado: new Date().toISOString() }).eq('id', x.id);
    if (error) { toast('No se guardó: ' + textoError(error.message)); ev.target.checked = !v; ev.target.disabled = false; return; }
    x.activa = v; toast(v ? 'Indicación prendida' : 'Indicación apagada: el bot ya no la lee'); dibujar();
  } });
  return h('div', { class: 'bpm-ind' + (x.activa === false ? ' off' : '') },
    h('div', { class: 'row' }, h('p', { class: 'sp' }, x.texto), sw),
    h('small', {}, [x.autor ? 'La escribió ' + x.autor : null, bpCuando(x.creado), x.activa === false ? 'apagada' : null].filter(Boolean).join(' · ')),
    x.ejemplo ? h('details', { class: 'bpm-det' }, h('summary', {}, 'La respuesta que la motivó'), h('p', { class: 'cita' }, x.ejemplo)) : null,
    h('div', { class: 'row' },
      h('button', { class: 'sec', type: 'button', onclick: () => { BPM.form = { id: x.id, texto: x.texto, ejemplo: x.ejemplo || '' }; BPM.enfocar = Date.now() + 2500; dibujar(); } }, 'Editar'),
      h('button', { class: 'sec', type: 'button', onclick: async () => {
        if (!confirm('¿Borrar esta indicación? El bot deja de seguirla.\n\n"' + x.texto.slice(0, 200) + '"')) return;
        const { error } = await db.from('bot_mejoras').delete().eq('id', x.id);
        if (error) return toast('No se borró: ' + textoError(error.message));
        BPM.filas = BPM.filas.filter(y => y.id !== x.id); if (BPM.form.id === x.id) BPM.form = { id: null, texto: '', ejemplo: '' };
        toast('Indicación borrada'); dibujar();
      } }, 'Borrar')));
}
function bpMejoras(zona, pintar) {
  // El CRM vuelve a armar la pantalla cuando entra un mensaje nuevo: lo que quede a medias (una respuesta que el bot todavía
  // está escribiendo) tiene que dibujarse en la pantalla nueva, no en la que ya no está. Por eso "dibujar" es siempre la última.
  const dibujar = () => BPM.dibujar();
  BPM.dibujar = () => {
    if (!zona.isConnected) return;
    // si estaban escribiendo en uno de los dos cuadros, el foco vuelve ahí después de redibujar
    const antes = document.activeElement, foco = antes && zona.contains(antes) ? antes.getAttribute('aria-label') : null;
    // ----- probar el bot -----
    const chat = h('div', { class: 'bpm-chat', role: 'log', 'aria-label': 'Conversación de prueba' },
      ...(BPM.msgs.length ? BPM.msgs.map((m, i) => bpmBurbuja(m, i, dibujar)) : [h('small', { class: 'bpm-vacio' }, 'Escribí abajo lo que escribiría un cliente, por ejemplo "hola, cuánto sale el sauna?".')]),
      BPM.ocupado ? h('small', { class: 'bpm-esc', role: 'status' }, 'El bot está escribiendo…') : null);
    const canal = h('select', { 'aria-label': 'Canal de la prueba' }, BP_CANALES.map(k => h('option', { value: k, selected: k === BPM.canal }, bpCanal(k))));
    canal.addEventListener('change', () => { BPM.canal = canal.value; });
    const nombre = h('input', { type: 'text', value: BPM.nombre, maxlength: 80, placeholder: 'Nombre del cliente (opcional)', 'aria-label': 'Nombre del cliente de la prueba' });
    nombre.addEventListener('input', () => { BPM.nombre = nombre.value; });
    const ta = h('textarea', { rows: 2, maxlength: 1500, placeholder: 'Escribí como el cliente…', 'aria-label': 'Mensaje del cliente', disabled: BPM.ocupado }, BPM.borrador);
    const mandar = () => { const t = ta.value.trim(); if (!t || BPM.ocupado) return; BPM.borrador = ''; BPM.enfocarChat = true; bpmMandar(t, dibujar); };
    ta.addEventListener('input', () => { BPM.borrador = ta.value; });
    ta.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); mandar(); } });
    const hayBot = BPM.msgs.some(m => m.direccion !== 'in'), ultimoEsBot = BPM.msgs.length && BPM.msgs[BPM.msgs.length - 1].direccion !== 'in';
    const v = BPM.venta, ficha = v ? [['Lleva', v.productos], ['Paga con', v.forma_pago], ['Nombre', v.nombre], ['Teléfono', v.telefono], ['Dirección', v.direccion]].filter(([, x]) => x).map(([k, x]) => k + ': ' + x).join(' · ') : '';
    const g = BPM.gasto != null ? BPM.gasto : BP.gasto, tope = BPM.tope != null ? BPM.tope : +BP.cfg.tope_diario_usd || 0;
    const probar = h('div', { class: 'card bp-card' }, h('h3', {}, 'Probar el bot'),
      h('small', {}, 'Una conversación de mentira: escribís como si fueras un cliente y contesta el mismo bot que atiende los chats, con lo que sabe hoy y con las indicaciones de abajo. No le llega a nadie y no toca ningún chat real. Cada respuesta cuesta lo mismo que una de verdad (menos de un centavo de dólar) y queda en el Registro como "Prueba".'),
      h('div', { class: 'row bpm-ops' }, canal, nombre,
        h('button', { class: 'sec', type: 'button', disabled: BPM.ocupado || !BPM.msgs.length, onclick: () => { BPM.msgs = []; BPM.venta = null; BPM.error = ''; dibujar(); } }, 'Empezar de nuevo')),
      chat,
      BPM.error ? h('div', { class: 'banner bad', role: 'alert' }, ico('ban', 18), h('div', { class: 'sp' }, BPM.error), h('button', { class: 'sec', type: 'button', onclick: () => bpmMandar('', dibujar) }, 'Reintentar')) : null,
      ficha ? h('small', {}, h('b', {}, v.estado === 'nueva' ? 'Venta cerrada · ' : 'Pedido que va anotando · '), ficha, v.pago_avisado ? ' · avisó que pagó' : '') : null,
      h('div', { class: 'row bpm-redactar' }, ta, h('button', { type: 'button', disabled: BPM.ocupado, onclick: mandar }, 'Enviar')),
      h('div', { class: 'row' }, h('small', { class: 'sp' }, g != null ? 'Gastado hoy: ' + bpUsd(g) + ' de ' + bpUsd(tope) + '. Las pruebas se frenan al 70 % del tope.' : ''),
        hayBot && ultimoEsBot ? h('button', { class: 'sec', type: 'button', disabled: BPM.ocupado, onclick: () => bpmRepetir(dibujar) }, 'Repetir la última respuesta') : null));

    // ----- indicaciones -----
    const filas = BPM.filas || [], activas = filas.filter(x => x.activa !== false), f = BPM.form;
    const it = h('textarea', { rows: 3, maxlength: BPM_LARGO, placeholder: 'Por ejemplo: Cuando pregunten si hacen envíos al interior, respondé que sí y preguntá a qué departamento.', 'aria-label': 'Indicación para el bot' }, f.texto);
    const cuenta = h('small', {}, f.texto.length + ' / ' + BPM_LARGO);
    it.addEventListener('input', () => { f.texto = it.value; cuenta.textContent = it.value.length + ' / ' + BPM_LARGO; });
    const cuerpo = BPM.falta ? h('div', { class: 'banner bad', role: 'alert' }, ico('ban', 18), h('div', {}, 'Falta correr ' + BPM_SQL + ' en Supabase (SQL Editor) para poder guardar indicaciones.'))
      : BPM.filas == null ? esqueleto(3)
      : h('div', {}, ...(filas.length ? filas.map(x => bpmFilaIndicacion(x, dibujar)) : [vacio('Todavía no le dejaron ninguna indicación al bot.', 'sparkles')]));
    const indic = h('div', { class: 'card bp-card bpm-form' }, h('h3', {}, 'Indicaciones para el bot' + (filas.length ? ' (' + (activas.length === 1 ? '1 activa' : activas.length + ' activas') + ')' : '')),
      h('small', {}, 'Lo que escriban acá el bot lo lee antes de cada respuesta, en los chats reales y en la prueba de arriba. Sirve para corregir cómo responde: "cuando pregunten por X, respondé Y", "no ofrezcas Z", "si dicen que es caro, contá primero la garantía". Los precios, el stock, los envíos y las formas de pago se cargan en Lo que sabe, no acá.'),
      BPM.falta ? null : it,
      BPM.falta ? null : f.ejemplo && !f.id ? h('details', { class: 'bpm-det' }, h('summary', {}, 'Se guarda junto con la respuesta que la motivó'), h('p', { class: 'cita' }, f.ejemplo)) : null,
      BPM.falta ? null : h('div', { class: 'row' }, h('span', { class: 'sp' }, cuenta), f.id || f.texto || f.ejemplo ? h('button', { class: 'sec', type: 'button', onclick: () => { BPM.form = { id: null, texto: '', ejemplo: '' }; dibujar(); } }, 'Cancelar') : null,
        h('button', { type: 'button', onclick: async ev => { ev.currentTarget.disabled = true; await bpmGuardar(dibujar); if (ev.target.isConnected) ev.target.disabled = false; } }, f.id ? 'Guardar el cambio' : 'Agregar indicación')),
      activas.length > BPM_MAX ? h('div', { class: 'banner warn' }, ico('bell', 18), h('div', {}, 'Hay ' + activas.length + ' indicaciones activas y el bot lee las ' + BPM_MAX + ' más nuevas. Apagá o borrá las que ya no hagan falta.')) : null,
      h('small', {}, 'Tres cosas que ninguna indicación cambia: el bot no inventa datos que no estén cargados, no dice que es una persona, y los reclamos, las devoluciones, los problemas de pago y las preguntas de salud los sigue pasando a una persona. Tampoco manda mensajes de más de 180 caracteres, salvo cuando pasa los datos para transferir.'),
      cuerpo);

    zona.replaceChildren(h('small', { class: 'bp-ayuda' }, 'Para pulir el bot entre ustedes: probalo acá, y cuando una respuesta no te guste tocá "Corregir esta respuesta" y escribile cómo tendría que haber respondido. Después tocá "Repetir la última respuesta" para ver si mejoró.'), probar, indic);
    setTimeout(() => {
      if (!chat.isConnected) return;   // ya se redibujó de nuevo: lo resuelve ese dibujo
      chat.scrollTop = chat.scrollHeight;
      if (BPM.enfocar > Date.now()) { indic.scrollIntoView({ block: 'start', behavior: 'smooth' }); it.focus({ preventScroll: true }); it.setSelectionRange(it.value.length, it.value.length); }
      else if (BPM.enfocarChat && !BPM.ocupado) { BPM.enfocarChat = false; ta.focus(); }
      else if (foco === 'Indicación para el bot' && it.isConnected) { it.focus({ preventScroll: true }); it.setSelectionRange(it.value.length, it.value.length); }
      else if (foco === 'Mensaje del cliente' && !BPM.ocupado) { ta.focus({ preventScroll: true }); ta.setSelectionRange(ta.value.length, ta.value.length); }
    }, 0);
  };
  dibujar();
  bpmCargar().then(dibujar)
    .catch(err => { if (zona.isConnected) toast('No pude leer las indicaciones: ' + textoError(err.message)); });
}

/* ===== Bajas: quienes pidieron no recibir más mensajes (la marca No contactar del CRM) ===== */
const bpDelBot = e => /lo anot[oó] el bot/i.test(e.no_contactar_motivo || '');
function bpBajas(zona, pintar) {
  const todos = EMP.filter(e => e.no_contactar).sort((a, b) => String(b.no_contactar_fecha || '').localeCompare(String(a.no_contactar_fecha || '')));
  const delBot = todos.filter(bpDelBot), F = BAJAS_F;
  const q = h('input', { type: 'search', placeholder: 'Buscar en la lista…', 'aria-label': 'Buscar en la lista de bajas', value: F.q });
  const cuerpo = h('div', {});
  const pintarLista = () => {
    const tt = F.q.trim().toLowerCase(), l = (F.bot ? delBot : todos).filter(e => !tt || (e.nombre + ' ' + (e.telefono || '') + ' ' + (e.no_contactar_motivo || '')).toLowerCase().includes(tt));
    cuerpo.replaceChildren(...(l.length ? l.slice(0, F.n).map(e => h('div', { class: 'card bp-chat' },
      h('div', { class: 'row' }, h('a', { class: 'sp bp-nombre', href: '#/empresa/' + e.id }, e.nombre), bpDelBot(e) ? h('span', { class: 'chip gab' }, 'Lo anotó el bot') : null,
        h('small', {}, e.no_contactar_fecha ? fmtF(String(e.no_contactar_fecha)) : 'sin fecha')),
      h('small', {}, e.no_contactar_motivo || 'Sin motivo anotado'),
      h('div', { class: 'row bp-acc' }, h('button', { class: 'sec', type: 'button', onclick: () => {
        if (!confirm('¿Sacar a ' + e.nombre + ' de la lista? El CRM y el bot van a poder escribirle de nuevo. Hacelo solo si te lo pidió esa persona.')) return;
        cambiar(e.id, { no_contactar: false, no_contactar_motivo: null }); toast(e.nombre + ' ya no está en la lista'); pintar();
      } }, 'Sacar de la lista')))) : [vacio(todos.length ? 'Nadie con ese filtro.' : 'Nadie pidió que no le escriban.', 'check')]),
      ...(l.length > F.n ? [h('button', { class: 'sec', type: 'button', onclick: () => { F.n += 60; pintarLista(); } }, 'Ver más (' + (l.length - F.n) + ')')] : []));
  };
  q.addEventListener('input', () => { F.q = q.value; F.n = 60; pintarLista(); });
  const filtro = (bot, txt) => h('button', { type: 'button', class: 'chip' + (F.bot === bot ? ' activo' : ''), 'aria-pressed': String(F.bot === bot), onclick: () => { F.bot = bot; F.n = 60; pintar(); } }, txt);
  const agregar = h('div', { class: 'card bp-card' }, h('h3', {}, 'Agregar a alguien'),
    h('small', {}, 'Si alguien te pidió por otro lado que no le escriban más.'),
    bpBuscador('Buscar el contacto…', e => {
      const m = prompt('Motivo para no contactar a ' + e.nombre + ':', 'Pidió no recibir más mensajes'); if (m === null) return;
      cambiar(e.id, { no_contactar: true, no_contactar_motivo: m.trim() || 'Pidió no recibir más mensajes', no_contactar_fecha: hoy() }); toast(e.nombre + ' agregado a la lista'); pintar();
    }, e => !e.no_contactar));
  zona.replaceChildren(h('small', { class: 'bp-ayuda' }, 'A quien está acá, el bot no le responde ni le sugiere nada, y el CRM esconde los botones para escribirle. Cuando alguien le pide al bot que no le escriban más, lo anota solo y te avisa. Es la misma marca "No contactar" de la ficha.'),
    h('div', { class: 'kpis' }, kpi(todos.length, 'en la lista', ''), kpi(delBot.length, 'anotados por el bot', '')),
    h('div', { class: 'chips-filtro', role: 'group', 'aria-label': 'Filtrar' }, filtro(false, 'Todos ' + todos.length), filtro(true, 'Anotados por el bot ' + delBot.length)), q, cuerpo, agregar);
  pintarLista();
}

/* ===== Registro y gasto ===== */
async function bpRegistroCargar() {
  const [f, d] = await Promise.all([
    db.from('bot_registro').select('id,creado,empresa_id,canal,tipo,detalle,texto,modelo,tokens_entrada,tokens_salida,costo_usd,duracion_ms').order('creado', { ascending: false }).limit(200),
    db.rpc('bot_resumen_dias', { p_dias: 7 })]);
  if (f.error) throw new Error(f.error.message);
  BPR = { filas: f.data || [], dias: d.error ? null : d.data || [], t: Date.now() };
}
const BPR_FILTROS = [['', 'Todo', null], ['enviadas', 'Enviadas', ['respuesta']], ['borradores', 'Borradores', ['borrador']], ['derivados', 'Derivados y bajas', ['derivado', 'baja']], ['errores', 'Errores', ['error']], ['callo', 'No respondió', ['salteado', 'fuera_de_ventana', 'tope']], ['pruebas', 'Pruebas', ['prueba']]];
function bpRegistro(zona, pintar) {
  const dibujar = () => {
    const R = BPR, tope = +BP.cfg.tope_diario_usd || 0, hoyD = R.dias && R.dias[0];
    const g = hoyD ? +hoyD.gasto : BP.gasto || 0;
    const kpis = h('div', { class: 'kpis' }, kpi(bpUsd(g), 'gastado hoy · tope ' + bpUsd(tope), tope && g >= tope ? 'bad' : tope && g >= tope * 0.8 ? 'warn' : 'ok'),
      kpi(hoyD ? hoyD.respuestas : '—', 'enviadas hoy', ''), kpi(hoyD ? hoyD.derivados : '—', 'derivados hoy', hoyD && hoyD.derivados ? 'warn' : ''), kpi(hoyD ? hoyD.errores : '—', 'errores hoy', hoyD && hoyD.errores ? 'bad' : 'ok'));
    const topeAviso = tope && g >= tope ? h('div', { class: 'banner bad', role: 'alert' }, ico('ban', 18), h('div', {}, 'Hoy se llegó al tope diario: el bot no responde más hasta mañana (hora de Uruguay) y te pasa los chats que entren. El tope se cambia en Control.')) : null;
    const max = R.dias ? Math.max(tope, ...R.dias.map(x => +x.gasto), 0.0001) : 1;
    const tabla = R.dias ? h('div', { class: 'card bp-card' }, h('h3', {}, 'Últimos 7 días'),
      h('div', { class: 'bp-tabla-c' }, h('table', { class: 'bp-tabla' }, h('thead', {}, h('tr', {}, ['Día', 'Gasto', '', 'Enviadas', 'Borradores', 'Derivados', 'Errores'].map(x => h('th', {}, x)))),
        h('tbody', {}, R.dias.map((x, i) => h('tr', {}, h('td', {}, i === 0 ? 'hoy' : fmtF(String(x.dia)).slice(0, 5)), h('td', { class: 'num' }, bpUsd(x.gasto)),
          h('td', { class: 'bp-barra' }, +x.gasto > 0 ? h('span', { style: 'width:' + Math.round(100 * +x.gasto / max) + '%' }) : null), h('td', { class: 'num' }, x.respuestas), h('td', { class: 'num' }, x.borradores), h('td', { class: 'num' }, x.derivados), h('td', { class: 'num' + (x.errores ? ' bp-mal' : '') }, x.errores)))))),
      h('small', {}, 'Total de los 7 días: ' + bpUsd(R.dias.reduce((s, x) => s + +x.gasto, 0)) + '. El gasto es lo que cobra la API de Claude por leer la conversación y escribir la respuesta.'))
      : h('div', { class: 'banner warn' }, ico('bell', 18), h('div', {}, 'No pude armar el resumen por día (falta instalar ' + BP_SQL.panel + ').'));
    const tipos = (BPR_FILTROS.find(x => x[0] === BPR_F) || BPR_FILTROS[0])[2], lista = tipos ? R.filas.filter(r => tipos.includes(r.tipo)) : R.filas;
    const chips = h('div', { class: 'chips-filtro', role: 'group', 'aria-label': 'Filtrar el registro' }, BPR_FILTROS.map(([k, t, ts]) => { const n = ts ? R.filas.filter(r => ts.includes(r.tipo)).length : R.filas.length;
      return h('button', { type: 'button', class: 'chip' + (k === BPR_F ? ' activo' : ''), 'aria-pressed': String(k === BPR_F), onclick: () => { BPR_F = k; dibujar(); } }, t + ' ' + n); }));
    const fila = r => { const [t, tono] = BP_TIPO[r.tipo] || [r.tipo, ''];
      return h('details', { class: 'bp-reg' + (r.tipo === 'error' ? ' mal' : '') },
        h('summary', {}, h('small', { class: 'bp-hora' }, bpCuando(r.creado)), h('span', { class: 'chip ' + tono }, t), h('b', {}, r.empresa_id ? bpNombre(r.empresa_id) : 'Sin contacto'), r.canal ? h('small', {}, bpCanal(r.canal)) : null,
          h('span', { class: 'sp bp-corta' }, r.detalle || ''), +r.costo_usd ? h('small', { class: 'num' }, bpUsd(r.costo_usd)) : null),
        h('div', { class: 'bp-reg-c' }, r.detalle ? h('p', {}, r.detalle) : null, r.texto ? h('p', { class: 'cita' }, r.texto) : null,
          h('small', {}, [r.modelo, r.tokens_entrada != null ? r.tokens_entrada + ' tokens leídos' : null, r.tokens_salida != null ? r.tokens_salida + ' escritos' : null, r.duracion_ms != null ? (r.duracion_ms / 1000).toFixed(1) + ' s' : null, bpUsd(r.costo_usd)].filter(Boolean).join(' · ')),
          h('div', { class: 'row' }, r.empresa_id ? h('a', { class: 'btn sec', href: '#/hilo/' + r.empresa_id }, 'Ver conversación') : null,
            r.texto ? h('button', { class: 'sec', type: 'button', onclick: () => bpmCorregir({ bot: r.texto }) }, 'Corregir esta respuesta') : null))); };
    zona.replaceChildren(...sinVacios(h('div', { class: 'row' }, h('small', { class: 'sp' }, 'Todo lo que hizo el bot, o decidió no hacer, y lo que costó.'), bpActualizar(async () => { try { await bpRegistroCargar(); } catch (_) {} pintar(); })),
      topeAviso, kpis, tabla, h('h3', {}, 'Registro'), chips, h('div', { class: 'card bp-regs' }, lista.length ? lista.map(fila) : vacio(R.filas.length ? 'Nada de ese tipo en los últimos 200 movimientos.' : 'El bot todavía no hizo nada.', 'inbox')),
      R.filas.length >= 200 ? h('small', { class: 'bp-ayuda' }, 'Se muestran los últimos 200 movimientos.') : null));
  };
  if (BPR) dibujar(); else zona.replaceChildren(esqueleto(4));
  if (BPR && Date.now() - BPR.t < 20e3) return;
  bpRegistroCargar().then(() => { if (zona.isConnected) dibujar(); })
    .catch(err => { if (!BPR && zona.isConnected) zona.replaceChildren(h('div', { class: 'banner bad', role: 'alert' }, ico('ban', 18), h('div', {}, 'No pude leer el registro: ' + textoError(err.message)))); });
}

/* ===== En la conversación: el estado del bot en ese chat, el interruptor y el borrador pendiente (lo llama vHilo) ===== */
function botEnHilo(e, hl) {
  if (!db) return null;
  const caja = h('div', { class: 'bp-hilo', hidden: true });
  const pintar = () => {
    if (!BP || BP.falta) return;
    const c = BP.cfg, deEste = x => +x.empresa_id === +e.id;
    const canales = BP_CANALES.filter(k => BP.chats.some(x => deEste(x) && x.canal === k) || BP.borradores.some(x => deEste(x) && x.canal === k) || (c.activo && c.canales[k] && hl && (hl.canales || []).includes(k)));
    if (!canales.length) { caja.hidden = true; return; }
    const filas = canales.map(k => {
      const chat = BP.chats.find(x => deEste(x) && x.canal === k);
      const estado = !c.activo ? 'apagado en general' : !c.canales[k] ? 'canal apagado' : c.solo_contactos.length && !c.solo_contactos.includes(+e.id) ? 'no atiende este chat (modo de prueba)'
        : chat && chat.activo === false ? 'apagado en este chat' : chat && chat.pausado ? bpEstadoChat({ ...chat, revisar: false, activo: true }) : chat && chat.revisar ? 'te pasó este chat' : 'atento a este chat (' + (bpAutoEn(c, e.id) ? 'responde solo' : 'deja borradores') + ')';
      const sw = h('input', { type: 'checkbox', role: 'switch', checked: !chat || chat.activo !== false, 'aria-label': 'Bot en este chat por ' + bpCanal(k), onchange: async ev => {
        const v = ev.target.checked; ev.target.disabled = true;
        if (!(await bpChatCambiar({ empresa_id: e.id, canal: k }, { activo: v }, v ? 'Bot prendido en este chat' : 'Bot apagado en este chat'))) { ev.target.checked = !v; ev.target.disabled = false; return; }
        pintar();
      } });
      return h('div', { class: 'row bp-hilo-f' }, ico('sparkles', 16), h('span', { class: 'sp' }, h('b', {}, 'Bot · ' + bpCanal(k) + ': '), estado),
        chat && chat.pausado ? h('button', { class: 'sec', type: 'button', onclick: () => bpReanudar(chat) }, 'Reanudar') : null,
        chat && chat.revisar ? h('button', { class: 'sec', type: 'button', onclick: async () => { if (await bpChatCambiar(chat, { revisar: false, revisar_motivo: null }, 'Listo')) { pintar(); if (typeof marcarMenu === 'function') marcarMenu('hilo'); } } }, 'Ya lo vi') : null, sw);
    });
    const revs = BP.chats.filter(x => deEste(x) && x.revisar && x.revisar_motivo).map(x => h('small', { class: 'bp-mal' }, 'Por qué te lo pasó: ' + (BP_MOTIVO[x.revisar_motivo] || x.revisar_motivo)));
    const borr = BP.borradores.filter(x => deEste(x)).map(b => bpTarjeta(b, { sinNombre: true }));
    caja.hidden = false; caja.replaceChildren(...filas, ...revs, ...(borr.length ? [h('small', { class: 'bp-ayuda' }, 'Respuesta que propone el bot (si respondés vos desde abajo, este borrador se descarta solo y el bot se pausa en este chat):'), ...borr] : []));
  };
  if (BP) pintar();
  bpCargar(!!BP && Date.now() - BP.t > 5e3).then(() => pintar()).catch(() => {});   // en la conversación se lee seguido: si respondiste a mano, el borrador viejo desaparece enseguida
  return caja;
}

/* ---------- se anota en las pantallas (el menú ya lo puso bot.js) ---------- */
VISTAS.bot = vBotPanel;
