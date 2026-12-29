// Entrar con celular + contraseña. El correo nunca sale de aqui, asi nadie puede averiguarlo con un numero.
import { createClient } from 'npm:@supabase/supabase-js@2';

const url = Deno.env.get('SUPABASE_URL')!;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, opts);
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  try {
    const { phone, password } = await req.json().catch(() => ({}));
    if (typeof phone !== 'string' || !/^\+[1-9]\d{7,14}$/.test(phone) || typeof password !== 'string' || !password || password.length > 200) return json({ error: 'Revisa el celular y la contraseña.' }, 400);
    const { data: allowed, error } = await admin.rpc('phone_attempt', { p_phone: phone });
    if (error) throw error;
    if (!allowed) return json({ error: 'Demasiados intentos. Espera 15 minutos o entra con tu correo.' }, 429);
    const { data: row, error: e2 } = await admin.from('user_phones').select('user_id').eq('phone', phone).maybeSingle();
    if (e2) throw e2;
    let email = 'nadie@example.com';
    if (row) { const { data } = await admin.auth.admin.getUserById(row.user_id); email = data.user?.email ?? email; }
    const { data, error: e3 } = await createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, opts).auth.signInWithPassword({ email, password });
    if (e3 || !data.session || !row || data.user.id !== row.user_id) return json({ error: 'Celular o contraseña incorrectos.' }, 401);
    await admin.from('phone_attempts').delete().eq('phone', phone);
    return json({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
  } catch (e) { console.error(e); return json({ error: 'No se pudo entrar. Inténtalo de nuevo.' }, 500); }
});
