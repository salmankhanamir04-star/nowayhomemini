import React, { useEffect, useMemo, useState } from 'react';

const DURATIONS = [30, 60, 120, 300, 600, 1800, 3600];
const durationLabel = seconds => seconds >= 3600 ? '60 min' : seconds >= 60 ? `${seconds / 60} min` : `${seconds} sec`;

function characterNamesForShot(shot, characters) {
  if (!characters.length) return [];
  const normalize = value => String(value || '').trim().toLocaleLowerCase();
  const wanted = new Set((Array.isArray(shot.characters) ? shot.characters : []).map(normalize));
  const matched = characters.filter(character => wanted.has(normalize(character.name))).map(character => character.name);
  return matched.length ? matched : characters.map(character => character.name);
}

function exactChapter(scenes, targetSeconds, characters = []) {
  const flat = (scenes || []).flatMap(scene => (scene.shots || []).map(shot => ({ scene, shot })));
  if (!flat.length) throw new Error('The Director returned no shots for this chapter. Try generating it again.');
  let remaining = targetSeconds;
  const accepted = [];
  for (const entry of flat) {
    if (remaining <= 0) break;
    const wanted = Math.max(1, Math.min(6, Math.round(Number(entry.shot.seconds) || 6)));
    const seconds = Math.min(wanted, remaining);
    accepted.push({ ...entry, shot: { ...entry.shot, seconds, characters: characterNamesForShot(entry.shot, characters) } });
    remaining -= seconds;
  }
  let last = accepted[accepted.length - 1];
  while (remaining > 0) {
    const seconds = Math.min(6, remaining);
    accepted.push({
      scene: last.scene,
      shot: {
        ...last.shot,
        id: `${last.shot.id || 'continued'}-cont-${accepted.length}`,
        seconds,
        prompt: `${last.shot.prompt} Continue the same action directly from the previous clip’s final frame. Preserve the exact character identity, wardrobe, camera position, light direction, and set geography; move the story forward naturally.`,
      },
    });
    remaining -= seconds;
  }
  const byScene = new Map();
  for (const entry of accepted) {
    const key = entry.scene.scene ?? entry.scene.title ?? 'scene';
    if (!byScene.has(key)) byScene.set(key, { ...entry.scene, shots: [] });
    byScene.get(key).shots.push(entry.shot);
  }
  return [...byScene.values()];
}

function continuitySummary(scenes) {
  const lastScene = scenes?.[scenes.length - 1];
  const lastShot = lastScene?.shots?.[lastScene.shots.length - 1];
  if (!lastShot) return '';
  return `Last scene: ${lastScene.title || ''}. ${lastScene.summary || ''} Last shot: ${lastShot.prompt || ''} Continuity: ${lastShot.continuity || ''}`.slice(0, 1200);
}

export default function DirectorView({ project, setProject, auth }) {
  const [subject, setSubject] = useState(project?.subject || '');
  const [target, setTarget] = useState(Number(project?.targetSeconds || 60));
  const [characters, setCharacters] = useState([]);
  const [existingShotCount, setExistingShotCount] = useState(0);
  const [refs, setRefs] = useState([]);
  const [screenplay, setScreenplay] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    if (!project) return;
    setSubject(project.subject || '');
    setTarget(Number(project.targetSeconds || 60));
    fetch(`/api/projects/${project.id}`).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load this film.');
      if (!active) return;
      setCharacters(data.characters || []);`r`n      setExistingShotCount(data.shots?.length || 0);
      setRefs(data.refs || []);
      setScreenplay(data.screenplay || null);
    }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [project?.id]);

  const shots = useMemo(() => (screenplay?.scenes || []).flatMap(scene => scene.shots || []), [screenplay]);
  const plannedSeconds = shots.reduce((sum, shot) => sum + (Number(shot.seconds) || 0), 0);
  const totalSegments = Math.ceil(Number(target) / 60);
  const planMatches = screenplay?.requestedSubject === subject.trim() && Number(screenplay?.targetSeconds) === Number(target);
  const generatedSegments = planMatches ? Number(screenplay?.generatedSegments || (screenplay?.isComplete ? totalSegments : 0)) : 0;
  const complete = planMatches && (Number(target) <= 60 ? Boolean(screenplay?.isComplete) : generatedSegments >= totalSegments);

  const saveScreenplay = async (next, titleSubject = subject) => {
    const response = await fetch(`/api/projects/${project.id}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ subject: titleSubject, targetSeconds: Number(target), styleBible: next.styleBible || '', screenplay: next }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'The shot plan could not be saved.');
    setProject(current => ({ ...current, subject: titleSubject, targetSeconds: Number(target) }));
  };

  const direct = async () => {
    if (!project) { setError('Open a film project first.'); return; }
    if (!subject.trim()) { setError('Add a story idea before asking the Director.'); return; }
    if (!auth?.geminiConfigured) { setError('Add a Gemini API key in Settings before using the AI Director.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      const samePlan = screenplay?.requestedSubject === subject.trim() && Number(screenplay?.targetSeconds) === Number(target);
      let current = samePlan ? screenplay : null;
      let outline = current?.outline || null;
      const longFilm = Number(target) > 60;

      if (longFilm && !outline) {
        setMessage('Planning the story arc…');
        const response = await fetch('/api/gemini/outline', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ subject: subject.trim(), characters, targetSeconds: Number(target) }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'The story outline failed.');
        outline = data;
        current = { title: data.title, logline: data.logline, styleBible: data.styleBible, outline, scenes: [], generatedSegments: 0, totalSegments, targetSeconds: Number(target), requestedSubject: subject.trim(), isComplete: false };
        setScreenplay(current);
        await saveScreenplay(current);
      }

      if (!longFilm) {
        setMessage('Directing one short chapter…');
        const response = await fetch('/api/gemini/direct', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ subject: subject.trim(), characters, refs: refs.map(ref => ref.note || ref.filePath).filter(Boolean), targetSeconds: Number(target), segmentTotal: 1, styleBible: current?.styleBible || '' }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'The shot plan failed.');
        const chapterScenes = exactChapter(data.scenes, Number(target), characters).map((scene, sceneIndex) => ({
          ...scene, scene: sceneIndex + 1,
          shots: scene.shots.map((shot, shotIndex) => ({ ...shot, id: `S${String(sceneIndex + 1).padStart(2, '0')}-${String(shotIndex + 1).padStart(2, '0')}` })),
        }));
        const next = { ...data, scenes: chapterScenes, outline: null, generatedSegments: 1, totalSegments: 1, targetSeconds: Number(target), requestedSubject: subject.trim(), isComplete: true };
        setScreenplay(next); await saveScreenplay(next);
        setMessage('Shot plan ready. Review the scenes, then add them to the render queue.');
      } else {
        const segmentTotal = Math.ceil(Number(target) / 60);
        const firstSegment = Math.min(Number(current?.generatedSegments || 0), segmentTotal);
        for (let index = firstSegment; index < segmentTotal; index++) {
          const seconds = Math.min(60, Number(target) - index * 60);
          const beat = outline?.segments?.[index] || {};
          setMessage(`Writing chapter ${index + 1} of ${segmentTotal} · ${shots.length} clips planned so far. This runs one chapter at a time.`);
          const response = await fetch('/api/gemini/direct', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              subject: subject.trim(), characters, refs: refs.map(ref => ref.note || ref.filePath).filter(Boolean),
              targetSeconds: seconds, segmentIndex: index, segmentTotal, segmentSummary: beat.summary || '',
              continuityStart: beat.continuityStart || '', continuityEnd: beat.continuityEnd || '',
              previousContinuity: continuitySummary(current?.scenes || []), styleBible: outline?.styleBible || current?.styleBible || '',
            }),
          });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || `Chapter ${index + 1} failed.`);
          const chapterScenes = exactChapter(data.scenes, seconds, characters);
          const nextScenes = [...(current?.scenes || [])];
          let sceneNumber = nextScenes.length ? Math.max(...nextScenes.map(scene => Number(scene.scene) || 0)) + 1 : 1;
          for (const scene of chapterScenes) {
            const thisScene = sceneNumber++;
            nextScenes.push({
              ...scene, scene: thisScene,
              shots: scene.shots.map((shot, shotIndex) => ({ ...shot, id: `S${String(thisScene).padStart(2, '0')}-${String(shotIndex + 1).padStart(2, '0')}` })),
            });
          }
          current = {
            title: outline?.title || data.title || 'Untitled film',
            logline: outline?.logline || data.logline || '',
            styleBible: outline?.styleBible || data.styleBible || '',
            outline, scenes: nextScenes, generatedSegments: index + 1, totalSegments: segmentTotal,
            targetSeconds: Number(target), requestedSubject: subject.trim(), isComplete: index + 1 === segmentTotal,
          };
          setScreenplay(current);
          await saveScreenplay(current);
        }
        setMessage('All chapters are planned. Review the shot list before rendering.');
      }
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const sendToShots = async () => {
    if (!project || !screenplay || !complete) { setError('Finish the shot plan before adding it to the render queue.'); return; }
    if (existingShotCount) { setError('This film already has a shot queue. Create a new film project for a fresh render sequence.'); return; }
    let remaining = Number(target);
    const allShots = [];
    for (const scene of screenplay.scenes || []) {
      for (const shot of scene.shots || []) {
        if (remaining <= 0) break;
        const seconds = Math.min(6, Math.max(1, Math.round(Number(shot.seconds) || 6)), remaining);
        allShots.push({ scene: scene.scene, prompt: shot.prompt, model: 'seedance', resolution: '480p', aspect: '16:9', seconds, characterRefs: Array.isArray(shot.characters) ? shot.characters : [] });
        remaining -= seconds;
      }
    }
    const last = allShots[allShots.length - 1];
    while (remaining > 0 && last) {
      const seconds = Math.min(6, remaining);
      allShots.push({ ...last, seconds, prompt: `${last.prompt} Continue the action directly from the previous clip’s last frame. Keep character identity, wardrobe, light and screen direction unchanged.` });
      remaining -= seconds;
    }
    if (!allShots.length || remaining > 0) { setError('The shot plan could not be fitted to the selected runtime. Generate it again.'); return; }
    const response = await fetch(`/api/projects/${project.id}/shots`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shots: allShots }),
    });
    const result = await response.json();
    if (!response.ok) { setError(result.error || 'Could not add shots to the render queue.'); return; }
    setMessage(`${result.count} shots added in order · ${Number(target)} seconds planned · 480p · up to 6 seconds per clip.`);
  };

  if (!project) return <div className="empty-state panel"><strong>Open a film to use the Director</strong><p>The Director needs a project, runtime, and story idea.</p></div>;
  return <div className="view-stack fade-in">
    <div className="page-intro"><span className="eyebrow">STEP 03 · AI DIRECTOR</span><h1>Turn the idea into a shootable plan.</h1><p>Short clips are easier to control. Long films are outlined first, then written one minute at a time so story and visual continuity stay manageable.</p></div>
    {!auth?.geminiConfigured && <div className="notice-banner warning-banner">The Director needs a Gemini API key. Add it under Settings & connections before generating a plan.</div>}
    <section className="panel form-panel director-brief">
      <div className="form-grid"><label className="field field-wide"><span>What is the film about?</span><textarea value={subject} onChange={event => setSubject(event.target.value)} rows={3} maxLength={3000} placeholder="Describe the main character, what they want, what gets in the way, and how the ending should feel." /></label><label className="field"><span>Film runtime</span><select value={target} onChange={event => setTarget(Number(event.target.value))}>{DURATIONS.map(seconds => <option key={seconds} value={seconds}>{durationLabel(seconds)}</option>)}</select></label><div className="runtime-summary"><span className="runtime-summary-number">≈ {Math.ceil(Number(target) / 6)}</span><span>clips at up to 6 seconds each<br />480p · sequential rendering</span></div></div>
      <div className="director-cast-strip"><div><span className="eyebrow">CAST & REFERENCES</span><strong>{characters.length ? `${characters.length} character${characters.length === 1 ? '' : 's'} available` : 'No saved characters yet'}</strong><small>{characters.length ? 'The Director tags characters per shot; the render step attaches their reference images.' : 'Add a character in step 02 for stronger identity continuity.'}</small></div><span className={`reference-chip ${characters.some(character => character.imagePath) ? 'reference-ready' : ''}`}>{characters.filter(character => character.imagePath).length} IMAGE REFS</span></div>
      <div className="form-footer"><span>{Number(target) > 60 ? `About ${Math.ceil(Number(target) / 60)} chapters. Longer plans use more AI requests and take longer.` : 'A short plan is generated in one Director request.'}</span><button className="button-primary" onClick={direct} disabled={busy || !auth?.geminiConfigured}>{busy ? 'Writing chapter…' : generatedSegments > 0 && !complete ? `Continue chapter ${generatedSegments + 1}` : 'Generate shot plan'} <span>{busy ? '…' : '✦'}</span></button></div>
    </section>
    {busy && <div className="progress-message panel"><span className="spinner" /><div><strong>Director at work</strong><span>{message}</span></div></div>}
    {error && <div className="inline-error" role="alert">{error}</div>}{message && !busy && <div className="inline-success" role="status">{message}</div>}
    {screenplay && <>
      <section className="plan-summary panel"><div><span className="eyebrow">{complete ? 'SHOT PLAN READY' : `CHAPTER ${generatedSegments} OF ${totalSegments}`}</span><h2>{screenplay.title || project.name}</h2><p>{screenplay.logline || subject}</p><div className="project-hero-tags"><span>{shots.length} shots</span><span>{plannedSeconds} sec planned of {target} sec</span><span>{screenplay.outline ? `${generatedSegments}/${totalSegments} chapters complete` : 'Single chapter'}</span></div></div><button className="button-primary" onClick={sendToShots} disabled={!complete || !shots.length || existingShotCount > 0}>{existingShotCount ? 'Shots already queued' : 'Add shots to queue'} <span>→</span></button></section>
      <div className="section-heading"><div><span className="eyebrow">REVIEW BEFORE RENDER</span><h2>Scenes and shots</h2><p>Each shot is capped at six seconds. Character references are assigned per shot.</p></div><span className="reference-chip">{plannedSeconds} / {target} SEC</span></div>
      {(screenplay.scenes || []).map((scene, index) => <details key={`${scene.scene}-${index}`} className="scene-card panel" open={index === 0}><summary><span className="scene-number">{String(scene.scene).padStart(2, '0')}</span><span className="scene-summary"><strong>{scene.title || `Scene ${scene.scene}`}</strong><small>{scene.location || 'Location not specified'} · {scene.timeOfDay || 'Lighting not specified'} · {scene.shots?.length || 0} shots</small></span><span className="scene-chevron">⌄</span></summary><p className="scene-description">{scene.summary}</p><div className="shot-list">{(scene.shots || []).map(shot => <article key={shot.id} className="shot-card"><div className="shot-meta"><span>{shot.id}</span><span>{shot.seconds}s · {shot.aspect || '16:9'}</span></div><p>{shot.prompt}</p>{shot.continuity && <small><b>Continuity:</b> {shot.continuity}</small>}{shot.characters?.length > 0 && <div className="shot-character-tags">{shot.characters.map(name => <span key={name}>◉ {name}</span>)}</div>}</article>)}</div></details>)}
    </>}
  </div>;
}