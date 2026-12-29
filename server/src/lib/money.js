// Exact decimal arithmetic using BigInt. No floating point drift in money/qty maths.
// All functions accept number | string and return a Number rounded (half away from zero)
// to the requested decimals. Internally values are scaled integers.

const SCALE = 6; // internal precision (6 decimal places)
const SCALE_N = 10n ** BigInt(SCALE);

/** Parse number|string into BigInt scaled by 10^SCALE (rounded half-up beyond SCALE). */
export function toScaled(x) {
  if (x === null || x === undefined || x === '') return 0n;
  if (typeof x === 'bigint') return x * SCALE_N;
  let s = typeof x === 'number' ? numToPlain(x) : String(x).trim();
  if (!/^[-+]?\d*(\.\d*)?$/.test(s) || s === '' || s === '.' ) throw new Error(`Invalid number: ${x}`);
  let neg = false;
  if (s[0] === '-' || s[0] === '+') { neg = s[0] === '-'; s = s.slice(1); }
  let [ip, fp = ''] = s.split('.');
  ip = ip || '0';
  let roundUp = false;
  if (fp.length > SCALE) { roundUp = fp.charCodeAt(SCALE) >= 53; fp = fp.slice(0, SCALE); }
  fp = fp.padEnd(SCALE, '0');
  let v = BigInt(ip) * SCALE_N + BigInt(fp || '0');
  if (roundUp) v += 1n;
  return neg ? -v : v;
}

function numToPlain(n) {
  if (!Number.isFinite(n)) throw new Error(`Invalid number: ${n}`);
  // toPrecision(15) avoids binary artefacts like 0.1+0.2 → 0.30000000000000004
  let s = Number(n.toPrecision(15)).toString();
  if (/e/i.test(s)) s = n.toFixed(SCALE);
  return s;
}

/** Round a scaled BigInt to `dp` decimals (half away from zero), return scaled BigInt. */
function roundScaled(v, dp) {
  const f = 10n ** BigInt(SCALE - dp);
  const neg = v < 0n;
  let a = neg ? -v : v;
  const q = a / f, r = a % f;
  let res = (r * 2n >= f ? q + 1n : q) * f;
  return neg ? -res : res;
}

export function fromScaled(v, dp = 2) {
  const r = roundScaled(v, dp);
  const neg = r < 0n;
  const a = neg ? -r : r;
  const ip = a / SCALE_N, fp = (a % SCALE_N).toString().padStart(SCALE, '0').slice(0, dp);
  return Number(`${neg ? '-' : ''}${ip}${dp ? '.' + fp : ''}`);
}

export const round = (x, dp = 2) => fromScaled(toScaled(x), dp);

export function add(...xs) {
  return fromScaled(xs.reduce((s, x) => s + toScaled(x), 0n), 2);
}

export function sub(a, b) {
  return fromScaled(toScaled(a) - toScaled(b), 2);
}

/** Multiply values, result rounded to dp (default 2). */
export function mul(a, b, dp = 2) {
  return fromScaled((toScaled(a) * toScaled(b)) / SCALE_N, dp);
}

/** Multiply many values (e.g. L × B × H), rounding only once at the end. */
export function product(xs, dp = 3) {
  let v = SCALE_N;
  for (const x of xs) v = (v * toScaled(x)) / SCALE_N;
  return fromScaled(v, dp);
}

export function div(a, b, dp = 2) {
  const bs = toScaled(b);
  if (bs === 0n) return 0;
  return fromScaled((toScaled(a) * SCALE_N) / bs, dp);
}

/** percentage: amount × rate / 100 */
export function pct(amount, rate, dp = 2) {
  return fromScaled((toScaled(amount) * toScaled(rate)) / (100n * SCALE_N), dp);
}

export function sum(list, key) {
  return add(...list.map((r) => (key ? r[key] : r) ?? 0));
}

export const cmp = (a, b) => { const d = toScaled(a) - toScaled(b); return d > 0n ? 1 : d < 0n ? -1 : 0; };
