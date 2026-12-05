import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { Modal, Field, Select, ConfirmButton, TimeField, ColorPick, copyText, toast } from './ui.jsx';
import { openMenu } from './ContextMenu.jsx';
import {
  addDays, addMonths, dow, outlookCalendarUrl, eventIcs, fmtDayHead, fmtMonth, fmtTime, fmtWeekdayShort, go, googleCalendarUrl, describeRecurrence,
  isoWeek, monthStart, occursOn, parseD, todayStr, weekStart,
} from './util.js';

const REPEAT = [
  { id: 'none', label: 'Does not repeat' }, { id: 'daily', label: 'Daily' }, { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' }, { id: 'yearly', label: 'Yearly' },
];
const UNIT = { daily: 'day(s)', weekly: 'week(s)', monthly: 'month(s)', yearly: 'year(s)' };
const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export default function CalendarPage({ user }) {
  const [view, setView] = useState(() => { try { return localStorage.getItem('kanso-cal-view') || 'week'; } catch { return 'week'; } });
  const [anchor, setAnchor] = useState(todayStr());
  const [data, setData] = useState({ events: [], completions: [] });
  const [someday, setSomeday] = useState([]);
  const [modal, setModal] = useState(null); // { event?, date? }
  const [sync, setSync] = useState(false);
  const [dragOver, setDragOver] = useState(null);
  const [calendars, setCalendars] = useState([]);
  const [calsOpen, setCalsOpen] = useState(false);
  const [hidden, setHidden] = useState(() => { try { return new Set(JSON.parse(localStorage.getItem('kanso-cal-hidden') || '[]')); } catch { return new Set(); } });
  const [activeCal, setActiveCal] = useState(() => { try { return Number(localStorage.getItem('kanso-cal-active')) || null; } catch { return null; } });
  useEffect(() => { api.get('/api/calendars').then(setCalendars).catch(() => {}); }, []);
  // never leave every calendar hidden (also repairs old saved settings)
  useEffect(() => { if (calendars.length && calendars.every((c) => hidden.has(c.id))) setHidden(new Set()); }, [calendars, hidden]);
  useEffect(() => { try { localStorage.setItem('kanso-cal-hidden', JSON.stringify([...hidden])); } catch { /* ignore */ } }, [hidden]);
  useEffect(() => { try { if (activeCal) localStorage.setItem('kanso-cal-active', String(activeCal)); } catch { /* ignore */ } }, [activeCal]);
  const calColors = useMemo(() => (calendars.length > 1 ? Object.fromEntries(calendars.map((c) => [c.id, c.color])) : null), [calendars]);
  const newCalId = calendars.find((c) => c.id === activeCal)?.id || calendars[0]?.id;

  const range = useMemo(() => {
    if (view === 'week') { const s = weekStart(anchor); return { from: s, to: addDays(s, 6) }; }
    const s = weekStart(monthStart(anchor)); return { from: s, to: addDays(s, 41) };
  }, [view, anchor]);

  const load = useCallback(() => {
    api.get(`/api/events?from=${range.from}&to=${range.to}`).then(setData).catch((e) => toast(e.message));
    api.get('/api/events/someday').then(setSomeday).catch(() => {});
  }, [range]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { try { localStorage.setItem('kanso-cal-view', view); } catch { /* ignore */ } }, [view]);

  const done = useMemo(() => new Set(data.completions.map((c) => `${c.event_id}|${c.date}`)), [data.completions]);
  const days = useMemo(() => Array.from({ length: view === 'week' ? 7 : 42 }, (_, i) => addDays(range.from, i)), [range, view]);
  const byDay = useMemo(() => {
    const m = {};
    for (const d of days) m[d] = data.events.filter((e) => !hidden.has(e.calendar_id) && occursOn(e, d)).sort((a, b) => (a.sort_order - b.sort_order) || a.id - b.id);
    return m;
  }, [days, data.events, hidden]);
  const areas = useMemo(() => [0, 1, 2].map((a) => someday.filter((e) => (e.someday_area || 0) === a && !hidden.has(e.calendar_id))), [someday, hidden]);

  async function toggle(e, date) {
    if (e.someday) {
      const next = !e.done;
      setSomeday((l) => l.map((x) => (x.id === e.id ? { ...x, done: next ? 1 : 0 } : x)));
      try { await api.post(`/api/events/${e.id}/complete`, { date: e.start_date, done: next }); } catch (err) { toast(err.message); load(); }
      return;
    }
    const isDone = done.has(`${e.id}|${date}`);
    setData((d) => ({ ...d, completions: isDone ? d.completions.filter((c) => !(c.event_id === e.id && c.date === date)) : [...d.completions, { event_id: e.id, date }] }));
    try { await api.post(`/api/events/${e.id}/complete`, { date, done: !isDone }); } catch (err) { toast(err.message); load(); }
  }
  const add = async (target, title) => {
    const cal = newCalId ? { calendar_id: newCalId } : {};
    const sd = target.startsWith('someday');
    // Show it straight away so the line never blinks out while the server answers.
    const temp = { id: -Date.now(), title, start_date: sd ? todayStr() : target, start_time: null, end_time: null, rec_freq: 'none', rec_interval: 1, rec_days: '', someday: sd ? 1 : 0, someday_area: sd ? Number(target.split(':')[1]) || 0 : 0, calendar_id: newCalId, starred: 0, sort_order: 1e12, done: 0 };
    if (sd) setSomeday((l) => [...l, temp]); else setData((d) => ({ ...d, events: [...d.events, temp] }));
    try {
      await api.post('/api/events', sd ? { title, start_date: todayStr(), someday: true, someday_area: temp.someday_area, ...cal } : { title, start_date: target, ...cal });
    } catch (e) { toast(e.message); }
    load();
  };
  const star = async (e) => {
    if (e.id < 0) return;
    const v = e.starred ? 0 : 1;
    setData((d) => ({ ...d, events: d.events.map((x) => (x.id === e.id ? { ...x, starred: v } : x)) })); setSomeday((l) => l.map((x) => (x.id === e.id ? { ...x, starred: v } : x)));
    try { await api.patch(`/api/events/${e.id}`, { starred: v }); } catch (err) { toast(err.message); load(); }
  };
  const setHl = async (e, c) => {
    setData((d) => ({ ...d, events: d.events.map((x) => (x.id === e.id ? { ...x, hl: c } : x)) })); setSomeday((l) => l.map((x) => (x.id === e.id ? { ...x, hl: c } : x)));
    try { await api.patch(`/api/events/${e.id}`, { hl: c }); } catch (err) { toast(err.message); load(); }
  };
  const remove = async (e) => { try { await api.del(`/api/events/${e.id}`); load(); } catch (err) { toast(err.message); } };
  const rename = async (e, title) => {
    try { await api.patch(`/api/events/${e.id}`, { title }); load(); } catch (err) { toast(err.message); load(); }
  };
  async function dropOn(target, raw, order) { // target: a date string or 'someday:N'; order: new sort_order (or null = just move)
    setDragOver(null);
    let p; try { p = JSON.parse(raw); } catch { return; }
    if (!p || !p.id || p.id < 0) return;
    if (p.from === target && order == null) return;
    if (p.rec && p.from !== target) { toast('Repeating events stay on their schedule. Open it to change the dates.'); return; }
    const body = {};
    if (p.from !== target && !p.rec) Object.assign(body, target.startsWith('someday') ? { someday: true, someday_area: Number(target.split(':')[1]) || 0, start_date: todayStr() } : { someday: false, start_date: target });
    if (order != null) body.sort_order = order;
    if (!Object.keys(body).length) return;
    // Move it on screen first, then let the server confirm.
    const upd = (x) => (x.id === p.id ? { ...x, ...body, ...(body.someday === true ? { someday: 1 } : body.someday === false ? { someday: 0 } : {}) } : x);
    setData((d) => ({ ...d, events: d.events.map(upd) })); setSomeday((l) => l.map(upd));
    try { await api.patch(`/api/events/${p.id}`, body); } catch (e) { toast(e.message); }
    load();
  }

  const step = (dir) => setAnchor(view === 'week' ? addDays(anchor, 7 * dir) : addMonths(anchor, dir));
  const today = todayStr();
  const ref = view === 'week' ? range.from : anchor;
  const colProps = { done, onToggle: toggle, onOpen: (e, d) => setModal({ event: e, date: d }), onAdd: add, onRename: rename, onDelete: remove, onStar: star, onColor: setHl, onDropOn: dropOn, dragOver, setDragOver, today, calColors };

  return (
    <div className="page wide">
      <div className="tw-top">
        <div className="tw-title">{fmtMonth(ref)}{view === 'week' && <span>W{isoWeek(range.from)}</span>}</div>
        <div className="spacer" />
        <button className="tw-pill" onClick={() => setAnchor(todayStr())}>Today</button>
        <button className="tw-pill" onClick={() => setView(view === 'week' ? 'month' : 'week')}>{view === 'week' ? 'Month' : 'Week'}</button>
        <button className="tw-pill" onClick={() => setCalsOpen(true)}>Calendars</button>
        <button className="tw-pill" onClick={() => setSync(true)}>Sync</button>
        <button className="tw-round" onClick={() => setModal({ date: today })} aria-label="New event" title="New event with details">+</button>
        <button className="tw-round" onClick={() => step(-1)} aria-label="Previous">‹</button>
        <button className="tw-round" onClick={() => step(1)} aria-label="Next">›</button>
      </div>

      {view === 'week' ? (
        <>
          <div className="tw-grid">
            {days.slice(0, 5).map((d) => <DayColumn key={d} date={d} items={byDay[d]} lines={11} {...colProps} />)}
            <div className="tw-col-stack">
              {days.slice(5).map((d) => <DayColumn key={d} date={d} items={byDay[d]} lines={5} {...colProps} />)}
            </div>
          </div>
          <div className="tw-someday">
            <div className="tw-someday-title">Someday</div>
            <div className="tw-someday-grid">
              {areas.map((items, i) => <DayColumn key={i} date={`someday:${i}`} items={items} lines={6} {...colProps} />)}
            </div>
          </div>
        </>
      ) : (
        <div className="month">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((n) => <div key={n} className="mh">{n}</div>)}
          {days.map((d) => (
            <div key={d} className={'mday' + (d === today ? ' today' : '') + (d.slice(0, 7) !== anchor.slice(0, 7) ? ' other' : '')} onClick={() => setModal({ date: d })} onContextMenu={(ev) => openMenu(ev, [{ label: 'New event on this day…', onClick: () => setModal({ date: d }) }])}>
              <span className="n">{parseD(d).getUTCDate()}</span>
              {byDay[d].slice(0, 4).map((e) => (
                <div key={e.id} className={'mev' + (done.has(`${e.id}|${d}`) ? ' done' : '')} onClick={(ev) => { ev.stopPropagation(); setModal({ event: e, date: d }); }}>
                  {e.starred ? <span className="mstar">★ </span> : null}{e.start_time && <span className="muted">{fmtTime(e.start_time)}{e.end_time ? `–${fmtTime(e.end_time)}` : ''} </span>}{e.title}
                </div>
              ))}
              {byDay[d].length > 4 && <div className="mev muted">+{byDay[d].length - 4} more</div>}
            </div>
          ))}
        </div>
      )}

      {modal && <EventModal event={modal.event} date={modal.date} user={user} calendars={calendars} defaultCal={newCalId} onClose={() => setModal(null)} onChanged={() => { setModal(null); load(); }} />}
      {sync && <SyncModal calendars={calendars} onClose={() => setSync(false)} onChanged={setCalendars} />}
      {calsOpen && <CalendarsModal calendars={calendars} setCalendars={setCalendars} hidden={hidden} setHidden={setHidden} activeId={newCalId} setActive={setActiveCal} onClose={() => { setCalsOpen(false); load(); }} />}
    </div>
  );
}

/* One day (or the Someday list): a header, then ruled lines you can type on. */
function DayColumn({ date, items, lines, done, onToggle, onOpen, onAdd, onRename, onDelete, onStar, onColor, onDropOn, dragOver, setDragOver, today, calColors }) {
  const isSomeday = date.startsWith('someday');
  const colRef = useRef(null);
  const [ins, setIns] = useState(null); // where a dragged line would land (index among items)
  const fillers = Math.max(0, lines - items.length - 1);
  const add = async (text, refocus) => {
    await onAdd(date, text);
    if (refocus) requestAnimationFrame(() => colRef.current && colRef.current.querySelector('.tw-new')?.focus());
  };
  // Only the first empty line is typeable. Clicking any empty line below saves what you typed and moves you to the next free one.
  const toFree = (e) => {
    e.preventDefault();
    const inp = colRef.current && colRef.current.querySelector('.tw-new');
    if (!inp) return;
    if (document.activeElement === inp && inp.value.trim()) inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    else inp.focus();
  };
  const overAt = (e) => {
    const el = e.target.closest && e.target.closest('[data-idx]');
    if (!el) return items.length;
    const r = el.getBoundingClientRect();
    return Number(el.dataset.idx) + (e.clientY > r.top + r.height / 2 ? 1 : 0);
  };
  const drop = (e) => {
    e.preventDefault();
    const raw = e.dataTransfer.getData('text/plain'); let p = null; try { p = JSON.parse(raw); } catch { /* not ours */ }
    const at = ins ?? items.length; setIns(null);
    if (!p) return;
    const k = items.findIndex((x) => x.id === p.id);
    const rest = items.filter((x) => x.id !== p.id), i = k >= 0 && k < at ? at - 1 : at;
    const prev = rest[i - 1], next = rest[i];
    const order = prev && next ? (prev.sort_order + next.sort_order) / 2 : prev ? prev.sort_order + 1 : next ? next.sort_order - 1 : 1;
    onDropOn(date, raw, order);
  };
  return (
    <section ref={colRef}
      className={'tw-col' + (date === today ? ' today' : '') + (dragOver === date ? ' over' : '')}
      onDragOver={(e) => { e.preventDefault(); if (dragOver !== date) setDragOver(date); const at = overAt(e); if (at !== ins) setIns(at); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) { setDragOver(null); setIns(null); } }}
      onDragEnd={() => setIns(null)}
      onDrop={drop}
      onContextMenu={(e) => { if (!e.target.closest('.tw-line.has')) openMenu(e, [isSomeday ? { label: 'New Someday item', onClick: () => colRef.current?.querySelector('.tw-new')?.focus() } : { label: 'New event on this day…', onClick: () => onOpen(null, date) }]); }}
    >
      {isSomeday
        ? <div className="tw-head tw-head-empty" />
        : <div className="tw-head"><b>{fmtDayHead(date)}</b><span>{date === today ? 'Today' : fmtWeekdayShort(date)}</span></div>}
      {items.map((e, i) => (
        <Line key={e.id} idx={i} mark={dragOver === date && ins === i ? 'before' : dragOver === date && ins === items.length && i === items.length - 1 ? 'after' : ''}
          e={e} date={date} isDone={isSomeday ? !!e.done : done.has(`${e.id}|${date}`)}
          calColor={calColors && calColors[e.calendar_id]} onToggle={() => onToggle(e, date)} onOpen={() => onOpen(e, isSomeday ? e.start_date : date)} onRename={(t) => onRename(e, t)} onDelete={() => onDelete(e)} onStar={() => onStar(e)} onColor={(c) => onColor(e, c)} />
      ))}
      <NewLine label={isSomeday ? 'Add to Someday' : `Add to ${date}`} onAdd={add} />
      {Array.from({ length: fillers }, (_, i) => <div key={i} className="tw-line" onMouseDown={toFree} />)}
    </section>
  );
}

function NewLine({ label, onAdd }) {
  const [draft, setDraft] = useState('');
  const commit = (refocus) => { const t = draft.trim(); if (!t) return; setDraft(''); onAdd(t, refocus); };
  return (
    <div className="tw-line">
      <input className="tw-text tw-new" value={draft} maxLength={200} aria-label={label}
        onChange={(e) => setDraft(e.target.value)} onBlur={() => commit(false)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (draft.trim()) commit(true); } if (e.key === 'Escape') { setDraft(''); e.currentTarget.blur(); } }} />
    </div>
  );
}

/* The browser's drag picture is a copy of the line as it looks right now, which would include the ⋯
   button and its backing box. Use a clean copy without it instead. */
function dragPicture(ev) {
  const el = ev.currentTarget;
  if (!ev.dataTransfer?.setDragImage) return;
  const r = el.getBoundingClientRect();
  const ghost = el.cloneNode(true);
  ghost.querySelectorAll('.tw-more').forEach((b) => b.remove());
  ghost.querySelectorAll('.tw-star:not(.on)').forEach((b) => b.remove());
  ghost.classList.add('drag-ghost');
  Object.assign(ghost.style, { position: 'fixed', top: '-1000px', left: '0px', width: `${r.width}px`, pointerEvents: 'none' });
  el.parentNode.appendChild(ghost);
  ev.dataTransfer.setDragImage(ghost, ev.clientX - r.left, ev.clientY - r.top);
  setTimeout(() => ghost.remove(), 0);
}

function Line({ e, idx, mark, date, isDone, calColor, onToggle, onOpen, onRename, onDelete, onStar, onColor }) {
  const inp = useRef(null);
  const [text, setText] = useState(e.title);
  useEffect(() => setText(e.title), [e.title]);
  const recurring = e.rec_freq !== 'none';
  const commit = () => { const t = text.trim(); if (!t) setText(e.title); else if (t !== e.title) onRename(t); };
  return (
    <div className={'tw-line has' + (isDone ? ' done' : '') + (mark ? ' ins-' + mark : '')} data-idx={idx}
      onContextMenu={(ev) => openMenu(ev, [
        { label: 'Edit…', onClick: onOpen }, { label: e.starred ? 'Remove star' : 'Star', onClick: onStar }, { label: isDone ? 'Mark as not done' : 'Mark as done', onClick: onToggle },
        { label: 'Highlight', items: [{ label: 'None', onClick: () => onColor(null), disabled: !e.hl }, 'sep', ...HL_COLORS.map((c) => ({ label: HL_NAMES[c], onClick: () => onColor(c), disabled: e.hl === c }))] },
        'sep', { label: recurring ? 'Delete whole series' : 'Delete', danger: true, confirm: true, onClick: onDelete },
      ])}
      onDoubleClick={(ev) => { if (!ev.target.closest('input,button')) onOpen(); }}
      onClick={(ev) => { if (ev.target === ev.currentTarget || ev.target.classList.contains('tw-hl') || ev.target.classList.contains('tw-fill')) inp.current?.focus(); }}
      draggable
      onDragStart={(ev) => { dragPicture(ev); ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', JSON.stringify({ id: e.id, rec: recurring, from: e.someday ? `someday:${e.someday_area || 0}` : date })); }}>
      <button type="button" className="tw-check" onClick={onToggle} aria-label={isDone ? 'Mark as not done' : 'Mark as done'} />
      {calColor && <span className="tw-cal" style={{ background: calColor }} />}
      {e.start_time && <span className="tw-time" title="Edit details" onClick={onOpen}>{fmtTime(e.start_time)}{e.end_time ? `–${fmtTime(e.end_time)}` : ''}</span>}
      {(() => {
        const field = <input ref={inp} className="tw-text" size={1} value={text} maxLength={200} onChange={(ev) => setText(ev.target.value)} onBlur={commit}
          onKeyDown={(ev) => { if (ev.key === 'Enter') ev.currentTarget.blur(); if (ev.key === 'Escape') { setText(e.title); ev.currentTarget.blur(); } }} />;
        return e.hl
          ? <><span className="tw-hl" style={{ '--hl': e.hl }}><span className="tw-sizer" aria-hidden="true">{text || ' '}</span>{field}</span><span className="tw-fill" /></>
          : field;
      })()}
      {recurring && <span className="tw-rec" title={describeRecurrence(e)}>↻</span>}
      <button type="button" className={'tw-star' + (e.starred ? ' on' : '')} onClick={onStar} aria-label={e.starred ? 'Remove star' : 'Star'} title={e.starred ? 'Remove star' : 'Star'}>{e.starred ? '★' : '☆'}</button>
      <button type="button" className="tw-more" onClick={onOpen} aria-label="Edit details" title="Edit details">⋯</button>
    </div>
  );
}

export const HL_COLORS = ['#d9b32b', '#d98a2b', '#d9573f', '#d1608f', '#9a7bc4', '#5b9bd1', '#4fa095', '#6aa84f'];
const HL_NAMES = { '#d9b32b': 'Yellow', '#d98a2b': 'Orange', '#d9573f': 'Red', '#d1608f': 'Pink', '#9a7bc4': 'Purple', '#5b9bd1': 'Blue', '#4fa095': 'Teal', '#6aa84f': 'Green' };

/* ======================= event editor ======================= */
function EventModal({ event, date, user, calendars, defaultCal, onClose, onChanged }) {
  const [f, setF] = useState(() => ({
    calendar_id: event?.calendar_id || defaultCal || null,
    title: event?.title || '', notes: event?.notes || '', start_date: event?.start_date || date,
    start_time: event?.start_time || '', end_time: event?.end_time || '',
    rec_freq: event?.rec_freq || 'none', rec_interval: event?.rec_interval || 1,
    rec_days: event?.rec_days ? event.rec_days.split(',').map(Number) : [],
    rec_until: event?.rec_until || '', hl: event?.hl || null,
    link: event?.link_type && event.link_id ? { type: event.link_type, id: event.link_id, label: event.link_label, title: event.link_title, project: event.link_project } : null,
  }));
  const [error, setError] = useState('');
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  const body = () => {
    let days = [...f.rec_days];
    if (f.rec_freq === 'weekly' && days.length && !days.includes(dow(f.start_date))) days.push(dow(f.start_date));
    days = [...new Set(days)].sort();
    return {
      title: f.title, notes: f.notes, start_date: f.start_date, ...(f.calendar_id ? { calendar_id: Number(f.calendar_id) } : {}),
      start_time: f.start_time || null, end_time: f.start_time && f.end_time ? f.end_time : null,
      rec_freq: f.rec_freq, rec_interval: Number(f.rec_interval) || 1,
      rec_days: f.rec_freq === 'weekly' ? days.join(',') : '', rec_until: f.rec_freq !== 'none' && f.rec_until ? f.rec_until : null,
      link_type: f.link ? f.link.type : null, link_id: f.link ? f.link.id : null, hl: f.hl || null,
    };
  };
  async function save(e) {
    e.preventDefault(); setError('');
    try {
      if (event) await api.patch(`/api/events/${event.id}`, body()); else await api.post('/api/events', body());
      onChanged();
    } catch (err) { setError(err.message); }
  }
  const gUrl = () => googleCalendarUrl({ ...body(), link_label: f.link?.label, link_title: f.link?.title }, user.tz);

  return (
    <Modal onClose={onClose}>
      <form onSubmit={save}>
        <input className="title-input" autoFocus={!event} required maxLength={200} placeholder="Event title" value={f.title} onChange={(e) => set('title', e.target.value)} />
        <div className="row">
          <Field label="Date"><input className="input" type="date" required value={f.start_date} onChange={(e) => set('start_date', e.target.value)} /></Field>
          <Field label="Start"><TimeField value={f.start_time} onChange={(v) => set('start_time', v)} /></Field>
          <Field label="End"><TimeField disabled={!f.start_time} value={f.end_time} onChange={(v) => set('end_time', v)} /></Field>
        </div>
        {calendars.length > 1 && (
          <Field label="Calendar"><Select value={f.calendar_id || ''} onChange={(v) => set('calendar_id', Number(v))} options={calendars.map((c) => ({ id: c.id, label: c.name }))} /></Field>
        )}
        <Field label="Repeat"><Select value={f.rec_freq} onChange={(v) => set('rec_freq', v)} options={REPEAT} /></Field>
        {f.rec_freq !== 'none' && (
          <>
            <div className="row">
              <Field label={`Every (${UNIT[f.rec_freq]})`}><input className="input" type="number" min={1} max={99} value={f.rec_interval} onChange={(e) => set('rec_interval', e.target.value)} /></Field>
              <Field label="Until (optional)"><input className="input" type="date" min={f.start_date} value={f.rec_until} onChange={(e) => set('rec_until', e.target.value)} /></Field>
            </div>
            {f.rec_freq === 'weekly' && (
              <Field label="On">
                <div className="dow-pick">
                  {DOW.map((n, i) => {
                    const on = f.rec_days.includes(i) || (!f.rec_days.length && dow(f.start_date) === i);
                    return <button type="button" key={i} className={on ? 'on' : ''} onClick={() => {
                      const cur = f.rec_days.length ? f.rec_days : [dow(f.start_date)];
                      set('rec_days', cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i]);
                    }}>{n}</button>;
                  })}
                </div>
              </Field>
            )}
            {event && <div className="muted small" style={{ marginTop: -8, marginBottom: 20 }}>Changes apply to the whole series. Check items off one day at a time.</div>}
          </>
        )}
        <Field label="Highlight">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <button type="button" className={'btn sm' + (f.hl ? ' ghost' : '')} onClick={() => set('hl', null)}>None</button>
            <ColorPick colors={HL_COLORS} value={f.hl || ''} onChange={(c) => set('hl', c)} />
          </div>
        </Field>
        <Field label="Notes"><textarea className="textarea" style={{ minHeight: 64 }} maxLength={10000} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        <Field label="Linked task or idea">
          {f.link ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button type="button" className="linkchip" onClick={() => f.link.label && f.link.project && go(`/p/${f.link.project}/${f.link.type === 'issue' ? 'board' : 'ideas'}?${f.link.type}=${f.link.id}`)}>
                {f.link.label ? <><span className="key">{f.link.label}</span>{f.link.title}</> : <span className="muted">{f.link.title} (its project is in Recently deleted)</span>}
              </button>
              <button type="button" className="btn ghost sm" onClick={() => set('link', null)}>Remove</button>
            </div>
          ) : <LinkPicker onPick={(it) => setF((x) => ({ ...x, link: { type: it.type, id: it.id, label: it.type === 'issue' ? `${it.pname} #${it.number}` : it.pname, title: it.title, project: it.project_id }, title: x.title || it.title }))} />}
        </Field>
        <div className="error">{error}</div>
        <div className="modal-foot">
          <button className="btn primary">{event ? 'Save' : 'Add event'}</button>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn sm" onClick={(e) => {
            if (!f.title || !f.start_date) { setError('Add a title first'); return; }
            const ev = { ...body(), link_label: f.link?.label, link_title: f.link?.title };
            e.preventDefault(); e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            openMenu({ preventDefault() {}, stopPropagation() {}, shiftKey: false, clientX: r.left, clientY: r.bottom + 6 }, [
              { label: 'Google Calendar ↗', onClick: () => window.open(gUrl(), '_blank', 'noopener,noreferrer') },
              { label: 'Outlook on the web ↗', onClick: () => window.open(outlookCalendarUrl(ev), '_blank', 'noopener,noreferrer') },
              { label: 'Download file (.ics) for Apple and others', onClick: () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([eventIcs(ev)], { type: 'text/calendar' })); a.download = `${f.title.replace(/[^\w -]/g, '').trim().slice(0, 40) || 'event'}.ics`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); } },
            ]);
          }}>Add to calendar ▾</button>
          <div className="spacer" />
          {event && <ConfirmButton label="Delete" confirmLabel={event.rec_freq !== 'none' ? 'Delete whole series?' : 'Click again to confirm'} onConfirm={async () => { await api.del(`/api/events/${event.id}`); onChanged(); }} />}
        </div>
      </form>
    </Modal>
  );
}

function LinkPicker({ onPick }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const seq = useRef(0);
  useEffect(() => {
    if (!open) return;
    const my = ++seq.current;
    const t = setTimeout(() => api.get(`/api/items?q=${encodeURIComponent(q)}`).then((r) => { if (my === seq.current) setItems(r); }).catch(() => {}), 150);
    return () => clearTimeout(t);
  }, [q, open]);
  return (
    <div className="picker">
      <input className="input" placeholder="Search issues and ideas…" value={q} onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onBlur={() => setTimeout(() => setOpen(false), 150)} />
      {open && items.length > 0 && (
        <div className="picker-list">
          {items.map((it) => (
            <button type="button" key={it.type + it.id} onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(it); setOpen(false); }}>
              <span className="dot" style={{ background: it.color }} />
              <span className="key">{it.type === 'issue' ? `${it.pname} #${it.number}` : `${it.pname} idea`}</span>
              <span>{it.title}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ======================= Google Calendar sync ======================= */
export function useFeedUrl() {
  const [token, setToken] = useState(null);
  useEffect(() => { api.get('/api/auth/feed').then((r) => setToken(r.token)); }, []);
  const regen = async () => { const r = await api.post('/api/auth/feed/regenerate'); setToken(r.token); toast('New private link created. The old one no longer works.'); };
  return { url: token ? `${location.origin}/cal/${token}.ics` : '', regen };
}

/* The private link is hidden until you press the eye. Clicking anywhere on the box copies it. */
function LinkBox({ url, style }) {
  const [show, setShow] = useState(false);
  return (
    <div className={'copybox clickable' + (url ? '' : ' off')} style={style} role="button" tabIndex={0} title="Click to copy"
      onClick={() => url && copyText(url)} onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && url) { e.preventDefault(); copyText(url); } }}>
      <code className={show ? 'full' : ''}>{!url ? '…' : show ? url : '•'.repeat(36)}</code>
      <button type="button" className="eye" disabled={!url} aria-label="Copy link" title="Copy link" onClick={(e) => { e.stopPropagation(); copyText(url); }}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.5" /><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15" /></svg>
      </button>
      <button type="button" className="eye" disabled={!url} aria-label={show ? 'Hide link' : 'Show link'} title={show ? 'Hide link' : 'Show link'} onClick={(e) => { e.stopPropagation(); setShow((v) => !v); }}>
        {show
          ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3l18 18" /><path d="M10.6 6.1A10.7 10.7 0 0 1 12 6c6 0 9.5 6 9.5 6a17 17 0 0 1-3.2 3.9M6.6 7.6A17 17 0 0 0 2.5 12S6 18 12 18a9.7 9.7 0 0 0 4-.9" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></svg>
          : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" /><circle cx="12" cy="12" r="3" /></svg>}
      </button>
    </div>
  );
}

export function FeedBox() {
  const { url, regen } = useFeedUrl();
  return (
    <>
      <LinkBox url={url} />
      <ConfirmButton label="Create a new private link" confirmLabel="Old link will stop working. Confirm?" className="btn sm" onConfirm={regen} />
    </>
  );
}

function FeedRow({ label, url, onRegen }) {
  return (
    <div style={{ marginBottom: 6 }}>
      <div className="lbl" style={{ marginTop: 14 }}>{label}</div>
      <LinkBox url={url} style={{ margin: '6px 0 4px' }} />
      <ConfirmButton label="New private link" confirmLabel="Old link will stop working. Confirm?" className="btn sm" onConfirm={onRegen} />
    </div>
  );
}

function SyncModal({ calendars, onClose, onChanged }) {
  const all = useFeedUrl();
  const regen = async (c) => {
    const r = await api.post(`/api/calendars/${c.id}/regenerate`);
    onChanged(calendars.map((x) => (x.id === c.id ? r : x)));
    toast('New private link created. The old one no longer works.');
  };
  return (
    <Modal onClose={onClose}>
      <h3 className="modal-title">Sync to another calendar</h3>
      <p className="muted" style={{ marginTop: 0 }}>Show your Kanso calendars in Google Calendar, Apple Calendar, Outlook or any app that can subscribe to a calendar link, including repeating events and scheduled tasks.</p>
      <ol className="steps">
        <li>Click a private link below to copy it (press the eye to see it).</li>
        <li>Subscribe to it by address (the exact menu names vary a little by app):
          <ul className="sub">
            <li><b>Google Calendar</b> Other calendars → + → From URL</li>
            <li><b>Apple Calendar</b> File → New Calendar Subscription</li>
            <li><b>Outlook</b> Add calendar → Subscribe from web</li>
          </ul>
        </li>
        <li>Paste the link and confirm.</li>
      </ol>
      {calendars.length > 1 && <p className="muted small" style={{ marginBottom: 0 }}>Each calendar has its own link, so they show up separately in Google. The first link has all of them together.</p>}
      <FeedRow label={calendars.length > 1 ? 'All calendars' : 'Your calendar'} url={all.url} onRegen={all.regen} />
      {calendars.length > 1 && calendars.map((c) => (
        <FeedRow key={c.id} label={c.name} url={`${location.origin}/cal/${c.ics_token}.ics`} onRegen={() => regen(c)} />
      ))}
      <p className="muted small" style={{ marginTop: 20 }}>Calendar apps refresh subscribed calendars on their own schedule, often every few hours. It's a read-only view of Kanso. For an instant copy of a single event, open it and choose <b>Add to calendar</b>. Anyone with a link can see those events, so keep them private.</p>
      <div className="modal-foot"><button className="btn primary" onClick={onClose}>Done</button></div>
    </Modal>
  );
}

function CalendarsModal({ calendars, setCalendars, hidden, setHidden, activeId, setActive, onClose }) {
  const [name, setName] = useState('');
  const patch = async (c, body) => {
    try { const r = await api.patch(`/api/calendars/${c.id}`, body); setCalendars((l) => l.map((x) => (x.id === c.id ? r : x))); } catch (e) { toast(e.message); }
  };
  const create = async (e) => {
    e.preventDefault(); if (!name.trim()) return;
    try { const r = await api.post('/api/calendars', { name: name.trim() }); setCalendars((l) => [...l, r]); setName(''); } catch (err) { toast(err.message); }
  };
  const toggle = (id) => {
    if (!hidden.has(id) && calendars.filter((c) => !hidden.has(c.id)).length <= 1) { toast('At least one calendar has to stay checked'); return; }
    setHidden((h) => { const n = new Set(h); n.has(id) ? n.delete(id) : n.add(id); return n; });
  };
  return (
    <Modal onClose={onClose}>
      <h3 className="modal-title">Calendars</h3>
      <p className="muted small" style={{ marginTop: -12 }}>Tick to show or hide a calendar. New items you add go to the one marked "New items".</p>
      {calendars.map((c) => (
        <div className="cal-row" key={c.id}>
          <input type="checkbox" checked={!hidden.has(c.id)} onChange={() => toggle(c.id)} aria-label={`Show ${c.name}`} />
          <input type="color" value={c.color} onChange={(e) => setCalendars((l) => l.map((x) => (x.id === c.id ? { ...x, color: e.target.value } : x)))} onBlur={(e) => patch(c, { color: e.target.value })} aria-label="Color" />
          <input className="input" defaultValue={c.name} maxLength={60} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== c.name) patch(c, { name: v }); else e.target.value = c.name; }} />
          {activeId === c.id ? <span className="on-badge">New items</span> : <button className="btn ghost sm" onClick={() => setActive(c.id)}>Use for new</button>}
          {calendars.length > 1 && <ConfirmButton label="Delete" confirmLabel="Delete its events?" className="btn ghost sm danger" onConfirm={async () => {
            try { await api.del(`/api/calendars/${c.id}`); setCalendars((l) => l.filter((x) => x.id !== c.id)); } catch (e) { toast(e.message); }
          }} />}
        </div>
      ))}
      <form onSubmit={create} style={{ display: 'flex', gap: 10, marginTop: 20 }}>
        <input className="input" placeholder="New calendar name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn" disabled={!name.trim()}>Add</button>
      </form>
      <div className="modal-foot"><button className="btn primary" onClick={onClose}>Done</button></div>
    </Modal>
  );
}
