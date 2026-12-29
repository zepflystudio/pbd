// Measurement calculators — standard Indian practice (IS 1200 method of measurement,
// common CPWD / site thumb rules for materials). Dimensions accepted in feet or metres.
// Every result has: qty (in the chosen billing unit), unit, amount = qty × rate,
// alt (same qty in the other unit system), materials (estimate), steps (human-readable).
import { mul, round, product, add, sub, div } from '../money.js';

export const FT_PER_M = 3.28084;
export const SQFT_PER_SQM = 10.7639;
export const CFT_PER_CUM = 35.3147;
export const CEMENT_BAG_CUM = 0.0347;       // 1 bag (50 kg) = 0.0347 m³
export const DRY_FACTOR_CONCRETE = 1.54;    // wet → dry volume for concrete
export const DRY_FACTOR_MORTAR = 1.33;      // wet → dry volume for brick mortar (bulking + wastage)
export const DRY_FACTOR_PLASTER = 1.27;     // wet → dry volume for plaster mortar

/** Nominal mixes (cement : sand : aggregate) — IS 456 Table 9 era nominal mixes. */
export const CONCRETE_MIX = {
  M5: [1, 5, 10], M7_5: [1, 4, 8], M10: [1, 3, 6], M15: [1, 2, 4], M20: [1, 1.5, 3], M25: [1, 1, 2],
};

/**
 * Parse a length. Accepts numbers, "12.5", "10'6\"", "10'6", "10 ft 6 in", "10-6" (ft-in).
 * Returns metres if unit = 'm', else feet (decimal).
 */
export function parseLength(v, unit = 'ft') {
  if (v === null || v === undefined || v === '') return NaN;
  if (typeof v === 'number') return v;
  const s = String(v).trim().toLowerCase();
  if (unit === 'ft') {
    const m = s.match(/^(\d+(?:\.\d+)?)\s*(?:'|ft|feet|-)\s*(\d+(?:\.\d+)?)?\s*(?:"|in|inch)?$/);
    if (m) return Number(m[1]) + (m[2] ? Number(m[2]) / 12 : 0);
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

const toM = (x, u) => (u === 'm' ? x : x / FT_PER_M);

function need(dims, keys, unit) {
  const out = {};
  for (const k of keys) {
    const v = parseLength(dims[k], unit);
    if (!Number.isFinite(v) || v <= 0) throw Object.assign(new Error(`${k} sahi bharein (0 se zyada)`), { status: 400, field: k });
    if (v > (unit === 'm' ? 3000 : 10000)) throw Object.assign(new Error(`${k} bahut bada hai, dobara check karein`), { status: 400, field: k });
    out[k] = v;
  }
  return out;
}

function count(dims) {
  const n = dims.nos === undefined || dims.nos === '' ? 1 : Number(dims.nos);
  if (!Number.isFinite(n) || n <= 0 || n > 10000) throw Object.assign(new Error('Nos sahi bharein'), { status: 400, field: 'nos' });
  return n;
}

function areaOut(sqm, outUnit) {
  return outUnit === 'sqm' ? { qty: round(sqm, 3), unit: 'sqm', alt: { qty: round(sqm * SQFT_PER_SQM, 3), unit: 'sqft' } }
    : { qty: round(sqm * SQFT_PER_SQM, 3), unit: 'sqft', alt: { qty: round(sqm, 3), unit: 'sqm' } };
}
function volOut(cum, outUnit) {
  return outUnit === 'cum' ? { qty: round(cum, 3), unit: 'cum', alt: { qty: round(cum * CFT_PER_CUM, 3), unit: 'cft' } }
    : { qty: round(cum * CFT_PER_CUM, 3), unit: 'cft', alt: { qty: round(cum, 3), unit: 'cum' } };
}

/** Openings list [{w,h,nos}] in input unit → list of areas in m². */
function openingsM2(openings = [], unit) {
  return (openings || []).filter((o) => o && (o.w || o.h)).map((o) => {
    const w = toM(parseLength(o.w, unit), unit), h = toM(parseLength(o.h, unit), unit);
    if (!(w > 0 && h > 0)) throw Object.assign(new Error('Opening (darwaza/khidki) ka size sahi bharein'), { status: 400 });
    return { w, h, nos: Number(o.nos || 1), area: w * h };
  });
}

// ---------------------------------------------------------------------------

/**
 * Brickwork (chinai). Volume = L × H × T × nos − openings.
 * IS 1200 Pt 3: no deduction for openings up to 0.1 m² each.
 * Bricks/m³: modular 190×90×90 (+10 mm joint → 200×100×100) = 500 per m³;
 * traditional 230×110×75 (+10 mm → 240×120×85) ≈ 408 per m³. +5 % breakage.
 * Mortar: wet = volume − brick volume; dry = wet × 1.33.
 */
function brickwork(d, unit, outUnit = 'cft') {
  const { L, H, T } = need(d, ['L', 'H', 'T'], unit);
  const n = count(d);
  const [Lm, Hm, Tm] = [toM(L, unit), toM(H, unit), toM(T, unit)];
  const gross = Lm * Hm * Tm * n;
  const ops = openingsM2(d.openings, unit);
  let ded = 0;
  for (const o of ops) if (o.area > 0.1) ded += o.area * Tm * o.nos;
  const vol = Math.max(gross - ded, 0);
  const size = d.brick === 'traditional' ? { b: [0.23, 0.11, 0.075] } : { b: [0.19, 0.09, 0.09] };
  const withJoint = size.b.map((x) => x + 0.01);
  const perCum = 1 / (withJoint[0] * withJoint[1] * withJoint[2]);
  const bricks = Math.ceil(vol * perCum * 1.05);
  const brickVol = vol * perCum * size.b[0] * size.b[1] * size.b[2];
  const wet = Math.max(vol - brickVol, 0);
  const dry = wet * DRY_FACTOR_MORTAR;
  const ratio = Number(d.mortar_ratio || 6);
  const cementCum = dry / (1 + ratio);
  const out = volOut(vol, outUnit);
  return {
    ...out,
    materials: {
      bricks_nag: bricks,
      cement_bags: round(cementCum / CEMENT_BAG_CUM, 2),
      sand_cft: round(cementCum * ratio * CFT_PER_CUM, 2),
    },
    steps: [
      `Gross = ${fmt(L)}×${fmt(H)}×${fmt(T)}${n > 1 ? '×' + n : ''} = ${fmt(gross, 3)} m³`,
      `Openings (>0.1 m²) minus = ${fmt(ded, 3)} m³`,
      `Net = ${fmt(vol, 3)} m³ = ${fmt(vol * CFT_PER_CUM, 2)} cft`,
      `Eent ≈ ${Math.round(perCum)}/m³ + 5% = ${bricks} nag; Masala 1:${ratio}`,
    ],
  };
}

/**
 * Plaster. Area = L × H × faces × nos − deductions + jambs.
 * IS 1200 Pt 12 (both faces plastered):
 *   opening ≤ 0.5 m²        → no deduction, no jamb addition
 *   0.5 m² < opening ≤ 3 m² → deduct one face only, no jamb addition
 *   opening > 3 m²          → deduct both faces, add jambs/soffit/sill (2H + W) × depth
 * One face plastered: openings > 0.5 m² deducted once; > 3 m² also add jambs.
 * Material: wet volume = area × thickness; dry = × 1.27; cement = dry/(1+sand ratio).
 */
function plaster(d, unit, outUnit = 'sqft') {
  const { L, H } = need(d, ['L', 'H'], unit);
  const n = count(d);
  const faces = Number(d.faces || 1) === 2 ? 2 : 1;
  const Lm = toM(L, unit), Hm = toM(H, unit);
  const gross = Lm * Hm * faces * n;
  const depth = d.jamb_depth ? toM(parseLength(d.jamb_depth, unit), unit) : 0;
  let ded = 0, jambs = 0;
  for (const o of openingsM2(d.openings, unit)) {
    if (o.area <= 0.5) continue;
    if (o.area <= 3) { ded += o.area * o.nos; continue; }
    ded += o.area * faces * o.nos;
    jambs += (2 * o.h + o.w) * depth * o.nos;
  }
  const area = Math.max(gross - ded + jambs, 0);
  const tmm = Number(d.thickness_mm || 12);
  if (!(tmm >= 6 && tmm <= 50)) throw Object.assign(new Error('Plaster thickness 6-50 mm'), { status: 400 });
  const ratio = Number(d.mortar_ratio || 4);
  const dry = area * (tmm / 1000) * DRY_FACTOR_PLASTER;
  const cementCum = dry / (1 + ratio);
  return {
    ...areaOut(area, outUnit),
    materials: { cement_bags: round(cementCum / CEMENT_BAG_CUM, 2), sand_cft: round(cementCum * ratio * CFT_PER_CUM, 2) },
    steps: [
      `Gross = ${fmt(L)}×${fmt(H)}${faces === 2 ? '×2 face' : ''}${n > 1 ? '×' + n : ''} = ${fmt(gross, 3)} m²`,
      `Openings minus = ${fmt(ded, 3)} m², jambs plus = ${fmt(jambs, 3)} m²`,
      `Net = ${fmt(area, 3)} m² = ${fmt(area * SQFT_PER_SQM, 2)} sqft; ${tmm} mm, 1:${ratio}`,
    ],
  };
}

/**
 * Tiles. Area = L × W × nos − cut-outs. Tiles = ceil(area / tile area × (1 + wastage)).
 * Default wastage 5 % (straight laying), use 10 % for diagonal.
 */
function tiles(d, unit, outUnit = 'sqft') {
  const { L, W } = need(d, ['L', 'W'], unit);
  const n = count(d);
  const area = Math.max(toM(L, unit) * toM(W, unit) * n - sumOpenings(d.openings, unit), 0);
  const tw = Number(d.tile_w_mm || 600), th = Number(d.tile_h_mm || 600);
  if (!(tw >= 50 && th >= 50 && tw <= 3000 && th <= 3000)) throw Object.assign(new Error('Tile size mm mein bharein (50-3000)'), { status: 400 });
  const wastage = Number(d.wastage_pct ?? 5);
  const tileArea = (tw / 1000) * (th / 1000);
  const tilesNeeded = Math.ceil((area / tileArea) * (1 + wastage / 100));
  const perBox = Number(d.per_box || 0);
  return {
    ...areaOut(area, outUnit),
    materials: { tiles_nag: tilesNeeded, boxes: perBox > 0 ? Math.ceil(tilesNeeded / perBox) : null, tile_adhesive_bags_20kg: round((area / 4.5) * 1.0, 1) },
    steps: [`Area = ${fmt(area, 3)} m² = ${fmt(area * SQFT_PER_SQM, 2)} sqft`, `Tile ${tw}×${th} mm → ${tilesNeeded} nag (${wastage}% wastage)`],
  };
}

/**
 * Flooring (PCC / IPS / stone / marble laying). Area = L × W × nos − cut-outs.
 * Skirting (rft) = perimeter − door widths, if skirting height given → also sqft.
 */
function flooring(d, unit, outUnit = 'sqft') {
  const { L, W } = need(d, ['L', 'W'], unit);
  const n = count(d);
  const Lm = toM(L, unit), Wm = toM(W, unit);
  const area = Math.max(Lm * Wm * n - sumOpenings(d.openings, unit), 0);
  const doors = d.door_width ? toM(parseLength(d.door_width, unit), unit) : 0;
  const skirtM = Math.max(2 * (Lm + Wm) * n - doors, 0);
  const res = { ...areaOut(area, outUnit), materials: { skirting_rft: round(skirtM * FT_PER_M, 2) }, steps: [`Floor = ${fmt(area, 3)} m² = ${fmt(area * SQFT_PER_SQM, 2)} sqft`, `Skirting = ${fmt(skirtM * FT_PER_M, 2)} rft`] };
  const tmm = Number(d.thickness_mm || 0);
  if (tmm > 0) {
    const mix = CONCRETE_MIX[d.grade || 'M15'] || CONCRETE_MIX.M15;
    const dry = area * (tmm / 1000) * DRY_FACTOR_CONCRETE;
    const s = mix[0] + mix[1] + mix[2];
    res.materials.cement_bags = round((dry * mix[0]) / s / CEMENT_BAG_CUM, 2);
    res.materials.sand_cft = round(((dry * mix[1]) / s) * CFT_PER_CUM, 2);
    res.materials.aggregate_cft = round(((dry * mix[2]) / s) * CFT_PER_CUM, 2);
  }
  return res;
}

/**
 * Concrete (PCC/RCC). Volume = L × B × D × nos. Dry volume = wet × 1.54.
 * Cement bags = dry × c/(c+s+a) ÷ 0.0347; sand, aggregate in cft.
 */
function concrete(d, unit, outUnit = 'cft') {
  const { L, B, D } = need(d, ['L', 'B', 'D'], unit);
  const n = count(d);
  const vol = toM(L, unit) * toM(B, unit) * toM(D, unit) * n;
  const mix = CONCRETE_MIX[d.grade || 'M20'];
  if (!mix) throw Object.assign(new Error('Grade M5/M7_5/M10/M15/M20/M25 chunein'), { status: 400 });
  const dry = vol * DRY_FACTOR_CONCRETE;
  const s = mix[0] + mix[1] + mix[2];
  const steelPct = Number(d.steel_pct || 0); // optional: % of volume as steel (RCC thumb rule ~1%)
  return {
    ...volOut(vol, outUnit),
    materials: {
      cement_bags: round((dry * mix[0]) / s / CEMENT_BAG_CUM, 2),
      sand_cft: round(((dry * mix[1]) / s) * CFT_PER_CUM, 2),
      aggregate_cft: round(((dry * mix[2]) / s) * CFT_PER_CUM, 2),
      steel_kg: steelPct > 0 ? round(vol * (steelPct / 100) * 7850, 1) : null,
    },
    steps: [`Volume = ${fmt(L)}×${fmt(B)}×${fmt(D)}${n > 1 ? '×' + n : ''} = ${fmt(vol, 3)} m³ = ${fmt(vol * CFT_PER_CUM, 2)} cft`, `${d.grade || 'M20'} (${mix.join(':')}), dry = ×1.54`],
  };
}

/** Excavation (khudai) / earthwork. Volume = L × B × D × nos. */
function excavation(d, unit, outUnit = 'cft') {
  const { L, B, D } = need(d, ['L', 'B', 'D'], unit);
  const n = count(d);
  const vol = toM(L, unit) * toM(B, unit) * toM(D, unit) * n;
  return { ...volOut(vol, outUnit), materials: { trolleys_approx: round((vol * CFT_PER_CUM) / 100, 1) }, steps: [`Khudai = ${fmt(vol, 3)} m³ = ${fmt(vol * CFT_PER_CUM, 2)} cft (≈ 100 cft/trolley)`] };
}

/**
 * Shuttering (formwork) — area in contact with concrete.
 * member: slab → L × B (+ edge = perimeter × D); beam → (B + 2D) × L; column → perimeter × H; footing → perimeter × D.
 */
function shuttering(d, unit, outUnit = 'sqft') {
  const member = d.member || 'slab';
  const n = count(d);
  let area, step;
  if (member === 'slab') {
    const { L, B } = need(d, ['L', 'B'], unit);
    const Dm = d.D ? toM(parseLength(d.D, unit), unit) : 0;
    const [Lm, Bm] = [toM(L, unit), toM(B, unit)];
    area = (Lm * Bm + 2 * (Lm + Bm) * Dm) * n; step = 'Slab: L×B + edges';
  } else if (member === 'beam') {
    const { L, B, D } = need(d, ['L', 'B', 'D'], unit);
    area = (toM(B, unit) + 2 * toM(D, unit)) * toM(L, unit) * n; step = 'Beam: (B + 2D) × L';
  } else if (member === 'column') {
    const { L, B, H } = need(d, ['L', 'B', 'H'], unit);
    area = 2 * (toM(L, unit) + toM(B, unit)) * toM(H, unit) * n; step = 'Column: perimeter × H';
  } else if (member === 'footing') {
    const { L, B, D } = need(d, ['L', 'B', 'D'], unit);
    area = 2 * (toM(L, unit) + toM(B, unit)) * toM(D, unit) * n; step = 'Footing: perimeter × D';
  } else throw Object.assign(new Error('member: slab/beam/column/footing'), { status: 400 });
  return { ...areaOut(area, outUnit), materials: {}, steps: [`${step} = ${fmt(area, 3)} m² = ${fmt(area * SQFT_PER_SQM, 2)} sqft`] };
}

/** Reinforcement steel. Weight (kg/m) = D² / 162 (D in mm). Weight = D²/162 × length(m) × nos. */
function steel(d, unit) {
  const dia = Number(d.dia_mm);
  if (![6, 8, 10, 12, 16, 20, 25, 28, 32, 36, 40].includes(dia)) throw Object.assign(new Error('Sariya dia (mm) chunein: 6,8,10,12,16,20,25,32'), { status: 400 });
  const { length } = need(d, ['length'], unit);
  const n = count(d);
  const lm = toM(length, unit) * n;
  const kg = ((dia * dia) / 162) * lm;
  return { qty: round(kg, 3), unit: 'kg', alt: { qty: round(kg / 1000, 3), unit: 'ton' }, materials: { bars_12m: Math.ceil(lm / 12) }, steps: [`${dia}mm: ${fmt((dia * dia) / 162, 3)} kg/m × ${fmt(lm, 2)} m = ${fmt(kg, 2)} kg`] };
}

/** Plain work-type units: rft (length), sqft/sqm (L × W), cft/cum (L × W × H), nos (count). */
function generic(d, unit, outUnit = 'sqft') {
  const n = count(d);
  if (outUnit === 'rft' || outUnit === 'rmt') {
    const { L } = need(d, ['L'], unit);
    const m = toM(L, unit) * n;
    return outUnit === 'rft' ? { qty: round(m * FT_PER_M, 3), unit: 'rft', alt: { qty: round(m, 3), unit: 'rmt' }, materials: {}, steps: [`${fmt(m * FT_PER_M, 2)} rft`] }
      : { qty: round(m, 3), unit: 'rmt', alt: { qty: round(m * FT_PER_M, 3), unit: 'rft' }, materials: {}, steps: [`${fmt(m, 2)} m`] };
  }
  if (outUnit === 'nos') return { qty: round(n, 3), unit: 'nos', alt: null, materials: {}, steps: [`${n} nos`] };
  if (outUnit === 'sqft' || outUnit === 'sqm') {
    const { L, W } = need(d, ['L', 'W'], unit);
    const a = toM(L, unit) * toM(W, unit) * n;
    return { ...areaOut(a, outUnit), materials: {}, steps: [`${fmt(L)}×${fmt(W)}${n > 1 ? '×' + n : ''} = ${fmt(a * SQFT_PER_SQM, 2)} sqft`] };
  }
  if (outUnit === 'cft' || outUnit === 'cum') {
    const { L, W, H } = need(d, ['L', 'W', 'H'], unit);
    const v = toM(L, unit) * toM(W, unit) * toM(H, unit) * n;
    return { ...volOut(v, outUnit), materials: {}, steps: [`${fmt(v * CFT_PER_CUM, 2)} cft`] };
  }
  throw Object.assign(new Error('Unit chunein: rft, sqft, sqm, cft, cum, nos'), { status: 400 });
}

function sumOpenings(openings, unit) {
  return openingsM2(openings, unit).reduce((s, o) => s + o.area * o.nos, 0);
}

const fmt = (x, dp = 2) => Number(x.toFixed(dp)).toString();

export const CALCULATORS = {
  brickwork: { fn: brickwork, label: 'Chinai (Brickwork)', fields: ['L', 'H', 'T', 'nos', 'openings', 'brick', 'mortar_ratio'], units: ['cft', 'cum'] },
  plaster: { fn: plaster, label: 'Plaster', fields: ['L', 'H', 'faces', 'nos', 'openings', 'jamb_depth', 'thickness_mm', 'mortar_ratio'], units: ['sqft', 'sqm'] },
  tiles: { fn: tiles, label: 'Tiles', fields: ['L', 'W', 'nos', 'openings', 'tile_w_mm', 'tile_h_mm', 'wastage_pct', 'per_box'], units: ['sqft', 'sqm'] },
  flooring: { fn: flooring, label: 'Flooring', fields: ['L', 'W', 'nos', 'openings', 'door_width', 'thickness_mm', 'grade'], units: ['sqft', 'sqm'] },
  concrete: { fn: concrete, label: 'Concrete (PCC/RCC)', fields: ['L', 'B', 'D', 'nos', 'grade', 'steel_pct'], units: ['cft', 'cum'] },
  excavation: { fn: excavation, label: 'Khudai (Excavation)', fields: ['L', 'B', 'D', 'nos'], units: ['cft', 'cum'] },
  shuttering: { fn: shuttering, label: 'Shuttering', fields: ['member', 'L', 'B', 'D', 'H', 'nos'], units: ['sqft', 'sqm'] },
  steel: { fn: steel, label: 'Sariya (Steel)', fields: ['dia_mm', 'length', 'nos'], units: ['kg'] },
  generic: { fn: generic, label: 'Rft / Sqft / Cft / Nos', fields: ['L', 'W', 'H', 'nos'], units: ['rft', 'rmt', 'sqft', 'sqm', 'cft', 'cum', 'nos'] },
};

/**
 * Run a calculator. Returns { qty, unit, rate, amount, alt, materials, steps }.
 * amount = qty × rate (exact decimal, 2 dp).
 */
export function calculate(type, { dims = {}, unit = 'ft', out_unit, rate = 0 } = {}) {
  const c = CALCULATORS[type];
  if (!c) throw Object.assign(new Error('Calculator type galat hai'), { status: 400 });
  if (!['ft', 'm'].includes(unit)) throw Object.assign(new Error('unit ft ya m'), { status: 400 });
  const r = Number(rate);
  if (!Number.isFinite(r) || r < 0 || r > 1000000) throw Object.assign(new Error('Rate sahi bharein'), { status: 400, field: 'rate' });
  const res = c.fn(dims, unit, out_unit || c.units[0]);
  if (!(res.qty > 0)) throw Object.assign(new Error('Quantity zero aa rahi hai — naap check karein'), { status: 400 });
  return { type, ...res, rate: round(r, 2), amount: mul(res.qty, r) };
}

/** Convert a quantity between measurement units (sqft↔sqm, cft↔cum, rft↔rmt, kg↔ton). null if not convertible. */
const UNIT_F = { sqft: ['area', 1 / SQFT_PER_SQM], sqm: ['area', 1], cft: ['vol', 1 / CFT_PER_CUM], cum: ['vol', 1], rft: ['len', 1 / FT_PER_M], rmt: ['len', 1], kg: ['wt', 1], ton: ['wt', 1000], nos: ['nos', 1] };
export function convertQty(qty, from, to) {
  if (from === to) return round(qty, 3);
  const a = UNIT_F[from], b = UNIT_F[to];
  if (!a || !b || a[0] !== b[0]) return null;
  return round((Number(qty) * a[1]) / b[1], 3);
}

export { product, add, sub, div };
