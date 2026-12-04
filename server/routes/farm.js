import { Router } from 'express';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import * as idea from '../services/ideaClient.js';
import { getIdeaCredentials, hasIdeaCredentials } from '../services/runtimeSettings.js';
import { startProjectAssembly } from './assembly.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(ROOT, 'data');
const FRAMES_DIR = path.join(ROOT, 'out', 'frames');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(FRAMES_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'cinema.db'));
for (const [column, type] of [['errorMessage', 'TEXT'], ['startedAt', 'TEXT'], ['completedAt', 'TEXT'], ['firstFrameUrl', 'TEXT'], ['lastFrameUrl', 'TEXT'], ['characterRefs', 'TEXT']]) {
  try { db.exec(`ALTER TABLE shots ADD COLUMN ${column} ${type}`); } catch { /* Already present. */ }
}

const r = Router();
const progress = new Map();
const runningProjects = new Map();
const runStates = new Map();

function localFrameDiskPath(shotId) {
  const safeId = String(shotId).replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(FRAMES_DIR, `${safeId}_last.jpg`);
}

function localFramePreviewFor(shotId) {
  const file = localFrameDiskPath(shotId);
  return fs.existsSync(file) && fs.statSync(file).size > 100 ? `/out/frames/${path.basename(file)}` : null;
}

r.post('/run', (req, res) => {
  const projectId = String(req.body?.projectId || '');
  const autoAssemble = req.body?.autoAssemble !== false;
  if (!projectId) return res.status(400).json({ error: 'Choose a film project first.' });
  if (runningProjects.has(projectId)) return res.status(409).json({ error: 'This film is already rendering one clip at a time.' });
  if (!hasIdeaCredentials()) return res.status(400).json({ error: 'Connect your idea.ai session in Settings first.' });

  const allShots = db.prepare('SELECT * FROM shots WHERE projectId=? ORDER BY scene,idx').all(projectId);
  const pending = allShots.filter(shot => ['queued', 'failed'].includes(shot.status));
  if (!pending.length) return res.status(400).json({ error: 'There are no queued or failed clips to render.' });
  const state = {
    running: true,
    autoAssemble,
    assemblyStarted: false,
    phase: 'Preparing references',
    total: pending.length,
    completed: 0,
    failed: 0,
    currentShot: null,
    message: 'Preparing cast portraits and continuity frames.',
    startedAt: new Date().toISOString(),
    error: '',
  };
  runStates.set(projectId, state);
  const job = runFarm(pending, allShots, projectId, state)
    .catch(error => {
      state.error = error.message || 'The render run stopped unexpectedly.';
      state.message = state.error;
      state.phase = 'Stopped';
    })
    .finally(() => {
      state.running = false;
      state.finishedAt = new Date().toISOString();
      runningProjects.delete(projectId);
    });
  runningProjects.set(projectId, job);
  res.status(202).json({ ok: true, count: pending.length, mode: 'sequential', autoAssemble });
});

r.get('/run-status/:projectId', (req, res) => {
  const state = runStates.get(req.params.projectId) || { running: false, phase: 'Idle', total: 0, completed: 0, failed: 0, message: '' };
  res.json(state);
});

r.get('/status/:projectId', (req, res) => {
  const shots = db.prepare('SELECT * FROM shots WHERE projectId=? ORDER BY scene,idx').all(req.params.projectId);
  const characters = db.prepare('SELECT id,name,imagePath FROM characters WHERE projectId=?').all(req.params.projectId);
  const allCharNames = characters.map(c => c.name);
  res.json(shots.map(shot => {
    const parsedRefs = safeParse(shot.characterRefs);
    return {
      ...shot,
      characterRefs: parsedRefs.length ? parsedRefs : allCharNames,
      lastFramePreviewUrl: localFramePreviewFor(shot.id),
      live: progress.get(shot.id) || null,
    };
  }));
});

r.post('/retry/:shotId', (req, res) => {
  db.prepare("UPDATE shots SET status='queued', sessionId=NULL, errorMessage=NULL WHERE id=? AND status='failed'").run(req.params.shotId);
  progress.delete(req.params.shotId);
  res.json({ ok: true });
});

r.post('/retryAll/:projectId', (req, res) => {
  db.prepare("UPDATE shots SET status='queued', sessionId=NULL, errorMessage=NULL WHERE projectId=? AND status='failed'").run(req.params.projectId);
  res.json({ ok: true });
});

function safeParse(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function localUploadPath(value) {
  const raw = String(value || '').replace(/\\/g, '/');
  if (!raw.startsWith('/uploads/') && !raw.startsWith('uploads/')) throw new Error('A saved reference is outside the uploads folder. Re-add it in Cast & references.');
  const relative = raw.replace(/^\/+/, '');
  const candidate = path.resolve(ROOT, relative);
  const uploadsRoot = path.resolve(ROOT, 'uploads') + path.sep;
  if (!candidate.startsWith(uploadsRoot)) throw new Error('A saved reference path is invalid. Re-add it in Cast & references.');
  if (!fs.existsSync(candidate)) throw new Error('A saved reference file is missing. Re-upload it in Cast & references.');
  return candidate;
}

function trustedMediaUrl(raw) {
  let url;
  try { url = new URL(String(raw)); } catch { throw new Error('The generated clip link is invalid.'); }
  if (url.protocol !== 'https:' || !(url.hostname === 'idea.ai' || url.hostname.endsWith('.idea.ai'))) throw new Error('The generated clip URL is not on the expected idea.ai media host.');
  return url.toString();
}

async function downloadToFile(url, destination) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120000), redirect: 'error' });
  if (!response.ok || !response.body) throw new Error(`Could not download the generated clip (${response.status}).`);
  const length = Number(response.headers.get('content-length') || 0);
  if (length > 500 * 1024 * 1024) throw new Error('The generated clip is larger than the 500 MB safety limit.');
  await pipeline(response.body, createWriteStream(destination));
}

async function probeVideoDuration(filePath) {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
      { windowsHide: true, timeout: 15000 }
    );
    const val = parseFloat(stdout.trim());
    return Number.isFinite(val) ? Math.max(2, Math.min(14, Math.round(val))) : 5;
  } catch {
    return 5;
  }
}

/**
 * Builds Seedance 2.0-compliant reference frame payload & bracketed [imgN] / [vidN] prompt tags.
 * Seedance 2.0 Mini forbids combining VIDEO_FRAME_TYPE_FIRST with VIDEO_FRAME_TYPE_REFERENCE,
 * so when characters or film refs are present, the previous shot's final frame is passed as
 * [img1] (VIDEO_FRAME_TYPE_REFERENCE) alongside character portraits [img2..], keeping both
 * character identity AND last-frame continuity active on every clip!
 */
async function buildShotFramesAndPrompt(shot, selectedCharacters, refs, prevFrameDiskPath, selectedModel = 'seedance') {
  const preparedFrames = [];
  const castLines = [];
  const refLines = [];
  let imgIndex = 1;
  let vidIndex = 1;

  const hasSourceVideo = Boolean(shot.sourceVideoUrl);
  const charEntries = selectedCharacters.filter(c => c.imagePath);
  const refEntries = refs.filter(r => r.filePath);
  const hasReferences = hasSourceVideo || charEntries.length > 0 || refEntries.length > 0;

  let sourceVidTag = '';
  if (hasSourceVideo) {
    const sourceDiskPath = localUploadPath(shot.sourceVideoUrl);
    sourceVidTag = `vid${vidIndex++}`;
    const durationSeconds = await probeVideoDuration(sourceDiskPath);
    const frame = await idea.prepareFrameAsset(sourceDiskPath, {
      type: 'VIDEO_FRAME_TYPE_REFERENCE',
      ref: sourceVidTag,
      durationSeconds,
    });
    preparedFrames.push(frame);
  }

  let prevTag = '';
  if (prevFrameDiskPath) {
    if (hasReferences) {
      prevTag = `img${imgIndex++}`;
      const frame = await idea.prepareFrameAsset(prevFrameDiskPath, { type: 'VIDEO_FRAME_TYPE_REFERENCE', ref: prevTag });
      preparedFrames.push(frame);
    } else {
      const frame = await idea.prepareFrameAsset(prevFrameDiskPath, { type: 'VIDEO_FRAME_TYPE_FIRST' });
      preparedFrames.push(frame);
    }
  }

  if (selectedCharacters.length) {
    for (const character of selectedCharacters) {
      if (character.imagePath && preparedFrames.length < 9) {
        const localPath = localUploadPath(character.imagePath);
        const refTag = `img${imgIndex++}`;
        const frame = await idea.prepareFrameAsset(localPath, { type: 'VIDEO_FRAME_TYPE_REFERENCE', ref: refTag });
        preparedFrames.push(frame);
        const detail = character.description
          ? character.description
          : 'match the attached portrait facial structure, eyes, hair, skin tone, and clothing exactly';
        castLines.push(`[${refTag}] ${character.name}: ${detail}`);
      } else {
        castLines.push(`${character.name}: ${character.description || 'keep face and clothing strictly consistent'}`);
      }
    }
  }

  for (const ref of refEntries) {
    if (preparedFrames.length >= 9) break;
    // Keep total referenceVideo duration <= 14s when refilm source [vid1] is already attached
    if (ref.kind === 'video' && hasSourceVideo) continue;
    const localPath = localUploadPath(ref.filePath);
    if (ref.kind === 'video') {
      const refTag = `vid${vidIndex++}`;
      const durationSeconds = await probeVideoDuration(localPath);
      const frame = await idea.prepareFrameAsset(localPath, { type: 'VIDEO_FRAME_TYPE_REFERENCE', ref: refTag, durationSeconds });
      preparedFrames.push(frame);
      refLines.push(`[${refTag}] motion/lighting ref: ${ref.note || path.basename(localPath)}`);
    } else {
      const refTag = `img${imgIndex++}`;
      const frame = await idea.prepareFrameAsset(localPath, { type: 'VIDEO_FRAME_TYPE_REFERENCE', ref: refTag });
      preparedFrames.push(frame);
      refLines.push(`[${refTag}] look ref: ${ref.note || path.basename(localPath)}`);
    }
  }

  const rawPrompt = String(shot.prompt || '').trim();
  const isMinimax = selectedModel === 'minimax';
  const blocks = [];

  // Put concrete framing & action FIRST (critical for both Seedance 2.0 & MiniMax H3 hierarchical weighting)
  if (isMinimax) {
    const prefixed = /^\[/.test(rawPrompt) ? rawPrompt : `[Slow cinematic movement] ${rawPrompt}`;
    blocks.push(prefixed);
    blocks.push('ACTING & MATERIAL PHYSICS: Subtle natural eye movement, organic breathing chest motion, unretouched facial skin pores with matte-to-satin texture and epidermal warmth, realistic cloth folds and air movement, motivated directional lighting, fine 35mm Kodak Vision3 film grain. Avoid plastic skin, avoid waxy smoothing, avoid CGI gloss.');
  } else {
    blocks.push(rawPrompt);
    blocks.push('OPTICAL REALISM & CAMERA WEIGHT: Live-action 35mm Kodak Vision3 500T film, human-operated camera weight with natural inertia, unretouched skin with visible micro-pores and epidermal subsurface scattering, low specular highlight on skin, stray hair catching rim light, real heavy fabric drape. Avoid plastic skin, avoid waxy texture, avoid beauty-filter smoothing, avoid floaty CGI camera.');
  }

  if (sourceVidTag) {
    const refilmRule = shot.refilmMode === 'replace_all'
      ? `REFILM SOURCE ([${sourceVidTag}]): Preserve exact camera framing, camera motion, environment, practical lighting, and beat timing of [${sourceVidTag}], replacing the visible foreground cast seamlessly with the attached character portrait(s).`
      : shot.refilmMode === 'visual_remake'
        ? `REFILM SOURCE ([${sourceVidTag}]): Recreate the exact shot blocking, camera trajectory, lighting mood, and pacing of [${sourceVidTag}] in live-action 35mm cinema starring the attached character portrait(s).`
        : `REFILM SOURCE ([${sourceVidTag}]): Keep the existing film environment, background people, lighting, camera movement, and timing of [${sourceVidTag}] intact while seamlessly replacing the main character with the attached character portrait(s).`;
    blocks.push(refilmRule);
  }

  if (prevTag) {
    blocks.push(`OPENING CONTINUITY ([${prevTag}]): Begin directly from the exact final pose, expression, wardrobe, lighting, and location in [${prevTag}] with zero jump cuts.`);
  } else if (prevFrameDiskPath) {
    blocks.push('OPENING CONTINUITY: Continue seamlessly from the attached opening frame, keeping pose, lighting, and geography locked.');
  }

  if (castLines.length) blocks.push(`CAST LOCK:\n${castLines.join('\n')}`);
  if (refLines.length) blocks.push(`STYLE REFERENCES:\n${refLines.join('\n')}`);

  const maxLen = isMinimax ? 6600 : 4700;
  return {
    preparedFrames,
    finalPrompt: blocks.filter(Boolean).join('\n\n').slice(0, maxLen),
  };
}

async function runFarm(pending, allShots, projectId, state) {
  const characters = db.prepare('SELECT * FROM characters WHERE projectId=?').all(projectId);
  const refs = db.prepare('SELECT * FROM refs WHERE projectId=? ORDER BY rowid').all(projectId);
  const updateShot = db.prepare('UPDATE shots SET status=?, errorMessage=?, sessionId=COALESCE(?,sessionId), mediaUrl=COALESCE(?,mediaUrl), firstFrameUrl=COALESCE(?,firstFrameUrl), lastFrameUrl=COALESCE(?,lastFrameUrl), startedAt=COALESCE(?,startedAt), completedAt=COALESCE(?,completedAt), characterRefs=COALESCE(?,characterRefs) WHERE id=?');

  state.phase = 'Rendering clips';
  for (let index = 0; index < pending.length; index++) {
    const shot = pending[index];
    const fullIndex = allShots.findIndex(item => item.id === shot.id);
    const previous = fullIndex > 0 ? allShots[fullIndex - 1] : null;
    let prevFrameDiskPath = null;
    let prevFramePublicUrl = null;

    if (previous) {
      if (previous.status !== 'completed' || !previous.mediaUrl) {
        state.phase = 'Paused for continuity';
        state.error = `Shot ${fullIndex + 1} cannot start until Shot ${fullIndex} completes. Finish or retry the earlier clip first.`;
        state.message = state.error;
        break;
      }
      state.currentShot = previous.id;
      state.message = `Preparing final hand-off frame from Shot ${fullIndex} for continuity.`;
      prevFrameDiskPath = await ensureLastFrameOnDisk(previous.mediaUrl, previous.id);
      prevFramePublicUrl = `/out/frames/${path.basename(prevFrameDiskPath)}`;
      if (previous.lastFrameUrl !== prevFramePublicUrl) {
        previous.lastFrameUrl = prevFramePublicUrl;
        db.prepare('UPDATE shots SET lastFrameUrl=? WHERE id=?').run(prevFramePublicUrl, previous.id);
      }
    }

    const assignedNames = safeParse(shot.characterRefs);
    const selectedCharacters = characters.filter(character => !assignedNames.length || assignedNames.includes(character.name));
    const effectiveNames = selectedCharacters.map(c => c.name);

    const selectedModel = shot.model === 'minimax' ? 'minimax' : 'seedance';
    const engineLabel = selectedModel === 'minimax' ? 'MiniMax H3' : 'Seedance 2.0';
    state.currentShot = shot.id;
    state.phase = 'Rendering clips';
    state.message = `Preparing clip ${index + 1} of ${pending.length} on ${engineLabel} (${selectedCharacters.length} character ref${selectedCharacters.length === 1 ? '' : 's'}${prevFrameDiskPath ? ' + previous last frame' : ''}).`;
    progress.set(shot.id, { status: 'submitting', pct: 5, message: `Preparing references for ${engineLabel}.` });

    const { preparedFrames, finalPrompt } = await buildShotFramesAndPrompt(shot, selectedCharacters, refs, prevFrameDiskPath, selectedModel);
    updateShot.run('submitting', null, null, null, prevFramePublicUrl, null, new Date().toISOString(), null, JSON.stringify(effectiveNames), shot.id);

    let clipGenerated = false;
    try {
      const creds = getIdeaCredentials();
      const minSec = selectedModel === 'minimax' ? 5 : 4;
      const body = idea.buildShotBody(finalPrompt, {
        model: selectedModel,
        resolution: '480p',
        aspect: '16:9',
        seconds: Math.max(minSec, Math.min(6, Number(shot.seconds) || 6)),
        preparedFrames,
      });

      const init = await idea.initiateSession(body, creds.cookie, creds.bearer);
      const sessionId = init.session?.id;
      if (!sessionId) throw new Error('The video service did not return a session ID.');

      if (preparedFrames.length) {
        progress.set(shot.id, { status: 'submitting', pct: 10, message: `Uploading ${preparedFrames.length} reference frame${preparedFrames.length === 1 ? '' : 's'} to ${engineLabel}.`, sessionId });
        await idea.uploadSessionFrames(init, preparedFrames);
      }

      progress.set(shot.id, { status: 'processing', pct: 15, message: `Rendering 480p clip on ${engineLabel}.`, sessionId });
      updateShot.run('processing', null, sessionId, null, prevFramePublicUrl, null, null, null, JSON.stringify(effectiveNames), shot.id);

      const latestCreds = getIdeaCredentials();
      const media = await idea.pollUntilDone(sessionId, latestCreds.cookie, latestCreds.bearer, (tick) => {
        const pct = Math.min(90, 15 + tick * 4);
        progress.set(shot.id, { status: 'processing', pct, message: `Rendering on ${engineLabel} · check ${tick + 1}`, sessionId });
      });
      const mediaUrl = media.videoContent?.generatedVideoUrl || media.videoContent?.generatedPreviewUrl;
      if (!mediaUrl) throw new Error('The video service finished without returning a playable clip.');
      clipGenerated = true;
      updateShot.run('completed', null, sessionId, mediaUrl, prevFramePublicUrl, null, null, new Date().toISOString(), JSON.stringify(effectiveNames), shot.id);
      shot.status = 'completed'; shot.mediaUrl = mediaUrl; shot.firstFrameUrl = prevFramePublicUrl;
      state.completed += 1;
      state.message = 'Clip finished. Extracting its final frame for the next shot.';
      progress.set(shot.id, { status: 'completed', pct: 96, message: 'Clip ready · extracting final hand-off frame.', url: mediaUrl });

      const extractedPath = await extractLastFrame(mediaUrl, shot.id);
      const lastFrameUrl = `/out/frames/${path.basename(extractedPath)}`;
      shot.lastFrameUrl = lastFrameUrl;
      db.prepare('UPDATE shots SET lastFrameUrl=? WHERE id=?').run(lastFrameUrl, shot.id);
      progress.set(shot.id, { status: 'completed', pct: 100, message: 'Clip ready · final frame linked to next shot.', url: mediaUrl });
    } catch (error) {
      const message = (error?.message || 'Render failed.').slice(0, 500);
      state.failed += clipGenerated ? 0 : 1;
      state.phase = clipGenerated ? 'Paused for continuity' : 'Paused after a render error';
      state.error = clipGenerated ? 'The clip was generated, but its last frame could not be extracted. Later shots are paused so continuity is not broken.' : message;
      state.message = state.error;
      if (!clipGenerated) {
        updateShot.run('failed', message, null, null, prevFramePublicUrl, null, null, null, JSON.stringify(effectiveNames), shot.id);
        progress.set(shot.id, { status: 'failed', pct: 0, message });
      } else {
        updateShot.run('completed', state.error, null, null, prevFramePublicUrl, null, null, new Date().toISOString(), JSON.stringify(effectiveNames), shot.id);
        progress.set(shot.id, { status: 'completed', pct: 96, message: state.error });
      }
      break;
    }
  }

  if (!state.error) {
    const remainingShots = db.prepare("SELECT COUNT(*) AS count FROM shots WHERE projectId=? AND status!='completed'").get(projectId).count;
    if (remainingShots === 0 && state.autoAssemble) {
      try {
        const proj = db.prepare('SELECT transition FROM projects WHERE id=?').get(projectId);
        startProjectAssembly(projectId, { autoTriggered: true, transition: proj?.transition || 'dissolve', filmGrain: true });
        state.assemblyStarted = true;
        state.phase = 'Complete · Assembling film';
        state.message = `All ${allShots.length} clips finished in sequence. Auto-assembling full MP4 with smooth transitions.`;
      } catch (asmErr) {
        state.phase = 'Complete';
        state.message = `All clips rendered in sequence. Auto-assembly skipped: ${asmErr.message}`;
      }
    } else {
      state.phase = 'Complete';
      state.message = `Render queue finished: ${state.completed} clip${state.completed === 1 ? '' : 's'} completed in sequence.`;
    }
  }
}

async function ensureLastFrameOnDisk(videoUrl, shotId) {
  const diskPath = localFrameDiskPath(shotId);
  if (fs.existsSync(diskPath) && fs.statSync(diskPath).size > 100) {
    return diskPath;
  }
  return extractLastFrame(videoUrl, shotId);
}

async function extractLastFrame(videoUrl, shotId) {
  const safeId = String(shotId).replace(/[^a-zA-Z0-9_-]/g, '_');
  fs.mkdirSync(FRAMES_DIR, { recursive: true });
  const mp4 = path.join(FRAMES_DIR, `${safeId}.mp4`);
  const jpg = localFrameDiskPath(shotId);
  try {
    await downloadToFile(trustedMediaUrl(videoUrl), mp4);
    await execFileAsync('ffmpeg', ['-y', '-sseof', '-0.1', '-i', mp4, '-frames:v', '1', '-q:v', '2', jpg], { windowsHide: true, timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
    if (!fs.existsSync(jpg) || fs.statSync(jpg).size < 100) throw new Error('FFmpeg could not extract a final frame. Check that FFmpeg is installed and the clip is playable.');
    return jpg;
  } finally {
    try { fs.rmSync(mp4, { force: true }); } catch {}
  }
}

export default r;