import { useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { ColorPick, ConfirmButton, Field, Select, toast } from './ui.jsx';
import { FeedBox } from './Calendar.jsx';
import { ACCENT_DEFAULT, FONTS, applyAccent, applyFont, getAccent, getClock, getFont, savePref, setClock as storeClock, getAmoledUnlocked, setAmoledUnlocked } from './util.js';

export default function SettingsPage({ user, onUser, theme, onTheme, onLogout, mail }) {
  const zones = useMemo(() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return ['UTC']; } }, []);
  const [tz, setTz] = useState(user.tz);
  const [font, setFont] = useState(getFont());
  const [accent, setAccent] = useState(getAccent());
  const [amoled, setAmoled] = useState(getAmoledUnlocked());
  const darkClicks = useRef({ n: 0, t: 0 });
  const clickTheme = (t) => {
    onTheme(t);
    if (t !== 'dark' || amoled) return;
    const c = darkClicks.current, now = Date.now();
    c.n = now - c.t < 1500 ? c.n + 1 : 1; c.t = now;
    if (c.n >= 7 && c.n < 10) toast(`${10 - c.n} more…`);
    if (c.n >= 10) { setAmoled(true); setAmoledUnlocked(true); savePref({ amoled: true }); onTheme('amoled'); toast('AMOLED theme unlocked'); }
  };
  const [clock, setClock] = useState(getClock());
  const [pw, setPw] = useState({ current: '', next: '' });
  const [pwErr, setPwErr] = useState('');
  const [delPw, setDelPw] = useState('');
  const [delErr, setDelErr] = useState('');
  const [em, setEm] = useState(null); // null = closed; { email, password, sent, code }
  const [emErr, setEmErr] = useState('');
  const [emBusy, setEmBusy] = useState(false);

  async function saveTz() {
    try { const r = await api.patch('/api/auth/settings', { tz }); onUser(r.user); toast('Timezone saved'); } catch (e) { toast(e.message); }
  }
  async function changePw(e) {
    e.preventDefault(); setPwErr('');
    try { await api.post('/api/auth/password', pw); setPw({ current: '', next: '' }); toast('Password changed'); } catch (err) { setPwErr(err.message); }
  }
  async function deleteAccount() {
    setDelErr('');
    try { await api.del('/api/auth/account', { password: delPw }); location.hash = ''; onUser(null); } catch (e) { setDelErr(e.message); }
  }
  async function sendCode(e) {
    e.preventDefault(); setEmErr(''); setEmBusy(true);
    try { await api.post('/api/auth/email/request', { email: em.email, password: em.password }); setEm({ ...em, sent: true, password: '' }); } catch (err) { setEmErr(err.message); }
    setEmBusy(false);
  }
  async function confirmCode(e) {
    e.preventDefault(); setEmErr(''); setEmBusy(true);
    try { const r = await api.post('/api/auth/email/confirm', { code: em.code }); onUser({ ...user, email: r.user.email }); setEm(null); toast('Email changed'); } catch (err) { setEmErr(err.message); }
    setEmBusy(false);
  }

  return (
    <div className="page narrow">
      <div className="page-head"><h1>Settings</h1></div>

      <div className="section card">
        <h2>Appearance</h2>
        <div className="seg" style={{ marginTop: 16 }}>
          {['system', 'light', 'dark', ...(amoled ? ['amoled'] : [])].map((t) => <button key={t} className={theme === t ? 'on' : ''} onClick={() => clickTheme(t)}>{t === 'amoled' ? 'AMOLED' : t[0].toUpperCase() + t.slice(1)}</button>)}
        </div>
        <div style={{ marginTop: 22 }}>
          <Field label="Accent color">
            <ColorPick colors={[ACCENT_DEFAULT, '#d98a2b', '#6aa84f', '#4fa095', '#5b9bd1', '#7b8cde', '#9a7bc4', '#d1608f']} value={accent || ACCENT_DEFAULT}
              onChange={(c) => { const v = c === ACCENT_DEFAULT ? '' : c; setAccent(v); applyAccent(v); savePref({ accent: v }); }} />
          </Field>
        </div>
        <div className="row" style={{ marginTop: 22 }}>
          <Field label="Font">
            <Select value={font} onChange={(v) => { setFont(v); applyFont(v); savePref({ font: v }); }} options={FONTS} />
          </Field>
          <Field label="Clock">
            <Select value={clock} onChange={(v) => { setClock(v); storeClock(v); savePref({ clock: v }); }} options={[{ id: 'auto', label: 'Browser default' }, { id: '12', label: '12-hour (3:30 PM)' }, { id: '24', label: '24-hour (15:30)' }]} />
          </Field>
        </div>
      </div>

      <div className="section card">
        <h2>Account</h2>
        <div className="acct-email">
          <span className="selectable">{user.email}</span>
          {!em && <button className="btn sm" onClick={() => { setEm({ email: '', password: '', sent: false, code: '' }); setEmErr(''); }}>Change email</button>}
        </div>
        {em && !em.sent && (
          <form className="acct-sub" onSubmit={sendCode}>
            <Field label="New email"><input className="input" type="email" required autoFocus value={em.email} onChange={(e) => setEm({ ...em, email: e.target.value })} /></Field>
            <Field label="Your password"><input className="input" type="password" autoComplete="current-password" required value={em.password} onChange={(e) => setEm({ ...em, password: e.target.value })} /></Field>
            <div className="error">{emErr}</div>
            <div style={{ display: 'flex', gap: 8 }}><button className="btn sm primary" disabled={emBusy}>{emBusy ? 'Sending…' : 'Send me a code'}</button><button type="button" className="btn sm ghost" onClick={() => setEm(null)}>Cancel</button></div>
          </form>
        )}
        {em && em.sent && (
          <form className="acct-sub" onSubmit={confirmCode}>
            <p className="muted small" style={{ marginTop: 0 }}>{mail === false ? 'Email is not set up on this server, so the code was printed in the server console.' : <>If <b>{em.email}</b> can be used, we sent a 6-digit code to it. It works for 15 minutes.</>}</p>
            <Field label="6-digit code"><input className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required autoFocus value={em.code} onChange={(e) => setEm({ ...em, code: e.target.value.replace(/\D/g, '') })} /></Field>
            <div className="error">{emErr}</div>
            <div style={{ display: 'flex', gap: 8 }}><button className="btn sm primary" disabled={emBusy || em.code.length !== 6}>Confirm</button><button type="button" className="btn sm ghost" onClick={() => setEm(null)}>Cancel</button></div>
          </form>
        )}
        <Field label="Timezone (used for calendar sync)">
          <div style={{ display: 'flex', gap: 12 }}>
            <Select search style={{ flex: 1 }} value={tz} onChange={setTz} options={(zones.includes(tz) ? zones : [tz, ...zones]).map((z) => ({ id: z, label: z }))} aria-label="Timezone" />
            <button className="btn sm" onClick={saveTz} disabled={tz === user.tz}>Save</button>
          </div>
        </Field>

        <h3 className="sub-h">Change password</h3>
        <form onSubmit={changePw}>
          <Field label="Current password"><input className="input" type="password" autoComplete="current-password" required value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
          <Field label="New password (5+ characters)"><input className="input" type="password" autoComplete="new-password" required minLength={5} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
          <div className="error">{pwErr}</div>
          <button className="btn">Update password</button>
          <p className="muted small">Other signed-in devices are signed out when you change it.</p>
        </form>

        <h3 className="sub-h">Delete account</h3>
        <p className="muted small" style={{ marginTop: 0 }}>Permanently removes your account, projects, notes and events.</p>
        <Field label="Confirm with your password"><input className="input" type="password" autoComplete="current-password" value={delPw} onChange={(e) => setDelPw(e.target.value)} /></Field>
        <div className="error">{delErr}</div>
        {delPw && <ConfirmButton label="Delete my account" confirmLabel="This can't be undone. Confirm?" className="btn danger" onConfirm={deleteAccount} />}

        <div className="sub-h-line" />
        <button className="btn" onClick={onLogout}>Sign out</button>
      </div>

      <div className="section card">
        <h2>Calendar link</h2>
        <p className="muted">Your private feed for Google Calendar, Apple Calendar and others.</p>
        <FeedBox />
      </div>

      <div className="social">
        <a href="https://github.com/luckycdev/Kanso" target="_blank" rel="noopener noreferrer" aria-label="Kanso on GitHub" title="GitHub">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.76 2.69 1.25 3.35.96.1-.74.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.18-3.09-.12-.29-.51-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.62 1.59.23 2.76.11 3.05.74.81 1.18 1.83 1.18 3.09 0 4.42-2.69 5.39-5.25 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" /></svg>
        </a>
        <a href="https://discord.gg/ypvFWCcsR7" target="_blank" rel="noopener noreferrer" aria-label="Support chat on Discord" title="Support chat on Discord">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.32 4.37A19.8 19.8 0 0 0 15.43 2.9a.07.07 0 0 0-.08.04c-.21.38-.45.87-.61 1.26a18.3 18.3 0 0 0-5.49 0 12.6 12.6 0 0 0-.62-1.26.08.08 0 0 0-.08-.04 19.7 19.7 0 0 0-4.89 1.47.07.07 0 0 0-.03.03C.53 9.05-.32 13.6.1 18.1a.08.08 0 0 0 .03.06 19.9 19.9 0 0 0 6 3.03.08.08 0 0 0 .08-.03c.46-.63.87-1.3 1.22-2a.08.08 0 0 0-.04-.1 13 13 0 0 1-1.87-.9.08.08 0 0 1 0-.13c.13-.09.25-.19.37-.29a.07.07 0 0 1 .08-.01c3.93 1.8 8.18 1.8 12.07 0a.07.07 0 0 1 .08.01c.12.1.24.2.37.29a.08.08 0 0 1 0 .13c-.6.35-1.22.65-1.87.9a.08.08 0 0 0-.04.1c.36.7.77 1.37 1.22 2a.08.08 0 0 0 .08.03 19.8 19.8 0 0 0 6-3.03.08.08 0 0 0 .03-.06c.5-5.2-.84-9.72-3.55-13.7a.06.06 0 0 0-.03-.03zM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42s.96-2.42 2.16-2.42c1.21 0 2.18 1.09 2.16 2.42 0 1.34-.96 2.42-2.16 2.42zm7.97 0c-1.18 0-2.16-1.08-2.16-2.42s.96-2.42 2.16-2.42c1.21 0 2.18 1.09 2.16 2.42 0 1.34-.95 2.42-2.16 2.42z" /></svg>
        </a>
      </div>
    </div>
  );
}
