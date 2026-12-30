'use strict';
/* Tareas hechas y Mejoras del CRM (28/12, pedidos de Joaquín):
   - "Que haya otra sección que sea tareas, que podamos cargar: qué fue, cuánto nos llevó, qué es y cómo beneficia."
   - "En mejoras del bot, otra sección aparte que sea mejoras de CRM, que se hagan automáticamente cuando las cargamos y se puedan editar."
   Decidido con Joaquín: Claude Code en su Mac revisa cada 1 hora (8 a 22) las mejoras cargadas, las programa y las prueba; quedan
   "Lista para publicar" hasta que alguien toca Publicar, y la vuelta siguiente la publica. Al publicarse se anota sola en Tareas hechas.
   Necesita db/conexiones/40-tareas-y-mejoras-crm.sql. Tablas: tareas_hechas, crm_mejoras. */

const TH_SQL = 'db/conexiones/40-tareas-y-mejoras-crm.sql';
const TH = { filas: null, falta: false, t: 0, form: null };
const CM = { filas: null, falta: false, t: 0, texto: '', editando: null };
const TH_NOMBRES = { joaquincrossa07: 'Joaquín', gabrielgd096: 'Gabo', banerasdeportistas: 'Recover' };
const thNombre = m => { const u = String(m || '').split('@')[0]; return TH_NOMBRES[u] || u || 'Sin nombre'; };
const thTiempo = min => { min = +min || 0; const hs = Math.floor(min / 60), mm = min % 60; return !min ? '—' : (hs ? hs + ' h' : '') + (hs && mm ? ' ' : '') + (mm ? mm + ' min' : ''); };
const thFaltaTabla = err => /tareas_hechas|crm_mejoras|does not exist|schema cache/i.test(String(err && err.message || err));
const thFalta = () => h('div', { class: 'banner bad', role: 'alert' }, ico('ban', 18), h('div', {}, 'Falta correr ' + TH_SQL + ' en Supabase (SQL Editor).'));
async function thQuien() { try { const s = await db.auth.getSession(); return (s.data.session && s.data.session.user.email) || ''; } catch (_) { return ''; } }
const thFormVacio = () => ({ id: null, que_fue: '', horas: '', minutos: '', que_es: '', beneficio: '', fecha: hoy() });

/* ===================== Tareas hechas ===================== */
async function thCargar(forzar) {
  if (!forzar && TH.filas && Date.now() - TH.t < 20e3) return;
  const r = await db.from('tareas_hechas').select('*').order('fecha', { ascending: false }).order('id', { ascending: false }).limit(500);
  if (r.error) { if (!thFaltaTabla(r.error)) throw new Error(r.error.message); TH.falta = true; TH.filas = []; return; }
  TH.falta = false; TH.filas = r.data || []; TH.t = Date.now();
}
function vTareasHechas(app) {
  app.append(h('h2', {}, 'Tareas hechas'), h('small', {}, 'Lo que hacemos en el equipo: qué fue, cuánto nos llevó, qué es y cómo beneficia. Las mejoras del CRM que se publican se anotan solas.'));
  const zona = h('div', {}, esqueleto(4)); app.append(zona);
  if (!db) return zona.replaceChildren(vacio('Necesita la base conectada.'));
  if (!TH.form) TH.form = thFormVacio();
  const pintar = () => {
    if (!zona.isConnected) return;
    if (TH.falta) return zona.replaceChildren(thFalta());
    zona.replaceChildren(thFormulario(pintar), thResumen(), ...thLista(pintar));
  };
  if (TH.filas) pintar();
  thCargar().then(pintar).catch(err => zona.replaceChildren(h('div', { class: 'banner bad', role: 'alert' }, ico('ban', 18), h('div', {}, 'No pude leer las tareas: ' + textoError(err.message)))));
}
function thFormulario(pintar) {
  const f = TH.form;
  const campo = (k, etiqueta, el) => { el.value = f[k]; el.addEventListener('input', () => { f[k] = el.value; }); return h('label', { class: 'th-campo' }, h('small', {}, etiqueta), el); };
  const guardar = async ev => {
    const b = ev.currentTarget, min = (Math.max(0, parseInt(f.horas, 10) || 0) * 60) + Math.max(0, parseInt(f.minutos, 10) || 0);
    if (!f.que_fue.trim()) return toast('Escribí qué fue');
    const fila = { que_fue: f.que_fue.trim().slice(0, 300), minutos: min || null, que_es: f.que_es.trim() || null, beneficio: f.beneficio.trim() || null, fecha: f.fecha || hoy(), actualizado: new Date().toISOString() };
    b.disabled = true;
    const r = f.id ? await db.from('tareas_hechas').update(fila).eq('id', f.id) : await db.from('tareas_hechas').insert({ ...fila, quien: await thQuien() || null });
    b.disabled = false;
    if (r.error) return toast('No se guardó: ' + textoError(r.error.message));
    toast(f.id ? 'Tarea actualizada' : 'Tarea guardada'); TH.form = thFormVacio(); await thCargar(true); pintar();
  };
  return h('div', { class: 'card th-form' }, h('h3', {}, f.id ? 'Editar tarea' : 'Cargar una tarea'),
    campo('que_fue', 'Qué fue', h('input', { type: 'text', maxlength: 300, placeholder: 'Ej.: Armé la respuesta rápida de piscinas', 'aria-label': 'Qué fue' })),
    h('div', { class: 'row th-tiempo' },
      campo('horas', 'Horas', h('input', { type: 'number', min: 0, max: 999, inputmode: 'numeric', placeholder: '0', 'aria-label': 'Horas que llevó' })),
      campo('minutos', 'Minutos', h('input', { type: 'number', min: 0, max: 59, inputmode: 'numeric', placeholder: '0', 'aria-label': 'Minutos que llevó' })),
      campo('fecha', 'Fecha', h('input', { type: 'date', 'aria-label': 'Fecha' }))),
    campo('que_es', 'Qué es', h('textarea', { rows: 2, maxlength: 2000, placeholder: 'Ej.: Un texto listo para contestar a quien pregunta por piscinas', 'aria-label': 'Qué es' })),
    campo('beneficio', 'Cómo beneficia', h('textarea', { rows: 2, maxlength: 2000, placeholder: 'Ej.: Contestamos en 10 segundos en vez de escribir todo cada vez', 'aria-label': 'Cómo beneficia' })),
    h('div', { class: 'row' }, h('button', { type: 'button', onclick: guardar }, f.id ? 'Guardar cambios' : 'Guardar tarea'),
      f.id ? h('button', { class: 'sec', type: 'button', onclick: () => { TH.form = thFormVacio(); pintar(); } }, 'Cancelar') : null));
}
function thResumen() {
  const mes = hoy().slice(0, 7), por = {};
  for (const t of TH.filas || []) if (String(t.fecha).slice(0, 7) === mes) { const n = thNombre(t.quien); por[n] = (por[n] || 0) + (+t.minutos || 0); }
  const partes = Object.entries(por).map(([n, m]) => n + ': ' + thTiempo(m));
  return h('div', { class: 'card' }, h('b', {}, 'Este mes'), h('small', {}, partes.length ? ' · ' + partes.join(' · ') : ' · todavía no hay tareas cargadas'));
}
function thLista(pintar) {
  const filas = TH.filas || [];
  if (!filas.length) return [vacio('Todavía no hay tareas cargadas.', 'check')];
  const out = []; let mesAnt = '';
  for (const t of filas) {
    const mes = String(t.fecha).slice(0, 7);
    if (mes !== mesAnt) { mesAnt = mes; const [a, m] = mes.split('-'); out.push(h('h3', {}, ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'][+m - 1] + ' ' + a)); }
    const [a, m, d] = String(t.fecha).split('-');
    out.push(h('div', { class: 'card th-fila' },
      h('div', { class: 'row' }, h('b', { class: 'sp' }, t.que_fue), h('span', { class: 'chip' }, thTiempo(t.minutos))),
      h('small', {}, d + '/' + m + ' · ' + thNombre(t.quien) + (t.mejora_id ? ' · mejora del CRM #' + t.mejora_id : '')),
      t.que_es ? h('p', {}, h('b', {}, 'Qué es: '), t.que_es) : null,
      t.beneficio ? h('p', {}, h('b', {}, 'Cómo beneficia: '), t.beneficio) : null,
      h('div', { class: 'row' },
        h('button', { class: 'sec', type: 'button', onclick: () => { TH.form = { id: t.id, que_fue: t.que_fue || '', horas: t.minutos ? String(Math.floor(t.minutos / 60)) : '', minutos: t.minutos ? String(t.minutos % 60) : '', que_es: t.que_es || '', beneficio: t.beneficio || '', fecha: t.fecha }; pintar(); window.scrollTo({ top: 0, behavior: 'smooth' }); } }, 'Editar'),
        h('button', { class: 'sec', type: 'button', onclick: async () => {
          if (!confirm('¿Borrar "' + t.que_fue + '"?')) return;
          const r = await db.from('tareas_hechas').delete().eq('id', t.id);
          if (r.error) return toast('No se borró: ' + textoError(r.error.message));
          toast('Tarea borrada'); await thCargar(true); pintar();
        } }, 'Borrar'))));
  }
  return out;
}

/* ===================== Mejoras del CRM ===================== */
const CM_ESTADO = {
  pendiente: ['En cola', '', 'Claude la arma en la próxima vuelta (cada 1 hora, de 8 a 22, con la Mac prendida).'],
  preparando: ['Armándose', 'p3', 'Claude la está programando y probando.'],
  lista: ['Lista para publicar', 'cli', 'Está armada y probada. Nadie la ve hasta que toquen Publicar.'],
  aprobada: ['Se publica en la próxima vuelta', 'p3', 'Ya la aprobaron: sale en la próxima vuelta (máximo 1 hora).'],
  publicando: ['Publicándose', 'p3', 'Se está publicando ahora.'],
  publicada: ['Publicada', 'cli', ''],
  error: ['No se pudo', 'nc', ''],
  descartada: ['Descartada', 'nc', ''],
};
async function cmCargar(forzar) {
  if (!forzar && CM.filas && Date.now() - CM.t < 15e3) return;
  const r = await db.from('crm_mejoras').select('*').order('id', { ascending: false }).limit(200);
  if (r.error) { if (!thFaltaTabla(r.error)) throw new Error(r.error.message); CM.falta = true; CM.filas = []; return; }
  CM.falta = false; CM.filas = r.data || []; CM.t = Date.now();
}
async function cmCambiar(id, cambios, aviso, pintar) {
  const r = await db.from('crm_mejoras').update(cambios).eq('id', id);
  if (r.error) return toast('No se guardó: ' + textoError(r.error.message));
  toast(aviso); await cmCargar(true); pintar();
}
/* Se usa como pestaña del panel del bot (#/bot/mejoras-crm) y como pantalla sola (#/mejoras-crm). */
function cmMejoras(zona) {
  if (!db) return zona.replaceChildren(vacio('Necesita la base conectada.'));
  const pintar = () => {
    if (!zona.isConnected) return;
    if (CM.falta) return zona.replaceChildren(thFalta());
    const ta = h('textarea', { rows: 3, maxlength: 2000, placeholder: 'Ej.: En la ficha del cliente, mostrá arriba de todo cuánto nos compró en total.', 'aria-label': 'Mejora que querés para el CRM' }, CM.texto);
    ta.addEventListener('input', () => { CM.texto = ta.value; });
    const cargar = async ev => {
      const t = CM.texto.trim(); if (t.length < 3) return toast('Escribí qué querés cambiar');
      const b = ev.currentTarget; b.disabled = true;
      const r = await db.from('crm_mejoras').insert({ texto: t, estado: 'pendiente', autor: await thQuien() || null });
      b.disabled = false;
      if (r.error) return toast('No se guardó: ' + textoError(r.error.message));
      CM.texto = ''; toast('Mejora cargada: se arma en la próxima vuelta'); await cmCargar(true); pintar();
    };
    const filas = CM.filas || [];
    zona.replaceChildren(
      h('div', { class: 'card' }, h('h3', {}, 'Mejoras del CRM'),
        h('small', {}, 'Escribí en palabras qué querés cambiar del CRM. Claude la programa y la prueba sola en la Mac de Joaquín (se fija cada 1 hora, de 8 a 22). Cuando queda lista, nadie la ve hasta que toquen Publicar. Estas son para el CRM; las del bot van en "Mejoras del bot".'),
        ta, h('div', { class: 'row' }, h('button', { type: 'button', onclick: cargar }, 'Cargar mejora'))),
      ...(CM.filas == null ? [esqueleto(3)] : filas.length ? filas.map(m => cmFila(m, pintar)) : [vacio('Todavía no cargaron mejoras del CRM.', 'sparkles')]));
  };
  if (CM.filas) pintar(); else zona.replaceChildren(esqueleto(3));
  cmCargar().then(pintar).catch(err => zona.replaceChildren(h('div', { class: 'banner bad', role: 'alert' }, ico('ban', 18), h('div', {}, 'No pude leer las mejoras: ' + textoError(err.message)))));
}
function cmFila(m, pintar) {
  const [txt, cls, ayuda] = CM_ESTADO[m.estado] || [m.estado, '', ''];
  const cerrada = m.estado === 'publicada' || m.estado === 'descartada' || m.estado === 'publicando';
  if (CM.editando === m.id) {
    const ta = h('textarea', { rows: 3, maxlength: 2000, 'aria-label': 'Editar la mejora #' + m.id }, m.texto);
    return h('div', { class: 'card' }, h('b', {}, 'Editar mejora #' + m.id), ta,
      m.estado !== 'pendiente' ? h('small', {}, 'Al guardar, vuelve a la cola y Claude la rehace con el texto nuevo.') : null,
      h('div', { class: 'row' },
        h('button', { type: 'button', onclick: () => { const t = ta.value.trim(); if (t.length < 3) return toast('Escribí qué querés cambiar'); CM.editando = null; cmCambiar(m.id, { texto: t }, 'Mejora editada', pintar); } }, 'Guardar'),
        h('button', { class: 'sec', type: 'button', onclick: () => { CM.editando = null; pintar(); } }, 'Cancelar')));
  }
  const f = String(m.creado || '').slice(0, 10).split('-');
  return h('div', { class: 'card cm-fila' },
    h('div', { class: 'row' }, h('b', { class: 'sp' }, '#' + m.id + ' · ' + m.texto), h('span', { class: 'chip ' + cls }, txt)),
    h('small', {}, (f[2] ? f[2] + '/' + f[1] : '') + ' · pidió ' + thNombre(m.autor) + (m.version ? ' · ' + m.version : '') + (m.minutos ? ' · llevó ' + thTiempo(m.minutos) : '')),
    ayuda ? h('small', { class: 'cm-ayuda' }, ayuda) : null,
    m.resultado ? h('p', {}, h('b', {}, 'Qué hizo Claude: '), m.resultado) : null,
    m.beneficio ? h('p', {}, h('b', {}, 'Cómo beneficia: '), m.beneficio) : null,
    m.estado === 'error' && m.error ? h('p', {}, h('b', {}, 'Por qué no se pudo: '), m.error) : null,
    h('div', { class: 'row' },
      m.estado === 'lista' ? h('button', { type: 'button', onclick: async () => cmCambiar(m.id, { estado: 'aprobada', aprobada_por: await thQuien() || null }, 'Aprobada: se publica en la próxima vuelta', pintar) }, 'Publicar') : null,
      m.estado === 'error' ? h('button', { type: 'button', onclick: () => cmCambiar(m.id, { estado: 'pendiente', error: null }, 'Vuelve a la cola', pintar) }, 'Reintentar') : null,
      !cerrada ? h('button', { class: 'sec', type: 'button', onclick: () => { CM.editando = m.id; pintar(); } }, 'Editar') : null,
      !cerrada ? h('button', { class: 'sec', type: 'button', onclick: () => { if (confirm('¿Descartar la mejora #' + m.id + '? No se va a hacer.')) cmCambiar(m.id, { estado: 'descartada' }, 'Mejora descartada', pintar); } }, 'Descartar') : null,
      m.estado === 'descartada' ? h('button', { class: 'sec', type: 'button', onclick: () => cmCambiar(m.id, { estado: 'pendiente' }, 'Vuelve a la cola', pintar) }, 'Recuperar') : null));
}
function vMejorasCRM(app) { app.append(h('h2', {}, 'Mejoras del CRM')); const zona = h('div', {}); app.append(zona); cmMejoras(zona); }

VISTAS.hecho = vTareasHechas;
VISTAS['mejoras-crm'] = vMejorasCRM;

/* ===================== Ventas para Bruno (30/12) =====================
   Cada venta que cierra el bot de ventas le llega a Bruno por WhatsApp (función venta-a-bruno, plantilla venta_para_coordinar).
   Acá se carga su número y se puede apagar. El número lo escribe Joaquín: no pasa por ningún chat. Necesita la conexión 44. */
async function seccionBruno(app) {
  if (!db) return;
  const caja = h('div', { class: 'card' }, esqueleto(2));
  app.append(h('h2', {}, 'Ventas para Bruno'), caja);
  const c = await db.from('config').select('valor').eq('clave', 'bruno_whatsapp').maybeSingle();
  const cfg = (c.data && c.data.valor) || { numero: '', activo: true };
  const num = h('input', { type: 'tel', inputmode: 'tel', autocomplete: 'off', placeholder: 'Ej.: 099 123 456', value: cfg.numero || '', 'aria-label': 'WhatsApp de Bruno' });
  const act = h('input', { type: 'checkbox', checked: cfg.activo !== false, 'aria-label': 'Mandarle las ventas a Bruno' });
  const guardarB = async ev => {
    const d = num.value.replace(/\D/g, '');
    if (d && !/^(09\d{7}|9\d{7}|598\d{8})$/.test(d)) return toast('Revisá el número: tiene que ser un celular de Uruguay (09…)');
    const b = ev.currentTarget; b.disabled = true;
    const r = await db.from('config').upsert({ clave: 'bruno_whatsapp', valor: { numero: num.value.trim(), activo: act.checked } });
    b.disabled = false;
    toast(r.error ? 'No se guardó: ' + textoError(r.error.message) : 'Guardado');
  };
  const lista = h('div', {});
  const e = await db.from('ventas_a_bruno').select('venta_id,intentado,enviado,error').order('intentado', { ascending: false }).limit(5);
  if (e.error && !thFaltaTabla(e.error)) lista.append(h('small', {}, 'No pude leer los envíos: ' + textoError(e.error.message)));
  else if (e.data && e.data.length) lista.append(h('small', {}, 'Últimos avisos:'), ...e.data.map(x => h('div', { class: 'row' },
    h('small', { class: 'sp' }, 'Venta #' + x.venta_id + ' · ' + String(x.intentado || '').slice(0, 16).replace('T', ' ')),
    h('span', { class: 'chip ' + (x.enviado ? 'cli' : 'nc') }, x.enviado ? 'Le llegó' : (x.error || 'No salió')))));
  else lista.append(h('small', {}, 'Todavía no se le mandó ninguna venta.'));
  caja.replaceChildren(
    h('small', {}, 'Cada venta que cierra el bot de ventas le llega a Bruno por WhatsApp desde el número de Recover, con cliente, qué lleva, celular, entrega y pago, para que la coordine. Sale una sola vez por venta.'),
    h('label', { class: 'th-campo' }, h('small', {}, 'WhatsApp de Bruno'), num),
    h('label', { class: 'row' }, act, h('span', {}, 'Mandarle las ventas')),
    h('div', { class: 'row' }, h('button', { type: 'button', onclick: guardarB }, 'Guardar')), lista);
}
