import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import './overrides.css';

const configuredApi = import.meta.env.VITE_API_URL?.trim();
const API = (configuredApi || (import.meta.env.DEV ? 'http://127.0.0.1:5000' : '')).replace(/\/+$/, '');
const idKey = 'campusconnect-user-id';
const getId = () => localStorage.getItem(idKey) || '';
const val = (e, ...keys) => keys.map(k => e?.[k]).find(v => v !== undefined && v !== null && v !== '') ?? '';
const titleOf = e => val(e, 'title', 'name') || 'Untitled event';
const dateOf = e => val(e, 'event_date', 'eventDate', 'date', 'starts_at');
const startTimeOf = e => val(e, 'start_time', 'startTime');
const endTimeOf = e => val(e, 'end_time', 'endTime');
const deadlineOf = e => val(e, 'registration_deadline', 'deadline');
const placeOf = e => val(e, 'location', 'venue') || 'Location not provided';
const statusOf = e => String(val(e, 'status') || 'Open').toLowerCase();
const asDate = d => { if (!d) return null; const match = String(d).match(/^(\d{4})-(\d{2})-(\d{2})$/); const date = match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : new Date(d); return Number.isNaN(date.getTime()) ? null : date; };
const niceDate = d => { if (!d) return 'Date to be announced'; const date = asDate(d); return date ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : d; };
const initials = s => (s || 'CC').split(/[ @._-]/).filter(Boolean).slice(0, 2).map(x => x[0]).join('').toUpperCase();
async function request(path, options = {}) {
  if (!API) throw new Error('VITE_API_URL is missing. Set it to your Render API HTTPS URL in Vercel.');
  if (import.meta.env.PROD && new URL(API).protocol !== 'https:') throw new Error('VITE_API_URL must use HTTPS in production.');
  const headers = { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) };
  const response = await fetch(`${API}${path}`, { ...options, headers });
  const data = response.status === 204 ? {} : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.details ? `${data.error || 'Request failed'}: ${data.details}` : data.error || `Request failed (${response.status})`);
  return data;
}

function App() {
  const [role, setRole] = useState(() => localStorage.getItem('campusconnect-role') || 'Student');
  const [userId, setUserId] = useState(getId);
  const [events, setEvents] = useState([]); const [mine, setMine] = useState([]); const [rosters, setRosters] = useState({}); const [counts, setCounts] = useState({});
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(''); const [error, setError] = useState(''); const [toast, setToast] = useState('');
  const [tab, setTab] = useState('Discover'); const [query, setQuery] = useState(''); const [category, setCategory] = useState('All events'); const [statusFilter, setStatusFilter] = useState('All'); const [showFilters, setShowFilters] = useState(false);
  const [editing, setEditing] = useState(null); const [selected, setSelected] = useState(null); const [form, setForm] = useState({});
  const [userDraft, setUserDraft] = useState(userId); const [showIdentity, setShowIdentity] = useState(!userId); const [pendingCreate, setPendingCreate] = useState(false);
  const flash = msg => { setToast(msg); window.setTimeout(() => setToast(''), 3200); };
  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true); setError('');
    try {
      const rows = await request('/api/events'); const eventRows = Array.isArray(rows) ? rows : []; setEvents(eventRows);
      const countRows = await Promise.all(eventRows.map(async event => {
        try { const result = await request(`/api/events/${event.id}/registration-count`); return [event.id, Number(result.count) || 0]; }
        catch { return [event.id, null]; }
      }));
      setCounts(Object.fromEntries(countRows));
      if (userId && role === 'Student') setMine(await request(`/api/me/registrations?user_id=${encodeURIComponent(userId)}`));
      else setMine([]);
      if (!quiet) setLoading(false);
    } catch (e) { setError(e.message); if (!quiet) setLoading(false); }
  }, [userId, role]);
  useEffect(() => { refresh(); const timer = setInterval(() => refresh(true), 12000); return () => clearInterval(timer); }, [refresh]);
  useEffect(() => { localStorage.setItem('campusconnect-role', role); setTab(role === 'Student' ? 'Discover' : 'Overview'); }, [role]);
  const registered = useMemo(() => new Set(mine.map(r => String(r.event_id ?? r.events?.id))), [mine]);
  const categories = useMemo(() => ['All events', ...new Set(events.map(e => val(e, 'category')).filter(Boolean))], [events]);
  const countFor = id => counts[id] ?? (rosters[id] || []).length;
  const visible = useMemo(() => events.filter(e => {
    const search = `${titleOf(e)} ${val(e, 'description')} ${placeOf(e)} ${val(e, 'category')}`.toLowerCase();
    const seats = Number(e.capacity) || 0; const full = seats > 0 && countFor(e.id) >= seats;
    const matchesStatus = statusFilter === 'All' || (statusFilter === 'Open' && statusOf(e) === 'open' && !full) || (statusFilter === 'Full' && full) || (statusFilter === 'Closed' && statusOf(e) !== 'open');
    return search.includes(query.toLowerCase()) && (category === 'All events' || val(e, 'category') === category) && matchesStatus;
  }), [events, query, category, statusFilter, counts, rosters]);
  async function openRoster(event) {
    setSelected(event); setBusy(`roster-${event.id}`);
    try { const data = await request(`/api/events/${event.id}/registrations`); setRosters(old => ({ ...old, [event.id]: data })); setCounts(old => ({ ...old, [event.id]: data.length })); }
    catch (e) { flash(e.message); }
    finally { setBusy(''); }
  }
  async function register(event) {
    if (!userId) { setShowIdentity(true); return; }
    setBusy(`event-${event.id}`);
    try { await request('/api/registrations', { method: 'POST', body: JSON.stringify({ user_id: userId, event_id: event.id }) }); flash('You’re registered.'); await refresh(true); }
    catch (e) { flash(e.message); await refresh(true); }
    finally { setBusy(''); }
  }
  async function deregister(row) {
    setBusy(`registration-${row.id}`);
    try { await request(`/api/registrations/${row.id}`, { method: 'DELETE' }); flash('Registration cancelled.'); await refresh(true); }
    catch (e) { flash(e.message); }
    finally { setBusy(''); }
  }
  function startCreate() {
    if (!userId) { setPendingCreate(true); setUserDraft(''); setShowIdentity(true); flash('Set the organizer workspace UUID before creating an event.'); return; }
    setEditing(null); setForm({ title: '', capacity: 50 });
  }
  function startEdit(e) { setEditing(e); setForm({ title: titleOf(e), capacity: val(e, 'capacity') || 50 }); }
  async function saveEvent(ev) {
    ev.preventDefault(); setBusy('save');
    const payload = editing
      ? { title: form.title.trim(), capacity: Number(form.capacity) }
      : { organizer_id: userId, title: form.title.trim(), capacity: Number(form.capacity), status: 'Open' };
    try { await request(editing ? `/api/events/${editing.id}` : '/api/events', { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(payload) }); setEditing(null); setForm({}); flash(editing ? 'Event updated.' : 'Event created.'); await refresh(true); }
    catch (e) { flash(e.message); }
    finally { setBusy(''); }
  }
  async function toggleClosed(e) {
    setBusy(`event-${e.id}`);
    try { await request(`/api/events/${e.id}`, { method: 'PATCH', body: JSON.stringify({ status: statusOf(e) === 'closed' ? 'Open' : 'Closed' }) }); await refresh(true); flash(statusOf(e) === 'closed' ? 'Registration reopened.' : 'Registration closed.'); }
    catch (err) { setError(err.message); } finally { setBusy(''); }
  }
  async function removeEvent(e) {
    if (!window.confirm(`Delete “${titleOf(e)}” and its registrations?`)) return;
    setBusy(`event-${e.id}`);
    try { await request(`/api/events/${e.id}`, { method: 'DELETE' }); setEvents(old => old.filter(x => x.id !== e.id)); setRosters(old => { const next = { ...old }; delete next[e.id]; return next; }); setCounts(old => { const next = { ...old }; delete next[e.id]; return next; }); flash('Event deleted.'); await refresh(true); }
    catch (err) { setError(err.message); } finally { setBusy(''); }
  }
  function changeRole(next) { setRole(next); setError(''); setSelected(null); setEditing(null); setForm({}); }
  function saveIdentity(ev) { ev.preventDefault(); const clean = userDraft.trim(); if (!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(clean)) { flash('Enter a valid workspace user UUID.'); return; } localStorage.setItem(idKey, clean); setUserId(clean); setShowIdentity(false); if (pendingCreate && role === 'Organizer') { setEditing(null); setForm({ title: '', capacity: 50 }); setPendingCreate(false); } flash('Workspace ID saved on this device.'); }
  const nav = role === 'Student' ? ['Discover', 'My registrations'] : ['Overview', 'Manage events'];
  const studentRows = visible.filter(e => !registered.has(String(e.id)));
  const hosted = events.filter(e => userId && String(e.organizer_id) === String(userId));
  const totalSeats = hosted.reduce((n, e) => n + (Number(e.capacity) || 0), 0);
  const totalRegistrations = hosted.reduce((n, e) => n + countFor(e.id), 0);
  return <div className="app-shell">
    <aside className="sidebar"><a className="brand" href="#top"><span className="brand-mark">C</span><span>Campus<span className="brand-light">Connect</span><small>EVENTS, TOGETHER</small></span></a>
      <div className="side-label">WORKSPACE</div><nav>{nav.map((item, i) => <button className={`nav-item ${tab === item ? 'active' : ''}`} key={item} onClick={() => setTab(item)}><span className="nav-icon">{role === 'Student' ? (i ? '▤' : '⌕') : (i ? '▦' : '◫')}</span>{item}{item === 'My registrations' && mine.length > 0 && <span className="nav-count">{mine.length}</span>}</button>)}</nav>
      <div className="side-bottom"><div className="help-card"><span className="help-icon">✳</span><b>Campus in motion</b><p>Find a room, meet your people, make something happen.</p><button onClick={() => setTab(role === 'Student' ? 'Discover' : 'Manage events')}>Explore events <span>↗</span></button></div><div className="profile"><div className="avatar">{initials(userId || role)}</div><div className="profile-name">{userId ? `Student · ${userId.slice(0, 8)}` : `${role} workspace`}<small>{userId ? 'Current workspace' : 'No student ID selected'}</small></div><button className="more" aria-label="Set student ID" onClick={() => { setUserDraft(userId); setShowIdentity(true); }}>•••</button></div></div>
    </aside>
    <main className="main" id="top"><header className="topbar"><div className="crumb">CampusConnect <span>/</span> <b>{tab}</b></div><div className="top-actions"><span className="live-dot"></span><span className="sync-label">Live updates</span><button className="role-switch" onClick={() => changeRole(role === 'Student' ? 'Organizer' : 'Student')}><span className="role-icon">{role === 'Student' ? '♙' : '♧'}</span>{role}<span className="chevron">⌄</span></button><button className="avatar top-avatar" title="Set student ID" onClick={() => { setUserDraft(userId); setShowIdentity(true); }}>{initials(userId || role)}</button></div></header>
      <div className="content">
        {error && <div className="alert"><span>!</span>{error}<button onClick={() => setError('')}>Dismiss</button></div>}
        {role === 'Student' && tab === 'Discover' && <>
          <section className="welcome-row"><div><div className="eyebrow"><span className="spark">✦</span> YOUR CAMPUS, YOUR CALENDAR</div><h1>Find your next <em>thing.</em></h1><p className="intro">Make room for new ideas, good people, and the moments you’ll remember.</p></div><div className="welcome-art"><span className="art-orbit orbit-one"></span><span className="art-orbit orbit-two"></span><span className="art-spark">✦</span><div className="art-ticket">CAMPUS<br/><b>HAPPENS<br/>HERE</b></div><span className="art-star">✳</span></div></section>
          <section className="stats student-stats"><div className="stat-card"><span className="stat-icon blue">▣</span><div><small>HAPPENING SOON</small><b>{events.length.toString().padStart(2, '0')} <span>events</span></b></div><span className="stat-aside">on campus</span></div><div className="stat-card"><span className="stat-icon violet">♡</span><div><small>YOUR LINEUP</small><b>{mine.length.toString().padStart(2, '0')} <span>saved</span></b></div><button className="stat-link" onClick={() => setTab('My registrations')}>View all →</button></div></section>
          <section className="section-head"><div><div className="eyebrow">THE GOOD STUFF</div><h2>Events to look forward to</h2><p>There’s always something worth showing up for.</p></div><button className="text-button" onClick={() => setTab('My registrations')}>My registrations <span>→</span></button></section>
          <div className="filters"><label className="search"><span>⌕</span><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search events, places, or topics..." /></label><select value={category} onChange={e => setCategory(e.target.value)}>{categories.map(c => <option key={c}>{c}</option>)}</select><div className="filter-wrap"><button className={`filter-button ${statusFilter !== 'All' ? 'filter-active' : ''}`} aria-expanded={showFilters} onClick={() => setShowFilters(v => !v)}>☷ <span>Filter{statusFilter !== 'All' ? ` · ${statusFilter}` : ''}</span></button>{showFilters && <div className="filter-menu"><b>Registration status</b>{['All', 'Open', 'Full', 'Closed'].map(item => <button key={item} className={statusFilter === item ? 'selected' : ''} onClick={() => { setStatusFilter(item); setShowFilters(false); }}>{item}</button>)}</div>}</div></div>
          {loading ? <div className="loading"><span className="spinner"></span>Finding what’s happening…</div> : studentRows.length ? <div className="event-grid">{studentRows.map(e => <EventCard key={e.id} event={e} count={countFor(e.id)} registered={registered.has(String(e.id))} busy={busy === `event-${e.id}`} onRegister={() => register(e)} onDetails={() => setSelected(e)} />)}</div> : <Empty title={events.length ? 'You’re all caught up' : 'No events yet'} body={events.length ? 'Try another search or category.' : 'Check back soon for events around campus.'} />}
        </>}
        {role === 'Student' && tab === 'My registrations' && <><div className="page-heading"><div className="eyebrow">YOUR CAMPUS CALENDAR</div><h1>My registrations</h1><p>Everything you’ve signed up for, all in one place.</p></div>{loading ? <div className="loading"><span className="spinner"></span>Loading registrations…</div> : mine.length ? <div className="registration-list">{mine.map(r => { const e = r.events || events.find(x => x.id === r.event_id) || {}; const date = asDate(dateOf(e)); return <div className="registration-row" key={r.id}><div className="date-block"><b>{date ? date.getDate() : '—'}</b><span>{date ? date.toLocaleDateString(undefined, { month: 'short' }).toUpperCase() : 'DATE'}</span></div><div className="registration-info"><span className="category-label">{val(e, 'category') || 'CAMPUS EVENT'}</span><h3>{titleOf(e)}</h3><p>⌖ {placeOf(e)} <span>·</span> {niceDate(dateOf(e))}</p></div><span className="pill success">Registered</span><button className="button danger-outline small" disabled={busy === `registration-${r.id}`} onClick={() => deregister(r)}>{busy === `registration-${r.id}` ? 'Cancelling…' : 'Cancel registration'}</button></div>; })}</div> : <Empty title="Nothing on your calendar yet" body="Browse campus events and register for the ones you love." action="Discover events" onAction={() => setTab('Discover')} />}</>}
        {role === 'Organizer' && tab === 'Overview' && <><div className="page-heading organizer-heading"><div><div className="eyebrow"><span className="spark">✦</span> ORGANIZER WORKSPACE</div><h1>Make it happen.</h1><p>Bring your campus community together, one event at a time.</p></div><button className="button primary" onClick={startCreate}><span>＋</span> Create event</button></div><div className="stats organizer-stats"><div className="stat-card"><span className="stat-icon blue">▣</span><div><small>YOUR EVENTS</small><b>{hosted.length.toString().padStart(2, '0')}</b></div><span className="stat-aside">organized by you</span></div><div className="stat-card"><span className="stat-icon green">♧</span><div><small>STUDENT SIGN-UPS</small><b>{totalRegistrations.toString().padStart(2, '0')}</b></div><span className="stat-aside">across your events</span></div><div className="stat-card"><span className="stat-icon violet">◷</span><div><small>TOTAL SEATS</small><b>{totalSeats.toLocaleString()}</b></div><span className="stat-aside">across your events</span></div></div><div className="section-head manage-head"><div><div className="eyebrow">YOUR PROGRAMMING</div><h2>Events at a glance</h2><p>Keep event details current and see who’s coming.</p></div><button className="text-button" onClick={() => setTab('Manage events')}>Manage events →</button></div>{loading ? <div className="loading"><span className="spinner"></span>Loading events…</div> : <div className="event-grid">{hosted.slice(0, 3).map(e => <OrganizerCard key={e.id} event={e} count={countFor(e.id)} onRoster={() => openRoster(e)} onEdit={() => startEdit(e)} onClose={() => toggleClosed(e)} onDelete={() => removeEvent(e)} busy={busy} />)}{!hosted.length && <Empty title="Start with an event" body="Create your first campus event and invite students to join." action="Create event" onAction={startCreate} />}</div>}</>}
        {role === 'Organizer' && tab === 'Manage events' && <><div className="page-heading organizer-heading"><div><div className="eyebrow">ORGANIZER WORKSPACE</div><h1>Manage events</h1><p>Update event details, registration status, and student rosters.</p></div><button className="button primary" onClick={startCreate}><span>＋</span> Create event</button></div>{loading ? <div className="loading"><span className="spinner"></span>Loading events…</div> : <div className="manage-list">{hosted.map(e => <OrganizerCard key={e.id} event={e} count={countFor(e.id)} onRoster={() => openRoster(e)} onEdit={() => startEdit(e)} onClose={() => toggleClosed(e)} onDelete={() => removeEvent(e)} busy={busy} />)}{!hosted.length && <Empty title="No events to manage" body="Create the first event for your community." action="Create event" onAction={startCreate} />}</div>}</>}
      </div>
    </main>
    {editing !== null || (form.title !== undefined && !editing) ? <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) { setForm({}); setEditing(null); } }}><form className="modal event-form" onSubmit={saveEvent}><button type="button" className="modal-close" onClick={() => { setForm({}); setEditing(null); }}>×</button><div className="eyebrow">{editing ? 'EVENT DETAILS' : 'MAKE SOMETHING HAPPEN'}</div><h2>{editing ? 'Edit event' : 'Create an event'}</h2><p>Set the event name and seat limit for your campus listing.</p><label>Event name<input required maxLength="200" value={form.title || ''} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="e.g. Spring makers meetup" /></label><label>Seat capacity<input type="number" min="1" step="1" required value={form.capacity || ''} onChange={e => setForm({ ...form, capacity: e.target.value })} /></label><div className="modal-actions"><button type="button" className="button ghost" onClick={() => { setForm({}); setEditing(null); }}>Cancel</button><button className="button primary" disabled={busy === 'save'}>{busy === 'save' ? 'Saving…' : editing ? 'Save changes' : 'Create event'}</button></div></form></div> : null}
    {selected && role === 'Student' && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setSelected(null); }}><div className="modal detail-modal"><button className="modal-close" onClick={() => setSelected(null)}>×</button><span className="category-label">{val(selected, 'category') || 'CAMPUS EVENT'}</span><h2>{titleOf(selected)}</h2><p className="detail-description">{val(selected, 'description') || 'More event details are not stored in the current events table.'}</p><div className="detail-facts"><span>◷ {niceDate(dateOf(selected))} {startTimeOf(selected)}</span><span>⌖ {placeOf(selected)}</span><span>♧ {Number(selected.capacity) || '—'} seats</span></div><div className="modal-actions"><button className="button ghost" onClick={() => setSelected(null)}>Close</button><button className="button primary" disabled={busy === `event-${selected.id}` || registered.has(String(selected.id)) || statusOf(selected) !== 'open'} onClick={() => register(selected)}>{registered.has(String(selected.id)) ? 'Registered' : statusOf(selected) !== 'open' ? 'Registration closed' : 'Register now'}</button></div></div></div>}
    {selected && role === 'Organizer' && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setSelected(null); }}><div className="modal roster-modal"><button className="modal-close" onClick={() => setSelected(null)}>×</button><div className="eyebrow">PARTICIPATION</div><h2>{titleOf(selected)}</h2><p>{(rosters[selected.id] || []).length} registered students</p>{busy === `roster-${selected.id}` ? <div className="loading"><span className="spinner"></span>Loading students…</div> : <div className="roster-list">{(rosters[selected.id] || []).map(r => <div className="roster-row" key={r.id}><div className="avatar">{initials(r.users?.email || r.user_id)}</div><div><b>{r.users?.name || r.users?.full_name || r.users?.email || `Student ${String(r.user_id || '').slice(0, 8)}`}</b><small>{r.users?.email || r.user_id}</small></div><span>{niceDate(r.created_at || r.registered_at)}</span></div>)}{!rosters[selected.id]?.length && <Empty title="No registrations yet" body="Registered students will appear here." />}</div>}<div className="modal-actions"><button className="button ghost" onClick={() => setSelected(null)}>Done</button></div></div></div>}
    {showIdentity && <div className="modal-backdrop"><form className="modal identity-modal" onSubmit={saveIdentity}><button type="button" className="modal-close" onClick={() => { setShowIdentity(false); setPendingCreate(false); }}>×</button><div className="eyebrow">WORKSPACE ID</div><h2>Set a user UUID</h2><p>There’s no sign-in. Students use their existing <code>users.id</code> to register. Organizers use their UUID as the event’s <code>organizer_id</code>.</p><label>User UUID<input required value={userDraft} onChange={e => setUserDraft(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" /></label><div className="modal-actions"><button type="button" className="button ghost" onClick={() => { setShowIdentity(false); setPendingCreate(false); }}>Skip for now</button><button className="button primary">Save UUID</button></div><p className="muted-tip">Organizer mode is a shared workspace because the API has no authentication or ownership model.</p></form></div>}
    {toast && <div className="toast">✓ <span>{toast}</span></div>}
  </div>;
}
function EventCard({ event: e, count, busy, onRegister, onDetails }) {
  const status = statusOf(e); const capacity = Number(e.capacity) || 0; const pct = capacity ? Math.min(100, count / capacity * 100) : 0; const full = capacity > 0 && count >= capacity;
  return <article className="event-card"><div className={`card-cover cover-${String(val(e, 'category') || 'default').toLowerCase().replace(/\W/g, '')}`}><div className="cover-shape shape-a"></div><div className="cover-shape shape-b"></div><div className="cover-text">CAMPUS<br/><strong>HAPPENS<br/>HERE</strong></div><span className="cover-category">{val(e, 'category') || 'EVENT'}</span><span className={`pill card-status ${status === 'open' && !full ? 'success' : 'closed'}`}>{full ? 'Full' : status === 'open' ? 'Open' : 'Closed'}</span></div><div className="card-body"><div className="card-date">◷ {niceDate(dateOf(e))} <span>·</span> {startTimeOf(e) || 'Time TBA'}</div><h3>{titleOf(e)}</h3><p className="card-description">{val(e, 'description') || 'Event details are not included in the current events table.'}</p><div className="card-location">⌖ <span>{placeOf(e)}</span></div><div className="seat-row"><span>{count} / {capacity || '∞'} registered</span><span>{capacity ? `${Math.max(0, capacity - count)} seats left` : 'Open capacity'}</span></div><div className="progress"><span style={{ width: `${pct}%` }} /></div><div className="card-actions"><button className="button ghost small" onClick={onDetails}>Details</button><button className="button primary small" disabled={busy || full || status !== 'open'} onClick={onRegister}>{busy ? 'Working…' : full ? 'Event full' : status !== 'open' ? 'Closed' : 'Register'}</button></div></div></article>;
}
function OrganizerCard({ event: e, count, onRoster, onEdit, onClose, onDelete, busy }) {
  const capacity = Number(e.capacity) || 0; const status = statusOf(e); const pct = capacity ? Math.min(100, count / capacity * 100) : 0;
  return <article className="event-card organizer-card"><div className="card-cover cover-organizer"><div className="cover-shape shape-a"></div><div className="cover-shape shape-b"></div><div className="cover-text">MAKE<br/><strong>IT<br/>HAPPEN</strong></div><span className="cover-category">{val(e, 'category') || 'EVENT'}</span><span className={`pill card-status ${status === 'open' ? 'success' : 'closed'}`}>{status === 'open' ? 'Open' : 'Closed'}</span></div><div className="card-body"><div className="card-date">◷ {niceDate(dateOf(e))}</div><h3>{titleOf(e)}</h3><p className="card-description">{val(e, 'description') || 'Bring your campus community together.'}</p><div className="card-location">⌖ <span>{placeOf(e)}</span></div><div className="seat-row"><b>{count} <span>registered</span></b><span>of {capacity || '∞'} seats</span></div><div className="progress"><span style={{ width: `${pct}%` }} /></div><button className="roster-action" onClick={onRoster} disabled={busy === `roster-${e.id}`}>♧ View registered students <span>→</span></button><div className="organizer-actions"><button onClick={onEdit}>Edit</button><button onClick={onClose} disabled={busy === `event-${e.id}`}>{status === 'open' ? 'Close registration' : 'Reopen'}</button><button className="delete-link" onClick={onDelete} disabled={busy === `event-${e.id}`}>Delete</button></div></div></article>;
}
function Empty({ title, body, action, onAction }) { return <div className="empty-state"><span className="empty-icon">✳</span><h3>{title}</h3><p>{body}</p>{action && <button className="button primary" onClick={onAction}>{action}</button>}</div>; }

createRoot(document.getElementById('root')).render(<App />);
