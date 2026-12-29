import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEntry, parseAmount, parsePhone } from '../js/parser.js';
const today = new Date(2026, 11, 28, 20);
const p = (s, friends = []) => parseEntry(s, { today, friends });
const sh = (r) => r.shares.map((s) => `${s.name} ${s.amount}`).join('|');
test('gastos con amigos', () => {
  for (const s of ['cena 50, Jason 15, Aldair 20', 'cena 50 jason 15 aldair 20', 'pagué la cena 50, jason me debe 15 y aldair 20', '50 cena, Jason 15, Aldair 20', 'Cena S/50, Jason S/ 15, Aldair 20 soles']) {
    const r = p(s);
    assert.equal(r.kind, 'expense', s + ' ' + r.message); assert.equal(r.concept, 'Cena', s); assert.equal(r.amount, 50); assert.equal(r.category, 'Comida');
    assert.equal(sh(r), 'Jason 15|Aldair 20', s);
  }
});
test('sin amigos', () => {
  assert.deepEqual([p('taxi 12.50').amount, p('taxi 12.50').category], [12.5, 'Transporte']);
  assert.equal(p('gasté 30 en taxi').concept, 'Taxi');
  assert.equal(p('30 soles taxi').amount, 30);
  assert.equal(p('laptop 1,200').amount, 1200);
});
test('partes iguales', () => {
  assert.equal(sh(p('cena 60 entre Jason y Aldair')), 'Jason 20|Aldair 20');
  assert.equal(sh(p('cena 100 entre Jason y Aldair')), 'Jason 33.33|Aldair 33.33');
});
test('deuda suelta', () => {
  let r = p('Jason me debe 15'); assert.equal(r.kind, 'debt'); assert.equal(sh(r), 'Jason 15');
  r = p('jason me debe 15, aldair me debe 20'); assert.equal(sh(r), 'Jason 15|Aldair 20');
  r = p('jason me debe 15 por el taxi'); assert.equal(r.kind, 'debt', r.message); assert.equal(sh(r), 'Jason 15');
});
test('pagos', () => {
  let r = p('Jason pagó 15'); assert.deepEqual([r.kind, r.friend, r.amount], ['payment', 'Jason', 15]);
  r = p('aldair ya me pagó'); assert.deepEqual([r.kind, r.friend, r.amount], ['payment', 'Aldair', null]);
  assert.equal(p('jose pago 10', [{ name: 'José' }]).friend, 'José');
});
test('ingresos y fechas', () => {
  assert.equal(p('sueldo 2500').kind, 'income'); assert.equal(p('+ venta 80').kind, 'income'); assert.equal(p('cobré 300 freelance').category, 'Freelance');
  assert.equal(p('taxi 10 ayer').date.getDate(), 27); assert.equal(p('taxi 10, 24/12').date.getDate(), 24); assert.equal(p('cena 50, jason 15, ayer').shares.length, 1);
});
test('errores claros', () => {
  assert.equal(p('cena').kind, 'error'); assert.equal(p('cena 50, jason').kind, 'error'); assert.equal(p('cena 20, jason 30').kind, 'error');
  assert.equal(p('taxi 10, pan 5').kind, 'error'); assert.equal(p('').kind, 'error');
});
test('montos', () => {
  assert.equal(parseAmount('1,200.50'), 1200.5); assert.equal(parseAmount('1.200,50'), 1200.5); assert.equal(parseAmount('50,5'), 50.5); assert.ok(Number.isNaN(parseAmount('abc')));
});
test('nombres parecidos', () => {
  const fr = [{ name: 'Jason', aliases: ['Jay'] }, { name: 'Aldair' }];
  for (const n of ['Jasson', 'Jeison', 'jaosn', 'Jas']) { const r = p(`cena 50, ${n} 15`, fr); assert.equal(r.doubts[0]?.like.name, 'Jason', n); }
  assert.equal(p('cena 50, Aldahir 15', fr).doubts[0].like.name, 'Aldair');
  let r = p('cena 50, jay 15, aldair 5', fr); assert.deepEqual([r.shares[0].name, r.doubts.length, r.news.length], ['Jason', 0, 0]);
  r = p('cena 50, Mateo 15', fr); assert.deepEqual([r.doubts.length, r.news], [0, ['Mateo']]);
  assert.equal(p('Jeison pagó 5', fr).doubts.length, 1);
});
test('celulares', () => {
  assert.equal(parsePhone('987 654 321'), '+51987654321'); assert.equal(parsePhone('+51 987-654-321'), '+51987654321'); assert.equal(parsePhone('51987654321'), '+51987654321');
  assert.equal(parsePhone('+1 415 555 0100'), '+14155550100'); assert.equal(parsePhone('12345'), null);
});
test('modo pareja', () => {
  const q = (s) => parseEntry(s, { today, friends: [{ name: 'Jason' }], partner: 'Ana' });
  for (const s of ['mercado 80 pareja', 'mercado 80, pareja', 'pareja mercado 80', 'mercado 80 con Ana', 'mercado 80 entre pareja', 'mercado 80, ana 40', 'mercado 80 en pareja']) { const r = q(s); assert.deepEqual([r.kind, r.concept, r.amount, r.other], ['shared', 'Mercado', 80, 40], s + ' ' + r.message); }
  assert.equal(q('mercado 80, pareja 30').other, 30); assert.equal(q('mercado 80, pareja 30, ayer').date.getDate(), 27);
  assert.deepEqual([q('Ana pagó 40').kind, q('Ana pagó 40').amount], ['sharedpay', 40]); assert.equal(q('pareja ya pagó').kind, 'sharedpay');
  assert.equal(q('Ana me debe 15').other, 15); assert.equal(q('cena 80, Jason 10, pareja 20').kind, 'error'); assert.equal(q('cena 80, Jason 10').kind, 'expense');
  assert.equal(p('mercado 80 pareja').kind, 'expense');
});
