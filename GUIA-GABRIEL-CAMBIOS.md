# Cómo cambiar pantallas del CRM de Recover (para Gabriel)

Tenés permiso para hacer cambios en el repositorio del CRM: **github.com/v5khkyk8kb-sketch/recover-crm** (tu usuario: gabrielgd096-prog).

## 1. Aceptá la invitación (una sola vez)
Entrá con tu cuenta de GitHub a **https://github.com/v5khkyk8kb-sketch/recover-crm/invitations** y tocá **Accept invitation**. También te llegó un mail de GitHub con el mismo botón.

## 2. Cómo trabajar
Lo más fácil es con Claude Code en tu compu:
1. Abrí Claude Code en una carpeta vacía y pedile: *"Cloná https://github.com/v5khkyk8kb-sketch/recover-crm y leé esta guía"*.
2. Pedile el cambio en palabras (por ejemplo "agrandá el botón de Enviar en el chat").
3. Antes de subirlo, pedile que lo pruebe en tu compu.
4. Pedile que lo suba (commit y push a `main`).

## 3. Reglas para no romper nada
- **Lo que subís a `main` queda publicado al toque**, en 1 a 3 minutos, para todos los que usan el CRM. No hay paso de revisión: probalo antes.
- **Cada vez que cambies algo, subí el número de `VERSION` en `sw.js`** (por ejemplo `recover-crm-v108` → `recover-crm-v109`). Si no lo cambiás, los celulares siguen mostrando la versión vieja.
- **Si agregás un archivo nuevo**, sumalo también a la lista `CARCASA` de `sw.js` y avisale a Joaquín: tiene que sumarlo a su lista de publicación.
- **Nunca pongas claves secretas en `config.js`** (las que empiezan con `sb_secret_`). La que está es la pública y está bien que esté.
- **Antes de empezar, traé lo último** (`git pull`). Joaquín también publica desde su compu.

## 4. Qué pasa del lado de Joaquín
Cuando Joaquín publica, su compu primero trae tus cambios:
- Si él no tocó el mismo archivo, se queda con tu versión y publica.
- Si los dos cambiaron el mismo archivo, no publica nada y le avisa, para juntar los dos cambios a mano. Tu cambio no se pierde.

## 5. Lo que NO está en este repositorio
La base de datos, las funciones del servidor (WhatsApp, Claudio, Mercado Libre, etc.) y los secretos están en **Supabase**, donde ya sos dueño de la cuenta. Cambiar eso afecta a clientes reales: coordinalo con Joaquín.
