import React, { useEffect, useState } from 'react';

const DURATIONS = [
  { value: 30, label: '30 seconds', hint: 'Quick test' },
  { value: 60, label: '1 minute', hint: 'Short story' },
  { value: 120, label: '2 minutes', hint: 'A fuller scene' },
  { value: 300, label: '5 minutes', hint: 'Short film' },
  { value: 600, label: '10 minutes', hint: 'Long short film' },
  { value: 1800, label: '30 minutes', hint: 'Half-hour film' },
  { value: 3600, label: '60 minutes', hint: 'Feature-length plan' },
];

export default function Dashboard({ onOpen }) {
  const [projects, setProjects] = useState([]);
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [target, setTarget] = useState(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    try {
      const response = await fetch('/api/projects');
      if (!response.ok) throw new Error('Could not load your film projects.');
      setProjects(await response.json());
    } catch (err) { setError(err.message); }
  };
  useEffect(() => { load(); }, []);

  const create = async (event) => {
    event.preventDefault();
    if (!name.trim() || !subject.trim()) { setError('Add a title and a one-sentence film idea to continue.'); return; }
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/projects', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), subject: subject.trim(), targetSeconds: Number(target) }),
      });
      const film = await response.json();
      if (!response.ok) throw new Error(film.error || 'Could not create the film.');
      setName(''); setSubject('');
      await load();
      onOpen(film);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  return <div className="view-stack fade-in">
    <section className="welcome-hero panel">
      <div className="hero-content">
        <span className="eyebrow"><i className="eyebrow-dot" /> YOUR NEXT STORY STARTS HERE</span>
        <h1>Make a film,<br /><span>one great shot at a time.</span></h1>
        <p>Set the idea and runtime. The Director makes a shot plan, the render flow carries each clip’s final frame into the next, and FFmpeg assembles the finished cut.</p>
        <div className="hero-proof"><span><b>01</b> Build the story</span><span><b>02</b> Keep the look connected</span><span><b>03</b> Export one film</span></div>
      </div>
      <div className="hero-visual" aria-hidden="true">
        <div className="lens-ring ring-outer" /><div className="lens-ring ring-mid" /><div className="lens-core"><span>CE</span></div>
        <div className="hero-frame frame-one"><span>SHOT 01</span><i /></div><div className="hero-frame frame-two"><span>SHOT 02</span><i /></div>
        <div className="hero-spark spark-one" /><div className="hero-spark spark-two" />
      </div>
    </section>

    <div className="section-heading"><div><span className="eyebrow">NEW PROJECT</span><h2>Give your film a starting point</h2><p>Keep it simple. You can change the story and cast later.</p></div><span className="runtime-note">Up to 60 minutes · planned in 1-minute chapters</span></div>
    <form className="panel form-panel" onSubmit={create}>
      <div className="form-grid">
        <label className="field"><span>Film title</span><input value={name} onChange={event => setName(event.target.value)} placeholder="e.g. The Last Light" maxLength={100} /></label>
        <label className="field"><span>How long should it be?</span><select value={target} onChange={event => setTarget(event.target.value)}>{DURATIONS.map(item => <option key={item.value} value={item.value}>{item.label} · {item.hint}</option>)}</select></label>
        <label className="field field-wide"><span>What happens in your film?</span><textarea value={subject} onChange={event => setSubject(event.target.value)} placeholder="A night-shift train conductor discovers a handwritten letter that changes the route home…" rows={3} maxLength={3000} /></label>
      </div>
      {error && <div className="inline-error" role="alert">{error}</div>}
      <div className="form-footer"><span>Each generated clip is up to 6 seconds at 480p.</span><button className="button-primary" disabled={busy}>{busy ? 'Creating…' : 'Create film project'} <span>→</span></button></div>
    </form>

    <div className="section-heading project-heading"><div><span className="eyebrow">YOUR LIBRARY</span><h2>Your films <span className="count-chip">{projects.length}</span></h2></div></div>
    {projects.length ? <div className="project-grid">{projects.map((film, index) => <button key={film.id} className="film-card panel" onClick={() => onOpen(film)}>
      <div className={`film-art film-art-${index % 4}`}><span className="film-art-tag">FILM PROJECT</span><span className="film-art-number">{String(index + 1).padStart(2, '0')}</span><div className="art-orbit" /></div>
      <div className="film-card-body"><div className="film-card-meta"><span>{new Date(film.createdAt).toLocaleDateString()}</span><span>{Math.round(film.targetSeconds || 60)} sec</span></div><h3>{film.name}</h3><p>{film.subject || 'Add a story idea in the Director step.'}</p><span className="film-card-open">Open project <b>→</b></span></div>
    </button>)}</div> : <div className="empty-state panel"><span className="empty-icon">✳</span><strong>No film projects yet</strong><p>Create your first project above. We’ll guide you through cast, direction, rendering, and export.</p></div>}
  </div>;
}