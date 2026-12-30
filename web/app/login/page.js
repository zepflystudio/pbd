'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { PasswordInput } from '@/components/ui';
import { post } from '@/lib/api';
import { getLang, setLang } from '@/lib/i18n';

export default function Login() {
  const router = useRouter();
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setErr(''); setBusy(true);
    try { await post('/api/auth/login', { username: u.trim(), password: p }); router.replace('/'); }
    catch (x) { setErr(navigator.onLine ? x.message : 'Internet नहीं है — login के लिए network चाहिए'); }
    finally { setBusy(false); }
  }
  return (
    <div className="loginpage">
      <div style={{ width: 'min(420px, 94vw)' }}>
        <form onSubmit={submit} className="panel mobile-form">
          <div className="ph"><span>PBD Construction — Login</span><span className="sp" /><button type="button" className="sm" onClick={() => setLang(getLang() === 'en' ? 'hi' : 'en')}>हिंदी / English</button></div>
          <div className="pb">
            {err && <div className="msg err">{err}</div>}
            <label className="f"><span>Username</span><input autoComplete="username" autoCapitalize="none" value={u} onChange={(e) => setU(e.target.value)} required /></label>
            <label className="f"><span>Password</span><PasswordInput autoComplete="current-password" value={p} onChange={(e) => setP(e.target.value)} required /></label>
            <button className="pri big" disabled={busy}>{busy ? 'रुकिए…' : 'Login करें'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
