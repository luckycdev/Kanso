import { useState } from 'react';
import { api } from './api.js';

export default function Auth({ signupOpen, onAuthed, resetToken }) {
  const [mode, setMode] = useState(resetToken ? 'reset' : 'login'); // login | signup | forgot | reset
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const switchTo = (m) => { setMode(m); setError(''); setInfo(''); };

  async function submit(e) {
    e.preventDefault();
    setError(''); setInfo(''); setBusy(true);
    try {
      if (mode === 'forgot') {
        await api.post('/api/auth/forgot', { email });
        setInfo('If that email has an account, a reset link is on its way. It works for an hour.');
      } else if (mode === 'reset') {
        await api.post('/api/auth/reset', { token: resetToken, password });
        history.replaceState(null, '', '#/');
        setPassword(''); setMode('login'); setInfo('Password changed. Sign in with your new one.');
      } else {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const r = await api.post(mode === 'login' ? '/api/auth/login' : '/api/auth/signup', mode === 'login' ? { email, password } : { email, password, tz });
        onAuthed(r.user);
      }
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <div className="auth">
      <form className="auth-box" onSubmit={submit}>
        <div className="brand">Kan<span className="brand-dot" aria-hidden="true" />so</div>
        <div className="tag">{mode === 'forgot' ? 'Reset your password' : mode === 'reset' ? 'Choose a new password' : 'Plan less. Do more.'}</div>
        {mode !== 'reset' && (
          <div className="field"><label htmlFor="em">Email</label>
            <input id="em" className="input" type="email" autoComplete="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        )}
        {mode !== 'forgot' && (
          <div className="field"><label htmlFor="pw">{mode === 'reset' ? 'New password (5+ characters)' : `Password${mode === 'signup' ? ' (5+ characters)' : ''}`}</label>
            <input id="pw" className="input" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required autoFocus={mode === 'reset'} minLength={mode === 'login' ? 1 : 5} value={password} onChange={(e) => setPassword(e.target.value)} /></div>
        )}
        <div className="error" role="alert">{error}</div>
        {info && <div className="auth-info" role="status">{info}</div>}
        <button className="btn primary" disabled={busy}>{mode === 'login' ? 'Sign in' : mode === 'signup' ? 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Change password'}</button>
        {mode === 'login' && <div className="auth-switch" style={{ marginTop: 18 }}><button type="button" onClick={() => switchTo('forgot')}>Forgot password?</button></div>}
        {(mode === 'forgot' || mode === 'reset') && <div className="auth-switch" style={{ marginTop: 18 }}><button type="button" onClick={() => { if (mode === 'reset') history.replaceState(null, '', '#/'); switchTo('login'); }}>Back to sign in</button></div>}
        {signupOpen && (mode === 'login' || mode === 'signup') && (
          <div className="auth-switch">
            {mode === 'login' ? <>New here? <button type="button" onClick={() => switchTo('signup')}>Create an account</button></>
              : <>Have an account? <button type="button" onClick={() => switchTo('login')}>Sign in</button></>}
          </div>
        )}
      </form>
    </div>
  );
}
