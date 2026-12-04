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
  { id: 'characters', step: '02', label: 'Cast & references', hint: 'Lock in your cast' },
  { id: 'director', step: '03', label: 'Director', hint: 'Shape the shot plan' },
  { id: 'farm', step: '04', label: 'Render', hint: 'One connected clip at a time' },
  { id: 'timeline', step: '05', label: 'Film & export', hint: 'Preview the full cut' },
];
const TUTORIAL = [
  { title: 'Start with one film idea', text: 'Create a project and choose its runtime. Longer stories are planned in one-minute chapters so the Director can keep the plot organized.' },
  { title: 'Build your cast bible', text: 'Add a character name, a few specific identity details, and a clear reference image. The render queue attaches the selected character images to every relevant shot.' },
  { title: 'Review the director’s plan', text: 'The Director breaks the story into short shots, each capped at six seconds. Check the cast, action, lighting, camera move, and continuity before adding shots to the queue.' },
  { title: 'Render as a continuity chain', text: 'Only one video generation runs at a time. The last frame from each finished clip is uploaded as the next clip’s opening reference. If a clip or frame extraction fails, rendering pauses instead of silently breaking the chain.' },
  { title: 'Assemble the complete film', text: 'After clips are ready, build one MP4 with FFmpeg, watch the assembled result, and export the master file. AI video can still show a visible join; the shared frame improves continuity but cannot guarantee a perfect uncut take.' },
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
  const [showTutorial, setShowTutorial] = useState(() => !localStorage.getItem('ce_tutorial'));
  const [tutorialStep, setTutorialStep] = useState(0);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    const initialize = async () => {
      try {
        // Older builds saved credentials in browser storage. Move them to this local server once,
        // then remove the browser copy; the server never sends the secret values back.
        const legacy = localStorage.getItem('ce_auth');
        if (legacy) {
          try {
            const saved = JSON.parse(legacy);
            const response = await fetch('/api/settings', {
              method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ cookie: saved.cookie || '', bearer: saved.bearer || '', geminiApiKey: saved.gemini || '' }),
            });
            if (response.ok) localStorage.removeItem('ce_auth');
          } catch { /* Keep the old entry so the user can retry after the local server starts. */ }
        }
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
  const openProject = (nextProject) => { setProject(nextProject); setView('project'); };
  const finishTutorial = () => {
    setShowTutorial(false);
    localStorage.setItem('ce_tutorial', '1');
  };
  const goToStep = (id) => {
    setView(id);
    if (id === 'dashboard') setProject(null);
    if (id !== 'dashboard' && !project) setNotice('Create a film first, then these steps will use it.');
    else setNotice('');
  };
  const activeNav = NAV.find(item => item.id === view);

  return (
    <div className="studio-shell">
      <div className="ambient ambient-one" /><div className="ambient ambient-two" />
      <aside className="studio-sidebar">
        <button className="brand-lockup" onClick={() => goToStep('dashboard')} aria-label="Cinema Engine home">
          <span className="brand-mark"><span /><span /><span /></span>
          <span><strong>CINEMA<span className="brand-accent">ENGINE</span></strong><small>AI FILM STUDIO</small></span>
        </button>
        <div className="sidebar-kicker">YOUR WORKSPACE</div>
        <nav className="workflow-nav" aria-label="Film workflow">
          {NAV.map(item => {
            const current = view === item.id || (item.id === 'dashboard' && view === 'project');
            return <button key={item.id} className={`nav-step ${current ? 'active' : ''}`} onClick={() => goToStep(item.id)}>
              <span className="nav-number">{item.step}</span>
              <span className="nav-copy"><strong>{item.label}</strong><small>{item.hint}</small></span>
              <span className="nav-arrow">›</span>
            </button>;
          })}
        </nav>
        <div className="sidebar-spacer" />
        {project && <div className="current-film-card">
          <span className="live-dot" /><div><small>OPEN FILM</small><strong>{project.name}</strong><span>{Math.round(project.targetSeconds || 60)} sec target</span></div>
        </div>}
        <div className="connection-card">
          <div className="connection-heading"><span className={`live-dot ${auth.ideaConnected ? '' : 'offline'}`} /> IDEA.AI SESSION</div>
          <span className="connection-state">{auth.ideaConnected ? 'Ready for renders' : 'Connect in Settings'}</span>
        </div>
        <button className="sidebar-settings" onClick={() => setView('settings')}><span className="settings-glyph">⚙</span> Settings & connections</button>
        <button className="tutorial-link" onClick={() => { setTutorialStep(0); setShowTutorial(true); }}>? <span>Open the quick guide</span></button>
        <div className="sidebar-version">LOCAL STUDIO <span>•</span> PRIVATE BY DEFAULT</div>
      </aside>

      <main className="studio-main">
        <header className="topbar">
          <div className="breadcrumbs"><span>Studio</span><b>/</b><strong>{activeNav?.label || 'Project overview'}</strong>{project && <><b>/</b><span>{project.name}</span></>}</div>
          <div className="topbar-right"><span className="local-pill"><span className="live-dot" /> LOCAL PROJECT</span><button className="icon-button" onClick={() => { setTutorialStep(0); setShowTutorial(true); }} aria-label="Open guide">?</button></div>
        </header>
        {notice && <div className="notice-banner" role="status">{notice}<button onClick={() => setNotice('')}>Dismiss</button></div>}
        <section className="page-content" key={`${view}-${project?.id || 'none'}`}>
          {view === 'dashboard' && <Dashboard onOpen={openProject} />}
          {view === 'project' && <ProjectView project={project} onNavigate={goToStep} />}
          {view === 'characters' && <CharactersView project={project} />}
          {view === 'director' && <DirectorView project={project} setProject={setProject} auth={auth} />}
          {view === 'farm' && <FarmView project={project} auth={auth} />}
          {view === 'timeline' && <TimelineView project={project} />}
          {view === 'settings' && <SettingsView auth={auth} setAuth={setAuth} onSaved={refreshAuth} />}
        </section>
      </main>

      {showTutorial && <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) finishTutorial(); }}>
        <section className="guide-modal" role="dialog" aria-modal="true" aria-labelledby="guide-title">
          <div className="guide-art"><div className="guide-filmstrip"><span /><span /><span /><span /></div><div className="guide-orb" /><div className="guide-play">▶</div><span className="guide-label">THE SHORT FILM WORKFLOW</span></div>
          <div className="guide-body">
            <div className="guide-topline"><span>QUICK START</span><button className="icon-button" onClick={finishTutorial} aria-label="Close guide">×</button></div>
            <div className="guide-progress">{TUTORIAL.map((_, index) => <i key={index} className={index <= tutorialStep ? 'complete' : ''} />)}</div>
            <span className="eyebrow">STEP {String(tutorialStep + 1).padStart(2, '0')} / {String(TUTORIAL.length).padStart(2, '0')}</span>
            <h2 id="guide-title">{TUTORIAL[tutorialStep].title}</h2><p>{TUTORIAL[tutorialStep].text}</p>
            <div className="guide-actions"><button className="text-button" onClick={finishTutorial}>Skip guide</button><div>{tutorialStep > 0 && <button className="button-secondary" onClick={() => setTutorialStep(step => step - 1)}>Back</button>}<button className="button-primary" onClick={() => tutorialStep === TUTORIAL.length - 1 ? finishTutorial() : setTutorialStep(step => step + 1)}>{tutorialStep === TUTORIAL.length - 1 ? 'Start creating' : 'Continue'} <span>→</span></button></div></div>
          </div>
        </section>
      </div>}
    </div>
  );
}