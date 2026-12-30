// Lee frases como "cena 50, Jason 15, Aldair 20". Lo usan la web y el bot de Telegram:
// si cambias algo aqui, copia el archivo a supabase/functions/telegram-bot/parser.js
export const EXPENSE_CATS = ['Comida', 'Vivienda', 'Transporte', 'Entretenimiento', 'Salud', 'Educacion', 'Ropa', 'Servicios', 'Otra'];
export const INCOME_CATS = ['Salario', 'Ingreso extra', 'Freelance', 'Regalo', 'Otra'];

const WORDS = {
  Comida: 'cena almuerzo desayuno comida pizza pollo polleria chifa cevicheria ceviche hamburguesa cafe lonche menu restaurante mercado supermercado super wong metro tottus plazavea vivanda tambo oxxo rappi pedidosya snack helado pan postre cerveza cervezas chelas trago tragos bodega',
  Vivienda: 'alquiler renta departamento depa mantenimiento hipoteca muebles ferreteria',
  Transporte: 'taxi uber cabify indrive didi bus pasaje pasajes gasolina combustible peaje estacionamiento cochera metropolitano tren vuelo',
  Entretenimiento: 'cine netflix spotify disney hbo max youtube steam juego juegos concierto entrada entradas fiesta discoteca bar viaje hotel',
  Salud: 'farmacia medicina medicinas doctor dentista clinica consulta gym gimnasio inkafarma mifarma veterinaria',
  Educacion: 'curso cursos libro libros universidad colegio pension taller',
  Ropa: 'ropa zapatillas zapatos polo pantalon casaca camisa',
  Servicios: 'luz agua gas internet celular telefono claro movistar entel bitel wifi icloud chatgpt claude recibo',
  Salario: 'sueldo salario nomina quincena gratificacion gratificaciones',
  Freelance: 'freelance proyecto cliente',
  Regalo: 'regalo'
};
const WORD_CAT = {};
for (const [cat, list] of Object.entries(WORDS)) for (const w of list.split(' ')) WORD_CAT[w] = cat;

export const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
// distancia entre nombres: "jasson" y "jason" = 1
function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
const namesOf = (f) => [f.name, ...(f.aliases || [])].map(norm);
export const findFriend = (friends, n) => friends.find((f) => namesOf(f).includes(norm(n)));
// el amigo registrado que mas se parece, o undefined si no hay uno cercano
export function similarFriend(friends, n) {
  const a = norm(n);
  let best, min = Infinity;
  for (const f of friends) for (const b of namesOf(f)) {
    const long = Math.max(a.length, b.length), short = Math.min(a.length, b.length);
    const d = short >= 3 && (a.startsWith(b) || b.startsWith(a)) ? 1 : distance(a, b);
    if (short >= 3 && d <= (long >= 6 ? 2 : 1) && d < min) { best = f; min = d; }
  }
  return best;
}
// "987 654 321" -> "+51987654321". Devuelve null si no parece un celular
export function parsePhone(raw) {
  const s = String(raw || '').replace(/[\s().-]/g, '');
  if (/^9\d{8}$/.test(s)) return '+51' + s;
  if (/^519\d{8}$/.test(s)) return '+' + s;
  return /^\+[1-9]\d{7,14}$/.test(s) ? s : null;
}
export const money = (n) => Math.round(n * 100) / 100;
const cap = (s) => s.replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
const capFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function guessCategory(text, type = 'expense') {
  const valid = type === 'income' ? INCOME_CATS : EXPENSE_CATS;
  for (const w of norm(text).split(/[^a-z0-9ñ]+/)) if (valid.includes(WORD_CAT[w])) return WORD_CAT[w];
  return 'Otra';
}

// "1,200.50" -> 1200.5   "50,5" -> 50.5   "1.200,50" -> 1200.5
export function parseAmount(raw) {
  let s = String(raw ?? '').replace(/s\/\.?|soles?|\s/gi, '');
  if (!/^-?[\d.,]+$/.test(s)) return NaN;
  const c = s.lastIndexOf(','), d = s.lastIndexOf('.');
  if (c > -1 && d > -1) s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (c > -1) s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? money(n) : NaN;
}

const NUM = String.raw`(?:s\/\.?\s*)?(\d+(?:[.,]\d+)*)(?:\s*(?:soles|sol)\b)?`;

function takeDate(text, today) {
  const d = new Date(today);
  let m;
  if ((m = text.match(/\b(anteayer|antes de ayer)\b/i))) d.setDate(d.getDate() - 2);
  else if ((m = text.match(/\bayer\b/i))) d.setDate(d.getDate() - 1);
  else if ((m = text.match(/\bhoy\b/i))) { /* hoy */ }
  else if ((m = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/)) && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) {
    d.setFullYear(m[3] ? +m[3] : d.getFullYear(), +m[2] - 1, +m[1]);
    if (!m[3] && d > today) d.setFullYear(d.getFullYear() - 1);
  } else return { text, date: d };
  return { text: text.replace(m[0], ' ').replace(/,\s*,/g, ',').replace(/^[\s,]+|[\s,]+$/g, ''), date: d };
}

const cleanName = (s) => s
  .replace(/\b(me\s+deben?|me\s+debe|debe|deben|le\s+toca|pone|puso)\b/gi, ' ')
  .replace(/^(\s*(y|e|a|mi|amig[oa]|de|con)\s+)+/i, '')
  .replace(/[.:;]+$/g, '').replace(/\s+/g, ' ').trim();
const cleanConcept = (s) => s
  .replace(/^\s*(hoy\s+)?(pagu[eé]|gast[eé]|compr[eé]|gasto|pago)(?=\s|$)\s*/i, '')
  .replace(/^\s*(de|en|por|la|el|los|las|una?)\s+/i, '').replace(/^\s*(la|el|los|las|una?)\s+/i, '')
  .replace(/\s+(de|en|por|a|y|con)\s*$/i, '').replace(/\s+/g, ' ').trim();

/**
 * Devuelve { kind, ... }: expense, income, debt (te deben), payment (te pagaron),
 * owe (pagó otro y le debes; loan = te prestó plata), mypay (tú le pagaste), shared, sharedpay o error.
 * friends: tus amigos registrados ({ name, aliases }).
 * Si un nombre no existe pero se parece a otro, sale en 'doubts'; si es nuevo del todo, en 'news'.
 */
const USD = /us\s*\$|\$|\busd\b|\bd[oó]lar(?:es)?(?![\p{L}])/giu;
// "Claude 20 dolares" si; "compre dolares" es un gasto en soles
export const isUsd = (text) => new RegExp(USD.source, 'iu').test(text) && !/(compr[eéoó]|compra|cambi[eéoó]|cambio|vend[ií]|venta)\s+(?:de\s+)?(?:\d+\s+)?d[oó]lar/iu.test(text);
// opts.rate: soles por dolar ahora; opts.rateOn(fecha): el de otro dia. Todo sale en soles y p.usd recuerda los dolares
// cambio escrito a mano: "20 dólares a 3.75", "tc 3.75", "le pagué a Jason a 3.75"
export const fxText = (n) => Number(n).toFixed(4).replace(/0$/, '');
function takeRate(raw) {
  const num = String.raw`(?:s\/\.?\s*)?([2-7][.,]\d{1,4})(?![\d.,]*\d)(?:\s*soles)?`;
  // cada patron captura lo de antes (1) y el cambio (2); sin lookbehind, que falla en iPhone antiguos
  const tries = [String.raw`^(.*?)[\s,]+(?:(?:a|al|con)\s+)?(?:(?:el\s+)?tipo\s+de\s+cambio|t\.?c\.?|cambio)(?:\s+(?:de|a))?\s*:?\s*${num}`];
  if (isUsd(raw)) tries.push(String.raw`^(.*(?:${USD.source}).*?)[\s,]+a\s+${num}`);
  tries.push(String.raw`^(\s*(?:ya\s+)?le\s+(?:pagu[eé]|devolv[ií]|cancel[eé])\s(?:.*\s)?a\s+\D+?)\s+a\s+${num}`);
  for (const t of tries) {
    const m = raw.match(new RegExp(t, 'iu'));
    if (m) return { text: `${m[1]} ${raw.slice(m[0].length)}`.trim(), own: Number(m[2].replace(',', '.')) };
  }
  return { text: raw, own: null };
}
function parseMoney(raw, opts) {
  const { text: input, own } = takeRate(String(raw || ''));
  if (own) opts = { ...opts, rate: own, rateOn: null };
  if (!isUsd(input)) { const p = parse(input, opts); return own && p.kind !== 'error' ? { ...p, rate: own, ownRate: true } : p; }
  const p = parse(String(input).replace(USD, ' ').replace(/\s+(?=[,;])/g, '').replace(/\s+/g, ' ').replace(/(\d) de (?=\D)/i, '$1 '), opts);
  if (p.kind === 'error') return p;
  if (!opts.rate) return { kind: 'error', message: 'Todavía no tengo el tipo de cambio. Escribe el monto en soles.' };
  // lo que queda debiendose vale al cambio de hoy; un gasto ya hecho, al de su fecha
  const rate = (!['owe', 'debt'].includes(p.kind) && opts.rateOn?.(p.date)) || opts.rate, pen = (n) => (n ? money(n * rate) : n);
  if (p.amount) { p.usd = p.amount; p.amount = pen(p.amount); }
  if (p.other !== undefined) p.other = Math.min(pen(p.other), p.amount);
  if (p.total) p.total = pen(p.total);
  if (p.shares) p.shares = p.shares.map((s) => ({ ...s, amount: pen(s.amount), ...(p.kind === 'debt' && !own && { usd: s.amount }) }));
  const over = p.shares && p.amount ? money(p.shares.reduce((a, s) => a + s.amount, 0) - p.amount) : 0;
  if (over > 0) p.shares[0].amount = money(p.shares[0].amount - over); // centimos de redondeo
  p.rate = rate; p.ownRate = !!own;
  return p;
}
export function parseEntry(input, opts = {}) {
  const p = parseMoney(input, opts), friends = opts.friends || [];
  const used = p.friend ? [p.friend] : (p.shares || []).map((s) => s.name);
  p.doubts = []; p.news = [];
  for (const name of used) {
    if (findFriend(friends, name)) continue;
    const like = similarFriend(friends, name);
    if (like) p.doubts.push({ name, like }); else p.news.push(name);
  }
  return p;
}
// partner: nombre de tu pareja si compartes gastos; "pareja" siempre se refiere a ella
function parse(input, { friends = [], partner = null, today = new Date() } = {}) {
  const isPartner = (n) => !!partner && ['pareja', 'mi pareja', norm(partner)].includes(norm(n));
  const err = (message) => ({ kind: 'error', message });
  const known = (n) => findFriend(friends, n)?.name;
  const nameOf = (n) => known(n) || cap(n.toLowerCase());
  const src = String(input || '').trim();
  if (!src) return err('Escribe algo como: cena 50, Jason 15, Aldair 20');
  let { text, date } = takeDate(src, today);

  const mineFirst = parseOwing(text);
  if (mineFirst) return mineFirst;

  // "Jason pagó 15" / "Aldair ya me pagó"
  let m = text.match(new RegExp(String.raw`^\s*(.+?)\s+(?:ya\s+)?(?:me\s+)?(?:pag[oó]|devolvi[oó]|cancel[oó])(?:\s+${NUM})?\s*(?:todo)?\s*$`, 'iu'));
  if (m) {
    const amount = m[2] ? parseAmount(m[2]) : null;
    if (amount === 0) return err('El monto tiene que ser mayor a cero.');
    if (isPartner(cleanName(m[1]))) return { kind: 'sharedpay', amount, date };
    return { kind: 'payment', friend: nameOf(cleanName(m[1])), amount, date };
  }

  // lo que debo yo: "cena 60 pagó Jason, mi parte 20", "le debo 20 a Jason", "Jason me prestó 100", "le pagué 20 a Jason"
  function parseOwing(all) {
    const amt = (v) => (v ? parseAmount(v) : null), bad = (n) => n !== null && !(n > 0);
    const zero = () => err('El monto tiene que ser mayor a cero.');
    const owe = (who, concept, amount, total, loan = false) => {
      const c = capFirst(cleanConcept(concept || ''));
      if (isPartner(who)) return { kind: 'shared', concept: c || (loan ? 'Préstamo' : 'Gasto'), amount: total || amount, other: amount, byPartner: true, category: guessCategory(c), date };
      const friend = nameOf(who);
      return { kind: 'owe', friend, concept: c || (loan ? 'Préstamo' : `Deuda con ${friend}`), amount, total: total || null, loan, category: guessCategory(c), date };
    };
    let g = all.match(new RegExp(String.raw`^\s*(?:yo\s+)?(?:ya\s+)?le\s+(?:pagu[eé]|devolv[ií]|cancel[eé])(?:\s+todo)?(?:\s+${NUM})?\s+a\s+(\D+?)(?:\s+${NUM})?\s*$`, 'iu'));
    if (g) {
      const amount = amt(g[1] || g[3]), who = cleanName(g[2]);
      if (bad(amount)) return zero();
      return isPartner(who) ? { kind: 'sharedpay', mine: true, amount, date } : { kind: 'mypay', friend: nameOf(who), amount, date };
    }
    g = all.match(new RegExp(String.raw`^\s*(\D+?)\s+me\s+prest[oó]\s+${NUM}\s*(?:(?:para|por)\s+(\D+))?$`, 'iu'));
    if (g) return bad(amt(g[2])) ? zero() : owe(cleanName(g[1]), g[3], amt(g[2]), null, true);
    g = all.match(/^\s*(?:yo\s+)?(?:le\s+)?debo\s+(.+)$/iu);
    if (g) {
      const n = g[1].match(new RegExp(NUM, 'i'));
      if (!n) return err('Falta el monto. Ejemplo: le debo 20 a Jason por la cena');
      if (bad(amt(n[1]))) return zero();
      const rest = g[1].replace(n[0], ' ').replace(/[,;]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^a\s+/i, '');
      let [, who, why] = rest.match(/^(.+?)(?:\s+(?:por|de|del|para)\s+(.+))?$/iu) || [];
      if (!who || /^(por|de|del|para)$/i.test(who)) return err('Falta a quién le debes. Ejemplo: le debo 20 a Jason por la cena');
      if (!why) { // "debo 20 a Jason cena": lo que sobra despues de un nombre conocido es el concepto
        const w = who.split(' ');
        for (let i = w.length - 1; i > 0; i--) { const name = w.slice(0, i).join(' '); if (known(name) || isPartner(name)) { why = w.slice(i).join(' '); who = name; break; } }
      }
      return owe(cleanName(who), why, amt(n[1]), null);
    }
    if (!/(^|\s)pag[oó](?=\s)/iu.test(all)) return null;
    let t = all, part = null, split = 0, others = null;
    t = t.replace(new RegExp(String.raw`[\s,]*(?:y\s+)?(?:mi\s+parte|me\s+toca|me\s+toc[oó]|yo)(?:\s+(?:es|fue|son|de))?\s*:?\s*${NUM}`, 'iu'), (_, v) => { part = amt(v); return ' '; });
    t = t.replace(/[\s,]+(?:entre\s+(\d+)(?:\s+personas)?|a\s+medias|(?:la\s+)?mitad)\s*$/iu, (_, v) => { split = v ? +v : 2; return ''; });
    t = t.replace(/[\s,]+entre\s+([^\d]+)$/iu, (_, v) => { others = v.split(/\s*,\s*|\s+[ye]\s+/i).map(cleanName).filter((x) => x && !/^(yo|mi|nosotros)$/i.test(x)); return ''; });
    t = t.replace(/^[\s,]+|[\s,]+$/g, '');
    g = t.match(/^(.+?)[\s,]+(?:lo\s+|la\s+)?pag[oó]\s+(.+)$/iu);
    if (!g) return null;
    const explicit = part !== null || split || others, onlyNum = new RegExp(String.raw`^${NUM}$`, 'i').test(g[2].trim());
    if (onlyNum && !explicit) return null; // "Jason pagó 15": te esta pagando
    const isWho = (x) => !!known(cleanName(x)) || isPartner(cleanName(x));
    const after = /\d/.test(g[1]) || (!/\d/.test(g[2]) && !/^(el|la|los|las|un|una)\s/i.test(g[2]) && !isWho(g[1]));
    const whoRaw = cleanName(after ? g[2] : g[1]), what = after ? g[1] : g[2];
    if (/\d/.test(whoRaw) || !whoRaw) return null;
    if (!explicit && !isWho(whoRaw) && !/pagó/i.test(t)) return null; // "pago" sin tilde puede ser otra cosa
    const n = what.match(new RegExp(NUM, 'i')), total = n ? amt(n[1]) : null, concept = n ? what.replace(n[0], ' ') : what;
    if (bad(total) || bad(part)) return zero();
    if (others) split = 2 + others.filter((x) => norm(nameOf(x)) !== norm(nameOf(whoRaw))).length;
    if (part === null && !split && isPartner(whoRaw)) split = 2;
    if (part === null) {
      if (!total) return err('Falta el monto. Ejemplo: cena 60 pagó Jason, mi parte 20');
      if (split < 2) return err(`¿Cuánto te toca a ti? Agrega "mi parte 20" o "entre 3".`);
      part = money(total / split);
    }
    if (total && part > total) return err(`Tu parte no puede ser más que el gasto de S/ ${total}.`);
    return owe(whoRaw, concept, part, total);
  }

  // "cena 60 entre Jason y Aldair": partes iguales, contandote a ti
  let equal = null;
  m = text.match(/^(.*\d.*?)[\s,]+(?:entre|dividido entre|con)\s+([^\d]+)$/iu);
  if (m) {
    equal = m[2].split(/\s*,\s*|\s+[ye]\s+/i).map(cleanName).filter((n) => n && !/^(yo|mi|conmigo)$/i.test(n));
    text = m[1];
  }

  let shared = false;
  if (partner && !equal) {
    const t = text.replace(/(^|[\s,]+)(?:en\s+|mi\s+)?pareja(?=\s|,|$)(?!\s*(?:s\/\.?\s*)?\d)/i, ' ').replace(/^[\s,]+|[\s,]+$/g, '');
    if (t !== text.trim() && /\d/.test(t) && !/\bdeben?\b/i.test(t)) { shared = true; text = t; }
  }

  // pares texto + numero
  const pairs = [];
  for (const seg of text.split(/;|,(?!\d)|\s+y\s+(?=\D*\d)/i).map((s) => s.trim()).filter(Boolean)) {
    const lead = seg.match(new RegExp(String.raw`^${NUM}\s+(?:de\s+|en\s+)?(\D+)$`, 'i'));
    if (lead) { pairs.push({ name: lead[2], amount: parseAmount(lead[1]) }); continue; }
    const re = new RegExp(String.raw`(\D*?)\s*${NUM}`, 'gi');
    let r, last = 0;
    while ((r = re.exec(seg))) { pairs.push({ name: r[1], amount: parseAmount(r[2]) }); last = re.lastIndex; }
    const rest = seg.slice(last).trim();
    if (rest) {
      if (last && pairs.length === 1) pairs[0].name = (pairs[0].name + ' ' + rest).trim();
      else return err(`Falta el monto de "${cleanName(rest) || rest}".`);
    }
  }
  if (!pairs.length) return err('Falta el monto. Ejemplo: cena 50');
  if (pairs.some((p) => !(p.amount > 0))) return err('Los montos tienen que ser mayores a cero.');

  // "Jason me debe 15": deuda suelta, sin gasto
  if (/\b(me\s+)?deben?\b/i.test(pairs[0].name)) {
    const shares = pairs.map((p) => ({ name: nameOf(cleanName(p.name.replace(/\b(me\s+)?deben?\b.*$/i, ''))), amount: p.amount }));
    if (shares.some((s) => !s.name)) return err('Falta el nombre de quien te debe.');
    const why = pairs[0].name.match(/\bdeben?\s+(?:por|de)\s+(.+)$/i) || pairs[0].name.match(/\s(?:por|de)\s+(?:la |el |un |una )?([^\d]+)$/i);
    if (shares.some((s) => isPartner(s.name))) {
      if (shares.length > 1) return err('Anota lo de tu pareja en una línea aparte.');
      return { kind: 'shared', concept: why ? capFirst(why[1].trim()) : 'Préstamo', amount: shares[0].amount, other: shares[0].amount, category: guessCategory(why?.[1] || ''), date };
    }
    return { kind: 'debt', shares, concept: why ? capFirst(why[1].trim()) : 'Préstamo', date };
  }

  const first = pairs.shift();
  const inc = /^\s*(\+|(?:ingreso|cobr[eé]|me pagaron|recib[ií]|gan[eé])(?=\s|$))\s*/i;
  let concept = first.name.trim();
  const type = inc.test(concept) || (!pairs.length && !equal && /^(sueldo|salario|quincena|gratificacion|gratificaciones|nomina)\b/.test(norm(concept))) ? 'income' : 'expense';
  concept = capFirst(cleanConcept(concept.replace(inc, '')));
  if (!concept) concept = type === 'income' ? 'Ingreso' : 'Gasto';
  const category = guessCategory(concept, type);
  if (type === 'income') {
    if (pairs.length) return err('Un ingreso va solo, sin amigos.');
    return { kind: 'income', concept, amount: first.amount, category, date };
  }

  let shares = [];
  if (equal && equal.length) {
    if (pairs.length) return err('Usa "entre" o montos por amigo, no los dos.');
    const each = Math.floor((first.amount / (equal.length + 1)) * 100) / 100;
    shares = equal.map((n) => ({ name: nameOf(n), amount: each }));
  } else {
    for (const p of pairs) {
      const n = cleanName(p.name);
      if (!n) return err(`¿De quién son los S/ ${p.amount}? Falta el nombre.`);
      if (!known(n) && WORD_CAT[norm(n)]) return err(`"${capFirst(n)}" parece otro gasto. Mándalo aparte, en otra línea.`);
      shares.push({ name: nameOf(n), amount: p.amount });
    }
  }
  const merged = [];
  for (const s of shares) {
    const e = merged.find((x) => norm(x.name) === norm(s.name));
    if (e) e.amount = money(e.amount + s.amount); else merged.push(s);
  }
  const total = money(merged.reduce((a, s) => a + s.amount, 0));
  if (total > first.amount) return err(`Tus amigos suman S/ ${total}, más que el gasto de S/ ${first.amount}.`);
  const theirs = merged.filter((s) => isPartner(s.name));
  if (shared || theirs.length) {
    if (merged.length > theirs.length) return err('Un gasto en pareja va sin otros amigos.');
    return { kind: 'shared', concept, amount: first.amount, other: theirs.length ? money(theirs.reduce((a, s) => a + s.amount, 0)) : Math.round(first.amount * 50) / 100, category, date };
  }
  return { kind: 'expense', concept, amount: first.amount, category, shares: merged, date };
}
