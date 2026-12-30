import { sb, link, state, on, mutate, load, loadLocal, flush, newId, localDate } from './store.js';
import { fxText, parseEntry, parseAmount, parsePhone, norm, money, EXPENSE_CATS, INCOME_CATS } from './parser.js';
import * as M from './model.js';
import { mountSheet, isEditing, startNewRow, undo as undoSheet, pasteRows } from './sheet.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const S = (n) => `${n < 0 ? '−' : ''}S/ ${Math.abs(n).toLocaleString('es-PE', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
const D = (n) => `US$ ${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const dayLabel = (s) => { const t = localDate(); if (s === t) return 'Hoy'; const y = new Date(); y.setDate(y.getDate() - 1); if (s === localDate(y)) return 'Ayer'; return M.toDate(s).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', ...(s.slice(0, 4) !== t.slice(0, 4) && { year: 'numeric' }) }); };
const monthName = (m, year = true) => { const s = M.toDate(m + '-01').toLocaleDateString('es-PE', { month: 'long' }).toLowerCase(); return year ? `${s} ${m.slice(0, 4)}` : s; };
const capF = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const face = (f, cls = '') => `<span class="face ${cls}" style="--c:${esc(f.color)}" aria-hidden="true">${esc(f.name[0].toUpperCase())}</span>`;

const ui = { view: 'mes', month: localDate().slice(0, 7), query: '', auth: 'login', draft: '' };
const ICON = {
  mes: '<path d="M3 17V9m5 8V4m5 13v-6m4 6V7"/>', hoja: '<path d="M3 4h14v12H3zM3 8h14M3 12h14M8 4v12"/>',
  amigos: '<circle cx="7" cy="7" r="3"/><path d="M2 17c0-3 2-5 5-5s5 2 5 5M13 4.5a3 3 0 0 1 0 5M14.5 12.5c2 .5 3.5 2.2 3.5 4.5"/>',
  fijos: '<path d="M4 9a6 6 0 0 1 10.5-3.500L17 8M17 3.500V8h-4.500M16 11a6 6 0 0 1-10.5 3.500L3 12M3 16.500V12h4.5"/>', habitos: '<path d="m4 10.5 4 4L16 6"/>'
};
const NAV = [['mes', 'Mes'], ['hoja', 'Hoja'], ['amigos', 'Amigos'], ['fijos', 'Fijos'], ['habitos', 'Hábitos']];

const known = () => ({ friends: state.friends, partner: M.partnerName(), rate: M.rate(), rateOn: (d) => M.rateOn(localDate(d)) });
let toastT;
function toast(msg, kind, undo) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button">Deshacer</button>' : ''}`;
  if (undo) $('button', el).onclick = () => { undo(); toast('Deshecho'); };
  el.className = 'show'; clearTimeout(toastT);
  toastT = setTimeout(() => { el.className = ''; }, kind === 'warn' ? 9000 : undo || kind === 'error' ? 6000 : 2600);
}
function limits() {
  const s = M.monthSummary(localDate().slice(0, 7));
  return state.budgets.filter((b) => b.budget_limit > 0).map((b) => { const n = money(s.cats[b.category] || 0), p = n / b.budget_limit; return { c: b.category, n, b: b.budget_limit, level: p >= 1 ? 100 : p >= 0.8 ? 80 : 0 }; });
}
function change(fn, msg) {
  const keep = structuredClone(Object.fromEntries(['friends', 'debts', 'transactions', 'recurring_transactions', 'budgets', 'savings_goals', 'shared_expenses'].map((k) => [k, state[k]])));
  const before = limits();
  try {
    const m = mutate(fn), hit = limits().find((x) => x.level > (before.find((y) => y.c === x.c)?.level || 0));
    const warn = hit ? (hit.level === 100 ? `Pasaste tu límite de ${M.catLabel(hit.c)}: ${S(hit.n)} de ${S(hit.b)}` : `Ojo, ${M.catLabel(hit.c)} va en ${Math.round((hit.n / hit.b) * 100)}% de tu límite. Te quedan ${S(money(hit.b - hit.n))}`) : '';
    if (msg !== null) toast(warn ? `${msg || m.result}. ${warn}.` : msg || m.result, warn ? 'warn' : 'ok', m.undo);
    return m;
  } catch (e) { Object.assign(state, keep); toast(e.message, 'error'); return null; }
}

/* ---------- vistas ---------- */
function monthNav() {
  return `<div class="month"><button class="icon" data-a="month" data-d="-1" aria-label="Mes anterior">${chev('m12 5-5 5 5 5')}</button><b>${capF(monthName(ui.month))}</b><button class="icon" data-a="month" data-d="1" aria-label="Mes siguiente">${chev('m8 5 5 5-5 5')}</button></div>`;
}
const chev = (d) => `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;

function splitBar(own, shares, label = 'Tú') {
  const parts = [...(own > 0 ? [{ name: label, amount: own, me: true }] : []), ...shares];
  return `<div class="split">${parts.map((p) => `<span class="${p.me ? 'me' : ''}" style="flex-grow:${p.amount};${p.me ? '' : `--c:${esc(p.color)}`}" title="${esc(p.name)} ${S(p.amount)}"><em>${esc(p.name)}</em><em>${S(p.amount)}</em></span>`).join('')}</div>`;
}
const colorOf = (name, i = 0) => M.friendByName(name)?.color || M.FRIEND_COLORS[(state.friends.length + i) % M.FRIEND_COLORS.length];

const PAIR = '#B4338A';
// amigos para tocar en vez de escribir
function friendChips() {
  const v = ui.draft, cut = v.lastIndexOf(','), typed = cut < 0 ? '' : norm(v.slice(cut + 1));
  if ((!state.friends.length && !M.partnerName()) || !/\d/.test(v)) return '';
  const used = parseEntry(v, known()).shares?.map((s) => s.name) || [];
  const open = state.friends.filter((f) => !used.includes(f.name));
  const half = typed && !/\d/.test(typed);
  const list = (half ? open.filter((f) => [f.name, ...(f.aliases || [])].some((n) => norm(n).startsWith(typed))) : open).slice(0, 8);
  const pair = M.partnerName(), hasPair = pair && !['shared', 'sharedpay'].includes(parseEntry(v, known()).kind) && !used.length && (!half || norm(pair).startsWith(typed) || 'pareja'.startsWith(typed));
  const kind = parseEntry(v, known()).kind, canOther = !used.length && !half && ['expense', 'shared', 'error'].includes(kind) && !/pag[oó]|debo|mi parte/i.test(v);
  if (canOther && ui.payer) return `<div class="chips">${pair ? `<button type="button" class="chip" data-a="pickpayer"><i class="dot" style="background:${PAIR}"></i>Pagó ${esc(pair)}, a medias</button>` : ''}${state.friends.slice(0, 8).map((f) => `<button type="button" class="chip" data-a="pickpayer" data-id="${f.id}"><i class="dot" style="background:${esc(f.color)}"></i>Pagó ${esc(f.name)}</button>`).join('')}<button type="button" class="chip" data-a="newpayer">Otra persona</button><button type="button" class="chip" data-a="otherpaid">Pagué yo</button></div>`;
  if (/pag[oó]|debo|prest[oó]/i.test(v)) return '';
  const other = canOther ? '<button type="button" class="chip" data-a="otherpaid">Pagó otra persona</button>' : '';
  return list.length || hasPair || other ? `<div class="chips">${hasPair ? `<button type="button" class="chip" data-a="pickpair"><i class="dot" style="background:${PAIR}"></i>${esc(pair)}, a medias</button>` : ''}${list.map((f) => `<button type="button" class="chip" data-a="pick" data-id="${f.id}"><i class="dot" style="background:${esc(f.color)}"></i>${esc(f.name)}</button>`).join('')}${other}</div>` : '';
}
function notes(p) {
  return p.doubts.map((d) => `<div class="doubt"><span>¿"${esc(d.name)}" es ${esc(d.like.name)}?</span><button type="button" class="btn sm" data-a="same" data-n="${esc(d.name)}" data-id="${d.like.id}">Sí, es ${esc(d.like.name)}</button><button type="button" class="btn quiet sm" data-a="other" data-n="${esc(d.name)}">Es otra persona</button></div>`).join('')
    + (p.news.length && !['payment', 'mypay'].includes(p.kind) ? `<div class="read">Se agregará a tus amigos: ${esc(p.news.join(', '))}.</div>` : '');
}
const quickRead = () => { const v = ui.draft.trim() && parseEntry(ui.draft, known()); return readEntry() + (v?.usd ? `<div class="read">${D(v.usd)} son ${S(v.amount)} con el dólar a ${fxText(v.rate)}.${v.kind === 'owe' && !v.ownRate ? ' Se fija el día que pagues.' : ''}</div>` : '') + (v ? notes(v) : '') + friendChips(); };
function readEntry() {
  const v = ui.draft;
  if (!v.trim()) return `<div class="read">¿Pagó otro? Escribe "cena 60 pagó Jason, mi parte 20". También entiende "taxi 12 ayer" o "le pagué 20 a Jason".</div>`;
  const p = parseEntry(v, known());
  if (p.kind === 'error') return `<div class="read">${esc(p.message)}</div>`;
  const when = dayLabel(localDate(p.date));
  if (p.kind === 'mypay') return `<div class="read">Le pagaste a ${esc(p.friend)} ${p.amount ? S(p.amount) : 'todo lo que le debías'}.</div>`;
  if (p.kind === 'owe') return `<div class="read">${p.loan ? `${esc(p.friend)} te prestó` : `${esc(p.concept)}, ${esc(M.catLabel(p.category))}`}, ${when.toLowerCase()}. ${p.loan ? 'No cuenta como gasto.' : `Pagó ${esc(p.friend)}, tu parte cuenta en tu mes.`}</div>${splitBar(0, [{ name: `Le debes a ${p.friend}`, amount: p.amount, color: colorOf(p.friend) }])}`;
  if (p.kind === 'sharedpay' && p.mine) return `<div class="read">Le pagaste a ${esc(M.partnerName())} ${p.amount ? S(p.amount) : 'todo lo que le debías'}.</div>`;
  if (p.kind === 'shared' && p.byPartner) return `<div class="read">${esc(p.concept)}, ${esc(M.catLabel(p.category))}, ${when.toLowerCase()}. Pagó ${esc(M.partnerName())}: lo ven los dos.</div>${splitBar(p.other, p.amount - p.other > 0 ? [{ name: M.partnerName(), amount: money(p.amount - p.other), color: PAIR }] : [])}`;
  if (p.kind === 'sharedpay') return `<div class="read">${esc(M.partnerName())} te pagó ${p.amount ? S(p.amount) : 'todo lo que te debía'}.</div>`;
  if (p.kind === 'shared') return `<div class="read">${esc(p.concept)}, ${esc(M.catLabel(p.category))}, ${when.toLowerCase()}. En pareja: lo ven los dos.</div>${splitBar(money(p.amount - p.other), p.other ? [{ name: M.partnerName(), amount: p.other, color: PAIR }] : [])}`;
  if (p.kind === 'payment') return `<div class="read">${esc(p.friend)} te pagó ${p.amount ? S(p.amount) : 'todo lo que debía'}.</div>`;
  if (p.kind === 'debt') return `<div class="read">Te deben, por ${esc(p.concept.toLowerCase())}, ${when.toLowerCase()}.</div>${splitBar(0, p.shares.map((s, i) => ({ ...s, color: colorOf(s.name, i) })))}`;
  if (p.kind === 'income') return `<div class="read">Ingreso de ${S(p.amount)}: ${esc(p.concept)}, ${esc(M.catLabel(p.category))}, ${when.toLowerCase()}.</div>`;
  const own = money(p.amount - p.shares.reduce((a, s) => a + s.amount, 0));
  return `<div class="read">${esc(p.concept)}, ${esc(M.catLabel(p.category))}, ${when.toLowerCase()}.</div>${splitBar(own, p.shares.map((s, i) => ({ ...s, color: colorOf(s.name, i) })))}`;
}

function viewMes() {
  const s = M.monthSummary(ui.month), now = ui.month === localDate().slice(0, 7);
  const prev = shiftMonth(ui.month, -1), p = M.monthSummary(prev);
  const diff = p.own ? Math.round(((s.own - p.own) / p.own) * 100) : null;
  const lentBy = {};
  for (const t of M.monthTx(ui.month)) for (const d of M.debtsOf(t.id)) lentBy[d.friend_id] = (lentBy[d.friend_id] || 0) + d.amount;
  const debtTo = state.friends.map((f) => ({ f, n: M.oweTo(f.id) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  const owing = state.friends.map((f) => ({ f, n: M.owedBy(f.id) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  const pair = M.couple(), bal = pair?.other ? M.balance() : 0;
  if (bal) { const row = { f: { name: pair.other.name, color: PAIR }, n: Math.abs(bal), v: 'pareja' }; (bal > 0 ? owing : debtTo).push(row); }
  const cats = [...new Set([...Object.keys(s.cats), ...state.budgets.map((b) => b.category)])].map((c) => ({ c, n: s.cats[c] || 0, b: state.budgets.find((b) => b.category === c)?.budget_limit })).sort((a, b) => b.n - a.n);
  const max = Math.max(1, ...cats.map((c) => c.n));
  const last = M.monthTx(ui.month).sort((a, b) => M.txDay(b).localeCompare(M.txDay(a)) || b.id - a.id).slice(0, 6);
  const lim = new Date(); lim.setDate(lim.getDate() + 30);
  const soon = state.recurring_transactions.filter((r) => r.active !== false && r.next_date && r.next_date <= localDate(lim)).sort((a, b) => a.next_date.localeCompare(b.next_date)).slice(0, 5);
  return `
  <div class="top"><h1>Tu mes</h1><div class="month">${monthNav()}<button class="icon mobile-only" data-a="settings" aria-label="Ajustes">${chev('M4 6h12M4 10h12M4 14h12')}</button></div></div>
  <section class="quick"><form data-form="quick"><input name="q" aria-label="Registrar un movimiento" placeholder="cena 50, Jason 15, Aldair 20" autocomplete="off" autocapitalize="sentences" enterkeyhint="done" value="${esc(ui.draft)}"><button class="btn">Guardar</button></form><div id="read">${quickRead()}</div></section>
  <div class="cols">
    <div class="stack">
      <section class="panel hero"><p class="soft">Gastaste ${now ? 'este mes' : 'en ' + monthName(ui.month, false)}</p><div class="fig">${S(s.own)}</div>
        <p>${s.lent ? `Pagaste ${S(s.paid)}, pero ${S(s.lent)} eran de tus amigos.` : s.shared || s.owed ? '' : s.count ? 'Todo lo que pagaste fue tuyo.' : 'Escribe arriba tu primer gasto del mes.'}
        ${s.owed ? ` De eso, ${S(s.owed)} lo pagaron tus amigos por ti.` : ''}${s.shared ? ` Incluye ${S(s.shared)} de tu parte en gastos con ${esc(M.couple()?.other?.name || 'tu pareja')}.` : ''}
        ${diff === null || !s.own ? '' : diff === 0 ? ` Vas igual que en ${monthName(prev, false)}.` : ` ${Math.abs(diff)}% ${diff > 0 ? 'más' : 'menos'} que en ${monthName(prev, false)}.`}</p>
        ${s.lent ? splitBar(s.own, Object.entries(lentBy).map(([id, n]) => ({ name: M.friendById(+id)?.name || '?', color: M.friendById(+id)?.color, amount: money(n) }))) : ''}
        <p class="small soft" style="margin-top:8px">${fxNow() ? `${fxNow()} ` : ''}Ingresos ${S(s.income)}. Te ${s.income - s.own >= 0 ? 'quedan' : 'faltan'} ${S(Math.abs(money(s.income - s.own)))}.</p></section>
      <section class="panel"><header><h2>En qué se fue</h2><button class="link" data-a="budget">Poner un límite</button></header>
        ${cats.length ? cats.map(({ c, n, b }) => `<button class="cat" data-a="budget" data-c="${esc(c)}"><span class="line"><span><i class="dot" style="background:${M.catColor(c)}"></i>${esc(M.catLabel(c))}</span><span class="num ${b && n > b ? 'out' : ''}">${S(money(n))}${b ? ` <span class="soft">de ${S(b)}</span>` : ''}</span></span><span class="meter" style="display:block;--c:${b && n > b ? 'var(--out)' : M.catColor(c)}"><i style="width:${Math.min(100, (n / (b || max)) * 100)}%"></i></span></button>`).join('') : '<p class="empty">Cuando registres gastos verás aquí el reparto por categoría.</p>'}</section>
      <section class="panel"><header><h2>Metas de ahorro</h2><button class="link" data-a="goal">Nueva meta</button></header>
        ${state.savings_goals.length ? state.savings_goals.map((g) => `<button class="cat" data-a="goal" data-id="${g.id}"><span class="line"><b>${esc(g.name)}</b><span class="num">${S(g.current_amount)} <span class="soft">de ${S(g.target_amount)}</span></span></span><span class="meter" style="display:block;--c:var(--in)"><i style="width:${Math.min(100, (g.current_amount / g.target_amount) * 100)}%"></i></span></button>`).join('') : '<p class="empty">Ponle nombre y monto a algo que quieras juntar.</p>'}</section>
    </div>
    <div class="stack">
      <section class="panel"><header><h2>Te deben</h2><span class="fig in">${S(money(owing.reduce((a, x) => a + x.n, 0)))}</span></header>
        <div class="rows">${owing.length ? owing.map(({ f, n, v }) => `<button class="row" data-a="go" data-v="${v || 'amigos'}">${face(f)}<span class="grow"><b>${esc(f.name)}</b>${v ? '<span class="small soft">En pareja</span>' : ''}</span><span class="num">${S(n)}</span></button>`).join('') : '<p class="empty">Nadie te debe nada.</p>'}</div></section>
      ${debtTo.length ? `<section class="panel"><header><h2>Debes</h2><span class="fig out">${S(money(debtTo.reduce((a, x) => a + x.n, 0)))}</span></header><div class="rows">${debtTo.map(({ f, n, v }) => `<button class="row" data-a="go" data-v="${v || 'amigos'}">${face(f)}<span class="grow"><b>${esc(f.name)}</b>${v ? '<span class="small soft">En pareja</span>' : ''}</span><span class="num">${S(n)}</span></button>`).join('')}</div></section>` : ''}
      <section class="panel"><header><h2>Próximos pagos</h2><button class="link" data-a="go" data-v="fijos">Ver todos</button></header>
        <div class="rows">${soon.length ? soon.map((r) => `<button class="row" data-a="rec" data-id="${r.id}"><span class="grow"><b>${esc(r.name)}</b><span class="small soft">${capF(inDays(r.next_date))}${r.currency === 'USD' ? `, ${D(Math.abs(r.amount))}` : ''}</span></span><span class="num ${r.type === 'income' ? 'in' : ''}">${recS(r)}</span></button>`).join('') : '<p class="empty">Nada en los próximos 30 días.</p>'}</div></section>
      <section class="panel"><header><h2>Lo último</h2><button class="link" data-a="go" data-v="hoja">Abrir la hoja</button></header>
        <div class="rows">${last.length ? last.map((t) => `<button class="row" data-a="tx" data-id="${t.id}"><i class="dot" style="background:${M.catColor(t.category)};margin:0"></i><span class="grow"><b>${esc(t.name)}</b><span class="small soft">${dayLabel(M.txDay(t))}${t.usd ? `, ${D(t.usd)}` : ''}${M.oweOf(t.id) ? `, pagó ${esc(M.friendById(M.oweOf(t.id).friend_id)?.name)}` : M.lent(t) ? `, tu parte ${S(M.mine(t))}` : ''}</span></span><span class="num ${t.type === 'income' ? 'in' : ''}">${S(Math.abs(t.amount))}</span></button>`).join('') : '<p class="empty">Sin movimientos en este mes.</p>'}</div></section>
    </div>
  </div>`;
}
function inDays(s) {
  const n = Math.round((M.toDate(s) - M.toDate(localDate())) / 864e5);
  return n < 0 ? 'atrasado' : n === 0 ? 'hoy' : n === 1 ? 'mañana' : n < 7 ? `en ${n} días` : M.toDate(s).toLocaleDateString('es-PE', { day: 'numeric', month: 'long', ...(s.slice(0, 4) !== localDate().slice(0, 4) && { year: 'numeric' }) });
}

const viewHoja = () => `
  <div class="top"><h1>Hoja</h1>${monthNav()}</div>
  <div class="sheetbar"><input class="search" type="search" placeholder="Buscar en este mes" aria-label="Buscar en este mes" value="${esc(ui.query)}" data-input="search">
    <div class="bar"><button class="btn sm" data-a="newrow">Nueva fila</button><button class="btn quiet sm" data-a="sheetundo">Deshacer</button>
    <span class="push tools"><button class="btn quiet sm" data-a="import">Importar CSV</button><button class="btn quiet sm" data-a="export">Descargar Excel</button></span></div><input type="file" id="csv" accept=".csv,text/csv" hidden></div>
  <div id="sheet"></div>
  <p class="hint">Escribe directo en cualquier celda. Enter baja, Tab avanza, y puedes copiar filas de Excel y pegarlas aquí. Una fila se guarda cuando tiene concepto y monto; mientras tanto queda en amarillo.</p>`;

function viewAmigos() {
  const s = { lent: 0, paid: 0 };
  const cards = state.friends.map((f) => {
    const all = state.debts.filter((d) => d.friend_id === f.id);
    const here = all.filter((d) => M.inMonth(d.debt_date, ui.month));
    for (const d of here) if (!M.isOwe(d)) { s.lent += d.amount; s.paid += d.paid_amount || 0; }
    const old = all.filter((d) => d.debt_date < ui.month && M.pending(d) > 0);
    return { f, owed: M.owedBy(f.id), owe: M.oweTo(f.id), list: [...old, ...here].sort((a, b) => a.debt_date.localeCompare(b.debt_date) || a.id - b.id) };
  }).sort((a, b) => b.owed + b.owe - a.owed - a.owe);
  const debt = money(cards.reduce((a, c) => a + c.owe, 0));
  const left = money(s.lent - s.paid);
  return `<div class="top"><h1>Amigos</h1>${monthNav()}</div>
  <div class="sheetbar"><button class="btn" data-a="friend">Agregar amigo</button><button class="btn quiet" data-a="debt">Anotar deuda</button></div>
  ${s.lent ? `<p class="close-line">En ${monthName(ui.month, false)} pusiste ${S(money(s.lent))} por tus amigos. ${left ? `Ya te devolvieron ${S(money(s.paid))} y <b class="out">falta ${S(left)}</b>.` : '<b class="in">Ya te devolvieron todo.</b>'}</p>` : `<p class="close-line soft">En ${monthName(ui.month, false)} no pusiste nada por tus amigos.</p>`}
  ${debt ? `<p class="close-line">Tú les debes <b class="out">${S(debt)}</b> a tus amigos.</p>` : ''}
  <div class="stack">${pairCard()}${cards.map(({ f, owed, owe, list }) => `<section class="friend"><header>${face(f, 'lg')}<div class="grow"><h2>${esc(f.name)}</h2>${f.aliases?.length ? `<span class="small soft">También ${esc(f.aliases.join(', '))}. </span>` : ''}<span class="${owe > owed ? 'out' : 'in'}">${owed && owe ? `Te debe ${S(owed)} y le debes ${S(owe)}. ${owed === owe ? 'Quedan a mano.' : owed > owe ? `Al final te debe ${S(money(owed - owe))}.` : `Al final le debes ${S(money(owe - owed))}.`}` : owed ? `Te debe ${S(owed)}` : owe ? `Le debes ${S(owe)}` : 'Están a mano'}</span></div>
    <div class="tools">${owed && owe ? `<button class="btn sm" data-a="even" data-id="${f.id}">Quedamos a mano</button>` : ''}${owe ? `<button class="btn ${owed ? 'quiet ' : ''}sm" data-a="ipaid" data-id="${f.id}">Ya le pagué</button><button class="btn quiet sm" data-a="ipart" data-id="${f.id}">Le pagué una parte</button>` : ''}${owed ? `<button class="btn ${owe ? 'quiet ' : ''}sm" data-a="payall" data-id="${f.id}">Me pagó todo</button><button class="btn quiet sm" data-a="partial" data-id="${f.id}">Pagó una parte</button><button class="btn quiet sm" data-a="remind" data-id="${f.id}">Recordarle</button>` : ''}<button class="btn quiet sm" data-a="friend" data-id="${f.id}">Editar</button></div></header>
    ${list.length ? `<div class="rows">${list.map((d) => { const p = M.pending(d), o = M.isOwe(d); return `<div class="row ${p <= 0 ? 'paid' : ''}"><label class="check"><input type="checkbox" data-a="toggle" data-id="${d.id}" ${p <= 0 ? 'checked' : ''}><span class="grow"><b>${esc(d.concept || 'Deuda')}</b><span class="small soft">${dayLabel(d.debt_date)}${o ? (d.transaction_id ? `, pagó ${esc(f.name)}` : ', te prestó') : ''}${p > 0 && d.paid_amount ? `, ya ${o ? 'pagaste' : 'pagó'} ${S(d.paid_amount)}` : ''}${p <= 0 && d.paid_at ? `, ${o ? 'pagaste' : 'pagó'} ${dayLabel(localDate(new Date(d.paid_at))).toLowerCase()}` : ''}</span></span></label><span class="num ${p <= 0 ? '' : o ? 'out' : 'in'}">${o ? 'Debes ' : ''}${d.usd && p > 0 ? `${D(M.usdLeft(d))} <small class="soft">hoy ${S(p)}</small>` : S(p > 0 ? p : d.amount)}</span>${d.transaction_id ? '' : `<button class="icon" data-a="deldebt" data-id="${d.id}" aria-label="Borrar deuda">×</button>`}</div>`; }).join('')}</div>` : ''}</section>`).join('')}
  ${state.friends.length ? '' : '<section class="panel"><p class="empty">Agrega a tus amigos con sus apodos. Así, escribas "Jason" o "Jeison", siempre se le anota a la misma persona.</p></section>'}
</div>`;
}

const balanceText = (n, name) => (n > 0 ? `${name} te debe ${S(n)}` : n < 0 ? `Le debes ${S(-n)} a ${name}` : 'Están a mano');
function pairCard() {
  const c = M.couple();
  if (c?.other) { const n = M.balance(); return `<section class="friend"><header>${face({ name: c.other.name, color: PAIR }, 'lg')}<div class="grow"><h2>Tú y ${esc(c.other.name)}</h2><span class="${n < 0 ? 'out' : 'in'}">${esc(balanceText(n, c.other.name))}</span></div><div class="tools"><button class="btn sm" data-a="go" data-v="pareja">Ver gastos en pareja</button></div></header></section>`; }
  return `<section class="friend"><header>${face({ name: '2', color: PAIR }, 'lg')}<div class="grow"><h2>Gastos en pareja</h2><span class="soft">${c ? 'Falta que acepte tu invitación.' : 'Anoten juntos lo compartido. Lo personal sigue privado.'}</span></div><div class="tools"><button class="btn sm" data-a="invite">${c ? 'Enviar otra invitación' : 'Invitar a mi pareja'}</button></div></header></section>`;
}
function viewPareja() {
  const c = M.couple();
  if (!c?.other) { ui.view = 'amigos'; return viewAmigos(); }
  const name = esc(c.other.name), n = M.balance(), list = M.sharedMonth(ui.month).sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id);
  const paid = (me) => money(list.filter((e) => e.kind !== 'payment' && M.paidByMe(e) === me).reduce((a, e) => a + e.amount, 0)), mine = paid(true), theirs = paid(false);
  return `<div class="top"><h1>En pareja</h1>${monthNav()}</div>
  ${c.open ? '' : `<p class="close-line">${name} dejó de compartir. Puedes ver lo anterior, pero ya no agregar gastos.</p>`}
  <div class="cols"><div class="stack"><section class="panel hero"><p class="soft">${n > 0 ? `${name} te debe` : n < 0 ? `Le debes a ${name}` : `Tú y ${name}`}</p><div class="fig">${n ? S(Math.abs(n)) : 'A mano'}</div>
    ${mine + theirs ? `<p>En ${monthName(ui.month, false)} gastaron ${S(money(mine + theirs))} juntos. Esto pagó cada uno:</p>${splitBar(mine, theirs ? [{ name: c.other.name, amount: theirs, color: PAIR }] : [])}` : `<p>Sin gastos en pareja en ${monthName(ui.month, false)}.</p>`}
    ${c.open ? `<div class="tools" style="margin-top:12px"><button class="btn" data-a="shared">Agregar gasto</button>${n ? '<button class="btn quiet" data-a="settle">Registrar un pago</button>' : ''}</div>` : ''}</section></div>
    <section class="panel"><header><h2>Movimientos</h2></header><div class="rows">${list.length ? list.map((e) => `<button class="row" ${c.open ? `data-a="shared" data-id="${e.id}"` : 'disabled'}><i class="dot" style="background:${e.kind === 'payment' ? 'var(--in)' : M.catColor(e.category)};margin:0"></i><span class="grow"><b>${e.kind === 'payment' ? (M.paidByMe(e) ? `Le pagaste a ${name}` : `${name} te pagó`) + (e.concept === 'Pago' ? '' : `: ${esc(e.concept.toLowerCase())}`) : esc(e.concept)}</b><span class="small soft">${dayLabel(e.day)}${e.kind === 'payment' ? '' : `, ${M.paidByMe(e) ? 'pagaste tú' : `pagó ${name}`}, tu parte ${S(M.sharedMine(e))}`}</span></span><span class="num">${S(e.amount)}</span></button>`).join('') : '<p class="empty">Lo que agregue cualquiera de los dos aparece aquí.</p>'}</div></section></div>
  <p style="margin-top:20px"><button class="btn danger" data-a="leaveask">Dejar de compartir</button></p>`;
}

const recS = (r) => (r.currency === 'USD' && !M.rate() ? D(Math.abs(r.amount)) : S(M.recPen(r)));
function viewFijos() {
  const act = state.recurring_transactions.filter((r) => r.active !== false);
  const per = (type) => money(act.filter((r) => r.type === type).reduce((a, r) => a + M.recPen(r) * M.FREQ[r.frequency || 'monthly'].perMonth, 0));
  const out = per('expense'), inc = per('income');
  const list = [...state.recurring_transactions].sort((a, b) => (a.active === false) - (b.active === false) || String(a.next_date).localeCompare(String(b.next_date)));
  return `<div class="top"><h1>Pagos fijos</h1><button class="btn" data-a="rec">Agregar</button></div>
  ${act.length ? `<p class="close-line">${out ? `Tus fijos te cuestan ${S(out)} al mes en promedio${inc ? ` y te entran ${S(inc)}` : ''}.` : `Te entran ${S(inc)} fijos al mes en promedio.`}</p>` : ''}
  <section class="panel"><div class="rows">${list.length ? list.map((r) => `<button class="row" data-a="rec" data-id="${r.id}" ${r.active === false ? 'style="opacity:.6"' : ''}><i class="dot" style="background:${M.catColor(r.category)};margin:0"></i><span class="grow"><b>${esc(r.name)}</b><span class="small soft">${r.currency === 'USD' ? `${D(Math.abs(r.amount))}, ${M.FREQ[r.frequency || 'monthly'].every}` : capF(M.FREQ[r.frequency || 'monthly'].every)}, ${r.active === false ? 'en pausa' : `toca ${inDays(r.next_date || localDate())}`}</span></span><span class="num ${r.type === 'income' ? 'in' : ''}">${recS(r)}</span></button>`).join('') : '<p class="empty">Agrega tu alquiler, Netflix o el seguro. Cuando llegue la fecha se registran solos.</p>'}</div></section>`;
}

const XP = 100;
const TITLES = [[20, 'Leyenda'], [15, 'Experto'], [10, 'Imparable'], [6, 'Disciplinado'], [3, 'Constante'], [1, 'Principiante']];
const doneOn = (h, day) => state.habit_logs.some((l) => l.habit_id === h.id && l.log_date === day && l.done);
function streak(h) {
  const d = new Date(); let n = 0;
  if (!doneOn(h, localDate(d))) d.setDate(d.getDate() - 1);
  while (doneOn(h, localDate(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function viewHabitos() {
  const today = localDate(), xp = state.user_progress[0]?.total_xp || 0, lvl = Math.floor(xp / XP) + 1;
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - 6 + i); return localDate(d); });
  const done = state.habits.filter((h) => doneOn(h, today)).length;
  return `<div class="top"><h1>Hábitos</h1><button class="btn" data-a="habit">Nuevo hábito</button></div>
  <div class="cols"><section class="panel"><header><h2>Hoy</h2><span class="soft">${done} de ${state.habits.length}</span></header>
  ${state.habits.length ? state.habits.map((h) => { const n = streak(h); return `<div class="habit"><label class="check"><input type="checkbox" data-a="habitdone" data-id="${h.id}" ${doneOn(h, today) ? 'checked' : ''}><span class="grow"><b>${esc(h.name)}</b><br><span class="small soft">${n ? `${n} ${n === 1 ? 'día seguido' : 'días seguidos'}` : 'Empieza hoy'}</span></span></label><span class="week" aria-label="Últimos 7 días">${days.map((d) => `<i class="${doneOn(h, d) ? 'yes' : ''}"></i>`).join('')}</span><button class="icon" data-a="habit" data-id="${h.id}" aria-label="Editar ${esc(h.name)}">${chev('M4 16h3l8-8-3-3-8 8z')}</button></div>`; }).join('') : '<p class="empty">Agrega algo pequeño que quieras repetir todos los días.</p>'}</section>
  <section class="panel hero"><p class="soft">${TITLES.find(([m]) => lvl >= m)[1]}</p><div class="fig">Nivel ${lvl}</div><p class="soft">Te faltan ${XP - (xp % XP)} puntos para el siguiente. Cada hábito cumplido suma 10.</p><div class="meter" style="--c:var(--brand)"><i style="width:${xp % XP}%"></i></div></section></div>`;
}

const VIEWS = { mes: viewMes, hoja: viewHoja, amigos: viewAmigos, fijos: viewFijos, habitos: viewHabitos, pareja: viewPareja };
const SYNC = { ok: 'Todo guardado', saving: 'Guardando…', offline: 'Sin conexión, se guardará luego' };

function render() {
  if (!state.user) return renderAuth();
  if (ui.view === 'hoja' && isEditing()) return;
  const el = document.activeElement, focusQ = el?.name === 'q' || el?.dataset?.input === 'search', pos = focusQ ? el.selectionStart : 0, name = el?.name;
  if (!$('.shell')) $('#app').innerHTML = `<div class="shell"><nav class="rail" aria-label="Secciones"><div class="brand"><img src="logo.svg" alt="" width="34" height="34">LifeOS</div><div class="nav"></div><div class="account"><span class="sync"></span><button class="link" data-a="settings">Ajustes</button></div></nav><main class="main"></main></div>`;
  $('.nav').innerHTML = NAV.map(([k, l]) => `<button data-a="go" data-v="${k}" ${ui.view === k || (k === 'amigos' && ui.view === 'pareja') ? 'aria-current="page"' : ''}><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>${l}</button>`).join('');
  renderSync();
  if (ui.view === 'hoja' && $('#sheet') && $('.month b')?.textContent === capF(monthName(ui.month))) return mountSheet($('#sheet'), ui.month, { notify: toast, query: ui.query });
  $('.main').innerHTML = VIEWS[ui.view]();
  if (ui.view === 'hoja') mountSheet($('#sheet'), ui.month, { notify: toast, query: ui.query });
  if (focusQ) { const i = $(name === 'q' ? '[name=q]' : '[data-input=search]'); i?.focus(); i?.setSelectionRange?.(pos, pos); }
}
const renderSync = () => { const e = $('.sync'); if (e) e.textContent = SYNC[state.status]; };
const shiftMonth = (m, d) => { const x = M.toDate(m + '-01'); x.setMonth(x.getMonth() + d); return localDate(x).slice(0, 7); };

const EYE = '<path d="M2 10s3-5.500 8-5.500S18 10 18 10s-3 5.500-8 5.500S2 10 2 10z"/><circle cx="10" cy="10" r="2.500"/>'.replace(/500/g, '5');
const passField = (label, ac) => `<div class="field"><label for="pw">${label}</label><span class="pass"><input id="pw" type="password" name="password" autocomplete="${ac}" autocapitalize="none" spellcheck="false" minlength="6" required><button type="button" data-a="eye" aria-label="Ver contraseña" aria-pressed="false"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${EYE}<path class="slash" d="m3.5 3.5 13 13"/></svg></button></span></div>`;
const authPage = (name, title, body) => { $('#app').innerHTML = `<div class="auth"><form data-form="${name}"><img src="logo.svg" alt="" width="64" height="64"><h1 class="mid">${title}</h1>${body}</form></div>`; };
function renderForgot(who = '') {
  authPage('forgot', 'Recuperar contraseña', `<p class="soft">Te enviamos un enlace para crear una nueva.</p>
    <label class="field">Correo o celular<input name="who" autocomplete="username" autocapitalize="none" spellcheck="false" required value="${esc(who)}"></label>
    <p class="small" id="fmsg" role="status"></p><button class="btn" value="telegram">Enviar por Telegram</button><button class="btn quiet" value="email">Enviar por correo</button>
    <button type="button" class="link" data-a="backlogin">Volver a entrar</button>`);
}
async function askLink(form, btn) {
  const raw = form.who.value.trim(), who = raw.includes('@') ? raw : parsePhone(raw), msg = $('#fmsg'), channel = btn?.value || 'telegram';
  const show = (t, bad) => { msg.textContent = t; msg.className = 'small ' + (bad ? 'out' : 'in'); };
  if (!who) return show('Escribe tu correo completo o tu celular de 9 dígitos.', true);
  form.querySelectorAll('.btn').forEach((b) => { b.disabled = true; });
  const { error } = await sb.functions.invoke('recover', { body: { who, channel } });
  form.querySelectorAll('.btn').forEach((b) => { b.disabled = false; });
  if (error) { let m = 'No hay conexión con el servidor. Revisa tu internet.'; try { m = (await error.context.json()).error || m; } catch { /* */ } return show(m, true); }
  show(channel === 'telegram' ? 'Revisa tu Telegram. Si no llega en un minuto, esa cuenta no tiene Telegram conectado: prueba por correo.' : 'Revisa tu correo y también spam. Si no llega en unos minutos, prueba por Telegram.');
}
const renderNewPass = () => authPage('newpass', 'Nueva contraseña', `${passField('Mínimo 6 caracteres', 'new-password')}<p class="out small" id="fmsg" role="alert"></p><button class="btn">Guardar y entrar</button>`);
async function saveNewPass(password, btn) {
  btn.disabled = true;
  try {
    if (link.token) { // se gasta recien al guardar, no al abrir el enlace
      const { error } = await sb.auth.verifyOtp({ token_hash: link.token, type: 'recovery' });
      if (error) { if (!error.code && !error.status) throw error; renderForgot(); $('#fmsg').textContent = 'Ese enlace ya se usó o venció. Pide otro.'; $('#fmsg').className = 'small out'; link.token = null; return; }
      link.token = null; link.recovery = true;
    }
    const { data, error } = await sb.auth.updateUser({ password });
    if (error) throw error;
    link.recovery = false;
    start(data.user); toast('Contraseña cambiada');
  } catch (e) { btn.disabled = false; $('#fmsg').textContent = passErr(e); }
}
const passErr = (e) => /different from the old/i.test(e.message) ? 'Usa una contraseña distinta a la anterior.' : /weak|least/i.test(e.message) ? 'Esa contraseña es muy débil. Usa una más larga.' : /reauth|nonce/i.test(e.message) ? 'Por seguridad, sal y usa "Olvidé mi contraseña".' : /fetch|network/i.test(e.message) ? 'No hay conexión. Inténtalo otra vez.' : e.message;
function renderAuth(err = '') {
  const reg = ui.auth === 'register';
  $('#app').innerHTML = `<div class="auth"><form data-form="auth"><img src="logo.svg" alt="" width="64" height="64"><h1>LifeOS</h1><p class="soft">${reg ? 'Crea tu cuenta.' : 'Entra para ver tus gastos.'}</p>
    ${reg ? `<label class="field">Correo<input type="email" name="email" autocomplete="email" required></label><label class="field">Celular, si también quieres entrar con él<input type="tel" name="phone" autocomplete="tel" placeholder="987 654 321"></label>` : '<label class="field">Correo o celular<input name="email" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>'}
    ${passField('Contraseña', reg ? 'new-password' : 'current-password')}
    <p class="out small" role="alert">${esc(err)}</p><button class="btn">${reg ? 'Crear cuenta' : 'Entrar'}</button>
    ${reg ? '' : '<button type="button" class="link" data-a="forgot">Olvidé mi contraseña</button>'}
    <button type="button" class="link" data-a="authmode">${reg ? 'Ya tengo cuenta' : 'Crear una cuenta'}</button></form></div>`;
}

/* ---------- formularios ---------- */
const dlg = $('#dialog');
function open(html) {
  dlg.innerHTML = html;
  if (dlg.open) return;
  dlg.showModal();
  if (matchMedia('(pointer: coarse)').matches) document.activeElement?.blur?.(); // que el teclado no tape el formulario al abrir
  history.pushState({ v: ui.view, dlg: true }, '');
}
// el boton "atras" de Android y el gesto de iPhone cierran el formulario o vuelven a la seccion anterior
dlg.addEventListener('close', () => { if (history.state?.dlg) history.back(); });
addEventListener('popstate', (e) => {
  if (dlg.open) { if (!e.state?.dlg) dlg.close(); return; }
  const v = e.state?.v;
  if (v && v !== ui.view && state.user) { ui.view = v; ui.query = ''; render(); scrollTo(0, 0); }
});
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
const field = (label, name, value = '', attrs = '') => `<label class="field">${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const select = (label, name, opts, value) => `<label class="field">${label}<select name="${name}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
// opciones a la vista, para tocar en vez de escribir
const pills = (label, name, opts, value) => `<fieldset class="pills"><legend>${label}</legend>${opts.map(([v, l, c]) => `<label class="pill"><input type="radio" name="${name}" value="${esc(v)}" ${String(v) === String(value) ? 'checked' : ''}><span>${c ? `<i class="dot" style="background:${esc(c)}"></i>` : ''}${esc(l)}</span></label>`).join('')}</fieldset>`;
const showIf = (id, on, html) => `<div data-when="${id}" ${on ? '' : 'hidden'}>${html}</div>`;
const WHY = ['Comida', 'Taxi', 'Compras', 'Entradas', 'Servicios', 'Préstamo'];
const catOpts = (type, cur) => [...new Set([...(type === 'income' ? INCOME_CATS : EXPENSE_CATS), ...(cur ? [cur] : [])])].map((c) => [c, M.catLabel(c)]);
const form = (title, name, id, body, { del, save = 'Guardar' } = {}) => open(`<h2>${title}</h2><form data-form="${name}" data-id="${id ?? ''}">${body}<div class="actions">${del ? `<button type="button" class="btn danger" data-a="${del}" data-id="${id}">Borrar</button>` : ''}<button type="button" class="btn quiet" data-a="${name === 'join' ? 'nojoin' : 'close'}">${name === 'join' ? 'No, gracias' : 'Cancelar'}</button><button class="btn">${save}</button></div></form>`);
const TYPE = [['expense', 'Gasto'], ['income', 'Ingreso']];
const byId = (t, id) => state[t].find((r) => r.id === +id);
const amountOf = (v) => { const n = parseAmount(v); if (!(n > 0)) throw new Error('Escribe un monto mayor a cero.'); return n; };

const fxNow = () => { const i = M.rateInfo(); if (!i) return ''; const m = Math.max(0, Math.round((Date.now() - new Date(i.updated_at || M.toDate(i.day))) / 6e4)); return `Dólar a S/ ${fxText(i.usd_pen)}, actualizado ${m < 2 ? 'ahora' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `el ${dayLabel(i.day).toLowerCase()}`}.`; };
const fxHint = (v, cur) => { if (cur !== 'USD') return ''; const n = parseAmount(v || ''); if (!M.rate()) return 'Se pasará a soles cuando tenga el tipo de cambio.'; return `${n > 0 ? `Hoy serían ${S(money(n * M.rate()))}. ` : ''}Se pasa a soles solo, con el cambio del día en que toca.`; };
const FORMS = {
  tx(id) { const t = byId('transactions', id); form('Editar movimiento', 'tx', id, `${field('Concepto', 'name', t.name, 'required')}<div class="two">${field(t.usd ? 'Monto en soles' : 'Monto', 'amount', Math.abs(t.amount), 'inputmode="decimal" required')}${field('Fecha', 'day', M.txDay(t), 'type="date" required')}</div>${t.usd ? `${field('Tipo de cambio', 'rate', fxText(Math.abs(t.amount) / t.usd), `inputmode="decimal" autocomplete="off" data-usd="${t.usd}"`)}<p class="small soft">Fueron ${D(t.usd)}. ${M.oweOf(t.id)?.usd && M.pending(M.oweOf(t.id)) > 0 ? 'Se ajusta solo con el cambio hasta que pagues. Si lo cambias aquí, queda fijo en soles.' : 'Si tu banco usó otro cambio, corrige el cambio o el monto.'}</p>` : ''}${select('Categoría', 'category', catOpts(t.type, t.category), t.category)}${t.type === 'income' ? '' : `${select('Quién pagó', 'payer', [['', 'Yo'], ...state.friends.map((f) => [f.id, f.name]), ['otro', 'Otra persona']], M.oweOf(t.id)?.friend_id || '')}${showIf('payer', false, field('Nombre', 'newname', '', 'maxlength="60" placeholder="Se agrega a tus amigos"'))}<div data-if="me" ${M.oweOf(t.id) ? 'hidden' : ''}>${field('Te deben', 'friends', M.oweOf(t.id) ? '' : M.sharesText(t), 'placeholder="Jason 15, Aldair 20"')}</div><p class="small soft" data-if="other" ${M.oweOf(t.id) ? '' : 'hidden'}>En el monto pon solo tu parte: eso es lo que le debes.</p>`}`, { del: 'deltx' }); },
  rec(id) {
    const r = id ? byId('recurring_transactions', id) : { type: 'expense', frequency: 'monthly', next_date: localDate(), category: 'Servicios' };
    form(id ? 'Editar pago fijo' : 'Nuevo pago fijo', 'rec', id, `${field('Nombre', 'name', r.name || '', 'required placeholder="Alquiler"')}<div class="two">${field('Monto', 'amount', r.amount ? Math.abs(r.amount) : '', 'inputmode="decimal" required')}${select('Moneda', 'currency', [['PEN', 'Soles'], ['USD', 'Dólares']], r.currency || 'PEN')}</div><p class="small soft" id="fx">${fxHint(r.amount, r.currency)}</p>${select('Tipo', 'type', TYPE, r.type)}<div class="two">${select('Se repite', 'frequency', Object.entries(M.FREQ).map(([k, f]) => [k, f.label]), r.frequency)}${field('Próximo pago', 'next', r.next_date || localDate(), 'type="date" required')}</div>${select('Categoría', 'category', catOpts(r.type, r.category), r.category)}${id ? `<label class="check"><input type="checkbox" name="active" ${r.active === false ? '' : 'checked'}><span>Registrarlo solo cuando llegue la fecha</span></label>` : ''}`, { del: id && 'delrec' });
  },
  budget(_, el) {
    const c = el.dataset.c, b = state.budgets.find((x) => x.category === c);
    form('Límite por mes', 'budget', c || '', `${c ? `<p>${esc(M.catLabel(c))}</p>` : select('Categoría', 'category', catOpts('expense'), 'Comida')}${field('Máximo al mes', 'limit', b?.budget_limit || '', 'inputmode="decimal" required')}`, { del: b && 'delbudget' });
  },
  goal(id) { const g = id ? byId('savings_goals', id) : {}; form(id ? 'Editar meta' : 'Nueva meta', 'goal', id, `${field('Qué quieres lograr', 'name', g.name || '', 'required placeholder="Viaje a Cusco"')}<div class="two">${field('Cuánto necesitas', 'target', g.target_amount || '', 'inputmode="decimal" required')}${field('Cuánto llevas', 'current', g.current_amount ?? 0, 'inputmode="decimal"')}</div>`, { del: id && 'delgoal' }); },
  habit(id) { const h = id ? byId('habits', id) : {}; form(id ? 'Editar hábito' : 'Nuevo hábito', 'habit', id, `${field('Nombre', 'name', h.name || '', 'required placeholder="Leer 20 minutos"')}${select('Categoría', 'category', [['salud', 'Salud'], ['aprendizaje', 'Aprendizaje'], ['productividad', 'Productividad'], ['bienestar', 'Bienestar']], h.category)}`, { del: id && 'delhabit' }); },
  friend(id) {
    const f = id ? byId('friends', id) : {}, rest = state.friends.filter((x) => x.id !== f.id);
    form(id ? 'Editar amigo' : 'Agregar amigo', 'friend', id, `${field('Nombre', 'name', f.name || '', 'required maxlength="60" placeholder="Jason"')}${field('Apodos u otras formas de escribirlo', 'aliases', (f.aliases || []).join(', '), 'placeholder="Jeison, Jay"')}${field('Celular, para recordarle por WhatsApp', 'phone', f.phone || '', 'type="tel" placeholder="987 654 321"')}${id && rest.length ? select('¿Está repetido? Únelo con', 'merge', [['', 'No está repetido'], ...rest.map((x) => [x.id, x.name])], '') : ''}`, { del: id && 'delfriend' });
  },
  partial(id) { const f = byId('friends', id); form(`${esc(f.name)} pagó una parte`, 'partial', id, `<p class="soft">Te debe ${S(M.owedBy(f.id))}. Se descuenta de lo más antiguo.</p>${field('Cuánto te pagó', 'amount', '', 'inputmode="decimal" required')}`); },
  shared(id) {
    const c = M.couple(), e = id ? byId('shared_expenses', id) : { category: 'Comida', payer: state.user.id };
    if (e.kind === 'payment') return open(`<h2>${M.paidByMe(e) ? `Le pagaste a ${esc(c.other.name)}` : `${esc(c.other.name)} te pagó`}</h2><div class="body"><p>${S(e.amount)}, ${dayLabel(e.day).toLowerCase()}.</p><div class="actions"><button class="btn danger" data-a="delshared" data-id="${id}">Borrar</button><button class="btn" data-a="close">Listo</button></div></div>`);
    const part = id ? (M.paidByMe(e) ? e.other_share : money(e.amount - e.other_share)) : '';
    form(id ? 'Editar gasto en pareja' : 'Gasto en pareja', 'shared', id, `${field('Concepto', 'concept', e.concept || '', 'required maxlength="120" placeholder="Mercado"')}<div class="two">${field('Monto', 'amount', e.amount || '', 'inputmode="decimal" required')}${field('Fecha', 'day', e.day || localDate(), 'type="date" required')}</div><div class="two">${select('Quién pagó', 'payer', [[c.me.user_id, 'Tú'], [c.other.user_id, c.other.name]], e.payer)}${field(`Parte de ${esc(c.other.name)}`, 'part', part, 'inputmode="decimal" placeholder="La mitad"')}</div>${select('Categoría', 'category', catOpts('expense', e.category), e.category)}`, { del: id && 'delshared' });
  },
  settle() { const c = M.couple(), n = M.balance(); form(n > 0 ? `${esc(c.other.name)} te pagó` : `Le pagaste a ${esc(c.other.name)}`, 'settle', '', field('Cuánto', 'amount', Math.abs(n), 'inputmode="decimal" required')); },
  invite() { const c = M.couple(); form('Invitar a mi pareja', 'invite', '', `<p class="soft">Los dos verán y podrán editar solo los gastos en pareja. Tus gastos, amigos y pagos fijos siguen siendo tuyos.</p>${field('Tu nombre, como lo verá tu pareja', 'name', c?.me.name || '', 'required maxlength="40"')}<div id="inv"></div>`, { save: 'Crear invitación' }); },
  leaveask() { open(`<h2>¿Dejar de compartir?</h2><div class="body"><p>Ya no podrás ver los gastos en pareja y ninguno podrá agregar más. ${esc(M.couple().other.name)} conserva el historial. No se puede deshacer.</p><div class="actions"><button class="btn quiet" data-a="close">Seguir compartiendo</button><button class="btn danger" data-a="leave">Dejar de compartir</button></div></div>`); },
  // con dolares de por medio pregunta que dia pagaste: ese dia manda el cambio
  payusd(id, _, amount) {
    const f = byId('friends', id);
    form(`${amount ? 'Pago a' : 'Pagar a'} ${esc(f.name)}`, 'payusd', id, `<p>Le debes ${D(M.usdOwed(f.id))}${solesOnly(f.id) ? ` y ${S(solesOnly(f.id))}` : ''}.</p>${field('Qué día pagaste', 'day', localDate(), `type="date" required max="${localDate()}"`)}${field('Tipo de cambio', 'rate', '', 'inputmode="decimal" autocomplete="off"')}<p class="small soft">Sale solo con el del mercado. Si te dieron otro, escríbelo.</p><p class="quote" id="payfx"></p><input type="hidden" name="amount" value="${amount || ''}">`, { save: 'Ya le pagué' });
    payFx();
  },
  ipart(id) { const f = byId('friends', id); form(`Le pagué una parte a ${esc(f.name)}`, 'ipart', id, `<p class="soft">Le debes ${S(M.oweTo(f.id))}. Se descuenta de lo más antiguo.</p>${field('Cuánto le pagaste', 'amount', '', 'inputmode="decimal" required')}`); },
  debt(_, el, pre = {}) {
    const pair = M.partnerName(), who = [...(pair ? [['pareja', pair, PAIR]] : []), ...[...state.friends].sort((a, b) => a.name.localeCompare(b.name)).map((f) => [f.id, f.name, f.color]), ['otro', 'Otra persona']];
    const w = pre.who || (who.length === 1 ? 'otro' : ''), y = pre.why ? 'otro' : '';
    form('Anotar una deuda', 'debt', '', `${pills('Qué pasó', 'dir', [['lent', 'Me debe'], ['owe', 'Pagó o compró algo por mí'], ['loan', 'Me prestó plata']], pre.dir || 'lent')}
      ${pills('Quién', 'who', who, w)}${showIf('who', w === 'otro', field('Nombre', 'name', '', 'maxlength="60" autocapitalize="words" placeholder="Se agrega a tus amigos"'))}
      ${pills('Por qué', 'why', [...WHY.map((x) => [x, x]), ['otro', 'Otro']], y)}${showIf('why', y === 'otro', field('Cuéntalo en pocas palabras', 'concept', pre.why || '', 'maxlength="120" placeholder="Regalo de Lucía"'))}
      <div class="two">${field('Cuánto', 'amount', '', 'inputmode="decimal" required')}${select('Moneda', 'currency', [['PEN', 'Soles'], ['USD', 'Dólares']], 'PEN')}</div>${field('Fecha', 'day', pre.day || localDate(), 'type="date" required')}${showIf('owe', pre.dir === 'owe', '<p class="small soft">Pon solo tu parte. Cuenta como gasto tuyo y queda como deuda.</p>')}`);
  }
};
const SUBMIT = {
  quick(f) {
    const p = parseEntry(ui.draft, known());
    if (p.kind === 'error') { $('.read').textContent = p.message; $('.read').classList.add('bad'); return; }
    if (p.doubts.length) { $('.doubt').classList.add('ask'); $('.doubt button').focus(); return; }
    if (p.kind === 'mypay') { const f = M.friendByName(p.friend); if (f && M.oweTo(f.id) > 0 && !(p.amount > M.oweTo(f.id) + 0.05)) { ui.draft = ''; ui.payer = false; const day = localDate(p.date), r = M.usdOwed(f.id) ? (p.ownRate ? p.rate : M.rateOn(day)) : null; iPaid(f, p.amount ?? undefined, day, r); return render(); } }
    const text = ui.draft; ui.draft = ''; ui.payer = false;
    if (!change(() => M.applyEntry(p))) { ui.draft = text; return; }
    const m = localDate(p.date).slice(0, 7); if (m !== ui.month && p.kind !== 'payment') { ui.month = m; }
    render(); $('[name=q]')?.focus();
  },
  tx(d, id) {
    return change(() => {
      const t = byId('transactions', id), amount = amountOf(d.amount);
      let shares = [];
      if (!d.payer && d.friends?.trim()) { const p = parseEntry(`x ${amount}, ${d.friends}`, known()); if (p.kind !== 'expense') throw new Error(p.message); shares = p.shares; }
      t.name = d.name.trim(); t.amount = t.type === 'income' ? amount : -amount; t.category = d.category;
      if (d.day !== M.txDay(t)) t.created_at = M.toDate(d.day).toISOString();
      if (t.type !== 'income') { if (!d.payer) M.setPayer(t, null); M.setShares(t, d.payer && M.oweOf(t.id) ? [] : shares); if (d.payer) { if (d.payer === 'otro' && !d.newname.trim()) throw new Error('Escribe quién pagó.'); M.setPayer(t, d.payer === 'otro' ? M.ensureFriend(d.newname) : byId('friends', d.payer)); } }
      M.syncDebtInfo(t);
    }, 'Movimiento guardado');
  },
  rec(d, id) {
    const m = change(() => {
      const amount = amountOf(d.amount);
      let r = id && byId('recurring_transactions', id);
      if (!r) { r = { id: newId(), active: true }; state.recurring_transactions.push(r); }
      if (r.next_date !== d.next || r.frequency !== d.frequency) r.start_date = d.next;
      Object.assign(r, { name: d.name.trim(), amount, type: d.type, currency: d.currency, category: d.category, frequency: d.frequency, next_date: d.next, day_of_month: +d.next.slice(8) });
      if (id) r.active = !!d.active;
    }, 'Pago fijo guardado');
    if (m) load(); // si ya tocaba, se registra ahora
    return m;
  },
  budget(d, id) { return change(() => { const c = id || d.category, n = amountOf(d.limit), b = state.budgets.find((x) => x.category === c); if (b) b.budget_limit = n; else state.budgets.push({ category: c, budget_limit: n, spent: 0, color: M.catColor(c) }); }, 'Límite guardado'); },
  goal(d, id) { return change(() => { const t = amountOf(d.target), c = parseAmount(d.current || '0'); if (Number.isNaN(c)) throw new Error('Revisa cuánto llevas.'); const g = id && byId('savings_goals', id); const v = { name: d.name.trim(), target_amount: t, current_amount: c }; if (g) Object.assign(g, v); else state.savings_goals.push({ id: newId(), color: '#0B7A5F', ...v }); }, 'Meta guardada'); },
  habit(d, id) { return change(() => { const v = { name: d.name.trim(), category: d.category }; const h = id && byId('habits', id); if (h) Object.assign(h, v); else state.habits.push({ id: newId(), streak: 0, done: false, ...v }); }, 'Hábito guardado'); },
  friend(d, id) {
    return change(() => {
      const f = id && byId('friends', id), n = d.name.trim();
      if (d.merge) { const to = byId('friends', d.merge); M.mergeFriends(f, to); return; }
      if (!n) throw new Error('Escribe un nombre.');
      if (/[\d,]/.test(n + d.aliases.replace(/,/g, ''))) throw new Error('Los nombres van sin números ni comas.');
      const aliases = [...new Set(d.aliases.split(',').map((a) => a.trim()).filter((a) => a && norm(a) !== norm(n)))];
      for (const x of [n, ...aliases]) { const o = M.friendByName(x); if (o && o !== f) throw new Error(`"${x}" ya es ${o.name}.`); }
      const phone = d.phone.trim() ? parsePhone(d.phone) : null;
      if (d.phone.trim() && !phone) throw new Error('Revisa el celular: 9 dígitos, o con + y código si es de otro país.');
      if (f) Object.assign(f, { name: n, aliases, phone }); else M.addFriend(n, aliases, phone);
    }, d.merge ? 'Amigos unidos' : 'Amigo guardado');
  },
  shared(d, id) {
    return change(() => {
      const c = M.couple(), amount = amountOf(d.amount), part = d.part.trim() ? parseAmount(d.part) : Math.round(amount * 50) / 100;
      if (!(part >= 0 && part <= amount)) throw new Error(`La parte de ${c.other.name} va de cero a ${S(amount)}.`);
      const v = { concept: d.concept.trim(), category: d.category, amount, payer: d.payer, day: d.day }, other = d.payer === state.user.id ? part : money(amount - part);
      if (id) Object.assign(byId('shared_expenses', id), v, { other_share: other }); else M.addShared({ ...v, other });
      ui.month = d.day.slice(0, 7);
    }, 'Gasto en pareja guardado');
  },
  payusd(d, id) {
    const r = fxOf(d.rate);
    if (!r) return void toast('Escribe un tipo de cambio entre 2 y 8 soles. Ejemplo: 3.75', 'error');
    iPaid(byId('friends', id), Number(d.amount) || undefined, d.day, r);
  },
  settle(d) { const owed = -M.balance(); const m = change(() => { const c = M.couple(), n = M.balance(), a = amountOf(d.amount); if (a > Math.abs(n)) throw new Error(`El saldo es ${S(Math.abs(n))}.`); M.addShared({ concept: 'Pago', amount: a, other: a, day: localDate(), payer: n > 0 ? c.other.user_id : c.me.user_id, kind: 'payment' }); }, owed > 0 ? null : 'Pago guardado');
    if (!m || owed <= 0) return m;
    paidNotice(M.couple().other.name, null, amountOf(d.amount), 'nuestros gastos', money(owed - amountOf(d.amount)), m.undo);
  },
  async invite(d) {
    const { data, error } = await sb.rpc('couple_invite', { p_name: d.name });
    if (error) return toast(rpcErr(error), 'error');
    const url = `${location.origin}${location.pathname}#pareja=${data}`, text = `Llevemos juntos nuestros gastos en LifeOS. Entra aquí, crea tu cuenta y acepta: ${url}`;
    $('#inv').innerHTML = `<p>Invitación lista. Sirve una vez y dura 48 horas. Envíasela solo a tu pareja.</p><div class="tools" style="margin-top:10px"><a class="btn" style="text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(text)}">Enviar por WhatsApp</a><button type="button" class="btn quiet" data-a="copy" data-t="${esc(url)}">Copiar enlace</button></div>`;
    load();
  },
  async join(d) {
    const { data, error } = await sb.rpc('couple_join', { p_code: pendingInvite(), p_name: d.name });
    if (error) { if (error.code) { forgetInvite(); dlg.close(); } return toast(rpcErr(error), 'error'); }
    forgetInvite(); dlg.close(); await load();
    setTimeout(() => { ACT.go({ dataset: { v: 'pareja' } }); toast(`Ya compartes gastos con ${data}`); }, 60); // despues de que el historial cierre el formulario
  },
  async pass(d) {
    const { error } = await sb.auth.updateUser({ password: d.password });
    toast(error ? passErr(error) : 'Contraseña cambiada', error && 'error');
    return !error;
  },
  async phone(d) {
    const phone = parsePhone(d.phone);
    if (!phone) return toast('Revisa el celular: 9 dígitos, o con + y código si es de otro país.', 'error');
    const { error } = await sb.from('user_phones').upsert({ user_id: state.user.id, phone });
    toast(error ? (error.code === '23505' ? 'Ese celular ya está en otra cuenta.' : 'No se pudo guardar el celular.') : 'Listo, ya puedes entrar con tu celular', error && 'error');
    if (!error) settings();
  },
  partial(d, id) { return change(() => { const n = amountOf(d.amount), f = byId('friends', id); if (n > M.owedBy(f.id)) throw new Error(`${f.name} solo te debe ${S(M.owedBy(f.id))}.`); M.payFriend(f.id, n); }, 'Pago guardado'); },
  ipart(d, id) {
    const f = byId('friends', id), n = parseAmount(d.amount);
    if (!(n > 0)) return void toast('Escribe un monto mayor a cero.', 'error');
    if (n > M.oweTo(f.id)) return void toast(`A ${f.name} solo le debes ${S(M.oweTo(f.id))}.`, 'error');
    if (M.usdOwed(f.id)) return void FORMS.payusd(id, null, n);
    iPaid(f, n); // reemplaza este formulario por el aviso
  },
  debt(d) {
    const m = change(() => {
      if (!d.who) throw new Error('Elige quién.');
      if (d.who === 'otro' && !d.name.trim()) throw new Error('Escribe el nombre de la persona.');
      if (d.why === 'otro' && !d.concept.trim()) throw new Error('Cuenta por qué, o elige una opción.');
      if (d.currency === 'USD' && !M.rate()) throw new Error('Todavía no tengo el tipo de cambio. Escribe el monto en soles.');
      const usd = d.currency === 'USD' ? amountOf(d.amount) : null, amount = usd ? money(usd * M.rate()) : amountOf(d.amount), why = d.why === 'otro' ? d.concept.trim() : d.why || '';
      if (d.who === 'pareja') {
        const c = M.couple(), mine = d.dir === 'lent';
        M.addShared({ concept: why || 'Préstamo', category: M.guessCategory(why), amount, other: amount, day: d.day, payer: mine ? c.me.user_id : c.other.user_id, kind: d.dir === 'owe' || (mine && why && why !== 'Préstamo') ? 'expense' : 'payment' });
        return;
      }
      const f = d.who === 'otro' ? M.ensureFriend(d.name) : byId('friends', d.who);
      if (d.dir === 'owe') M.setPayer(M.makeTx({ name: why || `Deuda con ${f.name}`, category: M.guessCategory(why), amount, type: 'expense', day: d.day, usd }), f);
      else M.addDebt({ name: f.name, concept: why || 'Préstamo', amount, day: d.day, usd, direction: d.dir === 'loan' ? 'owe' : 'lent' });
    }, 'Deuda guardada');
    if (m) { ui.draft = ''; ui.payer = false; render(); }
    return m;
  }
};

/* ---------- cuando tu pagas: guardar y avisar ---------- */
let lastPaid = null;
const solesOnly = (id) => money(state.debts.filter((d) => d.friend_id === id && M.isOwe(d) && !d.usd).reduce((a, d) => a + M.pending(d), 0));
const fxOf = (v) => { const n = Number(String(v).trim().replace(',', '.')); return n >= 2 && n <= 8 ? n : null; };
let fxAsk = 0;
async function payFx() {
  const f = $('[data-form=payusd]'); if (!f) return;
  const ask = ++fxAsk, id = +f.dataset.id, day = f.day.value, usd = M.usdOwed(id), rest = solesOnly(id);
  // lo que escribiste a mano manda aunque cambies la fecha; si lo borras y cambias la fecha, vuelve el del mercado
  let r = f.rate.dataset.own ? fxOf(f.rate.value) : null;
  if (f.rate.dataset.own && !r) { $('#payfx').textContent = 'Escribe un tipo de cambio entre 2 y 8 soles.'; return; }
  if (!r) {
    f.rate.value = ''; $('#payfx').textContent = 'Buscando el cambio de ese día…';
    r = day ? await M.findRate(day) : null;
    if (ask !== fxAsk || !f.isConnected) return;
    if (!r) { $('#payfx').textContent = 'No encontré el cambio de ese día. Escríbelo tú.'; return; }
    f.rate.value = fxText(r); r = fxOf(f.rate.value);
  }
  const all = money(usd * r + rest), part = Number(f.amount.value);
  $('#payfx').textContent = `${D(usd)} a ${fxText(r)} son ${S(money(usd * r))}.${rest ? ` Con lo demás, ${S(all)}.` : ''}${part ? ` De eso pagaste ${S(Math.min(part, all))}.` : ''}`;
}
function iPaid(f, amount, day, r) {
  const usd = M.usdOwed(f.id);
  if (usd && !r) r = M.rate();
  const open = state.debts.filter((d) => d.friend_id === f.id && M.isOwe(d) && M.pending(d) > 0), n = amount ?? M.oweTo(f.id);
  const what = open.length === 1 ? `${/^(préstamo|deuda con)/i.test(open[0].concept) ? 'lo que te debía' : open[0].concept.toLowerCase()} del ${M.toDate(open[0].debt_date).toLocaleDateString('es-PE', { day: 'numeric', month: 'long' })}` : 'lo que te debía';
  let paid = n;
  const m = change(() => { if (usd && r) M.revalue(f.id, r); if (amount && amount >= M.oweTo(f.id) - 0.05) amount = undefined; paid = M.payFriend(f.id, amount, true, day); }, null);
  if (m) paidNotice(f.name, f.phone, paid, usd && !amount ? `${what} (${D(usd)} a ${fxText(r)})` : what, M.oweTo(f.id), m.undo);
}
function paidNotice(name, phone, n, what, left, undo) {
  lastPaid = undo; $('#toast').className = '';
  const text = `Hola ${name}, ya te pagué ${S(n)} por ${what}. ${left ? `Me falta ${S(left)}. ` : ''}¡Gracias!`;
  open(`<h2>Pago guardado</h2><div class="body"><p>${left ? `Todavía le debes ${S(left)} a ${esc(name)}.` : `Ya no le debes nada a ${esc(name)}.`}</p><p class="quote">${esc(text)}</p>
    <a class="btn wa" target="_blank" rel="noopener" href="https://wa.me/${phone ? phone.slice(1) : ''}?text=${encodeURIComponent(text)}">Avisarle por WhatsApp</a>${phone ? '' : `<p class="small soft">WhatsApp te pedirá elegir el chat.</p>`}
    <div class="actions"><button class="btn danger" data-a="undopaid">Deshacer pago</button><button class="btn quiet" data-a="close">Listo</button></div></div>`);
}

/* ---------- acciones ---------- */
const drop = (table, id) => { state[table] = state[table].filter((r) => r.id !== +id); };
const ACT = {
  go: (el) => { if (ui.view !== el.dataset.v) history.pushState({ v: el.dataset.v }, ''); ui.view = el.dataset.v; ui.query = ''; render(); scrollTo(0, 0); },
  month: (el) => { ui.month = shiftMonth(ui.month, +el.dataset.d); render(); },
  close: () => dlg.close(),
  nojoin: () => { forgetInvite(); dlg.close(); },
  authmode: () => { ui.auth = ui.auth === 'login' ? 'register' : 'login'; renderAuth(); },
  newrow: () => { ui.query = ''; $('[data-input=search]').value = ''; mountSheet($('#sheet'), ui.month, { notify: toast }); startNewRow(); },
  sheetundo: undoSheet,
  deltx: (el) => { dlg.close(); const t = byId('transactions', el.dataset.id); change(() => M.removeTx(t.id), `${t.name} borrado`); },
  delrec: (el) => { dlg.close(); change(() => drop('recurring_transactions', el.dataset.id), 'Pago fijo borrado'); },
  delgoal: (el) => { dlg.close(); change(() => drop('savings_goals', el.dataset.id), 'Meta borrada'); },
  delhabit: (el) => { dlg.close(); change(() => { drop('habits', el.dataset.id); state.habit_logs = state.habit_logs.filter((l) => l.habit_id !== +el.dataset.id); }, 'Hábito borrado'); },
  delbudget: (el) => { dlg.close(); change(() => { state.budgets = state.budgets.filter((b) => b.category !== el.dataset.id); }, 'Límite quitado'); },
  delfriend: (el) => { dlg.close(); const f = byId('friends', el.dataset.id); change(() => { state.debts = state.debts.filter((d) => d.friend_id !== f.id); drop('friends', f.id); }, `${f.name} y sus deudas, borrados`); },
  deldebt: (el) => change(() => drop('debts', el.dataset.id), 'Deuda borrada'),
  ipaid: (el) => { const f = byId('friends', el.dataset.id); if (M.usdOwed(f.id)) FORMS.payusd(f.id); else iPaid(f); },
  undopaid: () => { const u = lastPaid; lastPaid = null; dlg.close(); u?.(); toast('Deshecho'); },
  even: (el) => { const f = byId('friends', el.dataset.id); change(() => { M.payFriend(f.id); M.payFriend(f.id, undefined, true); }, `${f.name} y tú quedaron a mano`); },
  payall: (el) => { const f = byId('friends', el.dataset.id); change(() => M.payFriend(f.id), `${f.name} ya no te debe`); },
  toggle: (el) => change(() => { const d = byId('debts', el.dataset.id); if (M.pending(d) > 0) M.payDebt(d); else { d.paid_amount = 0; d.usd_paid = 0; d.paid_at = null; } }, el.checked ? 'Marcado como pagado' : 'Marcado como pendiente'),
  remind: async (el) => {
    const f = byId('friends', el.dataset.id), ds = state.debts.filter((d) => d.friend_id === f.id && !M.isOwe(d) && M.pending(d) > 0), mine = M.oweTo(f.id), net = money(M.owedBy(f.id) - mine);
    if (net <= 0) return toast(`Le debes igual o más a ${f.name}. No hay nada que cobrarle.`);
    const text = `Hola ${f.name}, te paso la cuenta: ${ds.map((d) => `${(d.concept || 'deuda').toLowerCase()} del ${M.toDate(d.debt_date).toLocaleDateString('es-PE', { day: 'numeric', month: 'long' })} ${S(M.pending(d))}`).join(', ')}. ${mine ? `Descontando ${S(mine)} que te debo, queda en ${S(net)}. ` : ds.length > 1 ? `Total ${S(net)}. ` : ''}¡Gracias!`;
    if (f.phone) return void window.open(`https://wa.me/${f.phone.slice(1)}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
    try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); toast('Mensaje copiado, pégalo en tu chat'); } } catch (e) { if (e.name !== 'AbortError') toast('No se pudo copiar el mensaje', 'error'); }
  },
  habitdone: (el) => { const h = byId('habits', el.dataset.id), day = localDate(), yes = !doneOn(h, day); change(() => {
    state.habit_logs = state.habit_logs.filter((l) => !(l.habit_id === h.id && l.log_date === day));
    if (yes) state.habit_logs.push({ id: newId(), habit_id: h.id, log_date: day, done: true });
    h.done = yes; h.streak = streak(h);
    if (!state.user_progress[0]) state.user_progress.push({ total_xp: 0 });
    state.user_progress[0].total_xp = Math.max(0, (state.user_progress[0].total_xp || 0) + (yes ? 10 : -10));
  }, yes ? `${h.name}, hecho` : 'Desmarcado'); },
  eye: (el) => { const i = el.previousElementSibling, on = i.type === 'password'; i.type = on ? 'text' : 'password'; el.setAttribute('aria-pressed', on); el.setAttribute('aria-label', on ? 'Ocultar contraseña' : 'Ver contraseña'); i.focus(); },
  forgot: () => renderForgot($('[name=email]')?.value.trim()),
  backlogin: () => { ui.auth = 'login'; renderAuth(); },
  pass: () => form('Cambiar contraseña', 'pass', '', passField('Nueva contraseña, mínimo 6 caracteres', 'new-password')),
  newpayer: () => { const p = parseEntry(ui.draft, known()); FORMS.debt(null, null, { dir: 'owe', who: 'otro', why: p.concept && p.concept !== 'Gasto' ? p.concept : '', day: p.date && localDate(p.date) }); },
  otherpaid: () => { ui.payer = !ui.payer; refreshQuick(); },
  pickpayer: (el) => { ui.payer = false; const base = ui.draft.replace(/[\s,]+(?:en\s+)?pareja\s*$/i, '').replace(/[\s,]+$/, ''); ui.draft = el.dataset.id ? `${base} pagó ${byId('friends', el.dataset.id).name}, mi parte ` : `${base} pagó pareja`; refreshQuick(); },
  pickpair: () => { ui.draft = ui.draft.replace(/[\s,]+[^\d,]*$/, '') + ' pareja'; refreshQuick(); },
  delshared: (el) => { dlg.close(); change(() => drop('shared_expenses', el.dataset.id), 'Borrado para los dos'); },
  copy: async (el) => { try { await navigator.clipboard.writeText(el.dataset.t); toast('Enlace copiado'); } catch { toast('No se pudo copiar', 'error'); } },
  leave: async () => { await flush(); const { error } = await sb.rpc('couple_leave'); if (error) return toast(rpcErr(error), 'error'); dlg.close(); ui.view = 'amigos'; await load(); render(); toast('Ya no comparten gastos'); },
  pick: (el) => {
    const f = byId('friends', el.dataset.id), v = ui.draft, cut = v.lastIndexOf(','), tail = v.slice(cut + 1);
    ui.draft = (cut >= 0 && !/\d/.test(tail) ? v.slice(0, cut) : v.replace(/[\s,]+$/, '')) + `, ${f.name} `;
    refreshQuick();
  },
  same: (el) => { const f = byId('friends', el.dataset.id); change(() => { f.aliases = [...(f.aliases || []), el.dataset.n]; }, `Anotado: ${el.dataset.n} es ${f.name}`); refreshQuick(); },
  other: (el) => { change(() => M.addFriend(el.dataset.n), `${el.dataset.n} agregado a tus amigos`); refreshQuick(); },
  phoneoff: async () => { const { error } = await sb.from('user_phones').delete().eq('user_id', state.user.id); toast(error ? 'No se pudo quitar' : 'Celular quitado', error && 'error'); settings(); },
  import: () => $('#csv').click(),
  export: async (el) => {
    if (!M.monthTx(ui.month).length && !M.sharedMonth(ui.month).length) return toast('Este mes no tiene movimientos', 'error');
    el.disabled = true; el.textContent = 'Preparando…';
    try { const { downloadMonth } = await import('./excel.js'); await downloadMonth(ui.month, capF(monthName(ui.month))); toast('Excel listo'); }
    catch (e) { if (e.name !== 'AbortError') { console.error(e); toast('No se pudo crear el Excel. Revisa tu internet.', 'error'); } }
    el.disabled = false; el.textContent = 'Descargar Excel';
  },
  settings: () => settings(),
  theme: () => { const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = t; try { localStorage.setItem('lifeos_theme', t); } catch { /* */ } $('meta[name=theme-color]').content = t === 'dark' ? '#0F1B30' : '#E8EEF7'; settings(); },
  install: async () => { if (!installer) return; installer.prompt(); await installer.userChoice; installer = null; settings(); },
  logout: async () => { await flush(); dlg.close(); await sb.auth.signOut(); state.user = null; $('#app').innerHTML = ''; render(); },
  tgconnect: async (el) => {
    el.disabled = true; el.textContent = 'Conectando…';
    const { data, error } = await sb.functions.invoke('telegram-bot', { body: { action: 'connect' } });
    let msg = data?.error; if (error) { try { msg = (await error.context.json()).error; } catch { /* */ } }
    if (!data?.url) { $('#tg').innerHTML = `<p class="out">${esc(msg || 'No se pudo conectar. Inténtalo de nuevo.')}</p>`; return; }
    $('#tg').innerHTML = `<p>Abre el bot y toca Iniciar. El enlace sirve por 15 minutos.</p><a class="btn" style="text-decoration:none" target="_blank" rel="noopener" href="${esc(data.url)}">Abrir en Telegram</a>`;
  },
  remindset: async (el) => {
    const { error } = await sb.from('telegram_links').update({ [el.dataset.k]: el.checked }).eq('user_id', state.user.id);
    if (error) el.checked = !el.checked;
    toast(error ? 'No se pudo cambiar el aviso' : el.checked ? 'Aviso activado' : 'Aviso apagado', error && 'error');
  },
  tgtest: async (el) => {
    el.disabled = true;
    const { error } = await sb.functions.invoke('reminders', { body: { action: 'test' } });
    let m = 'Enviado, revisa tu Telegram';
    if (error) { m = 'No se pudo enviar la prueba.'; try { m = (await error.context.json()).error || m; } catch { /* */ } }
    el.disabled = false; toast(m, error && 'error');
  },
  tgoff: async () => { const { error } = await sb.from('telegram_links').delete().eq('user_id', state.user.id); toast(error ? 'No se pudo desconectar' : 'Telegram desconectado', error && 'error'); settings(); }
};
function refreshQuick() { const i = $('[name=q]'); i.value = ui.draft; $('#read').innerHTML = quickRead(); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
let installer = null; // Android ofrece instalar la app; lo guardamos para el boton de Ajustes
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installer = e; });
function installHelp() {
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) return '';
  if (installer) return '<section><b>Instalar en este equipo</b><p class="small soft">Queda con su ícono, a pantalla completa.</p><button class="btn sm" style="margin-top:8px" data-a="install">Instalar LifeOS</button></section>';
  if (/iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) return '<section><b>Instalar en tu iPhone o iPad</b><p class="small soft">En Safari toca Compartir y luego "Agregar a pantalla de inicio".</p></section>';
  if (/Android/.test(navigator.userAgent)) return '<section><b>Instalar en tu Android</b><p class="small soft">En Chrome abre el menú y toca "Instalar app" o "Agregar a pantalla principal".</p></section>';
  return '';
}
async function settings() {
  open(`<h2>Ajustes</h2><div class="body"><p class="soft">${esc(state.user.email)}</p><section><b>Entrar con tu celular</b><div id="ph" class="small soft">Revisando…</div></section><section><b>Telegram</b><div id="tg" class="small soft">Revisando…</div></section>${installHelp()}<div class="actions" style="justify-content:flex-start"><button class="btn quiet" data-a="theme">${document.documentElement.dataset.theme === 'dark' ? 'Usar tema claro' : 'Usar tema oscuro'}</button><button class="btn quiet" data-a="pass">Cambiar contraseña</button><button class="btn quiet" data-a="logout">Salir</button><button class="btn" data-a="close">Listo</button></div></div>`);
  sb.from('user_phones').select('phone').maybeSingle().then(({ data, error }) => {
    if ($('#ph')) $('#ph').innerHTML = error ? 'No se pudo revisar tu celular.' : data ? `<p>${esc(data.phone)}, con la misma contraseña.</p><button class="btn quiet sm" style="margin-top:8px" data-a="phoneoff">Quitar</button>` : '<form data-form="phone" class="inline"><input name="phone" type="tel" autocomplete="tel" aria-label="Tu celular" placeholder="987 654 321" required><button class="btn sm">Guardar</button></form>';
  });
  const { data, error } = await sb.from('telegram_links').select('chat_id,remind_bills,remind_close,remind_budget').maybeSingle();
  if (!$('#tg')) return;
  $('#tg').innerHTML = error ? 'No se pudo revisar la conexión.' : data ? '<p>Conectado. Escríbele "cena 50, Jason 15" y aparece aquí.</p>' + [['remind_bills', 'Avisarme un día antes de cada pago fijo'], ['remind_close', 'Mandarme el cierre del mes cada día 1'], ['remind_budget', 'Avisarme al llegar al 80% de un límite']].map(([k, l]) => `<label class="check"><input type="checkbox" data-a="remindset" data-k="${k}" ${data[k] ? 'checked' : ''}><span>${l}</span></label>`).join('') + '<p>Los de pagos y cierre llegan a las 9 de la mañana.</p><div class="tools" style="margin-top:8px"><button class="btn sm" data-a="tgtest">Enviarme una prueba</button><button class="btn quiet sm" data-a="tgoff">Desconectar</button></div>' : '<p>Registra gastos con un mensaje, sin abrir la app.</p><button class="btn sm" style="margin-top:8px" data-a="tgconnect">Conectar Telegram</button>';
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-a]');
  if (!el || el.type === 'checkbox') return;
  const a = el.dataset.a;
  if (ACT[a]) ACT[a](el); else FORMS[a]?.(el.dataset.id || null, el);
});
document.addEventListener('change', async (e) => {
  if (e.target.matches('input[type=checkbox][data-a]')) ACT[e.target.dataset.a](e.target);
  if (e.target.id === 'csv' && e.target.files[0]) {
    const text = (await e.target.files[0].text()).replace(/^\ufeff/, ''); e.target.value = '';
    const sep = (text.split('\n')[0].match(/;/g) || []).length > 2 ? ';' : ',';
    let rows = parseCSV(text, sep);
    if (/^fecha$/i.test(rows[0]?.[0]?.trim() || '')) rows = rows.slice(1);
    if (!rows.length) return toast('El archivo está vacío', 'error');
    pasteRows(rows, 1e6, 0);
    const m = rows[0][0].match(/^\d{4}-\d{2}/); if (m) { ui.month = m[0]; render(); }
  }
});
document.addEventListener('input', (e) => {
  if (e.target.name === 'q') { ui.draft = e.target.value; $('#read').innerHTML = quickRead(); }
  if (['amount', 'currency'].includes(e.target.name) && e.target.form?.dataset.form === 'rec') $('#fx').innerHTML = fxHint(e.target.form.amount.value, e.target.form.currency.value);
  if (e.target.dataset.input === 'search') { ui.query = e.target.value; mountSheet($('#sheet'), ui.month, { notify: toast, query: ui.query }); }
  const showWhen = (id, on) => { const x = e.target.form?.querySelector(`[data-when=${id}]`); if (x) { x.hidden = !on; if (on) x.querySelector('input')?.focus(); } };
  if (e.target.closest('[data-form=debt]') && ['who', 'why'].includes(e.target.name)) showWhen(e.target.name, e.target.value === 'otro');
  if (e.target.closest('[data-form=debt]') && e.target.name === 'dir') showWhen('owe', e.target.value === 'owe');
  if (e.target.name === 'day' && e.target.closest('[data-form=payusd]')) payFx();
  if (e.target.name === 'rate' && e.target.closest('[data-form=payusd]')) { if (e.target.value.trim()) { e.target.dataset.own = '1'; payFx(); } else { fxAsk++; delete e.target.dataset.own; $('#payfx').textContent = 'Escribe tu tipo de cambio.'; } }
  // en un gasto en dolares, el cambio y el monto en soles se mueven juntos
  if (e.target.closest('[data-form=tx]')?.rate) {
    const f = e.target.form, usd = Number(f.rate.dataset.usd);
    if (e.target.name === 'rate' && fxOf(f.rate.value)) f.amount.value = money(usd * fxOf(f.rate.value));
    if (e.target.name === 'amount' && parseAmount(f.amount.value) > 0) f.rate.value = fxText(parseAmount(f.amount.value) / usd);
  }
  if (e.target.name === 'payer' && e.target.closest('[data-form=tx]')) showWhen('payer', e.target.value === 'otro');
  if (e.target.name === 'payer' && e.target.closest('[data-form=tx]')) for (const x of e.target.form.querySelectorAll('[data-if]')) x.hidden = (x.dataset.if === 'me') === !!e.target.value;
  if (e.target.name === 'type' && e.target.closest('[data-form=rec]')) { const c = e.target.form.category; c.innerHTML = catOpts(e.target.value).map(([v, l]) => `<option value="${v}">${l}</option>`).join(''); }
});
document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, k = f.dataset.form, d = Object.fromEntries(new FormData(f));
  if (k === 'auth') return doAuth(d, $('.btn', f));
  if (k === 'forgot') return askLink(f, e.submitter);
  if (k === 'newpass') return saveNewPass(d.password, $('.btn', f));
  const r = await SUBMIT[k](d, f.dataset.id);
  if (r && k !== 'quick') dlg.close();
});
function parseCSV(text, sep) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

const AUTH_ERR = [[/invalid login/i, 'Correo o contraseña incorrectos.'], [/already registered/i, 'Ya existe una cuenta con ese correo.'], [/not confirmed/i, 'Confirma tu correo antes de entrar; revisa tu bandeja.'], [/rate limit|too many/i, 'Demasiados intentos. Espera un momento.'], [/at least/i, 'La contraseña necesita al menos 6 caracteres.'], [/fetch|network/i, 'No hay conexión con el servidor. Revisa tu internet.']];
async function doAuth({ email, password, phone: rawPhone }, btn) {
  email = email.trim();
  btn.disabled = true;
  try {
    if (ui.auth === 'login' && !email.includes('@')) {
      const phone = parsePhone(email);
      if (!phone) throw new Error('Escribe tu correo completo o tu celular de 9 dígitos.');
      const { data, error } = await sb.functions.invoke('phone-login', { body: { phone, password } });
      if (error) { let m = 'No hay conexión con el servidor. Revisa tu internet.'; try { m = (await error.context.json()).error || m; } catch { /* */ } throw new Error(m); }
      const s = await sb.auth.setSession(data);
      if (s.error) throw s.error;
      return start(s.data.user);
    }
    const celular = rawPhone?.trim() ? parsePhone(rawPhone) : null;
    if (rawPhone?.trim() && !celular) throw new Error('Revisa el celular: 9 dígitos, o con + y código si es de otro país.');
    const { data, error } = ui.auth === 'login' ? await sb.auth.signInWithPassword({ email, password }) : await sb.auth.signUp({ email, password, options: { data: celular ? { celular } : {} } });
    if (error) throw error;
    if (!data.session) return renderAuth('Te enviamos un correo para confirmar la cuenta.');
    start(data.user);
  } catch (e) { renderAuth(AUTH_ERR.find(([r]) => r.test(e.message))?.[1] || e.message); }
}
const rpcErr = (e) => (e.code === 'P0001' ? e.message : /fetch|network/i.test(e.message) ? 'No hay conexión. Inténtalo otra vez.' : 'No se pudo completar. Inténtalo de nuevo.');
// la invitacion espera aqui mientras la persona crea su cuenta
if (link.couple) try { localStorage.setItem('lifeos_invitacion', link.couple); } catch { /* */ }
const pendingInvite = () => { try { return localStorage.getItem('lifeos_invitacion') || link.couple; } catch { return link.couple; } };
const forgetInvite = () => { link.couple = null; try { localStorage.removeItem('lifeos_invitacion'); } catch { /* */ } };
function start(user) {
  state.user = user; loadLocal(); render(); load();
  if (pendingInvite()) form('Gastos en pareja', 'join', '', `<p>Te invitaron a llevar gastos juntos. Los dos verán solo lo que anoten en pareja; lo demás sigue siendo tuyo.</p>${field('Tu nombre, como lo verá tu pareja', 'name', '', 'required maxlength="40"')}`, { save: 'Aceptar' });
  const celular = user.user_metadata?.celular; // lo escribio al crear la cuenta: se activa la primera vez que entra
  if (celular) sb.from('user_phones').upsert({ user_id: user.id, phone: celular }).then(({ error }) => {
    if (error && error.code !== '23505') return;
    if (error) toast('Ese celular ya está en otra cuenta. Entra con tu correo.', 'error');
    sb.auth.updateUser({ data: { celular: null } });
  });
}

on('change', (what) => (what === 'status' ? renderSync() : render()));
on('error', async (m) => { toast(m, 'error'); await load(); });
addEventListener('online', () => load());
// cada 10 minutos trae el cambio nuevo, si no estas escribiendo
setInterval(() => { if (!document.hidden && state.user && !dlg.open && !isEditing() && !ui.draft) load(); }, 10 * 60e3);
addEventListener('offline', () => { state.status = 'offline'; renderSync(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.user && !dlg.open) load(); }); // trae lo que mandaste por Telegram

{ const v = new URLSearchParams(location.search).get('ver'); if (VIEWS[v]) ui.view = v; history.replaceState({ v: ui.view }, '', location.pathname + location.hash); }
(async () => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (!sb) { $('#app').innerHTML = '<div class="auth"><p>No se pudo cargar LifeOS. Revisa tu internet y vuelve a abrir la página.</p></div>'; return; }
  const { data } = await sb.auth.getSession();
  if (location.hash) history.replaceState(history.state, '', location.pathname);
  if (link.token || (link.recovery && data.session)) return renderNewPass();
  if (link.failed || link.recovery) { renderForgot(); $('#fmsg').textContent = 'Ese enlace ya se usó o venció. Pide otro.'; $('#fmsg').className = 'small out'; return; }
  if (data.session) start(data.session.user); else renderAuth();
})();
