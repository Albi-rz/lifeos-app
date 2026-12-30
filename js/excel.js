// Excel del mes: resumen, movimientos y deudas, con formato y formulas
import { state } from './store.js';
import * as M from './model.js';

const LIB = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
const load = () => (window.ExcelJS ? Promise.resolve() : new Promise((ok, no) => { const s = document.createElement('script'); s.src = LIB; s.onload = ok; s.onerror = () => { s.remove(); no(new Error('sin internet')); }; document.head.append(s); }));
const SOLES = '"S/" #,##0.00', NAVY = 'FF0E2038', FONT = { name: 'Calibri', size: 11 };
const day = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };

function sheet(wb, name, cols) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = cols.map(([header, width, numFmt]) => ({ header, width, style: { font: FONT, ...(numFmt && { numFmt }), ...(/yyyy/.test(numFmt || '') && { alignment: { horizontal: 'left' } }) } }));
  ws.getRow(1).eachCell((c) => { c.font = { ...FONT, bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } }; c.alignment = { vertical: 'middle', horizontal: cols[c.col - 1][2] && !/yyyy/.test(cols[c.col - 1][2]) ? 'right' : 'left' }; });
  ws.getRow(1).height = 22;
  return ws;
}
const total = (ws, label, at, cells) => {
  const r = ws.getRow(at); r.getCell(1).value = label;
  for (const [col, formula, result] of cells) r.getCell(col).value = { formula, result };
  r.eachCell((c) => { c.font = { ...FONT, bold: true }; c.border = { top: { style: 'thin' } }; });
};

export async function buildMonth(month, title) {
  await load();
  const wb = new window.ExcelJS.Workbook(), tx = M.monthTx(month).sort((a, b) => M.txDay(a).localeCompare(M.txDay(b)) || a.id - b.id);
  const s = M.monthSummary(month), partner = M.couple()?.other?.name || 'Pareja';
  const res = sheet(wb, 'Resumen', [['Categoría', 26], ['Gastaste', 16, SOLES], ['Límite', 16, SOLES], ['Usado', 12, '0%']]);
  const mov = sheet(wb, 'Movimientos', [['Fecha', 13, 'dd/mm/yyyy'], ['Concepto', 32], ['Categoría', 18], ['Tipo', 12], ['Monto', 15, SOLES], ['Tu parte', 15, SOLES], ['Dólares', 12, '"US$" #,##0.00'], ['Amigos', 34]]);

  const rows = [
    ...tx.map((t) => ({ d: M.txDay(t), v: [t.name, M.catLabel(t.category || 'Otra'), t.type === 'income' ? 'Ingreso' : 'Gasto', Math.abs(t.amount), t.type === 'income' ? null : M.mine(t), t.usd || null, M.sharesText(t)] })),
    ...M.sharedMonth(month).filter((e) => e.kind !== 'payment').map((e) => ({ d: e.day, v: [e.concept, M.catLabel(e.category), 'Gasto', e.amount, M.sharedMine(e), null, `En pareja, pagó ${M.paidByMe(e) ? 'yo' : partner}`] }))
  ].sort((a, b) => a.d.localeCompare(b.d));
  for (const r of rows) mov.addRow([day(r.d), ...r.v]);
  const end = Math.max(2, rows.length + 1);
  mov.autoFilter = { from: 'A1', to: `H${end}` };
  total(mov, 'Gastos', end + 2, [[5, `SUMIFS(E2:E${end},D2:D${end},"Gasto")`, rows.filter((r) => r.v[2] === 'Gasto').reduce((a, r) => a + r.v[3], 0)], [6, `SUM(F2:F${end})`, s.own]]);
  total(mov, 'Ingresos', end + 3, [[5, `SUMIFS(E2:E${end},D2:D${end},"Ingreso")`, s.income]]);

  const cats = [...new Set([...Object.keys(s.cats), ...state.budgets.map((b) => b.category)])].map((c) => ({ c, n: s.cats[c] || 0, b: state.budgets.find((b) => b.category === c)?.budget_limit || null })).sort((a, b) => b.n - a.n);
  cats.forEach(({ c, n, b }, i) => {
    const r = i + 2, label = M.catLabel(c);
    res.addRow([label, { formula: `SUMIFS(Movimientos!$F$2:$F$${end},Movimientos!$C$2:$C$${end},A${r},Movimientos!$D$2:$D$${end},"Gasto")`, result: n }, b, b ? { formula: `B${r}/C${r}`, result: n / b } : null]);
    if (b && n > b) res.getCell(`D${r}`).font = { ...FONT, bold: true, color: { argb: 'FFB8324A' } };
  });
  const e2 = Math.max(2, cats.length + 1);
  total(res, 'Total gastado', e2 + 2, [[2, `SUM(B2:B${e2})`, s.own]]);
  total(res, 'Ingresos', e2 + 3, [[2, `Movimientos!E${end + 3}`, s.income]]);
  total(res, 'Te queda', e2 + 4, [[2, `B${e2 + 3}-B${e2 + 2}`, s.income - s.own]]);

  const open = state.debts.filter((d) => M.pending(d) > 0).sort((a, b) => a.debt_date.localeCompare(b.debt_date));
  if (open.length) {
    const ws = sheet(wb, 'Deudas pendientes', [['Fecha', 13, 'dd/mm/yyyy'], ['Persona', 22], ['Qué', 16], ['Por', 30], ['Pendiente', 15, SOLES]]);
    for (const d of open) ws.addRow([day(d.debt_date), M.friendById(d.friend_id)?.name || '?', M.isOwe(d) ? 'Le debes' : 'Te debe', d.concept, M.pending(d)]);
    const n = open.length + 1, sum = (f) => open.filter(f).reduce((a, d) => a + M.pending(d), 0);
    total(ws, 'Te deben', n + 2, [[5, `SUMIFS(E2:E${n},C2:C${n},"Te debe")`, sum((d) => !M.isOwe(d))]]);
    total(ws, 'Debes', n + 3, [[5, `SUMIFS(E2:E${n},C2:C${n},"Le debes")`, sum((d) => M.isOwe(d))]]);
  }
  wb.title = `LifeOS, ${title}`;
  return wb.xlsx.writeBuffer();
}

export async function downloadMonth(month, title) {
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name = `LifeOS ${title}.xlsx`;
  const file = new File([await buildMonth(month, title)], name, { type });
  // en el celular se abre el menu para guardar o enviar; en la compu se descarga
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') throw e; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
