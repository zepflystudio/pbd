// Client guide: one annotated screenshot per sidebar screen → "Client Guide - Screenshots/".
// Each image: title band, the real screen with red numbered markers, and a bold Hindi explanation panel.
// Run while the app is running:  node scripts/client-guide.mjs [baseUrl]
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const BASE = process.argv[2] || 'http://localhost:4010';
const OUT = path.resolve('Client Guide - Screenshots');
fs.mkdirSync(OUT, { recursive: true });

// [file, path, title, one-line intro, [[selector|null, explanation], ...], optional setup(page)]
const SCREENS = [
  ['00-Login', '/login/', 'Login', 'हर व्यक्ति का अपना username और password। जिसका जो काम है, उसे वही दिखता है।', [
    ['input[autocomplete=username]', 'Username और Password डालकर "Login करें" दबाएँ।'],
    ['text=हिंदी / English', 'भाषा बदलें — हिंदी या English।'],
  ], null, { noLogin: true }],
  ['01-Home', '/', 'होम (Dashboard)', 'सुबह खोलते ही सभी Sites का पूरा हाल एक जगह।', [
    ['main .grid.g4 >> nth=0', 'आज की दिहाड़ी, आज हुए काम की कीमत, आज का फ़ायदा / नुकसान, आज के खर्चे।'],
    ['main .grid.g4 >> nth=1', 'शुरू से अब तक: कुल लागत, Client को Bill, Client से लेना बाकी।'],
    ['main .tw >> nth=0', 'हर Site की सेहत (100 में नंबर): काम कितना हुआ, बजट कितना लगा, किस बात पर ध्यान दें। Site के नाम पर दबाएँ — उस Site का पूरा हाल खुलेगा।'],
    ['text=ज़रूरी सूचनाएँ', 'ज़रूरी सूचनाएँ: काम में देरी, माल कम, पैसे बाकी।'],
    ['.topbar select', 'Site बदलें — बाकी सभी pages चुनी हुई Site का काम दिखाते हैं।'],
    ['.lang-btn', 'पीला बटन: पूरी screen हिंदी ⇄ English।'],
    ['.fab', 'गोल बटन (हर page पर): सहायक — बोलकर या लिखकर काम करवाएँ, Save से पहले हमेशा पूछता है।'],
  ]],
  ['02-Suchnayen-Alerts', '/alerts/', 'सूचनाएँ और याद (Alerts)', 'जिन बातों पर ध्यान देना है — system अपने-आप बताता है।', [
    ['main .tabs', 'Alerts: देरी, माल कम, पैसे बाकी · Site health: हर Site का नंबर और कारण · कल के लिए लेबर: कल कितने मिस्त्री / हेल्पर लगाएँ · Reminders: याद दिलाने वाले काम।'],
    ['text=सब पढ़ लिया', '"सब पढ़ लिया" — सारी सूचनाएँ पढ़ी हुई हो जाती हैं।'],
    ['text=हल हुआ >> nth=0', '"हल हुआ" — जो बात निपट गई, वो list से हट जाती है।'],
  ]],
  ['03-Haziri-Attendance', '/attendance/', 'हाज़िरी (Attendance)', 'मुंशी 2 मिनट में पूरी Site की हाज़िरी भरता है। मोबाइल पर भी चलता है, नेट न हो तब भी।', [
    ['main input[type=date]', 'तारीख़ — आज की अपने-आप आती है। पुरानी तारीख़ बदलने पर Owner का password लगता है।'],
    ['main .seg >> nth=0', 'हर लेबर के आगे: पूरा / आधा / नहीं (गैरहाज़िर)।'],
    ['main td.n input >> nth=0', 'Overtime (OT) के घंटे।'],
    ['text=बाकी सब पूरा', '"बाकी सब पूरा" — एक बार में सबको हाज़िर लगा दें।'],
    ['text=+ नया लेबर', 'नया लेबर Site पर ही जोड़ें (नाम, काम, दिहाड़ी)।'],
    ['main .stickybar button', 'Save — दिहाड़ी और OT का हिसाब system खुद करता है।'],
  ]],
  ['04-Kharcha-Expense', '/expense/', 'खर्चा (Expense)', 'Site का हर छोटा-बड़ा खर्चा, Bill की फ़ोटो के साथ।', [
    ['main .tiles', 'खर्चे का प्रकार: माल, मज़दूरी, मशीन / किराया, चाय-नाश्ता, भाड़ा, अन्य।'],
    ['label.f:has-text("Amount")', 'रकम, तारीख़, क्या खर्चा, किसको दिया, Cash / UPI, दिया या बाकी।'],
    ['text=Bill फोटो लें', 'Bill की फ़ोटो लगाएँ।'],
    ['text=खर्चे की list', 'नीचे पूरी list: तारीख़ और प्रकार से खोजें, कुल जोड़ देखें, Excel / PDF निकालें। "Pending" दबाकर "Paid" करें।'],
  ]],
  ['05-Kharchi-Advance', '/advance/', 'खर्ची / एडवांस (Advance)', 'लेबर को दिए गए पैसे — Payroll में अपने-आप कट जाते हैं।', [
    ['text=नई entry', 'लेबर चुनें → खर्ची या Advance → रकम → Save।'],
    ['main .panel >> nth=1', 'इस Site की सारी खर्ची / एडवांस की list।'],
  ]],
  ['06-Maal-Material', '/material/', 'माल और Stock (Material)', 'माल आया, माल लगा, कितना बचा — सब एक page पर, ऊपर के tabs से।', [
    ['main .tabs', 'माल आया · माल लगा · कितना बचा (Stock) · दूसरी Site भेजें · माल की माँग · खरीद Order (PO) · आए माल की सूची · माल और सप्लायर की सूची।'],
    ['main select >> nth=0', 'माल आया: सप्लायर, Challan / Bill नंबर, गाड़ी नंबर भरें। GST अपने-आप लगता है।'],
    ['text=+ और item', 'एक Challan में कई तरह का माल जोड़ें।'],
    ['text=/Challan \/ Bill (फोटो|फ़ोटो)/', 'Challan / Bill की फ़ोटो। AI चालू हो तो फ़ोटो से फ़ॉर्म अपने-आप भर जाता है (फिर भी आप पक्का करते हैं)।'],
    ['text=GRN Save करें', 'Save करते ही Stock बढ़ जाता है।'],
  ]],
  ['07-Maal-Stock-Kitna-Bacha', '/material/?tab=stock', 'माल — कितना बचा (Stock)', 'हर Site पर हर माल का बचा हुआ Stock।', [
    ['main .tabs', '"दूसरी Site भेजें": भेजने वाली Site भेजती है, लेने वाली Site पक्का करती है — दोनों तरफ़ से।'],
    ['main .tw >> nth=0', 'कितना आया, कितना लगा, कितना बचा। कम माल लाल रंग में और कितने दिन चलेगा।'],
    ['main .panel button >> nth=0', '"Draft PO बनाएँ" — कम माल का खरीद Order अपने-आप बन जाता है (Owner / Accountant पास करते हैं)।'],
  ]],
  ['08-Naap-Calculator', '/measure/', 'नाप + Calculator (Measurement)', 'शाम को किए गए काम का नाप। Calculator से मात्रा और रकम अपने-आप।', [
    ['text=1. Calculator चुनें', '1. Calculator चुनें: चिनाई, प्लास्टर, टाइल्स, फ़्लोरिंग, कंक्रीट, खुदाई, शटरिंग, सरिया, rft / sqft / cft।'],
    ['text=2. नाप भरें', '2. लंबाई, चौड़ाई, ऊँचाई (फ़ुट या मीटर) और rate भरें। दरवाज़े / खिड़की की कटौती भी जोड़ सकते हैं।'],
    ['main .msg.ok', '"हिसाब देखें" दबाने पर: मात्रा × rate = रकम, और सीमेंट / ईंट / रेत का अंदाज़ा।'],
    ['text=3. किसने किया / काम', '3. किस मिस्त्री और लेबर ने किया, कौनसा काम — इसी से रोज़ का नफ़ा-नुकसान बनता है।'],
  ], async (p) => {
    await p.getByRole('button', { name: 'Plaster' }).click();
    await p.getByLabel(/लंबाई \(L\)/).fill('20');
    await p.getByLabel(/ऊँचाई \(H\)/).fill('10');
    await p.getByLabel(/Rate \(₹ प्रति/).fill('10');
    await p.getByRole('button', { name: 'हिसाब देखें' }).click();
    await p.waitForSelector('main .msg.ok');
  }, { full: true }],
  ['09-Nafa-Nuksan-PnL', '/pnl/', 'आज का नफ़ा-नुकसान (Profit / Loss)', 'काम की कीमत (नाप × rate) में से दिहाड़ी घटाकर — फ़ायदा या नुकसान।', [
    ['main .grid >> nth=0', 'कुल दिहाड़ी, काम की कीमत और फ़ायदा / नुकसान।'],
    ['main .tabs', 'काम के हिसाब से · मिस्त्री · हर लेबर · तारीख़ · Site · सभी entries — हर एक का औसत काम (output) भी।'],
    ['main input[type=date] >> nth=0', 'कोई भी दिन या तारीख़ से तारीख़ चुनें।'],
    ['text=Excel >> nth=0', 'Excel / PDF / CSV में निकालें।'],
  ]],
  ['10-DPR-Roz-Ki-Report', '/dpr/', 'रोज़ की रिपोर्ट (DPR)', 'आज क्या काम हुआ — फ़ोटो के साथ। PDF अपने-आप बनती है।', [
    ['main textarea >> nth=0', 'मौसम, आज का काम, दिक्कत, कल का plan, कितना % काम हुआ।'],
    ['text=Site photos (आज)', 'Site की फ़ोटो लगाएँ।'],
    ['text=PDF DPR Download', 'PDF DPR — हाज़िरी, नाप, माल, खर्चे और फ़ोटो मिलाकर अपने-आप बनती है।'],
    ['text=पिछली DPR', 'पिछली सारी DPR।'],
  ], null, { full: true }],
  ['11-Dihadi-Hisaab-Payroll', '/payroll/', 'दिहाड़ी का हिसाब (Payroll)', 'किस लेबर ने कितना कमाया, कितना ले चुका, कितना बाकी।', [
    ['main input[type=date] >> nth=0', 'तारीख़ से तारीख़ चुनें (जैसे पूरा महीना)।'],
    ['main .tw >> nth=0', 'हर लेबर: पूरे दिन, आधे दिन, OT, कमाई, एडवांस, खर्ची, दिया हुआ, बाकी।'],
    ['text=Payment दें >> nth=0', '"Payment दें" — भुगतान दर्ज करें, बाकी अपने-आप घट जाता है।'],
  ]],
  ['12-Thekedar-Contractors', '/contractors/', 'ठेकेदार (Contractors)', 'छोटे ठेकेदारों का नाप, Bill, भुगतान और बाकी।', [
    ['main .tabs', 'हिसाब / बाकी: किस ठेकेदार का कितना बाकी · Bills: बने हुए Bill।'],
    ['text=नाप / Ledger >> nth=0', '"नाप / Ledger" — ठेकेदार का पूरा नाप और खाता। यहीं से नाप चुनकर Bill बनता है।'],
    ['text=Payment >> nth=0', '"Payment" — भुगतान दर्ज करें।'],
    ['text=+ नया ठेकेदार', 'नया ठेकेदार जोड़ें।'],
  ]],
  ['13-Client-Bill-RA', '/billing/', 'Client का Bill (RA Bill)', 'Client को भेजने वाला Running Bill — नापे हुए काम से अपने-आप।', [
    ['text=+ नया RA Bill', '"+ नया RA Bill" — BOQ के rate से Bill बनता है; GST, retention, TDS अपने-आप।'],
    ['main .tabs', 'RA Bills: सारे Bill और PDF · Payment मिली: Client से आया पैसा दर्ज करें।'],
  ]],
  ['14-Accounts-GST-Tally', '/accounts/', 'GST, बही-खाता, Tally (Accounts)', 'किसको कितना देना है, किससे लेना है, GST और Tally।', [
    ['main .tabs', 'बाकी (Dues) · Vendor Payment · Ledger (बही-खाता) · GST (Output − Input) · Tally Export · Vendors (सप्लायर)।'],
    ['main .panel >> nth=0', 'Vendor, ठेकेदार और Client — सबका बाकी एक जगह।'],
  ]],
  ['15-Reports', '/reports/', 'Report निकालें (Reports)', 'कोई भी Report — रोज़, हफ़्ता, महीना या अपनी तारीख़ से।', [
    ['main select >> nth=0', 'Report चुनें: हाज़िरी, Payroll, नफ़ा-नुकसान, खर्चे, Stock, माल आया, GST, Site P&L, Audit आदि।'],
    ['main .panel >> nth=0', 'समय (रोज़ / हफ़्ता / महीना / Custom) और Site चुनें।'],
    ['text=Excel >> nth=0', 'Excel, PDF या CSV में download।'],
  ]],
  ['16-Sites', '/sites/', 'Sites (Projects)', 'सारी Sites — GPS location, बजट, Client।', [
    ['text=+ नई Site', '"+ नई Site" — नाम, Client, GPS location (मोबाइल से एक दबाव में), बजट, तारीख़ें।'],
    ['main .tw >> nth=0', 'Site के नाम पर दबाएँ — उस Site का पूरा हाल खुलता है।'],
  ]],
  ['17-Site-Ka-Pura-Haal', '/site/?id=1', 'एक Site का पूरा हाल', 'काम के चरण, योजना बनाम असल काम, पैसा, BOQ।', [
    ['main .panel >> nth=0', 'Site की जानकारी।'],
    ['text=खुदाई >> nth=0', 'काम के चरण (खुदाई, नींव, चिनाई, प्लास्टर…): plan की तारीख़, असल तारीख़, कितना % हुआ, कितने दिन देरी।'],
    ['text=BOQ >> nth=0', 'BOQ — Client से तय काम और rate; कितना हो गया।'],
  ], null, { full: true }],
  ['18-Labour-Staff', '/workers/', 'लेबर और स्टाफ़ (Workers)', 'सारे लेबर और स्टाफ़, दिहाड़ी के साथ।', [
    ['text=+ नया', '"+ नया" — लेबर / स्टाफ़ जोड़ें। दिहाड़ी का rate सिर्फ़ Owner / Accountant बदल सकते हैं।'],
    ['text=Tracking link >> nth=0', '"Tracking link" — इस व्यक्ति का GPS link (WhatsApp से भेजें)।'],
    ['text=Ledger >> nth=0', '"Ledger" — इस लेबर का पूरा खाता।'],
  ]],
  ['19-Auzaar-Tools', '/tools/', 'औज़ार और मशीन (Tools)', 'कौनसा औज़ार / मशीन किस Site पर, किसके पास।', [
    ['text=Action >> nth=0', '"Action" — देना, वापस लेना, दूसरी Site भेजना, repair, खो गया।'],
    ['text=History >> nth=0', '"History" — कब किसके पास रहा।'],
    ['text=+ नया Tool', 'नया औज़ार / मशीन जोड़ें।'],
  ]],
  ['20-GPS-Tracking', '/tracking/', 'GPS — कौन कहाँ है (Tracking)', 'नक़्शे पर स्टाफ़ — कब Site पहुँचा, कब निकला। हाज़िरी अपने-आप।', [
    ['main .tabs', 'Live नक्शा: अभी कौन कहाँ · रास्ता / Timeline: किसी दिन का पूरा रास्ता, Site पहुँचने-निकलने का समय · Tracking links: हर व्यक्ति का link।'],
    ['main .tw >> nth=0', 'Staff अभी किस Site पर है और कब से।'],
  ], null, { wait: 2500 }],
  ['21-Apne-Aap-Message-Automation', '/automation/', 'अपने-आप Message (Automation)', '"अगर ऐसा हो, तो ये करो" — बिना कुछ लिखे नियम बनाएँ।', [
    ['text=+ नया Rule', '"+ नया Rule" — जैसे: कोई लेबर 10 बार देर से आए तो मुझे WhatsApp भेजो।'],
    ['main .tw >> nth=0', '11 तैयार नियम: माल कम, पैसे बाकी, देरी, entry नहीं हुई, खर्चा ज़्यादा आदि। चालू / बंद कर सकते हैं।'],
    ['text=Test >> nth=0', '"Test" — बिना भेजे देखें कौनसा message जाएगा।'],
    ['main .tabs', '"क्या-क्या चला" — कौनसे नियम कब चले और क्या भेजा।'],
  ]],
  ['22-WhatsApp', '/whatsapp/', 'WhatsApp जोड़ें', 'अपना WhatsApp एक बार QR scan करके जोड़ें — फिर system message भेजता है।', [
    ['text=Connection', 'QR दिखेगा → मोबाइल WhatsApp → Linked devices → Link a device → scan करें।'],
    ['text=Test message भेजें', 'नाम या नंबर डालकर test message भेजें।'],
    ['text=भेजे गए messages (log)', 'सारे भेजे गए messages और रोज़ की सीमा (ban से बचने के लिए)।'],
  ]],
  ['23-Bina-Net-Wali-Entry', '/sync/', 'बिना नेट वाली Entry (Offline sync)', 'नेट न हो तो भी entry फ़ोन में save — नेट आते ही अपने-आप चली जाती है, दो बार नहीं।', [
    ['main .panel >> nth=0', 'जो entry अभी जानी बाकी है, वो यहाँ दिखती है। "अभी Sync करें" से तुरंत भेजें।'],
  ]],
  ['24-Setting-Users', '/settings/', 'सेटिंग / Users (Settings)', 'किसको क्या दिखे — यहीं तय होता है। सिर्फ़ Owner के लिए।', [
    ['main .tabs', 'Users: हर व्यक्ति का role (Owner / Manager / मुंशी / Accountant) और कौनसी Sites · Settings / Limits · दिन Lock · Backup / Export · Audit log (किसने कब क्या बदला)।'],
    ['text=+ नया User', '"+ नया User" — नया login बनाएँ, role और Sites चुनें, password दें।'],
    ['main .tw >> nth=0', 'सारे users। किसी नाम पर दबाएँ — role, Sites, password बदलें या login बंद करें।'],
  ]],
  ['25-Password-Badlein', '/password/', 'Password बदलें', 'हर कोई अपना password खुद बदल सकता है।', [
    ['main form', 'पुराना password, नया password दो बार → Save।'],
  ]],
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 }, deviceScaleFactor: 1, locale: 'hi-IN', timezoneId: 'Asia/Kolkata' });
const page = await ctx.newPage();
await page.goto(BASE + '/login/');
await page.evaluate(() => localStorage.setItem('pbd_lang', 'hi'));
const composer = await ctx.newPage();
let loggedIn = false;

for (const [file, url, title, intro, points, setup, opts = {}] of SCREENS) {
  if (!opts.noLogin && !loggedIn) {
    await page.goto(BASE + '/login/');
    await page.fill('input[autocomplete=username]', 'owner');
    await page.fill('input[type=password]', 'Owner@1234');
    await page.click('button.pri');
    await page.waitForSelector('.topbar');
    loggedIn = true;
  }
  await page.goto(BASE + url);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(opts.wait || 700);
  if (setup) await setup(page);
  if (opts.full) await page.addStyleTag({ content: '.sidenav{position:static!important;max-height:none!important}' });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  const marks = [];
  for (const [i, [sel]] of points.entries()) {
    if (!sel) continue;
    const loc = page.locator(sel).first();
    const box = (await loc.count()) ? await loc.boundingBox().catch(() => null) : null;
    if (box) marks.push({ n: i + 1, ...box });
  }
  const shot = await page.screenshot({ fullPage: !!opts.full, clip: opts.full ? undefined : undefined });
  const dim = await page.evaluate((full) => ({ w: document.documentElement.clientWidth, h: full ? Math.min(document.documentElement.scrollHeight, 1700) : innerHeight }), !!opts.full);
  const num = file.slice(0, 2);
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; }
    body { font-family: "Nirmala UI", "Noto Sans Devanagari", "Segoe UI", Arial, sans-serif; background: #e9edf1; width: 2010px; }
    .band { background: #1e2b38; color: #fff; padding: 18px 28px; display: flex; align-items: baseline; gap: 18px; }
    .band .no { background: #f0b400; color: #1b1f23; font-weight: 800; font-size: 30px; padding: 2px 14px; }
    .band h1 { font-size: 34px; font-weight: 800; }
    .band p { font-size: 21px; font-weight: 700; color: #d9e3ec; margin-left: auto; max-width: 900px; text-align: right; }
    .wrap { display: flex; gap: 0; align-items: flex-start; }
    .shot { position: relative; width: ${dim.w}px; flex-shrink: 0; border-right: 3px solid #1e2b38; background: #fff; }
    .shot img { display: block; width: ${dim.w}px; }
    .mk { position: absolute; border: 3px solid #d32f2f; pointer-events: none; }
    .mk b { position: absolute; left: -16px; top: -16px; width: 34px; height: 34px; border-radius: 50%; background: #d32f2f; color: #fff; font: 800 19px Arial; display: flex; align-items: center; justify-content: center; border: 2px solid #fff; }
    .side { padding: 24px 24px; width: ${2010 - dim.w - 3}px; }
    .side h2 { font-size: 24px; font-weight: 800; color: #1e2b38; margin-bottom: 14px; border-bottom: 3px solid #f0b400; padding-bottom: 6px; }
    .pt { display: flex; gap: 12px; margin-bottom: 16px; font-size: 21px; font-weight: 700; line-height: 1.45; color: #1b1f23; }
    .pt b { flex-shrink: 0; width: 34px; height: 34px; border-radius: 50%; background: #d32f2f; color: #fff; font: 800 18px Arial; display: flex; align-items: center; justify-content: center; margin-top: 2px; }
    .foot { margin-top: 22px; font-size: 16px; font-weight: 700; color: #45525e; border-top: 1px solid #b9c3cc; padding-top: 10px; }
  </style></head><body>
    <div class="band"><span class="no">${num}</span><h1>${esc(title)}</h1><p>${esc(intro)}</p></div>
    <div class="wrap">
      <div class="shot"><img src="data:image/png;base64,${shot.toString('base64')}">
        ${marks.map((m) => `<div class="mk" style="left:${m.x - 3}px;top:${m.y - 3}px;width:${m.width + 6}px;height:${Math.min(m.height, dim.h) + 6}px"><b>${m.n}</b></div>`).join('')}
      </div>
      <div class="side"><h2>इस screen में क्या कर सकते हैं</h2>
        ${points.map(([, t], i) => `<div class="pt"><b>${i + 1}</b><span>${esc(t)}</span></div>`).join('')}
        <div class="foot">PBD Construction ERP · लाल नंबर screen पर उस जगह को दिखाते हैं।</div>
      </div>
    </div></body></html>`;
  await composer.setViewportSize({ width: 2010, height: 900 });
  await composer.setContent(html, { waitUntil: 'load' });
  await composer.screenshot({ path: path.join(OUT, `${file}.png`), fullPage: true });
  const missing = points.length - marks.length;
  console.log(`${file}.png${missing ? `  (${missing} marker(s) not placed)` : ''}`);
}
await browser.close();
console.log('Saved to', OUT);
