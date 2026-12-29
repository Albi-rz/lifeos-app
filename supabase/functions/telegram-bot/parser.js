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
 * Devuelve { kind: 'expense'|'income'|'debt'|'payment'|'error', ... }
 * friends: tus amigos registrados ({ name, aliases }).
 * Si un nombre no existe pero se parece a otro, sale en 'doubts'; si es nuevo del todo, en 'news'.
 */
export function parseEntry(input, opts = {}) {
  const p = parse(input, opts), friends = opts.friends || [];
  const used = p.kind === 'payment' ? [p.friend] : (p.shares || []).map((s) => s.name);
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

  // "Jason pagó 15" / "Aldair ya me pagó"
  let m = text.match(new RegExp(String.raw`^\s*(.+?)\s+(?:ya\s+)?(?:me\s+)?(?:pag[oó]|devolvi[oó]|cancel[oó])(?:\s+${NUM})?\s*(?:todo)?\s*$`, 'iu'));
  if (m) {
    const amount = m[2] ? parseAmount(m[2]) : null;
    if (amount === 0) return err('El monto tiene que ser mayor a cero.');
    if (isPartner(cleanName(m[1]))) return { kind: 'sharedpay', amount, date };
    return { kind: 'payment', friend: nameOf(cleanName(m[1])), amount, date };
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
