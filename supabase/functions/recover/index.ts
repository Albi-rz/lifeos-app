// Recuperar contraseña por Telegram o por correo. Siempre responde lo mismo, exista o no la cuenta.
import { createClient } from 'npm:@supabase/supabase-js@2';

const APP = 'https://albi-rz.github.io/lifeos-app/';
const url = Deno.env.get('SUPABASE_URL')!;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, opts);
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

async function send(who: string, channel: string) {
  let id: string | null = null;
  if (who.includes('@')) id = (await admin.rpc('user_id_by_email', { p_email: who })).data;
  else id = (await admin.from('user_phones').select('user_id').eq('phone', who).maybeSingle()).data?.user_id ?? null;
  if (!id) return;
  const email = (await admin.auth.admin.getUserById(id)).data.user?.email;
  if (!email) return;
  if (channel === 'email') {
    const { error } = await createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, opts).auth.resetPasswordForEmail(email, { redirectTo: APP });
    if (error) console.error('Correo de recuperacion:', error.code, error.message);
    return;
  }
  const chat = (await admin.from('telegram_links').select('chat_id').eq('user_id', id).maybeSingle()).data?.chat_id;
  if (!chat) return;
  const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email });
  if (error) throw error;
  const r = await fetch(`https://api.telegram.org/bot${Deno.env.get('TELEGRAM_BOT_TOKEN')}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chat, text: 'Pediste cambiar tu contraseña de LifeOS. El botón sirve una sola vez.\n\nSi no fuiste tú, ignora este mensaje: tu contraseña sigue igual. No se lo reenvíes a nadie.',
      reply_markup: { inline_keyboard: [[{ text: 'Cambiar contraseña', url: `${APP}#recuperar=${data.properties.hashed_token}` }]] }
    })
  });
  if (!r.ok) console.error('Telegram respondio', r.status);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  const body = await req.json().catch(() => ({}));
  const who = String(body.who ?? '').trim().toLowerCase();
  if (!/^(\+[1-9]\d{7,14}|[^\s@]{1,100}@[^\s@]{1,150})$/.test(who) || !['telegram', 'email'].includes(body.channel)) return json({ error: 'Escribe tu correo o celular.' }, 400);
  try {
    const { data: ok, error } = await admin.rpc('phone_attempt', { p_phone: 'recuperar ' + who, p_max: 3 });
    if (error) throw error;
    if (!ok) return json({ error: 'Ya pediste varios enlaces. Espera 15 minutos.' }, 429);
    // en segundo plano: el tiempo de respuesta tampoco delata si la cuenta existe
    // @ts-ignore EdgeRuntime existe en Supabase
    EdgeRuntime.waitUntil(send(who, body.channel).catch((e) => console.error(e)));
    return json({ ok: true });
  } catch (e) { console.error(e); return json({ error: 'No se pudo enviar. Inténtalo de nuevo.' }, 500); }
});
