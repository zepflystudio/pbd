// Offline Hinglish / Hindi command understanding (no tokens). Handles the common daily commands;
// anything it cannot understand confidently is passed to the AI model (if configured).

// ---- Devanagari → Roman (approximate, for matching names like "रमेश" ↔ "Ramesh") ----
const V = { 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au' };
const M = { 'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ं': 'n', 'ँ': 'n', 'ः': 'h', '्': '' };
const C = { 'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n', 'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n', 'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h', 'क़': 'q', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'r', 'ढ़': 'rh', 'फ़': 'f', 'य़': 'y' };
const DIG = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };

export function translit(s) {
  const str = String(s || '').normalize('NFC');
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i], nx = str[i + 1];
    if (DIG[ch]) { out += DIG[ch]; continue; }
    if (ch === '़') continue; // nukta
    if (V[ch]) { out += V[ch]; continue; }
    const c = C[ch + (nx === '़' ? '़' : '')] || C[ch];
    if (c) {
      out += c;
      const after = nx === '़' ? str[i + 2] : nx;
      // inherent 'a' when followed by another Devanagari letter (not a matra/virama); dropped at word end
      if (after && /[ऀ-ॿ]/.test(after) && !(after in M)) out += 'a';
      continue;
    }
    if (M[ch] !== undefined) { out += M[ch]; continue; }
    out += ch;
  }
  return out;
}

/** Phonetic skeleton for fuzzy name match: lowercase roman, collapse vowels/doubles, common swaps. */
export function skeleton(s) {
  return translit(s).toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/(ph)/g, 'f').replace(/(bh)/g, 'b').replace(/(sh|s)/g, 's').replace(/(kh|q)/g, 'k').replace(/(gh)/g, 'g').replace(/(th)/g, 't').replace(/(dh)/g, 'd').replace(/(chh|ch)/g, 'c').replace(/w/g, 'v').replace(/z/g, 'j')
    .replace(/[aeiouy]+/g, '')
    .replace(/(.)\1+/g, '$1');
}

function lev(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}

/** Best match of `name` among items[{id,name}] → { item, score } or null. score 1 = exact. */
export function matchName(name, items) {
  const q = String(name || '').trim();
  if (!q) return null;
  const ql = translit(q).toLowerCase().replace(/\s+/g, ' ').trim();
  const qs = skeleton(q);
  let best = null;
  for (const it of items) {
    const nl = String(it.name).toLowerCase();
    let score = 0;
    if (nl === ql) score = 1;
    else if (nl.split(/\s+/)[0] === ql.split(' ')[0] && ql.length >= 3) score = 0.9;
    else if (nl.includes(ql) && ql.length >= 3) score = 0.85;
    else {
      const ns = skeleton(it.name.split(/\s+/)[0]), qs1 = skeleton(ql.split(' ')[0]);
      const full = skeleton(it.name);
      if (qs && (full === qs || ns === qs1)) score = 0.8;
      else if (qs1.length >= 2) { const dist = lev(ns, qs1); if (dist <= 1 && ns.length >= 3) score = 0.65; }
    }
    if (score > 0 && (!best || score > best.score)) best = { item: it, score };
  }
  return best;
}

// ---- numbers ----
const NUMW = { ek: 1, do: 2, teen: 3, char: 4, chaar: 4, panch: 5, paanch: 5, chhe: 6, che: 6, saat: 7, aath: 8, nau: 9, das: 10, bees: 20, pachas: 50, pachaas: 50, 'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'सात': 7, 'आठ': 8, 'नौ': 9, 'दस': 10, 'बीस': 20, 'पचास': 50 };
const MULT = { sau: 100, so: 100, 'सौ': 100, hazar: 1000, hazaar: 1000, 'हजार': 1000, 'हज़ार': 1000, lakh: 100000, 'लाख': 100000, k: 1000 };

export function normalizeNumbers(text) {
  let t = String(text).replace(/[०-९]/g, (d) => DIG[d]).replace(/(\d),(\d)/g, '$1$2');
  // "5 sau" / "paanch sau" / "2 hazar" / "डेढ़ हजार"
  t = t.replace(/(dedh|डेढ़|डेढ)\s*(sau|hazar|hazaar|सौ|हजार|हज़ार)/gi, (m, a, b) => String(1.5 * MULT[b.toLowerCase()]));
  t = t.replace(/(\d+(?:\.\d+)?|[a-zऀ-ॿ]+)\s+(sau|so|hazar|hazaar|lakh|सौ|हजार|हज़ार|लाख)(?=\s|$|[,.])/gi, (m, n, mult) => {
    const v = /^\d/.test(n) ? Number(n) : NUMW[n.toLowerCase()];
    return v ? String(v * MULT[mult.toLowerCase()]) : m;
  });
  return t;
}

const has = (t, words) => words.some((w) => t.includes(w));
const EXP_CAT = [
  ['chai_nashta', ['chai', 'chay', 'nashta', 'nasta', 'चाय', 'नाश्ता', 'samosa', 'khana', 'खाना']],
  ['bhada', ['bhada', 'bhaada', 'kiraya', 'भाड़ा', 'भाडा', 'किराया', 'tempo', 'auto', 'gaadi', 'गाड़ी', 'tractor bhada']],
  ['machinery', ['jcb', 'mixer', 'machine', 'मशीन', 'diesel', 'डीजल', 'generator', 'vibrator', 'crane']],
  ['material', ['cement', 'sariya', 'reta', 'bajri', 'eent', 'सीमेंट', 'सरिया', 'रेत', 'बजरी', 'ईंट', 'material', 'maal']],
  ['labour', ['labour', 'mazdoor', 'मजदूर', 'majdoor']],
];

/**
 * Parse a command. Returns { intent, args, confidence } or null if unsure.
 * intents: expense, attendance, advance, material_use, material_in, query, summary
 */
export function parseCommand(raw) {
  const text = normalizeNumbers(raw).trim();
  const t = text.toLowerCase();
  const nums = [...t.matchAll(/(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
  const isQuestion = has(t, ['kitna', 'kitne', 'kitni', 'कितना', 'कितने', 'कितनी', 'how much', 'how many', 'batao', 'बताओ', 'dikhao', '?']);
  const period = has(t, ['kal ', 'yesterday', 'कल']) ? 'yesterday' : has(t, ['hafte', 'week', 'हफ्ते', 'सप्ताह']) ? 'week' : has(t, ['mahine', 'month', 'महीने']) ? 'month' : has(t, ['total', 'ab tak', 'अब तक', 'poora', 'कुल']) ? 'all' : 'today';

  if (isQuestion) {
    if (has(t, ['kharch', 'खर्च', 'expense', 'kharcha'])) return { intent: 'query', args: { metric: 'expense', period }, confidence: 0.9 };
    if (has(t, ['fayda', 'faayda', 'profit', 'nuksan', 'nuksaan', 'loss', 'फायदा', 'नुकसान', 'munafa', 'मुनाफा'])) return { intent: 'query', args: { metric: 'pnl', period }, confidence: 0.9 };
    if (has(t, ['labour', 'mazdoor', 'majdoor', 'मजदूर', 'hazri', 'haziri', 'हाजिरी', 'हाज़िरी', 'aadmi', 'आदमी', 'log aaye'])) return { intent: 'query', args: { metric: 'attendance', period }, confidence: 0.85 };
    if (has(t, ['stock', 'bacha', 'बचा', 'स्टॉक', 'maal', 'माल'])) return { intent: 'query', args: { metric: 'stock', material: guessMaterialWord(t) }, confidence: 0.8 };
    if (has(t, ['baki', 'baaki', 'बाकी', 'due', 'dena', 'lena', 'payment'])) return { intent: 'query', args: { metric: 'dues' }, confidence: 0.8 };
    return null;
  }
  if (has(t, ['summary', 'saransh', 'सारांश', 'report sunao', 'report batao'])) return { intent: 'summary', args: { period: period === 'week' ? 'weekly' : 'daily' }, confidence: 0.85 };

  if (has(t, ['advance', 'एडवांस', 'kharchi', 'खर्ची', 'udhar', 'उधार']) && nums.length) {
    const kind = has(t, ['kharchi', 'खर्ची']) ? 'kharchi' : 'advance';
    const name = text.replace(/(\d+(?:\.\d+)?)|rs\.?|₹|rupaye|rupees|रुपये|रुपए|advance|एडवांस|kharchi|खर्ची|udhar|उधार|ko|को|diya|दिया|de do|दे दो|ka|का|ki|की|ke|के|dena|देना/gi, ' ').replace(/\s+/g, ' ').trim();
    if (name) return { intent: 'advance', args: { worker: name, amount: nums[0], kind }, confidence: 0.8 };
  }
  if (has(t, ['kharch', 'खर्च', 'expense', 'kharcha', 'diye', 'दिए', 'paid']) && nums.length) {
    let category = 'misc';
    for (const [c, ws] of EXP_CAT) if (has(t, ws)) { category = c; break; }
    return { intent: 'expense', args: { amount: nums[0], category, description: raw.slice(0, 120) }, confidence: 0.85 };
  }
  if (has(t, ['hazir', 'haazir', 'hajir', 'हाज़िर', 'हाजिर', 'present', 'aaye', 'aaya', 'आया', 'आए', 'absent', 'gairhazir', 'गैरहाजिर', 'nahi aaya', 'नहीं आया', 'half', 'aadha', 'आधा'])
      && !has(t, ['maal', 'माल', 'truck', 'ट्रक', 'bag', 'bori', 'बोरी', 'cement', 'सीमेंट'])) {
    const status = has(t, ['absent', 'gairhazir', 'गैरहाजिर', 'nahi aaya', 'नहीं आया']) ? 'A' : has(t, ['half', 'aadha', 'आधा', 'aadhe']) ? 'H' : 'P';
    const ot = (t.match(/(\d+(?:\.\d+)?)\s*(ghante|ghanta|hour|घंटे|घंटा)\s*(ot|overtime|ओवरटाइम)?/) || [])[1];
    const cleaned = text.replace(/(\d+(?:\.\d+)?)\s*(ghante|ghanta|hours?|घंटे|घंटा)/gi, ' ').replace(/\b(aaj|आज|hazir|haazir|hajir|present|aaye|aaya|absent|gairhazir|nahi|half|day|aadha|aadhe|din|hai|hain|ot|overtime|aur|and|ka|ki|ke|sab|सब|log|लोग)\b|हाज़िर|हाजिर|आया|आए|गैरहाजिर|नहीं|आधा|दिन|है|हैं|और|का|की|के|आज/gi, ' ');
    const names = cleaned.split(/[,]|\s+(?:and|aur|और)\s+|\s{2,}/).flatMap((s) => s.split(/\s+/)).map((s) => s.trim()).filter((s) => s.length >= 2 && !/^\d/.test(s));
    if (names.length) return { intent: 'attendance', args: { workers: names.map((n) => ({ name: n, status, ot_hours: ot ? Number(ot) : 0 })) }, confidence: 0.75 };
  }
  const mat = guessMaterialWord(t);
  if (mat && nums.length) {
    if (has(t, ['aaya', 'aayi', 'aaye', 'आया', 'आई', 'आए', 'received', 'mila', 'मिला', 'utra', 'उतरा', 'in '])) return { intent: 'material_in', args: { items: [{ material: mat, qty: nums[0], rate: nums[1] }] }, confidence: 0.75 };
    if (has(t, ['laga', 'lagi', 'lage', 'लगा', 'लगी', 'use', 'kharch hua', 'consume', 'istemal', 'इस्तेमाल', 'gaya', 'गया'])) return { intent: 'material_use', args: { material: mat, qty: nums[0] }, confidence: 0.75 };
  }
  return null;
}

export const MATERIAL_WORDS = {
  cement: ['cement', 'siment', 'सीमेंट', 'सिमेंट'], sariya: ['sariya', 'saria', 'steel', 'सरिया'], reta: ['reta', 'ret', 'sand', 'रेत', 'रेता', 'balu', 'बालू'],
  bajri: ['bajri', 'gitti', 'aggregate', 'बजरी', 'गिट्टी', 'rodi', 'रोड़ी'], eent: ['eent', 'int', 'brick', 'ईंट', 'ईंटें'], tile: ['tile', 'टाइल'], pipe: ['pipe', 'पाइप'],
};
function guessMaterialWord(t) {
  for (const [k, ws] of Object.entries(MATERIAL_WORDS)) if (ws.some((w) => t.includes(w))) return k;
  return null;
}
