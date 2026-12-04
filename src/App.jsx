import React, { useEffect, useState } from 'react';
import Dashboard from './views/Dashboard.jsx';
import ProjectView from './views/ProjectView.jsx';
import DirectorView from './views/DirectorView.jsx';
import CharactersView from './views/CharactersView.jsx';
import FarmView from './views/FarmView.jsx';
import TimelineView from './views/TimelineView.jsx';
import SettingsView from './views/SettingsView.jsx';

const NAV = [
  { id: 'dashboard', step: '01', label: 'Projects', hint: 'Start or open a film' },
  { id: 'characters', step: '02', label: 'Cast & refs', hint: 'Lock face & wardrobe' },
  { id: 'director', step: '03', label: 'Director', hint: 'Plan 1-min chapters' },
  { id: 'farm', step: '04', label: 'Render chain', hint: 'One connected clip at a time' },
  { id: 'timeline', step: '05', label: 'Full film', hint: 'Auto FFmpeg preview & export' },
];

const TUTORIAL_STEPS = [
  {
    step: '01',
    title: 'Lock your cast and visual look',
    summary: 'Upload a sharp portrait for each character plus any reference photos or clips. Every shot attaches these portraits so Seedance 2.0 keeps the same face, hair, and wardrobe.',
    visual: ['Portrait Upload', 'Character Bible', 'Style Reference'],
  },
  {
    step: '02',
    title: 'Direct realistic 1-minute chapters',
    summary: 'Choose any runtime from 30 seconds up to 60 minutes. The Director outlines the full story arc, then writes 1-minute chapters broken into 1–6 second live-action shots with real 35mm optical camera cues.',
    visual: ['Story Arc', '1-Min Chapters', '6s Shot Briefs'],
  },
  {
    step: '03',
    title: 'Render sequentially, frame to frame',
    summary: 'Clips never run concurrently. Shot 1 renders at 480p (up to 6s), FFmpeg extracts its exact final frame, and Shot 2 opens directly from that frame while keeping your character references attached.',
    visual: ['Shot 01 (6s)', 'Final Frame JPG', 'Shot 02 First Frame'],
  },
  {
    step: '04',
    title: 'Auto-assemble one continuous film',
    summary: 'When the final shot completes, FFmpeg automatically joins every clip in scene order into a single playable MP4 with an interactive scene cue timeline.',
    visual: ['FFmpeg Normalize', 'Concatenate', 'Full Film MP4'],
  },
];

async function readStatus() {
  const response = await fetch('/api/settings');
  if (!response.ok) throw new Error('Settings service is unavailable.');
  return response.json();
}

export default function App() {
  const [view, setView] = useState('dashboard');
  const [project, setProject] = useState(null);
  const [auth, setAuth] = useState({ ideaConnected: false, geminiConfigured: false, loading: true });
  const [showTutorial, setShowTutorial] = useState(false);
  const [tutorialStep, setTutorialStep] = useState(0);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    const initialize = async () => {
      try {
        const status = await readStatus();
        if (active) setAuth({ ...status, loading: false });
      } catch {
        if (active) setAuth({ ideaConnected: false, geminiConfigured: false, loading: false });
      }
    };
    initialize();
    return () => { active = false; };
  }, []);

  const refreshAuth = async () => {
    try { setAuth({ ...(await readStatus()), loading: false }); }
    catch { setAuth(current => ({ ...current, loading: false })); }
  };

  const openProject = (nextProject) => {
    setProject(nextProject);
    setView('project');
    setNotice('');
  };

  const goToStep = (id) => {
    setView(id);
    if (id === 'dashboard') setProject(null);
    if (id !== 'dashboard' && id !== 'settings' && !project) {
      setNotice('Select or create a film project first so this workspace step has a film to work on.');
    } else {
      setNotice('');
    }
  };

  const activeNav = NAV.find(item => item.id === view);

  return (
    <div className="studio-shell">
      <aside className="studio-sidebar">
        <button className="brand-lockup" onClick={() => goToStep('dashboard')} aria-label="Cinema Engine home">
          <span className="brand-mark" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <rect x="2" y="4" width="20" height="16" rx="2" />
              <path d="M10 9l5 3-5 3V9z" fill="currentColor" stroke="none" />
            </svg>
          </span>
          <span className="brand-name">Cinema Engine</span>
        </button>

        <div className="sidebar-section-label">Production workflow</div>
        <nav className="workflow-nav" aria-label="Film workflow">
          {NAV.map(item => {
            const current = view === item.id || (item.id === 'dashboard' && view === 'project');
            return (
              <button key={item.id} className={`nav-step ${current ? 'active' : ''}`} onClick={() => goToStep(item.id)}>
                <span className="nav-number tabular-nums">{item.step}</span>
                <span className="nav-copy">
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </span>
                <span className="nav-arrow" aria-hidden="true">›</span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-spacer" />

        {project && (
          <div className="sidebar-film-summary">
            <small>Active film</small>
            <strong>{project.name}</strong>
            <span className="tabular-nums">
              {Math.round(project.targetSeconds || 60)}s target · Seedance 480p
            </span>
          </div>
        )}

        <button
          className={`sidebar-action-link ${view === 'settings' ? 'active' : ''}`}
          onClick={() => setView('settings')}
        >
          <span>Settings & connections</span>
          <span className="tabular-nums text-xs text-zinc-400">
            {auth.ideaConnected && auth.geminiConfigured ? 'Ready' : 'Setup'}
          </span>
        </button>

        <button
          className="sidebar-action-link"
          onClick={() => { setTutorialStep(0); setShowTutorial(true); }}
        >
          <span>How continuity works</span>
          <span className="text-xs text-amber">Guide</span>
        </button>
      </aside>

      <main className="studio-main">
        <header className="topbar">
          <div className="topbar-breadcrumbs">
            <span>Studio</span>
            <span aria-hidden="true">/</span>
            <strong>{view === 'settings' ? 'Settings' : activeNav?.label || 'Overview'}</strong>
            {project && view !== 'dashboard' && view !== 'settings' && (
              <>
                <span aria-hidden="true">/</span>
                <span className="crumb-film">{project.name}</span>
              </>
            )}
          </div>

          <nav className="topbar-nav-links" aria-label="Quick sections">
            <button className={`topbar-link ${view === 'characters' ? 'active' : ''}`} onClick={() => goToStep('characters')}>Cast</button>
            <button className={`topbar-link ${view === 'director' ? 'active' : ''}`} onClick={() => goToStep('director')}>Director</button>
            <button className={`topbar-link ${view === 'farm' ? 'active' : ''}`} onClick={() => goToStep('farm')}>Render</button>
            <button className={`topbar-link ${view === 'timeline' ? 'active' : ''}`} onClick={() => goToStep('timeline')}>Timeline</button>
          </nav>

          <div className="topbar-cta-wrap">
            <button className="btn-cinema-secondary" onClick={() => { setTutorialStep(0); setShowTutorial(true); }}>
              How it works
            </button>
          </div>
        </header>

        <section className="page-content" key={`${view}-${project?.id || 'none'}`}>
          {notice && (
            <div className="alert-warning mb-6 flex items-center justify-between gap-4" role="status">
              <span>{notice}</span>
              <button className="text-xs underline shrink-0" onClick={() => setNotice('')}>Dismiss</button>
            </div>
          )}

          {view === 'dashboard' && <Dashboard onOpen={openProject} onOpenGuide={() => { setTutorialStep(0); setShowTutorial(true); }} />}
          {view === 'project' && <ProjectView project={project} onNavigate={goToStep} onDeleted={() => { setProject(null); setView('dashboard'); }} />}
          {view === 'characters' && <CharactersView project={project} onNavigate={goToStep} />}
          {view === 'director' && <DirectorView project={project} setProject={setProject} auth={auth} onNavigate={goToStep} />}
          {view === 'farm' && <FarmView project={project} auth={auth} onNavigate={goToStep} />}
          {view === 'timeline' && <TimelineView project={project} onNavigate={goToStep} />}
          {view === 'settings' && <SettingsView auth={auth} setAuth={setAuth} onSaved={refreshAuth} />}
        </section>
      </main>

      {showTutorial && (
        <div
          className="modal-backdrop fade-in"
          role="presentation"
          onMouseDown={event => { if (event.target === event.currentTarget) setShowTutorial(false); }}
        >
          <section className="surface-elevated w-full max-w-2xl overflow-hidden shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="guide-title">
            <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
              <div className="meta-line">
                <span className="font-semibold text-white">Continuity Workflow Guide</span>
                <span className="meta-sep">·</span>
                <span className="tabular-nums text-xs text-zinc-400">Step {tutorialStep + 1} of {TUTORIAL_STEPS.length}</span>
              </div>
              <button className="btn-cinema-ghost text-sm" onClick={() => setShowTutorial(false)} aria-label="Close guide">Close</button>
            </div>

            <div className="p-6 space-y-6">
              <div className="grid grid-cols-4 gap-2">
                {TUTORIAL_STEPS.map((item, idx) => (
                  <button
                    key={item.step}
                    onClick={() => setTutorialStep(idx)}
                    className={`rounded-lg border px-3 py-2 text-left transition-all ${
                      idx === tutorialStep
                        ? 'border-amber/60 bg-amber/10 text-white'
                        : 'border-white/10 bg-black/30 text-zinc-400 hover:text-white'
                    }`}
                  >
                    <span className="block font-mono text-[11px] text-amber">{item.step}</span>
                    <span className="block truncate text-xs font-medium mt-0.5">{item.visual[0]}</span>
                  </button>
                ))}
              </div>

              <div className="rounded-xl border border-white/10 bg-black/50 p-5">
                <div className="flex items-center justify-between gap-3">
                  {TUTORIAL_STEPS[tutorialStep].visual.map((node, i) => (
                    <React.Fragment key={node}>
                      <div className="flex-1 rounded-lg border border-white/10 bg-studio px-3 py-3 text-center">
                        <span className="block font-mono text-[11px] text-amber">0{i + 1}</span>
                        <span className="mt-1 block text-xs font-semibold text-white">{node}</span>
                      </div>
                      {i < 2 && <div className="chain-connector-line w-8 shrink-0" aria-hidden="true" />}
                    </React.Fragment>
                  ))}
                </div>
              </div>

              <div>
                <h2 id="guide-title" className="text-xl font-bold text-white">{TUTORIAL_STEPS[tutorialStep].title}</h2>
                <p className="mt-2 text-sm leading-relaxed text-zinc-300">{TUTORIAL_STEPS[tutorialStep].summary}</p>
              </div>

              <div className="flex items-center justify-between border-t border-white/10 pt-4">
                <button className="btn-cinema-ghost" onClick={() => setShowTutorial(false)}>Close guide</button>
                <div className="flex items-center gap-3">
                  {tutorialStep > 0 && (
                    <button className="btn-cinema-secondary" onClick={() => setTutorialStep(s => s - 1)}>Back</button>
                  )}
                  <button
                    className="btn-cinema-primary"
                    onClick={() => tutorialStep === TUTORIAL_STEPS.length - 1 ? setShowTutorial(false) : setTutorialStep(s => s + 1)}
                  >
                    {tutorialStep === TUTORIAL_STEPS.length - 1 ? 'Start creating' : 'Next step'} →
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}