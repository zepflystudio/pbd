'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { get, post } from '@/lib/api';
import { getLang, setLang } from '@/lib/i18n';
import { ROLE_LABEL } from '@/lib/format';

export default function Login() {
  const router = useRouter();
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState([]);
  useEffect(() => { get('/api/auth/demo').then((d) => setDemo(d.demo ? d.logins : [])).catch(() => {}); }, []);
  async function submit(e) {
    e.preventDefault();
    setErr(''); setBusy(true);
    try { await post('/api/auth/login', { username: u.trim(), password: p }); router.replace('/'); }
    catch (x) { setErr(navigator.onLine ? x.message : 'Internet नहीं है — login के लिए network चाहिए'); }
    finally { setBusy(false); }
  }
  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: '8vh' }}>
      <div style={{ width: 'min(420px, 94vw)' }}>
        <form onSubmit={submit} className="panel mobile-form">
          <div className="ph" style={{ background: '#23384d', color: '#fff' }}><span>PBD Construction — Login</span><span className="sp" /><button type="button" className="sm" onClick={() => setLang(getLang() === 'en' ? 'hi' : 'en')}>हिंदी / English</button></div>
          <div className="pb">
            {err && <div className="msg err">{err}</div>}
            <label className="f"><span>Username</span><input autoComplete="username" autoCapitalize="none" value={u} onChange={(e) => setU(e.target.value)} required /></label>
            <label className="f"><span>Password</span><input type="password" autoComplete="current-password" value={p} onChange={(e) => setP(e.target.value)} required /></label>
            <button className="pri big" disabled={busy}>{busy ? 'रुकिए…' : 'Login करें'}</button>
            <p className="hint" style={{ marginTop: 10 }}>Tapovan, Uttarakhand · GSTIN 05DIJPS9240G1ZY</p>
          </div>
        </form>
        {demo.length > 0 && (
          <div className="panel demo-logins">
            <div className="ph"><span>Demo login — टेस्ट के लिए</span></div>
            <div className="pb">
              <p className="hint" style={{ marginTop: 0 }}>किसी बटन पर दबाएँ — ID और Password अपने-आप भर जाएँगे, फिर Login करें।</p>
              <table className="t">
                <tbody>
                  {demo.map((d) => (
                    <tr key={d.username}>
                      <td style={{ width: 150 }}><button type="button" className="sm" style={{ width: '100%' }} onClick={() => { setU(d.username); setP(d.password); setErr(''); }}>{ROLE_LABEL[d.role] || d.role}</button></td>
                      <td>{d.name}<br /><small className="muted">{d.username} / {d.password}</small></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
