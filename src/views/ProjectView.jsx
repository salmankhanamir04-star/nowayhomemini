import React, { useEffect, useState } from 'react';
import { STUDIO_IMAGES } from '../assets/studioImages.js';

export default function ProjectView({ project, onNavigate, onDeleted }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const loadProject = async () => {
    if (!project) return;
    const response = await fetch(`/api/projects/${project.id}`);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not open this film.');
    setData(result);
  };

  useEffect(() => {
    let active = true;
    if (!project) return;
    loadProject().catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [project?.id]);

  const clearGenerations = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(`/api/projects/${project.id}/shots?resetPlan=1`, { method: 'DELETE' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not clear previous generations.');
      setConfirmClear(false);
      await loadProject();
      setNotice('Cleared all old shots, cached frames, and previous plan. Ready to generate fresh Seedance 2.0 shots.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const deleteProject = async () => {
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/projects/${project.id}`, { method: 'DELETE' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not delete project.');
      onDeleted?.();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  if (!project) {
    return (
      <div className="surface-panel p-10 text-center">
        <strong className="block text-base font-semibold">Choose a film first</strong>
        <p className="mt-2 text-sm text-zinc-400">Open a film project from Projects to manage its cast, shot plan, and renders.</p>
      </div>
    );
  }
  if (error && !data) return <div className="alert-error" role="alert">{error}</div>;
  if (!data) {
    return (
      <div className="surface-panel flex items-center gap-3 p-6 text-sm text-zinc-300">
        <span className="spinner" /> Loading your film workspace…
      </div>
    );
  }

  const shots = data.shots || [];
  const done = shots.filter(shot => shot.status === 'completed').length;
  const characters = data.characters || [];
  const refs = data.refs || [];
  const pct = shots.length ? Math.round((done / shots.length) * 100) : 0;

  const next = !characters.length ? 'characters' : !shots.length ? 'director' : done < shots.length ? 'farm' : 'timeline';
  const nextLabel = {
    characters: 'Add your cast portrait',
    director: 'Generate shot plan',
    farm: 'Continue sequential render',
    timeline: 'Preview & export full film',
  }[next];

  const stages = [
    {
      step: '02',
      title: 'Cast & references',
      detail: `${characters.length} character${characters.length === 1 ? '' : 's'} · ${refs.length} film ref${refs.length === 1 ? '' : 's'}`,
      image: STUDIO_IMAGES.workflowCastStage,
      id: 'characters',
    },
    {
      step: '03',
      title: 'Director shot plan',
      detail: `${shots.length} shot${shots.length === 1 ? '' : 's'} queued · 1-min chapters`,
      image: STUDIO_IMAGES.workflowDirectorStage,
      id: 'director',
    },
    {
      step: '04',
      title: 'Sequential render chain',
      detail: `${done} of ${shots.length} clips complete · 480p`,
      image: STUDIO_IMAGES.workflowChainStage,
      id: 'farm',
    },
    {
      step: '05',
      title: 'Full-film FFmpeg cut',
      detail: data.latestMasterUrl ? 'Master MP4 assembled' : 'Join clips into one film',
      image: STUDIO_IMAGES.workflowMasterStage,
      id: 'timeline',
    },
  ];

  return (
    <div className="view-stack fade-in">
      <section className="surface-panel p-6 md:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
        <div className="space-y-3 max-w-2xl">
          <div className="meta-line">
            <span className="text-amber font-semibold">Film Overview</span>
            <span className="meta-sep">·</span>
            <span className="tabular-nums">{Math.round(data.targetSeconds || 60)}s target</span>
            <span className="meta-sep">·</span>
            <span>{data.refilmSourceUrl || data.refilmMode ? 'Refilming MP4 · 6s parts' : 'Seedance 2.0 + MiniMax H3 · 480p'}</span>
          </div>
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-white">{data.name}</h1>
          <p className="text-sm md:text-base text-zinc-300 leading-relaxed">{data.subject || 'Add your story idea or upload an MP4 in Step 03.'}</p>
          {data.referenceQuery && (
            <p className="text-xs text-cyan-300/90">
              Visual reference: <span className="text-zinc-200">{data.referenceQuery}</span>
            </p>
          )}
        </div>

        <div className="flex items-center gap-5 shrink-0 rounded-xl border border-white/10 bg-black/40 px-5 py-4">
          <div className="text-right">
            <span className="block font-mono text-2xl font-bold text-white tabular-nums">{pct}%</span>
            <span className="block text-xs text-zinc-400 tabular-nums">{done} / {shots.length} clips ready</span>
          </div>
          <button className="btn-cinema-primary" onClick={() => onNavigate(next)}>
            {nextLabel} →
          </button>
        </div>
      </section>

      {error && <div className="alert-error" role="alert">{error}</div>}
      {notice && <div className="alert-success" role="status">{notice}</div>}

      <div className="section-header">
        <div>
          <span className="kicker">Production stages</span>
          <h2>Follow the 4-stage cinema pipeline</h2>
          <p>Each stage prepares the references needed for seamless frame-by-frame continuity.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {stages.map(stage => (
          <button
            key={stage.id}
            onClick={() => onNavigate(stage.id)}
            className="surface-panel group overflow-hidden text-left transition-all hover:border-amber/40 hover:-translate-y-0.5 flex flex-col sm:flex-row items-stretch"
          >
            <div className="relative sm:w-44 h-36 sm:h-auto shrink-0 overflow-hidden bg-black">
              <img
                src={stage.image}
                alt={stage.title}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
            </div>
            <div className="flex-1 p-5 flex flex-col justify-between gap-3">
              <div>
                <span className="font-mono text-xs text-amber">{stage.step}</span>
                <h3 className="mt-1 text-base font-bold text-white">{stage.title}</h3>
                <p className="mt-1 text-xs text-zinc-400 tabular-nums">{stage.detail}</p>
              </div>
              <span className="text-xs font-semibold text-amber group-hover:translate-x-1 transition-transform">
                Open stage →
              </span>
            </div>
          </button>
        ))}
      </div>

      {data.styleBible && (
        <section className="surface-panel p-6">
          <span className="block text-xs font-semibold text-amber">Visual Look & Camera Bible</span>
          <p className="mt-2 text-sm text-zinc-300 leading-relaxed">{data.styleBible}</p>
        </section>
      )}

      {/* Project Management Actions */}
      <section className="surface-panel p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <strong className="block text-sm font-semibold text-white">Manage film project</strong>
          <span className="block text-xs text-zinc-400">Clear old shots to test fresh Seedance 2.0 prompts, or permanently delete this project.</span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {(shots.length > 0 || data.screenplay || data.latestMasterUrl) && (
            confirmClear ? (
              <div className="flex items-center gap-2">
                <button className="btn-danger-inline" onClick={clearGenerations} disabled={busy}>Confirm clear shots</button>
                <button className="btn-cinema-ghost text-xs" onClick={() => setConfirmClear(false)} disabled={busy}>Cancel</button>
              </div>
            ) : (
              <button className="btn-cinema-secondary text-xs" onClick={() => setConfirmClear(true)} disabled={busy}>
                Clear old generations
              </button>
            )
          )}

          {confirmDelete ? (
            <div className="flex items-center gap-2">
              <button className="btn-danger-inline" onClick={deleteProject} disabled={busy}>Confirm delete project</button>
              <button className="btn-cinema-ghost text-xs" onClick={() => setConfirmDelete(false)} disabled={busy}>Cancel</button>
            </div>
          ) : (
            <button className="btn-cinema-ghost text-xs text-red-300 hover:text-red-200" onClick={() => setConfirmDelete(true)} disabled={busy}>
              Delete project
            </button>
          )}
        </div>
      </section>
    </div>
  );
}