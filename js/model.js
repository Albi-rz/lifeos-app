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
// soles por dolar mas reciente (null si aun no hay)
export const rate = () => state.fx_rates.reduce((a, r) => (!a || r.day > a.day ? r : a), null)?.usd_pen || null;
export const rateInfo = () => state.fx_rates.reduce((a, r) => (!a || r.day > a.day ? r : a), null);
// el cambio de ese dia o el anterior mas cercano que tengamos
export function rateOn(day) {
  const old = state.fx_rates.filter((r) => r.day <= day).reduce((a, r) => (!a || r.day > a.day ? r : a), null);
  return old?.usd_pen || state.fx_rates.reduce((a, r) => (!a || r.day < a.day ? r : a), null)?.usd_pen || null;
}
// si no guardamos esa fecha, la busca en el historico
export async function findRate(day) {
  const has = state.fx_rates.find((r) => r.day === day);
  if (has || day >= localDate()) return has?.usd_pen || rate();
  try {
    const r = await fetch(`https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${day}/v1/currencies/usd.min.json`);
    const n = Number((await r.json()).usd.pen);
    if (r.ok && n > 2 && n < 8) return Math.round(n * 10000) / 10000;
  } catch { /* sin internet o sin dato: usamos el mas cercano */ }
  return rateOn(day);
}
// dolares de un gasto si su monto en soles sigue siendo la conversion (si lo corregiste a mano, ya es en soles)
const usdOf = (t) => (t.usd && rate() && Math.abs(Math.abs(t.amount) - t.usd * rate()) < 0.02 ? t.usd : null);
export const usdLeft = (d) => (d.usd ? money(d.usd - (d.usd_paid || 0)) : 0);
export const usdOwed = (friendId, owe = true) => money(state.debts.filter((d) => d.friend_id === friendId && isOwe(d) === owe && pending(d) > 0).reduce((a, d) => a + usdLeft(d), 0));
// pone lo que debes en dolares al cambio 'r'
export function revalue(friendId, r, owe = true) {
  for (const d of state.debts) if (d.friend_id === friendId && isOwe(d) === owe && d.usd && usdLeft(d) > 0) {
    d.amount = money((d.paid_amount || 0) + usdLeft(d) * r);
    const t = state.transactions.find((x) => x.id === d.transaction_id);
    if (t && owe) t.amount = -d.amount;
  }
}
export const recPen = (r) => (r.currency === 'USD' ? money(Math.abs(r.amount) * (rate() || 0)) : Math.abs(r.amount));
export const isOwe = (d) => d.direction === 'owe'; // lo debes tu; lo demas te lo deben
export const debtsOf = (txId) => state.debts.filter((d) => d.transaction_id === txId && !isOwe(d));
export const oweOf = (txId) => state.debts.find((d) => d.transaction_id === txId && isOwe(d));
export const pending = (d) => money(d.amount - (d.paid_amount || 0));
export const friendById = (id) => state.friends.find((f) => f.id === id);
export const friendByName = (n) => findFriend(state.friends, n);
export const lent = (t) => money(debtsOf(t.id).reduce((a, d) => a + d.amount, 0));
export const mine = (t) => money(Math.abs(t.amount) - lent(t));

export function monthSummary(month) {
  const tx = monthTx(month);
  const debtSum = new Map();
  const byOther = new Set();
  for (const d of state.debts) if (isOwe(d)) byOther.add(d.transaction_id); else if (d.transaction_id) debtSum.set(d.transaction_id, (debtSum.get(d.transaction_id) || 0) + d.amount);
  const s = { income: 0, paid: 0, own: 0, lent: 0, owed: 0, cats: {}, count: tx.length };
  for (const t of tx) {
    const a = Math.abs(t.amount);
    if (t.type === 'income') { s.income += a; continue; }
    const l = debtSum.get(t.id) || 0;
    if (byOther.has(t.id)) s.owed += a; else s.paid += a;
    s.lent += l; s.own += a - l;
    s.cats[t.category] = (s.cats[t.category] || 0) + a - l;
  }
  s.shared = 0;
  for (const e of sharedMonth(month)) {
    const a = sharedMine(e);
    if (!a) continue;
    s.shared += a; s.own += a; s.count++; s.cats[e.category] = (s.cats[e.category] || 0) + a;
  }
  for (const k of ['income', 'shared', 'paid', 'own', 'lent', 'owed']) s[k] = money(s[k]);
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
    const same = d.transaction_id && state.debts.find((x) => x.friend_id === to.id && x.transaction_id === d.transaction_id && isOwe(x) === isOwe(d));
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

export function makeTx({ name, category, amount, type, day, recurring_id, usd }) {
  const today = localDate();
  const at = day && day !== today ? toDate(day) : new Date();
  const t = {
    id: newId(), name, category, type, amount: type === 'income' ? Math.abs(amount) : -Math.abs(amount),
    icon: type === 'income' ? '💰' : '💳', iconbg: type === 'income' ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)', created_at: at.toISOString()
  };
  if (recurring_id) t.recurring_id = recurring_id;
  if (usd) t.usd = usd;
  state.transactions.push(t);
  return t;
}

// deja las deudas de un gasto exactamente como 'shares', sin perder lo que ya te pagaron
export function setShares(t, shares) {
  const want = new Map(shares.map((s) => [ensureFriend(s.name).id, s.amount]));
  if (want.size && oweOf(t.id)) throw new Error('Ese gasto lo pagó otra persona. Primero cambia quién pagó.');
  state.debts = state.debts.filter((d) => d.transaction_id !== t.id || isOwe(d) || want.has(d.friend_id));
  for (const [friend_id, amount] of want) {
    const d = state.debts.find((x) => x.transaction_id === t.id && x.friend_id === friend_id && !isOwe(x));
    if (d) {
      const wasPaid = pending(d) <= 0;
      d.amount = amount; d.paid_amount = wasPaid ? amount : Math.min(d.paid_amount || 0, amount);
      if (pending(d) > 0) d.paid_at = null;
    } else state.debts.push({ id: newId(), friend_id, transaction_id: t.id, concept: t.name, amount, paid_amount: 0, paid_at: null, debt_date: txDay(t), direction: 'lent' });
  }
}
const newDebt = (friend_id, transaction_id, concept, amount, day, direction = 'lent', usd = null) => ({ usd, usd_paid: 0, id: newId(), friend_id, transaction_id, concept, amount, paid_amount: 0, paid_at: null, debt_date: day, direction });
export function addDebt({ name, concept, amount, day, direction, usd }) { state.debts.push(newDebt(ensureFriend(name).id, null, concept, amount, day, direction, usd || null)); }
// quien pago este gasto: null = tu. El monto del gasto es solo tu parte y eso es lo que debes
export function setPayer(t, friend, fixed = false) {
  const old = oweOf(t.id), amount = Math.abs(t.amount);
  if (!friend) { if (old) state.debts = state.debts.filter((d) => d !== old); return; }
  if (debtsOf(t.id).length) throw new Error('Si pagó otra persona, tus amigos no te deben a ti. Quita primero lo que te deben.');
  if (old && old.friend_id === friend.id) return syncDebtInfo(t);
  if (old) state.debts = state.debts.filter((d) => d !== old);
  state.debts.push(newDebt(friend.id, t.id, t.name, amount, txDay(t), 'owe', fixed ? null : usdOf(t)));
}
// texto de la columna Amigos: "Jason 15, Aldair 20" (te deben) o "Pagó Jason" (le debes)
export const payerIn = (text) => String(text || '').trim().match(/^(?:lo\s+)?pag[oó]\s+([^\d,]+)$/iu)?.[1].trim() || null;
export function syncDebtInfo(t) {
  const o = oweOf(t.id);
  if (o && o.amount !== Math.abs(t.amount)) {
    const done = pending(o) <= 0;
    o.usd = usdOf(t); o.usd_paid = done && o.usd ? o.usd : 0;
    o.amount = Math.abs(t.amount); o.paid_amount = done ? o.amount : Math.min(o.paid_amount || 0, o.amount);
  }
  if (o) { o.concept = t.name; o.debt_date = txDay(t); }
  for (const d of debtsOf(t.id)) { d.concept = t.name; d.debt_date = txDay(t); }
}
export function removeTx(id) {
  state.transactions = state.transactions.filter((t) => t.id !== id);
  state.debts = state.debts.filter((d) => d.transaction_id !== id);
}

export function payDebt(d, amount = pending(d), day = null) {
  const before = pending(d);
  if (d.usd) d.usd_paid = amount >= before ? d.usd : money((d.usd_paid || 0) + (usdLeft(d) * amount) / before);
  d.paid_amount = money(Math.min(d.amount, (d.paid_amount || 0) + amount));
  d.paid_at = (day && day !== localDate() ? toDate(day) : new Date()).toISOString();
}
// reparte un pago entre lo mas antiguo primero; devuelve lo que sobro
export function payFriend(friendId, amount, owe = false, day = null) {
  const open = state.debts.filter((d) => d.friend_id === friendId && isOwe(d) === owe && pending(d) > 0).sort((a, b) => a.debt_date.localeCompare(b.debt_date) || a.id - b.id);
  let left = amount ?? Infinity, used = 0;
  for (const d of open) {
    if (left <= 0) break;
    const x = Math.min(pending(d), left);
    payDebt(d, x, day); left = money(left - x); used = money(used + x);
  }
  return used;
}
export const oweTo = (friendId) => money(state.debts.filter((d) => d.friend_id === friendId && isOwe(d)).reduce((a, d) => a + pending(d), 0));
export const owedBy = (friendId) => money(state.debts.filter((d) => d.friend_id === friendId && !isOwe(d)).reduce((a, d) => a + pending(d), 0));

// aplica lo que entendio parseEntry; devuelve el texto para el aviso
export function applyEntry(p) {
  const day = localDate(p.date);
  if (p.kind === 'expense' || p.kind === 'income') {
    const t = makeTx({ name: p.concept, category: p.category, amount: p.amount, type: p.kind, day, usd: p.usd });
    if (p.shares?.length) setShares(t, p.shares);
    return `${p.concept} guardado`;
  }
  if (p.kind === 'debt') {
    for (const s of p.shares) addDebt({ name: s.name, concept: p.concept, amount: s.amount, day, usd: s.usd });
    return 'Deuda guardada';
  }
  if (p.kind === 'owe') {
    if (p.loan) addDebt({ name: p.friend, concept: p.concept, amount: p.amount, day, direction: 'owe', usd: p.ownRate ? null : p.usd });
    else setPayer(makeTx({ name: p.concept, category: p.category, amount: p.amount, type: 'expense', day, usd: p.usd }), ensureFriend(p.friend), p.ownRate);
    return `Le debes S/ ${p.amount} a ${friendByName(p.friend).name}`;
  }
  if (p.kind === 'mypay') {
    const f = friendByName(p.friend);
    if (!f) throw new Error(`No tienes a nadie llamado ${p.friend}.`);
    const n = oweTo(f.id);
    if (n <= 0) throw new Error(`No le debes nada a ${f.name}.`);
    if (p.amount && p.amount > n) throw new Error(`A ${f.name} solo le debes S/ ${n}.`);
    payFriend(f.id, p.amount, true);
    return `Tu pago a ${f.name}, guardado`;
  }
  if (p.kind === 'shared') { addShared({ concept: p.concept, category: p.category, amount: p.amount, other: p.other, day, payer: p.byPartner ? couple()?.other?.user_id : undefined }); return `${p.concept} guardado para los dos`; }
  if (p.kind === 'sharedpay') {
    const c = couple(), owed = p.mine ? -balance() : balance();
    if (owed <= 0) throw new Error(p.mine ? `No le debes nada a ${c.other.name}.` : `${c.other.name} no te debe nada.`);
    const n = p.amount ?? owed;
    if (n > owed) throw new Error(p.mine ? `A ${c.other.name} solo le debes S/ ${owed}.` : `${c.other.name} solo te debe S/ ${owed}.`);
    addShared({ concept: 'Pago', amount: n, other: n, day, payer: p.mine ? c.me.user_id : c.other.user_id, kind: 'payment' });
    return p.mine ? `Tu pago a ${c.other.name}, guardado` : `Pago de ${c.other.name} guardado`;
  }
  const f = friendByName(p.friend);
  if (!f) throw new Error(`No tienes a nadie llamado ${p.friend}.`);
  if (p.ownRate) revalue(f.id, p.rate, false);
  if (owedBy(f.id) <= 0) throw new Error(`${f.name} no te debe nada.`);
  if (p.amount && p.amount > owedBy(f.id)) throw new Error(`${f.name} solo te debe S/ ${owedBy(f.id)}.`);
  payFriend(f.id, p.amount);
  return `Pago de ${f.name} guardado`;
}

export function sharesText(t) {
  const o = oweOf(t.id);
  if (o) return `Pagó ${friendById(o.friend_id)?.name || '?'}`;
  return debtsOf(t.id).map((d) => `${friendById(d.friend_id)?.name || '?'} ${d.amount}`).join(', ');
}
export { guessCategory };
