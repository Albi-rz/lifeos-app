// Hoja tipo Excel: teclado, pegar desde Excel, copiar, deshacer
import { state, mutate, localDate } from './store.js';
import { isUsd, EXPENSE_CATS, INCOME_CATS, parseAmount, parseEntry, guessCategory, norm, money } from './parser.js';
import { monthTx, txDay, mine, sharesText, debtsOf, oweOf, payerIn, setPayer, ensureFriend, rate, pending, makeTx, setShares, syncDebtInfo, removeTx, toDate, catLabel, catColor } from './model.js';

const COLS = [
  { f: 'date', label: 'Fecha', w: 104 }, { f: 'name', label: 'Concepto', w: 200 }, { f: 'category', label: 'Categoría', w: 150 },
  { f: 'type', label: 'Tipo', w: 88 }, { f: 'amount', label: 'Monto', w: 104, num: true },
  { f: 'friends', label: 'Amigos', w: 186 }, { f: 'mine', label: 'Tu parte', w: 92, num: true, ro: true }
];
const LAST = COLS.length - 2;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

let root, month, notify, order = [], drafts = {}, seq = 0, query = '';
let cur = { r: 0, c: 1 }, anchor = null, editor = null;
const undos = [];

export function mountSheet(el, m, opts) {
  if (editor) commit();
  notify = opts.notify; query = opts.query || '';
  if (m !== month) { month = m; order = []; drafts = {}; cur = { r: 0, c: 1 }; anchor = null; undos.length = 0; }
  if (root !== el) { root = el; bind(); }
  draw();
}
export const isEditing = () => !!editor;

function sync() {
  const txs = monthTx(month).sort((a, b) => txDay(a).localeCompare(txDay(b)) || a.id - b.id);
  const ids = new Set(txs.map((t) => 't' + t.id));
  order = order.filter((k) => ids.has(k) || drafts[k]);
  const have = new Set(order);
  const fresh = txs.map((t) => 't' + t.id).filter((k) => !have.has(k));
  if (fresh.length) { // lo nuevo entra antes de las filas a medio llenar
    const at = order.findIndex((k) => drafts[k]);
    order.splice(at < 0 ? order.length : at, 0, ...fresh);
  }
}
function visible() {
  const q = norm(query);
  const rows = q ? order.filter((k) => { const r = row(k); return norm([r.name, catLabel(r.category), r.friends].join(' ')).includes(q); }) : order.slice();
  if (!q) { const blanks = Math.max(4, 16 - rows.length); for (let i = 0; i < blanks; i++) rows.push('blank' + i); }
  return rows;
}
const txOf = (k) => (k?.[0] === 't' ? state.transactions.find((t) => 't' + t.id === k) : null);
function row(k) {
  const t = txOf(k);
  if (t) return { tx: t, date: txDay(t), name: t.name, category: t.category, type: t.type, amount: Math.abs(t.amount), friends: sharesText(t), mine: t.type === 'income' ? null : mine(t) };
  return drafts[k] || { empty: true, date: '', name: '', category: '', type: '', amount: null, friends: '' };
}
function text(r, f) {
  const v = r[f];
  if (v === null || v === undefined || v === '') return '';
  if (f === 'date') return v.split('-').reverse().join('/');
  if (f === 'amount' || f === 'mine') return fmt(v);
  if (f === 'type') return v === 'income' ? 'Ingreso' : 'Gasto';
  if (f === 'category') return catLabel(v);
  return v;
}

function draw() {
  sync();
  const rows = visible();
  cur.r = Math.min(cur.r, Math.max(0, rows.length - 1));
  const box = range();
  const data = rows.map(row);
  const sum = (f) => money(data.reduce((a, r) => a + (r.amount && f(r) ? f(r) : 0), 0));
  const wrap = root.querySelector('.sheet-scroll');
  const keep = wrap ? [wrap.scrollLeft, wrap.scrollTop] : [0, 0];
  root.innerHTML = `
    <div class="sheet-scroll" tabindex="0" role="grid" aria-label="Hoja de movimientos">
      <table class="sheet"><colgroup><col style="width:40px">${COLS.map((c) => `<col style="width:${c.w}px">`).join('')}<col style="width:40px"></colgroup>
      <thead><tr><th></th>${COLS.map((c) => `<th class="${c.num ? 'num' : ''}">${c.label}</th>`).join('')}<th></th></tr></thead>
      <tbody>${rows.map((k, i) => {
        const r = data[i];
        const half = !r.tx && !r.empty;
        return `<tr data-k="${k}" class="${half ? 'half' : ''}"><th scope="row">${i + 1}</th>${COLS.map((c, j) => {
          const on = i === cur.r && j === cur.c, inBox = i >= box.r1 && i <= box.r2 && j >= box.c1 && j <= box.c2;
          let body = esc(text(r, c.f));
          if (c.f === 'category' && body) body = `<i class="dot" style="background:${catColor(r.category)}"></i>${body}`;
          if (c.f === 'amount' && r.tx?.usd) body = `<small class="soft">$${r.tx.usd}</small> ${body}`;
          if (c.f === 'friends' && r.tx && oweOf(r.tx.id)) body = `<span class="${pending(oweOf(r.tx.id)) <= 0 ? 'settled' : 'owe'}">${body}</span>`;
          else if (c.f === 'friends' && r.tx) body = debtsOf(r.tx.id).map((d) => { const n = state.friends.find((x) => x.id === d.friend_id)?.name; return `<span class="${pending(d) <= 0 ? 'settled' : ''}">${esc(n)} ${d.amount}</span>`; }).join(', ');
          return `<td data-c="${j}" role="gridcell" class="${[c.num && 'num', on && 'on', inBox && (box.r1 !== box.r2 || box.c1 !== box.c2) && 'sel', c.ro && 'ro', c.f === 'amount' && r.type === 'income' && 'inc'].filter(Boolean).join(' ')}">${body}</td>`;
        }).join('')}<td class="rowdel">${r.empty ? '' : `<button type="button" data-del="${k}" aria-label="Borrar fila ${i + 1}">×</button>`}</td></tr>`;
      }).join('')}</tbody>
      <tfoot><tr><th></th><td colspan="4">Tus gastos del mes${query ? ' (lo filtrado)' : ''}</td><td class="num">${fmt(sum((r) => (r.tx && r.type === 'expense' ? r.amount : 0)))}</td><td class="num lentsum">${fmt(sum((r) => (r.tx && r.type === 'expense' ? r.amount - r.mine : 0)))}</td><td class="num">${fmt(sum((r) => (r.tx && r.type === 'expense' ? r.mine : 0)))}</td><td></td></tr></tfoot>
      </table></div>`;
  const w = root.querySelector('.sheet-scroll');
  [w.scrollLeft, w.scrollTop] = keep;
}
function range() {
  const a = anchor || cur;
  return { r1: Math.min(a.r, cur.r), r2: Math.max(a.r, cur.r), c1: Math.min(a.c, cur.c), c2: Math.max(a.c, cur.c) };
}
const cell = () => root.querySelector(`tbody tr:nth-child(${cur.r + 1}) td[data-c="${cur.c}"]`);
function move(dr, dc, extend) {
  if (extend) anchor ||= { ...cur }; else anchor = null;
  cur = { r: Math.max(0, Math.min(visible().length - 1, cur.r + dr)), c: Math.max(0, Math.min(COLS.length - 1, cur.c + dc)) };
  refocus();
}
function refocus() {
  draw();
  const w = root.querySelector('.sheet-scroll');
  w.focus({ preventScroll: true });
  cell()?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function defaults(k) {
  const rows = visible(), i = rows.indexOf(k);
  let date = null;
  for (let j = i - 1; j >= 0 && !date; j--) date = row(rows[j]).date || null;
  const today = localDate();
  return { date: today.startsWith(month) ? today : date || month + '-01', name: '', category: '', type: 'expense', amount: null, friends: '' };
}
function parseDay(v) {
  v = v.trim();
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); let y, mo, d;
  if (m) [, y, mo, d] = m.map(Number);
  else if ((m = v.match(/^(\d{1,2})(?:[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?)?$/))) {
    d = +m[1]; mo = m[2] ? +m[2] : +month.slice(5); y = m[3] ? +m[3] + (m[3].length === 2 ? 2000 : 0) : +month.slice(0, 4);
  } else return null;
  const dt = new Date(y, mo - 1, d, 12);
  return dt.getMonth() === mo - 1 && dt.getDate() === d ? localDate(dt) : null;
}
function parseShares(v, amount) {
  if (!v.trim()) return [];
  const p = parseEntry(`x ${amount || 1e9}, ${v}`, { friends: state.friends });
  const eq = p.kind !== 'expense' && /^[^\d]+$/.test(v) ? parseEntry(`x ${amount} entre ${v}`, { friends: state.friends }) : p;
  if (eq.kind !== 'expense') throw new Error(eq.message || 'Escribe por ejemplo: Jason 15, Aldair 20');
  return eq.shares;
}

// escribe un valor en una fila (dentro de mutate). Devuelve la clave final de la fila
function setCell(k, f, raw) {
  raw = String(raw ?? '').trim();
  let t = txOf(k), v = raw;
  if (f === 'mine') return k;
  if (f === 'date') { v = parseDay(raw); if (!v) { if (!raw && !t) return k; throw new Error(`No entiendo la fecha "${raw}". Usa día/mes/año.`); } }
  let usd = null;
  if (f === 'amount') {
    const dollars = raw && isUsd(raw);
    v = raw ? Math.abs(parseAmount(dollars ? raw.replace(/us\s*\$|\$|usd|d[oó]lar(es)?/gi, '') : raw)) : null;
    if (Number.isNaN(v)) throw new Error(`"${raw}" no es un monto.`);
    if (dollars && v) { if (!rate()) throw new Error('Todavía no tengo el tipo de cambio. Escribe el monto en soles.'); usd = v; v = money(v * rate()); }
  }
  if (f === 'type') v = /^(i|\+)/i.test(raw) ? 'income' : 'expense';
  if (f === 'category' && raw) v = [...EXPENSE_CATS, ...INCOME_CATS].find((c) => norm(c) === norm(raw)) || raw;
  if (!t) {
    if (!raw && !drafts[k]) return k;
    let nk = k;
    if (!drafts[k]) { nk = 'd' + ++seq; drafts[nk] = defaults(k); order.push(nk); }
    const d = drafts[nk];
    d[f] = v;
    if (usd) d.usd = usd;
    if (d.name && d.amount > 0) {
      const who = payerIn(d.friends), shares = who ? [] : parseShares(d.friends, d.amount);
      if (who && d.type === 'income') throw new Error('Un ingreso no se divide entre amigos.');
      if (shares.length && d.type === 'income') throw new Error('Un ingreso no se divide entre amigos.');
      t = makeTx({ name: d.name, category: d.category || guessCategory(d.name, d.type), amount: d.amount, type: d.type, day: d.date, usd: d.usd });
      if (shares.length) setShares(t, shares);
      if (who) setPayer(t, ensureFriend(who));
      order[order.indexOf(nk)] = 't' + t.id; delete drafts[nk];
      return 't' + t.id;
    }
    return nk;
  }
  if (f === 'name') { if (!raw) throw new Error('El concepto no puede quedar vacío. Para borrar la fila usa la ×.'); t.name = raw; syncDebtInfo(t); }
  if (f === 'amount') {
    if (!v) throw new Error('El monto tiene que ser mayor a cero.');
    if (money(Math.abs(t.amount) - mine(t)) > v) throw new Error('Tus amigos deben más que ese monto. Cambia primero la columna Amigos.');
    t.amount = t.type === 'income' ? v : -v;
    if (usd) t.usd = usd;
    syncDebtInfo(t);
  }
  if (f === 'type') { if (v === 'income' && (debtsOf(t.id).length || oweOf(t.id))) throw new Error('Un ingreso no se divide entre amigos.'); if (v !== t.type) { t.type = v; t.amount = -t.amount; t.category = guessCategory(t.name, v); } }
  if (f === 'category') t.category = raw ? v : 'Otra';
  if (f === 'date') { t.created_at = toDate(v).toISOString(); syncDebtInfo(t); }
  if (f === 'friends') { if (raw && t.type === 'income') throw new Error('Un ingreso no se divide entre amigos.'); const who = payerIn(raw); if (who) { setShares(t, []); setPayer(t, ensureFriend(who)); } else { setPayer(t, null); setShares(t, parseShares(raw, Math.abs(t.amount))); } }
  return k;
}
function run(fn) {
  const prev = { order: order.slice(), drafts: structuredClone(drafts) };
  const data = structuredClone({ transactions: state.transactions, debts: state.debts, friends: state.friends });
  try {
    const m = mutate(fn);
    undos.push(() => { m.undo(); order = prev.order; drafts = prev.drafts; });
    if (undos.length > 50) undos.shift();
    return m;
  } catch (e) {
    Object.assign(state, data); order = prev.order; drafts = prev.drafts;
    notify(e.message, 'error');
    return null;
  }
}

function edit(initial) {
  if (editor || COLS[cur.c].ro) return;
  const k = visible()[cur.r], f = COLS[cur.c].f, r = row(k), td = cell();
  if (!td) return;
  let v = initial ?? (f === 'amount' ? r.amount ?? '' : text(r, f));
  let inp;
  if (f === 'type') {
    inp = document.createElement('select');
    inp.innerHTML = '<option value="Gasto">Gasto</option><option value="Ingreso">Ingreso</option>';
    inp.value = /^i/i.test(v) ? 'Ingreso' : 'Gasto';
  } else {
    inp = document.createElement('input');
    inp.value = v;
    if (f === 'amount') inp.inputMode = 'decimal';
    if (f === 'category') {
      const id = 'cats-list'; document.getElementById(id)?.remove();
      const dl = document.createElement('datalist'); dl.id = id;
      const base = r.type === 'income' ? INCOME_CATS : EXPENSE_CATS;
      dl.innerHTML = [...new Set([...base, ...state.transactions.filter((t) => t.type === (r.type || 'expense')).map((t) => t.category)])].map((c) => `<option value="${esc(catLabel(c))}">`).join('');
      document.body.append(dl); inp.setAttribute('list', id);
    }
    if (f === 'friends') inp.placeholder = 'Jason 15, o Pagó Jason';
    if (f === 'date') inp.placeholder = 'día/mes';
  }
  inp.setAttribute('aria-label', COLS[cur.c].label);
  inp.className = 'cell-input' + (COLS[cur.c].num ? ' num' : '');
  td.textContent = ''; td.append(inp); td.classList.add('editing');
  editor = { inp, k, f, was: String(f === 'amount' ? r.amount ?? '' : text(r, f)) };
  inp.focus();
  if (initial === undefined && inp.select) inp.select();
  inp.addEventListener('blur', () => { if (editor?.inp === inp) { commit(); draw(); } });
}
function commit() {
  if (!editor) return true;
  const { inp, k, f, was } = editor; editor = null;
  let v = inp.value;
  if (f === 'category' && norm(v) === 'educacion') v = 'Educacion';
  if (v.trim() === was.trim()) return true;
  return !!run(() => setCell(k, f, v));
}
function cancel() { editor = null; refocus(); }

function clearRange() {
  const b = range(), rows = visible();
  run(() => {
    for (let i = b.r1; i <= b.r2; i++) {
      const k = rows[i], r = row(k);
      if (r.empty) continue;
      if (b.c1 === 0 && b.c2 >= LAST) { r.tx ? removeTx(r.tx.id) : delete drafts[k]; continue; }
      for (let c = b.c1; c <= Math.min(b.c2, LAST); c++) if (!r.tx || ['category', 'friends'].includes(COLS[c].f)) setCell(k, COLS[c].f, '');
        else throw new Error('Para borrar un movimiento usa la × de su fila.');
    }
  });
  refocus();
}
function copy(e) {
  if (editor) return;
  const b = range(), rows = visible();
  e.clipboardData.setData('text/plain', rows.slice(b.r1, b.r2 + 1).map((k) => { const r = row(k); return COLS.slice(b.c1, b.c2 + 1).map((c) => (c.num ? (r[c.f] ?? '') : text(r, c.f))).join('\t'); }).join('\n'));
  e.preventDefault();
}
function paste(e) {
  if (editor) return;
  const raw = e.clipboardData.getData('text/plain');
  if (!raw) return;
  e.preventDefault();
  let lines = raw.replace(/\r/g, '').replace(/\n+$/, '').split('\n').map((l) => l.split('\t'));
  if (/^fecha$/i.test(lines[0][0]?.trim())) lines = lines.slice(1);
  pasteRows(lines, cur.r, cur.c);
}
export function pasteRows(lines, startRow, startCol) {
  const rows = visible();
  const m = run(() => {
    lines.forEach((vals, i) => {
      let k = rows[startRow + i] || 'blank' + (1000 + i);
      const fields = vals.map((v, j) => [COLS[startCol + j]?.f, v]).filter(([f, v]) => f && f !== 'mine' && (v.trim() || txOf(k)));
      // concepto al final: asi la fila se crea ya con su fecha, categoria y amigos
      if (!txOf(k)) fields.sort((a, b) => (a[0] === 'name') - (b[0] === 'name'));
      for (const [f, v] of fields) {
        try { k = setCell(k, f, v); } catch (err) { throw new Error(`Fila ${i + 1}: ${err.message}`); }
      }
    });
  });
  if (m) notify(lines.length === 1 ? 'Fila pegada' : `${lines.length} filas pegadas`);
  if (root) refocus();
  return !!m;
}

function bind() {
  root.addEventListener('pointerdown', (e) => {
    const td = e.target.closest('td[data-c]');
    if (!td || e.target.closest('.cell-input')) return;
    const at = { r: td.parentElement.rowIndex - 1, c: +td.dataset.c };
    const same = at.r === cur.r && at.c === cur.c;
    const ok = commit();
    if (e.pointerType !== 'mouse') { // en pantalla tactil: un toque escribe
      td.dataset.tap = '1';
      root._tap = at; return;
    }
    e.preventDefault();
    if (!ok) return refocus();
    if (e.shiftKey) anchor ||= { ...cur }; else anchor = null;
    cur = at; refocus();
    if (same && !e.shiftKey && e.detail >= 2) return edit();
    const drag = (ev) => {
      const o = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('td[data-c]');
      if (!o || !root.contains(o)) return;
      const n = { r: o.parentElement.rowIndex - 1, c: +o.dataset.c };
      if (n.r === cur.r && n.c === cur.c) return;
      anchor ||= at; cur = n; draw();
    };
    const up = () => { window.removeEventListener('pointermove', drag); window.removeEventListener('pointerup', up); root.querySelector('.sheet-scroll')?.focus({ preventScroll: true }); };
    window.addEventListener('pointermove', drag); window.addEventListener('pointerup', up);
  });
  root.addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      const k = del.dataset.del, t = txOf(k);
      run(() => (t ? removeTx(t.id) : delete drafts[k]));
      refocus();
      return notify(t ? `${t.name} borrado` : 'Fila borrada', 'ok', undo);
    }
    if (root._tap) { cur = root._tap; anchor = null; root._tap = null; draw(); edit(); }
  });
  root.addEventListener('dblclick', (e) => { if (!editor && e.target.closest('td[data-c]')) edit(); });
  root.addEventListener('copy', copy);
  root.addEventListener('paste', paste);
  root.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (editor) {
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const k = editor.k, ok = commit();
        if (ok && k.startsWith('blank')) { const last = order.length - 1; if (last >= 0) cur.r = visible().indexOf(order[last]); }
        if (!ok) return refocus();
        e.key === 'Enter' ? move(e.shiftKey ? -1 : 1, 0) : step(e.shiftKey ? -1 : 1);
      } else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
      return;
    }
    if (e.target.closest('button')) return;
    const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (arrows[e.key]) { e.preventDefault(); return move(...arrows[e.key], e.shiftKey); }
    if (e.key === 'Tab') {
      if ((e.shiftKey && cur.c === 0 && cur.r === 0)) return;
      e.preventDefault(); return step(e.shiftKey ? -1 : 1);
    }
    if (e.key === 'Escape') { e.preventDefault(); document.activeElement.blur(); return; } // sale de la hoja con teclado
    if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); return edit(); }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); return clearRange(); }
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); return undo(); }
    if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); anchor = { r: 0, c: 0 }; cur = { r: Math.max(0, order.length - 1), c: COLS.length - 1 }; return refocus(); }
    if (!mod && !e.altKey && e.key.length === 1) { e.preventDefault(); edit(e.key); }
  });
}
function step(d) {
  let c = cur.c + d, r = cur.r;
  if (c > LAST) { c = 0; r++; } else if (c < 0) { c = LAST; r--; }
  anchor = null; cur = { r: Math.max(0, Math.min(visible().length - 1, r)), c }; refocus();
}
export function undo() {
  const u = undos.pop();
  if (!u) return notify('No hay nada que deshacer');
  u(); refocus(); notify('Deshecho');
}
export function startNewRow() { sync(); cur = { r: visible().findIndex((k) => k.startsWith('blank')), c: 1 }; anchor = null; refocus(); edit(); }
