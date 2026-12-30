import { createClient } from 'npm:@supabase/supabase-js@2';
import { parseEntry, norm, money, findFriend, isUsd, fxText } from './parser.js';

const TOKEN = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '';
const SB_URL = Deno.env.get('SUPABASE_URL')!;
const db = createClient(SB_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const COLORS = ['#0E8F73', '#C2410C', '#B4338A', '#1D74C4', '#8A6A00', '#6D4AD9', '#A83250', '#3F7A1F'];
const S = (n: number) => `S/ ${n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
const HELP = 'Escríbeme así:\n\ncena 50, Jason 15, Aldair 20\ntaxi 12 ayer\nClaude 20 dólares\nClaude 20 dólares a 3.75\ncena 60 entre Jason y Aldair\nJason me debe 15\nJason pagó 15\n\nCuando paga otro:\ncena 60 pagó Jason, mi parte 20\nJason me prestó 100\nle pagué 20 a Jason\n\nmercado 80 pareja\nsueldo 2500\n\n/deben  quién te debe y a quién le debes\n/mes  cómo va tu mes';

let last = 0;
const newId = () => (last = Math.max(last + 1, Date.now() * 1000 + Math.floor(Math.random() * 900)));
// hora de Lima (UTC-5 todo el año); el servidor corre en UTC
const limaNow = () => new Date(Date.now() - 5 * 3600e3);
const day = (d: Date) => d.toISOString().slice(0, 10);

// clave del webhook derivada del token: solo Telegram y nosotros la conocemos
async function hookSecret() {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(TOKEN), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('lifeos-webhook')));
  return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function tg(method: string, body: unknown = {}) {
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!j.ok) console.error('Telegram', method, j.description);
  return j;
}
const say = (chat_id: number, text: string, undo?: string) =>
  tg('sendMessage', { chat_id, text, ...(undo && { reply_markup: { inline_keyboard: [[{ text: 'Deshacer', callback_data: undo }]] } }) });
function must<T>(r: { data: T; error: { message: string } | null }): T { if (r.error) throw new Error(r.error.message); return r.data; }

async function connect(req: Request) {
  const { data: { user } } = await db.auth.getUser((req.headers.get('authorization') ?? '').replace(/^Bearer /i, ''));
  if (!user) return json({ error: 'Vuelve a entrar a LifeOS e inténtalo otra vez.' }, 401);
  if (!TOKEN) return json({ error: 'Falta un paso: guardar el token del bot en Supabase con el nombre TELEGRAM_BOT_TOKEN.' }, 503);
  const me = await tg('getMe');
  if (!me.ok) return json({ error: 'Telegram no reconoce el token del bot. Revísalo en Supabase.' }, 502);
  const hook = await tg('setWebhook', { url: `${SB_URL}/functions/v1/telegram-bot`, secret_token: await hookSecret(), allowed_updates: ['message', 'callback_query'] });
  if (!hook.ok) return json({ error: 'Telegram no aceptó la conexión. Inténtalo en un minuto.' }, 502);
  const code = crypto.randomUUID().replaceAll('-', '');
  must(await db.from('telegram_codes').upsert({ code, user_id: user.id, expires_at: new Date(Date.now() + 15 * 60e3).toISOString() }, { onConflict: 'user_id' }));
  return json({ url: `https://t.me/${me.result.username}?start=${code}` });
}

type Friend = { id: number; name: string; aliases: string[] };
async function friendsOf(user_id: string) {
  return must(await db.from('friends').select('id,name,aliases').eq('user_id', user_id).order('id')) as Friend[];
}
async function ensureFriend(user_id: string, name: string, list: Friend[]) {
  let f = findFriend(list, name);
  if (!f) {
    f = { id: newId(), name, aliases: [] };
    must(await db.from('friends').insert({ ...f, user_id, color: COLORS[list.length % COLORS.length] }));
    list.push(f);
  }
  return f;
}
async function openDebts(user_id: string, friend_id?: number, direction = 'lent') {
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from('debts').select('*').eq('user_id', user_id).eq('direction', direction);
    if (friend_id) q = q.eq('friend_id', friend_id);
    const page = must(await q.order('debt_date').order('id').range(from, from + 999)) as any[];
    rows.push(...page);
    if (page.length < 1000) break;
  }
  return rows.filter((d) => d.amount > d.paid_amount);
}
const left = (ds: any[]) => money(ds.reduce((a, d) => a + d.amount - d.paid_amount, 0));

// null si no comparte gastos con nadie
async function pairOf(user_id: string, from = '1900-01-01', to = '1900-01-01') {
  const r = await db.rpc('couple_summary', { p_user: user_id, p_from: from, p_to: to });
  if (r.error) console.error('Pareja:', r.error.message); // lo personal sigue funcionando aunque esto falle
  return (r.error ? null : r.data) as any;
}
const pairLine = (c: any) => c && Number(c.balance) ? (c.balance > 0 ? `En pareja, ${c.partner} te debe ${S(money(c.balance))}.` : `En pareja, le debes ${S(money(-c.balance))} a ${c.partner}.`) : '';

async function owedText(user_id: string) {
  const fs = await friendsOf(user_id), ds = await openDebts(user_id), os = await openDebts(user_id, undefined, 'owe');
  const group = (ds: any[]) => fs.map((f) => ({ f, ds: ds.filter((d) => d.friend_id === f.id) })).filter((x) => x.ds.length).sort((a, b) => left(b.ds) - left(a.ds))
    .map(({ f, ds }) => `${f.name}: ${S(left(ds))} (${ds.slice(0, 4).map((d) => d.concept.toLowerCase()).join(', ')}${ds.length > 4 ? '…' : ''})`);
  const pair = pairLine(await pairOf(user_id));
  return [ds.length ? `Te deben ${S(left(ds))}\n${group(ds).join('\n')}` : pair || os.length ? '' : 'Nadie te debe nada y no debes nada.', os.length ? `Debes ${S(left(os))}\n${group(os).join('\n')}` : '', pair].filter(Boolean).join('\n\n');
}
async function monthText(user_id: string) {
  const now = limaNow();
  await db.rpc('generate_recurring', { p_today: day(now), p_user: user_id });
  const from = `${day(now).slice(0, 7)}-01T05:00:00Z`;
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 5)).toISOString();
  const tx = must(await db.from('transactions').select('id,amount,type,category').eq('user_id', user_id).gte('created_at', from).lt('created_at', to).limit(1000)) as any[];
  const month = day(now).slice(0, 7);
  const ds = must(await db.from('debts').select('transaction_id,amount').eq('user_id', user_id).eq('direction', 'lent').not('transaction_id', 'is', null).gte('debt_date', `${month}-01`).limit(1000)) as any[];
  const lent = new Map<number, number>();
  for (const d of ds) lent.set(d.transaction_id, (lent.get(d.transaction_id) ?? 0) + d.amount);
  const cats: Record<string, number> = {}; let own = 0, paid = 0, inc = 0;
  for (const t of tx) {
    const a = Math.abs(t.amount);
    if (t.type === 'income') { inc += a; continue; }
    const mine = a - (lent.get(t.id) ?? 0);
    paid += a; own += mine; cats[t.category] = (cats[t.category] ?? 0) + mine;
  }
  const c = await pairOf(user_id, `${month}-01`, to.slice(0, 10));
  let both = 0;
  for (const [cat, n] of Object.entries(c?.cats ?? {})) { both += Number(n); own += Number(n); cats[cat] = (cats[cat] ?? 0) + Number(n); }
  const top = Object.entries(cats).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([c, n]) => `${c === 'Educacion' ? 'Educación' : c}: ${S(money(n))}`);
  return `Este mes gastaste ${S(money(own))}${paid > own ? `, y pusiste ${S(money(paid - own))} por tus amigos` : ''}.${both ? `\nIncluye ${S(money(both))} de tu parte con ${c.partner}.` : ''}${inc ? `\nIngresos: ${S(money(inc))}` : ''}${top.length ? '\n\n' + top.join('\n') : ''}`;
}

// soles por dolar: el de ahora y el de cada dia; solo se consulta si hace falta
async function rates(need: boolean) {
  if (!need) return {};
  const r = await db.from('fx_rates').select('day,usd_pen').order('day', { ascending: false }).limit(400);
  if (r.error) console.error('Cambio:', r.error.message);
  const list = (r.data ?? []) as { day: string; usd_pen: number }[];
  const on = (d: Date) => Number((list.find((x) => x.day <= day(d)) ?? list.at(-1))?.usd_pen) || null;
  return { rate: Number(list[0]?.usd_pen) || null, rateOn: on };
}
// avisa una sola vez por categoria al llegar al 80% y al 100% del limite
async function warnBudgets(chat: number, user_id: string) {
  const l = must(await db.from('telegram_links').select('remind_budget').eq('chat_id', chat).maybeSingle()) as any;
  if (!l?.remind_budget) return;
  for (const a of must(await db.rpc('claim_budget_alerts', { p_user: user_id, p_day: day(limaNow()) })) as any[] ?? []) {
    const cat = a.category === 'Educacion' ? 'Educación' : a.category, spent = money(Number(a.spent)), top = Number(a.budget);
    await say(chat, a.level === 100 ? `Llegaste a tu límite de ${cat}: ${S(spent)} de ${S(top)}.` : `Ojo, ${cat} va en ${Math.round((spent / top) * 100)}% de tu límite. Te quedan ${S(money(top - spent))} este mes.`);
  }
}

async function register(chat: number, user_id: string, line: string) {
  const fs = await friendsOf(user_id), c = await pairOf(user_id);
  const today = limaNow();
  const p: any = parseEntry(line, { friends: fs, today, partner: c?.partner, ...await rates(isUsd(line)) });
  if (p.kind === 'error') return say(chat, p.message);
  if (p.doubts.length) { // la frase viaja en el propio mensaje, asi la respuesta sabe que registrar
    const { name, like } = p.doubts[0];
    return tg('sendMessage', { chat_id: chat, text: `${line}\n\n¿"${name}" es ${like.name}?`, reply_markup: { inline_keyboard: [[{ text: `Sí, es ${like.name}`, callback_data: `y:${like.id}` }], [{ text: 'Es otra persona', callback_data: 'n:' }]] } });
  }
  const when = day(p.date), isToday = when === day(today);
  const created_at = isToday ? new Date().toISOString() : `${when}T17:00:00Z`;
  const usd = p.usd ? ` (US$ ${p.usd} a ${fxText(p.rate)})` : '';
  const suffix = usd + (isToday ? '' : ` (${when.split('-').reverse().slice(0, 2).join('/')})`);

  if (p.kind === 'shared' || p.kind === 'sharedpay') {
    const pay = p.kind === 'sharedpay', owed = money(p.mine ? -c.balance : c.balance), n = pay ? p.amount ?? owed : p.amount, id = newId();
    if (pay && owed <= 0) return say(chat, p.mine ? `No le debes nada a ${c.partner}.` : `${c.partner} no te debe nada.`);
    if (pay && n > owed) return say(chat, p.mine ? `A ${c.partner} solo le debes ${S(owed)}.` : `${c.partner} solo te debe ${S(owed)}.`);
    must(await db.from('shared_expenses').insert({ id, couple_id: c.couple_id, payer: (pay ? !p.mine : p.byPartner) ? c.partner_id : user_id, kind: pay ? 'payment' : 'expense', concept: pay ? 'Pago' : p.concept.slice(0, 120), category: pay ? 'Otra' : p.category, amount: n, other_share: pay ? n : p.other, day: when }));
    const after = pairLine(await pairOf(user_id)) || 'Están a mano.';
    return say(chat, `${pay ? (p.mine ? `Le pagaste ${S(n)} a ${c.partner}` : `${c.partner} te pagó ${S(n)}`) : `En pareja: ${p.concept} ${S(n)}${suffix}${p.byPartner ? `, pagó ${c.partner}` : ''}\nTu parte: ${S(p.byPartner ? p.other : money(n - p.other))}. La de ${c.partner}: ${S(p.byPartner ? money(n - p.other) : p.other)}`}\n\n${after}`, `s:${id}`);
  }

  if (p.kind === 'payment' || p.kind === 'mypay') {
    const my = p.kind === 'mypay', f = findFriend(fs, p.friend);
    if (!f) return say(chat, `No tienes a nadie llamado ${p.friend}.`);
    const ds = await openDebts(user_id, f.id, my ? 'owe' : 'lent');
    // lo que esta en dolares se pasa a soles con el cambio del dia del pago
    const usdTotal = money(ds.reduce((a, d) => a + (d.usd ? d.usd - d.usd_paid : 0), 0));
    const r = usdTotal ? (p.ownRate ? p.rate : (await rates(true)).rateOn!(p.date)) : null;
    if (r) for (const d of ds) if (d.usd) d.amount = money(d.paid_amount + (d.usd - d.usd_paid) * r);
    const owed = left(ds);
    if (p.amount && Math.abs(p.amount - owed) <= 0.05) p.amount = null; // centimos de redondeo
    if (!owed) return say(chat, my ? `No le debes nada a ${f.name}.` : `${f.name} no te debe nada.`);
    if (p.amount && p.amount > owed) return say(chat, my ? `A ${f.name} solo le debes ${S(owed)}.` : `${f.name} solo te debe ${S(owed)}.`);
    let rest = p.amount ?? owed;
    for (const d of ds) {
      if (rest <= 0) break;
      const open = money(d.amount - d.paid_amount), x = Math.min(open, rest);
      const inUsd = d.usd ? { amount: d.amount, usd_paid: x >= open ? d.usd : money(d.usd_paid + ((d.usd - d.usd_paid) * x) / open) } : {};
      must(await db.from('debts').update({ paid_amount: money(d.paid_amount + x), paid_at: created_at, ...inUsd }).eq('id', d.id).eq('user_id', user_id));
      if (d.usd && my && d.transaction_id) must(await db.from('transactions').update({ amount: -d.amount }).eq('id', d.transaction_id).eq('user_id', user_id));
      rest = money(rest - x);
    }
    const now = money(owed - (p.amount ?? owed)), fx = usdTotal && r ? ` ${p.amount ? 'Dólar' : `Eran US$ ${usdTotal}`} a ${fxText(r)}${isToday || p.ownRate ? '' : ` del ${when.split('-').reverse().slice(0, 2).join('/')}`}.` : '';
    return say(chat, my ? `Le pagaste ${S(p.amount ?? owed)} a ${f.name}. ${now ? `Todavía le debes ${S(now)}.` : 'Ya no le debes nada.'}${fx}` : `${f.name} te pagó ${S(p.amount ?? owed)}. ${now ? `Todavía debe ${S(now)}.` : 'Ya no te debe nada.'}${fx}`);
  }

  if (p.kind === 'owe') {
    const had = fs.length, f = await ensureFriend(user_id, p.friend, fs), id = newId(), tid = p.loan ? null : newId();
    if (tid) must(await db.from('transactions').insert({ id: tid, user_id, name: p.concept, category: p.category, amount: -p.amount, type: 'expense', icon: '💳', iconbg: 'rgba(239,68,68,0.15)', created_at, usd: p.usd ?? null }));
    const { error } = await db.from('debts').insert({ id, user_id, friend_id: f.id, transaction_id: tid, concept: p.concept, amount: p.amount, debt_date: when, direction: 'owe', usd: p.ownRate ? null : p.usd ?? null });
    if (error) { if (tid) await db.from('transactions').delete().eq('id', tid).eq('user_id', user_id); throw new Error(error.message); }
    const all = left(await openDebts(user_id, f.id, 'owe'));
    return say(chat, `${p.loan ? `${f.name} te prestó ${S(p.amount)}${suffix}` : `Guardado: ${p.concept} ${S(p.amount)}${suffix}\nPagó ${f.name}. Cuenta en tu mes porque es tu parte.`}\n\nLe debes ${S(all)} a ${f.name}${all > p.amount ? ' en total' : ''}.${p.usd && !p.ownRate ? ' Se fija en soles el día que le pagues.' : ''}${fs.length > had ? `\n\nAmigo nuevo: ${f.name}` : ''}`, tid ? `t:${tid}` : `d:${id}`);
  }

  const news: string[] = [];
  const debts: any[] = [];
  for (const s of p.shares ?? []) {
    const had = fs.length, f = await ensureFriend(user_id, s.name, fs);
    if (fs.length > had) news.push(f.name);
    debts.push({ id: newId(), user_id, friend_id: f.id, transaction_id: null, concept: p.concept, amount: s.amount, debt_date: when, usd: s.usd ?? null });
  }
  const owe = (p.shares ?? []).map((s: any) => `${s.name} te debe ${S(s.amount)}`).join('\n');
  const extra = news.length ? `\n\nAmigo nuevo: ${news.join(', ')}` : '';
  if (p.kind === 'debt') {
    must(await db.from('debts').insert(debts));
    return say(chat, `${owe}\nPor ${p.concept.toLowerCase()}${suffix}${extra}`, debts.length <= 3 ? `d:${debts.map((d) => d.id).join(',')}` : undefined);
  }
  const inc = p.kind === 'income', id = newId();
  must(await db.from('transactions').insert({ id, user_id, name: p.concept, category: p.category, amount: inc ? p.amount : -p.amount, type: p.kind, icon: inc ? '💰' : '💳', iconbg: inc ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)', created_at, usd: p.usd ?? null }));
  if (debts.length) {
    const { error } = await db.from('debts').insert(debts.map((d) => ({ ...d, transaction_id: id })));
    if (error) { await db.from('transactions').delete().eq('id', id).eq('user_id', user_id); throw new Error(error.message); }
  }
  const own = money(p.amount - debts.reduce((a, d) => a + d.amount, 0));
  const cat = p.category === 'Educacion' ? 'Educación' : p.category;
  return say(chat, `${inc ? 'Ingreso' : 'Guardado'}: ${p.concept} ${S(p.amount)}${suffix}\n${cat}${owe ? `\n\n${owe}\nTu parte: ${S(own)}` : ''}${extra}`, `t:${id}`);
}

async function handle(u: any) {
  const msg = u.message ?? u.callback_query?.message, chat = msg?.chat?.id;
  if (!chat) return;
  if (msg.chat.type !== 'private') { if (u.message) await say(chat, 'Escríbeme por privado, aquí verían tus gastos.'); return; }
  const text = String(u.message?.text ?? '').trim();

  const start = text.match(/^\/start\s+([a-f0-9]{32})$/);
  if (start) {
    const c = must(await db.from('telegram_codes').delete().eq('code', start[1]).gt('expires_at', new Date().toISOString()).select('user_id').maybeSingle()) as any;
    if (!c) return say(chat, 'Ese enlace ya venció. Pide otro en LifeOS, en Ajustes.');
    must(await db.from('telegram_links').delete().or(`user_id.eq.${c.user_id},chat_id.eq.${chat}`));
    must(await db.from('telegram_links').insert({ chat_id: chat, user_id: c.user_id, last_update_id: u.update_id }));
    return say(chat, `Listo, quedamos conectados.\n\n${HELP}`);
  }
  // reclama este mensaje: si Telegram lo reenvia, no se registra dos veces
  const link = must(await db.from('telegram_links').update({ last_update_id: u.update_id }).eq('chat_id', chat).lt('last_update_id', u.update_id).select('user_id').maybeSingle()) as any;
  if (!link) {
    const known = must(await db.from('telegram_links').select('chat_id').eq('chat_id', chat).maybeSingle());
    if (!known) await say(chat, 'Primero conecta tu cuenta: en LifeOS abre Ajustes y toca "Conectar Telegram".');
    return;
  }
  const user_id = link.user_id;

  if (u.callback_query) {
    const [k, ids] = String(u.callback_query.data ?? '').split(':');
    if (k === 'y' || k === 'n') {
      const line = String(msg.text ?? '').split('\n')[0], fs = await friendsOf(user_id);
      const name = (parseEntry(line, { friends: fs, today: limaNow(), partner: (await pairOf(user_id))?.partner, ...await rates(isUsd(line)) }) as any).doubts?.[0]?.name;
      await tg('answerCallbackQuery', { callback_query_id: u.callback_query.id });
      if (!name || !/\?$/.test(msg.text)) return;
      const f = fs.find((x) => x.id === Number(ids));
      if (k === 'y' && !f) return say(chat, 'Ese amigo ya no existe. Escríbelo otra vez.');
      if (k === 'y') must(await db.from('friends').update({ aliases: [...f!.aliases, name] }).eq('id', f!.id).eq('user_id', user_id));
      else must(await db.from('friends').insert({ id: newId(), user_id, name, color: COLORS[fs.length % COLORS.length] }));
      await tg('editMessageText', { chat_id: chat, message_id: msg.message_id, text: k === 'y' ? `Anotado: ${name} es ${f!.name}.` : `${name} agregado a tus amigos.` });
      await register(chat, user_id, line);
      return warnBudgets(chat, user_id);
    }
    const list = (ids ?? '').split(',').map(Number).filter(Number.isSafeInteger);
    if (list.length && k === 's') { const c = await pairOf(user_id); if (c) must(await db.from('shared_expenses').delete().eq('couple_id', c.couple_id).in('id', list)); }
    if (list.length && (k === 't' || k === 'd')) must(await db.from(k === 't' ? 'transactions' : 'debts').delete().eq('user_id', user_id).in('id', list));
    await tg('answerCallbackQuery', { callback_query_id: u.callback_query.id, text: 'Deshecho' });
    return tg('editMessageText', { chat_id: chat, message_id: msg.message_id, text: `Deshecho. ${String(msg.text ?? '').split('\n')[0]}` });
  }
  if (!text) return say(chat, 'Por ahora solo entiendo texto. Ejemplo: cena 50, Jason 15');
  if (/^\/(start|ayuda|help)/.test(text)) return say(chat, HELP);
  if (/^\/deben/.test(text)) return say(chat, await owedText(user_id));
  if (/^\/mes/.test(text)) return say(chat, await monthText(user_id));
  if (text.startsWith('/')) return say(chat, HELP);
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 20)) {
    try { await register(chat, user_id, line); } catch (e) { console.error(e); await say(chat, `No se guardó "${line}". Inténtalo otra vez.`); }
  }
  await warnBudgets(chat, user_id);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  const secret = req.headers.get('x-telegram-bot-api-secret-token');
  if (secret === null) {
    const body = await req.json().catch(() => ({}));
    if (body.action !== 'connect') return json({ error: 'Pedido no válido' }, 400);
    try { return await connect(req); } catch (e) { console.error(e); return json({ error: 'No se pudo conectar. Inténtalo de nuevo.' }, 500); }
  }
  if (!TOKEN || secret !== await hookSecret()) return json({ error: 'No autorizado' }, 401);
  // si algo falla antes de reservar el mensaje, Telegram lo reenvia; si ya se reservo, no se repite
  try { await handle(await req.json()); } catch (e) { console.error(e); return json({ ok: false }, 500); }
  return json({ ok: true });
});
