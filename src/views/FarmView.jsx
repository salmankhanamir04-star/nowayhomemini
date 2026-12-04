import React, { useEffect, useState } from 'react';

const LABELS = { queued: 'Waiting', submitting: 'Preparing', processing: 'Rendering', completed: 'Ready', failed: 'Needs retry' };
export default function FarmView({ project, auth }) {
  const [shots, setShots] = useState([]);
  const [run, setRun] = useState({ running: false, phase: 'Idle', total: 0, completed: 0, failed: 0, message: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!project) return;
    let active = true;
    const load = async () => {
      try {
        const [shotResponse, runResponse] = await Promise.all([
          fetch(`/api/farm/status/${project.id}`), fetch(`/api/farm/run-status/${project.id}`),
        ]);
        const [shotData, runData] = await Promise.all([shotResponse.json(), runResponse.json()]);
        if (!active) return;
        if (shotResponse.ok) setShots(shotData);
        if (runResponse.ok) setRun(runData);
      } catch { /* Poll again; this is a local status view. */ }
    };
    load(); const timer = setInterval(load, 1800);
    return () => { active = false; clearInterval(timer); };
  }, [project]);

  const completed = shots.filter(shot => shot.status === 'completed').length;
  const failed = shots.filter(shot => shot.status === 'failed').length;
  const activeShot = shots.find(shot => ['submitting', 'processing'].includes(shot.status));
  const queue = shots.filter(shot => ['queued', 'failed'].includes(shot.status)).length;

  const start = async () => {
    if (!project || run.running || !auth?.ideaConnected) return;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/farm/run', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId: project.id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not start the render queue.');
      setRun(current => ({ ...current, running: true, phase: 'Preparing references', total: result.count, completed: 0, failed: 0, message: 'Rendering one clip at a time.' }));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const retryFailed = async () => {
    if (!project) return;
    const response = await fetch(`/api/farm/retryAll/${project.id}`, { method: 'POST' });
    if (!response.ok) { setError('Could not return failed clips to the queue.'); return; }
    setError('Failed clips are queued again. Start the sequential render to retry them.');
  };

  if (!project) return <div className="empty-state panel"><strong>Open a film to render its clips</strong><p>The render queue belongs to a specific film project.</p></div>;
  return <div className="view-stack fade-in">
    <div className="page-intro"><span className="eyebrow">STEP 04 · SEQUENTIAL RENDER</span><h1>Keep every shot connected.</h1><p>This queue deliberately renders one clip at a time. Each completed clip’s final frame becomes the next clip’s opening reference.</p></div>
    <section className="render-overview panel"><div className="render-overview-main"><div className="render-status-line"><span className={`live-dot ${run.running ? '' : 'offline'}`} /><span>{run.running ? run.phase : run.phase || 'Queue ready'}</span></div><h2>{run.running ? 'Your film is rendering in order.' : 'One clip. One hand-off. Then the next.'}</h2><p>{run.message || 'Character identity images and any film references are uploaded before the sequence starts. If a render or final-frame hand-off fails, the chain pauses so later clips do not drift.'}</p><div className="render-metrics"><div><b>{completed}<small> / {shots.length}</small></b><span>clips complete</span></div><div><b>{queue}</b><span>waiting or failed</span></div><div><b>1</b><span>active worker</span></div><div><b>480p</b><span>up to 6 sec per clip</span></div></div></div><div className="render-dial"><div className="render-dial-center"><b>{shots.length ? Math.round(completed / shots.length * 100) : 0}%</b><span>FILM QUEUE</span></div></div></section>
    <div className="render-controls panel"><div><span className="eyebrow">READY CHECK</span><strong>{auth?.ideaConnected ? 'idea.ai session connected' : 'Connect your idea.ai session'}</strong><small>{auth?.ideaConnected ? `${queue} clip${queue === 1 ? '' : 's'} ready in the queue.` : 'Open Settings & connections to add your local session details.'}</small></div><div className="render-control-actions">{failed > 0 && !run.running && <button className="button-secondary" onClick={retryFailed}>Queue failed again</button>}<button className="button-primary" onClick={start} disabled={!auth?.ideaConnected || run.running || busy || !queue}>{run.running ? 'Rendering…' : busy ? 'Starting…' : 'Start sequential render'} <span>→</span></button></div></div>
    {error && <div className={error.startsWith('Failed clips') ? 'inline-success' : 'inline-error'} role="status">{error}</div>}
    {run.error && <div className="inline-error" role="alert">{run.error}</div>}
    {activeShot && <div className="active-shot panel"><span className="spinner" /><div><strong>Current shot · {activeShot.seconds}s</strong><p>{activeShot.live?.message || activeShot.prompt}</p></div><span className="active-shot-status">{activeShot.live?.pct || 0}%</span></div>}
    <div className="section-heading"><div><span className="eyebrow">SHOT QUEUE</span><h2>In story order</h2><p>Completed shots stay in order; failed hand-offs stop the next generation.</p></div><span className="reference-chip">{completed} / {shots.length} READY</span></div>
    {shots.length ? <div className="queue-list">{shots.map((shot, index) => <article key={shot.id} className={`queue-item panel queue-${shot.status}`}><span className="queue-index">{String(index + 1).padStart(3, '0')}</span><span className={`queue-state queue-state-${shot.status}`}>{LABELS[shot.status] || shot.status}</span><div className="queue-copy"><strong>{shot.seconds}s · Scene {shot.scene}</strong><p>{shot.prompt}</p>{shot.errorMessage && <small className="warning-text">{shot.errorMessage}</small>}{shot.live?.message && <small>{shot.live.message}</small>}<div className="queue-ref-tags">{(shot.characterRefs || []).map(name => <span key={name}>◉ {name}</span>)}{shot.firstFrameUrl && <span>↳ Previous frame attached</span>}</div></div><div className="queue-progress"><i style={{ width: `${shot.live?.pct ?? (shot.status === 'completed' ? 100 : 0)}%` }} /></div></article>)}</div> : <div className="empty-state panel"><strong>Your render queue is empty</strong><p>Ask the Director to make a shot plan, review it, and add the shots to this queue.</p></div>}
    <div className="quiet-note"><span>Continuity note</span> A final-frame hand-off helps preserve pose, framing, and lighting, but it cannot guarantee a perfect seamless or truly uncut result between AI-generated clips.</div>
  </div>;
}