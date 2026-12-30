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
test('lo que debo yo', () => {
  const fr = [{ name: 'Jason' }, { name: 'Aldair' }], q = (s) => p(s, fr);
  for (const s of ['cena 60 pagó Jason, mi parte 20', 'Jason pagó la cena 60, mi parte 20', 'cena 60, pagó jason, yo 20', 'cena 60 pago jason, mi parte 20', 'cena 60 pagó Jason entre 3', 'Jason pagó la cena, mi parte 20', 'Jason pagó cena 60 entre 3 personas', 'cena 60 pagó Jason entre Aldair y yo', 'le debo 20 a Jason por la cena', 'debo 20 a jason cena', 'le debo a Jason 20 por cena', 'Jason pagó 60 de la cena, mi parte 20']) {
    const r = q(s); assert.deepEqual([r.kind, r.friend, r.concept, r.amount, r.category, r.loan], ['owe', 'Jason', 'Cena', 20, 'Comida', false], s + ' ' + (r.message || ''));
  }
  assert.equal(q('cena 60 pagó Jason a medias').amount, 30); assert.equal(q('cena 60 pagó Jason, mi parte 20, ayer').date.getDate(), 27);
  assert.equal(q('le debo 20 a Jason').concept, 'Deuda con Jason');
  let r = q('Jason me prestó 100'); assert.deepEqual([r.kind, r.loan, r.amount, r.concept], ['owe', true, 100, 'Préstamo']);
  r = q('le pagué 20 a Jason'); assert.deepEqual([r.kind, r.friend, r.amount], ['mypay', 'Jason', 20]); r = q('ya le pagué a Jason'); assert.deepEqual([r.kind, r.amount], ['mypay', null]); assert.equal(q('le pagué a Jason 20').amount, 20);
  assert.equal(q('cena 60 pagó Jason').kind, 'error'); assert.equal(q('cena 20 pagó Jason, mi parte 30').kind, 'error'); assert.equal(q('le debo a Jason').kind, 'error');
  assert.equal(q('Jason pagó 15').kind, 'payment'); assert.equal(q('Jason ya me pagó').kind, 'payment'); assert.equal(q('pagué la cena 50, Jason 15').kind, 'expense'); assert.equal(q('Jason me debe 15').kind, 'debt'); assert.equal(q('pago luz 50').kind, 'expense');
  assert.equal(q('cena 60 pagó Jasson, mi parte 20').doubts[0].like.name, 'Jason'); assert.deepEqual(q('cena 60 pagó Mateo, mi parte 20').news, ['Mateo']);
  const w = (s) => parseEntry(s, { today, friends: fr, partner: 'Ana' });
  r = w('mercado 80 pagó Ana'); assert.deepEqual([r.kind, r.amount, r.other, r.byPartner], ['shared', 80, 40, true]); assert.equal(w('mercado 80 pagó pareja, mi parte 30').other, 30);
  assert.deepEqual([w('le debo 20 a Ana por taxi').kind, w('le debo 20 a Ana por taxi').byPartner], ['shared', true]); assert.deepEqual([w('le pagué 40 a pareja').kind, w('le pagué 40 a pareja').mine], ['sharedpay', true]);
});
test('dolares', () => {
  const fr = [{ name: 'Jason' }], q = (s, rate = 3.5) => parseEntry(s, { today, friends: fr, partner: 'Ana', rate });
  for (const s of ['Claude 20 dólares', 'claude $20', '$20 claude', 'Claude US$ 20', 'claude 20 usd', '20 dolares claude', '20 dólares de claude', 'pagué 20 dólares en claude']) { const r = q(s); assert.deepEqual([r.kind, r.concept, r.amount, r.usd, r.category], ['expense', 'Claude', 70, 20, 'Servicios'], s + ' ' + JSON.stringify(r)); }
  let r = q('hotel 100 dólares, Jason 30'); assert.deepEqual([r.amount, r.shares[0].amount], [350, 105]);
  r = q('juego $10 pagó Jason, mi parte $5'); assert.deepEqual([r.kind, r.amount, r.usd], ['owe', 17.5, 5]);
  r = q('hotel 100 usd pareja'); assert.deepEqual([r.kind, r.amount, r.other], ['shared', 350, 175]);
  assert.equal(q('claude $20', null).kind, 'error'); assert.equal(q('taxi 20').usd, undefined); assert.equal(q('compré dólares 350').amount, 350);
  r = q('cena 10 usd entre Jason y Aldo', 3.333); assert.ok(r.shares.reduce((a, s) => a + s.amount, 0) <= r.amount);
});
test('dolares por fecha', () => {
  const o = { today, friends: [{ name: 'Jason' }], rate: 3.6, rateOn: (d) => (d.getDate() === 27 ? 3.4 : 3.6) };
  assert.equal(parseEntry('claude $20 ayer', o).amount, 68); assert.equal(parseEntry('claude $20', o).amount, 72);
  assert.equal(parseEntry('le debo 20 dólares a Jason por hotel, ayer', o).amount, 72);
  assert.deepEqual(parseEntry('Jason me debe 20 dólares', o).shares, [{ name: 'Jason', amount: 72, usd: 20 }]);
  const r = parseEntry('le pagué 20 dólares a Jason', o); assert.deepEqual([r.kind, r.amount, r.usd], ['mypay', 72, 20]);
});
test('cambio escrito a mano', () => {
  const q = (s, o = {}) => parseEntry(s, { today, friends: [{ name: 'Jason' }], rate: 3.5, ...o });
  for (const s of ['claude 20 dólares a 3.75', 'claude $20 tc 3.75', 'claude 20 usd, tipo de cambio 3,75', 'claude $20 al cambio de 3.75', 'claude $20 a 3.75 ayer']) { const r = q(s, { rate: null }); assert.deepEqual([r.kind, r.concept, r.amount, r.usd, r.rate], ['expense', 'Claude', 75, 20, 3.75], s + JSON.stringify(r)); }
  assert.equal(q('claude $20 a 3.5075').amount, 70.15);
  for (const s of ['le pagué a Jason a 3.75', 'le pagué a Jason tc 3.75', 'le pagué a Jason ayer a 3.75']) { const r = q(s); assert.deepEqual([r.kind, r.friend, r.amount, r.rate, r.ownRate], ['mypay', 'Jason', null, 3.75, true], s + JSON.stringify(r)); }
  let r = q('le pagué 20 dólares a Jason a 3.75'); assert.deepEqual([r.kind, r.friend, r.amount], ['mypay', 'Jason', 75]);
  r = q('le debo 20 dólares a Jason por hotel'); assert.deepEqual([r.amount, r.ownRate], [70, false]);
  assert.equal(q('le pagué 3.50 a Jason').amount, 3.5); assert.equal(q('le pagué a Jason 3.50').amount, 3.5); assert.equal(q('pan 3.50').amount, 3.5); assert.equal(q('Jason pagó tc 3.75').ownRate, true);
  assert.equal(q('cambio 3.50').kind, 'expense'); assert.equal(q('compré dólares 350').rate, undefined);
  assert.deepEqual(q('hotel 100 dólares, Jason 30').shares[0].amount, 105);
});
