'use strict';
/* Claudio resuelve (13/12, pedido de Joaquín: "que no sea que solo esté ahí flotando, que pueda arrancar a resolverlos").
   1) "Resolver ahora" (o tocar el centro de la esfera): va aviso por aviso, escribe la respuesta (con IA si el cliente escribió;
      con el texto de seguimiento, cobro o posventa si no), la manda por el canal que se puede y pasa al siguiente.
      Cada envío espera 5 s con "Mandar ya", "Editar", "Saltear" y "Frenar". Lo delicado no lo toca: te lo deja anotado.
   2) "Lo que Claudio hace solo": interruptores de lo que manda el servidor sin que abras el CRM (funciones claudio-auto y
      responder-sombra, conexión 32) y la lista de lo último que hizo.
   Se carga después de secciones.js (usa avisos, borrador, canalPara, llamarWA, mandarMail, mandarML, pedirBorradorIA, …). */

const DELICADO = /(reclam|garant[ií]a|devoluci|devolv|reembols|descuent|rebaja|defectuos|(?<![a-záéíóúüñ])rot[oa]s?(?![a-záéíóúüñ])|estaf|denunci|enojad|abogad|m[eé]dic|lesi[oó]n|embaraz|presi[oó]n arterial)/i;
const ESPERA_RESOLVER = 5;
let PILOTO = null;   // { cola, i, hechos: [{a, canal}], dejados: [{a, motivo}], frenar, actual, zona }
const pilotoEstado = () => PILOTO && { actual: PILOTO.actual, hechos: new Set(PILOTO.hechos.map(x => x.a.key)) };   // para que la esfera muestre en qué está

// ¿el cliente escribió por este canal en las últimas 24 h? WhatsApp, Instagram y Facebook solo dejan texto libre dentro de esa ventana
function enVentana(e, canal) {
  const u = todosMsgs().filter(m => m.empresa_id === e.id && m.canal === canal && dirEf(m) === 'in' && m.fecha).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))[0];
  if (!u) return false;
  const f = String(u.fecha).replace(' ', 'T').slice(0, 19), ms = Date.parse(f + (f.length <= 16 ? ':00' : '') + '-03:00');
  return Date.now() - ms < 23 * 36e5;   // una hora de margen
}
function asuntoRe(e) {   // "Re:" del último mail con ese contacto (así va en la misma conversación del cliente)
  const m = todosMsgs().filter(x => x.empresa_id === e.id && x.canal === 'mail' && /^Asunto: /.test(x.resumen || '')).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))[0];
  const a = m && /^Asunto: (.+?) · /.exec(m.resumen || '');
  return a ? (/^re:/i.test(a[1]) ? a[1] : 'Re: ' + a[1]) : 'Recover';
}
// lo que mandó la API de WhatsApp (número de Recover) tiene el id de Meta "wamid."; lo cargado de planillas o mandado desde el WhatsApp personal, no
const charlaConRecover = e => { const u = todosMsgs().filter(m => m.empresa_id === e.id && m.canal === 'whatsapp' && dirEf(m) === 'out').sort((x, y) => String(y.fecha).localeCompare(String(x.fecha)))[0]; return !!(u && /^wamid\./.test(String(u.externo_id || ''))); };
// qué consultó, para seguimiento_consulta ("Vi que consultaste por {{2}}"): según lo que escribió el cliente
const interesCliente = e => { const t = todosMsgs().filter(m => m.empresa_id === e.id && dirEf(m) === 'in').map(m => m.resumen || '').join(' ').toLowerCase();
  const sauna = /sauna/.test(t), frio = /piscin|pileta|ice ?bath|hielo|agua fr[ií]a|ba[ñn]era|inmersi/.test(t);
  return sauna && !frio ? 'el sauna' : frio && !sauna ? 'las piscinas de agua fría' : 'las piscinas de agua fría y los saunas'; };
async function plantillaPara(nombre, e) {   // plantilla aprobada con {{1}} = nombre (como el selector de plantillas) y, en seguimiento_consulta, {{2}} = qué consultó
  let l; try { l = await plantillasWA(); } catch (_) { return null; }
  const p = l.find(x => x.nombre === nombre); if (!p || p.variables > (nombre === 'seguimiento_consulta' ? 2 : 1)) return null;
  const n1 = (e.nombre || '').replace(/^[A-Z]{2,3}\s·\s/, '').split(/\s+/)[0] || 'equipo', vars = [n1, interesCliente(e)].slice(0, p.variables);
  return { nombre: p.nombre, idioma: p.idioma, variables: vars, texto: p.texto.replace(/\{\{(\d+)\}\}/g, (_, k) => vars[k - 1] || '') };
}

/* Qué haría Claudio con un aviso: { canal, texto | ia | plantilla, asunto } o { no: 'por qué te lo deja' } */
async function planResolver(a) {
  const e = POR_ID.get(a.emp);
  if (!e) return { no: 'no encuentro el contacto' };
  if (bloqueada(e)) return { no: 'está en No contactar' };
  if (a.p === 0 || DELICADO.test(a.texto || '')) return { no: 'es delicado (reclamo, garantía, descuento o salud): lo ves vos' };
  if (a.tipo === 'Tarea vencida') return { no: 'es una tarea tuya: hacela o pasala de día' };
  if (a.tipo === 'Cerrar') return { no: 'darlo por perdido o pausarlo lo decidís vos' };
  if (a.tipo === 'Pendiente') return { no: 'quedó algo prometido (PENDIENTE): mandalo vos con el adjunto' };
  const escribio = /^resp:/.test(a.key) && a.tipo !== 'Compra';
  let canal = a.canal || canalPara(e), plantilla = null;
  if (canal === 'mercadolibre') { if (!db || !CFG.mlUrl || !mlObjetivo(e)) return { no: 'Mercado Libre no deja escribirle ahora (no hay pregunta ni compra para responder)' }; }
  else if (canal === 'mail') { if (!hayMail(e)) return { no: 'no tiene un mail válido' }; }
  else if (['whatsapp', 'instagram', 'facebook'].includes(canal)) {
    const conectado = canal === 'whatsapp' ? !!db && !!CFG.waUrl && hayWA(e) : !!db && !!CFG.metaUrl && hayMeta(e, canal);
    if (!conectado) { if (!escribio && hayMail(e)) canal = 'mail'; else return { no: 'no se le puede escribir por ' + CANALES[canal][0] + ' desde acá' }; }
    else if (!enVentana(e, canal)) {
      if (canal === 'whatsapp' && (a.tipo === 'Seguimiento' || a.tipo === 'Pago')) {
        if (!charlaConRecover(e)) return { no: 'le escribiste desde otro número de WhatsApp (no el de Recover): seguilo desde ese número' };   // una plantilla del 099 668 318 le llegaría de un número desconocido
        if (a.tipo === 'Pago' || (a.toque || 1) === 1) plantilla = await plantillaPara(a.tipo === 'Pago' ? 'recordatorio_pago' : 'seguimiento_consulta', e);   // "Vi que consultaste por…" sirve para el primer toque
      }
      if (!plantilla) {
        if (!escribio && hayMail(e)) canal = 'mail';
        else return { no: CANALES[canal][0] + ' solo deja escribir libre hasta 24\u00a0h después de su último mensaje' + (canal === 'whatsapp' ? '; fuera de eso va una plantilla (elegila vos)' : '') };
      }
    }
  } else return { no: 'por ' + ((CANALES[canal] || [canal])[0]) + ' no se puede mandar desde el CRM' };
  if (plantilla) return { canal, plantilla, texto: plantilla.texto };
  if (escribio) return { canal, ia: true, asunto: canal === 'mail' ? asuntoRe(e) : null };
  return { canal, texto: borrador(a), asunto: canal === 'mail' ? asuntoRe(e) : null };
}

/* Manda lo que decidió el plan y lo anota como cualquier envío del CRM (historial, último contacto, aviso resuelto) */
async function mandarResuelto(e, plan, key) {
  const texto = textoSinRaya(plan.texto || '').trim();
  if (!plan.plantilla && !texto) throw new Error('El texto está vacío');
  if (plan.canal === 'whatsapp') {
    const j = await llamarWA(plan.plantilla ? { empresa_id: e.id, plantilla: plan.plantilla } : { empresa_id: e.id, texto });
    if (!j.ok) throw new Error(j.codigo === 'fuera_de_ventana' ? 'pasaron 24 h: WhatsApp solo deja mandar una plantilla' : j.error || 'WhatsApp no aceptó el mensaje');
    const f = j.fila || {};
    if (!f.id || !S.mensajes.some(m => String(m.id) === String(f.id))) agregarEnviado({ id: f.id || 'n' + Date.now(), empresa_id: e.id, canal: 'whatsapp', direccion: 'out', fecha: f.fecha || ahora(), resumen: f.resumen || (plan.plantilla ? plan.plantilla.texto : texto).slice(0, 300), externo_id: f.externo_id || null }, j.aviso);
  } else if (plan.canal === 'instagram' || plan.canal === 'facebook') {
    const tokenSes = await tokenSesion();
    const r = await fetch(CFG.metaUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tokenSes, apikey: CFG.key }, body: JSON.stringify({ empresa_id: e.id, canal: plan.canal, texto }) });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) throw new Error(j.error || CANALES[plan.canal][0] + ' no aceptó el mensaje');
    const f = j.fila || {};
    if (!f.id || !S.mensajes.some(m => String(m.id) === String(f.id))) agregarEnviado({ id: f.id || 'n' + Date.now(), empresa_id: e.id, canal: plan.canal, direccion: 'out', fecha: f.fecha || ahora(), resumen: f.resumen || texto.slice(0, 300), externo_id: f.externo_id || null }, j.aviso);
  } else if (plan.canal === 'mail') await mandarMail(e, plan.asunto || 'Recover', texto);
  else if (plan.canal === 'mercadolibre') await mandarML(e, texto);
  else throw new Error('Canal sin envío directo');
  cambiar(e.id, { ultimo_contacto: ahora() });
  if (key) cerrarAvisoTrasEnviar(e, key);
}

/* ---------- la corrida: un aviso por vez, a la vista ---------- */
function pilotoArrancar() {
  if (PILOTO) return;
  const zona = document.getElementById('piloto'); if (!zona) return;
  const cola = avisos().slice(0, 40);
  if (!cola.length) return toast('No hay nada para resolver');
  PILOTO = { cola, i: 0, hechos: [], dejados: [], frenar: false, actual: null, zona };
  zona.dataset.esperando = '1';   // mientras corre, el tiempo real no redibuja la pantalla (avisa con el cartel de "Actualizar")
  zona.scrollIntoView({ behavior: 'smooth', block: 'start' });
  correrPiloto().catch(err => { console.error('piloto', err); terminarPiloto('Se cortó: ' + textoError(err.message)); });
}
function pintarPiloto(a, estado, extra) {
  const P = PILOTO, e = POR_ID.get(a.emp), n = P.cola.length;
  const cab = h('div', { class: 'row' }, h('div', { class: 'avatar' }, CL().nombre[0]), h('div', { class: 'sp' }, h('b', {}, CL().nombre + ' está resolviendo'),
    h('small', {}, `${P.i + 1} de ${n} · ${P.hechos.length} ${P.hechos.length === 1 ? 'mandado' : 'mandados'} · ${P.dejados.length} para vos`)));
  const barra = h('div', { class: 'piloto-barra', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(n), 'aria-valuenow': String(P.i) }, h('i', { style: 'width:' + Math.round(P.i / n * 100) + '%' }));
  const cuerpo = h('div', { class: 'piloto-actual' },
    h('small', {}, [a.tipo, a.canal && CANALES[a.canal] ? CANALES[a.canal][0] : null, /^resp:/.test(a.key) && horaDe(a.fecha) ? cuandoLargo(a.fecha) : null].filter(Boolean).join(' · ')),
    e ? h('a', { class: 'item', href: '#/hilo/' + e.id }, h('b', {}, e.nombre)) : h('b', {}, a.texto || ''),
    a.texto && /^resp:/.test(a.key) ? h('small', { class: 'cita' }, '“' + a.texto.slice(0, 160) + '”') : null,
    estado, extra || null);
  P.zona.replaceChildren(h('div', { class: 'card piloto' }, cab, barra, cuerpo, listaPiloto()));
}
function listaPiloto(P = PILOTO) {
  if (!P || (!P.hechos.length && !P.dejados.length)) return null;
  return h('details', { class: 'piloto-lista' }, h('summary', {}, 'Lo que va (' + (P.hechos.length + P.dejados.length) + ')'),
    ...P.hechos.map(x => h('small', { class: 'ok' }, '✓ ' + ((POR_ID.get(x.a.emp) || {}).nombre || x.a.texto) + ' · ' + (CANALES[x.canal] || [x.canal])[0])),
    ...P.dejados.map(x => h('small', {}, '• ' + ((POR_ID.get(x.a.emp) || {}).nombre || x.a.texto) + ': ' + x.motivo)));
}
// cuenta regresiva de 5 s: 'mandar' | 'saltear' | 'frenar'. "Editar" la pausa y deja cambiar el texto.
function esperarDecision(a, plan) {
  return new Promise(fin => {
    let s = ESPERA_RESOLVER, editando = false, listo = false;
    const salir = v => { if (listo) return; listo = true; clearInterval(t); fin(v); };
    const cuenta = h('b', {}, String(s)), texto = h('p', { class: 'cita piloto-texto' }, plan.texto);
    const aviso = h('small', { class: 'directo' }, h('span', {}, 'Se manda por ' + (CANALES[plan.canal] || [plan.canal])[0] + (plan.plantilla ? ' (plantilla ' + plan.plantilla.nombre + ')' : '') + ' en '), cuenta, ' s');
    const ya = h('button', { class: 'enviar', type: 'button', onclick: () => { if (editando) plan.texto = ta.value; salir('mandar'); } }, ico('next', 18), ' Mandar ya');
    const ta = h('textarea', { rows: 4 });
    const editar = h('button', { class: 'sec', type: 'button', onclick: () => {
      if (plan.plantilla) return toast('Las plantillas de WhatsApp no se pueden editar');
      editando = true; ta.value = plan.texto; texto.replaceWith(ta); ta.focus(); aviso.replaceChildren('Pausado: cambiá el texto y tocá "Mandar ya".'); editar.disabled = true; } }, 'Editar');
    const botones = h('div', { class: 'row piloto-botones' }, ya, editar,
      h('button', { class: 'sec', type: 'button', onclick: () => salir('saltear') }, 'Saltear'),
      h('button', { class: 'sec', type: 'button', onclick: () => salir('frenar') }, 'Frenar'));
    pintarPiloto(a, h('div', {}, texto, aviso), botones);
    const t = setInterval(() => {
      if (!PILOTO || !PILOTO.zona.isConnected) return salir('frenar');   // cambiaste de pantalla: no se manda nada
      if (editando) return;
      s--; cuenta.textContent = String(s);
      if (s <= 0) salir('mandar');
    }, 1000);
  });
}
async function correrPiloto() {
  const P = PILOTO;
  for (; P.i < P.cola.length && !P.frenar; P.i++) {
    if (!P.zona.isConnected) { P.frenar = true; break; }
    const a = P.cola[P.i], e = POR_ID.get(a.emp);
    P.actual = a.key;
    pintarPiloto(a, h('small', { class: 'directo', role: 'status' }, 'Pensando qué hacer…'));
    let plan;
    try { plan = await planResolver(a); } catch (err) { plan = { no: textoError(err.message) }; }
    if (!plan.no && plan.ia) {
      pintarPiloto(a, h('small', { class: 'directo', role: 'status' }, ico('sparkles', 16), ' Escribiendo la respuesta con IA…'));
      try {
        const j = await pedirBorradorIA(e);
        if (j.derivar) plan = { no: 'sugiere que lo resuelvas vos: ' + (j.motivo || 'tema sensible') };
        else if (!j.borrador) plan = { no: 'la IA no devolvió una respuesta' };
        else plan.texto = j.borrador;
      } catch (err) { plan = { no: 'no pude escribir con IA: ' + textoError(err.message) }; }
    }
    if (plan.no) { P.dejados.push({ a, motivo: plan.no }); continue; }
    const dec = await esperarDecision(a, plan);
    if (dec === 'frenar') { P.frenar = true; break; }
    if (dec === 'saltear') { P.dejados.push({ a, motivo: 'lo salteaste' }); continue; }
    pintarPiloto(a, h('small', { class: 'directo', role: 'status' }, 'Mandando…'));
    try { await mandarResuelto(e, plan, a.key); P.hechos.push({ a, canal: plan.canal }); }
    catch (err) { P.dejados.push({ a, motivo: 'no salió: ' + textoError(err.message) }); }
  }
  terminarPiloto(P.frenar ? 'Frenado.' : '');
}
function terminarPiloto(prefijo) {
  const P = PILOTO; if (!P) return;
  PILOTO = null;
  if (!P.zona.isConnected) return;
  delete P.zona.dataset.esperando;
  const resto = P.cola.length - P.i;
  P.zona.replaceChildren(h('div', { class: 'card piloto fin' },
    h('div', { class: 'row' }, h('div', { class: 'avatar' }, CL().nombre[0]), h('div', { class: 'sp' }, h('b', {}, [prefijo, 'Mandé ' + P.hechos.length + (P.hechos.length === 1 ? ' mensaje' : ' mensajes') + '.'].filter(Boolean).join(' ')),
      h('small', {}, P.dejados.length ? 'Te dejé ' + P.dejados.length + ' para vos (abajo el motivo de cada uno).' : 'No quedó nada para vos.') )),
    listaPiloto(P),
    h('div', { class: 'row' }, h('button', { class: 'enviar', type: 'button', onclick: () => ruta() }, 'Ver lo que quedó'), resto > 0 && h('small', {}, 'Quedaron ' + resto + ' sin mirar.'))));
  const d = P.zona.querySelector('details'); if (d) d.open = true;
}

/* ---------- lo que hace solo, sin que abras el CRM (servidor) ---------- */
const AUTO = [
  ['auto_campana', 'Campaña por mail a gimnasios y kinesiología', 'Primer mail con el texto aprobado de cada rubro y el recordatorio a los 2\u00a0días si no respondió. Lunes a viernes de 10 a 18\u00a0h, hasta 30 por día.'],
  ['auto_seguimientos', 'Seguimientos de catálogo, oferta y cotización', 'A los 3, 7 y 14 días sin respuesta, por mail o por la plantilla de WhatsApp. Instagram y Facebook pasadas 24\u00a0h no dejan: esos quedan para vos.'],
  ['auto_pagos', 'Recordatorios de pago', 'Ventas en "Falta pago": al día siguiente y 3 días después. Si sigue sin pagar, queda para vos.'],
  ['auto_respuestas', 'Respuestas de horarios, dirección y catálogo', 'Contesta solo esas preguntas por WhatsApp, Instagram y Facebook (el catálogo va en PDF) y te avisa por Telegram. Lo demás te lo deja.']];
const NOM_ACC = { campana: 'Campaña', recordatorio: 'Recordatorio', seguimiento: 'Seguimiento', pago: 'Cobro', respuesta: 'Respuesta' };
// Lo último que se leyó (14/12): al volver a Claudio o cuando se redibuja (cada vez que resolvés algo) la tarjeta sale al instante y se
// actualiza por detrás si pasó más de 1 minuto. Antes mostraba "cargando" y le pedía las dos cosas a la base cada vez.
let SOLO_MEMO = null;
async function tarjetaSolo(zona) {
  if (!db) { zona.replaceChildren(); return; }
  if (SOLO_MEMO) pintarSolo(zona, SOLO_MEMO.cfg, SOLO_MEMO.acc); else zona.replaceChildren(esqueleto(2));
  if (SOLO_MEMO && Date.now() - SOLO_MEMO.t < 60e3) return;
  const [cfg, acc] = await Promise.all([db.from('config').select('clave,valor').in('clave', AUTO.map(x => x[0])), db.from('auto_acciones').select('clave,tipo,empresa_id,canal,estado,detalle,creada').order('creada', { ascending: false }).limit(60)]);
  if (acc.error && SOLO_MEMO) return;   // no se pudo actualizar: queda lo último que se vio
  if (!acc.error && !cfg.error) SOLO_MEMO = { t: Date.now(), cfg, acc };
  if (!zona.isConnected) return;   // ya te fuiste de la pantalla
  const abierta = !!zona.querySelector('details[open]');
  pintarSolo(zona, cfg, acc);
  if (abierta) { const d = zona.querySelector('details'); if (d) d.open = true; }   // si tenías abierta la lista, sigue abierta
}
function pintarSolo(zona, cfg, acc) {
  if (acc.error) {
    const falta = /does not exist|schema cache|relation/i.test(acc.error.message);
    return zona.replaceChildren(h('div', { class: 'banner info' }, ico('bell', 18), h('div', {}, falta ? 'Lo que Claudio hace solo todavía no está instalado en el servidor (falta la conexión 32).' : 'No pude leer lo que hizo Claudio solo: ' + textoError(acc.error.message))));
  }
  const val = Object.fromEntries((cfg.data || []).map(c => [c.clave, c.valor === true || c.valor === 'true']));
  const hoyL = hoy(), deHoy = (acc.data || []).filter(x => x.estado === 'enviado' && fechaLocal(x.creada).slice(0, 10) === hoyL);
  const filas = AUTO.map(([k, t, d]) => {
    const sw = h('input', { type: 'checkbox', role: 'switch', checked: !!val[k], 'aria-label': t, onchange: async ev => {
      const on = ev.target.checked; ev.target.disabled = true;
      const { error } = await db.from('config').upsert({ clave: k, valor: on });
      ev.target.disabled = false;
      if (error) { ev.target.checked = !on; return avisarNoGuardo(error); }
      if (S.config) (S.config.auto = S.config.auto || {})[k] = on;   // Prospección lo usa para no ofrecer a mano lo que manda la campaña
      if (SOLO_MEMO && SOLO_MEMO.cfg && SOLO_MEMO.cfg.data) { const f = SOLO_MEMO.cfg.data.find(x => x.clave === k); if (f) f.valor = on; else SOLO_MEMO.cfg.data.push({ clave: k, valor: on }); }   // al redibujar se ve como quedó
      toast(on ? 'Prendido: ' + t.toLowerCase() : 'Apagado: ' + t.toLowerCase());
    } });
    return h('label', { class: 'solo-fila' }, sw, h('span', {}, h('b', {}, t), h('small', {}, d)));
  });
  const fila = x => { const e = POR_ID.get(x.empresa_id), f = fechaLocal(x.creada);
    return h(e ? 'a' : 'div', { class: 'solo-acc ' + x.estado, href: e ? '#/hilo/' + e.id : null },
      h('div', { class: 'row' }, h('b', { class: 'sp' }, e ? e.nombre : 'Contacto ' + (x.empresa_id || '')), h('small', { class: 'cuando' }, cuandoLargo(f))),
      h('small', {}, [NOM_ACC[x.tipo] || x.tipo, x.canal && CANALES[x.canal] ? CANALES[x.canal][0] : x.canal, x.estado === 'enviado' ? 'mandado' : x.estado === 'salteado' ? 'te lo dejó: ' + (x.detalle || '') : x.estado === 'error' ? 'no salió: ' + (x.detalle || '') : 'mandando…'].filter(Boolean).join(' · '))); };
  const ultimas = (acc.data || []).slice(0, 12);
  zona.replaceChildren(h('div', { class: 'card solo' },
    h('div', { class: 'row' }, h('h3', { class: 'sp' }, 'Lo que ' + CL().nombre + ' hace solo'), h('small', {}, deHoy.length ? deHoy.length + (deHoy.length === 1 ? ' mandado hoy' : ' mandados hoy') : 'Hoy no mandó nada todavía')),
    h('small', {}, 'Sin que abras el CRM. Nunca a "No contactar", ni a quien te escribió y espera tu respuesta. Apagalo cuando quieras.'),
    ...filas,
    ultimas.length ? h('details', { class: 'solo-lista' }, h('summary', {}, 'Lo último que hizo (' + ultimas.length + ')'), ...ultimas.map(fila)) : h('small', { class: 'directo' }, 'Todavía no hizo nada solo.')));
}
