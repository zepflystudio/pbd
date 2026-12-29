'use client';
// Floating assistant (chat bubble) on every screen. Speak Hindi/Hinglish or type.
// Speech-to-text: browser Web Speech API (hi-IN, free, on-device/browser). Fallback: record → server transcribe (if AI key).
// The server returns either an answer or a DRAFT action; nothing is saved until the user taps "हाँ, Save करें".
// Saving calls the same API the forms use, with X-Source: ai (audit log shows it came from the assistant).
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { post, save, api } from '@/lib/api';
import { useApp, isPublicPath } from './AppShell';
import { useToast } from './ui';
import { todayIST } from '@/lib/format';

const EXAMPLES = ['Ramesh Suresh हाज़िर', 'चाय 200 खर्चा', 'cement 10 bag laga', 'आज कितना खर्चा हुआ?', 'Mahesh ko 500 kharchi', 'aaj fayda hua ya nuksan?'];

export default function Assistant() {
  const { site, me } = useApp();
  const toast = useToast();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [msgs, setMsgs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [rec, setRec] = useState(false);
  const recRef = useRef(null);
  const mediaRef = useRef(null);
  const bodyRef = useRef(null);

  useEffect(() => { bodyRef.current?.scrollTo(0, 1e6); }, [msgs, open]);

  const push = (m) => setMsgs((x) => [...x.slice(-30), m]);

  async function send(t = text) {
    const input = t.trim();
    if (!input || busy) return;
    setText('');
    push({ who: 'me', text: input });
    setBusy(true);
    try {
      const r = await post('/api/ai/command', { text: input, site_id: site, date: todayIST() });
      push({ who: 'sys', ...r });
    } catch (e) {
      push({ who: 'sys', kind: 'error', text: navigator.onLine ? e.message : 'Offline है — assistant को network चाहिए। Form से entry करें, वो offline save होगी।' });
    } finally { setBusy(false); }
  }

  async function confirm(m, i) {
    try {
      const { method, endpoint, body } = m.request;
      let r;
      if (method === 'POST' && !endpoint.startsWith('/api/whatsapp')) r = await save(endpoint, body, { source: 'ai' });
      else r = await api(endpoint, { method, body, headers: { 'X-Source': 'ai' } });
      setMsgs((x) => x.map((y, j) => (j === i ? { ...y, done: r?.queued ? 'queued' : 'saved' } : y)));
      toast(r?.queued ? 'Offline — phone mein save, network aane par sync hoga' : 'Save हो गया ✔', 'ok');
    } catch (e) {
      setMsgs((x) => x.map((y, j) => (j === i ? { ...y, error: e.message } : y)));
    }
  }

  function startMic() {
    const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
    if (SR) {
      const r = new SR();
      r.lang = 'hi-IN'; r.interimResults = true; r.maxAlternatives = 1; r.continuous = false;
      let final = '';
      r.onresult = (e) => { let s = ''; for (const res of e.results) s += res[0].transcript; setText(s); if (e.results[e.results.length - 1].isFinal) final = s; };
      r.onerror = (e) => { setRec(false); if (e.error === 'not-allowed') toast('Mic की permission दें', 'err'); else if (e.error !== 'no-speech' && e.error !== 'aborted') fallbackRecord(); };
      r.onend = () => { setRec(false); if (final) send(final); };
      recRef.current = r; setRec(true); r.start();
      return;
    }
    fallbackRecord();
  }
  async function fallbackRecord() {
    if (!me?.ai) { toast('इस browser में आवाज़ से लिखना नहीं चलता — टाइप करें', 'err'); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      const chunks = [];
      mr.ondataavailable = (e) => chunks.push(e.data);
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setRec(false);
        const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' });
        const fd = new FormData(); fd.append('file', blob, 'a.webm');
        try { const r = await api('/api/ai/transcribe', { method: 'POST', form: fd }); if (r.text) send(r.text); } catch (e) { toast(e.message, 'err'); }
      };
      mediaRef.current = mr; mr.start(); setRec(true);
      setTimeout(() => mr.state === 'recording' && mr.stop(), 8000);
    } catch { toast('Mic नहीं मिला', 'err'); }
  }
  function stopMic() { recRef.current?.stop(); if (mediaRef.current?.state === 'recording') mediaRef.current.stop(); setRec(false); }

  if (isPublicPath(path)) return null;
  return (
    <>
      <button className="fab noprint" aria-label="Assistant — बोलकर काम करें" title="बोलकर या लिखकर काम करें" onClick={() => setOpen((o) => !o)}>
        <svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm3 6a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm5 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm5 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z" /></svg>
      </button>
      {open && (
        <div className="chat noprint" role="dialog" aria-label="Assistant">
          <div className="ch"><span>सहायक (Assistant)</span><span className="sp" style={{ flex: 1 }} /><small style={{ fontWeight: 400 }}>{me?.ai ? 'AI चालू' : 'बिना AI (basic)'}</small><button className="sm" style={{ background: 'transparent', color: '#fff', borderColor: '#4d6378' }} onClick={() => setOpen(false)}>✕</button></div>
          <div className="cb" ref={bodyRef}>
            {!msgs.length && (
              <div className="bubble sys">
                <b>🎤 दबाकर बोलिए</b> या लिखिए। जैसे:
                <div style={{ marginTop: 4 }}>{EXAMPLES.map((e) => <button key={e} className="sm" style={{ margin: 2 }} onClick={() => send(e)}>{e}</button>)}</div>
                <div className="hint" style={{ marginTop: 4 }}>Save करने से पहले हमेशा पूछा जाएगा।</div>
              </div>
            )}
            {msgs.map((m, i) => <Bubble key={i} m={m} onConfirm={() => confirm(m, i)} onCancel={() => setMsgs((x) => x.map((y, j) => (j === i ? { ...y, done: 'cancelled' } : y)))} />)}
            {busy && <div className="bubble sys">सोच रहा है…</div>}
          </div>
          <div className="cf">
            <button className={rec ? 'mic rec' : 'mic'} onClick={rec ? stopMic : startMic} aria-label="बोलें">{rec ? '■' : '🎤'}</button>
            <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} placeholder={rec ? 'सुन रहा है…' : 'यहाँ लिखें…'} aria-label="Command" />
            <button className="pri" onClick={() => send()} disabled={busy || !text.trim()}>भेजें</button>
          </div>
        </div>
      )}
    </>
  );
}

function Bubble({ m, onConfirm, onCancel }) {
  if (m.who === 'me') return <div className="bubble me">{m.text}</div>;
  if (m.kind === 'action') {
    const rows = m.preview?.rows || [];
    const cols = rows.length ? Object.keys(rows[0]) : [];
    return (
      <div className="bubble sys" style={{ maxWidth: '100%' }}>
        <b>पक्का करें: {m.title}</b> {m.via === 'ai' && <span className="tag ai">AI</span>}
        {m.preview?.site && <div className="hint">{m.preview.site} · {m.preview.date}</div>}
        {rows.length > 0 && (
          <div className="tw" style={{ margin: '4px 0' }}>
            <table className="t"><thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>{rows.map((r, i) => <tr key={i}>{cols.map((c) => <td key={c}>{String(r[c] ?? '')}</td>)}</tr>)}</tbody></table>
          </div>
        )}
        {m.preview?.total && <div><b>{m.preview.total}</b></div>}
        {m.warnings?.map((w) => <div key={w} className="msg warn" style={{ margin: '4px 0' }}>{w}</div>)}
        <div className="hint">हिसाब system ने किया है (AI ने नहीं)।</div>
        {m.error && <div className="msg err">{m.error}</div>}
        {!m.done ? (
          <div className="row" style={{ marginTop: 6 }}><button className="ok" onClick={onConfirm}>हाँ, Save करें</button><button onClick={onCancel}>नहीं</button></div>
        ) : <div className={m.done === 'cancelled' ? 'muted' : 'pos'}>{m.done === 'saved' ? '✔ Save हो गया' : m.done === 'queued' ? '✔ Offline save (sync बाकी)' : 'रद्द किया'}</div>}
      </div>
    );
  }
  if (m.kind === 'answer') {
    const rows = m.data?.rows || [];
    const cols = rows.length ? Object.keys(rows[0]) : [];
    return (
      <div className="bubble sys">
        <div>{m.text}</div>
        {rows.length > 0 && <div className="tw" style={{ marginTop: 4 }}><table className="t"><thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{cols.map((c) => <td key={c}>{String(r[c] ?? '')}</td>)}</tr>)}</tbody></table></div>}
      </div>
    );
  }
  return <div className={m.kind === 'error' ? 'bubble sys neg' : 'bubble sys'}>{m.text}</div>;
}
