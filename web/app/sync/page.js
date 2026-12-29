'use client';
import { useEffect, useState } from 'react';
import { Page, useApp } from '@/components/AppShell';
import { Panel, DataTable, useToast } from '@/components/ui';
import { outboxAll, outboxRemove, outboxUpdate, flushOutbox, onSyncChange } from '@/lib/api';
import { dt } from '@/lib/format';

export default function Sync() {
  const { online } = useApp();
  const toast = useToast();
  const [items, setItems] = useState([]);
  const load = () => outboxAll().then(setItems).catch(() => setItems([]));
  useEffect(() => { load(); return onSyncChange(load); }, []);
  const retry = async (it) => { await outboxUpdate({ ...it, blocked: false, error: null }); await flushOutbox(); load(); };
  const remove = async (it) => { if (confirm('यह entry हमेशा के लिए हटा दें? (server पर नहीं गई है)')) { await outboxRemove(it.key); load(); } };
  return (
    <Page title="बिना नेट वाली Entry (Offline sync)">
      <div className={online ? 'msg ok' : 'msg warn'}>{online ? 'Network है — बाकी entries अपने आप भेजी जा रही हैं।' : 'Offline है। Entries phone में सुरक्षित हैं, network आते ही अपने आप चली जाएँगी।'}</div>
      <Panel title={`Sync बाकी: ${items.length}`} right={<button className="pri sm" disabled={!online} onClick={async () => { await flushOutbox(); load(); toast('Sync किया'); }}>अभी Sync करें</button>}>
        <DataTable search={false} rows={items.map((i) => ({ ...i, id: i.key }))} empty="सब sync हो चुका है ✔" columns={[
          { key: 'created', label: 'कब बनी', render: (r) => dt(r.created) },
          { key: 'path', label: 'क्या', render: (r) => r.path.replace('/api/', '') },
          { key: 'body', label: 'Detail', render: (r) => <code style={{ fontSize: 11 }}>{JSON.stringify(r.body).slice(0, 120)}</code> },
          { key: 'error', label: 'Status', render: (r) => (r.error ? <span className="neg">{r.error}</span> : <span className="muted">इंतज़ार</span>) },
          { key: 'x', label: '', sort: false, render: (r) => <span className="row">{r.error && <button className="sm" onClick={() => retry(r)}>फिर भेजें</button>}<button className="sm bad" onClick={() => remove(r)}>हटाएँ</button></span> },
        ]} />
        <p className="hint">हर entry का एक unique code है, इसलिए दो बार भेजने पर भी server पर एक ही बार save होती है।</p>
      </Panel>
    </Page>
  );
}
