import React, { useEffect, useState } from 'react';

export default function TimelineView({ project }) {
  const [shots, setShots] = useState([]);
  const [assembly, setAssembly] = useState({ running: false, phase: 'Ready to assemble', progress: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!project) return;
    let active = true;
    const load = async () => {
      try {
        const [shotResponse, assemblyResponse] = await Promise.all([
          fetch(`/api/farm/status/${project.id}`), fetch(`/api/assembly/${project.id}`),
        ]);
        const [shotData, assemblyData] = await Promise.all([shotResponse.json(), assemblyResponse.json()]);
        if (!active) return;
        if (shotResponse.ok) setShots(shotData);
        if (assemblyResponse.ok) setAssembly(assemblyData);
      } catch { /* The next poll will refresh the local status. */ }
    };
    load(); const timer = setInterval(load, 2500);
    return () => { active = false; clearInterval(timer); };
  }, [project]);

  const completed = shots.filter(shot => shot.status === 'completed' && shot.mediaUrl);
  const totalSeconds = completed.reduce((sum, shot) => sum + (Number(shot.seconds) || 0), 0);
  const allReady = shots.length > 0 && completed.length === shots.length;

  const assemble = async () => {
    if (!project || !allReady || busy || assembly.running) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/assembly/${project.id}`, { method: 'POST' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not start film assembly.');
      setAssembly(current => ({ ...current, running: true, phase: 'Preparing clips', message: `Joining ${result.total} clips in story order.`, progress: 0 }));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  if (!project) return <div className="empty-state panel"><strong>Open a film to build its final cut</strong><p>The Timeline assembles the clips from the selected film project.</p></div>;
  return <div className="view-stack fade-in">
    <div className="page-intro"><span className="eyebrow">STEP 05 · FILM & EXPORT</span><h1>One complete film, ready to watch.</h1><p>Preview the ordered clips, then let FFmpeg join them into one MP4. The assembly includes every completed shot in scene order.</p></div>
    <section className="panel assembly-panel"><div className="assembly-copy"><span className="eyebrow">FULL-LENGTH ASSEMBLY</span><h2>{assembly.outputUrl ? 'Your film master is ready' : 'Build the complete cut'}</h2><p>{assembly.message || (allReady ? 'All clips are ready. Assemble them into a single playable MP4.' : 'Render every planned clip first so the exported film includes the full runtime.')}</p><div className="assembly-stats"><span><b>{completed.length}</b> / {shots.length} clips ready</span><span><b>{Math.floor(totalSeconds / 60)}:{String(totalSeconds % 60).padStart(2, '0')}</b> assembled runtime</span><span><b>480p</b> source clips</span></div>
      {assembly.running && <div className="assembly-progress"><div><span>{assembly.phase || 'Assembling'}</span><b>{assembly.progress || 0}%</b></div><div className="progress-track"><i style={{ width: `${assembly.progress || 0}%` }} /></div><small>Large films take longer while clips download and FFmpeg prepares the master.</small></div>}
      {assembly.error && <div className="inline-error" role="alert">{assembly.error}{/ffmpeg/i.test(assembly.error) && <span> Install FFmpeg and make sure it is available on PATH, then try again.</span>}</div>}
      {error && <div className="inline-error" role="alert">{error}</div>}
      <div className="form-footer"><span>{allReady ? 'This export contains the full planned sequence.' : `${shots.length - completed.length} clip${shots.length - completed.length === 1 ? '' : 's'} still need to finish.`}</span><button className="button-primary" onClick={assemble} disabled={!allReady || busy || assembly.running}>{assembly.running ? 'Assembling…' : busy ? 'Starting…' : 'Assemble full film'} <span>✦</span></button></div>
    </div></section>

    {assembly.outputUrl && <section className="panel master-preview"><div className="section-heading compact-heading"><div><span className="eyebrow">MASTER PREVIEW</span><h2>Full film</h2></div><a className="button-secondary" href={assembly.outputUrl} download={`${project.name || 'film'}-master.mp4`}>Download MP4 <span>↓</span></a></div><video src={assembly.outputUrl} controls playsInline preload="metadata" /><p>Assembled from {completed.length} clips in scene order. If you render more clips later, assemble again to create a new master file.</p></section>}

    <div className="section-heading"><div><span className="eyebrow">SHOT SEQUENCE</span><h2>Clip-by-clip preview</h2><p>Final frames are used as the next shot’s opening reference when rendering.</p></div><span className="reference-chip">{completed.length} READY</span></div>
    {completed.length ? <div className="timeline-grid">{completed.map((shot, index) => <article key={shot.id} className="timeline-clip panel"><div className="timeline-video"><video src={shot.mediaUrl} controls preload="metadata" playsInline /><span>SHOT {String(index + 1).padStart(3, '0')}</span></div><div className="timeline-clip-copy"><div><b>{shot.seconds}s</b><span>Scene {shot.scene}</span></div><p>{shot.prompt}</p>{shot.errorMessage && <small className="warning-text">Continuity hand-off needs attention: {shot.errorMessage}</small>}</div></article>)}</div> : <div className="empty-state panel"><strong>No finished clips yet</strong><p>Generate the shot plan and render clips in step 04. The full film export unlocks when every planned clip is ready.</p></div>}
  </div>;
}