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

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'cinema.db'));
for (const [column, type] of [['errorMessage', 'TEXT'], ['startedAt', 'TEXT'], ['completedAt', 'TEXT'], ['firstFrameUrl', 'TEXT'], ['lastFrameUrl', 'TEXT'], ['characterRefs', 'TEXT']]) {
  try { db.exec(`ALTER TABLE shots ADD COLUMN ${column} ${type}`); } catch { /* Already present. */ }
}

const r = Router();
const progress = new Map();
const runningProjects = new Map();
const runStates = new Map();

r.post('/run', (req, res) => {
  const projectId = String(req.body?.projectId || '');
  if (!projectId) return res.status(400).json({ error: 'Choose a film project first.' });
  if (runningProjects.has(projectId)) return res.status(409).json({ error: 'This film is already rendering one clip at a time.' });
  if (!hasIdeaCredentials()) return res.status(400).json({ error: 'Connect your idea.ai session in Settings first.' });

  const allShots = db.prepare('SELECT * FROM shots WHERE projectId=? ORDER BY scene,idx').all(projectId);
  const pending = allShots.filter(shot => ['queued', 'failed'].includes(shot.status));
  if (!pending.length) return res.status(400).json({ error: 'There are no queued or failed clips to render.' });
  const state = { running: true, phase: 'Preparing references', total: pending.length, completed: 0, failed: 0, currentShot: null, message: 'Preparing cast and reference files.', startedAt: new Date().toISOString(), error: '' };
  runStates.set(projectId, state);
  const credentials = getIdeaCredentials();
  const job = runFarm(pending, allShots, projectId, credentials, state)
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
  res.status(202).json({ ok: true, count: pending.length, mode: 'sequential' });
});

r.get('/run-status/:projectId', (req, res) => {
  const state = runStates.get(req.params.projectId) || { running: false, phase: 'Idle', total: 0, completed: 0, failed: 0, message: '' };
  res.json(state);
});
r.get('/status/:projectId', (req, res) => {
  const shots = db.prepare('SELECT * FROM shots WHERE projectId=? ORDER BY scene,idx').all(req.params.projectId);
  res.json(shots.map(shot => ({ ...shot, characterRefs: safeParse(shot.characterRefs), live: progress.get(shot.id) || null })));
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
  try { return JSON.parse(value || '[]'); } catch { return []; }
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
function contentTypeFor(file) {
  const ext = path.extname(file).toLowerCase();
  return ({ '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' })[ext] || 'application/octet-stream';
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

async function uploadProjectAssets(projectId, characters, refs, cookie, bearer) {
  const characterFiles = new Map();
  for (const character of characters.filter(item => item.imagePath)) {
    const localPath = localUploadPath(character.imagePath);
    const url = await idea.uploadToPresigned(localPath, path.basename(localPath), contentTypeFor(localPath), cookie, bearer);
    characterFiles.set(character.name, { role: 'referenceImage', url, alias: character.name });
  }
  const referenceFiles = [];
  for (const ref of refs) {
    if (!ref.filePath) continue;
    const localPath = localUploadPath(ref.filePath);
    const isVideo = ref.kind === 'video';
    const url = await idea.uploadToPresigned(localPath, path.basename(localPath), contentTypeFor(localPath), cookie, bearer);
    referenceFiles.push({ role: isVideo ? 'referenceVideo' : 'referenceImage', url, alias: ref.note || path.basename(localPath) });
  }
  return { characterFiles, referenceFiles };
}

function shotPrompt(shot, selectedCharacters) {
  const identityNotes = selectedCharacters.map(character => `${character.name}: ${character.description || 'match the attached reference image exactly'}`).join('\n');
  const blocks = [String(shot.prompt || '').trim()];
  if (identityNotes) blocks.push(`IDENTITY CONTINUITY (follow the attached character images):\n${identityNotes}\nKeep each named character’s face, skin tone, hair, age range, wardrobe, and distinguishing details stable. Do not replace or redesign them.`);
  if (shot.firstFrameUrl) blocks.push('Continue from the previous clip’s final-frame reference. Preserve its character pose, camera framing, light direction, set geography, and screen direction before making the next small movement.');
  blocks.push('Natural live-action photography: believable anatomy and motion, real skin and material texture, motivated practical lighting, restrained grade; avoid waxy skin, beauty-filter smoothing, artificial shine, excessive bloom, and synthetic CGI styling.');
  return blocks.filter(Boolean).join('\n\n').slice(0, 5000);
}

async function runFarm(pending, allShots, projectId, credentials, state) {
  const { cookie, bearer } = credentials;
  const characters = db.prepare('SELECT * FROM characters WHERE projectId=?').all(projectId);
  const refs = db.prepare('SELECT * FROM refs WHERE projectId=? ORDER BY rowid').all(projectId);
  state.phase = 'Uploading references';
  state.message = 'Uploading saved character and film references before rendering.';
  const { characterFiles, referenceFiles } = await uploadProjectAssets(projectId, characters, refs, cookie, bearer);
  const updateShot = db.prepare('UPDATE shots SET status=?, errorMessage=?, sessionId=COALESCE(?,sessionId), mediaUrl=COALESCE(?,mediaUrl), firstFrameUrl=COALESCE(?,firstFrameUrl), lastFrameUrl=COALESCE(?,lastFrameUrl), startedAt=COALESCE(?,startedAt), completedAt=COALESCE(?,completedAt) WHERE id=?');

  state.phase = 'Rendering clips';
  for (let index = 0; index < pending.length; index++) {
    const shot = pending[index];
    const fullIndex = allShots.findIndex(item => item.id === shot.id);
    const previous = fullIndex > 0 ? allShots[fullIndex - 1] : null;
    let firstFrameUrl = null;

    if (previous) {
      if (previous.status !== 'completed' || !previous.mediaUrl) {
        state.phase = 'Paused for continuity';
        state.error = `Shot ${shot.id} cannot continue because the previous shot is not complete. Finish or retry the earlier shot first.`;
        state.message = state.error;
        break;
      }
      firstFrameUrl = previous.lastFrameUrl || null;
      if (!firstFrameUrl) {
        state.currentShot = previous.id;
        state.message = 'Preparing the previous clip’s last frame for continuity.';
        firstFrameUrl = await extractLastFrame(previous.mediaUrl, previous.id, cookie, bearer);
        previous.lastFrameUrl = firstFrameUrl;
        db.prepare('UPDATE shots SET lastFrameUrl=? WHERE id=?').run(firstFrameUrl, previous.id);
      }
    }

    const assignedNames = safeParse(shot.characterRefs);
    const selectedCharacters = characters.filter(character => !assignedNames.length || assignedNames.includes(character.name));
    const selectedCharacterFiles = selectedCharacters.map(character => characterFiles.get(character.name)).filter(Boolean);
    const files = [...selectedCharacterFiles, ...referenceFiles];
    if (firstFrameUrl) files.push({ role: 'firstFrame', url: firstFrameUrl });

    state.currentShot = shot.id;
    state.phase = 'Rendering clips';
    state.message = `Rendering clip ${index + 1} of ${pending.length} in order.`;
    progress.set(shot.id, { status: 'submitting', pct: 5, message: 'Preparing this shot’s references.' });
    updateShot.run('submitting', null, null, null, firstFrameUrl, null, new Date().toISOString(), null, shot.id);

    let clipGenerated = false;
    try {
      const body = idea.buildShotBody(shotPrompt(shot, selectedCharacters), {
        model: 'seedance', resolution: '480p', aspect: '16:9', seconds: Math.max(1, Math.min(6, Number(shot.seconds) || 6)), files,
      });
      const init = await idea.initiateSession(body, cookie, bearer);
      const sessionId = init.session?.id;
      if (!sessionId) throw new Error('The video service did not return a session ID.');
      progress.set(shot.id, { status: 'processing', pct: 15, message: 'Rendering this clip.', sessionId });
      updateShot.run('processing', null, sessionId, null, firstFrameUrl, null, null, null, shot.id);
      const media = await idea.pollUntilDone(sessionId, cookie, bearer, (tick) => {
        const pct = Math.min(90, 15 + tick * 4);
        progress.set(shot.id, { status: 'processing', pct, message: `Rendering clip · check ${tick + 1}`, sessionId });
      });
      const mediaUrl = media.videoContent?.generatedVideoUrl || media.videoContent?.generatedPreviewUrl;
      if (!mediaUrl) throw new Error('The video service finished without returning a playable clip.');
      clipGenerated = true;
      updateShot.run('completed', null, sessionId, mediaUrl, firstFrameUrl, null, null, new Date().toISOString(), shot.id);
      shot.status = 'completed'; shot.mediaUrl = mediaUrl; shot.firstFrameUrl = firstFrameUrl;
      state.completed += 1;
      state.message = 'Clip finished. Preparing its final frame for the next shot.';
      progress.set(shot.id, { status: 'completed', pct: 96, message: 'Clip ready · extracting the hand-off frame.', url: mediaUrl });
      const lastFrameUrl = await extractLastFrame(mediaUrl, shot.id, cookie, bearer);
      shot.lastFrameUrl = lastFrameUrl;
      db.prepare('UPDATE shots SET lastFrameUrl=? WHERE id=?').run(lastFrameUrl, shot.id);
      progress.set(shot.id, { status: 'completed', pct: 100, message: 'Clip ready · next clip will continue from this frame.', url: mediaUrl });
    } catch (error) {
      const message = (error?.message || 'Render failed.').slice(0, 500);
      state.failed += clipGenerated ? 0 : 1;
      state.phase = clipGenerated ? 'Paused for continuity' : 'Paused after a render error';
      state.error = clipGenerated ? 'The clip was generated, but its last frame could not be prepared. Later shots are paused so continuity is not silently lost.' : message;
      state.message = state.error;
      if (!clipGenerated) {
        updateShot.run('failed', message, null, null, firstFrameUrl, null, null, null, shot.id);
        progress.set(shot.id, { status: 'failed', pct: 0, message });
      } else {
        updateShot.run('completed', state.error, null, null, firstFrameUrl, null, null, new Date().toISOString(), shot.id);
        progress.set(shot.id, { status: 'completed', pct: 96, message: state.error });
      }
      break;
    }
  }
  if (!state.error) { state.phase = 'Complete'; state.message = `Render queue finished: ${state.completed} clips completed in sequence.`; }
}

async function extractLastFrame(videoUrl, shotId, cookie, bearer) {
  const safeId = String(shotId).replace(/[^a-zA-Z0-9_-]/g, '_');
  const outDir = path.join(ROOT, 'out', 'frames');
  fs.mkdirSync(outDir, { recursive: true });
  const mp4 = path.join(outDir, `${safeId}.mp4`);
  const jpg = path.join(outDir, `${safeId}_last.jpg`);
  try {
    await downloadToFile(trustedMediaUrl(videoUrl), mp4);
    await execFileAsync('ffmpeg', ['-y', '-sseof', '-0.1', '-i', mp4, '-frames:v', '1', '-q:v', '2', jpg], { windowsHide: true, timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
    if (!fs.existsSync(jpg) || fs.statSync(jpg).size < 100) throw new Error('FFmpeg could not extract a final frame. Check that FFmpeg is installed and the clip is playable.');
    return await idea.uploadToPresigned(jpg, `${safeId}_last.jpg`, 'image/jpeg', cookie, bearer);
  } finally {
    try { fs.rmSync(mp4, { force: true }); } catch {}
    try { fs.rmSync(jpg, { force: true }); } catch {}
  }
}

export default r;