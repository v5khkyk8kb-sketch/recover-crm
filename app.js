'use strict';
var DATOS_VER = 0;   // sube con cada cambio de datos (armar/guardar): las cuentas caras (avisos de Claudio, menú, pendientes) se rehacen solo si cambió algo
/* Recover CRM — Fase 1. Modo local: datos migrados (data/seed.json) + tus cambios en este navegador (localStorage).
   Al conectar Supabase (db/schema.sql) los cambios pasan a la base compartida. */

const ETAPAS = ['Lead','Contactado','Respondió','Catálogo enviado','Oferta enviada','Cotización','Visita/Demo','Ganado','Perdido'];
const REGLAS = { // días hasta el próximo seguimiento y qué hacer (igual que db/schema.sql)
  'Contactado':[4,'Seguimiento corto: ¿pudieron ver?'], 'Respondió':[1,'Responder y mandar catálogo'],
  'Catálogo enviado':[3,'Ofrecer presupuesto o visita'], 'Oferta enviada':[3,'Llamar o proponer visita para cerrar'],
  'Cotización':[2,'Seguir la cotización'], 'Visita/Demo':[1,'Confirmar y pedir decisión'] };
const TIPOS = ['seguimiento','llamada','visita','demo','entrega','instalacion','sesion','otro'];
const TIPO_NOM = { seguimiento: 'Seguimiento', llamada: 'Llamada', visita: 'Visita', demo: 'Demo', entrega: 'Entrega', instalacion: 'Instalación', sesion: 'Sesión', otro: 'Otro' };
// Catálogo (igual que db/schema.sql). ofrecible=false = sin stock: no se cotiza.
const PRODUCTOS = [
  { c: 'PIS-BAS', n: 'Piscina circular básica', cat: 'piscina', p: 3950, cu: 1700 },
  { c: 'PIS-PRE', n: 'Piscina circular premium', cat: 'piscina', p: 4950, cu: 2250 },
  { c: 'PIS-OVA', n: 'Piscina ovalada', cat: 'piscina', p: 4990, cu: 2400 },
  { c: 'SAU-CLA', n: 'Sauna Clásico', cat: 'sauna', p: 18990, usd: 130 },
  { c: 'SAU-HEX', n: 'Sauna Hexagonal', cat: 'sauna', p: 20990, usd: 130 },
  { c: 'SAU-PRE', n: 'Sauna Premium', cat: 'sauna', p: 20990, usd: 130, sinStock: true },
  { c: 'SAU-XL', n: 'Sauna XL', cat: 'sauna', p: 22990, usd: 130, sinStock: true },
  { c: 'SES-FRIO', n: 'Sesión a domicilio: frío', cat: 'sesion', p: 1190 },
  { c: 'SES-SAU', n: 'Sesión a domicilio: sauna', cat: 'sesion', p: 1390 },
  { c: 'SES-AMB', n: 'Sesión a domicilio: frío + sauna', cat: 'sesion', p: 1990 }];
const PROD = Object.fromEntries(PRODUCTOS.map(p => [p.c, p]));
// Descuento por volumen (ventas/oferta-gimnasios.md): piscinas + saunas se suman. Tope 20%.
const descVolumen = u => u >= 6 ? 20 : u >= 4 ? 15 : u >= 2 ? 10 : 0;
const PAGOS = ['Transferencia', 'Abitab/RedPagos', 'Link Mercado Pago (con recargo)', 'POS al recibir (crédito +6%)'];
const ENTREGAS = ['Cadete $200 (Montevideo, Ciudad de la Costa, Las Piedras)', 'Envío sin costo (saunas)', 'Interior por agencia (lo paga el cliente)', 'Retiro en El Pinar'];
const ESTADOS_VENTA = ['Falta pago', 'Para enviar', 'Enviado', 'Entregado', 'Cancelado'];
const pesos = n => '$' + Math.round(n).toLocaleString('es-UY');
const ENVIO_CADETE = 200;   // regla confirmada 8/12: cadete $200 (Mvd, Ciudad de la Costa, Las Piedras); se suma al total
const envioDe = entrega => /^Cadete/.test(entrega || '') ? ENVIO_CADETE : 0;
function calcular(items, descManual, entrega) {
  const lineas = items.filter(i => PROD[i.c] && i.q > 0).map(i => ({ ...i, prod: PROD[i.c], sub: PROD[i.c].p * i.q }));
  const unidades = lineas.filter(l => l.prod.cat !== 'sesion').reduce((a, l) => a + l.q, 0);
  const auto = descVolumen(unidades), desc = Math.max(0, Math.min(20, descManual != null && descManual !== '' ? (+descManual || 0) : auto));
  const bruto = lineas.reduce((a, l) => a + l.sub, 0);
  const base = lineas.filter(l => l.prod.cat !== 'sesion').reduce((a, l) => a + l.sub, 0);
  const descMonto = base * desc / 100, envio = lineas.length ? envioDe(entrega) : 0;
  const total = bruto - descMonto + envio;
  return { lineas, unidades, auto, desc, bruto, descMonto, envio, total };
}
function costoDe(items) { // UYU; saunas en USD × tipo de cambio configurado (si no hay TC, null)
  const tc = +(S.config && S.config.tc) || 0; let c = 0;
  for (const i of items) { const p = PROD[i.c]; if (!p) continue; if (p.cu) c += p.cu * i.q; else if (p.usd) { if (!tc) return null; c += p.usd * tc * i.q; } }
  return c;
}
const KEY = 'recover-crm-v1';
const $ = s => document.querySelector(s);
let seed, S; // seed = datos migrados; S = cambios locales

/* ---------- helpers ---------- */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, ''); else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
  return el;
}
// replaceChildren/append del navegador escriben "null" o "false" como texto (h() ya los saca): usar con sinVacios(...) (11/12)
const sinVacios = (...xs) => xs.flat().filter(x => x != null && x !== false);
// sin señal (11/12): cada navegador lo dice distinto: "Failed to fetch" (Android/Chrome), "Load failed" (iPhone), "NetworkError…" (Firefox)
const esSinRed = m => /failed to fetch|load failed|networkerror|network request failed|network error|err_internet|err_network/i.test(String(m || ''));
const textoError = m => esSinRed(m) ? 'sin señal. Revisá la conexión y probá de nuevo.' : String(m || 'error desconocido');
let ultimoAvisoSinRed = 0;
function avisarNoGuardo(error) {   // un solo aviso, en castellano; lo que no se guardó queda pendiente y se reintenta (reintentarPendientes)
  const m = error && error.message;
  if (!esSinRed(m)) return toast('No se guardó en la base: ' + m);
  if (Date.now() - ultimoAvisoSinRed > 8000) { ultimoAvisoSinRed = Date.now(); toast('Sin señal: todavía no se guardó. Se guarda solo cuando vuelva la conexión (no cierres la app).'); }
}
const hoy = () => ahora().slice(0, 10);   // fecha local del dispositivo (no UTC: después de las 21 h en Uruguay UTC daría mañana)
const sumar = (f, d) => { const x = new Date(f + 'T12:00:00'); x.setDate(x.getDate() + d); return x.toISOString().slice(0, 10); };
const ahora = () => { const d = new Date(); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
let toastT = null;
function toast(t, ms) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('on'), ms || (/no se (pudo )?guard|error|falt|inv[aá]lid|no se pudo/i.test(t) ? 5000 : 2200)); }
function toastDeshacer(t, fn) {   // aviso con botón Deshacer (8 s) para lo que se toca sin querer en el celular
  const e = $('#toast'); e.replaceChildren(t + ' ', h('button', { type: 'button', class: 'toast-deshacer', onclick: () => { clearTimeout(toastT); e.classList.remove('on'); fn(); } }, 'Deshacer'));
  e.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('on'), 8000);
}
const fmtF = f => { if (!f) return ''; const [a, m, d] = f.slice(0, 10).split('-'); return `${d}/${m}/${a}`; };
const dias = f => Math.round((new Date(hoy() + 'T12:00:00') - new Date(f.slice(0, 10) + 'T12:00:00')) / 864e5);
// hora de un mensaje: "2026-12-13 14:32" o "2026-12-13T14:32:05" → "14:32"; si el dato no trae hora → ''
const horaDe = f => { const m = /[ T](\d{2}):(\d{2})/.exec(String(f || '')); return m ? m[1] + ':' + m[2] : ''; };
// cuándo, corto y con hora (para chats y listas): hoy "14:32" · ayer "ayer 14:32" · esta semana "lun 14:32" · antes "12/12 14:32" (con año si no es este)
const cuando = f => {
  if (!f) return '';
  const dia = String(f).slice(0, 10), hr = horaDe(f), d = dias(dia), [a, m, dd] = dia.split('-');
  const fecha = d === 0 ? '' : d === 1 ? 'ayer' : d > 1 && d < 7 ? ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][new Date(dia + 'T12:00').getDay()] : dd + '/' + m + (a === hoy().slice(0, 4) ? '' : '/' + a.slice(2));
  return [fecha, hr].filter(Boolean).join('\u00a0') || 'hoy';   // espacio que no corta: "ayer 14:32" nunca queda partido en dos renglones
};
const cuandoLargo = f => (f && dias(String(f).slice(0, 10)) === 0 && horaDe(f) ? 'hoy\u00a0' : '') + cuando(f);   // con "hoy" adelante, para frases ("Respondió · WhatsApp · hoy 14:32")

/* ---------- datos ---------- */
// Dos modos: local (seed.json + localStorage) o Supabase (config.js con url y key). En Supabase, localStorage guarda solo filtros.
let db = null;
const CFG = window.RECOVER_CFG || {};
/* los filtros de Contactos solo se guardan en este navegador (antes cada tecla subía todo a la base y trababa el celular) */
let filtrosT = null;
function guardarFiltros() {
  clearTimeout(filtrosT);
  filtrosT = setTimeout(() => { try { const prev = JSON.parse(localStorage.getItem(KEY) || '{}'); localStorage.setItem(KEY, JSON.stringify(db ? { ...prev, filtros: S.filtros, segmentos: S.segmentos, claudio: S.claudio } : S)); } catch (_) {} }, 400);
}
function guardar() {
  DATOS_VER++;
  try { localStorage.setItem(KEY, JSON.stringify(db ? { filtros: S.filtros, segmentos: S.segmentos, claudio: S.claudio } : S)); } catch (e) { toast('No pude guardar en este navegador'); }
  if (db) sincronizar();
}
/* --- Supabase: se sube solo lo que cambió (tareas, mensajes, cotizaciones, ventas, config) --- */
const COLS = {
  tareas: ['empresa_id', 'tipo', 'titulo', 'detalle', 'canal', 'vence', 'hora', 'hecha', 'auto'],
  mensajes: ['empresa_id', 'canal', 'direccion', 'fecha', 'resumen'],
  cotizaciones: ['empresa_id', 'fecha', 'items', 'descuento', 'total', 'entrega', 'pago', 'nota'],
  ventas: ['empresa_id', 'fecha', 'cliente', 'telefono', 'direccion', 'ciudad', 'items', 'total', 'pago', 'entrega', 'costo', 'ganancia', 'comprobante', 'estado', 'entregado_en'] };
const VISTO = { tareas: new Map(), mensajes: new Map(), cotizaciones: new Map(), ventas: new Map() };
// mensaje que mandó una Edge Function: si el servidor no lo anotó porque YA estaba (eco del webhook / sync), no se sube otra copia
function agregarEnviado(m, aviso) {
  if (/duplicate|23505|unique/i.test(aviso || '')) VISTO.mensajes.set(String(m.id), JSON.stringify(aFila('mensajes', m)));
  S.mensajes.push(m);
}
const aFila = (t, o) => { const r = {}; for (const c of COLS[t]) { let v = c === 'descuento' ? o.desc : o[c]; r[c] = v === '' ? null : v ?? null; } if (t === 'tareas') { r.auto = !!o.auto; if (o.hecha) r.hecha_en = o.hecha_en = o.hecha_en || (o._sinFecha ? null : new Date().toISOString()); } return r; };
// La ficha se unió con otra (pantalla Duplicados o el webhook de Instagram) y esta pantalla todavía tenía la vieja:
// lo que colgaba de la vieja pasa a la que quedó (tabla fusiones). Devuelve true si encontró a dónde pasarlo.
const esFK = error => /23503|foreign key/i.test(((error && error.code) || '') + ' ' + ((error && error.message) || ''));
async function remapearFusion(o) {
  if (!o || !o.empresa_id) return false;
  const { data } = await db.from('fusiones').select('queda').eq('sale', o.empresa_id).order('id', { ascending: false }).limit(1);
  if (!data || !data[0]) return false;
  o.empresa_id = data[0].queda; DATOS_VER++;
  return true;
}
let sincronizando = Promise.resolve();
function sincronizar() {
  if (SOLO_FOTO) { guardarPendientes(); return; }   // mostrando la copia del celular: se sube cuando lleguen los datos frescos (sin pisar ni duplicar)
  sincronizando = sincronizando.then(async () => {
    for (const t of Object.keys(COLS)) {
      for (const o of S[t]) for (let intento = 0; intento < 2; intento++) {
        const fila = aFila(t, o), js = JSON.stringify(fila);
        if (VISTO[t].get(String(o.id)) === js) break;
        const nuevo = typeof o.id !== 'number';
        let cambios = fila;
        if (!nuevo && VISTO[t].has(String(o.id))) { const antes = JSON.parse(VISTO[t].get(String(o.id))); cambios = {}; for (const k of Object.keys(fila)) if (JSON.stringify(fila[k]) !== JSON.stringify(antes[k])) cambios[k] = fila[k]; }   // solo lo que cambió: no pisa lo que actualizó la base (pagos de MP, stock)
        if (!nuevo && !Object.keys(cambios).length) { VISTO[t].set(String(o.id), js); break; }
        const { data, error } = nuevo ? await db.from(t).insert(fila).select('id').single() : await db.from(t).update(cambios).eq('id', o.id);
        if (error && intento === 0 && esFK(error) && await remapearFusion(o)) continue;   // la ficha se unió con otra: se reintenta con la que quedó
        if (error) { avisarNoGuardo(error); console.error(t, error); break; }   // queda pendiente: se reintenta en la próxima sincronización
        if (nuevo) { const viejo = o.id; o.id = data.id; if (t === 'cotizaciones' && location.hash.includes(viejo)) location.hash = location.hash.replace(viejo, o.id); }
        VISTO[t].set(String(o.id), js);
        break;
      }
    }
    const tc = JSON.stringify(S.config.tc ?? null);
    if (VISTO.tc !== tc) { const { error } = await db.from('config').upsert({ clave: 'tc', valor: S.config.tc ?? null }); if (!error) VISTO.tc = tc; }
    guardarPendientes();   // lo que no llegó queda guardado en el celular (y si llegó todo, se borra)
  });
}
// Todas las páginas a la vez (14/12, v85): este navegador recuerda cuántas filas tenía cada tabla la última vez (solo el número)
// y pide todas esas páginas juntas. Antes esperaba la 1.ª página para saber el total y recién ahí pedía las otras: una vuelta
// más a la base en cada apertura (~0,5 s con 5.400 empresas). Si la tabla creció, se piden las que faltan; si se achicó, las de
// más vuelven vacías.
const FILAS_KEY = 'recover-filas';
let FILAS = {}; try { FILAS = JSON.parse(localStorage.getItem(FILAS_KEY) || '{}') || {}; } catch (_) {}
// mensajes: columnas que se traen. 16/12: más "adjunto" (la foto del chat, conexión 34). Si la base todavía no tiene esa columna,
// se sigue sin ella: la carga nunca se rompe por la foto.
const COLS_MSG0 = 'id,empresa_id,canal,direccion,fecha,resumen,externo_id';
let SIN_ADJUNTO = false;
const traerMsgs = pedir => pedir(COLS_MSG0 + (SIN_ADJUNTO ? '' : ',adjunto')).catch(err => {
  if (!SIN_ADJUNTO && /adjunto/i.test((err && err.message) || '')) { SIN_ADJUNTO = true; return pedir(COLS_MSG0); }
  throw err;
});
async function traerTodo(tabla, cols = '*', orden = 'id') {
  const pagina = (d, contar) => db.from(tabla).select(cols, contar ? { count: 'exact' } : undefined).order(orden).range(d, d + 999);
  const vacia = r => r.error && /PGRST103|416|range/i.test((r.error.code || '') + ' ' + (r.error.message || ''));   // página más allá del final
  const juntar = (out, lista) => { for (const r of lista) { if (vacia(r)) continue; if (r.error) throw new Error(tabla + ': ' + r.error.message); out.push(...(r.data || [])); } };
  const antes = Math.max(1, Math.ceil((+FILAS[tabla] || 0) / 1000));
  const res = await Promise.all(Array.from({ length: antes }, (_, i) => pagina(i * 1000, i === 0)));
  if (res[0].error) throw new Error(tabla + ': ' + res[0].error.message);
  const out = [], total = res[0].count; juntar(out, res);
  let d = antes * 1000;
  if (total != null && total > d) juntar(out, await Promise.all(Array.from({ length: Math.ceil((total - d) / 1000) }, (_, i) => pagina(d + i * 1000))));   // creció desde la última vez
  else if (total == null && (res[res.length - 1].data || []).length === 1000) {   // sin total: de a una hasta la última
    for (; ; d += 1000) { const r = await pagina(d); juntar(out, [r]); if (vacia(r) || (r.data || []).length < 1000) break; }
  }
  try { FILAS[tabla] = total ?? out.length; localStorage.setItem(FILAS_KEY, JSON.stringify(FILAS)); } catch (_) {}
  const vistos = new Set(); return out.filter(x => { const k = x[orden]; if (k == null) return true; if (vistos.has(k)) return false; vistos.add(k); return true; });   // por si entró una fila entre páginas
}
const sinNulos = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== false && !(Array.isArray(v) && !v.length)));
/* Estado de Claudio: la base manda; lo que ya tenías guardado solo en este navegador se sube una vez. */
function claudioDesdeBase(filas, config, local) {
  const nombreBase = (config.find(c => c.clave === 'claudio_nombre') || {}).valor;
  const c = { nombre: nombreBase || 'Gabopro max',   // nombre fijo del asistente (se define en la base, no desde la app)
    res: {}, prio: {}, enBase: filas !== null };
  (filas || []).forEach(r => {
    if (r.estado) c.res[r.clave] = { est: r.estado, hasta: r.hasta, fecha: r.actualizado };
    if (r.prio !== null && r.prio !== undefined) c.prio[r.clave] = r.prio;
  });
  if (filas !== null && local) {   // subir una sola vez lo que había solo en este navegador
    const subir = [], claves = new Set([...Object.keys(local.res || {}), ...Object.keys(local.prio || {})]);
    claves.forEach(k => { if (!(k in c.res) && !(k in c.prio)) {
      const r = (local.res || {})[k], p = (local.prio || {})[k];
      if (r) c.res[k] = r; if (p !== undefined) c.prio[k] = p;
      subir.push({ clave: k, estado: r ? r.est : null, hasta: r ? r.hasta || null : null, prio: p === undefined ? null : p });
    } });
    if (subir.length) db.from('claudio_estado').upsert(subir).then(({ error }) => error && console.error('claudio_estado', error));
  }
  return c;
}
const EMP_COLS = 'id,nombre,rubro,departamento,localidad,direccion,telefono,telefono_tipo,telefonos_extra,instagram,email,emails_extra,web,google_maps,resenas,prioridad,origen,etapa,canales_usados,primer_contacto,ultimo_contacto,notas,historial_resumen,no_contactar,no_contactar_motivo,no_contactar_fecha,cliente,segmento_gabriel,sin_whatsapp,mail_invalido,etiquetas,nombres_fusionados,valor_estimado,campos';
// traer todo de la base (8 tablas en paralelo) sin tocar lo que está en pantalla
async function traerDeBase() {
  const [empresas, tareas, mensajes, cotizaciones, ventas, config, claudioFilas, sinAsignar] = await Promise.all([
    traerTodo('empresas', EMP_COLS),
    traerTodo('tareas'), traerMsgs(c => traerTodo('mensajes', c)), traerTodo('cotizaciones'), traerTodo('ventas'), traerTodo('config', '*', 'clave'), traerTodo('claudio_estado', '*', 'clave').catch(() => null), traerTodo('mensajes_sin_asignar', '*', 'id').then(l => l.filter(x => !x.descartado)).catch(() => null)]);
  return { empresas, tareas, mensajes, cotizaciones, ventas, config, claudioFilas, sinAsignar };
}
async function cargarDesdeBase() {
  $('#app').replaceChildren(esqueleto(4));
  armarDesdeBase(await traerDeBase());
}
// arma los datos del CRM (seed, S, VISTO) con lo que llegó de la base
function armarDesdeBase({ empresas, tareas, mensajes, cotizaciones, ventas, config, claudioFilas, sinAsignar }) {
  const fecha = v => v && String(v).replace('T', ' ').slice(0, 16);
  seed = { empresas: empresas.map(e => sinNulos({ ...e, primer_contacto: fecha(e.primer_contacto), ultimo_contacto: fecha(e.ultimo_contacto) })), mensajes: [], tareas: [], etapas: [],
    informe: 'Datos desde Supabase. El informe de la migración está en crm/migracion/salida/informe.md.' };
  let loc = {}; try { loc = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
  S = { patch: {}, nuevas: [], auditoria: [], filtros: loc.filtros || {}, segmentos: loc.segmentos || [], claudio: claudioDesdeBase(claudioFilas, config, loc.claudio), sinAsignar: sinAsignar,
    tareas: tareas.map(t => ({ ...t, hora: t.hora && t.hora.slice(0, 5), _sinFecha: !!t.hecha && !t.hecha_en })), mensajes: mensajes.map(m => ({ ...m, fecha: fecha(m.fecha) })),
    cotizaciones: cotizaciones.map(c => ({ ...c, desc: +c.descuento, total: +c.total })), ventas: ventas.map(v => ({ ...v, total: +v.total, costo: v.costo == null ? null : +v.costo, ganancia: v.ganancia == null ? null : +v.ganancia })),
    config: { tc: (config.find(c => c.clave === 'tc') || {}).valor ?? null,
      auto: Object.fromEntries(config.filter(c => /^auto_/.test(c.clave)).map(c => [c.clave, c.valor === true || c.valor === 'true'])) } };   // interruptores de lo que Claudio hace solo (conexión 32)
  for (const t of Object.keys(COLS)) { VISTO[t].clear(); S[t].forEach(o => VISTO[t].set(String(o.id), JSON.stringify(aFila(t, o)))); }
  VISTO.tc = JSON.stringify(S.config.tc ?? null);
  ULT_COMPLETO = Date.now();   // recién bajada entera: los próximos "ponerse al día" traen solo lo nuevo
  FOTO_FRESCA = Date.now();
}

/* ---------- copia de los datos en este celular o compu (14/12, v86; pedido de Joaquín: "Sí, hacelo") ----------
   Al abrir, se ve al instante lo último que bajó (y sin señal, igual); en paralelo se bajan los datos frescos y reemplazan a la
   copia SIN perder lo que tocaste mientras tanto. Se guarda en IndexedDB de este navegador, solo para el usuario que entró, y se
   borra al cerrar sesión, si entra otro usuario o si la base rechaza la sesión. Con más de 14 días no se usa.
   Mientras se ve la copia (SOLO_FOTO): lo que va por sincronizar (tareas, notas, ventas…) espera a los datos frescos (queda en el
   celular, como sin señal); los cambios de fichas se mandan al momento y se anotan (CAMBIOS_FOTO) para ponerlos encima de lo
   que llegue, por si lo fresco salió antes de que se guardaran. */
const FOTO_VER = 1, FOTO_MAX = 14 * 864e5;
let SOLO_FOTO = false, FOTO_BASE = null, FOTO_USUARIO = null, FOTO_FRESCA = 0, FOTO_GUARDADA = -1;
const CAMBIOS_FOTO = new Map();
function fotoDB() {
  return new Promise((ok, no) => {
    if (!window.indexedDB) return no(new Error('sin IndexedDB'));
    const r = indexedDB.open('recover-crm', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('foto'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); r.onblocked = () => no(new Error('bloqueada'));
  });
}
const conTope = (p, ms) => Promise.race([p, new Promise(ok => setTimeout(() => ok(null), ms))]);   // si el navegador se cuelga leyendo, se sigue sin la copia
async function leerFoto() {
  try {
    return await conTope((async () => {
      const d = await fotoDB();
      const f = await new Promise((ok, no) => { const q = d.transaction('foto').objectStore('foto').get('datos'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
      d.close();
      if (!f) return null;
      if (f.v !== FOTO_VER || f.url !== CFG.url || !f.usuario || !(Date.now() - f.fresca < FOTO_MAX) || !(f.empresas && f.empresas.length)) { borrarFoto(); return null; }
      return f;
    })(), 2500);
  } catch (_) { return null; }
}
async function guardarFoto() {
  if (!db || !FOTO_USUARIO || !FOTO_FRESCA || !seed || !(seed.empresas && seed.empresas.length) || FOTO_GUARDADA === DATOS_VER) return;
  const ver = DATOS_VER;
  // S y VISTO juntos: lo que no se subió sigue figurando como pendiente al abrir de nuevo (así no se pierde ni se duplica)
  const f = { v: FOTO_VER, url: CFG.url, usuario: FOTO_USUARIO, fresca: FOTO_FRESCA, guardada: Date.now(), empresas: seed.empresas,
    tareas: S.tareas, mensajes: S.mensajes, cotizaciones: S.cotizaciones, ventas: S.ventas, config: S.config, claudio: S.claudio, sinAsignar: S.sinAsignar,
    visto: { tareas: [...VISTO.tareas], mensajes: [...VISTO.mensajes], cotizaciones: [...VISTO.cotizaciones], ventas: [...VISTO.ventas], tc: VISTO.tc } };
  try {
    const d = await fotoDB();
    await new Promise((ok, no) => { const tx = d.transaction('foto', 'readwrite'); tx.objectStore('foto').put(f, 'datos'); tx.oncomplete = ok; tx.onerror = tx.onabort = () => no(tx.error); });
    d.close(); FOTO_GUARDADA = ver;
  } catch (e) { console.warn('copia en el celular', e); }
}
let fotoT = null;
function guardarFotoLuego() { clearTimeout(fotoT); fotoT = setTimeout(() => (window.requestIdleCallback || setTimeout)(guardarFoto, { timeout: 4000 }), 3000); }
function borrarFoto() {
  FOTO_GUARDADA = -1; clearTimeout(fotoT);
  try { const r = indexedDB.deleteDatabase('recover-crm'); return conTope(new Promise(ok => { r.onsuccess = r.onerror = r.onblocked = () => ok(); }), 1500); } catch (_) { return Promise.resolve(); }
}
function usarFoto(f) {
  seed = { empresas: f.empresas, mensajes: [], tareas: [], etapas: [], informe: 'Copia guardada en este dispositivo.' };
  let loc = {}; try { loc = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
  S = { patch: {}, nuevas: [], auditoria: [], filtros: loc.filtros || {}, segmentos: loc.segmentos || [], claudio: f.claudio || { nombre: 'Gabopro max', res: {}, prio: {}, enBase: true }, sinAsignar: f.sinAsignar || null,
    tareas: f.tareas || [], mensajes: f.mensajes || [], cotizaciones: f.cotizaciones || [], ventas: f.ventas || [], config: f.config || { tc: null, auto: {} } };
  for (const t of Object.keys(COLS)) VISTO[t] = new Map((f.visto && f.visto[t]) || []);
  VISTO.tc = f.visto ? f.visto.tc : undefined;
  FOTO_USUARIO = f.usuario; FOTO_FRESCA = f.fresca; FOTO_GUARDADA = DATOS_VER;
}
// cómo estaba la copia al abrirla: para saber qué tocaste vos mientras llegaban los datos frescos
function capturarFotoBase() {
  FOTO_BASE = { ids: Object.fromEntries(Object.keys(COLS).map(t => [t, new Set(S[t].map(o => String(o.id)))])), empresas: new Set(seed.empresas.map(e => e.id)),
    sinAsignar: new Set((S.sinAsignar || []).map(x => x.id)), claudio: JSON.stringify({ res: (S.claudio && S.claudio.res) || {}, prio: (S.claudio && S.claudio.prio) || {} }), config: JSON.stringify(S.config || {}) };
}
// Llegaron los datos frescos estando en la copia: se arman de cero y encima va todo lo que hiciste mientras tanto.
function aplicarFresco(d) {
  const viejo = S, empViejas = seed.empresas, base = FOTO_BASE;
  guardarPendientes();   // tareas, notas, ventas… sin subir (y fichas sin señal) quedan anotadas para ponerlas encima
  // lo que se creó directo en la base mientras se veía la copia (mails asignados, mensajes enviados): no está en la copia y puede no estar en lo fresco
  const extras = Object.fromEntries(Object.keys(COLS).map(t => [t, base ? viejo[t].filter(o => typeof o.id === 'number' && !base.ids[t].has(String(o.id))) : []]));
  const empNuevas = base ? empViejas.filter(e => !base.empresas.has(e.id)) : [];
  armarDesdeBase(d);
  for (const t of Object.keys(COLS)) for (const o of extras[t]) if (!S[t].some(x => x.id === o.id)) { S[t].push(o); VISTO[t].set(String(o.id), JSON.stringify(aFila(t, o))); }
  const ids = new Set(seed.empresas.map(e => e.id));
  for (const e of empNuevas) if (!ids.has(e.id)) seed.empresas.push(e);
  for (const [id, cambios] of CAMBIOS_FOTO) { const e = seed.empresas.find(x => x.id === id); if (e) Object.assign(e, cambios); }
  const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (base && viejo.sinAsignar && S.sinAsignar) { const quedan = new Set(viejo.sinAsignar.map(x => x.id)); S.sinAsignar = S.sinAsignar.filter(x => !base.sinAsignar.has(x.id) || quedan.has(x.id)); }   // asignados o descartados acá
  if (base) {
    const bc = JSON.parse(base.claudio), tocadas = new Set();   // avisos de Claudio que resolviste o cambiaste de prioridad
    for (const parte of ['res', 'prio']) { const ahoraP = (viejo.claudio && viejo.claudio[parte]) || {}, antes = bc[parte] || {};
      for (const k of new Set([...Object.keys(ahoraP), ...Object.keys(antes)])) if (!igual(ahoraP[k], antes[k])) { tocadas.add(k); if (ahoraP[k] === undefined) delete S.claudio[parte][k]; else S.claudio[parte][k] = ahoraP[k]; } }
    if (tocadas.size && S.claudio.enBase) {   // se vuelven a anotar en la base: si fue sin señal, la primera vez no llegó
      const filas = [...tocadas].map(k => { const r = S.claudio.res[k], p = S.claudio.prio[k]; return { clave: k, estado: r ? r.est : null, hasta: r && r.hasta ? r.hasta : null, prio: p === undefined ? null : p, actualizado: new Date().toISOString() }; });
      db.from('claudio_estado').upsert(filas).then(({ error }) => error && avisarNoGuardo(error));
    }
    const bcfg = JSON.parse(base.config);   // interruptores de Claudio y tipo de cambio que cambiaste
    if (!igual(viejo.config.tc, bcfg.tc)) S.config.tc = viejo.config.tc;
    for (const [k, v] of Object.entries(viejo.config.auto || {})) if (!igual(v, (bcfg.auto || {})[k])) S.config.auto[k] = v;
  }
  S.filtros = viejo.filtros; S.segmentos = viejo.segmentos; S.auditoria = viejo.auditoria; if ('pushOk' in viejo) S.pushOk = viejo.pushOk;
  CAMBIOS_FOTO.clear(); FOTO_BASE = null; SOLO_FOTO = false;
  const recuperados = restaurarPendientes();
  armar();
  return recuperados;
}
// abrir la app sin señal: antes mostraba la pantalla de ingreso con "No pude leer la base… ¿Tu mail está en permitidos?" (parecía que te habían sacado)
function pantallaSinRed() {
  document.body.classList.remove('login');
  $('#app').replaceChildren(h('div', { class: 'card', style: 'margin-top:24px;text-align:center' }, h('h2', {}, 'Sin señal'),
    h('p', {}, 'No pude traer los datos del CRM. Apenas vuelva la conexión se carga solo. Lo que hayas dejado sin guardar sigue en el celular.'),
    h('button', { type: 'button', onclick: () => location.reload() }, 'Reintentar')));
  window.addEventListener('online', () => location.reload(), { once: true });
}
function pantallaLogin(msg) {
  document.body.classList.add('login');
  const traducir = m => /invalid login credentials/i.test(m) ? 'Mail o contraseña incorrectos. Revisá cómo los escribiste, o pedí el link por mail (abajo).'
    : /rate limit|too many|over_email/i.test(m) ? 'Se pidieron muchos mails seguidos. Esperá unos minutos y probá de nuevo.'
    : /signups not allowed|user not found|not allowed/i.test(m) ? 'Ese mail no tiene usuario en el CRM. Pedile a Joaquín que lo agregue.'
    : /network|fetch/i.test(m) ? 'No hay conexión. Revisá tu internet y probá de nuevo.' : 'No pude entrar: ' + m;
  const aviso = h('div', { class: 'aviso-login', role: 'alert', 'aria-live': 'assertive', hidden: true });
  const ver = (texto, tipo = 'bad') => { aviso.hidden = !texto; aviso.className = 'aviso-login ' + tipo; aviso.textContent = texto || ''; };
  const mail = h('input', { id: 'l-mail', type: 'email', name: 'username', autocomplete: 'username', inputmode: 'email', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', placeholder: 'nombre@gmail.com', required: true });
  const clave = h('input', { id: 'l-clave', type: 'password', name: 'password', autocomplete: 'current-password', placeholder: 'Tu contraseña', required: true });
  const verClave = h('button', { type: 'button', class: 'ojo', 'aria-label': 'Mostrar contraseña', onclick: () => { const t = clave.type === 'password'; clave.type = t ? 'text' : 'password'; verClave.textContent = t ? 'Ocultar' : 'Mostrar'; verClave.setAttribute('aria-label', t ? 'Ocultar contraseña' : 'Mostrar contraseña'); } }, 'Mostrar');
  const btnEntrar = h('button', { type: 'submit', class: 'enviar grande' }, 'Entrar');
  const btnLink = h('button', { type: 'button', class: 'sec grande' }, 'Mandarme un link al mail');
  const ocupado = (b, t) => { [btnEntrar, btnLink].forEach(x => x.disabled = !!t); b.dataset.t = b.dataset.t || b.textContent; b.textContent = t || b.dataset.t; };
  const entrar = async ev => {
    ev.preventDefault(); ver('');
    if (!mail.value.trim() || !clave.value) return ver('Escribí tu mail y tu contraseña, o pedí el link por mail.', 'warn');
    ocupado(btnEntrar, 'Entrando…');
    const { error } = await db.auth.signInWithPassword({ email: mail.value.trim(), password: clave.value });
    if (error) { ocupado(btnEntrar, null); return ver(traducir(error.message)); }
    location.reload();
  };
  btnLink.addEventListener('click', async () => {
    ver('');
    if (!/^\S+@\S+\.\S+$/.test(mail.value.trim())) { mail.focus(); return ver('Escribí tu mail arriba y volvé a tocar este botón.', 'warn'); }
    ocupado(btnLink, 'Enviando…');
    const { error } = await db.auth.signInWithOtp({ email: mail.value.trim(), options: { emailRedirectTo: location.origin + location.pathname, shouldCreateUser: false } });
    ocupado(btnLink, null);
    ver(error ? traducir(error.message) : 'Listo. Te mandamos un link a ' + mail.value.trim() + '. Abrí tu mail y tocá el link para entrar (mirá también en Spam).', error ? 'bad' : 'ok');
  });
  const form = h('form', { class: 'login-form', onsubmit: entrar, novalidate: true },
    h('label', { for: 'l-mail' }, 'Tu mail'), mail,
    h('label', { for: 'l-clave' }, 'Contraseña'), h('div', { class: 'campo-clave' }, clave, verClave),
    aviso, btnEntrar,
    h('div', { class: 'o' }, h('span', {}, 'o')),
    btnLink, h('p', { class: 'ayuda' }, 'Si no te acordás la contraseña, el link te deja entrar sin escribirla.'));
  $('#app').replaceChildren(h('div', { class: 'login-wrap' },
    h('div', { class: 'login-marca' }, h('img', { src: 'logo.png', alt: 'Recover', width: 168 }), h('h1', {}, 'Bienvenido al CRM'), h('p', {}, 'Tus clientes, mensajes y ventas en un solo lugar.')),
    h('div', { class: 'login-card' }, form),
    msg ? h('p', { class: 'aviso-login warn' }, msg) : null,
    h('p', { class: 'login-pie' }, '¿Problemas para entrar? Pedile ayuda a Joaquín.')));
}
function cargarLocal() {
  try { S = JSON.parse(localStorage.getItem(KEY)); } catch (e) { S = null; }
  if (!S) S = { patch: {}, nuevas: [], tareas: null, mensajes: [], auditoria: [], filtros: {}, segmentos: [] };
  if (!S.tareas) S.tareas = seed.tareas.map(t => ({ ...t, id: 's' + t.id }));
  S.cotizaciones = S.cotizaciones || []; S.ventas = S.ventas || []; S.config = S.config || {};
}
let EMP = [], POR_ID = new Map();
// la cuenta de Mercado Libre vende Recover y MXC: los compradores de MXC quedan marcados (campos.negocio = 'mxc', lo pone la sincronización)
const esMXC = e => !!(e && e.campos && e.campos.negocio === 'mxc');
function armar() {
  DATOS_VER++;
  const todas = seed.empresas.concat(S.nuevas).map(e => S.patch[e.id] ? { ...e, ...S.patch[e.id] } : e);
  POR_ID = new Map(todas.map(e => [e.id, e]));   // todas: la Bandeja y los avisos abren también las de MXC
  EMP = todas.filter(e => !esMXC(e));            // listas de Recover (Contactos, Pipeline, Prospección, Rendimiento…): sin los clientes de MXC
}
// cambios de empresas que no llegaron a la base por falta de señal: id → campos (se mezclan si cambiaste varias veces)
const PEND_EMP = new Map();
let reintentando = false;
async function reintentarPendientes() {
  if (!db || reintentando) return; reintentando = true;
  try {
    for (const [id, fila] of [...PEND_EMP]) {
      const { error } = await db.from('empresas').update(fila).eq('id', id);
      if (!error) PEND_EMP.delete(id); else if (esSinRed(error.message)) return; else { PEND_EMP.delete(id); toast('No se guardó en la base: ' + error.message); }
    }
    guardarPendientes();
    sincronizar();   // tareas, notas, cotizaciones y ventas pendientes
  } finally { reintentando = false; }
}
/* Lo pendiente queda guardado EN EL CELULAR (11/12, pedido de Joaquín): si cerrás la app sin señal, al abrirla de nuevo se recupera
   y se sube solo. Se guarda lo nuevo entero y, de lo que ya existía, solo los campos que cambiaste (así no se pisa lo que cambió
   otro, por ejemplo un pago de Mercado Pago). Al recuperar, si algo ya había llegado a la base (se cortó la respuesta), no se duplica. */
const PEND_KEY = () => 'recover-pendientes:' + (CFG.url || 'local');
let pendientesListos = false;   // hasta recuperar lo guardado al abrir, no se escribe encima (si no, se podría borrar lo pendiente)
const CLAVES_REG = { mensajes: ['empresa_id', 'canal', 'direccion', 'fecha', 'resumen'], tareas: ['empresa_id', 'titulo', 'vence', 'tipo'], cotizaciones: ['empresa_id', 'fecha', 'total'], ventas: ['empresa_id', 'cliente', 'fecha', 'total'] };
const firmaReg = (t, o) => JSON.stringify((CLAVES_REG[t] || []).map(c => { const v = o[c]; return v == null || v === '' ? null : String(v); }));
function pendientesActuales() {
  const filas = [];
  for (const t of Object.keys(COLS)) for (const o of S[t] || []) {
    const fila = aFila(t, o), js = JSON.stringify(fila);
    if (VISTO[t].get(String(o.id)) === js) continue;
    if (typeof o.id !== 'number') { filas.push({ t, nuevo: true, id: o.id, obj: JSON.parse(JSON.stringify(o)) }); continue; }
    if (!VISTO[t].has(String(o.id))) continue;
    const antes = JSON.parse(VISTO[t].get(String(o.id))), cambios = {};
    for (const k of Object.keys(fila)) if (JSON.stringify(fila[k]) !== JSON.stringify(antes[k])) cambios[k] = fila[k];
    if (Object.keys(cambios).length) filas.push({ t, nuevo: false, id: o.id, cambios });
  }
  return { filas, empresas: [...PEND_EMP] };
}
function guardarPendientes() {
  if (!db || !pendientesListos) return;
  try {
    const p = pendientesActuales();
    if (!p.filas.length && !p.empresas.length) localStorage.removeItem(PEND_KEY());
    else localStorage.setItem(PEND_KEY(), JSON.stringify({ ...p, guardado: new Date().toISOString() }));
  } catch (_) {}
}
function restaurarPendientes() {   // al abrir, con los datos recién traídos de la base; devuelve cuántas cosas recuperó
  let p = null; try { p = JSON.parse(localStorage.getItem(PEND_KEY()) || 'null'); } catch (_) {}
  if (!p) return 0;
  let n = 0;
  for (const x of p.filas || []) {
    const lista = S[x.t]; if (!lista) continue;
    if (x.nuevo) {
      if (lista.some(o => String(o.id) === String(x.id))) continue;
      const f = firmaReg(x.t, x.obj);
      if (lista.some(o => typeof o.id === 'number' && firmaReg(x.t, o) === f)) continue;   // ya había llegado a la base: no se duplica
      lista.push(x.obj); n++;
    } else {
      const o = lista.find(o => o.id === x.id); if (!o) continue;
      for (const [k, v] of Object.entries(x.cambios || {})) { if (k === 'empresa_id' && !POR_ID.has(v)) continue; if (x.t === 'cotizaciones' && k === 'descuento') o.desc = v; else o[k] = v; }
      n++;
    }
  }
  for (const [id, fila] of p.empresas || []) {
    PEND_EMP.set(id, { ...(PEND_EMP.get(id) || {}), ...fila });
    const e = seed.empresas.find(x => x.id === id); if (e) Object.assign(e, fila);
    n++;
  }
  return n;
}
function cambiar(id, cambios, detalle) {
  const e = POR_ID.get(id); if (!e) return;
  if (db) {
    Object.assign(seed.empresas.find(x => x.id === id), cambios);
    if (SOLO_FOTO) CAMBIOS_FOTO.set(id, { ...(CAMBIOS_FOTO.get(id) || {}), ...cambios });   // va encima de los datos frescos cuando lleguen
    const guardarFila = fila => db.from('empresas').update(fila).eq('id', id).then(({ error }) => { if (!error) return; if (esSinRed(error.message)) { PEND_EMP.set(id, { ...(PEND_EMP.get(id) || {}), ...fila }); guardarPendientes(); } avisarNoGuardo(error); });
    const fila = { ...cambios, actualizado: new Date().toISOString() };
    if (cambios.campos) {   // 'campos' lo escribe también el webhook (IDs de Meta): se mezcla con lo que hay en la base para no borrarlo
      db.from('empresas').select('campos').eq('id', id).single().then(({ data, error }) => {
        if (error) return toast('No se guardó (no pude leer los datos actuales): ' + error.message + '. Probá de nuevo.');
        const mezcla = { ...((data && data.campos) || {}), ...cambios.campos };
        const local = seed.empresas.find(x => x.id === id); if (local) { local.campos = mezcla; armar(); }
        if (CAMBIOS_FOTO.has(id)) CAMBIOS_FOTO.set(id, { ...CAMBIOS_FOTO.get(id), campos: mezcla });
        guardarFila({ ...fila, campos: mezcla });
      }, () => guardarFila(fila));
    } else guardarFila(fila);
    db.from('auditoria').insert({ accion: 'empresa.editar', tabla: 'empresas', registro_id: String(id), detalle: { campos: detalle || Object.keys(cambios) } }).then(() => {});
    S.auditoria.push({ cuando: ahora(), accion: 'empresa.editar', id, cambios: detalle || Object.keys(cambios) });
    return armar();
  }
  if (e.id >= 900000) Object.assign(S.nuevas.find(x => x.id === id), cambios);
  else S.patch[id] = { ...(S.patch[id] || {}), ...cambios };
  S.auditoria.push({ cuando: ahora(), accion: 'empresa.editar', id, cambios: detalle || Object.keys(cambios) });
  guardar(); armar();
}
// Desempate entre mensajes del mismo minuto (la fecha se guarda sin segundos): el orden en que se guardaron (id). Sin esto, una
// respuesta que sale a los pocos segundos (el bot) quedaba arriba del mensaje del cliente, y la Bandeja lo daba por sin responder.
// Los que todavía no tienen id de la base ('n…') son los más nuevos.
const ordMsg = m => { const n = +m.id; return Number.isFinite(n) ? n : 1e15 + (+String(m.id).slice(1) || 0); };
const msgsDe = id => seed.mensajes.filter(m => m.empresa_id === id).concat(S.mensajes.filter(m => m.empresa_id === id))
  .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || ordMsg(b) - ordMsg(a));
function nota(id, canal, direccion, resumen) {
  S.mensajes.push({ id: 'n' + Date.now(), empresa_id: id, canal, direccion, fecha: ahora(), resumen }); guardar();
}
function tareaNueva(t) { S.tareas.push({ id: 'n' + Date.now() + Math.random().toString(36).slice(2, 5), hecha: false, tipo: 'seguimiento', ...t }); guardar(); }

/* ---------- reglas de negocio ---------- */
// Bloqueo duro: a un "no contactar" no se le genera ninguna acción de contacto.
const bloqueada = e => !!e.no_contactar;

function moverEtapa(e, etapa) {
  if (etapa === 'Perdido') {
    // motivo de una lista: solo "no quiere que le escriban" bloquea para siempre; los demás vuelven a Claudio más adelante
    const OPC = [['Precio', 120], ['Compró a otro', 180], ['No es el momento', 120], ['Sin respuesta', 90], ['No le interesa / pidió que no le escriban', 0]];
    const r = prompt('¿Por qué se perdió? Escribí el número:\n' + OPC.map((o, i) => (i + 1) + ') ' + o[0] + (o[1] ? ' (vuelve a Claudio en ' + Math.round(o[1] / 30) + ' meses)' : ' (no se le escribe más)')).join('\n') + '\n\n(Podés agregar un detalle después del número, ej: "1 le pareció caro")');
    if (r === null) return;
    const m = String(r).trim().match(/^([1-5])\s*(.*)$/);
    if (!m) return toast('Elegí un número del 1 al 5');
    const [mot, diasR] = OPC[+m[1] - 1], detalle = m[2].trim(), motivo = mot + (detalle ? ': ' + detalle : '');
    S.tareas.forEach(t => { if (t.empresa_id === e.id && !t.hecha) t.hecha = true; });   // un perdido no deja seguimientos pendientes
    const campos = { ...(e.campos || {}), perdido: { motivo, fecha: hoy() } };
    if (diasR) { campos.reactivar_en = sumar(hoy(), diasR); cambiar(e.id, { etapa, campos }); }
    else { delete campos.reactivar_en; cambiar(e.id, { etapa, campos, no_contactar: true, no_contactar_motivo: motivo, no_contactar_fecha: hoy() }); }
    nota(e.id, 'nota', 'interno', 'Pasó a Perdido: ' + motivo + (diasR ? ' · se reactiva el ' + fmtF(campos.reactivar_en) : ' · no contactar'));
    return toast(diasR ? 'Perdido · vuelve a Claudio el ' + fmtF(campos.reactivar_en) : 'Perdido y bloqueado para envíos');
  }
  const c = { etapa };
  if (etapa === 'Ganado') c.cliente = true;
  cambiar(e.id, c);
  nota(e.id, 'nota', 'interno', 'Etapa: ' + etapa);
  // seguimiento automático según la etapa (reemplaza el pendiente anterior de la misma empresa)
  S.tareas.forEach(t => { if (t.empresa_id === e.id && !t.hecha && t.auto) t.hecha = true; });
  const r = REGLAS[etapa];
  if (r && !bloqueada(e) && !e.cliente) tareaNueva({ empresa_id: e.id, titulo: r[1] + ' — ' + e.nombre, vence: sumar(hoy(), r[0]), auto: true, canal: null });
  guardar();
  toast('Etapa: ' + etapa + (r && !bloqueada(e) && !e.cliente ? ' · seguimiento en ' + r[0] + ' d' : ''));
}

/* ---------- vistas ---------- */
const VISTAS = { hoy: vHoy, contactos: vContactos, pipeline: vPipeline, tareas: vTareas, mas: vMas, empresa: vEmpresa, cotizar: vCotizar, ventas: vVentas };
let rutaPrevia = null;
// volver a la lista donde estabas (11/12): si de una lista (Bandeja, Contactos, Ventas…) entrás a una ficha o conversación y volvés
// a esa misma lista, queda en el mismo lugar (antes saltaba arriba y en el celular había que bajar de nuevo). Desde el menú, arranca arriba.
const DETALLE = /^#\/(hilo|empresa|cotizar|rama)\//;
// Se recuerda QUÉ tocaste (el enlace a esa ficha o conversación y a qué altura de la pantalla estaba), no solo los píxeles:
// en el celular las tarjetas de afuera de la pantalla no se dibujan (alturas estimadas) y en Bandeja pueden entrar mensajes arriba.
let volverA = null;   // { hash, y, href, n, top }: la lista que dejaste, el enlace tocado (n = cuál, si hay varios iguales) y su altura en pantalla
const enlacesA = href => [...document.querySelectorAll('#app a[href="' + href + '"]')];
function ruta() {
  const [, v = 'hoy', arg] = location.hash.split('/');
  const previa = rutaPrevia, misma = previa === location.hash, y = window.scrollY; rutaPrevia = location.hash;   // misma pantalla (tocaste un botón): no saltar arriba
  ruta.misma = misma;   // las pantallas saben si recién se abrieron (16/12, como en el CRM de MXC: la conversación baja a lo último solo al abrirla)
  document.body.dataset.vista = v;   // el CSS sabe en qué pantalla estás (16/12: en el celu la Bandeja va sin la barra de arriba y el chat a pantalla completa)
  if (previa && !misma && !DETALLE.test(previa) && DETALLE.test(location.hash)) {
    const iguales = enlacesA(location.hash), n = iguales.findIndex(a => { const r = a.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });   // la lista vieja todavía está: el que tocaste es el que se veía
    volverA = { hash: previa, y, href: location.hash, n, top: n >= 0 ? iguales[n].getBoundingClientRect().top : null };
  }
  const volviendo = !misma && !!volverA && !!previa && DETALLE.test(previa) && volverA.hash === location.hash;
  if (window.marcarMenu) marcarMenu(v);
  const app = $('#app'); app.replaceChildren();
  (VISTAS[v] || vHoy)(app, arg);
  window.scrollTo(0, misma ? y : volviendo ? volverA.y : 0);
  if (v === 'hilo' && !misma && typeof menuMovil === 'function' && menuMovil()) { bajarAlaRespuesta(); requestAnimationFrame(bajarAlaRespuesta); }   // celular: abre en lo último (secciones.js)
  if (volviendo && volverA.top != null) {
    const ubicar = () => { const a = enlacesA(volverA.href)[volverA.n]; if (!a) return; a.scrollIntoView({ block: 'nearest' }); window.scrollBy(0, a.getBoundingClientRect().top - volverA.top); };
    ubicar(); requestAnimationFrame(ubicar); setTimeout(ubicar, 160);   // otra vez cuando terminaron de dibujarse las tarjetas de alrededor
  }
  if (window.actualizarTitulo) actualizarTitulo();
}
const chips = e => [
  e.no_contactar && h('span', { class: 'chip nc' }, 'No contactar'), e.cliente && h('span', { class: 'chip cli' }, 'Cliente'),
  esMXC(e) && h('span', { class: 'chip mxc', title: 'Cliente de MXC (misma cuenta de Mercado Libre)' }, 'MXC'), e.segmento_gabriel && h('span', { class: 'chip gab' }, 'Gabriel'), e.prioridad && h('span', { class: 'chip' }, 'Prio ' + e.prioridad),
  h('span', { class: 'chip' }, e.etapa)];
const lugar = e => [e.localidad, e.departamento].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(', ');
function tarjeta(e) {
  return h('a', { class: 'card item', href: '#/empresa/' + e.id }, h('b', {}, e.nombre),
    h('small', {}, [e.rubro, lugar(e)].filter(Boolean).join(' · ')), h('div', {}, chips(e)));
}

function tareaFila(t, conEmpresa = true) {
  const e = POR_ID.get(t.empresa_id), d = t.vence ? dias(t.vence) : 0;
  return h('div', { class: 'card ' + (t.vence && d > 0 ? 'venc' : t.vence && d === 0 ? 'hoyc' : '') },
    h('div', { class: 'row' },
      h('div', { class: 'sp' }, h('b', {}, t.titulo), h('small', {}, [t.vence && fmtF(t.vence) + (d > 0 ? ` (venció hace ${d} d)` : d === 0 ? ' (hoy)' : ''), t.hora, TIPO_NOM[t.tipo] || t.tipo].filter(Boolean).join(' · '))),
      t.vence && d >= 0 ? h('button', { class: 'sec mini', 'aria-label': 'Pasar a mañana', title: 'Pasar a mañana', onclick: () => { const antes = t.vence; t.vence = sumar(hoy(), 1); guardar(); ruta(); toastDeshacer('Pasada a mañana', () => { t.vence = antes; guardar(); ruta(); }); } }, 'Mañana') : null,
      h('button', { class: 'ok icon', 'aria-label': 'Marcar como hecha', onclick: () => { t.hecha = true; guardar(); ruta(); toastDeshacer('Tarea hecha', () => { t.hecha = false; t.hecha_en = null; guardar(); ruta(); }); } }, ico('check'))),
    t.detalle && h('small', {}, t.detalle),
    conEmpresa && e && h('div', {}, h('a', { href: '#/empresa/' + e.id }, e.nombre), ' ', bloqueada(e) && h('span', { class: 'chip nc' }, 'No contactar')),
    e && t.tipo === 'llamada' && e.telefono ? h('small', { class: 'tel-num' }, 'Tel. ' + e.telefono) : null,
    e && ['visita', 'demo', 'entrega', 'instalacion'].includes(t.tipo) && lugarVisita(e) ? h('div', { class: 'row' }, h('button', { class: 'sec', type: 'button', onclick: ev => mapaTarea(e, ev.currentTarget) }, ico('map', 16), ' Ver mapa'),
      e.telefono ? h('small', { class: 'tel-num' }, 'Tel. ' + e.telefono) : null) : null);
}
// dirección para una visita (lo que haya: dirección, localidad, departamento)
const lugarVisita = e => [e.direccion, e.localidad, e.departamento].filter(Boolean).join(', ');
function mapaTarea(e, boton) {
  const card = boton.closest('.card'), prev = card.querySelector('.mapa-ficha');
  if (prev) { prev.remove(); boton.lastChild.textContent = ' Ver mapa'; return; }
  card.append(h('div', { class: 'mapa-ficha' }, h('iframe', { title: 'Mapa de ' + e.nombre, loading: 'lazy', referrerpolicy: 'no-referrer-when-downgrade', src: 'https://maps.google.com/maps?q=' + encodeURIComponent(lugarVisita(e) + ', Uruguay') + '&z=15&output=embed' })));
  boton.lastChild.textContent = ' Ocultar mapa';
}

function vHoy(app) {
  app.append(h('div', { class: 'saludo' }, h('h2', {}, saludo()), h('p', {}, fechaLarga())));
  if (typeof bloqueQuieren === 'function') bloqueQuieren(app);   // 30/12: arriba de todo, como en MXC
  const t = hoy(), pend = S.tareas.filter(x => !x.hecha).sort((a, b) => (a.vence || '9').localeCompare(b.vence || '9'));
  const venc = pend.filter(x => x.vence && x.vence < t), deHoy = pend.filter(x => x.vence === t).sort((a, b) => (a.hora || '99').localeCompare(b.hora || '99'));
  const resp = EMP.filter(e => e.etapa === 'Respondió' && !e.no_contactar);
  const nPend = EMP.filter(e => e.etapa === 'Catálogo enviado' || e.etapa === 'Oferta enviada').length;
  const vHoyL = S.ventas.filter(v => v.fecha === t && v.estado !== 'Cancelado');
  const faltaPago = S.ventas.filter(v => v.estado === 'Falta pago').length, paraEnviar = S.ventas.filter(v => v.estado === 'Para enviar').length;
  app.append(h('div', { class: 'kpis' },
    kpi(venc.length, 'seguimientos vencidos', venc.length ? 'bad' : 'ok', '#/tareas'), kpi(deHoy.length, 'tareas de hoy', deHoy.length ? 'warn' : '', '#/tareas'),
    kpi(resp.length, 'respondieron (a atender)', resp.length ? 'warn' : '', '#/claudio'), kpi(nPend, 'con catálogo u oferta', '', '#/pipeline'),
    kpi(vHoyL.length ? pesos(vHoyL.reduce((a, v) => a + v.total, 0)) : '0', 'ventas de hoy', '', '#/ventas'), kpi(faltaPago, 'ventas con falta de pago', faltaPago ? 'bad' : '', '#/ventas/falta'), kpi(paraEnviar, 'pagadas para enviar', paraEnviar ? 'warn' : '', '#/ventas/enviar'),
    (n => n ? kpi(n, 'Mercado Libre sin responder', 'warn', '#/ml') : null)(typeof pendientesML === 'function' ? pendientesML() : 0),
    (e => e.n ? kpi(e.n, (e.n === 1 ? 'envío de ML para despachar' : 'envíos de ML para despachar') + (e.limite ? ' · antes del ' + fhML(e.limite) : ''), Date.parse(e.limite) - Date.now() < 12 * 36e5 ? 'bad' : 'warn', '#/etiquetas') : null)(typeof enviosMLPendientes === 'function' ? enviosMLPendientes() : { n: 0 })));   // 22/12   // 22/12: preguntas y chats de ventas de ML
  if (window.franjaClaudio) app.append(franjaClaudio());
  app.append(h('h2', {}, 'Vencidos'), ...(venc.length ? venc.map(x => tareaFila(x)) : [vacio('Nada vencido', 'check')]));
  app.append(h('h2', {}, 'Hoy'), ...(deHoy.length ? deHoy.map(x => tareaFila(x)) : [vacio('Nada para hoy', 'calendar')]));
  if (typeof bloqueEnvios === 'function') { const b = bloqueEnvios(); if (b) app.append(b); }
  const ultIn = id => { if (typeof hilos !== 'function') return null; const hl = hilos().find(x => x.e.id === id); return hl ? hl.msgs.find(m => dirEf(m) === 'in') : null; };   // msgs viene del más nuevo al más viejo
  app.append(h('h2', {}, 'Respondieron — esperan respuesta'), ...resp.slice(0, 15).map(e => { const c = tarjeta(e); if (VISTAS.hilo) { c.href = '#/hilo/' + e.id; c.setAttribute('aria-label', 'Responder a ' + e.nombre); }
    const u = ultIn(e.id); if (u && u.fecha) c.insertBefore(h('small', { class: 'cuando' }, 'Escribió ' + cuandoLargo(u.fecha) + (typeof CANALES === 'object' && CANALES[u.canal] ? ' por ' + CANALES[u.canal][0] : '')), c.children[1] || null);
    return c; }));
  if (resp.length > 15) app.append(h('a', { href: '#/pipeline' }, `Ver las ${resp.length} en el pipeline`));
}
const kpi = (n, l, tono = '', href) => h(href ? 'a' : 'div', { class: 'kpi ' + tono, href }, h('b', {}, n), h('small', {}, l));

/* ---- contactos ---- */
const LIM = 40;
function vContactos(app) {
  const F = S.filtros = { q: '', etapa: '', rubro: '', depto: '', prio: '', marca: '', gabriel: true, ...S.filtros };
  let pag = 1;
  const uniq = k => [...new Set(EMP.map(e => e[k]).filter(Boolean))].sort();
  const sel = (k, label, vals) => h('select', { onchange: ev => { F[k] = ev.target.value; pag = 1; lista(); } },
    h('option', { value: '' }, label), vals.map(v => h('option', { value: v, selected: F[k] === v }, v)));
  const out = h('div'), cont = h('p', { class: 'vacio cuenta' });   // "140 contactos": con la clase de vacío tenía 32 px arriba y abajo
  const q = h('input', { type: 'search', placeholder: 'Buscar nombre, teléfono, @instagram o mail', value: F.q, oninput: ev => { F.q = ev.target.value; pag = 1; clearTimeout(lista.t); lista.t = setTimeout(lista, 180); } });   // espera a que pares de tipear
  const marcas = h('select', { onchange: ev => { F.marca = ev.target.value; pag = 1; lista(); } },
    [['', 'Todas las marcas'], ['no_contactar', 'No contactar'], ['cliente', 'Clientes'], ['sin_ig_mail', 'Solo con teléfono'], ['sin_canal', 'Sin ningún canal'], ['revisar', 'A revisar (migración)']]
      .map(([v, l]) => h('option', { value: v, selected: F.marca === v }, l)));
  const gab = h('input', { type: 'checkbox', checked: F.gabriel, onchange: ev => { F.gabriel = ev.target.checked; pag = 1; lista(); } });
  // filtros plegados detrás de "Filtros" (13/12): en el celular ocupaban toda la primera pantalla y la lista no se veía. Muestra cuántos hay puestos.
  const activosF = () => ['etapa', 'prio', 'rubro', 'depto', 'marca'].filter(k => F[k]).length + (F.gabriel ? 0 : 1);
  const numF = h('span', { class: 'chip-num' }), resumenF = h('summary', {}, ico('sliders', 18), ' Filtros', numF);
  const pintarNumF = () => { const n = activosF(); numF.textContent = n || ''; numF.hidden = !n; };
  const masF = h('details', { class: 'filtros-mas', open: !(typeof menuMovil === 'function' && menuMovil()) }, resumenF,
    h('div', { class: 'filtros' }, sel('etapa', 'Etapa', ETAPAS), sel('prio', 'Prioridad', ['A', 'B', 'C']), sel('rubro', 'Rubro', uniq('rubro')), sel('depto', 'Departamento', uniq('departamento')),
      h('div', {}, marcas),
      h('label', { class: 'row' }, gab, 'Ocultar segmento de Gabriel')));
  masF.addEventListener('change', pintarNumF); pintarNumF();
  app.append(h('div', { class: 'filtros' }, h('div', { class: 'full' }, q)), masF,
    h('div', { class: 'row' }, cont, h('span', { class: 'sp' }),
      h('button', { class: 'sec', onclick: guardarSegmento }, ico('star', 18), ' Guardar filtro'), h('button', { class: 'sec csv', onclick: exportarCSV }, 'Excel (CSV)')),
    segmentosUI(), out);
  function filtrar() {
    const qq = F.q.trim().toLowerCase().replace(/^@/, ''), qd = qq.replace(/\D/g, '');
    return EMP.filter(e => {
      if (F.gabriel && e.segmento_gabriel) return false;
      if (F.etapa && e.etapa !== F.etapa) return false;
      if (F.prio && e.prioridad !== F.prio) return false;
      if (F.rubro && e.rubro !== F.rubro) return false;
      if (F.depto && e.departamento !== F.depto) return false;
      if (F.marca === 'no_contactar' && !e.no_contactar) return false;
      if (F.marca === 'cliente' && !e.cliente) return false;
      if (F.marca === 'sin_ig_mail' && (e.instagram || e.email || !e.telefono)) return false;
      if (F.marca === 'sin_canal' && (e.telefono || e.instagram || e.email)) return false;
      if (F.marca === 'revisar' && !(e.etiquetas || []).some(x => x.startsWith('revisar'))) return false;
      if (qq) {
        const blob = (e.nombre + ' ' + (e.instagram || '') + ' ' + (e.email || '') + ' ' + (e.nombres_fusionados || []).join(' ')).toLowerCase();
        if (!blob.includes(qq) && !(qd.length >= 4 && ((e.telefono || '').includes(qd) || (e.telefonos_extra || []).some(t => t.includes(qd))))) return false;
      }
      return true;
    });
  }
  function lista() {
    const r = filtrar().sort((a, b) => (a.prioridad || 'Z').localeCompare(b.prioridad || 'Z') || a.nombre.localeCompare(b.nombre));
    guardarFiltros(); out.replaceChildren(...r.slice(0, pag * LIM).map(tarjeta));
    if (!r.length) out.append(vacio('Ningún contacto con estos filtros.', 'users', h('button', { class: 'sec', onclick: () => { S.filtros = {}; guardar(); ruta(); } }, 'Limpiar filtros')));
    cont.textContent = r.length + ' contactos';
    if (r.length > pag * LIM) out.append(h('button', { class: 'sec', onclick: () => { pag++; lista(); } }, 'Ver más'));
    lista.actual = r;
  }
  function exportarCSV() {
    const r = lista.actual || [], cols = ['nombre', 'rubro', 'departamento', 'localidad', 'telefono', 'instagram', 'email', 'web', 'prioridad', 'etapa', 'no_contactar', 'cliente', 'segmento_gabriel'];
    const esc = v => { let t = String(v ?? ''); if (typeof v === 'string' && /^(=|@|\t|\r|[+-](?![\d\s]))/.test(t)) t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; };   // el apóstrofe evita que Excel ejecute fórmulas
    const csv = [cols.join(',')].concat(r.map(e => cols.map(c => esc(e[c])).join(','))).join('\n');
    const a = h('a', { href: URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })), download: 'contactos-recover.csv' }); a.click();
  }
  function guardarSegmento() {
    const n = prompt('Nombre del segmento:'); if (!n) return;
    S.segmentos.push({ n, f: { ...F } }); guardar(); ruta();
  }
  lista();
}
function segmentosUI() {
  if (!S.segmentos.length) return h('span');
  return h('div', { class: 'row segs' }, S.segmentos.map((s, i) => h('span', { class: 'seg' },
    h('button', { class: 'sec', type: 'button', onclick: () => { S.filtros = { ...s.f }; guardar(); ruta(); } }, s.n),
    h('button', { class: 'sec seg-x', type: 'button', 'aria-label': 'Borrar filtro ' + s.n, onclick: () => { if (confirm('¿Borrar el filtro guardado "' + s.n + '"?')) { S.segmentos.splice(i, 1); guardar(); ruta(); } } }, '×'))));
}

/* ---- ficha ---- */
/* Llamar: no abre ninguna app (decisión 7/12). Muestra el número para copiarlo y deja anotar la llamada ahí mismo. */
function panelLlamada(e) {
  const lugar = document.getElementById('escribir-ficha'); if (!lugar) return;
  if (lugar.dataset.modo === 'llamada' && lugar.firstChild) { lugar.dataset.modo = ''; return lugar.replaceChildren(); }
  lugar.dataset.modo = 'llamada';
  const nums = [e.telefono, ...(e.telefonos_extra || [])].filter(Boolean), nota1 = h('textarea', { rows: 3, placeholder: '¿Qué hablaron? (queda en el historial)' });
  const copiar = n => navigator.clipboard ? navigator.clipboard.writeText(String(n)).then(() => toast('Número copiado'), () => toast('No pude copiar')) : toast(n);
  lugar.replaceChildren(h('div', { class: 'card' }, h('h3', {}, 'Llamar a ' + e.nombre),
    ...nums.map(n => h('div', { class: 'row' }, h('b', { class: 'sp tel-num' }, n), h('button', { class: 'sec', type: 'button', onclick: () => copiar(n) }, 'Copiar número'))),
    nota1, h('button', { type: 'button', onclick: () => { const t = nota1.value.trim(); if (!t) { toast('Escribí qué hablaron'); return nota1.focus(); }
      nota(e.id, 'telefono', 'interno', 'Llamada: ' + t); cambiar(e.id, { ultimo_contacto: ahora() }); toast('Llamada anotada'); lugar.dataset.modo = ''; ruta(); } }, ico('check', 18), ' Anotar llamada')));
  lugar.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
/* Mapa embebido en la ficha (sin abrir Google Maps aparte). */
function verMapa(e, boton) {
  const fila = boton.closest('.dato'), prev = fila.nextElementSibling;
  if (prev && prev.classList.contains('mapa-ficha')) { prev.remove(); boton.textContent = 'Ver mapa acá'; return; }
  const datos = [e.direccion, e.localidad, e.departamento].filter(Boolean), q = datos.length ? datos.concat('Uruguay').join(', ') : e.nombre + ', Uruguay';
  fila.after(h('div', { class: 'mapa-ficha' }, h('iframe', { title: 'Mapa de ' + e.nombre, loading: 'lazy', referrerpolicy: 'no-referrer-when-downgrade', src: 'https://maps.google.com/maps?q=' + encodeURIComponent(q) + '&z=15&output=embed' })));
  boton.textContent = 'Ocultar mapa';
}
/* Ficha → "Escribir": el mismo bloque de envío de la Bandeja (WhatsApp, Instagram, Facebook, Mercado Libre o mail), ahí mismo. */
function escribirDesdeFicha(e) {
  const lugar = document.getElementById('escribir-ficha'); if (!lugar) return;
  if (lugar.firstChild && lugar.dataset.modo !== 'llamada') return lugar.replaceChildren();   // segundo toque: cerrar
  lugar.dataset.modo = 'escribir';
  const hl = typeof hilos === 'function' && hilos().find(x => x.e.id === e.id), ta = h('textarea', { rows: 4, placeholder: 'Escribí el mensaje…' });
  lugar.replaceChildren(h('div', { class: 'card' }, h('h3', {}, 'Escribir a ' + e.nombre), bloqueEnvio(e, ta, hl && hl.ult && hl.ult.canal, null, botonIA(e, ta))));
  ta.focus(); lugar.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
function vEmpresa(app, id) {
  const e = POR_ID.get(+id); if (!e) return app.append(vacio('No encontré esa empresa (puede que se haya fusionado con otra).', 'search', irA('#/contactos', 'Buscar en Contactos', false)));
  app.append(volver('#/contactos', 'Contactos'), h('h2', {}, e.nombre), h('div', {}, chips(e)));
  if (e.no_contactar) app.append(h('div', { class: 'banner bad', role: 'alert' }, ico('ban', 20), h('div', {}, 'No contactar: ' + (e.no_contactar_motivo || 'sin motivo') + (e.no_contactar_fecha ? ' (' + e.no_contactar_fecha + ')' : ''), h('br'),
    'No se generan seguimientos ni envíos para esta empresa.')));
  if (e.segmento_gabriel && !e.cliente) app.append(h('div', { class: 'banner warn' }, 'Segmento de Gabriel (socio): no va en tu prospección.'));
  if ((e.etiquetas || []).includes('revisar-motivo')) app.append(h('div', { class: 'banner warn' }, 'Está en no-contactar sin motivo: ¿cliente cerrado o dijo que no? Corregilo abajo.'));
  const tel = e.telefono, wa = tel && String(tel).replace(/\D/g, '');
  const acciones = h('div', { class: 'row acciones-ficha' },
    tel && h('button', { class: 'sec', onclick: () => panelLlamada(e) }, ico('phone', 18), ' Llamar'),
    h('a', { class: 'btn sec', href: '#/cotizar/' + e.id }, ico('receipt', 18), ' Cotizar'),
    !e.no_contactar && window.bloqueEnvio && h('button', { onclick: () => escribirDesdeFicha(e) }, ico('message', 18), ' Escribir'),
    !e.no_contactar && window.toggleSeguimiento && h('button', { class: (e.etiquetas || []).includes('seguimiento') ? '' : 'sec', onclick: () => toggleSeguimiento(e) }, ico('star', 18), (e.etiquetas || []).includes('seguimiento') ? ' En seguimiento especial' : ' Seguimiento especial'),
    !e.no_contactar && window.hacerEmbajador && h('button', { class: (e.etiquetas || []).includes('embajador') ? '' : 'sec', onclick: () => hacerEmbajador(e, (e.etiquetas || []).includes('embajador')) }, ico('heart', 18), (e.etiquetas || []).includes('embajador') ? ' Es embajador (quitar)' : ' Hacer embajador'));
  app.append(h('div', { class: 'card' }, acciones, e.no_contactar && h('small', {}, 'Botones de mensaje ocultos por la marca No contactar.')));
  app.append(h('div', { id: 'escribir-ficha' }));
  if (typeof resumenCompras === 'function') { const rc = resumenCompras(e); if (rc) app.append(rc); }

  const dato = (k, v) => v ? h('div', { class: 'dato' }, h('span', {}, k), h('span', {}, v)) : null;
  app.append(h('div', { class: 'card' }, dato('Rubro', e.rubro), dato('Lugar', lugar(e)), dato('Dirección', e.direccion), dato('Teléfono', [e.telefono, ...(e.telefonos_extra || [])].filter(Boolean).join(' · ')),
    dato('Instagram', e.instagram && '@' + String(e.instagram).replace(/^@+/, '')), dato('Mail', [e.email, ...(e.emails_extra || [])].filter(Boolean).join(' · ')), dato('Web', e.web),
    dato('Primer contacto', fmtF(e.primer_contacto)), dato('Último contacto', fmtF(e.ultimo_contacto)), dato('Canales usados', (e.canales_usados || []).join(', ')),
    dato('Origen', (e.origen || []).join(', ')), (e.direccion || e.localidad || /^https?:\/\//i.test(e.google_maps || '')) && h('div', { class: 'dato' }, h('span', {}, 'Mapa'), h('button', { class: 'sec', type: 'button', onclick: ev => verMapa(e, ev.currentTarget) }, 'Ver mapa acá')),
    dato('Otras sedes / nombres', (e.nombres_fusionados || []).slice(0, 8).join(' · '))));

  // etapa
  const selE = h('select', { onchange: ev => { moverEtapa(e, ev.target.value); ruta(); } }, ETAPAS.map(x => h('option', { value: x, selected: x === e.etapa }, x)));
  app.append(h('h3', {}, 'Pipeline'), h('div', { class: 'card' }, selE, h('small', {}, 'Cada etapa programa su seguimiento solo. "Perdido" pide motivo.'),
    e.valor_estimado && h('div', { class: 'dato' }, h('span', {}, 'Valor estimado'), h('span', {}, pesos(e.valor_estimado))),
    h('div', { class: 'row' }, h('a', { class: 'btn', href: '#/cotizar/' + e.id }, ico('receipt', 18), ' Cotizar / registrar venta'))));
  // marcas
  const marca = (k, label, extra) => h('label', { class: 'row' }, h('input', { type: 'checkbox', style: 'width:auto', checked: !!e[k], onchange: ev => {
    if (k === 'no_contactar') {
      if (ev.target.checked) { const m = (prompt('Motivo (obligatorio):') || '').trim(); if (!m) { ev.target.checked = false; return; }
        cambiar(e.id, { no_contactar: true, no_contactar_motivo: m, no_contactar_fecha: hoy(), etiquetas: (e.etiquetas || []).filter(x => x !== 'revisar-motivo') });
        S.tareas.forEach(t => { if (t.empresa_id === e.id && !t.hecha) t.hecha = true; }); guardar(); }
      else cambiar(e.id, { no_contactar: false, no_contactar_motivo: null });
    } else cambiar(e.id, { [k]: ev.target.checked });
    ruta(); } }), label);
  app.append(h('h3', {}, 'Marcas'), h('div', { class: 'card' }, marca('no_contactar', 'No contactar'), marca('cliente', 'Cliente'), marca('segmento_gabriel', 'Segmento de Gabriel')));
  // notas
  const ta = h('textarea', { rows: 3, placeholder: 'Notas de la empresa (se guardan solas al salir del campo)', onblur: () => { if (ta.value !== (POR_ID.get(e.id).notas || '')) { cambiar(e.id, { notas: ta.value }); toast('Notas guardadas'); } } }, e.notas || '');
  app.append(h('h3', {}, 'Notas'), h('div', { class: 'card' }, ta, h('button', { class: 'sec', onclick: () => { if (ta.value === (POR_ID.get(e.id).notas || '')) return toast('No hay cambios'); cambiar(e.id, { notas: ta.value }); toast('Notas guardadas'); } }, 'Guardar notas')));
  // tareas
  const mias = S.tareas.filter(t => t.empresa_id === e.id && !t.hecha);
  const tt = h('input', { placeholder: 'Nueva tarea (ej: llamar)', onkeydown: ev => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); ev.target.closest('.card').querySelector('button:last-of-type').click(); } } }), tf = h('input', { type: 'date', value: sumar(hoy(), 1), 'aria-label': 'Fecha' }), th = h('input', { type: 'time', 'aria-label': 'Hora (opcional)', title: 'Hora (opcional)' }), ty = h('select', { 'aria-label': 'Tipo' }, TIPOS.map(x => h('option', { value: x }, TIPO_NOM[x])));
  app.append(h('h3', {}, 'Tareas y agenda'), ...mias.map(t => tareaFila(t, false)), h('div', { class: 'card' }, tt, h('div', { class: 'row fila-tarea' },   // con nombre arriba de cada campo: en el celular la hora mostraba solo "--:--"
      h('label', {}, h('small', {}, 'Día'), tf), h('label', {}, h('small', {}, 'Hora (opcional)'), th), h('label', {}, h('small', {}, 'Tipo'), ty)),
    h('button', { onclick: () => { if (!tt.value.trim()) { toast('Escribí la tarea primero'); return tt.focus(); } if (bloqueada(e) && ['seguimiento', 'llamada'].includes(ty.value)) return toast('Está en No contactar: no se agendan contactos'); tareaNueva({ empresa_id: e.id, titulo: tt.value.trim(), vence: tf.value, tipo: ty.value, hora: th.value || null, detalle: ['visita', 'demo', 'entrega', 'instalacion'].includes(ty.value) && lugarVisita(e) ? lugarVisita(e) : null });
      const ahoraE = POR_ID.get(e.id);   // agendar una visita o demo la pasa a "Visita/Demo" (si venía antes en el embudo)
      if (['visita', 'demo'].includes(ty.value) && !ahoraE.cliente && ETAPAS.indexOf(ahoraE.etapa) < ETAPAS.indexOf('Visita/Demo')) moverEtapa(ahoraE, 'Visita/Demo');
      else toast('Agendada'); ruta(); } }, 'Agregar')));
  // historial: una sola línea de tiempo (mensajes, notas, cotizaciones, ventas y tareas hechas)
  const rn = h('input', { placeholder: 'Anotar algo (llamada, charla, etc.)', onkeydown: ev => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); ev.target.closest('.card').querySelector('button').click(); } } }), rc = h('select', {}, [['telefono', 'Llamada'], ['whatsapp', 'WhatsApp'], ['instagram', 'Instagram'], ['mail', 'Mail'], ['nota', 'Nota']].map(([v, l]) => h('option', { value: v }, l)));
  app.append(h('h3', {}, 'Historial'), h('div', { class: 'card' }, h('div', { class: 'row' }, rc, rn), h('button', { class: 'sec', onclick: () => { if (!rn.value.trim()) { toast('Escribí qué pasó primero'); return rn.focus(); } nota(e.id, rc.value, 'interno', rn.value.trim()); cambiar(e.id, { ultimo_contacto: ahora() }); toast('Agregado al historial'); ruta(); } }, 'Agregar al historial')),
    lineaTiempo(e),
    e.historial_resumen ? h('div', { class: 'card' }, h('small', {}, 'Resumen del CRM anterior'), h('div', {}, e.historial_resumen)) : '');
}

/* Ficha → línea de tiempo única. Las notas automáticas "Cotización: …" / "Venta: …" no se repiten si está la cotización o venta de ese día. */
const FILTROS_LT = [['todo', 'Todo'], ['msg', 'Mensajes'], ['nota', 'Notas'], ['plata', 'Cotizaciones y ventas'], ['tarea', 'Tareas']];
let FILTRO_LT = 'todo', FILTRO_LT_ID = null;   // el filtro se recuerda solo dentro de la misma ficha
function lineaTiempo(e) {
  const cots = S.cotizaciones.filter(c => c.empresa_id === e.id), vts = S.ventas.filter(v => v.empresa_id === e.id);
  const diaCot = new Set(cots.map(c => (c.fecha || '').slice(0, 10))), diaVta = new Set(vts.map(v => (v.fecha || '').slice(0, 10)));
  const CANAL = { whatsapp: 'WhatsApp', instagram: 'Instagram', facebook: 'Facebook', mercadolibre: 'Mercado Libre', mail: 'Mail', telefono: 'Teléfono', nota: 'Nota' };
  const ICO = { whatsapp: 'message', instagram: 'instagram', facebook: 'facebook', mercadolibre: 'cart', mail: 'mail', telefono: 'phone', nota: 'receipt' };
  const ev = [];
  msgsDe(e.id).forEach(m => {
    const txt = m.resumen || '', dia = (m.fecha || '').slice(0, 10), interno = m.direccion === 'interno' || m.canal === 'nota';
    if (interno && ((/^Cotización:/.test(txt) && diaCot.has(dia)) || (/^Venta:/.test(txt) && diaVta.has(dia)))) return;
    const etapa = interno && /^Etapa: /.test(txt), dir = interno ? 'int' : typeof dirEf === 'function' ? dirEf(m) : m.direccion;   // notas viejas "dice que…" = respuesta del cliente
    ev.push({ f: m.fecha || '', tipo: interno ? 'nota' : 'msg', clase: etapa ? 'etapa' : interno ? 'nota' : dir === 'in' ? 'in' : 'out', ico: etapa ? 'kanban' : ICO[m.canal] || 'message',
      tit: etapa ? 'Pasó a ' + txt.slice(7) : interno ? (m.canal && m.canal !== 'nota' ? 'Nota · ' + (CANAL[m.canal] || m.canal) : 'Nota') : (CANAL[m.canal] || m.canal) + (dir === 'in' ? ' · recibido' : ' · enviado'),
      cuerpo: etapa ? '' : interno ? txt : txt.replace(/^Mensaje:\s*/, '') });
  });
  cots.forEach(c => ev.push({ f: c.fecha || '', tipo: 'plata', clase: 'cot', ico: 'receipt', tit: 'Cotización · ' + pesos(c.total) + (c.desc ? ' (' + c.desc + '% off)' : ''), cuerpo: resumenItems(c.items),
    extra: h('div', { class: 'row' }, h('button', { class: 'sec', title: 'Descarga el presupuesto en PDF', onclick: () => descargarPdfCot(e, c) }, ico('download', 16), ' PDF'), h('a', { class: 'btn sec', href: '#/cotizar/' + e.id + '?c=' + c.id }, 'Usar')) }));
  vts.forEach(v => ev.push({ f: v.fecha || '', tipo: 'plata', clase: 'venta', ico: 'cash', tit: 'Venta · ' + pesos(v.total) + ' · ' + v.estado, cuerpo: resumenItems(v.items) }));
  S.tareas.filter(t => t.empresa_id === e.id && t.hecha && !t.auto).forEach(t => ev.push({ f: t.hecha_en ? fechaLocal(t.hecha_en) : (t.vence || ''), tipo: 'tarea', clase: 'tarea', ico: 'check', tit: 'Tarea hecha · ' + (t.tipo || ''), cuerpo: t.titulo + (t.detalle ? ' — ' + t.detalle : '') }));
  ev.sort((a, b) => b.f.localeCompare(a.f));

  if (FILTRO_LT_ID !== e.id || !ev.some(x => x.tipo === FILTRO_LT)) FILTRO_LT = 'todo';
  FILTRO_LT_ID = e.id;
  const caja = h('div', { class: 'lt' });
  let cuantos = 40;
  const pintar = () => {
    const l = ev.filter(x => FILTRO_LT === 'todo' || x.tipo === FILTRO_LT);
    const filtros = h('div', { class: 'row lt-filtros', role: 'group', 'aria-label': 'Filtrar historial' }, FILTROS_LT.map(([k, n]) => {
      const c = k === 'todo' ? ev.length : ev.filter(x => x.tipo === k).length;
      return c || k === 'todo' ? h('button', { class: FILTRO_LT === k ? '' : 'sec', 'aria-pressed': String(FILTRO_LT === k), onclick: () => { FILTRO_LT = k; cuantos = 40; pintar(); } }, n + ' (' + c + ')') : null;
    }));
    const lista = h('ol', { class: 'lt-lista' }); let diaPrev = null;
    l.slice(0, cuantos).forEach(x => {
      const dia = x.f.slice(0, 10);
      if (dia !== diaPrev) { lista.append(h('li', { class: 'lt-dia' }, diaLegible(dia))); diaPrev = dia; }
      const hora = /\d{2}:\d{2}/.test(x.f.slice(11)) ? x.f.slice(11, 16) : '';
      lista.append(h('li', { class: 'lt-item ' + x.clase }, h('span', { class: 'lt-ico', 'aria-hidden': 'true' }, ico(x.ico, 16)),
        h('div', { class: 'lt-cont' }, h('div', { class: 'lt-tit' }, h('b', {}, x.tit), hora && h('small', {}, hora)), x.cuerpo && h('div', { class: 'lt-txt' }, x.cuerpo), x.extra || null)));
    });
    caja.replaceChildren(filtros, l.length ? lista : h('p', { class: 'vacio' }, ev.length ? 'Nada de este tipo todavía' : 'Todavía no hay nada en el historial'),
      l.length > cuantos ? h('button', { class: 'sec', onclick: () => { cuantos += 60; pintar(); } }, 'Ver más (' + (l.length - cuantos) + ')') : '');
  };
  pintar();
  return caja;
}
function descargarPdfCot(e, c) {   // el PDF real, armado acá mismo (sin ventana emergente ni internet)
  if (typeof pdfCotizacion !== 'function') return toast('No se cargó el generador de PDF: recargá la página');
  const nombre = 'Presupuesto-Recover-' + String(e.nombre || 'cliente').normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) + '.pdf';
  const url = URL.createObjectURL(pdfCotizacion(e, c)), a = h('a', { href: url, download: nombre });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
}
const fechaLocal = iso => { const d = new Date(iso); if (isNaN(d)) return String(iso || ''); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
function diaLegible(dia) {
  if (!dia) return 'Sin fecha';
  if (dia === hoy()) return 'Hoy';
  if (dia === sumar(hoy(), -1)) return 'Ayer';
  const d = new Date(dia + 'T12:00'), dd = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][d.getDay()];
  return dd + ' ' + fmtF(dia);
}

/* ---- pipeline ---- */
function vPipeline(app) {
  app.append(h('h2', {}, 'Pipeline'), h('small', {}, 'Los Leads no se muestran acá (están en Contactos). Tocá una tarjeta para abrir la ficha, o el botón → para pasarla a la etapa siguiente.'));
  const k = h('div', { class: 'kanban' });
  ETAPAS.filter(x => x !== 'Lead').forEach(et => {
    const l = EMP.filter(e => e.etapa === et && !(e.segmento_gabriel && S.filtros.gabriel !== false)).sort((a, b) => (b.ultimo_contacto || '').localeCompare(a.ultimo_contacto || ''));
    const col = h('div', { class: 'col', 'data-e': et }, h('h4', {}, et, h('span', {}, l.length)));
    l.slice(0, 25).forEach(e => col.append(h('div', { class: 'card' }, h('a', { class: 'item', href: '#/empresa/' + e.id }, h('b', {}, e.nombre), h('small', {}, [e.rubro, e.ultimo_contacto && 'últ. ' + fmtF(e.ultimo_contacto)].filter(Boolean).join(' · '))),
      !['Ganado', 'Perdido'].includes(et) && h('div', { class: 'row' },
        h('button', { class: 'sec', onclick: () => { const i = ETAPAS.indexOf(et); moverEtapa(e, ETAPAS[i + 1]); ruta(); } }, '→ ' + ETAPAS[ETAPAS.indexOf(et) + 1])))));
    if (l.length > 25) col.append(h('small', {}, `+ ${l.length - 25} más (buscalos en Contactos filtrando por etapa)`));
    k.append(col);
  });
  app.append(k);
}

/* ---- cotizador y ventas ---- */
const resumenItems = items => (items || []).filter(i => PROD[i.c] || i.n).map(i => i.q + '× ' + (PROD[i.c] ? PROD[i.c].n : i.n)).join(', ');   // i.n: producto de Mercado Libre (título de la publicación)
function textoCotizacion(e, c) {
  const r = calcular(c.items, c.desc, c.entrega);
  return [`Hola! Te paso el presupuesto de Recover para ${e.nombre}:`, '',
    ...r.lineas.map(l => `• ${l.q} × ${l.prod.n}: ${pesos(l.prod.p)} c/u`),
    '', r.desc ? `Subtotal: ${pesos(r.bruto)}\nDescuento por volumen ${r.desc}%: -${pesos(r.descMonto)}` : null,
    r.envio ? `Envío por cadete: ${pesos(r.envio)}` : null,
    `Total: ${pesos(r.total)}`, c.entrega ? 'Entrega: ' + c.entrega : null, c.pago ? 'Pago: ' + c.pago : null,
    c.nota || null, '', '¿Te lo confirmo así?'].filter(x => x !== null).join('\n');
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
function vCotizar(app, arg) {
  const [id, qs] = (arg || '').split('?'), e = POR_ID.get(+id);
  if (!e) return app.append(vacio('No encontré esa empresa.', 'search', irA('#/contactos', 'Buscar en Contactos', false)));
  const previa = qs && S.cotizaciones.find(c => String(c.id) === new URLSearchParams(qs).get('c'));
  const rep = !previa && window.REPETIR && window.REPETIR.empresa === e.id ? window.REPETIR : null; window.REPETIR = null;   // "Repetir compra" desde la ficha
  const C = previa ? JSON.parse(JSON.stringify(previa)) : rep ? { items: JSON.parse(JSON.stringify(rep.items)), desc: '', entrega: ENTREGAS.includes(rep.entrega) ? rep.entrega : ENTREGAS[0], pago: PAGOS.includes(rep.pago) ? rep.pago : PAGOS[0], nota: '' } : { items: [{ c: 'PIS-PRE', q: 1 }], desc: '', entrega: ENTREGAS[0], pago: PAGOS[0], nota: '' };
  if (previa && +C.desc === calcular(C.items, '').auto) C.desc = '';   // era el descuento por volumen: que se recalcule si cambian las unidades
  app.append(volver('#/empresa/' + e.id, e.nombre), h('h2', {}, 'Cotizar'));
  if (e.no_contactar) app.append(h('div', { class: 'banner bad', role: 'alert' }, ico('ban', 20), h('div', {}, 'Está en No contactar (' + (e.no_contactar_motivo || 'sin motivo') + '). Podés registrar una venta si te escribió él, pero no se envía nada desde acá.')));
  const lineas = h('div'), res = h('div', { class: 'card' }), descI = h('input', { type: 'number', min: 0, max: 20, inputmode: 'numeric', 'aria-label': 'Descuento en porcentaje', placeholder: 'auto', value: C.desc, oninput: ev => { C.desc = ev.target.value; pintar(); } });
  const selF = (vals, k) => h('select', { 'aria-label': k === 'entrega' ? 'Entrega' : 'Forma de pago', onchange: ev => { C[k] = ev.target.value; pintar(); } }, vals.map(v => h('option', { value: v, selected: C[k] === v }, v)));
  const notaI = h('input', { placeholder: 'Nota (opcional)', 'aria-label': 'Nota', value: C.nota, oninput: ev => { C.nota = ev.target.value; pintar(); } });
  function pintarLineas() {
    lineas.replaceChildren(...C.items.map((it, i) => h('div', { class: 'row linea-prod' },
      h('select', { class: 'sp', onchange: ev => { it.c = ev.target.value; pintar(); } }, PRODUCTOS.filter(p => !p.sinStock || p.c === it.c).map(p => h('option', { value: p.c, selected: p.c === it.c }, p.n + ' — ' + pesos(p.p)))),
      h('input', { type: 'number', min: 1, inputmode: 'numeric', 'aria-label': 'Cantidad', value: it.q, style: 'width:70px', oninput: ev => { it.q = Math.max(0, +ev.target.value || 0); pintar(); } }),
      h('button', { class: 'sec icon', 'aria-label': 'Quitar producto', onclick: () => { C.items.splice(i, 1); pintarLineas(); pintar(); } }, ico('x', 18)))),
      h('button', { class: 'sec', onclick: () => { C.items.push({ c: 'PIS-PRE', q: 1 }); pintarLineas(); pintar(); } }, '+ Producto'));
  }
  function pintar() {
    const r = calcular(C.items, C.desc, C.entrega), txt = textoCotizacion(e, C), wa = e.telefono && String(e.telefono).replace(/\D/g, '');
    descI.placeholder = 'auto: ' + r.auto + '%';
    res.replaceChildren(...sinVacios(   // sin esto aparecía "null" (entrega sin envío) o "false" (contacto sin WhatsApp)
      typeof avisoStock === 'function' ? avisoStock(C.items) : null,
      h('div', { class: 'dato' }, h('span', {}, 'Unidades (piscinas + saunas)'), h('span', {}, r.unidades)),
      h('div', { class: 'dato' }, h('span', {}, 'Subtotal'), h('span', {}, pesos(r.bruto))),
      h('div', { class: 'dato' }, h('span', {}, 'Descuento'), h('span', {}, r.desc + '%' + (r.desc !== r.auto ? ' (manual; volumen daría ' + r.auto + '%)' : ''))),
      r.envio ? h('div', { class: 'dato' }, h('span', {}, 'Envío por cadete'), h('span', {}, pesos(r.envio))) : null,
      h('div', { class: 'dato' }, h('span', {}, h('b', {}, 'Total')), h('span', {}, h('b', {}, pesos(r.total)))),
      h('pre', {}, txt),
      h('div', { class: 'row acciones-cot' },
        h('button', { class: 'sec', onclick: async () => { try { await navigator.clipboard.writeText(txt); toast('Copiado'); } catch (_) { toast('No pude copiar'); } } }, 'Copiar texto'),
        h('button', { class: 'sec', onclick: () => { if (!r.lineas.length) return toast('Agregá al menos un producto'); descargarPdfCot(e, { ...C, fecha: hoy() }); } }, ico('download', 16), ' Descargar PDF'),
        db && !e.no_contactar && h('button', { class: 'sec', onclick: ev => copiarLinkCotizacion(e, C, r, ev.currentTarget) }, 'Copiar link del PDF')),
      db && typeof hayWA === 'function' && hayWA(e) && !e.no_contactar && !e.sin_whatsapp && h('div', { class: 'row acciones-cot' },
        h('button', { class: 'ok', onclick: ev => mandarCotizacionWA(e, C, r, ev.currentTarget) }, ico('message', 18), ' Mandar PDF por WhatsApp')),
      h('div', { class: 'row acciones-cot' },
        h('button', { onclick: ev => {
          if (!r.lineas.length) return toast('Agregá al menos un producto');
          if (ev.currentTarget.disabled) return; ev.currentTarget.disabled = true;
          registrarCotizacion(e, C, r);
          toast('Cotización guardada'); location.hash = '#/empresa/' + e.id; } }, 'Guardar cotización'),
        h('button', { class: 'ok', onclick: () => registrarVenta(e, C, r) }, 'Registrar venta'),
        db && typeof ventaConLink === 'function' && !e.no_contactar && h('button', { class: 'ok', onclick: ev => ventaConLink(e, C, r, ev.currentTarget) }, ico('link', 18), ' Venta + link de Mercado Pago'))));
  }
  app.append(h('h3', {}, 'Productos'), h('div', { class: 'card' }, lineas, h('small', {}, 'Saunas Premium y XL sin stock: no aparecen.')),
    h('h3', {}, 'Condiciones'), h('div', { class: 'card' },
      h('label', {}, 'Descuento % (vacío = automático por volumen, tope 20%)'), descI,
      h('label', {}, 'Entrega'), selF(ENTREGAS, 'entrega'), h('label', {}, 'Forma de pago'), selF(PAGOS, 'pago'), notaI),
    h('h3', {}, 'Resultado'), res);
  pintarLineas(); pintar();
}
function registrarVenta(e, C, r, sinIr) {   // sinIr: la usa "Venta + link de Mercado Pago" (sigue con el cobro)
  if (!r.lineas.length) return toast('Agregá al menos un producto');
  const dir = prompt('Dirección de entrega (o "retiro"):', e.direccion || ''); if (dir === null) return;
  const ciudad = prompt('Ciudad:', e.localidad || e.departamento || ''); if (ciudad === null) return;
  const totalTxt = prompt('Total cobrado (pesos):', Math.round(r.total)); if (totalTxt === null) return;
  const limpio = String(totalTxt).replace(/[^\d.,]/g, ''), total = totalTxt.trim() ? +(/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(limpio) ? limpio.replace(/\./g, '').replace(',', '.') : limpio.replace(',', '.')) : r.total;   // acepta $3.950, 3950 o 3950,50
  if (!isFinite(total) || total <= 0) return toast('Total inválido');
  const costoProd = costoDe(C.items), envio = envioDe(C.entrega), costo = costoProd == null ? null : costoProd + envio;   // los $200 del cadete son costo, no ganancia
  const venta = { id: 'v' + Date.now(), empresa_id: e.id, fecha: hoy(), cliente: e.nombre, telefono: e.telefono || '', direccion: dir, ciudad,
    items: JSON.parse(JSON.stringify(C.items.filter(i => PROD[i.c] && i.q > 0))), total, pago: C.pago, entrega: C.entrega,
    costo, ganancia: costo == null ? null : total - costo, comprobante: '', estado: 'Falta pago' };
  S.ventas.push(venta); guardar();
  nota(e.id, 'nota', 'interno', 'Venta: ' + resumenItems(C.items) + ' — ' + pesos(total));
  if ((POR_ID.get(e.id) || e).etapa !== 'Ganado') moverEtapa(POR_ID.get(e.id), 'Ganado');
  if (sinIr) return venta;
  location.hash = '#/ventas';
}
const VENTAS_F = { estado: '', q: '' }, SLUG_VENTA = { todas: '', falta: 'Falta pago', enviar: 'Para enviar', enviado: 'Enviado', entregado: 'Entregado', cancelado: 'Cancelado' };
function vVentas(app, arg) {
  if (db && typeof refrescarVentas === 'function') refrescarVentas();   // trae pagos de MP y comisiones aplicados por la base
  app.append(volver('#/hoy', 'Hoy'), h('div', { class: 'row' }, h('h2', { class: 'sp' }, 'Ventas'), h('a', { class: 'btn sec', href: '#/mercadolibre' }, ico('cart', 18), ' Estado Mercado Libre')));
  const mes = hoy().slice(0, 7), act = S.ventas.filter(v => v.estado !== 'Cancelado');
  const delMes = act.filter(v => v.fecha.startsWith(mes)), gan = delMes.filter(v => v.ganancia != null);
  app.append(h('div', { class: 'kpis' }, kpi(pesos(delMes.reduce((a, v) => a + v.total, 0)), 'vendido este mes'), kpi(delMes.length, 'ventas este mes'),
    kpi(gan.length ? pesos(gan.reduce((a, v) => a + v.ganancia, 0)) : '—', 'ganancia del mes (ya descontadas comisiones)'),
    kpi(S.ventas.filter(v => v.estado === 'Falta pago').length, 'falta pago', S.ventas.some(v => v.estado === 'Falta pago') ? 'bad' : '', '#/ventas/falta')));
  // los números van DESPUÉS de la lista (8/12): en el celular la lista de ventas quedaba al fondo de todo
  const analisis = h('div', { id: 'ventas-numeros' });
  analisis.append(h('h2', {}, 'Números del negocio'), graficoVentas(act));
  if (typeof seccionGananciaProducto === 'function') seccionGananciaProducto(analisis);
  if (typeof seccionGastos === 'function') { seccionGastos(analisis); seccionCanalesVenta(analisis); seccionPronostico(analisis); }
  analisis.append(h('div', { class: 'row csv' }, h('button', { class: 'sec', onclick: exportarVentas }, 'Excel (CSV) — formato planilla del bot')));
  app.append(h('div', { class: 'row' }, h('a', { class: 'btn sec', href: '#/ventas', onclick: ev => { ev.preventDefault(); analisis.scrollIntoView({ behavior: 'smooth' }); } }, ico('chart', 18), ' Ver números del negocio')));
  if (!S.ventas.length) app.append(vacio('Todavía no hay ventas. Se registran desde la ficha del cliente → Cotizar.', 'cash', irA('#/contactos', 'Buscar un cliente para cotizar', false)));
  const tarjetaVenta = v => h('div', { class: 'card' },
    h('div', { class: 'row' }, h('div', { class: 'sp' }, h('b', {}, v.cliente), h('small', {}, [fmtF(v.fecha), v.ciudad, v.pago].filter(Boolean).join(' · '))), h('b', {}, pesos(v.total))),
    h('small', {}, resumenItems(v.items) + (typeof detalleGanancia === 'function' ? detalleGanancia(v) : v.ganancia != null ? ' · ganancia ' + pesos(v.ganancia) : '')),
    typeof cobroVenta === 'function' ? cobroVenta(v) : null,
    h('div', { class: 'row' }, h('select', { 'aria-label': 'Estado de la venta', onchange: ev => { const antes = v.estado; if (ev.target.value === 'Cancelado' && !confirm('¿Cancelar la venta de ' + v.cliente + ' por ' + pesos(v.total) + '? Vuelve el stock y deja de contar en los números.')) { ev.target.value = antes; return; } v.estado = ev.target.value; if (v.estado === 'Entregado' && !v.entregado_en) v.entregado_en = hoy(); guardar(); toast('Estado: ' + v.estado); if (typeof avisarEstadoVenta === 'function') avisarEstadoVenta(v, antes); ruta(); } }, ESTADOS_VENTA.map(x => h('option', { value: x, selected: x === v.estado }, x))),
      /^archivo:/.test(v.comprobante || '') ? null : h('input', { placeholder: 'O escribí el nº de comprobante', 'aria-label': 'Número de comprobante', value: v.comprobante || '', onchange: ev => { v.comprobante = ev.target.value; guardar(); } })),
    h('a', { href: '#/empresa/' + v.empresa_id }, 'Ver ficha'));
  // lista con filtro por estado y buscador (de a 30)
  if (S.ventas.length) {
    VENTAS_F.estado = arg && SLUG_VENTA[arg] !== undefined ? SLUG_VENTA[arg] : '';   // el filtro vive en la dirección (#/ventas/falta): al volver a Ventas arranca en Todas
    const lista = h('div'), cuenta = h('small', { class: 'vacio' });
    let cuantas = 30;
    const pintar = () => {
      const q = normNombre(VENTAS_F.q || '');
      const l = S.ventas.filter(v => (!VENTAS_F.estado || v.estado === VENTAS_F.estado) && (!q || normNombre([v.cliente, v.ciudad, v.telefono, resumenItems(v.items)].join(' ')).includes(q)))
        .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')) || (+b.id || 0) - (+a.id || 0));
      lista.replaceChildren(...l.slice(0, cuantas).map(tarjetaVenta),
        l.length > cuantas ? h('button', { class: 'sec', type: 'button', onclick: () => { cuantas += 30; pintar(); } }, 'Ver más (' + (l.length - cuantas) + ')') : '');
      if (!l.length) lista.append(vacio('No hay ventas con ese filtro.', 'search'));
      cuenta.textContent = l.length + (l.length === 1 ? ' venta' : ' ventas') + (VENTAS_F.estado || q ? ' con este filtro' : '') + ' · ' + pesos(l.filter(v => v.estado !== 'Cancelado').reduce((a, v) => a + (+v.total || 0), 0));
    };
    const chips = h('div', { class: 'chips-filtro', role: 'group', 'aria-label': 'Filtrar por estado' }, ['', ...ESTADOS_VENTA].map(est => {
      const n = est ? S.ventas.filter(v => v.estado === est).length : S.ventas.length;
      return h('button', { type: 'button', class: 'chip' + (VENTAS_F.estado === est ? ' activo' : ''), 'aria-pressed': String(VENTAS_F.estado === est), onclick: ev => {
        VENTAS_F.estado = est; const slug = Object.keys(SLUG_VENTA).find(k => SLUG_VENTA[k] === est); history.replaceState(null, '', '#/ventas' + (est ? '/' + slug : '')); rutaPrevia = location.hash;
        chips.querySelectorAll('.chip').forEach(c => { c.classList.toggle('activo', c === ev.currentTarget); c.setAttribute('aria-pressed', String(c === ev.currentTarget)); }); cuantas = 30; pintar(); } }, (est || 'Todas') + ' ' + n);
    }));
    const buscar = h('input', { type: 'search', placeholder: 'Buscar cliente, ciudad, teléfono o producto', 'aria-label': 'Buscar ventas', value: VENTAS_F.q, oninput: ev => { VENTAS_F.q = ev.target.value; cuantas = 30; clearTimeout(pintar.t); pintar.t = setTimeout(pintar, 150); } });
    app.append(h('h3', {}, 'Ventas'), chips, buscar, cuenta, lista); pintar();
  }
  if (typeof seccionPagosMP === 'function') seccionPagosMP(app);
  app.append(analisis);
}
/* Mejora 8: lo vendido mes a mes (últimos 12) y el ticket promedio. Sin canceladas. */
function graficoVentas(act) {
  const p2 = n => String(n).padStart(2, '0'), [a0, m0] = hoy().slice(0, 7).split('-').map(Number);
  const meses = Array.from({ length: 12 }, (_, i) => { const d = new Date(a0, m0 - 12 + i, 1); return d.getFullYear() + '-' + p2(d.getMonth() + 1); });
  const NOM = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const datos = meses.map(ym => { const l = act.filter(v => (v.fecha || '').startsWith(ym)), t = l.reduce((a, v) => a + (+v.total || 0), 0); return { ym, n: l.length, t }; });
  const max = Math.max(1, ...datos.map(d => d.t)), ult = datos[11], ant = datos[10];
  const en12 = datos.reduce((a, d) => a + d.n, 0), tot12 = datos.reduce((a, d) => a + d.t, 0);
  const ticket = (t, n) => n ? pesos(t / n) : '—';
  const dif = ant.t ? Math.round((ult.t - ant.t) / ant.t * 100) : null;
  const caja = h('div', { class: 'card graf-ventas' },
    h('div', { class: 'kpis' },
      kpi(ticket(ult.t, ult.n), 'ticket promedio del mes'),
      kpi(ticket(tot12, en12), 'ticket promedio 12 meses'),
      kpi(pesos(tot12), 'vendido en 12 meses'),
      kpi(dif == null ? '—' : (dif > 0 ? '+' : '') + dif + '%', 'vs. mes anterior', dif == null ? '' : dif >= 0 ? 'ok' : 'bad')),
    h('h3', {}, 'Vendido por mes'));
  if (!en12) { caja.append(h('p', { class: 'vacio' }, 'El gráfico aparece con la primera venta registrada.')); return caja; }
  caja.append(h('div', { class: 'barras', role: 'img', 'aria-label': 'Ventas de los últimos 12 meses: ' + datos.filter(d => d.n).map(d => NOM[+d.ym.slice(5) - 1] + ' ' + pesos(d.t)).join(', ') },
    ...datos.map((d, i) => h('div', { class: 'barra' + (i === 11 ? ' actual' : ''), title: NOM[+d.ym.slice(5) - 1] + ' ' + d.ym.slice(0, 4) + ': ' + pesos(d.t) + ' · ' + d.n + (d.n === 1 ? ' venta' : ' ventas') + (d.n ? ' · ticket ' + pesos(d.t / d.n) : '') },
      h('small', { class: 'monto' }, d.t ? (d.t >= 1e6 ? (d.t / 1e6).toFixed(1).replace('.', ',') + 'M' : Math.round(d.t / 1000) + 'k') : ''),
      h('div', { class: 'relleno', style: 'height:' + Math.max(d.t ? 4 : 0, Math.round(d.t / max * 100)) + '%' }),
      h('small', { class: 'mes' }, NOM[+d.ym.slice(5) - 1])))));
  caja.append(h('small', {}, 'Montos en pesos, sin ventas canceladas. Tocá o pasá el mouse por una barra para ver el detalle.'));
  return caja;
}
function exportarVentas() {
  const cols = ['Fecha', 'Cliente', 'Teléfono', 'Dirección', 'Ciudad', 'Productos', 'Cantidad', 'Total cobrado', 'Forma de pago', 'Forma de entrega', 'Costo', 'Ganancia', 'Comprobante', 'Estado'];
  const esc = x => { let t = String(x ?? ''); if (typeof x === 'string' && /^(=|@|\t|\r|[+-](?![\d\s]))/.test(t)) t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; };   // el apóstrofe evita que Excel ejecute fórmulas
  const filas = S.ventas.map(v => [fmtF(v.fecha), v.cliente, v.telefono, v.direccion, v.ciudad, resumenItems(v.items), v.items.reduce((a, i) => a + i.q, 0), Math.round(v.total), v.pago, v.entrega,
    v.costo == null ? '' : Math.round(v.costo), v.ganancia == null ? '' : Math.round(v.ganancia), v.comprobante, v.estado].map(esc).join(','));
  h('a', { href: URL.createObjectURL(new Blob(['﻿' + [cols.join(',')].concat(filas).join('\n')], { type: 'text/csv' })), download: 'ventas-recover.csv' }).click();
}

/* ---- tareas / calendario ---- */
function vTareas(app, arg) {
  const pend = S.tareas.filter(t => !t.hecha).sort((a, b) => (a.vence || '9').localeCompare(b.vence || '9') || (a.hora || '').localeCompare(b.hora || ''));
  app.append(h('div', { class: 'row' }, h('h2', { class: 'sp' }, 'Agenda'),
    h('a', { class: 'btn ' + (arg ? 'sec' : ''), href: '#/tareas' }, 'Lista'), h('a', { class: 'btn ' + (arg ? '' : 'sec'), href: '#/tareas/' + hoy().slice(0, 7) }, 'Mes')));
  if (arg) return vMes(app, arg, pend);
  if (!pend.length) app.append(vacio('Sin tareas pendientes. Las que agendes desde una ficha aparecen acá.', 'calendar', irA('#/claudio', 'Ver qué propone Claudio')));
  let ult = null;
  pend.forEach(t => { const g = !t.vence ? 'Sin fecha' : t.vence < hoy() ? 'Vencidas' : t.vence === hoy() ? 'Hoy' : fmtF(t.vence);
    if (g !== ult) { app.append(h('h3', {}, g)); ult = g; } app.append(tareaFila(t)); });
  const hechas = S.tareas.filter(t => t.hecha).length;
  if (hechas) app.append(h('p', { class: 'vacio' }, hechas + ' tareas hechas'));
}
function vMes(app, arg, pend) {
  const [ym, diaSel] = arg.split('-').length === 3 ? [arg.slice(0, 7), arg] : [arg, null];
  const [a, m] = ym.split('-').map(Number), p = n => String(n).padStart(2, '0');
  const mov = d => { const x = new Date(a, m - 1 + d, 1); return x.getFullYear() + '-' + p(x.getMonth() + 1); };
  const nombre = new Date(a, m - 1, 1).toLocaleDateString('es-UY', { month: 'long', year: 'numeric' });
  const porDia = {}; pend.forEach(t => { if (t.vence && t.vence.startsWith(ym)) (porDia[t.vence] = porDia[t.vence] || []).push(t); });
  S.ventas.forEach(v => { if (v.fecha.startsWith(ym)) (porDia['v' + v.fecha] = porDia['v' + v.fecha] || []).push(v); });
  app.append(h('div', { class: 'row' }, h('a', { class: 'btn sec', href: '#/tareas/' + mov(-1), 'aria-label': 'Mes anterior' }, '‹'), h('b', { class: 'sp', style: 'text-align:center' }, nombre), h('a', { class: 'btn sec', href: '#/tareas/' + mov(1), 'aria-label': 'Mes siguiente' }, '›')));
  const grid = h('div', { class: 'mes' }, ['L', 'M', 'X', 'J', 'V', 'S', 'D'].map(d => h('small', {}, d)));
  const off = (new Date(a, m - 1, 1).getDay() + 6) % 7, nd = new Date(a, m, 0).getDate();
  for (let i = 0; i < off; i++) grid.append(h('span'));
  for (let d = 1; d <= nd; d++) {
    const f = `${ym}-${p(d)}`, n = (porDia[f] || []).length, v = (porDia['v' + f] || []).length;
    grid.append(h('a', { href: '#/tareas/' + f, class: 'dia' + (f === hoy() ? ' hoy' : '') + (f === diaSel ? ' sel' : '') + (n && f < hoy() ? ' venc' : '') },
      h('b', {}, d), n ? h('small', {}, n + ' tar.') : null, v ? h('small', { class: 'vta' }, v + ' vta.') : null));
  }
  app.append(grid);
  if (diaSel) {
    app.append(h('h3', {}, fmtF(diaSel)));
    const l = porDia[diaSel] || [], vs = porDia['v' + diaSel] || [];
    if (!l.length && !vs.length) app.append(h('p', { class: 'vacio' }, 'Nada ese día'));
    l.forEach(t => app.append(tareaFila(t)));
    vs.forEach(v => app.append(h('div', { class: 'card' }, h('b', {}, 'Venta: ' + v.cliente), h('small', {}, resumenItems(v.items) + ' — ' + pesos(v.total) + ' · ' + v.estado))));
  }
}

/* ---- más ---- */
/* Más → Mi cuenta (8/12): cada uno pone o cambia SU contraseña desde su propia sesión (nadie la escribe por otro).
   Si Supabase pide confirmar que sos vos (sesión vieja), manda un código al mail y se completa acá mismo. */
function seccionCuenta(app) {
  if (!db) return;
  const quien = h('small', {}, 'Cargando tu cuenta…'), aviso = h('div', { role: 'status', 'aria-live': 'polite' });
  const usuario = h('input', { type: 'email', name: 'username', autocomplete: 'username', hidden: true, readonly: true });   // para que el celular guarde la clave junto a tu mail
  const c1 = h('input', { type: 'password', name: 'new-password', autocomplete: 'new-password', placeholder: 'Nueva contraseña (mínimo 8)', 'aria-label': 'Nueva contraseña', minlength: 6 });
  const c2 = h('input', { type: 'password', name: 'confirm-password', autocomplete: 'new-password', placeholder: 'Repetila', 'aria-label': 'Repetir la contraseña', minlength: 6 });
  const ver = h('button', { type: 'button', class: 'sec mini', onclick: () => { const t = c1.type === 'password' ? 'text' : 'password'; c1.type = c2.type = t; ver.textContent = t === 'text' ? 'Ocultar' : 'Mostrar'; } }, 'Mostrar');
  const guardarB = h('button', { type: 'submit' }, ico('check', 18), ' Guardar mi contraseña');
  const codigo = h('input', { inputmode: 'numeric', autocomplete: 'one-time-code', placeholder: 'Código que te llegó al mail', 'aria-label': 'Código del mail', hidden: true });
  const mostrar = (t, tono = 'info') => aviso.replaceChildren(t ? h('div', { class: 'banner ' + tono }, h('div', {}, t)) : '');
  const traducir = m => /reauth|nonce/i.test(m) ? null
    : /same|different from the old|igual/i.test(m) ? 'Esa ya es tu contraseña actual: elegí otra.'
    : /at least|characters|weak|short|pwned|leaked/i.test(m) ? 'Supabase no la aceptó por corta o muy fácil. Usá al menos 8 caracteres, con letras y números.'
    : /network|fetch/i.test(m) ? 'Sin conexión. Probá de nuevo en un rato.' : 'No se pudo guardar: ' + m;
  db.auth.getSession().then(({ data }) => { const mail = data && data.session && data.session.user.email; quien.textContent = mail ? 'Entraste como ' + mail : 'Sin sesión'; usuario.value = mail || ''; });
  const form = h('form', { class: 'cuenta-form', novalidate: true, onsubmit: async ev => {
    ev.preventDefault(); mostrar('');
    const p = c1.value;
    if (p.length < 6) { c1.focus(); return mostrar('Tiene que tener al menos 6 caracteres (mejor 8 o más).', 'warn'); }
    if (p !== c2.value) { c2.focus(); return mostrar('Las dos no coinciden. Escribila igual en los dos campos.', 'warn'); }
    guardarB.disabled = true;
    try {
      const nonce = codigo.hidden ? undefined : codigo.value.trim();
      const { error } = await db.auth.updateUser(nonce ? { password: p, nonce } : { password: p });
      if (error) {
        const t = traducir(error.message || '');
        if (t === null) {   // Supabase pide confirmar con un código por mail
          const r = await db.auth.reauthenticate();
          if (r.error) return mostrar(traducir(r.error.message || '') || 'No pude mandar el código: ' + r.error.message, 'bad');
          codigo.hidden = false; codigo.focus();
          return mostrar('Por seguridad, Supabase pide confirmar que sos vos: te mandé un código a tu mail. Escribilo abajo y tocá Guardar de nuevo.', 'warn');
        }
        return mostrar(t, 'bad');
      }
      c1.value = c2.value = codigo.value = ''; codigo.hidden = true;
      mostrar('Listo: desde ahora podés entrar con tu mail y esta contraseña. Si el celular te ofrece guardarla, aceptá y no la vas a tener que escribir.', 'ok');
      toast('Contraseña guardada');
    } catch (e) { mostrar(traducir(String(e.message || e)) || String(e), 'bad'); }
    finally { guardarB.disabled = false; }
  } }, usuario, c1, c2, codigo, h('div', { class: 'row' }, guardarB, ver));
  app.append(h('h2', {}, 'Mi cuenta'), h('div', { class: 'card' }, quien,
    h('p', {}, 'Poné o cambiá tu contraseña. La escribís vos y queda solo en tu cuenta (cada usuario pone la suya desde su sesión). Igual podés seguir entrando con el link al mail.'),
    form, aviso));
}
function vMas(app) {
  seccionCuenta(app);
  const tc = h('input',{ type: 'number', placeholder: 'ej: 40', value: S.config.tc || '', onchange: ev => { S.config.tc = +ev.target.value || null; guardar(); toast('Tipo de cambio guardado'); } });
  app.append(h('h2', {}, 'Ventas'), h('div', { class: 'card' }, h('div', { class: 'row' }, h('a', { class: 'btn', href: '#/ventas' }, 'Ver ventas (' + S.ventas.length + ')'), h('a', { class: 'btn sec', href: '#/mercadolibre' }, ico('cart', 18), ' Mercado Libre (' + S.ventas.filter(v => /^o:/.test(String(v.externo_id || '')) || v.pago === 'Mercado Libre').length + ')')),
    h('label', {}, 'Tipo de cambio USD → pesos (para el costo de los saunas; se actualiza solo cada día)'), tc));
  if (typeof seccionAvisosVenta === 'function') seccionAvisosVenta(app);   // 30/12: venta cargada → WhatsApp a Joaquín y Gabo
  if (typeof seccionStock === 'function') seccionStock(app);
  if (typeof seccionStockLocal === 'function') seccionStockLocal(app);
  if (typeof seccionRapidas === 'function') seccionRapidas(app);
  app.append(h('h2', {}, 'Asistente'), h('div', { class: 'card' }, h('p', {}, h('b', {}, CL().nombre), ' es el asistente fijo del CRM: audita todo lo que entra por WhatsApp, Instagram, Facebook, Mail y Mercado Libre, te avisa por Telegram qué es cada cosa (venta, pregunta, quiere comprar, reclamo o mensaje), qué hacer, y te deja una respuesta sugerida. No manda nada solo.')));
  if (window.Notification) {
    const est = h('small', {}, 'Estado: ' + ({ granted: 'activados', denied: 'bloqueados en el navegador', default: 'sin activar' }[Notification.permission] || ''));
    app.append(h('h2', {}, 'Avisos'), h('div', { class: 'card' }, h('p', {}, 'Un aviso del sistema cuando llega un mensaje nuevo y no tenés la app a la vista. Funciona con la app abierta y también cerrada, en los dispositivos donde los actives.'),
      h('button', { class: 'sec', onclick: async () => { const r = await Notification.requestPermission(); toast(r === 'granted' ? 'Avisos activados' : 'No se activaron los avisos'); if (r === 'granted') await suscribirPush(true); ruta(); } }, 'Activar avisos de mensajes nuevos'), est,
      h('small', {}, 'Con la app cerrada: ' + (S.pushOk === true ? 'activado en este dispositivo ✅' : S.pushOk === false ? 'no se pudo activar' : 'se activa junto con los avisos'))));
  }
  app.append(h('h2', {}, 'Informe de migración'), h('div', { class: 'card' }, h('pre', {}, seed.informe)));
  app.append(h('h2', {}, 'Registro de actividad'), h('div', { class: 'card' }, S.auditoria.length ? S.auditoria.slice(-25).reverse().map(a => h('div', {}, h('small', {}, a.cuando + ' · ' + a.accion + ' #' + a.id + ' · ' + a.cambios.join(', ')))) : h('small', {}, 'Todavía no hiciste cambios.')));
  if (db) return app.append(h('h2', {}, 'Datos'), h('div', { class: 'card' }, h('p', {}, 'Conectado a la base (Supabase): lo que cambiás se ve en la PC y en el celular.'), h('p', {}, h('small', {}, 'Este dispositivo guarda una copia de los datos para abrir al instante y verlos sin señal. Se borra al cerrar sesión.')), h('button', { class: 'sec', onclick: async () => { if (!confirm('¿Cerrar sesión en este dispositivo? Vas a tener que volver a entrar con tu mail.')) return; SOLO_FOTO = false; FOTO_USUARIO = null; await borrarFoto(); await db.auth.signOut(); location.reload(); } }, ico('logout', 18), ' Cerrar sesión')));
  app.append(h('h2', {}, 'Datos'), h('div', { class: 'card' }, h('p', {}, 'Modo local: tus cambios se guardan solo en este navegador. Para usarlo desde el celular y con ayudante hay que conectar la base (Supabase).'),
    h('button', { class: 'bad', onclick: () => { if (confirm('Esto borra TUS cambios locales y vuelve a los datos migrados. ¿Seguro?')) { localStorage.removeItem(KEY); location.reload(); } } }, 'Borrar mis cambios locales')));
}

/* ---------- tiempo real: los mensajes nuevos aparecen solos, sin recargar ---------- */
let refrescando = false, repetir = false, hayNuevoSinPintar = false;
const fechaCorta = v => v && String(v).replace('T', ' ').slice(0, 16);
const escribiendo = () => {
  const a = document.activeElement;
  if (a && a.tagName === 'INPUT' && a.type !== 'checkbox' && (a.value || '').trim() && a.dataset.editado) return true;
  if (a && a.tagName === 'TEXTAREA' && (a.value || '').trim() && a.dataset.editado) return true;
  if (/^#\/cotizar/.test(location.hash)) return true;
  if (document.querySelector('[data-esperando]')) return true;                               // hay un envío en cuenta regresiva                                       // la cotización armada vive solo en pantalla
  return [...document.querySelectorAll('textarea')].some(t => (t.value || '').trim() && t.dataset.editado);   // solo cuenta si lo tocaste (los borradores de la IA no frenan el refresco)       // borrador escrito aunque el foco esté en un botón o selector
};
/* Ponerse al día: antes bajaba TODOS los mensajes cada vez (con 3.000 mensajes, ~400 KB y una trabada en cada foco o mensaje nuevo).
   Ahora baja solo los que tienen id mayor al último que ya hay; la lista completa (para ver borrados o cambios) cada 10 minutos
   o cuando la base avisa que se editó o borró un mensaje. */
let ULT_COMPLETO = 0, PEDIR_COMPLETO = false;
async function traerDesde(tabla, cols, desdeId) {
  const out = [];
  for (let d = 0; ; d += 1000) { const { data, error } = await db.from(tabla).select(cols).gt('id', desdeId).order('id').range(d, d + 999); if (error) throw new Error(tabla + ': ' + error.message); out.push(...data); if (data.length < 1000) return out; }
}
async function refrescarMensajes(completo) {
  if (!db || SOLO_FOTO) return;   // con la copia del celular en pantalla, lo fresco llega todo junto (aplicarFresco)
  if (completo === true) PEDIR_COMPLETO = true;
  if (refrescando) { repetir = true; return; }
  refrescando = true;
  try {
    const maxId = S.mensajes.reduce((mx, m) => typeof m.id === 'number' && m.id > mx ? m.id : mx, 0);
    const total = PEDIR_COMPLETO || !maxId || Date.now() - ULT_COMPLETO > 10 * 60e3; PEDIR_COMPLETO = false;
    const [msgs, sinAsignar] = await Promise.all([traerMsgs(c => total ? traerTodo('mensajes', c) : traerDesde('mensajes', c, maxId)), traerTodo('mensajes_sin_asignar', '*', 'id').then(l => l.filter(x => !x.descartado)).catch(() => null)]);
    if (total) ULT_COMPLETO = Date.now();
    const conocidos = new Set(S.mensajes.map(m => String(m.id)));
    const nuevos = msgs.filter(m => !conocidos.has(String(m.id)));
    const previoEmp = new Map(S.mensajes.map(m => [m.id, m.empresa_id]));
    const movidos = msgs.some(m => previoEmp.has(m.id) && previoEmp.get(m.id) !== m.empresa_id);   // se unieron fichas (Duplicados o el webhook)
    if (movidos || nuevos.some(m => m.empresa_id && !POR_ID.has(m.empresa_id))) {      // llegó alguien que todavía no estaba en la lista, o se unieron fichas
      const emp = await traerTodo('empresas', EMP_COLS);
      seed.empresas = emp.map(e => sinNulos({ ...e, primer_contacto: fechaCorta(e.primer_contacto), ultimo_contacto: fechaCorta(e.ultimo_contacto) }));
      for (const [id, fila] of PEND_EMP) { const e = seed.empresas.find(x => x.id === id); if (e) Object.assign(e, fila); }   // lo tuyo que todavía no subió no se pierde
      armar();
    }
    const deBase = msgs.map(m => ({ ...m, fecha: fechaCorta(m.fecha) }));
    const locales = S.mensajes.filter(m => typeof m.id !== 'number' && !deBase.some(d => d.empresa_id === m.empresa_id && d.direccion === m.direccion && (d.resumen || '') === (m.resumen || '')));
    const cambioSin = sinAsignar && JSON.stringify(sinAsignar) !== JSON.stringify(S.sinAsignar);
    const enBase = new Set(deBase.map(d => d.id)), previo = new Map(S.mensajes.map(m => [m.id, m]));
    const borrados = total && S.mensajes.some(m => typeof m.id === 'number' && !enBase.has(m.id));
    // mensaje que ya estaba pero cambió en la base (lo pasaron a otra ficha al unir duplicados, se editó): hay que tomar el de la base.
    // Antes se marcaba como "visto" pero quedaba el viejo en pantalla, y al guardar cualquier cosa se intentaba subir el viejo encima.
    const cambiados = deBase.some(d => { const o = previo.get(d.id); return o && JSON.stringify(aFila('mensajes', o)) !== JSON.stringify(aFila('mensajes', d)); });
    deBase.forEach(m => VISTO.mensajes.set(String(m.id), JSON.stringify(aFila('mensajes', m))));
    if (!nuevos.length && !cambioSin && !borrados && !cambiados) return;
    S.mensajes = (total ? deBase : S.mensajes.filter(m => typeof m.id === 'number' && !enBase.has(m.id)).concat(deBase)).concat(locales); if (sinAsignar) S.sinAsignar = sinAsignar;
    if (borrados || cambiados) DATOS_VER++;
    const entrantes = nuevos.filter(m => m.direccion === 'in');
    if (entrantes.length) {
      const e = POR_ID.get(entrantes[entrantes.length - 1].empresa_id), quien = e ? e.nombre : 'un cliente';
      toast('Mensaje nuevo' + (e ? ' de ' + e.nombre : ''));
      // aviso del sistema solo si no estás mirando la app (hay que activarlo antes en Más → Avisos)
      try { if (document.hidden && window.Notification && Notification.permission === 'granted') new Notification('Recover CRM', { body: 'Mensaje nuevo de ' + quien, icon: 'icon-192.png', tag: 'mensaje-nuevo' }); } catch (_) {}
    }
    if (escribiendo()) { hayNuevoSinPintar = true; avisoNuevos(entrantes); return; }   // no te piso lo que estás escribiendo: aviso fijo con Actualizar
    if (/^#\/(prospeccion|meta|instagram|contactos|sombra)/.test(location.hash)) { marcarMenu((location.hash.split('/')[1] || 'hoy')); return; }   // vistas que no muestran mensajes: no se recargan (perdían la vista previa, la página o pedían métricas de nuevo)
    const y = window.scrollY; ruta(); window.scrollTo(0, y);
  } catch (err) { console.error('tiempo real', err); }
  finally { refrescando = false; if (repetir) { repetir = false; refrescarMensajes(); } }
}
/* aviso fijo "Mensajes nuevos · Actualizar": aparece cuando llega algo mientras escribís; actualizar conserva lo que tenías escrito */
let cuentaNuevos = 0, quienesNuevos = [];
function avisoNuevos(entrantes) {
  let el = document.getElementById('aviso-nuevos');
  if (!entrantes) { cuentaNuevos = 0; quienesNuevos = []; if (el) el.remove(); return; }
  cuentaNuevos += entrantes.length || 0;
  entrantes.forEach(m => { const e = POR_ID.get(m.empresa_id), n0 = e ? e.nombre : 'un cliente', n = n0.length > 26 ? n0.slice(0, 24).trim() + '…' : n0; if (!quienesNuevos.includes(n)) quienesNuevos.push(n); });   // nombres larguísimos se acortan: el aviso no tapa media pantalla
  if (!cuentaNuevos) { if (!el) cuentaNuevos = 0; else return; }
  const texto = (cuentaNuevos === 1 ? '1 mensaje nuevo' : cuentaNuevos ? cuentaNuevos + ' mensajes nuevos' : 'Hay cambios') + (quienesNuevos.length ? ' de ' + quienesNuevos.slice(0, 2).join(', ') + (quienesNuevos.length > 2 ? ' y ' + (quienesNuevos.length - 2) + ' más' : '') : '');
  const nuevo = h('div', { id: 'aviso-nuevos', role: 'status', 'aria-live': 'polite' }, ico('inbox', 18), h('span', { class: 'sp' }, texto),
    h('button', { type: 'button', onclick: actualizarConBorradores }, 'Actualizar'),
    h('button', { type: 'button', class: 'sec cerrar', 'aria-label': 'Cerrar aviso', onclick: () => avisoNuevos(null) }, '×'));
  if (el) el.replaceWith(nuevo); else document.body.append(nuevo);
}
function actualizarConBorradores() {
  const guardados = {};
  document.querySelectorAll('textarea[data-clave]').forEach(t => { if (t.dataset.editado && t.value.trim()) guardados[t.dataset.clave] = t.value; });
  const foco = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.clave : null;
  hayNuevoSinPintar = false; avisoNuevos(null);
  const y = window.scrollY; ruta(); window.scrollTo(0, y);
  document.querySelectorAll('textarea[data-clave]').forEach(t => { if (guardados[t.dataset.clave] != null) { t.value = guardados[t.dataset.clave]; t.dataset.editado = '1'; t._ajustar && t._ajustar(); if (t.dataset.clave === foco) t.focus(); } });   // la caja del chat vuelve a tomar el alto del texto
}
function activarTiempoReal() {
  let t = null;
  const pedir = completo => { clearTimeout(t); if (completo === true) PEDIR_COMPLETO = true; t = setTimeout(refrescarMensajes, 400); };
  db.channel('mensajes-en-vivo')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'mensajes' }, p => pedir(!!p && p.eventType !== 'INSERT'))   // editado o borrado: lista completa
    .on('postgres_changes', { event: '*', schema: 'public', table: 'mensajes_sin_asignar' }, pedir)
    .subscribe();
  // Red de seguridad: si se corta la conexión en vivo (celular dormido, wifi), al volver o cada 30 s se pone al día.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pedir(); });
  window.addEventListener('online', pedir); window.addEventListener('focus', pedir);
  window.addEventListener('online', reintentarPendientes); window.addEventListener('focus', reintentarPendientes);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reintentarPendientes(); else guardarPendientes(); });
  window.addEventListener('pagehide', guardarPendientes);
  setInterval(async () => {                         // chequeo barato: solo mira el último id; si cambió, recién ahí trae todo
    if (document.hidden || refrescando) return;
    const { data } = await db.from('mensajes').select('id').order('id', { ascending: false }).limit(1);
    const ult = Math.max(0, ...S.mensajes.map(m => typeof m.id === 'number' ? m.id : 0));
    if (data && data[0] && data[0].id > ult) refrescarMensajes();
  }, 30000);
  window.addEventListener('hashchange', () => { hayNuevoSinPintar = false; avisoNuevos(null); });
  document.addEventListener('input', ev => { if (ev.target && /^(TEXTAREA|INPUT)$/.test(ev.target.tagName)) ev.target.dataset.editado = '1'; }, true);
  document.addEventListener('focusout', () => setTimeout(() => {                 // al salir del texto, pinto lo que llegó mientras escribías
    if (hayNuevoSinPintar && !escribiendo()) actualizarConBorradores();
  }, 300), true);
}

/* ---------- avisos push (app cerrada) ---------- */
const b64aBytes = t => { const p = '='.repeat((4 - t.length % 4) % 4), r = atob((t + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, c => c.charCodeAt(0)); };
async function suscribirPush(avisar) {
  try {
    if (!db || !CFG.vapid || !('serviceWorker' in navigator) || !('PushManager' in window)) { S.pushOk = false; if (avisar) toast('Este navegador no soporta avisos con la app cerrada (en iPhone hay que instalar la app en el inicio)'); return false; }
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('el service worker no respondió; recargá la app y probá de nuevo')), 8000))]);
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64aBytes(CFG.vapid) });
    const j = sub.toJSON();
    const { error } = await db.from('push_suscripciones').upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, dispositivo: (navigator.userAgent || '').slice(0, 120) }, { onConflict: 'endpoint' });
    if (error) throw error;
    S.pushOk = true; if (avisar) toast('Avisos con la app cerrada activados'); return true;
  } catch (e) { console.error('push', e); S.pushOk = false; if (avisar) toast('No se pudo activar: ' + (e.message || e)); return false; }
}

/* ---------- arranque ---------- */
async function tokenSesion() {            // token de la sesión actual; si venció, avisa claro en vez de romper
  const { data } = await db.auth.getSession();
  if (!data || !data.session) throw new Error('Tu sesión venció. Recargá la página e iniciá sesión de nuevo.');
  return data.session.access_token;
}
let rutasListas = false, tiempoRealListo = false, FOTO_SIN_SENAL = false, cargandoFresco = false, recuperadosFoto = 0, reintentoFoto = null;
function empezarRutas() { if (!rutasListas) { rutasListas = true; window.addEventListener('hashchange', ruta); } ruta(); }
const fechaDeMs = ms => { const d = new Date(ms), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
// abrir con la copia del celular: se ve al instante; lo fresco llega en cargarFresco
function mostrarFoto(f) {
  usarFoto(f);
  recuperadosFoto = restaurarPendientes(); pendientesListos = true;   // lo que quedó sin subir la vez pasada (ya figura en la copia: no se duplica)
  SOLO_FOTO = true; capturarFotoBase();
  armar();
  $('#sub').textContent = EMP.length.toLocaleString('es-UY') + ' empresas';
  empezarRutas();
  setTimeout(() => { if (SOLO_FOTO && !FOTO_SIN_SENAL) avisoFoto('actualizando'); }, 1500);   // solo si tarda: con buena señal ni se ve
}
// aviso arriba: "Actualizando…" (chico) o "Sin señal · lo guardado de hoy 21:40" con Reintentar
function avisoFoto(estado) {
  const viejo = document.getElementById('aviso-foto'); if (viejo) viejo.remove();
  if (!estado) return;
  const el = estado === 'actualizando'
    ? h('div', { id: 'aviso-foto', class: 'chico', role: 'status', 'aria-live': 'polite' }, h('span', { class: 'sp' }, 'Actualizando los datos…'))
    : h('div', { id: 'aviso-foto', class: 'sin-senal', role: 'status', 'aria-live': 'polite' }, ico('clock', 18),
      h('span', { class: 'sp' }, h('b', {}, 'Sin señal'), ': ves los datos de ' + cuandoLargo(fechaDeMs(FOTO_FRESCA)) + '.', h('small', {}, 'Lo que cambies queda acá y se sube solo.')),
      h('span', { class: 'botones' }, h('button', { type: 'button', onclick: ev => { ev.currentTarget.textContent = 'Probando…'; reintentarFoto(); } }, 'Reintentar'),
        h('button', { type: 'button', class: 'sec cerrar', 'aria-label': 'Cerrar aviso', onclick: () => avisoFoto(null) }, '×')));
  document.body.append(el);
}
// sin señal con la copia en pantalla: se sigue usando y se reintenta solo (al volver la señal, al volver a la app y cada 20 s)
function sinSenalConFoto() {
  FOTO_SIN_SENAL = true; avisoFoto('sin-senal');
  if (reintentoFoto) return;
  reintentoFoto = setInterval(() => { if (!SOLO_FOTO) { clearInterval(reintentoFoto); return; } if (!document.hidden) reintentarFoto(); }, 20000);
  window.addEventListener('online', () => reintentarFoto());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) reintentarFoto(); });
}
let reintentandoFoto = false;
async function reintentarFoto() {
  if (!SOLO_FOTO || reintentandoFoto || cargandoFresco) return;
  reintentandoFoto = true;
  try {
    const r = await db.auth.getSession().catch(error => ({ data: {}, error }));
    const s = r.data && r.data.session;
    if (!s) {
      if (esSinRed(r.error && r.error.message)) { if (FOTO_SIN_SENAL) avisoFoto('sin-senal'); return; }   // sigue sin señal
      SOLO_FOTO = false; FOTO_USUARIO = null; await borrarFoto(); return location.reload();
    }
    if (s.user.id !== FOTO_USUARIO) { SOLO_FOTO = false; FOTO_USUARIO = null; await borrarFoto(); return location.reload(); }   // (sin usuario: al salir no se vuelve a guardar)
    await cargarFresco(s);
  } finally { reintentandoFoto = false; }
}
// los datos frescos de la base: si había copia en pantalla, la reemplazan sin perder lo que tocaste; si no, arranque normal
async function cargarFresco(session) {
  if (cargandoFresco) return; cargandoFresco = true;
  try {
    let d;
    try { d = await traerDeBase(); }
    catch (e) {
      if (esSinRed(e.message)) return SOLO_FOTO ? sinSenalConFoto() : pantallaSinRed();
      const conFoto = SOLO_FOTO; SOLO_FOTO = false; FOTO_USUARIO = conFoto ? null : FOTO_USUARIO;
      await borrarFoto();
      if (conFoto) return location.reload();   // la base no deja leer: la copia se borra y se abre de cero (ahí se ve el motivo)
      return pantallaLogin('No pude leer la base (' + e.message + '). ¿Tu mail está en la tabla "permitidos"?');
    }
    if (!d.empresas.length) { const conFoto = SOLO_FOTO; SOLO_FOTO = false; FOTO_USUARIO = null; await borrarFoto(); if (conFoto) return location.reload(); return pantallaLogin('Entraste como ' + session.user.email + ' pero no veo datos: o ese mail no está autorizado, o falta cargar db/datos/*.sql.'); }
    let recuperados;
    if (SOLO_FOTO) {
      const habia = recuperadosFoto; recuperadosFoto = 0;
      const n = aplicarFresco(d);
      avisoFoto(null);
      if (FOTO_SIN_SENAL) { FOTO_SIN_SENAL = false; toast('Volvió la señal: datos al día'); }
      if (escribiendo()) { hayNuevoSinPintar = true; avisoNuevos([]); }   // no te piso lo que estás escribiendo: aviso con Actualizar
      else { const y = window.scrollY; ruta(); window.scrollTo(0, y); }
      recuperados = habia;
      if (n) setTimeout(reintentarPendientes, 300);
    } else {
      armarDesdeBase(d);
      recuperados = restaurarPendientes(); pendientesListos = true;
      armar();
      empezarRutas();
      if (recuperados) setTimeout(reintentarPendientes, 800);
    }
    if (recuperados) setTimeout(() => toast(recuperados === 1 ? 'Había 1 cambio sin guardar de la última vez: se está guardando.' : 'Había ' + recuperados + ' cambios sin guardar de la última vez: se están guardando.'), 800);
    $('#sub').textContent = EMP.length.toLocaleString('es-UY') + ' empresas · ' + session.user.email;
    if (!tiempoRealListo) { tiempoRealListo = true; activarTiempoReal(); if (window.Notification && Notification.permission === 'granted') suscribirPush(false); }
    guardarFotoLuego();
  } finally { cargandoFresco = false; }
}
(async function () {
  // esperar a que se ejecuten TODOS los scripts (ui.js, secciones.js, …): si la sesión ya estaba en memoria, el arranque se adelantaba y fallaba con "esqueleto is not defined"
  if (document.readyState === 'loading') await new Promise(r => document.addEventListener('DOMContentLoaded', r, { once: true }));
  if (CFG.url && CFG.key && !window.supabase) {   // la librería no cargó (sin internet o bloqueada): no caer en modo local con datos viejos
    $('#app').replaceChildren(h('div', { class: 'banner bad', role: 'alert' }, h('div', {}, 'No pude cargar la librería de conexión. Revisá tu internet y recargá la página.'), h('button', { onclick: () => location.reload() }, 'Recargar')));
    return;
  }
  if (CFG.url && CFG.key && window.supabase) {
    db = window.supabase.createClient(CFG.url, CFG.key);
    // la sesión (puede tener que renovarse por la red) y la copia del celular, a la vez: la copia se ve sin esperar a la red
    const sesion = db.auth.getSession().then(r => ({ session: r.data && r.data.session, error: r.error }), error => ({ session: null, error }));
    let foto = await leerFoto();
    if (foto) {   // de quién es la sesión: casi siempre se sabe al instante (sin red); si tarda (hay que renovarla) se muestra igual
      const s0 = await conTope(sesion, 300);
      if (s0 && !(s0.session ? s0.session.user.id === foto.usuario : esSinRed(s0.error && s0.error.message))) { await borrarFoto(); foto = null; }   // otro usuario o sin sesión: la copia no se muestra
    }
    if (foto) mostrarFoto(foto);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') guardarFoto(); });   // al salir de la app queda la copia al día
    window.addEventListener('pagehide', () => guardarFoto());
    const { session, error } = await sesion;
    if (!session) {
      if (foto && esSinRed(error && error.message)) return sinSenalConFoto();   // la sesión vencida se renueva por la red: mientras, lo guardado
      if (foto) { SOLO_FOTO = false; FOTO_USUARIO = null; await borrarFoto(); return location.reload(); }   // sin sesión: se borra la copia y se abre de cero (no queda nada en pantalla)
      return pantallaLogin();
    }
    if (foto && foto.usuario !== session.user.id) { SOLO_FOTO = false; FOTO_USUARIO = null; await borrarFoto(); return location.reload(); }   // copia de otro usuario: no se muestra
    FOTO_USUARIO = session.user.id;
    return cargarFresco(session);
  }
  try { seed = await (await fetch('data/seed.json')).json(); }
  catch (e) { $('#app').textContent = 'No pude cargar data/seed.json. Corré build_seed.py (ver LEEME).'; return; }
  cargarLocal(); armar();
  $('#sub').textContent = EMP.length.toLocaleString('es-UY') + ' empresas · modo local';
  empezarRutas();
})();
