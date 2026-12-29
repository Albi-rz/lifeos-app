// Reglas de plata: que es gasto tuyo, que te deben, cuando toca el proximo pago
import { state, newId, localDate } from './store.js';
import { norm, money, guessCategory, findFriend, similarFriend } from './parser.js';

export const CAT_COLOR = { Comida: '#E8743B', Vivienda: '#7A5AE0', Transporte: '#2C8FD6', Entretenimiento: '#D6409F', Salud: '#12A594', Educacion: '#C99A06', Ropa: '#B4637A', Servicios: '#5B7083' };
export const catColor = (c) => CAT_COLOR[c] || '#8A93A8';
export const catLabel = (c) => (c === 'Educacion' ? 'Educación' : c);
export const FRIEND_COLORS = ['#0E8F73', '#C2410C', '#B4338A', '#1D74C4', '#8A6A00', '#6D4AD9', '#A83250', '#3F7A1F'];

export const FREQ = {
  weekly: { label: 'Semanal', every: 'cada semana', days: 7, perMonth: 52 / 12 },
  monthly: { label: 'Mensual', every: 'cada mes', months: 1, perMonth: 1 },
  bimonthly: { label: 'Bimestral', every: 'cada 2 meses', months: 2, perMonth: 1 / 2 },
  quarterly: { label: 'Trimestral', every: 'cada 3 meses', months: 3, perMonth: 1 / 3 },
  semiannual: { label: 'Semestral', every: 'cada 6 meses', months: 6, perMonth: 1 / 6 },
  annual: { label: 'Anual', every: 'cada año', months: 12, perMonth: 1 / 12 }
};

export const toDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
export const txDay = (t) => localDate(new Date(t.created_at));
export const inMonth = (day, month) => day.slice(0, 7) === month;
export const monthTx = (month) => state.transactions.filter((t) => inMonth(txDay(t), month));
export const debtsOf = (txId) => state.debts.filter((d) => d.transaction_id === txId);
export const pending = (d) => money(d.amount - (d.paid_amount || 0));
export const friendById = (id) => state.friends.find((f) => f.id === id);
export const friendByName = (n) => findFriend(state.friends, n);
export const lent = (t) => money(debtsOf(t.id).reduce((a, d) => a + d.amount, 0));
export const mine = (t) => money(Math.abs(t.amount) - lent(t));

export function monthSummary(month) {
  const tx = monthTx(month);
  const debtSum = new Map();
  for (const d of state.debts) if (d.transaction_id) debtSum.set(d.transaction_id, (debtSum.get(d.transaction_id) || 0) + d.amount);
  const s = { income: 0, paid: 0, own: 0, lent: 0, cats: {}, count: tx.length };
  for (const t of tx) {
    const a = Math.abs(t.amount);
    if (t.type === 'income') { s.income += a; continue; }
    const l = debtSum.get(t.id) || 0;
    s.paid += a; s.lent += l; s.own += a - l;
    s.cats[t.category] = (s.cats[t.category] || 0) + a - l;
  }
  s.shared = 0;
  for (const e of sharedMonth(month)) {
    const a = sharedMine(e);
    if (!a) continue;
    s.shared += a; s.own += a; s.count++; s.cats[e.category] = (s.cats[e.category] || 0) + a;
  }
  for (const k of ['income', 'shared', 'paid', 'own', 'lent']) s[k] = money(s[k]);
  return s;
}

// ---- pareja ----
export function couple() {
  const me = state.couple_members.find((m) => m.user_id === state.user?.id && !m.left_at), other = state.couple_members.find((m) => m.user_id !== state.user?.id);
  return me ? { me, other, open: !!other && !other.left_at } : null;
}
export const partnerName = () => { const c = couple(); return c?.open ? c.other.name : null; };
export const paidByMe = (e) => e.payer === state.user.id;
export const sharedMine = (e) => (e.kind === 'payment' ? 0 : money(paidByMe(e) ? e.amount - e.other_share : e.other_share));
export const sharedMonth = (month) => state.shared_expenses.filter((e) => inMonth(e.day, month));
export const balance = () => money(state.shared_expenses.reduce((a, e) => a + (paidByMe(e) ? e.other_share : -e.other_share), 0));
export function addShared({ concept, category = 'Otra', amount, other, day, payer = state.user.id, kind = 'expense' }) {
  const c = couple();
  if (!c?.open) throw new Error('Primero invita a tu pareja en Amigos.');
  const e = { id: newId(), couple_id: c.me.couple_id, payer, kind, concept, category, amount, other_share: other, day };
  state.shared_expenses.push(e);
  return e;
}

export function ensureFriend(name) {
  const f = friendByName(name);
  if (f) return f;
  const like = similarFriend(state.friends, name);
  if (like) throw new Error(`"${name.trim()}" se parece a ${like.name}. Corrígelo, o si es otra persona agrégala primero en Amigos.`);
  return addFriend(name);
}
export function addFriend(name, aliases = [], phone = null) {
  const f = { id: newId(), name: name.trim(), color: FRIEND_COLORS[state.friends.length % FRIEND_COLORS.length], aliases, phone };
  state.friends.push(f);
  return f;
}
// pasa todo lo de 'from' a 'to' y guarda el nombre viejo como apodo
export function mergeFriends(from, to) {
  for (const d of state.debts.filter((x) => x.friend_id === from.id)) {
    const same = d.transaction_id && state.debts.find((x) => x.friend_id === to.id && x.transaction_id === d.transaction_id);
    if (same) {
      same.amount = money(same.amount + d.amount); same.paid_amount = money((same.paid_amount || 0) + (d.paid_amount || 0));
      if (pending(same) > 0) same.paid_at = null;
      state.debts = state.debts.filter((x) => x !== d);
    } else d.friend_id = to.id;
  }
  const have = new Set([norm(to.name)]);
  to.aliases = [...(to.aliases || []), from.name, ...(from.aliases || [])].filter((a) => !have.has(norm(a)) && have.add(norm(a)));
  to.phone ||= from.phone || null;
  state.friends = state.friends.filter((f) => f !== from);
}

export function makeTx({ name, category, amount, type, day, recurring_id }) {
  const today = localDate();
  const at = day && day !== today ? toDate(day) : new Date();
  const t = {
    id: newId(), name, category, type, amount: type === 'income' ? Math.abs(amount) : -Math.abs(amount),
    icon: type === 'income' ? '💰' : '💳', iconbg: type === 'income' ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)', created_at: at.toISOString()
  };
  if (recurring_id) t.recurring_id = recurring_id;
  state.transactions.push(t);
  return t;
}

// deja las deudas de un gasto exactamente como 'shares', sin perder lo que ya te pagaron
export function setShares(t, shares) {
  const want = new Map(shares.map((s) => [ensureFriend(s.name).id, s.amount]));
  state.debts = state.debts.filter((d) => d.transaction_id !== t.id || want.has(d.friend_id));
  for (const [friend_id, amount] of want) {
    const d = state.debts.find((x) => x.transaction_id === t.id && x.friend_id === friend_id);
    if (d) {
      const wasPaid = pending(d) <= 0;
      d.amount = amount; d.paid_amount = wasPaid ? amount : Math.min(d.paid_amount || 0, amount);
      if (pending(d) > 0) d.paid_at = null;
    } else state.debts.push({ id: newId(), friend_id, transaction_id: t.id, concept: t.name, amount, paid_amount: 0, paid_at: null, debt_date: txDay(t) });
  }
}
export function syncDebtInfo(t) {
  for (const d of debtsOf(t.id)) { d.concept = t.name; d.debt_date = txDay(t); }
}
export function removeTx(id) {
  state.transactions = state.transactions.filter((t) => t.id !== id);
  state.debts = state.debts.filter((d) => d.transaction_id !== id);
}

export function payDebt(d, amount = pending(d)) {
  d.paid_amount = money(Math.min(d.amount, (d.paid_amount || 0) + amount));
  d.paid_at = new Date().toISOString();
}
// reparte un pago entre lo mas antiguo primero; devuelve lo que sobro
export function payFriend(friendId, amount) {
  const open = state.debts.filter((d) => d.friend_id === friendId && pending(d) > 0).sort((a, b) => a.debt_date.localeCompare(b.debt_date) || a.id - b.id);
  let left = amount ?? Infinity, used = 0;
  for (const d of open) {
    if (left <= 0) break;
    const x = Math.min(pending(d), left);
    payDebt(d, x); left = money(left - x); used = money(used + x);
  }
  return used;
}
export const owedBy = (friendId) => money(state.debts.filter((d) => d.friend_id === friendId).reduce((a, d) => a + pending(d), 0));

// aplica lo que entendio parseEntry; devuelve el texto para el aviso
export function applyEntry(p) {
  const day = localDate(p.date);
  if (p.kind === 'expense' || p.kind === 'income') {
    const t = makeTx({ name: p.concept, category: p.category, amount: p.amount, type: p.kind, day });
    if (p.shares?.length) setShares(t, p.shares);
    return `${p.concept} guardado`;
  }
  if (p.kind === 'debt') {
    for (const s of p.shares) state.debts.push({ id: newId(), friend_id: ensureFriend(s.name).id, transaction_id: null, concept: p.concept, amount: s.amount, paid_amount: 0, paid_at: null, debt_date: day });
    return 'Deuda guardada';
  }
  if (p.kind === 'shared') { addShared({ concept: p.concept, category: p.category, amount: p.amount, other: p.other, day }); return `${p.concept} guardado para los dos`; }
  if (p.kind === 'sharedpay') {
    const c = couple(), owed = balance();
    if (owed <= 0) throw new Error(`${c.other.name} no te debe nada.`);
    const n = p.amount ?? owed;
    if (n > owed) throw new Error(`${c.other.name} solo te debe S/ ${owed}.`);
    addShared({ concept: 'Pago', amount: n, other: n, day, payer: c.other.user_id, kind: 'payment' });
    return `Pago de ${c.other.name} guardado`;
  }
  const f = friendByName(p.friend);
  if (!f) throw new Error(`No tienes a nadie llamado ${p.friend}.`);
  if (owedBy(f.id) <= 0) throw new Error(`${f.name} no te debe nada.`);
  if (p.amount && p.amount > owedBy(f.id)) throw new Error(`${f.name} solo te debe S/ ${owedBy(f.id)}.`);
  payFriend(f.id, p.amount);
  return `Pago de ${f.name} guardado`;
}

export function sharesText(t) {
  return debtsOf(t.id).map((d) => `${friendById(d.friend_id)?.name || '?'} ${d.amount}`).join(', ');
}
export { guessCategory };
