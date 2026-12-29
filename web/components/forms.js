'use client';
// Shared small forms used by several pages.
import { useState } from 'react';
import { Modal, Input, Select, NumInput, useToast, Msg } from './ui';
import { post } from '@/lib/api';
import { EMP_TYPE } from '@/lib/format';

export function AddWorker({ site, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ name: '', phone: '', type: 'beldar', dihadi_rate: '' });
  const [err, setErr] = useState('');
  async function submit() {
    setErr('');
    try { await post('/api/labour/employees', { ...f, dihadi_rate: Number(f.dihadi_rate), default_site_id: site, phone: f.phone || null }); toast('लेबर जुड़ गया'); onSaved(); }
    catch (e) { setErr(e.message); }
  }
  return (
    <Modal title="नया लेबर जोड़ें" onClose={onClose} footer={<><button onClick={onClose}>रद्द</button><button className="pri" onClick={submit}>Save</button></>}>
      <div className="mobile-form">
        <Msg kind="err">{err}</Msg>
        <Input label="नाम" req value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Select label="काम (Type)" req value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} placeholder={null} options={['mistri', 'beldar', 'helper', 'operator', 'driver', 'chowkidar'].map((t) => [t, EMP_TYPE[t]])} />
        <NumInput label="दिहाड़ी (₹ प्रति दिन)" req value={f.dihadi_rate} onChange={(e) => setF({ ...f, dihadi_rate: e.target.value })} />
        <Input label="Mobile (optional)" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
      </div>
    </Modal>
  );
}

