// Datos: Supabase + copia local + cola de cambios pendientes (para que nada se pierda sin internet)
const URL_ = 'https://nbnnpxqytyfkikxybljk.supabase.co';
const KEY_ = 'sb_publishable_rxbWeCK4PIGIs5XDx1HFgA_e9x56kMk';
// lo que traia el enlace de recuperacion, antes de que Supabase limpie la direccion
const hash = new URLSearchParams(location.hash.slice(1));
export const link = { token: hash.get('recuperar'), recovery: hash.get('type') === 'recovery', couple: hash.get('pareja'), failed: hash.has('error_code') || hash.has('error') };
const lib = window.supabase || null;
export const sb = lib ? lib.createClient(URL_, KEY_) : null;

// key: como se identifica cada fila; el orden es el orden de guardado (primero padres, luego hijos)
const TABLES = {
  habits: { key: (r) => r.id },
  habit_logs: { key: (r) => r.habit_id + '|' + r.log_date, conflict: 'habit_id,log_date', match: (r) => ({ habit_id: r.habit_id, log_date: r.log_date }) },
  user_progress: { key: () => 'yo', conflict: 'user_id' },
  friends: { key: (r) => r.id },
  recurring_transactions: { key: (r) => r.id },
  transactions: { key: (r) => r.id },
  debts: { key: (r) => r.id },
  budgets: { key: (r) => r.category, conflict: 'user_id,category', match: (r) => ({ category: r.category }) },
  savings_goals: { key: (r) => r.id },
  couple_members: { key: (r) => r.user_id, shared: true },
  shared_expenses: { key: (r) => r.id, shared: true },
  fx_rates: { key: (r) => r.day, shared: true }
};
const NAMES = Object.keys(TABLES);
export const state = { user: null, status: 'ok' };
for (const n of NAMES) state[n] = [];

const listeners = { change: () => {}, error: () => {} };
export const on = (ev, fn) => { listeners[ev] = fn; };
let lastId = 0;
export const newId = () => (lastId = Math.max(lastId + 1, Date.now() * 1000));

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin espacio */ } };
const cacheKey = () => 'lifeos_v2_' + state.user.id;
const boxKey = () => 'lifeos_pendientes_' + state.user.id;
const cache = () => state.user && write(cacheKey(), Object.fromEntries(NAMES.map((n) => [n, state[n]])));

const index = (n) => new Map(state[n].map((r) => [String(TABLES[n].key(r)), JSON.stringify(r)]));
const snapshot = () => Object.fromEntries(NAMES.map((n) => [n, index(n)]));

function applyAndQueue(changes) {
  const ops = [];
  for (const n of NAMES) for (const c of changes) if (c.table === n && c.after) ops.push({ t: n, up: JSON.parse(c.after) });
  for (const n of [...NAMES].reverse()) for (const c of changes) if (c.table === n && !c.after) {
    const r = JSON.parse(c.before);
    ops.push({ t: n, del: TABLES[n].match ? TABLES[n].match(r) : { id: r.id } });
  }
  write(boxKey(), [...read(boxKey(), []), ...ops]);
  cache();
  flush();
}

// Unico camino para cambiar datos: compara antes/despues, guarda la diferencia y devuelve como deshacerla
export function mutate(fn) {
  const before = snapshot();
  const result = fn(state);
  const changes = [];
  for (const n of NAMES) {
    const now = index(n);
    for (const [k, v] of now) if (before[n].get(k) !== v) changes.push({ table: n, key: k, before: before[n].get(k) || null, after: v });
    for (const [k, v] of before[n]) if (!now.has(k)) changes.push({ table: n, key: k, before: v, after: null });
  }
  if (changes.length) applyAndQueue(changes);
  listeners.change();
  const undo = () => {
    const back = changes.map((c) => ({ ...c, before: c.after, after: c.before }));
    for (const c of back) {
      state[c.table] = state[c.table].filter((r) => String(TABLES[c.table].key(r)) !== c.key);
      if (c.after) state[c.table].push(JSON.parse(c.after));
    }
    applyAndQueue(back);
    listeners.change();
  };
  return { changed: changes.length > 0, undo, result };
}

let flushing = null;
export function flush() {
  if (!flushing) flushing = doFlush().finally(() => { flushing = null; });
  return flushing;
}
async function doFlush() {
  while (state.user) {
    const op = read(boxKey(), [])[0];
    if (!op) return setStatus('ok');
    if (!navigator.onLine) return setStatus('offline');
    setStatus('saving');
    let res;
    try {
      if (op.up) res = await sb.from(op.t).upsert(TABLES[op.t].shared ? op.up : { ...op.up, user_id: state.user.id }, TABLES[op.t].conflict ? { onConflict: TABLES[op.t].conflict } : undefined);
      else {
        let q = sb.from(op.t).delete();
        for (const [c, v] of Object.entries(op.del)) q = q.eq(c, v);
        res = await (TABLES[op.t].shared ? q : q.eq('user_id', state.user.id));
      }
    } catch (e) { res = { error: e }; }
    // sin codigo = no llego al servidor: se queda en la cola y se reintenta
    if (res.error && !res.error.code) return setStatus('offline');
    write(boxKey(), read(boxKey(), []).slice(1));
    if (res.error) {
      console.error('No se guardo en ' + op.t, res.error);
      listeners.error('Un cambio no se pudo guardar: ' + res.error.message);
    }
  }
}
function setStatus(s) { if (state.status !== s) { state.status = s; listeners.change('status'); } }

async function fetchAll(table, filter = (q) => q) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const base = sb.from(table).select('*');
    const { data, error } = await filter(TABLES[table].shared ? base : base.eq('user_id', state.user.id)).range(from, from + 999);
    if (error && TABLES[table].shared && ['PGRST205', '42P01'].includes(error.code)) return []; // el modo pareja aun no esta activado en la base
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

export function loadLocal() {
  const saved = read(cacheKey(), null);
  if (saved) for (const n of NAMES) state[n] = saved[n] || [];
  return !!saved;
}

let loading = null;
export function load() {
  if (!loading) loading = doLoad().finally(() => { loading = null; });
  return loading;
}
async function doLoad() {
  await flush();
  const user = state.user;
  if (!user || read(boxKey(), []).length) return false;
  try {
    // registra los pagos fijos que ya tocaban (lo hace la base, asi nunca se duplican)
    const { error } = await sb.rpc('generate_recurring', { p_today: localDate() });
    if (error) console.error('Pagos fijos:', error);
    const since = new Date(); since.setDate(since.getDate() - 400);
    const month = new Date(); month.setDate(month.getDate() - 60);
    const order = { fx_rates: (q) => q.gte('day', localDate(month)).order('day'), habit_logs: (q) => q.gte('log_date', localDate(since)).order('log_date') };
    const all = await Promise.all(NAMES.map((n) => fetchAll(n, order[n] || (n === 'budgets' ? (q) => q.order('category') : n === 'user_progress' || n === 'couple_members' ? undefined : (q) => q.order('id')))));
    // si cambiaste algo mientras descargaba, no lo pisamos
    if (state.user !== user || read(boxKey(), []).length) return false;
    NAMES.forEach((n, i) => { state[n] = all[i]; });
    cache();
    setStatus('ok');
    listeners.change();
    return true;
  } catch (e) {
    console.error('No se pudo cargar:', e);
    setStatus('offline');
    return false;
  }
}

export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
