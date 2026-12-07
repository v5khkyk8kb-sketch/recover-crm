/* ---------- Rendimiento por rubro y por canal: dónde conviene prospectar ----------
   Solo lee lo que ya está en el CRM (etapas, mensajes y ventas). No manda nada.
   - Rubro: de los contactados, cuántos respondieron, cuántos avanzaron (catálogo u oferta en adelante), ganados y ventas.
   - Canal: por el canal del PRIMER mensaje que les mandamos, cuántos respondieron después (por cualquier canal).
   El período filtra por la fecha de ese primer mensaje (los contactos sin mensajes registrados solo cuentan en "Todo"). */
let rendPeriodo = '90', rendMin = 5;
const respondioEtapa = e => respondio(e);   // la de secciones.js (por etapa)
const pl = (n, uno, varios) => n + ' ' + (n === 1 ? uno : varios);
const AVANZO = ['Catálogo enviado', 'Oferta enviada', 'Cotización', 'Visita/Demo', 'Ganado'];

function datosRendimiento(desde) {
  const porEmp = new Map();                                     // empresa_id → { primerOut, canal, respondioDespues }
  const ms = todosMsgs().filter(m => m.empresa_id != null && m.fecha).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  for (const m of ms) {
    const d = dirEf(m); if (d === 'int') continue;
    let o = porEmp.get(m.empresa_id);
    if (!o) { if (d !== 'out') continue; o = { primerOut: String(m.fecha), canal: m.canal || 'otro', resp: false }; porEmp.set(m.empresa_id, o); continue; }
    if (d === 'in') o.resp = true;
  }
  const ventas = new Map();
  for (const v of S.ventas || []) if (v.estado !== 'Cancelado' && v.empresa_id != null && (!desde || String(v.fecha || '') >= desde)) {   // ventas del período elegido
    const x = ventas.get(v.empresa_id) || { n: 0, total: 0 }; x.n++; x.total += +v.total || 0; ventas.set(v.empresa_id, x);
  }
  return { porEmp, ventas };
}

function vRendimiento(app) {
  const dias = rendPeriodo === 'todo' ? null : +rendPeriodo, desde = dias ? sumar(hoy(), -dias) : null;
  const { porEmp, ventas } = datosRendimiento(desde);
  const respondio = e => respondioEtapa(e) || !!(porEmp.get(e.id) || {}).resp;   // también cuenta quien contestó y después quedó en Perdido
  const enPeriodo = e => { if (!desde) return true; const o = porEmp.get(e.id); return !!o && o.primerOut.slice(0, 10) >= desde; };
  const base = EMP.filter(e => contactado(e) && e.rubro !== 'Consumidor final' && !(e.etiquetas || []).includes('embajador') && enPeriodo(e));   // los compradores de Mercado Libre no son prospección

  const selP = h('select', { 'aria-label': 'Período', onchange: ev => { rendPeriodo = ev.target.value; ruta(); } },
    [['30', 'Últimos 30 días'], ['90', 'Últimos 90 días'], ['todo', 'Todo']].map(([k, n]) => h('option', { value: k, selected: k === rendPeriodo }, n)));
  const selM = h('select', { 'aria-label': 'Mínimo de contactados', onchange: ev => { rendMin = +ev.target.value; ruta(); } },
    [[1, 'Todos los rubros'], [5, '5 o más contactados'], [10, '10 o más'], [25, '25 o más']].map(([k, n]) => h('option', { value: k, selected: k === rendMin }, n)));

  const resp = base.filter(respondio), avz = base.filter(e => AVANZO.includes(e.etapa)), gan = base.filter(e => e.etapa === 'Ganado');
  const vendido = base.reduce((s, e) => s + ((ventas.get(e.id) || {}).total || 0), 0);
  const pct = (a, b) => b ? Math.round(a / b * 100) + '%' : '–';
  app.append(h('h2', {}, 'Rendimiento'),
    h('small', {}, 'Dónde rinde prospectar: por rubro y por el canal del primer mensaje. Solo lee lo que ya está en el CRM (sin compradores de Mercado Libre ni embajadores).'),
    h('div', { class: 'row', style: 'margin:10px 0' }, selP, selM),
    h('div', { class: 'kpis' }, kpi(base.length.toLocaleString('es-UY'), 'contactados'), kpi(pct(resp.length, base.length), 'respondieron (' + resp.length + ')'),
      kpi(pct(avz.length, base.length), 'avanzaron (' + avz.length + ')'), kpi(vendido ? pesos(vendido) : gan.length, vendido ? 'vendido (' + gan.length + ' ganados)' : 'ganados')));
  if (!base.length) return app.append(vacio(desde ? 'No hay contactos con primer mensaje en este período. Probá con "Todo".' : 'Todavía no hay contactos trabajados.', 'chart'));

  // ---- por rubro
  const por = {};
  for (const e of base) {
    const r = e.rubro || '(sin rubro)', o = por[r] || (por[r] = { c: 0, r: 0, a: 0, g: 0, v: 0 });
    o.c++; if (respondio(e)) o.r++; if (AVANZO.includes(e.etapa)) o.a++; if (e.etapa === 'Ganado') o.g++; o.v += (ventas.get(e.id) || {}).total || 0;
  }
  const filas = Object.entries(por).filter(([, o]) => o.c >= rendMin)
    .sort((a, b) => b[1].r / b[1].c - a[1].r / a[1].c || b[1].c - a[1].c);
  const maxR = Math.max(0.01, ...filas.map(([, o]) => o.r / o.c));
  app.append(h('h3', {}, 'Por rubro'));
  if (!filas.length) app.append(vacio('Ningún rubro llega al mínimo elegido en este período.', 'chart'));
  else app.append(h('div', { class: 'card rend' }, filas.map(([r, o]) => h('div', { class: 'rend-fila' },
    h('div', { class: 'row' }, h('b', { class: 'sp' }, r), h('span', { class: 'chip' }, pct(o.r, o.c) + ' resp.')),
    h('div', { class: 'tira' }, h('i', { class: o.r / o.c < 0.05 ? 'mal' : o.r / o.c < 0.12 ? 'ojo' : '', style: 'width:' + Math.round(o.r / o.c / maxR * 100) + '%' })),
    h('small', {}, [pl(o.c, 'contactado', 'contactados'), pl(o.r, 'respondió', 'respondieron'), pl(o.a, 'avanzó', 'avanzaron'), o.g ? pl(o.g, 'ganado', 'ganados') : null, o.v ? pesos(o.v) + ' vendido' : null].filter(Boolean).join(' · '))))));

  // ---- por canal del primer mensaje
  const pc = {};
  for (const e of base) { const o = porEmp.get(e.id); if (!o) continue; const k = o.canal, x = pc[k] || (pc[k] = { c: 0, r: 0, a: 0 }); x.c++; if (o.resp || respondio(e)) x.r++; if (AVANZO.includes(e.etapa)) x.a++; }
  const sinMsg = base.filter(e => !porEmp.has(e.id)).length;
  const canales = Object.entries(pc).sort((a, b) => b[1].c - a[1].c);
  app.append(h('h3', {}, 'Por canal del primer mensaje'));
  if (!canales.length) app.append(vacio('No hay mensajes enviados registrados para medir canales.', 'chart'));
  else app.append(h('div', { class: 'card rend' }, canales.map(([k, o]) => h('div', { class: 'rend-fila' },
    h('div', { class: 'row' }, h('b', { class: 'sp' }, icCanal(k), ' ', (CANALES[k] || [k])[0]), h('span', { class: 'chip' }, pct(o.r, o.c) + ' resp.')),
    h('div', { class: 'tira' }, h('i', { style: 'width:' + Math.round(o.r / Math.max(1, o.c) * 100) + '%' })),
    h('small', {}, [pl(o.c, 'contactado', 'contactados'), pl(o.r, 'respondió', 'respondieron'), pl(o.a, 'avanzó', 'avanzaron')].join(' · ')))),
    sinMsg ? h('small', { style: 'display:block;margin-top:8px' }, sinMsg + ' contactados no tienen mensajes registrados en el CRM (vienen de la planilla vieja): cuentan en rubros, no en canales.') : null));

  // ---- lectura rápida (solo con datos suficientes)
  const ok = filas.filter(([, o]) => o.c >= 10);
  if (ok.length >= 2) {
    const mejor = ok[0], peor = ok[ok.length - 1];
    app.append(h('div', { class: 'banner info' }, ico('sparkles', 18), h('div', {},
      'Mejor respuesta: ', h('b', {}, mejor[0]), ' (' + pct(mejor[1].r, mejor[1].c) + ' de ' + mejor[1].c + '). ',
      'Peor: ', h('b', {}, peor[0]), ' (' + pct(peor[1].r, peor[1].c) + ' de ' + peor[1].c + '). ',
      'Con menos de 30 contactados por rubro la diferencia puede ser casualidad.')));
  }
}
Object.assign(VISTAS, { rendimiento: vRendimiento });
