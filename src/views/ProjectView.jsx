import React, { useEffect, useState } from 'react';

export default function ProjectView({ project, onNavigate }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    if (!project) return;
    fetch(`/api/projects/${project.id}`).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not open this film.');
      if (active) setData(result);
    }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [project?.id]);

  if (!project) return <div className="empty-state panel"><strong>Choose a film first</strong><p>Open a project from the Projects step to continue your workflow.</p></div>;
  if (error) return <div className="inline-error" role="alert">{error}</div>;
  if (!data) return <div className="loading-card panel"><span className="spinner" /> Loading your film…</div>;

  const shots = data.shots || [];
  const done = shots.filter(shot => shot.status === 'completed').length;
  const characters = data.characters || [];
  const next = !characters.length ? 'characters' : !shots.length ? 'director' : done < shots.length ? 'farm' : 'timeline';
  const nextLabel = { characters: 'Add your cast', director: 'Build the shot plan', farm: 'Continue rendering', timeline: 'Preview your film' }[next];

  return <div className="view-stack fade-in">
    <section className="project-hero panel"><div><span className="eyebrow">FILM OVERVIEW</span><h1>{data.name}</h1><p>{data.subject || 'Your story idea will appear here.'}</p><div className="project-hero-tags"><span>{Math.round(data.targetSeconds || 60)} sec target</span><span>Seedance · 480p · max 6 sec per clip</span><span>Sequential continuity</span></div></div><div className="project-progress"><div className="progress-ring" style={{ '--progress': shots.length ? `${Math.round(done / shots.length * 100)}%` : '0%' }}><span>{shots.length ? Math.round(done / shots.length * 100) : 0}<small>%</small></span></div><span>{done} of {shots.length} clips ready</span></div></section>
    <div className="section-heading"><div><span className="eyebrow">YOUR WORKFLOW</span><h2>Next up: {nextLabel}</h2><p>Each step sets up the next one—no technical setup required.</p></div><button className="button-primary" onClick={() => onNavigate(next)}>{nextLabel} <span>→</span></button></div>
    <div className="workflow-cards">
      {[['02', 'Cast & references', `${characters.length} character${characters.length === 1 ? '' : 's'} added`, 'characters'], ['03', 'Director shot plan', `${shots.length} shots in your queue`, 'director'], ['04', 'Sequential render', `${done} clips completed`, 'farm'], ['05', 'Full-film preview', 'Assemble and export one MP4', 'timeline']].map(([step, title, detail, id]) => <button key={id} className="workflow-card panel" onClick={() => onNavigate(id)}><span className="workflow-card-step">{step}</span><span className="workflow-card-copy"><strong>{title}</strong><small>{detail}</small></span><b>→</b></button>)}
    </div>
    {data.styleBible && <section className="panel style-note"><span className="eyebrow">LOOK & FEEL</span><p>{data.styleBible}</p></section>}
  </div>;
}