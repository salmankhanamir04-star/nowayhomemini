import React, { useEffect, useMemo, useState } from 'react';

const DURATIONS = [6, 12, 18, 30, 60, 120, 300, 600, 1800, 3600];
const CAMERA_PRESETS = [
  { id: 'vision3', label: '35mm Kodak Vision3 500T', hint: 'Celluloid grain, natural pores & shadow depth' },
  { id: 'anamorphic', label: 'ARRI Alexa Anamorphic', hint: 'Vintage optical depth & restrained grade' },
  { id: 'handheld', label: 'Handheld Documentary', hint: 'Human operator weight & raw real textures' },
  { id: 'noir', label: 'Night Practical Light', hint: 'Sodium streetlights, wet asphalt & contrast' },
];
const MODEL_MODES = [
  { id: 'auto', label: 'Auto-route Seedance 2.0 + MiniMax H3 (Recommended)' },
  { id: 'seedance_only', label: 'Seedance 2.0 Mini only (action & continuity · 4–6s)' },
  { id: 'minimax_only', label: 'MiniMax H3 Fast only (acting & dialogue · 5–6s)' },
];
const REFILM_MODES = [
  {
    id: 'replace_main',
    title: 'Replace Main Character',
    hint: 'Keeps existing scenes, background actors, camera moves & lighting—swaps only the main character.',
  },
  {
    id: 'replace_all',
    title: 'Replace Visible Cast',
    hint: 'Preserves locations, lighting & pacing while swapping foreground people with your chosen cast.',
  },
  {
    id: 'visual_remake',
    title: 'Shot-for-Shot 35mm Remake',
    hint: 'Recreates every 6-second shot framing and motion in live-action 35mm cinema with your cast.',
  },
];

const durationLabel = seconds => {
  if (seconds === 6) return '6 sec (Single 1-clip video)';
  if (seconds < 60) return `${seconds} sec (${Math.ceil(seconds / 6)} × 6s clips)`;
  if (seconds >= 3600) return '60 min (1 hour)';
  return `${seconds / 60} min`;
};

function characterNamesForShot(shot, characters) {
  if (!characters.length) return [];
  const normalize = value => String(value || '').trim().toLocaleLowerCase();
  const wanted = new Set((Array.isArray(shot.characters) ? shot.characters : []).map(normalize));
  const matched = characters.filter(character => wanted.has(normalize(character.name))).map(character => character.name);
  return matched.length ? matched : characters.map(character => character.name);
}

function exactChapter(scenes, targetSeconds, characters = [], forcedMode = 'auto', prefer6s = true) {
  const flat = (scenes || []).flatMap(scene => (scene.shots || []).map(shot => ({ scene, shot })));
  if (!flat.length) throw new Error('The Director returned no shots for this chapter. Try generating it again.');

  // Single 6s clip mode: always return exactly ONE 6-second shot
  if (Number(targetSeconds) <= 6) {
    const first = flat[0];
    const model = forcedMode === 'minimax_only'
      ? 'minimax'
      : forcedMode === 'seedance_only'
        ? 'seedance'
        : (first.shot.model === 'minimax' ? 'minimax' : 'seedance');
    const sec = Math.max(model === 'minimax' ? 5 : 4, Math.min(6, Math.round(Number(targetSeconds) || 6)));
    return [{
      ...first.scene,
      shots: [{
        ...first.shot,
        model,
        seconds: sec,
        characters: characterNamesForShot(first.shot, characters),
      }],
    }];
  }

  let remaining = targetSeconds;
  const accepted = [];
  for (const entry of flat) {
    if (remaining <= 0) break;
    const rawModel = forcedMode === 'minimax_only'
      ? 'minimax'
      : forcedMode === 'seedance_only'
        ? 'seedance'
        : (entry.shot.model === 'minimax' ? 'minimax' : 'seedance');
    const minSec = rawModel === 'minimax' ? 5 : 4;
    const baseWanted = prefer6s ? 6 : Math.max(minSec, Math.min(6, Math.round(Number(entry.shot.seconds) || 6)));
    const seconds = remaining >= 6 ? baseWanted : Math.max(minSec, Math.min(6, remaining));
    accepted.push({
      ...entry,
      shot: {
        ...entry.shot,
        model: rawModel,
        seconds,
        characters: characterNamesForShot(entry.shot, characters),
      },
    });
    remaining -= seconds;
  }
  const last = accepted[accepted.length - 1];
  while (remaining > 0) {
    const model = last.shot.model === 'minimax' ? 'minimax' : 'seedance';
    const minSec = model === 'minimax' ? 5 : 4;
    const seconds = remaining >= 6 ? 6 : Math.max(minSec, Math.min(6, remaining));
    accepted.push({
      scene: last.scene,
      shot: {
        ...last.shot,
        id: `${last.shot.id || 'continued'}-cont-${accepted.length}`,
        model,
        seconds,
        prompt: `${last.shot.prompt} Continue the same action directly from the previous clip's final frame with stable camera inertia and natural skin pores.`,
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

export default function DirectorView({ project, setProject, auth, onNavigate }) {
  const [studioMode, setStudioMode] = useState(project?.refilmMode || project?.refilmSourceUrl ? 'refilm' : 'story');
  const [subject, setSubject] = useState(project?.subject || '');
  const [referenceInput, setReferenceInput] = useState(project?.referenceQuery || '');
  const [target, setTarget] = useState(Number(project?.targetSeconds || 60));
  const [prefer6s, setPrefer6s] = useState(project?.prefer6s !== 0);
  const [cameraPreset, setCameraPreset] = useState('vision3');
  const [modelMode, setModelMode] = useState('auto');
  const [blueprint, setBlueprint] = useState(null);
  const [characters, setCharacters] = useState([]);
  const [existingShotCount, setExistingShotCount] = useState(0);
  const [refs, setRefs] = useState([]);
  const [screenplay, setScreenplay] = useState(null);
  const [enhancingId, setEnhancingId] = useState(null);
  const [confirmClearQueue, setConfirmClearQueue] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // Refilming Studio states
  const [refilmManifest, setRefilmManifest] = useState(null);
  const [refilmMode, setRefilmMode] = useState(project?.refilmMode || 'replace_main');
  const [refilmTargetNote, setRefilmTargetNote] = useState(project?.refilmTargetNote || '');
  const [refilmEngine, setRefilmEngine] = useState('seedance');
  const [selectedRefilmChars, setSelectedRefilmChars] = useState([]);
  const [useVision, setUseVision] = useState(Boolean(auth?.geminiConfigured));
  const [refilmBusy, setRefilmBusy] = useState(false);
  const [previewSegUrl, setPreviewSegUrl] = useState('');

  const loadProject = async () => {
    if (!project) return;
    const [projRes, refilmRes] = await Promise.all([
      fetch(`/api/projects/${project.id}`),
      fetch(`/api/refilm/${project.id}`),
    ]);
    const data = await projRes.json();
    if (!projRes.ok) throw new Error(data.error || 'Could not load this film.');
    const chars = data.characters || [];
    setCharacters(chars);
    setSelectedRefilmChars(prev => (prev.length ? prev : chars.map(c => c.name)));
    setExistingShotCount(data.shots?.length || 0);
    setRefs(data.refs || []);
    setScreenplay(data.screenplay || null);
    setReferenceInput(data.referenceQuery || '');
    setPrefer6s(data.prefer6s !== 0);
    setRefilmMode(data.refilmMode || 'replace_main');
    setRefilmTargetNote(data.refilmTargetNote || '');
    if (data.screenplay?.blueprint) setBlueprint(data.screenplay.blueprint);
    if (refilmRes.ok) {
      const m = await refilmRes.json();
      setRefilmManifest(m?.segments?.length ? m : null);
      if (m?.segments?.length || data.refilmSourceUrl || data.refilmMode) {
        setStudioMode('refilm');
      }
    }
  };

  useEffect(() => {
    if (!project) return;
    setSubject(project.subject || '');
    setReferenceInput(project.referenceQuery || '');
    setTarget(Number(project.targetSeconds || 60));
    setPrefer6s(project.prefer6s !== 0);
    setBlueprint(null);
    setRefilmManifest(null);
    setPreviewSegUrl('');
    loadProject().catch(err => setError(err.message));
  }, [project?.id]);

  useEffect(() => {
    setUseVision(Boolean(auth?.geminiConfigured));
  }, [auth?.geminiConfigured]);

  const shots = useMemo(() => (screenplay?.scenes || []).flatMap(scene => scene.shots || []), [screenplay]);
  const plannedSeconds = shots.reduce((sum, shot) => sum + (Number(shot.seconds) || 0), 0);
  const totalSegments = Math.ceil(Number(target) / 60);
  const planMatches = screenplay?.requestedSubject === subject.trim() && Number(screenplay?.targetSeconds) === Number(target);
  const generatedSegments = planMatches ? Number(screenplay?.generatedSegments || (screenplay?.isComplete ? totalSegments : 0)) : 0;
  const complete = planMatches && (Number(target) <= 60 ? Boolean(screenplay?.isComplete) : generatedSegments >= totalSegments);

  const saveScreenplay = async (next, titleSubject = subject) => {
    const response = await fetch(`/api/projects/${project.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        subject: titleSubject,
        referenceQuery: referenceInput.trim(),
        targetSeconds: Number(target),
        prefer6s,
        styleBible: next.styleBible || '',
        screenplay: next,
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'The shot plan could not be saved.');
    setProject(current => ({ ...current, subject: titleSubject, referenceQuery: referenceInput.trim(), targetSeconds: Number(target), prefer6s: prefer6s ? 1 : 0 }));
  };

  const runResearch = async () => {
    if (!subject.trim() && !referenceInput.trim()) {
      setError('Enter a story premise or a reference film / YouTube link first.');
      return null;
    }
    const response = await fetch('/api/gemini/research', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        subject: subject.trim(),
        referenceInput: referenceInput.trim(),
        characters,
        cameraPreset,
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Reference analysis failed.');
    setBlueprint(data);
    await fetch(`/api/projects/${project.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ subject: subject.trim(), referenceQuery: referenceInput.trim(), styleBible: data.styleBible || '', prefer6s }),
    });
    return data;
  };

  const handleAnalyzeOnly = async () => {
    if (!project) return;
    if (!auth?.geminiConfigured) { setError('Add a Gemini API key in Settings before analyzing.'); return; }
    setBusy(true); setError(''); setMessage('Researching story intent & film reference style via web search…');
    try {
      const data = await runResearch();
      if (data) setMessage('Story intent and visual reference framing decoded. Ready to generate your shot plan.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const direct = async () => {
    if (!project) { setError('Open a film project first.'); return; }
    if (!subject.trim()) { setError('Add a story idea before asking the Director.'); return; }
    if (!auth?.geminiConfigured) { setError('Add a Gemini API key in Settings before using the AI Director.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      let activeBlueprint = blueprint;
      if (!activeBlueprint && (referenceInput.trim() || subject.trim().length < 180)) {
        setMessage('Decoding story intent & researching visual framing via web search…');
        activeBlueprint = await runResearch();
      }

      const samePlan = screenplay?.requestedSubject === subject.trim() && Number(screenplay?.targetSeconds) === Number(target);
      let current = samePlan ? screenplay : null;
      let outline = current?.outline || null;
      const longFilm = Number(target) > 60;

      if (longFilm && !outline) {
        setMessage('Architecting story arc across 1-minute chapters…');
        const response = await fetch('/api/gemini/outline', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            subject: subject.trim(),
            characters,
            targetSeconds: Number(target),
            cameraPreset,
            referenceBlueprint: activeBlueprint,
          }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'The story outline failed.');
        outline = data;
        current = {
          title: data.title,
          logline: data.logline,
          styleBible: data.styleBible,
          blueprint: activeBlueprint,
          outline,
          scenes: [],
          generatedSegments: 0,
          totalSegments,
          targetSeconds: Number(target),
          requestedSubject: subject.trim(),
          isComplete: false,
        };
        setScreenplay(current);
        await saveScreenplay(current);
      }

      if (!longFilm) {
        setMessage(Number(target) <= 6
          ? 'Directing single 6-second optical master clip…'
          : 'Directing Seedance 2.0 + MiniMax H3 optical shot plan…');
        const response = await fetch('/api/gemini/direct', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            subject: subject.trim(),
            characters,
            refs: refs.map(ref => ref.note || ref.filePath).filter(Boolean),
            targetSeconds: Number(target),
            segmentTotal: 1,
            styleBible: activeBlueprint?.styleBible || current?.styleBible || '',
            cameraPreset,
            referenceBlueprint: activeBlueprint,
            modelMode,
            prefer6s,
          }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'The shot plan failed.');
        const chapterScenes = exactChapter(data.scenes, Number(target), characters, modelMode, prefer6s).map((scene, sceneIndex) => ({
          ...scene,
          scene: sceneIndex + 1,
          shots: scene.shots.map((shot, shotIndex) => ({
            ...shot,
            id: `S${String(sceneIndex + 1).padStart(2, '0')}-${String(shotIndex + 1).padStart(2, '0')}`,
          })),
        }));
        const next = {
          ...data,
          blueprint: activeBlueprint,
          scenes: chapterScenes,
          outline: null,
          generatedSegments: 1,
          totalSegments: 1,
          targetSeconds: Number(target),
          requestedSubject: subject.trim(),
          isComplete: true,
        };
        setScreenplay(next);
        await saveScreenplay(next);
        setMessage(Number(target) <= 6
          ? 'Single 6-second clip plan ready! Add it to the render queue below.'
          : 'Shot plan ready with 6s max performance & per-shot engine routing. Review below, then add to render queue.');
      } else {
        const segmentTotal = Math.ceil(Number(target) / 60);
        const firstSegment = Math.min(Number(current?.generatedSegments || 0), segmentTotal);
        for (let index = firstSegment; index < segmentTotal; index++) {
          const seconds = Math.min(60, Number(target) - index * 60);
          const beat = outline?.segments?.[index] || {};
          setMessage(`Writing chapter ${index + 1} of ${segmentTotal} · routing Seedance 2.0 & MiniMax H3 shots…`);
          const response = await fetch('/api/gemini/direct', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              subject: subject.trim(),
              characters,
              refs: refs.map(ref => ref.note || ref.filePath).filter(Boolean),
              targetSeconds: seconds,
              segmentIndex: index,
              segmentTotal,
              segmentSummary: beat.summary || '',
              continuityStart: beat.continuityStart || '',
              continuityEnd: beat.continuityEnd || '',
              previousContinuity: continuitySummary(current?.scenes || []),
              styleBible: outline?.styleBible || activeBlueprint?.styleBible || current?.styleBible || '',
              cameraPreset,
              referenceBlueprint: activeBlueprint,
              modelMode,
              prefer6s,
            }),
          });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || `Chapter ${index + 1} failed.`);
          const chapterScenes = exactChapter(data.scenes, seconds, characters, modelMode, prefer6s);
          const nextScenes = [...(current?.scenes || [])];
          let sceneNumber = nextScenes.length ? Math.max(...nextScenes.map(scene => Number(scene.scene) || 0)) + 1 : 1;
          for (const scene of chapterScenes) {
            const thisScene = sceneNumber++;
            nextScenes.push({
              ...scene,
              scene: thisScene,
              shots: scene.shots.map((shot, shotIndex) => ({
                ...shot,
                id: `S${String(thisScene).padStart(2, '0')}-${String(shotIndex + 1).padStart(2, '0')}`,
              })),
            });
          }
          current = {
            title: outline?.title || data.title || 'Untitled film',
            logline: outline?.logline || data.logline || '',
            styleBible: outline?.styleBible || data.styleBible || '',
            blueprint: activeBlueprint,
            outline,
            scenes: nextScenes,
            generatedSegments: index + 1,
            totalSegments: segmentTotal,
            targetSeconds: Number(target),
            requestedSubject: subject.trim(),
            isComplete: index + 1 === segmentTotal,
          };
          setScreenplay(current);
          await saveScreenplay(current);
        }
        setMessage('All chapters planned. Review shots and add them to the sequential render queue.');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const updateShotInPlan = async (sceneIndex, shotId, updater) => {
    if (!screenplay) return;
    const nextScenes = screenplay.scenes.map((scene, sIdx) => {
      if (sIdx !== sceneIndex) return scene;
      return {
        ...scene,
        shots: scene.shots.map(shot => (shot.id === shotId ? updater(shot) : shot)),
      };
    });
    const next = { ...screenplay, scenes: nextScenes };
    setScreenplay(next);
    try { await saveScreenplay(next); } catch (err) { setError(err.message); }
  };

  const polishShot = async (sceneIndex, shot) => {
    if (!auth?.geminiConfigured) { setError('Add a Gemini API key in Settings to use Realism Polish.'); return; }
    setEnhancingId(shot.id); setError('');
    try {
      const targetModel = shot.model === 'minimax' ? 'minimax' : 'seedance';
      const response = await fetch('/api/gemini/enhance', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: shot.prompt, styleBible: screenplay?.styleBible || '', characters, model: targetModel }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not polish shot prompt.');
      await updateShotInPlan(sceneIndex, shot.id, item => ({ ...item, prompt: result.prompt }));
      setMessage(`Polished ${shot.id} for ${targetModel === 'minimax' ? 'MiniMax H3 Fast' : 'Seedance 2.0 Mini'} realism.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setEnhancingId(null);
    }
  };

  const sendToShots = async () => {
    if (!project || !screenplay || !complete) { setError('Finish the shot plan before adding it to the render queue.'); return; }
    if (existingShotCount) { setError('This film already has a shot queue. Clear the existing queue first to rebuild.'); return; }
    let remaining = Number(target);
    const allShots = [];
    for (const scene of screenplay.scenes || []) {
      for (const shot of scene.shots || []) {
        if (remaining <= 0) break;
        const shotModel = shot.model === 'minimax' ? 'minimax' : 'seedance';
        const minSec = shotModel === 'minimax' ? 5 : 4;
        const seconds = Math.min(6, Math.max(minSec, Math.round(Number(shot.seconds) || 6)));
        const refsForShot = Array.isArray(shot.characters) && shot.characters.length
          ? shot.characters
          : characters.map(c => c.name);
        allShots.push({
          scene: scene.scene,
          prompt: shot.prompt,
          model: shotModel,
          modelReason: shot.modelReason || '',
          resolution: '480p',
          aspect: '16:9',
          seconds,
          characterRefs: refsForShot,
        });
        remaining -= seconds;
      }
    }
    const last = allShots[allShots.length - 1];
    while (remaining > 0 && last) {
      const minSec = last.model === 'minimax' ? 5 : 4;
      const seconds = Math.max(minSec, Math.min(6, remaining));
      allShots.push({
        ...last,
        seconds,
        prompt: `${last.prompt} Continue the action directly from the previous clip's final frame with stable identity and natural skin texture.`,
      });
      remaining -= seconds;
    }
    if (!allShots.length || remaining > 0) {
      setError('The shot plan could not be fitted to the selected runtime. Generate it again.');
      return;
    }
    const response = await fetch(`/api/projects/${project.id}/shots`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ shots: allShots }),
    });
    const result = await response.json();
    if (!response.ok) { setError(result.error || 'Could not add shots to the render queue.'); return; }
    setExistingShotCount(result.count || allShots.length);
    setMessage(`${result.count} sequential shot${result.count === 1 ? '' : 's'} queued (Seedance 2.0 + MiniMax H3 · 480p · cast locked).`);
  };

  const clearQueue = async () => {
    const response = await fetch(`/api/projects/${project.id}/shots`, { method: 'DELETE' });
    if (!response.ok) { setError('Could not clear the shot queue.'); return; }
    setConfirmClearQueue(false);
    setExistingShotCount(0);
    setMessage('Render queue cleared. You can now edit the plan and add updated shots.');
  };

  // Refilming handlers
  const handleRefilmUpload = async (file) => {
    if (!file || !project) return;
    setRefilmBusy(true); setError(''); setMessage('Uploading MP4 and trimming into 6-second clips with FFmpeg…');
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('refilmMode', refilmMode);
      const response = await fetch(`/api/refilm/${project.id}/upload`, { method: 'POST', body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not trim MP4 video.');
      setRefilmManifest(data);
      setProject(cur => ({ ...cur, targetSeconds: data.totalDuration || cur.targetSeconds, refilmSourceUrl: data.segments?.[0]?.videoUrl || '', refilmMode }));
      setMessage(`Trimmed "${data.originalName}" (${data.totalDuration}s) into ${data.segmentCount} continuous 6-second clips.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setRefilmBusy(false);
    }
  };

  const handleBuildRefilmQueue = async () => {
    if (!project || !refilmManifest?.segments?.length) {
      setError('Upload an MP4 video first to create 6-second clips.');
      return;
    }
    if ((refilmMode === 'replace_main' || refilmMode === 'replace_all') && !characters.length) {
      setError('Upload your replacement character portrait in Step 02 (Cast & refs) first.');
      return;
    }
    setRefilmBusy(true); setError('');
    setMessage(useVision && auth?.geminiConfigured
      ? 'Analyzing each 6s segment with Gemini Vision and building Refilm queue…'
      : 'Building 6s Refilm continuity queue with [vid1] + character lock…');
    try {
      const response = await fetch(`/api/refilm/${project.id}/build-queue`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          refilmMode,
          targetCharacterNote: refilmTargetNote.trim(),
          characterNames: selectedRefilmChars.length ? selectedRefilmChars : characters.map(c => c.name),
          model: refilmEngine,
          cameraPreset,
          useGeminiVision: useVision && Boolean(auth?.geminiConfigured),
          replaceExistingQueue: true,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not create Refilm queue.');
      setExistingShotCount(data.count || refilmManifest.segments.length);
      setMessage(`Queued ${data.count} 6-second Refilm clips (${REFILM_MODES.find(m => m.id === refilmMode)?.title}). Ready in Render Chain!`);
    } catch (err) {
      setError(err.message);
    } finally {
      setRefilmBusy(false);
    }
  };

  const handleClearRefilm = async () => {
    if (!project) return;
    setRefilmBusy(true); setError('');
    try {
      await fetch(`/api/refilm/${project.id}`, { method: 'DELETE' });
      setRefilmManifest(null);
      setPreviewSegUrl('');
      setMessage('Removed uploaded Refilm source MP4 and trimmed parts.');
    } catch (err) {
      setError(err.message);
    } finally {
      setRefilmBusy(false);
    }
  };

  if (!project) {
    return (
      <div className="surface-panel p-10 text-center">
        <strong className="block text-base font-semibold">Open a film to use the Director</strong>
        <p className="mt-2 text-sm text-zinc-400">The Director plans chapters, single 6s clips, or MP4 Refilming for an active film project.</p>
      </div>
    );
  }

  return (
    <div className="view-stack fade-in">
      <div className="page-intro flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="max-w-2xl">
          <span className="kicker">Step 03 · Director & Refilming Studio</span>
          <h1>
            {studioMode === 'refilm'
              ? 'Refilm any MP4 (up to 10 min) with your character.'
              : 'Plan original 6s clips or match real film references.'}
          </h1>
          <p>
            {studioMode === 'refilm'
              ? 'Upload an existing MP4 movie up to 10 minutes long. FFmpeg trims it into 6-second clips automatically, keeps the camera work & environments, and swaps in your uploaded character.'
              : 'Generate anything from 1 single 6-second video up to a 60-minute film at full 6-second clip performance, grounded by live YouTube/film search and dual Seedance 2.0 + MiniMax H3 routing.'}
          </p>
        </div>

        <div className="segmented-tabs shrink-0" role="tablist" aria-label="Director studio mode">
          <button
            type="button"
            role="tab"
            aria-selected={studioMode === 'story'}
            className={`segmented-tab px-4 py-2 text-xs ${studioMode === 'story' ? 'active' : ''}`}
            onClick={() => { setStudioMode('story'); setError(''); }}
          >
            AI Story Director
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={studioMode === 'refilm'}
            className={`segmented-tab px-4 py-2 text-xs ${studioMode === 'refilm' ? 'active' : ''}`}
            onClick={() => { setStudioMode('refilm'); setError(''); }}
          >
            Refilming (Upload MP4)
          </button>
        </div>
      </div>

      {studioMode === 'refilm' ? (
        <>
          <section className="surface-panel p-6 space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <span className="text-xs font-semibold text-amber">1. Upload source MP4 (up to 10 minutes / 500 MB)</span>
                <h2 className="text-base font-bold text-white">Auto-trimmed by FFmpeg into 6-second parts</h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="btn-cinema-primary text-xs min-h-[36px] px-4 cursor-pointer">
                  {refilmBusy ? 'Trimming MP4…' : refilmManifest ? 'Replace MP4 film' : 'Upload MP4 film'}
                  <input
                    type="file"
                    accept=".mp4,video/mp4"
                    className="hidden"
                    disabled={refilmBusy}
                    onChange={e => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) handleRefilmUpload(f);
                    }}
                  />
                </label>
                {refilmManifest && (
                  <button type="button" className="btn-cinema-ghost text-xs text-red-300" onClick={handleClearRefilm} disabled={refilmBusy}>
                    Remove MP4
                  </button>
                )}
              </div>
            </div>

            {refilmManifest ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-xs">
                  <div>
                    <strong className="text-white">{refilmManifest.originalName}</strong>
                    <span className="text-zinc-400 ml-2 tabular-nums">
                      {refilmManifest.totalDuration}s total · {refilmManifest.segmentCount} clips (6s parts) · {refilmManifest.width}×{refilmManifest.height}
                    </span>
                  </div>
                  <span className="font-mono text-emerald-300">Trimmed & ready</span>
                </div>

                {previewSegUrl && (
                  <div className="rounded-xl border border-white/15 bg-black p-3 space-y-2 max-w-xl">
                    <div className="flex items-center justify-between text-xs text-zinc-300">
                      <span>Source clip preview</span>
                      <button type="button" className="text-zinc-400 hover:text-white" onClick={() => setPreviewSegUrl('')}>Close</button>
                    </div>
                    <video src={previewSegUrl} controls autoPlay playsInline className="w-full aspect-video rounded-lg bg-black" />
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 max-h-[300px] overflow-y-auto pr-1">
                  {(refilmManifest.segments || []).map(seg => (
                    <button
                      key={seg.fileName}
                      type="button"
                      onClick={() => setPreviewSegUrl(seg.videoUrl)}
                      className="rounded-lg border border-white/10 bg-black/50 overflow-hidden text-left hover:border-amber/50 transition-all group"
                    >
                      <div className="relative aspect-video bg-black">
                        {seg.thumbUrl ? (
                          <img src={seg.thumbUrl} alt={`Part ${seg.index + 1}`} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[11px] text-zinc-500">MP4</div>
                        )}
                        <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] text-amber tabular-nums">
                          {Math.round(seg.duration)}s
                        </span>
                      </div>
                      <div className="px-2 py-1.5 text-[11px] text-zinc-300 font-mono tabular-nums truncate">
                        #{String(seg.index + 1).padStart(2, '0')} · {seg.startSec}–{seg.endSec}s
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-white/15 bg-black/30 p-8 text-center space-y-2">
                <strong className="block text-sm text-white">No MP4 film uploaded to this project yet</strong>
                <p className="text-xs text-zinc-400 max-w-lg mx-auto">
                  Upload any MP4 up to 10 minutes long. Every 6-second clip keeps the original motion, camera angle, and lighting while inserting your character.
                </p>
              </div>
            )}

            {/* 2. Replacement Behavior & Character Binding */}
            <div className="space-y-4 border-t border-white/10 pt-5">
              <span className="block text-xs font-semibold text-amber">2. Choose how the AI replaces characters in the video</span>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {REFILM_MODES.map(mode => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setRefilmMode(mode.id)}
                    className={`rounded-xl border p-4 text-left transition-all ${
                      refilmMode === mode.id
                        ? 'border-amber/60 bg-amber/10'
                        : 'border-white/10 bg-black/35 hover:border-white/25'
                    }`}
                  >
                    <strong className="block text-sm text-white">{mode.title}</strong>
                    <p className="mt-1 text-xs text-zinc-300 leading-relaxed">{mode.hint}</p>
                  </button>
                ))}
              </div>

              <div className="form-grid">
                {refilmMode === 'replace_main' && (
                  <label className="field field-wide">
                    <span className="field-label">
                      Who in the uploaded video should be replaced? (optional)
                      <small>Leave blank to automatically replace the main character</small>
                    </span>
                    <input
                      value={refilmTargetNote}
                      onChange={e => setRefilmTargetNote(e.target.value)}
                      maxLength={300}
                      placeholder="e.g. 'the lead man in dark jacket' or 'the singer at center frame'"
                    />
                  </label>
                )}

                <label className="field">
                  <span className="field-label">Video engine</span>
                  <select value={refilmEngine} onChange={e => setRefilmEngine(e.target.value)}>
                    <option value="seedance">Seedance 2.0 Mini (Recommended for Refilm)</option>
                    <option value="minimax">MiniMax H3 Fast (5–6s acting/remake)</option>
                  </select>
                </label>

                <label className="field">
                  <span className="field-label">Optical realism stock</span>
                  <select value={cameraPreset} onChange={e => setCameraPreset(e.target.value)}>
                    {CAMERA_PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                </label>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/40 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-xs font-semibold text-white">
                    3. Select your replacement character(s) from Cast
                  </strong>
                  {onNavigate && (
                    <button type="button" className="text-xs text-amber underline" onClick={() => onNavigate('characters')}>
                      Upload or edit characters in Step 02 →
                    </button>
                  )}
                </div>

                {characters.length ? (
                  <div className="flex flex-wrap gap-2">
                    {characters.map(c => {
                      const active = selectedRefilmChars.includes(c.name);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setSelectedRefilmChars(cur =>
                              cur.includes(c.name) ? cur.filter(x => x !== c.name) : [...cur, c.name]
                            );
                          }}
                          className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition-colors ${
                            active
                              ? 'border-amber/60 bg-amber/15 text-amber'
                              : 'border-white/10 bg-black/40 text-zinc-400 hover:text-white'
                          }`}
                        >
                          {c.imagePath && <img src={c.imagePath} alt={c.name} className="h-5 w-5 rounded object-cover" />}
                          <span>{c.name}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-amber">
                    No character uploaded yet — add your wanted character portrait in Step 02 (Cast & refs) first so the AI knows who to insert into the film.
                  </p>
                )}

                <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={useVision && Boolean(auth?.geminiConfigured)}
                    disabled={!auth?.geminiConfigured}
                    onChange={e => setUseVision(e.target.checked)}
                    className="accent-amber"
                  />
                  <span>
                    Use Gemini Vision to inspect each 6-second clip and write custom scene-preserving prompts
                    {!auth?.geminiConfigured && ' (add Gemini API key in Settings to enable; works automatically without it too)'}
                  </span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
              {existingShotCount > 0 && onNavigate ? (
                <button type="button" className="btn-cinema-secondary text-xs" onClick={() => onNavigate('farm')}>
                  Open current Render Chain ({existingShotCount} shots) →
                </button>
              ) : (
                <span className="text-xs text-zinc-400">
                  Every 6-second part passes [vid1] + your character portrait + previous shot’s last frame.
                </span>
              )}

              <button
                type="button"
                className="btn-cinema-primary"
                disabled={refilmBusy || !refilmManifest?.segments?.length}
                onClick={handleBuildRefilmQueue}
              >
                {refilmBusy ? 'Preparing 6s Refilm queue…' : `Build ${refilmManifest?.segmentCount || 0} × 6s Refilm Queue`} →
              </button>
            </div>
          </section>

          {refilmBusy && (
            <div className="surface-panel flex items-center gap-3 p-4 text-sm text-zinc-200">
              <span className="spinner" /> <span>{message || 'Working on Refilm clips…'}</span>
            </div>
          )}
          {error && <div className="alert-error" role="alert">{error}</div>}
          {message && !refilmBusy && (
            <div className="alert-success flex flex-wrap items-center justify-between gap-3" role="status">
              <span>{message}</span>
              {existingShotCount > 0 && onNavigate && (
                <button type="button" className="btn-cinema-primary text-xs min-h-[32px] px-4" onClick={() => onNavigate('farm')}>
                  Go to Render Chain →
                </button>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          {!auth?.geminiConfigured && (
            <div className="alert-warning flex flex-wrap items-center justify-between gap-3">
              <span>The AI Director requires a Gemini API key. Add it under Settings & connections—or switch to Refilming mode above to swap characters in an MP4 immediately.</span>
              {onNavigate && (
                <button type="button" className="btn-cinema-secondary text-xs min-h-[30px] px-3" onClick={() => onNavigate('settings')}>
                  Open Settings →
                </button>
              )}
            </div>
          )}

          <section className="surface-panel p-6 space-y-5">
            <div className="form-grid">
              <label className="field field-wide">
                <span className="field-label">
                  Your film story idea
                  <small>Rough notes or full script — AI understands your real intent</small>
                </span>
                <textarea
                  value={subject}
                  onChange={e => setSubject(e.target.value)}
                  rows={3}
                  maxLength={3000}
                  placeholder="Write naturally—even short rough ideas work (e.g. 'guy walks alone in wet dark alley, sees strange shadow under streetlight, tense confrontation')"
                />
              </label>

              <label className="field field-wide">
                <span className="field-label">
                  Reference film, scene, or YouTube URL (optional)
                  <small>Uses live web search for authentic framing, light & speech tone</small>
                </span>
                <input
                  value={referenceInput}
                  onChange={e => setReferenceInput(e.target.value)}
                  maxLength={800}
                  placeholder="e.g. https://youtu.be/... OR 'The Batman 2022 rain opening scene' OR 'Denis Villeneuve Sicario twilight'"
                />
              </label>

              <label className="field">
                <span className="field-label">Film runtime</span>
                <select value={target} onChange={e => setTarget(Number(e.target.value))}>
                  {DURATIONS.map(seconds => <option key={seconds} value={seconds}>{durationLabel(seconds)}</option>)}
                </select>
              </label>

              <label className="field">
                <span className="field-label">Optical camera & film stock</span>
                <select value={cameraPreset} onChange={e => setCameraPreset(e.target.value)}>
                  {CAMERA_PRESETS.map(p => <option key={p.id} value={p.id}>{p.label} · {p.hint}</option>)}
                </select>
              </label>

              <label className="field field-wide">
                <span className="field-label">
                  Video engine routing
                  <small>Seedance 2.0 excels at action & continuity · MiniMax H3 excels at facial acting & dialogue</small>
                </span>
                <select value={modelMode} onChange={e => setModelMode(e.target.value)}>
                  {MODEL_MODES.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                </select>
              </label>

              <div className="field field-wide">
                <label className="inline-flex items-center gap-2.5 text-xs text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prefer6s}
                    onChange={e => setPrefer6s(e.target.checked)}
                    className="accent-amber"
                  />
                  <span>
                    <strong>Max 6s per clip (Highest performance)</strong> — locks every clip to full 6 seconds instead of 5s unless a short remainder is needed
                  </span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/10 bg-black/35 px-4 py-3">
              <div>
                <strong className="block text-sm font-semibold text-white">
                  {characters.length ? `${characters.length} character portrait${characters.length === 1 ? '' : 's'} ready to bind` : 'No cast portraits saved yet'}
                </strong>
                <span className="block text-xs text-zinc-400">
                  {characters.length
                    ? `Cast: ${characters.map(c => c.name).join(', ')} · Portraits attach automatically to tagged shots.`
                    : 'Add a character in Step 02 so faces remain consistent across clips.'}
                </span>
              </div>
              <span className="font-mono text-xs text-zinc-300 tabular-nums">
                {Math.ceil(Number(target) / 6)} clip{Math.ceil(Number(target) / 6) === 1 ? ' (6s)' : `s · ${Math.ceil(Number(target) / 60)} chapter${Math.ceil(Number(target) / 60) === 1 ? '' : 's'}`}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
              <button
                type="button"
                className="btn-cinema-secondary text-xs"
                onClick={handleAnalyzeOnly}
                disabled={busy || !auth?.geminiConfigured}
              >
                Analyze story & search reference
              </button>

              <button
                className="btn-cinema-primary"
                onClick={direct}
                disabled={busy || !auth?.geminiConfigured}
              >
                {busy ? 'Directing chapters…' : generatedSegments > 0 && !complete ? `Continue chapter ${generatedSegments + 1}` : Number(target) <= 6 ? 'Generate 1 × 6s clip plan' : 'Generate shot plan'} →
              </button>
            </div>
          </section>

          {blueprint && (
            <section className="surface-panel p-5 md:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="text-xs font-semibold text-amber">Decoded Story & Reference Look</span>
                  <h2 className="text-base font-bold text-white">
                    {blueprint.youtubeTitle ? `Matched YouTube Reference: ${blueprint.youtubeTitle}` : 'Director Interpretation & Optical Spec'}
                  </h2>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="rounded-xl border border-white/10 bg-black/35 p-4 space-y-1.5">
                  <strong className="block text-zinc-100">Interpreted dramatic story</strong>
                  <p className="text-zinc-300 leading-relaxed">{blueprint.interpretedStory}</p>
                </div>
                <div className="rounded-xl border border-white/10 bg-black/35 p-4 space-y-1.5">
                  <strong className="block text-zinc-100">Framing, practical light & lens physics</strong>
                  <p className="text-zinc-300 leading-relaxed">{blueprint.framingAndLighting}</p>
                  {blueprint.referenceFilmSummary && (
                    <p className="text-zinc-400 pt-1 border-t border-white/10 leading-relaxed">{blueprint.referenceFilmSummary}</p>
                  )}
                </div>
              </div>

              {blueprint.sources?.length > 0 && (
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
                  <span className="font-semibold text-zinc-300">Web references used:</span>
                  {blueprint.sources.map((src, i) => (
                    <a
                      key={`${src.uri}-${i}`}
                      href={src.uri}
                      target="_blank"
                      rel="noreferrer"
                      className="underline decoration-white/25 hover:text-amber truncate max-w-[240px]"
                    >
                      {src.title}
                    </a>
                  ))}
                </div>
              )}
            </section>
          )}

          {busy && (
            <div className="surface-panel flex items-center gap-3 p-4 text-sm text-zinc-200">
              <span className="spinner" />
              <div>
                <strong className="block font-semibold">Director at work</strong>
                <span className="text-xs text-zinc-400">{message}</span>
              </div>
            </div>
          )}

          {error && <div className="alert-error" role="alert">{error}</div>}
          {message && !busy && <div className="alert-success" role="status">{message}</div>}

          {screenplay && (
            <>
              <section className="surface-panel p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                <div className="space-y-2">
                  <div className="meta-line">
                    <span className="text-amber font-semibold">
                      {complete ? 'Shot plan ready' : `Chapter ${generatedSegments} of ${totalSegments}`}
                    </span>
                    <span className="meta-sep">·</span>
                    <span className="tabular-nums">{shots.length} shot{shots.length === 1 ? '' : 's'}</span>
                    <span className="meta-sep">·</span>
                    <span className="tabular-nums">{plannedSeconds}s / {target}s</span>
                  </div>
                  <h2 className="text-xl font-bold text-white">{screenplay.title || project.name}</h2>
                  <p className="text-sm text-zinc-300 max-w-2xl">{screenplay.logline || subject}</p>
                </div>

                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  {existingShotCount > 0 ? (
                    <>
                      {onNavigate && (
                        <button className="btn-cinema-primary" onClick={() => onNavigate('farm')}>
                          Go to Render Chain →
                        </button>
                      )}
                      {confirmClearQueue ? (
                        <div className="flex items-center gap-2">
                          <button className="btn-danger-inline" onClick={clearQueue}>Confirm clear queue</button>
                          <button className="btn-cinema-ghost text-xs" onClick={() => setConfirmClearQueue(false)}>Cancel</button>
                        </div>
                      ) : (
                        <button className="btn-cinema-secondary text-xs" onClick={() => setConfirmClearQueue(true)}>
                          Clear & rebuild queue ({existingShotCount})
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      className="btn-cinema-primary"
                      onClick={sendToShots}
                      disabled={!complete || !shots.length}
                    >
                      Add {shots.length} shot{shots.length === 1 ? '' : 's'} to render queue →
                    </button>
                  )}
                </div>
              </section>

              <div className="space-y-4">
                {(screenplay.scenes || []).map((scene, sceneIndex) => (
                  <details key={`${scene.scene}-${sceneIndex}`} className="surface-panel overflow-hidden" open={sceneIndex === 0}>
                    <summary className="flex items-center justify-between gap-4 px-5 py-4 cursor-pointer select-none hover:bg-white/[0.02]">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="font-mono text-xs font-semibold text-amber tabular-nums">
                          Scene {String(scene.scene).padStart(2, '0')}
                        </span>
                        <strong className="truncate text-sm font-bold text-white">{scene.title || `Scene ${scene.scene}`}</strong>
                      </div>
                      <span className="text-xs text-zinc-400 tabular-nums shrink-0">
                        {scene.shots?.length || 0} shot{(scene.shots?.length || 0) === 1 ? '' : 's'} · {scene.location || 'Location'}
                      </span>
                    </summary>

                    <div className="border-t border-white/10 px-5 py-4 space-y-4">
                      {scene.summary && <p className="text-xs text-zinc-300 leading-relaxed">{scene.summary}</p>}

                      <div className="grid gap-3">
                        {(scene.shots || []).map(shot => {
                          const activeModel = shot.model === 'minimax' ? 'minimax' : 'seedance';
                          const durChoices = activeModel === 'minimax' ? [5, 6] : [4, 5, 6];
                          return (
                            <article key={shot.id} className="rounded-xl border border-white/10 bg-black/35 p-4 space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="meta-line text-xs">
                                  <span className="font-mono font-semibold text-amber">{shot.id}</span>
                                  <span className="meta-sep">·</span>
                                  <select
                                    aria-label="Clip duration"
                                    value={Math.max(activeModel === 'minimax' ? 5 : 4, Math.min(6, Number(shot.seconds) || 6))}
                                    onChange={e => updateShotInPlan(sceneIndex, shot.id, item => ({ ...item, seconds: Number(e.target.value) }))}
                                    className="rounded border border-white/15 bg-black/70 px-1.5 py-0.5 font-mono text-xs text-zinc-100"
                                  >
                                    {durChoices.map(d => (
                                      <option key={d} value={d}>{d}s{d === 6 ? ' (max)' : ''}</option>
                                    ))}
                                  </select>
                                  {shot.lens && (
                                    <>
                                      <span className="meta-sep">·</span>
                                      <span className="text-zinc-400">{shot.lens}</span>
                                    </>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  <div className="segmented-tabs" role="group" aria-label="Render engine">
                                    <button
                                      type="button"
                                      onClick={() => updateShotInPlan(sceneIndex, shot.id, item => ({ ...item, model: 'seedance' }))}
                                      className={`segmented-tab min-h-[28px] px-2.5 py-1 text-[11px] ${activeModel === 'seedance' ? 'active' : ''}`}
                                    >
                                      Seedance 2.0
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => updateShotInPlan(sceneIndex, shot.id, item => ({
                                        ...item,
                                        model: 'minimax',
                                        seconds: Math.max(5, Math.min(6, Number(item.seconds) || 6)),
                                      }))}
                                      className={`segmented-tab min-h-[28px] px-2.5 py-1 text-[11px] ${activeModel === 'minimax' ? 'active' : ''}`}
                                    >
                                      MiniMax H3
                                    </button>
                                  </div>

                                  <button
                                    type="button"
                                    className="btn-cinema-secondary text-xs min-h-[30px] px-3"
                                    disabled={enhancingId === shot.id || !auth?.geminiConfigured}
                                    onClick={() => polishShot(sceneIndex, shot)}
                                  >
                                    {enhancingId === shot.id ? 'Polishing…' : 'Realism Polish'}
                                  </button>
                                </div>
                              </div>

                              {shot.modelReason && (
                                <p className="text-[11px] text-zinc-400">
                                  Engine choice ({activeModel === 'minimax' ? 'MiniMax H3' : 'Seedance 2.0'}): {shot.modelReason}
                                </p>
                              )}

                              <textarea
                                value={shot.prompt}
                                rows={3}
                                onChange={e => {
                                  const val = e.target.value;
                                  updateShotInPlan(sceneIndex, shot.id, item => ({ ...item, prompt: val }));
                                }}
                                className="w-full rounded-lg border border-white/10 bg-black/50 p-3 text-xs text-zinc-100 leading-relaxed focus:border-amber/50 focus:outline-none"
                              />

                              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-zinc-400">Bind cast:</span>
                                  {characters.length ? characters.map(char => {
                                    const active = (shot.characters || []).includes(char.name);
                                    return (
                                      <button
                                        key={char.id}
                                        type="button"
                                        onClick={() => updateShotInPlan(sceneIndex, shot.id, item => {
                                          const current = new Set(item.characters || []);
                                          if (current.has(char.name)) current.delete(char.name);
                                          else current.add(char.name);
                                          return { ...item, characters: [...current] };
                                        })}
                                        className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                                          active
                                            ? 'border-amber/60 bg-amber/15 text-amber'
                                            : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-white'
                                        }`}
                                      >
                                        {char.name}
                                      </button>
                                    );
                                  }) : <span className="text-zinc-500">No saved characters</span>}
                                </div>

                                {shot.continuity && (
                                  <span className="text-zinc-400 max-w-md truncate" title={shot.continuity}>
                                    Hand-off: {shot.continuity}
                                  </span>
                                )}
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  </details>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}