'use client';
import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import { get, post, flushOutbox, onSyncChange, outboxAll, setOwnerPasswordPrompt } from '@/lib/api';
import { ToastHost, Modal, PasswordInput } from './ui';
import Assistant from './Assistant';
import { Icon } from './icons';
import { ROLE_LABEL, cls } from '@/lib/format';
import { startTranslator, getLang, setLang } from '@/lib/i18n';

const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

const PUBLIC = ['/login', '/track'];
export const isPublicPath = (p) => PUBLIC.some((x) => p === x || p.startsWith(x + '/'));

/** Menu. Each group: [Hindi, English, icon, items]; item: [path, Hindi, English, roles]. A one-item group is a direct link.
 *  Roles: o=owner m=manager u=munshi a=accountant. Paths with ?query open with a full page load. */
export const NAV = [
  ['होम', 'Home', 'home', [['/', 'होम', 'Home', 'omua']]],
  ['Party', 'Parties', 'parties', [['/parties/', 'Party', 'Parties', 'oa']]],
  ['Item', 'Items', 'items', [['/items/', 'Item', 'Items', 'oa']]],
  ['बिक्री (Sale)', 'Sale', 'sale', [
    ['/sale/', 'Sale Invoice', 'Sale Invoices', 'oa'], ['/estimate/', 'Estimate / Quotation', 'Estimate / Quotation', 'oa'], ['/proforma/', 'Proforma Invoice', 'Proforma Invoice', 'oa'], ['/payment-in/', 'Payment-In', 'Payment-In', 'oa'],
    ['/sale-order/', 'Sale Order', 'Sale Order', 'oa'], ['/challan/', 'Delivery Challan', 'Delivery Challan', 'oa'], ['/sale-return/', 'बिक्री वापसी (Credit Note)', 'Sale Return / Credit Note', 'oa'], ['/billing/', 'Site का RA Bill', 'Site RA Bill', 'oa'],
  ]],
  ['खरीद और खर्चा', 'Purchase & Expense', 'purchase', [
    ['/purchase/', 'Purchase Bill', 'Purchase Bills', 'oa'], ['/payment-out/', 'Payment-Out', 'Payment-Out', 'oa'], ['/expense/', 'खर्चा', 'Expenses', 'omua'],
    ['/material/?tab=po', 'Purchase Order', 'Purchase Order', 'oam'], ['/purchase-return/', 'खरीद वापसी (Debit Note)', 'Purchase Return / Debit Note', 'oa'],
  ]],
  ['Cash और Bank', 'Cash & Bank', 'bank', [['/cash-bank/', 'Cash और Bank', 'Cash & Bank', 'oa']]],
  ['Site का काम', 'Site Work', 'site', [
    ['/attendance/', 'हाज़िरी', 'Attendance', 'omu'], ['/material/', 'माल और Stock', 'Material & Stock', 'omua'], ['/measure/', 'नाप (काम की मात्रा)', 'Measurement', 'omu'], ['/dpr/', 'रोज़ की रिपोर्ट', 'DPR', 'omua'],
    ['/pnl/', 'आज का नफ़ा-नुकसान', 'Daily Profit / Loss', 'omua'], ['/advance/', 'खर्ची / एडवांस', 'Advance', 'omua'], ['/payroll/', 'दिहाड़ी का हिसाब', 'Payroll', 'omua'], ['/contractors/', 'ठेकेदार', 'Contractors', 'oma'],
    ['/sites/', 'Sites', 'Projects', 'omua'], ['/workers/', 'लेबर और स्टाफ़', 'Workers', 'omua'], ['/tools/', 'औज़ार और मशीन', 'Tools', 'omua'], ['/tracking/', 'GPS — कौन कहाँ है', 'GPS Tracking', 'om'],
  ]],
  ['Report', 'Reports', 'reports', [['/reports/', 'Report', 'Reports', 'omua']]],
  ['GST, बही-खाता, Tally', 'GST, Ledger, Tally', 'gst', [['/accounts/', 'GST, बही-खाता, Tally', 'GST, Ledger, Tally', 'oa']]],
  ['सूचनाएँ', 'Alerts', 'alerts', [['/alerts/', 'सूचनाएँ', 'Alerts', 'omua']]],
  ['सेटिंग', 'Settings', 'settings', [
    ['/settings/', 'सेटिंग / Users / Backup', 'Settings, Users, Backup', 'o'], ['/automation/', 'अपने-आप Message', 'Auto Messages', 'o'], ['/whatsapp/', 'WhatsApp जोड़ें', 'WhatsApp', 'o'],
    ['/sync/', 'बिना नेट वाली Entry', 'Offline sync', 'omua'], ['/password/', 'Password बदलें', 'Change Password', 'omua'],
  ]],
];

/** One plain-Hindi line under each page title explaining what the page is for. */
export const PAGE_HELP = {
  '/': 'आज का पूरा हाल एक नज़र में।',
  '/alerts/': 'जिन बातों पर ध्यान देना है — देरी, माल कम, पैसे बाकी।',
  '/attendance/': 'हर लेबर के आगे पूरा / आधा / नहीं दबाएँ, फिर नीचे Save करें।',
  '/expense/': 'ऊपर खर्चे का प्रकार चुनें, रकम लिखें, Save करें। Bill की फ़ोटो भी लगा सकते हैं।',
  '/advance/': 'लेबर को दिए गए पैसे (खर्ची या एडवांस) यहाँ लिखें।',
  '/material/': 'माल आया, माल लगा, कितना बचा — सब यहाँ।',
  '/measure/': 'शाम को किए गए काम का नाप डालें। हिसाब अपने-आप होगा।',
  '/pnl/': 'काम की कीमत में से दिहाड़ी घटाकर — फ़ायदा या नुकसान।',
  '/dpr/': 'आज क्या काम हुआ, क्या दिक़्क़त आई — फ़ोटो के साथ। PDF भी बनता है।',
  '/payroll/': 'किस लेबर ने कितना कमाया, कितना ले चुका, कितना बाकी है।',
  '/contractors/': 'ठेकेदार का नाप, Bill और भुगतान।',
  '/billing/': 'Client को भेजने वाला Running Bill (RA Bill)।',
  '/accounts/': 'किसको कितना देना है, किससे लेना है, GST और Tally के लिए फ़ाइल।',
  '/parties/': 'जिनसे लेना है और जिनको देना है — सबका हिसाब एक जगह।',
  '/items/': 'हर item का rate, stock और लेन-देन।',
  '/sale/': 'Client / Customer को दिए गए bill।',
  '/estimate/': 'काम से पहले दिया गया अनुमानित खर्च। बाद में एक click में Invoice बन जाता है।',
  '/proforma/': 'पक्के bill से पहले भेजा जाने वाला bill।',
  '/payment-in/': 'Customer से मिले पैसे।',
  '/sale-order/': 'Customer से मिला order।',
  '/challan/': 'माल भेजने की पर्ची।',
  '/sale-return/': 'Customer ने जो माल / काम वापस किया।',
  '/purchase/': 'Supplier से खरीदे गए माल के bill।',
  '/payment-out/': 'Supplier को दिए गए पैसे।',
  '/purchase-return/': 'Supplier को जो माल वापस किया।',
  '/cash-bank/': 'नकद और bank में कितना आया, कितना गया, कितना बचा।',
  '/reports/': 'कोई भी Report चुनें और Excel या PDF में निकालें।',
  '/sites/': 'सभी Sites की सूची।',
  '/site/': 'एक Site का पूरा हाल — काम कितना हुआ, कितना पैसा लगा।',
  '/workers/': 'सभी लेबर और स्टाफ़ की सूची, दिहाड़ी के साथ।',
  '/tools/': 'कौनसा औज़ार / मशीन किस Site पर, किसके पास है।',
  '/tracking/': 'नक़्शे पर देखें कौन किस Site पर कब पहुँचा और कब निकला।',
  '/automation/': 'नियम बनाएँ: "अगर ऐसा हो, तो मुझे WhatsApp भेजो"।',
  '/whatsapp/': 'अपना WhatsApp एक बार QR से जोड़ें।',
  '/sync/': 'जो entry बिना नेट के की थी, वो नेट आते ही अपने-आप चली जाती है।',
  '/settings/': 'Users, Password, Day lock, Backup।',
  '/password/': 'अपना login password बदलें।',
};
const ROLE_CODE = { owner: 'o', manager: 'm', munshi: 'u', accountant: 'a' };
export const canSee = (role, codes) => codes.includes(ROLE_CODE[role]);

export default function AppShell({ children }) {
  const path = usePathname() || '/';
  const isPublic = isPublicPath(path);
  useEffect(() => { startTranslator(); }, []);
  return <ToastHost>{isPublic ? children : <Private path={path}>{children}</Private>}</ToastHost>;
}

function Private({ children, path }) {
  const router = useRouter();
  const [me, setMe] = useState(null);
  const [site, setSiteState] = useState(null);
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState(0);
  const [menu, setMenu] = useState(false);
  const [alerts, setAlerts] = useState(0);
  const [pw, setPw] = useState(null); // owner password prompt
  const [openGroups, setOpenGroups] = useState({});
  const [lang, setLangState] = useState('hi');
  useEffect(() => setLangState(getLang()), []);
  const isActive = (href) => (href === '/' ? path === '/' : href.includes('?') ? false : path.startsWith(href) || (href === '/sites/' && path.startsWith('/site/')));

  const loadMe = useCallback(async () => {
    try {
      const m = await get('/api/auth/me');
      setMe(m);
      localStorage.setItem('pbd_me', JSON.stringify(m));
      const saved = Number(localStorage.getItem('pbd_site'));
      setSiteState(m.sites.find((s) => s.id === saved) ? saved : m.sites[0]?.id ?? null);
    } catch (e) {
      if (e.status === 401) { router.replace('/login/'); return; }
      const cached = localStorage.getItem('pbd_me'); // offline: use cached profile
      if (cached) { const m = JSON.parse(cached); setMe(m); setSiteState(Number(localStorage.getItem('pbd_site')) || m.sites[0]?.id || null); }
    }
  }, [router]);

  useEffect(() => { loadMe(); }, [loadMe]);
  useEffect(() => {
    const up = () => { setOnline(navigator.onLine); if (navigator.onLine) flushOutbox(); };
    up();
    window.addEventListener('online', up); window.addEventListener('offline', up);
    const off = onSyncChange(setQueue);
    outboxAll().then((a) => setQueue(a.length)).catch(() => {});
    const iv = setInterval(() => flushOutbox(), 30000);
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
      navigator.serviceWorker.addEventListener?.('message', (e) => { if (e.data?.type === 'outbox-flushed') outboxAll().then((a) => setQueue(a.length)); });
    }
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', up); off(); clearInterval(iv); };
  }, []);
  useEffect(() => {
    if (!me) return;
    const f = () => get('/api/alerts?unread=1').then((a) => setAlerts(a.length)).catch(() => {});
    f(); const iv = setInterval(f, 120000); return () => clearInterval(iv);
  }, [me]);
  useEffect(() => { setMenu(false); }, [path]);
  useEffect(() => {
    setOwnerPasswordPrompt((message) => new Promise((resolve) => setPw({ message, resolve, value: '' })));
    return () => setOwnerPasswordPrompt(null);
  }, []);

  const setSite = (id) => { setSiteState(Number(id)); localStorage.setItem('pbd_site', String(id)); };
  const logout = async () => {
    await post('/api/auth/logout', {}).catch(() => {});
    localStorage.removeItem('pbd_me');
    navigator.serviceWorker?.controller?.postMessage({ type: 'logout' });
    router.replace('/login/');
  };

  if (!me) return <div className="loading">लोड हो रहा है…</div>;
  const role = me.user.role;
  const siteObj = me.sites.find((s) => s.id === site) || null;
  return (
    <AppCtx.Provider value={{ me, role, site, siteObj, setSite, online, queue, reloadMe: loadMe, lang }}>
      <div className="topbar">
        <button className="tb-btn only-mobile" onClick={() => setMenu((x) => !x)} aria-label="Menu">☰</button>
        <Link href="/" className="brand"><i>PBD</i><span className="only-desktop">{me.company?.name || 'PBD Construction'}</span></Link>
        <label className="tb-site"><span className="only-desktop">Site:</span>
        <select aria-label="Site चुनें" value={site ?? ''} onChange={(e) => setSite(e.target.value)}>
          {me.sites.length === 0 && <option value="">कोई site नहीं</option>}
          {me.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select></label>
        <span className="sp" />
        {canSee(role, 'oa') && <span className="quick"><Link href="/sale/new/" className="btn add">+ Sale<span className="only-desktop"> जोड़ें</span></Link><a href="/material/?tab=in" className="btn buy only-desktop">+ Purchase जोड़ें</a></span>}
        <span className={cls('net', !online && 'off', online && 'only-desktop')} title={online ? 'नेट चालू है' : 'नेट नहीं है — entry phone में save होगी'}>{online ? 'नेट चालू' : 'नेट बंद'}</span>
        {queue > 0 && <Link href="/sync/" className="tb-btn" title="Sync होने बाकी">⟳ <span className="badge warn">{queue}</span></Link>}
        <button type="button" className="tb-btn lang-btn" onClick={() => setLang(lang === 'en' ? 'hi' : 'en')} title="भाषा बदलें / Change language">{lang === 'en' ? 'हिंदी' : 'English'}</button>
        <Link href="/alerts/" className="tb-btn" title="सूचनाएँ">सूचनाएँ{alerts > 0 && <span className="badge">{alerts}</span>}</Link>
        <span className="only-desktop tb-user">{me.user.name}<small>{ROLE_LABEL[role]}</small></span>
        <button className="tb-btn only-desktop" onClick={logout}>बाहर निकलें</button>
      </div>
      <div className="layout">
        <nav className={cls('sidenav', menu && 'open')} aria-label="Menu">
          {NAV.map(([grp, grpEn, icon, items], gi) => {
            const vis = items.filter(([, , , r]) => canSee(role, r));
            if (!vis.length) return null;
            const name = lang === 'en' ? grpEn : grp;
            const link = ([href, hi, en], c, body) => {
              const p = { href, className: cls(c, isActive(href) && 'on'), title: lang === 'en' ? en : hi, children: body };
              return href.includes('?') ? <a key={href} {...p} /> : <Link key={href} {...p} />;
            };
            if (items.length === 1) return link(vis[0], 'navtop', <><Icon name={icon} /><span>{name}</span></>);
            const here = vis.some(([href]) => isActive(href));
            const isOpen = openGroups[gi] ?? here;
            return (
              <div key={grp} className="navgrp">
                <button type="button" className={cls('navtop', here && 'here')} aria-expanded={isOpen} onClick={() => setOpenGroups((o) => ({ ...o, [gi]: !isOpen }))}>
                  <Icon name={icon} /><span>{name}</span><b className={cls('chev', isOpen && 'open')}>›</b>
                </button>
                {isOpen && vis.map((it) => link(it, 'navitem', lang === 'en' ? it[2] : it[1]))}
              </div>
            );
          })}
          <div className="navfoot">
            <div className="only-mobile" style={{ marginBottom: 10 }}><b>{me.user.name}</b> · {ROLE_LABEL[role]}<br /><button style={{ marginTop: 8 }} onClick={logout}>बाहर निकलें (Logout)</button></div>
            {me.company?.name}<br />GSTIN {me.company?.gstin}
          </div>
        </nav>
        <main className="main">{children}</main>
      </div>
      <Assistant />
      {pw && (
        <Modal title="Owner का password चाहिए" onClose={() => { pw.resolve(null); setPw(null); }}
          footer={<><button onClick={() => { pw.resolve(null); setPw(null); }}>रद्द करें</button><button className="pri" onClick={() => { pw.resolve(pw.value); setPw(null); }}>ठीक है</button></>}>
          <p>{pw.message}</p>
          <p className="hint">पुरानी तारीख़ की entry या सुधार के लिए मालिक (Owner) का password डालें। यह बदलाव Audit log में दर्ज होगा।</p>
          <PasswordInput autoFocus value={pw.value} onChange={(e) => setPw({ ...pw, value: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { pw.resolve(pw.value); setPw(null); } }} />
        </Modal>
      )}
    </AppCtx.Provider>
  );
}

/** Page wrapper: big Hindi title, small English name, and one plain line saying what the page is for. */
export function Page({ title, roles, children, right, help }) {
  const { role, lang } = useApp();
  const path = usePathname() || '/';
  if (roles && !canSee(role, roles)) return <div className="msg err">यह page आपके लिए नहीं है।</div>;
  const m = typeof title === 'string' ? title.match(/^(.*?)\s*\(([^)]+)\)\s*$/) : null;
  const main = m ? (lang === 'en' ? m[2] : m[1]) : title;
  const line = help ?? PAGE_HELP[path];
  return (
    <div>
      <div className="pagehead">
        <div>
          <h1>{main}</h1>
          {line && <p className="pagehelp">{line}</p>}
        </div>
        <span className="sp" />
        {right}
      </div>
      {children}
    </div>
  );
}

/** Requires a selected site; shows a message otherwise. */
export function NeedSite({ children }) {
  const { site } = useApp();
  if (!site) return <div className="msg warn">ऊपर से Site चुनें। अगर कोई site नहीं दिख रही, Owner से site assign करवाएँ।</div>;
  return children;
}
