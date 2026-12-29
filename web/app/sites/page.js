'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Page, useApp } from '@/components/AppShell';
import { Panel, DataTable, Loading, Msg, useToast } from '@/components/ui';
import { useGet, SiteForm } from '@/components/fin';
import { dmy } from '@/lib/format';

const STATUS = { planning: 'Planning', running: 'चालू', on_hold: 'रुका', completed: 'पूरा' };

export default function SitesPage() {
  const { role, reloadMe } = useApp();
  const toast = useToast();
  const [rows, reload, err] = useGet('/api/sites?include_warehouse=1');
  const [edit, setEdit] = useState(null); // null | 'new' | site
  const owner = role === 'owner';
  const money = owner || role === 'accountant';
  return (
    <Page title="Sites (Projects)" right={owner && <button className="pri" onClick={() => setEdit('new')}>+ नई Site</button>}>
      <Msg kind="err">{err}</Msg>
      <Panel title="सभी Sites">
        {!rows ? <Loading /> : (
          <DataTable rows={rows} columns={[
            { key: 'code', label: 'Code' },
            { key: 'name', label: 'नाम', render: (r) => <Link href={`/site/?id=${r.id}`}>{r.name}</Link> },
            { key: 'status', label: 'Status', render: (r) => <span className={r.status === 'running' ? 'tag ok' : 'tag'}>{STATUS[r.status] || r.status}{r.is_warehouse ? ' · गोदाम' : ''}</span> },
            { key: 'client_name', label: 'Client' },
            ...(money ? [{ key: 'budget', label: 'Budget', money: true }, { key: 'contract_value', label: 'Contract', money: true }] : []),
            { key: 'start_date', label: 'शुरू', render: (r) => dmy(r.start_date) },
            { key: 'end_date', label: 'ख़त्म (plan)', render: (r) => dmy(r.end_date) },
            { key: 'gps', label: 'GPS घेरा', sort: false, render: (r) => (r.lat ? `${r.radius_m} m` : <span className="neg">नहीं</span>) },
            ...(owner ? [{ key: 'x', label: '', sort: false, render: (r) => <button className="sm" onClick={() => setEdit(r)}>बदलें</button> }] : []),
          ]} />
        )}
      </Panel>
      {edit && <SiteForm site={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); toast('Site save ✔'); reload(); reloadMe(); }} />}
    </Page>
  );
}
