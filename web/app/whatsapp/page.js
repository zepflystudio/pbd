'use client';
import { useEffect, useState } from 'react';
import { Page } from '@/components/AppShell';
import { Panel, DataTable, Loading, Msg, Text, useToast } from '@/components/ui';
import { StatusTag, ContactPicker } from '@/components/control';
import { get, post } from '@/lib/api';
import { dt } from '@/lib/format';

const STATUS = { connected: ['ok', 'Connected'], qr: ['warn', 'QR scan करें'], connecting: ['warn', 'जुड़ रहा है…'], reconnecting: ['warn', 'फिर से जुड़ रहा है…'], disconnected: ['bad', 'जुड़ा नहीं'], disabled: ['bad', 'बंद (WA_ENABLED=false)'], error: ['bad', 'Error'] };

export default function WhatsAppPage() {
  const toast = useToast();
  const [st, setSt] = useState(null);
  const [msgs, setMsgs] = useState(null);
  const [f, setF] = useState({ to: 'owner', body: '' });
  const [err, setErr] = useState('');
  const loadSt = () => get('/api/whatsapp/status').then(setSt).catch((e) => setErr(e.message));
  const loadMsgs = () => get('/api/whatsapp/messages').then(setMsgs).catch(() => setMsgs([]));
  useEffect(() => { loadSt(); loadMsgs(); }, []);
  useEffect(() => {
    if (!st || !['qr', 'connecting', 'reconnecting'].includes(st.status)) return;
    const iv = setInterval(loadSt, 3000);
    return () => clearInterval(iv);
  }, [st?.status]);

  const connect = async () => { setErr(''); try { setSt({ ...(await post('/api/whatsapp/connect', {})), sent_today: st?.sent_today }); setTimeout(loadSt, 1500); } catch (e) { setErr(e.message); } };
  const logout = async () => { if (!confirm('WhatsApp का link हटाएँ? दोबारा QR scan करना होगा।')) return; await post('/api/whatsapp/logout', {}); loadSt(); };
  const send = async (e) => {
    e.preventDefault(); setErr('');
    try { const r = await post('/api/whatsapp/send', f); toast(r.status === 'sent' ? 'Message भेजा ✔' : `Message नहीं गया: ${r.error || r.status}`, r.status === 'sent' ? 'ok' : 'err'); setF({ ...f, body: '' }); loadMsgs(); loadSt(); }
    catch (x) { setErr(x.message); }
  };

  const [tone, label] = STATUS[st?.status] || ['', st?.status];
  return (
    <Page title="WhatsApp जोड़ें (WhatsApp)" roles="o">
      <Msg kind="err">{err}</Msg>
      <div className="grid g2 stack">
        <Panel title="Connection">
          {!st ? <Loading /> : (
            <>
              <div className="kv" style={{ marginBottom: 8 }}>
                <b>Status</b><span><span className={`tag ${tone}`}>{label}</span></span>
                <b>Number</b><span>{st.me ? `+${st.me}` : '-'}</span>
                <b>कब से</b><span>{st.since ? dt(st.since) : '-'}</span>
                <b>आज भेजे</b><span>{st.sent_today ?? 0} / {st.daily_limit} (रोज़ की limit)</span>
                {st.lastError && <><b>आख़िरी error</b><span className="neg">{st.lastError}</span></>}
              </div>
              <div className="row">
                {st.status !== 'connected' && st.status !== 'disabled' && <button className="pri" onClick={connect}>{st.status === 'disconnected' || st.status === 'error' ? 'Connect करें (QR)' : 'Reconnect'}</button>}
                {st.status === 'connected' && <button onClick={connect}>Reconnect</button>}
                {st.status !== 'disabled' && <button className="bad" onClick={logout}>Logout / Unlink</button>}
              </div>
              {st.status === 'qr' && st.qrDataUrl && (
                <div style={{ marginTop: 10 }}>
                  <div className="qr"><img src={st.qrDataUrl} alt="WhatsApp QR" width={260} height={260} /></div>
                  <ol style={{ fontSize: 14 }}>
                    <li>Owner के phone में WhatsApp खोलें</li>
                    <li>⋮ Menu (या Settings) → <b>Linked devices</b></li>
                    <li><b>Link a device</b> दबाएँ</li>
                    <li>ऊपर का QR scan करें — status "Connected" हो जाएगा</li>
                  </ol>
                  <div className="hint">QR कुछ सेकंड में बदलता है, page अपने आप नया दिखाएगा।</div>
                </div>
              )}
            </>
          )}
        </Panel>
        <Panel title="Test message भेजें">
          <form onSubmit={send}>
            <ContactPicker value={f.to} onChange={(v) => setF({ ...f, to: v })} />
            <Text label="Message" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required maxLength={3000} />
            <button className="pri" disabled={!f.body.trim()}>भेजें</button>
          </form>
          <Msg kind="warn">
            WhatsApp पर बहुत ज़्यादा या अनजान नंबरों को message भेजने से number ban हो सकता है। इसलिए रोज़ की limit ({st?.daily_limit ?? '-'}) और हर message के बीच कुछ सेकंड का gap रखा गया है।
            सिर्फ़ अपने staff, लेबर, vendor को ही message भेजें।
          </Msg>
        </Panel>
      </div>
      <Panel title="भेजे गए messages (log)" right={<button className="sm" onClick={loadMsgs}>Refresh</button>}>
        {!msgs ? <Loading /> : <DataTable rows={msgs} empty="अभी कोई message नहीं" columns={[
          { key: 'created_at', label: 'कब', render: (r) => dt(r.created_at), text: (r) => r.created_at },
          { key: 'to_name', label: 'किसको', render: (r) => `${r.to_name || '-'}${r.to_jid ? ' (' + r.to_jid.split('@')[0] + ')' : ''}` },
          { key: 'body', label: 'Message', render: (r) => <span style={{ whiteSpace: 'pre-wrap' }}>{String(r.body).slice(0, 200)}</span>, text: (r) => r.body },
          { key: 'source', label: 'किसने', render: (r) => <span className={`tag ${r.source === 'ai' ? 'ai' : ''}`}>{r.source}</span> },
          { key: 'status', label: 'Status', render: (r) => <span><StatusTag s={r.status} />{r.error ? <small className="neg"> {r.error}</small> : null}</span> },
        ]} />}
      </Panel>
    </Page>
  );
}
