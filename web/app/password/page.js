'use client';
import { useState } from 'react';
import { Page } from '@/components/AppShell';
import { Panel, Input, useToast } from '@/components/ui';
import { post } from '@/lib/api';

export default function ChangePassword() {
  const toast = useToast();
  const [f, setF] = useState({ old_password: '', new_password: '', again: '' });
  const [err, setErr] = useState('');
  async function submit(e) {
    e.preventDefault(); setErr('');
    if (f.new_password !== f.again) return setErr('दोनों नए password एक जैसे नहीं हैं');
    try { await post('/api/auth/change-password', { old_password: f.old_password, new_password: f.new_password }); toast('Password बदल गया'); setF({ old_password: '', new_password: '', again: '' }); }
    catch (x) { setErr(x.message); }
  }
  return (
    <Page title="Password बदलें (Password)">
      <Panel title="नया password" className="mobile-form">
        <form onSubmit={submit} style={{ maxWidth: 380 }}>
          {err && <div className="msg err">{err}</div>}
          <Input label="पुराना password" type="password" value={f.old_password} onChange={(e) => setF({ ...f, old_password: e.target.value })} required />
          <Input label="नया password" type="password" hint="कम से कम 8 अक्षर, अक्षर + नंबर दोनों" value={f.new_password} onChange={(e) => setF({ ...f, new_password: e.target.value })} required />
          <Input label="नया password दोबारा" type="password" value={f.again} onChange={(e) => setF({ ...f, again: e.target.value })} required />
          <button className="pri big">Save करें</button>
        </form>
      </Panel>
    </Page>
  );
}
