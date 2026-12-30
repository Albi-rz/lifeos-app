// Avisos por Telegram: que toca pagar mañana y el cierre del mes
import { createClient } from 'npm:@supabase/supabase-js@2';

const APP = 'https://albi-rz.github.io/lifeos-app/';
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const money = (n: number) => Math.round(n * 100) / 100;
const S = (n: number) => `S/ ${money(n).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(money(n)) ? 0 : 2, maximumFractionDigits: 2 })}`;
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre'];
const monthName = (m: string) => MONTHS[Number(m.slice(5, 7)) - 1];
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const addMonths = (m: string, n: number) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
const limaToday = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
function must<T>(r: { data: T; error: { message: string } | null }): T { if (r.error) throw new Error(r.error.message); return r.data; }
async function all(make: () => any): Promise<any[]> {
  const rows: any[] = [];
  for (let i = 0; ; i += 1000) { const p = must(await make().range(i, i + 999)) as any[]; rows.push(...p); if (p.length < 1000) return rows; }
}

// true = entregado o imposible de entregar (nos bloquearon); false = conviene reintentar
async function send(chat_id: number, text: string, view: string) {
  try {
    const r = await fetch(`https://api.telegram.org/bot${Deno.env.get('TELEGRAM_BOT_TOKEN')}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id, text, reply_markup: { inline_keyboard: [[{ text: 'Abrir LifeOS', url: `${APP}?ver=${view}` }]] } })
    });
    if (!r.ok) console.error('Telegram respondio', r.status);
    return r.ok || r.status === 403 || r.status === 400;
  } catch (e) { console.error('Telegram no responde', (e as Error).name); return false; }
}

// tipo de cambio de ahora; tambien pone al dia lo que se debe en dolares: una fuente y, si falla, la de respaldo
async function refreshRate(today: string) {
  const sources: [string, (j: any) => number][] = [
    ['https://api.coinbase.com/v2/exchange-rates?currency=USD', (j) => j.data?.rates?.PEN],
    ['https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json', (j) => j.usd?.pen]
  ];
  for (const [url, pick] of sources) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
      const n = Number(pick(await r.json()));
      if (!r.ok || !(n > 2 && n < 8)) throw new Error('respuesta rara');
      must(await db.rpc('save_usd_rate', { p_day: today, p_rate: Math.round(n * 10000) / 10000 }));
      return n;
    } catch (e) { console.error('Cambio', new URL(url).host, (e as Error).message); }
  }
  return null;
}
const rateOf = async (day: string) => Number(must(await db.rpc('usd_rate', { p_day: day }))) || null;
// deja los pagos en soles y recuerda los dolares para mostrarlos
const inSoles = (rows: any[], rate: number | null) => rows.map((r) => (r.currency === 'USD' ? { ...r, usd: Math.abs(r.amount), amount: rate ? money(Math.abs(r.amount) * rate) : 0 } : r));

function billsText(rows: any[], title: string, withDate = false) {
  const line = (r: any) => `${r.name}: ${r.usd ? `US$ ${r.usd}${r.amount ? `, unos ${S(r.amount)}` : ''}` : S(Math.abs(r.amount))}${withDate ? ` (${r.next_date.slice(8)}/${r.next_date.slice(5, 7)})` : ''}`;
  const out = rows.filter((r) => r.type !== 'income'), inc = rows.filter((r) => r.type === 'income');
  const parts: string[] = [];
  if (out.length) parts.push(`${title} pagar:\n${out.map(line).join('\n')}${out.length > 1 ? `\nTotal: ${S(out.reduce((a, r) => a + Math.abs(r.amount), 0))}` : ''}`);
  if (inc.length) parts.push(`${title} cobrar:\n${inc.map(line).join('\n')}`);
  return parts.join('\n\n');
}

async function spent(user_id: string, month: string) {
  const from = `${month}-01T05:00:00Z`, to = `${addMonths(month, 1)}-01T05:00:00Z`;
  const tx = await all(() => db.from('transactions').select('id,amount,type,category').eq('user_id', user_id).gte('created_at', from).lt('created_at', to).order('id'));
  const ds = await all(() => db.from('debts').select('id,transaction_id,amount').eq('user_id', user_id).eq('direction', 'lent').not('transaction_id', 'is', null).gte('debt_date', `${month}-01`).lt('debt_date', `${addMonths(month, 1)}-01`).order('id'));
  const lent = new Map<number, number>();
  for (const d of ds) lent.set(d.transaction_id, (lent.get(d.transaction_id) ?? 0) + d.amount);
  const s = { own: 0, lent: 0, income: 0, cats: {} as Record<string, number>, count: tx.length, pair: null as any, both: 0 };
  for (const t of tx) {
    const a = Math.abs(t.amount), l = lent.get(t.id) ?? 0;
    if (t.type === 'income') { s.income += a; continue; }
    s.own += a - l; s.lent += l; s.cats[t.category] = (s.cats[t.category] ?? 0) + a - l;
  }
  const pr = await db.rpc('couple_summary', { p_user: user_id, p_from: `${month}-01`, p_to: `${addMonths(month, 1)}-01` });
  if (pr.error) console.error('Pareja:', pr.error.message); // lo personal sigue funcionando aunque esto falle
  s.pair = pr.error ? null : pr.data;
  for (const [c, n] of Object.entries(s.pair?.cats ?? {})) { s.both += Number(n); s.own += Number(n); s.cats[c] = (s.cats[c] ?? 0) + Number(n); s.count++; }
  return s;
}
async function closeText(user_id: string, month: string, partial = false) {
  const s = await spent(user_id, month), p = await spent(user_id, addMonths(month, -1));
  const fs = must(await db.from('friends').select('id,name').eq('user_id', user_id)) as any[];
  const ds = (await all(() => db.from('debts').select('id,friend_id,amount,paid_amount,direction').eq('user_id', user_id).order('id'))).filter((d) => d.amount > d.paid_amount);
  const by = (dir: string) => fs.map((f) => ({ name: f.name, n: money(ds.filter((d) => d.friend_id === f.id && d.direction === dir).reduce((a, d) => a + d.amount - d.paid_amount, 0)) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  const owe = by('lent'), mine = by('owe');
  if (!s.count && !owe.length && !mine.length) return '';
  const diff = !partial && p.own > 0 ? Math.round(((s.own - p.own) / p.own) * 100) : 0;
  const cats = Object.entries(s.cats).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, n]) => `${c === 'Educacion' ? 'Educación' : c}: ${S(n)}`);
  const left = money(s.income - s.own), bal = Number(s.pair?.balance ?? 0);
  return [
    `${partial ? `Así va ${monthName(month)}` : `Cierre de ${monthName(month)}`}`,
    `Gastaste ${S(s.own)}.${diff ? ` Es ${Math.abs(diff)}% ${diff > 0 ? 'más' : 'menos'} que en ${monthName(addMonths(month, -1))}.` : ''}${s.both ? `\nIncluye ${S(s.both)} de tu parte con ${s.pair.partner}.` : ''}${s.lent ? `\nAdemás pusiste ${S(s.lent)} por tus amigos.` : ''}${s.income ? `\nTe entraron ${S(s.income)}: ${left >= 0 ? `te quedaron ${S(left)}` : `te faltaron ${S(-left)}`}.` : ''}`,
    cats.length ? `En qué se fue más:\n${cats.join('\n')}` : '',
    owe.length ? `Todavía te deben:\n${owe.map((o) => `${o.name}: ${S(o.n)}`).join('\n')}` : bal || mine.length ? '' : 'Nadie te debe nada.',
    mine.length ? `Tú debes:\n${mine.map((o) => `${o.name}: ${S(o.n)}`).join('\n')}` : '',
    bal ? `En pareja, ${bal > 0 ? `${s.pair.partner} te debe ${S(bal)}` : `le debes ${S(-bal)} a ${s.pair.partner}`}.` : ''
  ].filter(Boolean).join('\n\n');
}

async function daily(today: string, dry: boolean) {
  const links = await all(() => db.from('telegram_links').select('*').order('chat_id'));
  const done = { cuentas: links.length, pagos: 0, cierres: 0, limites: 0, fallos: 0 };
  if (!dry) await refreshRate(today);
  const rate = await rateOf(today);
  // reserva el envio del dia; si Telegram falla lo suelta para el segundo intento
  const deliver = async (l: any, col: 'bills_sent' | 'close_sent', text: string, view: string) => {
    const got = must(await db.from('telegram_links').update({ [col]: today }).eq('chat_id', l.chat_id).or(`${col}.is.null,${col}.lt.${today}`).select('chat_id')) as any[];
    if (!got.length) return false;
    if (await send(l.chat_id, text, view)) return true;
    must(await db.from('telegram_links').update({ [col]: l[col] }).eq('chat_id', l.chat_id).select('chat_id'));
    done.fallos++;
    return false;
  };
  for (const l of links) {
    try {
      if (!dry) must(await db.rpc('generate_recurring', { p_today: today, p_user: l.user_id }));
      if (l.remind_bills) {
        const rows = must(await db.from('recurring_transactions').select('name,amount,type,next_date,currency').eq('user_id', l.user_id).not('active', 'is', false).eq('next_date', addDays(today, 1)).order('name')) as any[];
        if (rows.length && (dry || await deliver(l, 'bills_sent', billsText(inSoles(rows, rate), 'Mañana te toca'), 'fijos'))) done.pagos++;
      }
      if (l.remind_close && today.endsWith('-01')) {
        const text = await closeText(l.user_id, addMonths(today.slice(0, 7), -1));
        if (text && (dry || await deliver(l, 'close_sent', text, 'amigos'))) done.cierres++;
      }
      if (l.remind_budget && !dry) for (const a of must(await db.rpc('claim_budget_alerts', { p_user: l.user_id, p_day: today })) as any[] ?? []) {
        const cat = a.category === 'Educacion' ? 'Educación' : a.category, sp = Number(a.spent), top = Number(a.budget);
        const text = a.level === 100 ? `Llegaste a tu límite de ${cat}: ${S(sp)} de ${S(top)}.` : `Ojo, ${cat} va en ${Math.round((sp / top) * 100)}% de tu límite. Te quedan ${S(top - sp)} este mes.`;
        if (await send(l.chat_id, text, 'mes')) done.limites++;
        else { await db.from('budget_alerts').delete().eq('user_id', l.user_id).eq('month', `${today.slice(0, 7)}-01`).eq('category', a.category).eq('level', a.level); done.fallos++; }
      }
    } catch (e) { console.error(e); done.fallos++; }
  }
  return done;
}

async function sample(req: Request) {
  const { data: { user } } = await db.auth.getUser((req.headers.get('authorization') ?? '').replace(/^Bearer /i, ''));
  if (!user) return json({ error: 'Vuelve a entrar a LifeOS.' }, 401);
  if (!must(await db.rpc('phone_attempt', { p_phone: 'prueba ' + user.id, p_max: 3 }))) return json({ error: 'Ya pediste varias pruebas. Espera 15 minutos.' }, 429);
  const link = must(await db.from('telegram_links').select('chat_id').eq('user_id', user.id).maybeSingle()) as any;
  if (!link) return json({ error: 'Primero conecta Telegram.' }, 400);
  const today = limaToday();
  const rows = must(await db.from('recurring_transactions').select('name,amount,type,next_date,currency').eq('user_id', user.id).not('active', 'is', false).gte('next_date', today).lte('next_date', addDays(today, 30)).order('next_date')) as any[];
  const text = ['Prueba de avisos', rows.length ? billsText(inSoles(rows, await rateOf(today)), 'En los próximos 30 días te toca', true) : 'No tienes pagos fijos en los próximos 30 días.', await closeText(user.id, today.slice(0, 7), true)].filter(Boolean).join('\n\n');
  return await send(link.chat_id, text, 'mes') ? json({ ok: true }) : json({ error: 'Telegram no respondió. Inténtalo otra vez.' }, 502);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    if (body.action === 'test') return await sample(req);
    const key = req.headers.get('x-cron-key');
    if (!['daily', 'rate'].includes(body.action) || !key) return json({ error: 'No autorizado' }, 401);
    let valid = await db.rpc('check_cron_key', { p_key: key });
    // recien encendido, el reloj del servidor puede ir unas decimas adelantado
    if (valid.error) { await new Promise((ok) => setTimeout(ok, 1500)); valid = await db.rpc('check_cron_key', { p_key: key }); }
    if (!must(valid)) return json({ error: 'No autorizado' }, 401);
    if (body.action === 'rate') return json({ cambio: await refreshRate(limaToday()) });
    return json(await daily(limaToday(), body.dry === true));
  } catch (e) { console.error(e); return json({ error: 'No se pudo enviar. Inténtalo de nuevo.' }, 500); }
});
