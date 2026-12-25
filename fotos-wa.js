/* Mandar fotos por WhatsApp desde la charla (24/12). El número de los anuncios (C3/C4/C5) no está en ningún celular,
   así que las fotos salen desde acá: se eligen de la web (recoveruy.com/img, públicas) o se suben del celu/compu.
   El texto que está escrito en la caja va como pie de la primera foto. Mismas reglas que el texto: solo dentro de las 24 h. */
const FOTOS_WEB = [
  ['clasico-medidas-80x80x180.jpg', 'Sauna Clásico con medidas (80 × 80 × 180 cm)'],
  ['hexagonal-gimnasio.jpg', 'Saunas Hexagonal en un gimnasio (color azul)'],
  ['piscina-redonda.jpg', 'Piscina circular premium (con tapa)'],
  ['piscina-ovalada.jpg', 'Piscina ovalada armada'],
  ['piscina-400l.jpg', 'Piscina ovalada (producto)'],
].map(([f, t]) => ({ link: 'https://recoveruy.com/img/' + f, t }));
const MAX_FOTOS = 5;

// achica la foto del celu (pueden ser de 5–10 MB) a 1600 px en JPG: sale rápido y WhatsApp la acepta sin problema
async function fotoParaMandar(file) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', 0.85);
    return { datos: url.split(',')[1], tipo: 'image/jpeg', vista: url };
  } catch (_) {   // el navegador no la pudo abrir (ej. HEIC fuera de Safari)
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 5e6) throw new Error('"' + file.name + '" no se puede mandar: usá una foto JPG o PNG de hasta 5 MB');
    const url = await new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = mal; r.readAsDataURL(file); });
    return { datos: String(url).split(',')[1], tipo: file.type, vista: url };
  }
}

function botonFotosWA(e, ta, canal, key) {
  const b = h('button', { type: 'button', class: 'sec chat-fotos', title: 'Mandar fotos por WhatsApp', 'aria-label': 'Mandar fotos por WhatsApp',
    onclick: () => dialogoFotosWA(e, ta, key) }, ico('image', 18), h('span', { class: 'env-por' }, ' Fotos'));
  const ver = () => { b.hidden = !(canal.value === 'whatsapp' && !!db && !!CFG.waUrl && typeof hayWA === 'function' && hayWA(e)); };
  canal.addEventListener('change', ver); ver();
  return b;
}

function dialogoFotosWA(e, ta, key) {
  const fondo = h('div', { class: 'modal-wa', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Mandar fotos por WhatsApp' });
  const previo = document.activeElement;
  const elegidas = [];   // { link } o { datos, tipo, vista }
  const teclaEsc = ev => { if (ev.key === 'Escape') { ev.preventDefault(); cerrar(); } };
  const cerrar = porAtras => { document.removeEventListener('keydown', teclaEsc, true); fondo.remove(); previo && previo.focus && previo.focus(); if (!porAtras) capaSoltar('fotos'); };
  const pie = h('textarea', { rows: 2, maxlength: 1024, 'aria-label': 'Texto que va con la primera foto', placeholder: 'Texto que va con la primera foto (opcional)' }, textoSinRaya(ta.value).trim());
  const cuenta = h('small', {}), ir = h('button', { class: 'enviar con-texto', type: 'button' }, 'Mandar');
  const grilla = h('div', { class: 'fotos-grilla' }), propias = h('div', { class: 'fotos-grilla' });
  const pintarCuenta = () => {
    cuenta.textContent = elegidas.length ? elegidas.length + ' de ' + MAX_FOTOS + ' fotos elegidas' : 'Elegí hasta ' + MAX_FOTOS + ' fotos';
    ir.disabled = !elegidas.length; ir.textContent = elegidas.length ? 'Mandar ' + (elegidas.length === 1 ? 'la foto' : 'las ' + elegidas.length + ' fotos') : 'Mandar';
  };
  FOTOS_WEB.forEach(f => {
    const chk = h('input', { type: 'checkbox', 'aria-label': f.t });
    chk.addEventListener('change', () => {
      if (chk.checked && elegidas.length >= MAX_FOTOS) { chk.checked = false; return toast('Máximo ' + MAX_FOTOS + ' fotos por vez'); }
      const i = elegidas.findIndex(x => x.link === f.link);
      if (chk.checked && i < 0) elegidas.push({ link: f.link }); else if (!chk.checked && i >= 0) elegidas.splice(i, 1);
      pintarCuenta();
    });
    grilla.append(h('label', { class: 'foto-op' }, chk, h('img', { src: f.link, alt: '', loading: 'lazy' }), h('small', {}, f.t)));
  });
  const archivo = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  archivo.addEventListener('change', async () => {
    for (const file of [...archivo.files]) {
      if (elegidas.length >= MAX_FOTOS) { toast('Máximo ' + MAX_FOTOS + ' fotos por vez'); break; }
      try {
        const f = await fotoParaMandar(file); elegidas.push(f);
        const quitar = h('button', { type: 'button', class: 'sec', 'aria-label': 'Sacar esta foto', onclick: () => { elegidas.splice(elegidas.indexOf(f), 1); op.remove(); pintarCuenta(); } }, ico('x', 16));
        const op = h('div', { class: 'foto-op elegida' }, h('img', { src: f.vista, alt: 'Foto subida' }), quitar);
        propias.append(op);
      } catch (err) { toast(err.message); }
    }
    archivo.value = ''; pintarCuenta();
  });
  ir.onclick = async () => {
    if (!elegidas.length) return;
    const texto = pie.value.trim();
    ir.disabled = true; ir.textContent = 'Enviando…';
    try {
      const j = await llamarWA({ empresa_id: e.id, texto, imagenes: elegidas.map(x => x.link ? { link: x.link } : { datos: x.datos, tipo: x.tipo }) });
      if (!j.ok) {
        if (j.codigo === 'fuera_de_ventana') throw new Error('Pasaron más de 24 h desde el último mensaje de ' + e.nombre + ': WhatsApp no deja mandar fotos hasta que vuelva a escribir. Mandale una plantilla desde la caja de texto.');
        throw new Error(j.error || 'WhatsApp no aceptó las fotos');
      }
      (j.filas || [j.fila]).filter(Boolean).forEach(f => { if (!f.id || !S.mensajes.some(m => String(m.id) === String(f.id))) agregarEnviado({ ...f, id: f.id || 'n' + Date.now() + Math.random() }, j.aviso); });
      cambiar(e.id, { ultimo_contacto: ahora() }); if (key && typeof cerrarAvisoTrasEnviar === 'function') cerrarAvisoTrasEnviar(e, key);
      if (texto && textoSinRaya(ta.value).trim() === texto) { ta.value = ''; ta._despues && ta._despues(); }   // el texto ya salió como pie
      cerrar(); toast(j.aviso || 'Fotos enviadas por WhatsApp'); ruta();
    } catch (err) { ir.disabled = false; pintarCuenta(); alert('No se mandaron las fotos:\n' + textoError(err.message)); }
  };
  const caja = h('div', { class: 'modal-wa-caja fotos-wa', tabindex: '-1' },
    h('h3', {}, 'Mandar fotos a ' + e.nombre),
    h('small', {}, 'Fotos de la web de Recover:'), grilla,
    h('div', { class: 'row' }, h('button', { class: 'sec', type: 'button', onclick: () => archivo.click() }, ico('image', 16), ' Subir fotos del celu o la compu'), archivo), propias,
    pie, h('small', {}, 'El texto va debajo de la primera foto que tocás: tocá primero la del producto del que hablás.'), cuenta, h('div', { class: 'row' }, ir, h('button', { class: 'sec', type: 'button', onclick: () => cerrar() }, 'Cancelar')));
  fondo.append(caja); fondo.addEventListener('click', ev => { if (ev.target === fondo) cerrar(); });
  document.body.append(fondo); document.addEventListener('keydown', teclaEsc, true); capaAbrir('fotos', () => cerrar(true)); caja.focus();
  pintarCuenta();
}
