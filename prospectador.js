/* Prospectador (23/12, pedido de Joaquín: "una sección prospectador que tocando un botón se envíen los mails, los DMs y los WhatsApp
   a prospectos de clientes"). Decidido por Joaquín: mails automáticos (10 por toque, 30 por día, mismos textos y recontactos que la
   campaña); Instagram con el texto listo y el chat a un toque (Meta no deja que un programa mande el primer DM); WhatsApp para después.
   La lista y los envíos los arma claudio-auto (?modo=prospectos / ?modo=prospectar), así las reglas están en un solo lugar. */
async function llamarProspectador(modo, extra) {
  if (!db || !CFG.url) throw new Error('El CRM no está conectado a la base');
  const r = await fetch(CFG.url + '/functions/v1/claudio-auto?modo=' + modo + (extra || ''), { method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: CFG.key, Authorization: 'Bearer ' + await tokenSesion() }, body: '{}' });
  const j = await r.json().catch(() => ({ ok: false, error: 'Respuesta rara del servidor (' + r.status + ')' }));
  if (!j.ok) throw new Error(j.error || 'No respondió');
  return j;
}

async function vProspectador(app) {
  app.append(h('h2', {}, 'Prospectador'),
    h('small', { class: 'intro' }, 'Gimnasios y kinesiologías que nunca contactamos. Los mails salen con un toque; los DMs de Instagram quedan listos para mandar desde el celu.'));
  const caja = h('div', {}, h('p', { class: 'vacio' }, 'Buscando prospectos…')); app.append(caja);
  let d;
  try { d = await llamarProspectador('prospectos'); }
  catch (err) { return caja.replaceChildren(h('div', { class: 'banner bad', role: 'alert' }, 'No pude traer los prospectos: ' + err.message)); }
  if (!location.hash.startsWith('#/prospectador')) return;
  const m = d.mail, ig = d.instagram;

  // ----- mails: se mandan solos -----
  const libresMail = Math.max(0, Math.min(m.por_toque, m.tope_dia - m.hoy, m.pendientes));
  const boton = h('button', { type: 'button', disabled: !libresMail }, libresMail ? 'Mandar ' + libresMail + (libresMail === 1 ? ' mail' : ' mails') + ' ahora' : 'Nada para mandar hoy');
  boton.onclick = async () => {
    if (!confirm('¿Mandar ' + libresMail + (libresMail === 1 ? ' mail' : ' mails') + ' ahora? Salen desde el Gmail de Recover con el texto aprobado de la campaña, y a las 24 y 48 h sale el recontacto solo.')) return;
    boton.disabled = true; boton.textContent = 'Mandando…';
    try { const r = await llamarProspectador('prospectar', '&n=' + libresMail); toast(r.enviados + (r.enviados === 1 ? ' mail enviado' : ' mails enviados') + (r.errores ? ' · ' + r.errores + ' con error (revisá Claudio)' : '')); }
    catch (err) { toast('No se mandaron: ' + err.message); }
    if (typeof refrescarTodo === 'function') refrescarTodo(); ruta();
  };
  const tarjetaMail = h('div', { class: 'card prosp' },
    h('div', { class: 'row' }, ico('mail', 20), h('b', { class: 'sp' }, 'Mail'), h('span', { class: 'chip' }, 'hoy ' + m.hoy + ' de ' + m.tope_dia)),
    h('small', {}, m.pendientes ? m.pendientes + (m.pendientes === 1 ? ' prospecto con mail' : ' prospectos con mail') + '. Salen de a ' + m.por_toque + ', con el recontacto a las 24 y 48 h.' : 'No quedan prospectos con mail: hacen falta más gimnasios o kinesiologías con mail cargado.'),
    m.proximos.length ? h('ul', { class: 'prosp-lista' }, ...m.proximos.slice(0, libresMail || m.proximos.length).map(x => h('li', {}, h('a', { href: '#/empresa/' + x.id }, x.nombre), h('small', {}, ' · ' + x.rubro)))) : null,
    h('div', { class: 'row' }, boton));

  // ----- Instagram: texto listo, lo manda una persona -----
  const libresIG = Math.max(0, Math.min(ig.por_toque, ig.tope_dia - ig.hoy));
  const tarjetaIG = h('div', { class: 'card prosp' },
    h('div', { class: 'row' }, ico('instagram', 20), h('b', { class: 'sp' }, 'Instagram'), h('span', { class: 'chip' }, 'hoy ' + ig.hoy + ' de ' + ig.tope_dia)),
    h('small', {}, ig.pendientes + ' prospectos con Instagram. Instagram no deja que un programa mande el primer mensaje: copiá el texto, abrí el chat y mandalo. Cuando sale, entra solo al CRM y la planilla arma el recontacto.'),
    h('small', { class: 'prosp-aviso' }, '⚠️ Si Instagram te muestra un aviso de "actividad inusual" o no te deja mandar, pará por hoy y seguí mañana: si bloquea la cuenta, se cae también el canal donde ya te contestan.'),
    !libresIG ? h('p', { class: 'vacio' }, 'Ya van ' + ig.hoy + ' hoy: mañana siguen (así Instagram no frena la cuenta).') : null);
  for (const x of (libresIG ? ig.proximos.slice(0, libresIG) : [])) {
    const copiar = h('button', { type: 'button', class: 'sec' }, 'Copiar texto');
    copiar.onclick = async () => { try { await navigator.clipboard.writeText(x.texto); copiar.textContent = 'Copiado ✓'; } catch (_) { toast('No pude copiar: mantené apretado el texto'); } };
    tarjetaIG.append(h('div', { class: 'prosp-dm' },
      h('div', { class: 'row' }, h('a', { class: 'sp', href: '#/empresa/' + x.id }, h('b', {}, x.nombre)), h('small', {}, '@' + x.instagram)),
      h('p', { class: 'prosp-texto' }, x.texto),
      h('div', { class: 'row' }, copiar, h('a', { class: 'btn', href: 'https://ig.me/m/' + encodeURIComponent(x.instagram), target: '_blank', rel: 'noopener' }, 'Abrir chat'))));
  }

  // ----- WhatsApp: para después -----
  const tarjetaWA = h('div', { class: 'card prosp' },
    h('div', { class: 'row' }, ico('message', 20), h('b', { class: 'sp' }, 'WhatsApp'), h('span', { class: 'chip' }, 'para después')),
    h('small', {}, 'Para que salga solo hace falta un número conectado a WhatsApp Business (sistema oficial de Meta, con plantilla aprobada). Lo dejaste para más adelante.'));

  caja.replaceChildren(d.oferta_hasta ? h('small', {}, 'Los textos dicen la oferta de las saunas hasta el ' + d.oferta_hasta + '.') : null, tarjetaMail, tarjetaIG, tarjetaWA);
}
VISTAS.prospectador = vProspectador;
