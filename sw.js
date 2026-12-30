/* Service worker: hace instalable la app y guarda la "carcasa" (HTML, JS, CSS, logo) para abrir al instante.
   El service worker NUNCA guarda datos: todo lo que no sea de esta misma página (Supabase, Google, CDN) va directo a la red.
   (La copia de los datos para abrir sin señal la guarda la app en IndexedDB, solo del usuario que entró: ver "copia de los datos" en app.js.)
   Estrategia (14/12, v85): la carcasa sale de lo guardado SIN esperar a la red. Antes le preguntaba a GitHub archivo por archivo
   si había cambios: ~1 s en cada apertura, y con mala señal mucho más. La versión nueva llega con un sw.js nuevo (VERSION
   distinta): el navegador lo revisa en cada apertura, baja TODA la carcasa junta (nunca se mezclan archivos de dos versiones)
   y la app se recarga sola si recién abriste o cuando volvés a ella (ui.js). */
const VERSION = 'recover-crm-v117';
const CARCASA = ['./', 'index.html', 'app.js', 'ui.js', 'secciones.js', 'seguimiento.js', 'embajadores.js','importar.js','rendimiento.js','cotizacion-pdf.js','duplicados.js','cobros.js','finanzas.js','mercadolibre.js', 'prospectador.js','fotos-wa.js','rapidas.js','embudo.js','claudio.js','bot.js','bot-panel.js','trabajo.js','interfaz.js','interfaz.css','celular.css','chat.css','bot.css','config.js','styles.css','futuro.css', 'logo.png', 'manifest.webmanifest', 'icon-192.png'];
const EN_CARCASA = new Set(CARCASA.map(x => new URL(x, location).pathname));
// cache 'reload': cada archivo directo de GitHub, nunca la copia que el navegador guardó de la versión anterior
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(CARCASA.map(x => new Request(x, { cache: 'reload' })))).then(() => self.skipWaiting())); });
// 22/12: el CRM de MXC está en el mismo dominio (v5khkyk8kb-sketch.github.io/mxc-crm/) y comparte el lugar de las copias guardadas:
// solo se borran las copias viejas de Recover (antes se borraban también las de MXC).
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('recover-crm-') && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/data/')) return;
  const nav = e.request.mode === 'navigate';
  // no-cache: revalida con el servidor (respuesta 304 si no cambió) para no servir una versión vieja guardada por el navegador
  const deLaRed = () => fetch(nav ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : new Request(e.request, { cache: 'no-cache' }));
  if (EN_CARCASA.has(u.pathname)) {   // la app (con o sin #/ruta o ?code=… del link de ingreso) y sus archivos: de lo guardado
    e.respondWith(caches.match(nav ? 'index.html' : e.request, { cacheName: VERSION, ignoreSearch: true }).then(r => r || deLaRed()));   // si el celular borró lo guardado: la red, como antes
    return;
  }
  // el resto (catálogo en PDF, privacidad, íconos grandes): primero la red y, sin conexión, lo guardado
  e.respondWith(deLaRed().then(r => { if (r.ok) { const copia = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copia)); } return r; })
    .catch(() => caches.match(e.request).then(r => r || (nav ? caches.match('index.html') : Response.error()))));
});

/* Avisos push: llegan aunque la app esté cerrada. El servidor manda { titulo, cuerpo, url }. */
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (_) { d = { cuerpo: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.titulo || 'Recover CRM', { body: d.cuerpo || 'Mensaje nuevo', icon: 'icon-192.png', badge: 'icon-192.png', tag: 'mensaje-nuevo', renotify: true, data: { url: d.url || './#/bandeja' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const destino = new URL((e.notification.data && e.notification.data.url) || './#/bandeja', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(ws => {
    for (const w of ws) if (w.url.startsWith(self.registration.scope) && 'focus' in w) { w.navigate(destino).catch(() => {}); return w.focus(); }
    return self.clients.openWindow(destino);
  }));
});
