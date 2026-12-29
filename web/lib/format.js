// Display helpers only. All money maths is done by the server.
export const inr = (n, dp = 0) => {
  if (n === null || n === undefined || n === '' || Number.isNaN(Number(n))) return '-';
  const v = Number(n);
  const d = Number.isInteger(v) ? 0 : dp; // ₹500 not ₹500.00
  return (v < 0 ? '-₹' : '₹') + Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: 2 });
};

/** Alert type → simple Hindi word. */
export const ALERT_LABEL = {
  low_stock: 'माल कम', delay: 'काम में देरी', stage_delay: 'काम में देरी', cost_overrun: 'खर्चा ज़्यादा', budget_overrun: 'खर्चा ज़्यादा',
  payment_due: 'पैसे बाकी', advance: 'एडवांस ज़्यादा', advance_high: 'एडवांस ज़्यादा', missing_entry: 'Entry नहीं हुई', late_arrival: 'देर से आया',
  absent_streak: 'नहीं आ रहा', low_manpower: 'लेबर कम', expense_spike: 'खर्चा ज़्यादा', daily_report: 'रोज़ की report',
};
export const alertLabel = (type) => ALERT_LABEL[String(type || '').replace(/^rule:/, '')] || 'सूचना';
export const num = (n, dp = 2) => (n === null || n === undefined || n === '' ? '-' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: dp }));
export const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
export const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const dmy = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('-') : '');
export const time = (ts) => (ts ? new Date(ts).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true }) : '-');
export const dt = (ts) => (ts ? new Date(ts).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) : '-');
export const cls = (...a) => a.filter(Boolean).join(' ');

export const ROLE_LABEL = { owner: 'मालिक (Owner)', manager: 'Manager', munshi: 'मुंशी', accountant: 'Accountant' };
export const STATUS_LABEL = { P: 'पूरा', H: 'आधा', A: 'गैरहाज़िर' };
export const EXP_CAT = { material: 'माल', labour: 'मज़दूरी', machinery: 'मशीन/किराया', chai_nashta: 'चाय-नाश्ता', bhada: 'भाड़ा', misc: 'अन्य' };
export const WORK_LABEL = { khudai: 'खुदाई', pcc: 'PCC', rcc: 'RCC', chinai: 'चिनाई', plaster: 'प्लास्टर', shuttering: 'शटरिंग', tiles: 'टाइल्स', flooring: 'फ़्लोरिंग', plumbing: 'प्लंबिंग', electrical: 'बिजली', painting: 'पेंट', steel: 'सरिया', other: 'अन्य' };
export const STAGE_LABEL = { khudai: 'खुदाई', foundation: 'नींव (Foundation)', chinai: 'चिनाई', plaster: 'प्लास्टर', shuttering: 'शटरिंग', plumbing: 'प्लंबिंग', finishing: 'फ़िनिशिंग' };
export const EMP_TYPE = { mistri: 'मिस्त्री', beldar: 'बेलदार', helper: 'हेल्पर', operator: 'ऑपरेटर', driver: 'ड्राइवर', chowkidar: 'चौकीदार', staff: 'स्टाफ़', supervisor: 'सुपरवाइज़र', munshi: 'मुंशी' };
