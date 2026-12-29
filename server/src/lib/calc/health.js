import { div, mul, round } from '../money.js';

/**
 * Per-site health score 0–100 (higher is better). Deterministic penalties:
 *  - Cost overrun: cost % of budget beyond progress %   → up to 35
 *  - Schedule delay: days late on delayed stages         → up to 25
 *  - Missing daily entries in last 7 days                → up to 15
 *  - Overdue client receivable / vendor dues             → up to 15
 *  - Low-stock items                                     → up to 10
 */
export function siteHealth({ budget = 0, cost = 0, progressPct = 0, delayDays = 0, missingDays = 0, overdueAmount = 0, contractValue = 0, lowStockCount = 0 }) {
  const reasons = [];
  let score = 100;

  const usedPct = Number(budget) > 0 ? Number(div(mul(cost, 100), budget, 1)) : 0;
  const overrun = usedPct - Number(progressPct);
  if (Number(budget) > 0 && overrun > 5) {
    const p = Math.min(35, Math.round((overrun - 5) * 1.2));
    score -= p; reasons.push({ key: 'cost_overrun', penalty: p, text: `बजट का ${usedPct}% खर्च, काम सिर्फ़ ${round(progressPct, 0)}%` });
  }
  if (delayDays > 0) {
    const p = Math.min(25, Math.round(delayDays * 1.5));
    score -= p; reasons.push({ key: 'delay', penalty: p, text: `${delayDays} दिन की देरी` });
  }
  if (missingDays > 0) {
    const p = Math.min(15, missingDays * 3);
    score -= p; reasons.push({ key: 'missing_entry', penalty: p, text: `पिछले 7 दिन में ${missingDays} दिन entry नहीं हुई` });
  }
  if (Number(overdueAmount) > 0) {
    const base = Number(contractValue) > 0 ? (Number(overdueAmount) / Number(contractValue)) * 100 : 5;
    const p = Math.min(15, Math.max(3, Math.round(base)));
    score -= p; reasons.push({ key: 'overdue', penalty: p, text: `Client से ₹${round(overdueAmount, 0)} बाकी` });
  }
  if (lowStockCount > 0) {
    const p = Math.min(10, lowStockCount * 2);
    score -= p; reasons.push({ key: 'low_stock', penalty: p, text: `${lowStockCount} माल कम` });
  }
  score = Math.max(0, score);
  return { score, grade: score >= 80 ? 'good' : score >= 60 ? 'watch' : 'bad', used_pct: usedPct, reasons };
}

/** Days a stage is late: today past planned_end while not finished, or finished after planned end. */
export function stageDelayDays(stage, today) {
  if (!stage.planned_end) return 0;
  const pe = new Date(stage.planned_end);
  const end = stage.actual_end ? new Date(stage.actual_end) : new Date(today);
  if (Number(stage.progress_pct) >= 100 && !stage.actual_end) return 0;
  const d = Math.floor((end - pe) / 86400000);
  return d > 0 ? d : 0;
}

/**
 * Next-day labour suggestion for a work type.
 * Target qty/day = remaining qty ÷ days left. Mandays = target ÷ avg output per manday.
 * Split into mistri and helpers using the observed helper-per-mistri ratio.
 */
export function suggestLabour({ remainingQty, daysLeft, avgOutputPerManday, helpersPerMistri = 1 }) {
  if (!(remainingQty > 0) || !(avgOutputPerManday > 0)) return null;
  const days = Math.max(1, Number(daysLeft) || 1);
  const target = Number(remainingQty) / days;
  const mandays = Math.ceil(target / Number(avgOutputPerManday));
  const ratio = Math.max(0, Number(helpersPerMistri) || 0);
  const mistri = Math.max(1, Math.round(mandays / (1 + ratio)));
  const helpers = Math.max(0, mandays - mistri);
  return { target_qty: round(target, 2), mandays, mistri, helpers };
}
