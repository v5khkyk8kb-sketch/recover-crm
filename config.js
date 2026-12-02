// Conexión a Supabase. Completalo VOS (Supabase → Project Settings → API / Data API):
//   url = "Project URL"   ·   key = la clave "anon public" (o "publishable"). NUNCA la "service_role"/"secret".
// Si lo dejás vacío, la app funciona en modo local (solo este navegador).
window.RECOVER_CFG = {
  url: 'https://ntdczfnqatvqdazjlfdk.supabase.co',
  mlUrl: 'https://script.google.com/macros/s/AKfycbxls3rxmSGT53LUIrVtoEIP3pW1VASUKogf1HpjDrVQTQIXcANJA1TL1SzabrsobQvBow/exec', // responder en Mercado Libre desde el CRM (Apps Script; exige sesión del CRM)
  waUrl: 'https://ntdczfnqatvqdazjlfdk.supabase.co/functions/v1/whatsapp-enviar', // mandar WhatsApp desde el CRM (Edge Function; exige sesión del CRM)
  adsUrl: 'https://ntdczfnqatvqdazjlfdk.supabase.co/functions/v1/meta-ads-metricas', // métricas de campañas Meta Ads (solo lectura; exige sesión del CRM)
  igUrl: 'https://ntdczfnqatvqdazjlfdk.supabase.co/functions/v1/instagram-metricas', // publicaciones y métricas de Instagram (solo lectura; exige sesión del CRM)
  metaUrl: 'https://ntdczfnqatvqdazjlfdk.supabase.co/functions/v1/meta-enviar', // responder por Facebook/Instagram desde el CRM (Edge Function; exige sesión del CRM)
  vapid: 'BNSTYo3Yp9LcdO0b_HwT20ceOYxH4i2TECoAUHb3QNHm2jogBdOAketYKTWDGUeXIM_pWznDOol78P0JFfqjnaQ', // clave pública para avisos push (la privada vive en los secretos de Supabase)
  key: 'sb_publishable_pnJCQWA_qwfVcbEJMeG9rQ_6M3rKQ-K'
};
