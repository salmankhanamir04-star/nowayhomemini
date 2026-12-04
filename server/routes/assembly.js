import { Router } from 'express';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { promisify } from 'util';
import { execFile } from 'child_process';
import { pipeline } from 'stream/promises';
import { createWriteStream } from 'fs';
import { Readable, Transform } from 'stream';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
const db = new DatabaseSync(path.join(ROOT, 'data', 'cinema.db'));
const r = Router();
const jobs = new Map();
const FILM_DIR = path.join(ROOT, 'out', 'films');
const TEMP_DIR = path.join(ROOT, 'out', 'assembly');
const MAX_CLIP_BYTES = 500 * 1024 * 1024;
const MAX_FILM_BYTES = 20 * 1024 * 1024 * 1024;
fs.mkdirSync(FILM_DIR, { recursive: true });
fs.mkdirSync(TEMP_DIR, { recursive: true });

export const TRANSITION_PRESETS = {
  dissolve: { id: 'dissolve', label: 'Seamless Cross-Dissolve', xfade: 'dissolve', duration: 0.35, hint: 'Blends frames smoothly to hide AI micro-jumps' },
  fade: { id: 'fade', label: 'Soft Cinema Crossfade', xfade: 'fade', duration: 0.4, hint: 'Gentle photographic blend between shots' },
  fadeblack: { id: 'fadeblack', label: 'Dip Through Black', xfade: 'fadeblack', duration: 0.45, hint: 'Dramatic chapter-style fade to black' },
  smoothleft: { id: 'smoothleft', label: 'Smooth Editorial Slide', xfade: 'smoothleft', duration: 0.35, hint: 'Modern rhythmic left-slide transition' },
  wipeleft: { id: 'wipeleft', label: 'Directional Whip Wipe', xfade: 'wipeleft', duration: 0.3, hint: 'Fast directional momentum cut' },
  cut: { id: 'cut', label: 'Hard Optical Cut', xfade: '', duration: 0, hint: 'Direct frame-exact join with zero overlap' },
};

function resolveTransition(id) {
  return TRANSITION_PRESETS[id] || TRANSITION_PRESETS.dissolve;
}

function safeId(value) {
  const id = String(value || '');
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new Error('Invalid film project ID.');
  return id;
}

function safeMediaUrl(value) {
  let url;
  try { url = new URL(String(value)); } catch { throw new Error('A completed clip has an invalid media URL.'); }
  if (url.protocol !== 'https:' || !(url.hostname === 'idea.ai' || url.hostname.endsWith('.idea.ai'))) throw new Error('A completed clip is not hosted on the expected idea.ai media domain.');
  return url.toString();
}

async function downloadClip(url, destination) {
  const response = await fetch(safeMediaUrl(url), { signal: AbortSignal.timeout(180000), redirect: 'error' });
  if (!response.ok || !response.body) throw new Error(`Could not download a rendered clip (${response.status}).`);
  const announced = Number(response.headers.get('content-length') || 0);
  if (announced > MAX_CLIP_BYTES) throw new Error('A clip is larger than the 500 MB import limit.');
  let bytes = 0;
  const limiter = new Transform({
    transform(chunk, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > MAX_CLIP_BYTES) return callback(new Error('A clip exceeded the 500 MB import limit.'));
      callback(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body), limiter, createWriteStream(destination));
  return bytes;
}

async function latestFilmUrl(projectId) {
  const prefix = `${safeId(projectId)}_`;
  const files = fs.readdirSync(FILM_DIR).filter(file => file.startsWith(prefix) && file.endsWith('.mp4'));
  const sorted = files.map(name => ({ name, time: fs.statSync(path.join(FILM_DIR, name)).mtimeMs })).sort((a, b) => b.time - a.time);
  return sorted.length ? `/out/films/${sorted[0].name}` : null;
}

async function probeVideoInfo(source) {
  const [audioProbe, durProbe, dimProbe] = await Promise.all([
    execFileAsync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=index', '-of', 'csv=p=0', source], { windowsHide: true, timeout: 30000 }),
    execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', source], { windowsHide: true, timeout: 30000 }),
    execFileAsync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', source], { windowsHide: true, timeout: 30000 }),
  ]);
  const hasAudio = Boolean(audioProbe.stdout.trim());
  const duration = Math.max(1, parseFloat(durProbe.stdout.trim()) || 5);
  const [wStr, hStr] = dimProbe.stdout.trim().split('x');
  const width = Number(wStr) || 854;
  const height = Number(hStr) || 480;
  return { hasAudio, duration, width, height };
}

async function normalizeClip(source, destination, { width = 854, height = 480, filmGrain = true } = {}) {
  const info = await probeVideoInfo(source);
  const args = ['-y', '-i', source];
  if (!info.hasAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');

  // Subtle 35mm organic film grain eliminates synthetic digital smoothing and unifies cross-model clips
  const grainFilter = filmGrain ? ',noise=alls=3:allf=t+u' : '';
  const vf = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p${grainFilter}`;

  args.push(
    '-map', '0:v:0',
    '-map', info.hasAudio ? '0:a:0' : '1:a:0',
    '-vf', vf,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
    '-af', 'apad', '-shortest', '-movflags', '+faststart',
    destination
  );
  await execFileAsync('ffmpeg', args, { windowsHide: true, timeout: 20 * 60 * 1000, maxBuffer: 12 * 1024 * 1024 });
}

async function joinBatchWithXfade(files, outputFile, preset) {
  if (files.length === 1) {
    fs.copyFileSync(files[0], outputFile);
    return;
  }

  const durations = await Promise.all(files.map(async f => (await probeVideoInfo(f)).duration));
  const minDur = Math.min(...durations);
  const fade = Math.max(0.15, Math.min(preset.duration, minDur * 0.25));

  const args = ['-y'];
  for (const file of files) args.push('-i', file);

  const vFilters = [];
  const aFilters = [];
  let offset = durations[0] - fade;

  vFilters.push(`[0:v][1:v]xfade=transition=${preset.xfade}:duration=${fade.toFixed(3)}:offset=${Math.max(0.05, offset).toFixed(3)}[v1]`);
  aFilters.push(`[0:a][1:a]acrossfade=d=${fade.toFixed(3)}:c1=tri:c2=tri[a1]`);

  for (let i = 2; i < files.length; i++) {
    offset += durations[i - 1] - fade;
    const prevV = `[v${i - 1}]`;
    const nextV = `[v${i}]`;
    const prevA = `[a${i - 1}]`;
    const nextA = `[a${i}]`;
    vFilters.push(`${prevV}[${i}:v]xfade=transition=${preset.xfade}:duration=${fade.toFixed(3)}:offset=${Math.max(0.05, offset).toFixed(3)}${nextV}`);
    aFilters.push(`${prevA}[${i}:a]acrossfade=d=${fade.toFixed(3)}:c1=tri:c2=tri${nextA}`);
  }

  const lastIdx = files.length - 1;
  args.push(
    '-filter_complex', `${vFilters.join(';')};${aFilters.join(';')}`,
    '-map', `[v${lastIdx}]`,
    '-map', `[a${lastIdx}]`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
    '-movflags', '+faststart',
    outputFile
  );

  await execFileAsync('ffmpeg', args, { windowsHide: true, timeout: 20 * 60 * 1000, maxBuffer: 20 * 1024 * 1024 });
}

async function joinTreeWithTransitions(files, tempDir, outputFile, preset, onProgress) {
  if (files.length <= 1 || !preset.xfade) {
    const listPath = path.join(tempDir, `concat_${Date.now()}.txt`);
    const manifest = files.map(f => `file '${f.replace(/'/g, "'\\''")}'`).join('\n');
    fs.writeFileSync(listPath, manifest, 'utf8');
    await execFileAsync('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', '-movflags', '+faststart', outputFile], { windowsHide: true, timeout: 30 * 60 * 1000, maxBuffer: 20 * 1024 * 1024 });
    return;
  }

  let current = files;
  let round = 0;
  while (current.length > 1) {
    const nextRound = [];
    const batchSize = 5;
    for (let i = 0; i < current.length; i += batchSize) {
      const slice = current.slice(i, i + batchSize);
      const isFinalPass = current.length <= batchSize && i === 0;
      const target = isFinalPass ? outputFile : path.join(tempDir, `pass_${round}_${i}.mp4`);
      onProgress?.(`Blending ${slice.length} clips with ${preset.label}…`);
      await joinBatchWithXfade(slice, target, preset);
      nextRound.push(target);
    }
    current = nextRound;
    round++;
  }
}

function buildCueSheet(clips, transitionId = 'dissolve') {
  const overlap = resolveTransition(transitionId).duration;
  let cursor = 0;
  return clips.map((clip, index) => {
    const duration = Math.max(1, Number(clip.seconds) || 6);
    const startSec = Math.max(0, cursor);
    const effectiveAdvance = index < clips.length - 1 ? Math.max(0.5, duration - overlap) : duration;
    const entry = {
      id: clip.id,
      index: index + 1,
      scene: clip.scene,
      model: clip.model || 'seedance',
      duration,
      startSec: Number(startSec.toFixed(2)),
      endSec: Number((startSec + effectiveAdvance).toFixed(2)),
      prompt: clip.prompt,
      mediaUrl: clip.mediaUrl,
    };
    cursor += effectiveAdvance;
    return entry;
  });
}

export function startProjectAssembly(rawProjectId, { autoTriggered = false, transition, filmGrain = true } = {}) {
  const projectId = safeId(rawProjectId);
  if (jobs.get(projectId)?.running) {
    return { alreadyRunning: true, total: jobs.get(projectId).total || 0 };
  }
  const projectRow = db.prepare('SELECT transition FROM projects WHERE id=?').get(projectId);
  const chosenTransition = resolveTransition(transition || projectRow?.transition || 'dissolve').id;
  if (transition) {
    try { db.prepare('UPDATE projects SET transition=? WHERE id=?').run(chosenTransition, projectId); } catch {}
  }

  const clips = db.prepare("SELECT id,scene,idx,seconds,prompt,model,mediaUrl FROM shots WHERE projectId=? AND status='completed' AND mediaUrl IS NOT NULL ORDER BY scene,idx").all(projectId);
  if (!clips.length) throw new Error('Render at least one clip before assembling the film.');
  const preset = resolveTransition(chosenTransition);
  const state = {
    running: true,
    autoTriggered,
    transition: preset.id,
    filmGrain: Boolean(filmGrain),
    phase: 'Preparing clips',
    progress: 0,
    completed: 0,
    total: clips.length,
    message: autoTriggered
      ? `Auto-assembling ${clips.length} clips with ${preset.label}.`
      : `Preparing ${clips.length} clips with ${preset.label}.`,
    outputUrl: null,
    error: '',
    cueSheet: buildCueSheet(clips, preset.id),
  };
  jobs.set(projectId, state);
  assemble(projectId, clips, state, preset, Boolean(filmGrain))
    .catch(error => {
      state.phase = 'Assembly stopped';
      state.error = error.message || 'FFmpeg could not assemble the film.';
      state.message = state.error;
    })
    .finally(() => { state.running = false; });
  return { ok: true, total: clips.length, transition: preset.id };
}

r.get('/:projectId', async (req, res) => {
  try {
    const projectId = safeId(req.params.projectId);
    const projectRow = db.prepare('SELECT transition FROM projects WHERE id=?').get(projectId);
    const clips = db.prepare("SELECT id,scene,idx,seconds,prompt,model,mediaUrl FROM shots WHERE projectId=? AND status='completed' AND mediaUrl IS NOT NULL ORDER BY scene,idx").all(projectId);
    const state = jobs.get(projectId) || { running: false, phase: 'Ready to assemble', progress: 0, message: '' };
    const transitionId = state.transition || projectRow?.transition || 'dissolve';
    res.json({
      ...state,
      transition: transitionId,
      transitions: Object.values(TRANSITION_PRESETS),
      cueSheet: buildCueSheet(clips, transitionId),
      outputUrl: state.outputUrl || await latestFilmUrl(projectId),
    });
  } catch (error) { res.status(400).json({ error: error.message }); }
});

r.post('/:projectId', (req, res) => {
  try {
    const result = startProjectAssembly(req.params.projectId, {
      autoTriggered: false,
      transition: req.body?.transition,
      filmGrain: req.body?.filmGrain !== false,
    });
    if (result.alreadyRunning) return res.status(409).json({ error: 'This film is already being assembled.' });
    res.status(202).json(result);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

async function assemble(projectId, clips, state, preset, filmGrain) {
  const timestamp = Date.now();
  const temp = path.join(TEMP_DIR, `${projectId}_${timestamp}`);
  const finalName = `${projectId}_${timestamp}.mp4`;
  const stagedOutput = path.join(temp, 'assembled.mp4');
  const finalOutput = path.join(FILM_DIR, finalName);
  fs.mkdirSync(temp, { recursive: true });
  fs.mkdirSync(path.join(temp, 'normalized'), { recursive: true });
  let totalBytes = 0;

  try {
    await execFileAsync('ffmpeg', ['-version'], { windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 });
    state.phase = 'Downloading clips';
    const rawFiles = [];
    for (let index = 0; index < clips.length; index++) {
      state.progress = Math.round(index / clips.length * 35);
      state.message = `Downloading clip ${index + 1} of ${clips.length}.`;
      const name = `${String(index + 1).padStart(5, '0')}.mp4`;
      const dest = path.join(temp, name);
      totalBytes += await downloadClip(clips[index].mediaUrl, dest);
      rawFiles.push(dest);
      state.completed = index + 1;
      if (totalBytes > MAX_FILM_BYTES) throw new Error('This film exceeds the 20 GB assembly limit. Export it in shorter parts.');
    }

    // Detect uniform target geometry from first clip (landscape 854x480 or portrait 480x854)
    const firstInfo = await probeVideoInfo(rawFiles[0]);
    const targetW = firstInfo.height > firstInfo.width ? 480 : 854;
    const targetH = firstInfo.height > firstInfo.width ? 854 : 480;

    state.phase = filmGrain ? 'Normalizing & adding 35mm grain' : 'Normalizing clips';
    const normalizedFiles = [];
    for (let index = 0; index < rawFiles.length; index++) {
      state.progress = 35 + Math.round(index / rawFiles.length * 38);
      state.message = `Normalizing clip ${index + 1} of ${rawFiles.length} (${targetW}×${targetH} 30fps${filmGrain ? ' + optical film grain' : ''}).`;
      const outFile = path.join(temp, 'normalized', `${String(index + 1).padStart(5, '0')}.mp4`);
      await normalizeClip(rawFiles[index], outFile, { width: targetW, height: targetH, filmGrain });
      normalizedFiles.push(outFile);
    }

    state.phase = preset.xfade && normalizedFiles.length > 1 ? `Applying ${preset.label}` : 'Joining clips';
    state.progress = 78;

    try {
      await joinTreeWithTransitions(normalizedFiles, temp, stagedOutput, preset, msg => {
        state.message = msg;
      });
    } catch {
      // Safe fallback to normalized hard concat if xfade fails on an unusual clip
      state.message = 'Finalizing clean normalized join with FFmpeg.';
      const fallbackList = path.join(temp, 'normalized.txt');
      fs.writeFileSync(fallbackList, normalizedFiles.map(f => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'), 'utf8');
      await execFileAsync('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', fallbackList, '-c', 'copy', '-movflags', '+faststart', stagedOutput], { windowsHide: true, timeout: 30 * 60 * 1000, maxBuffer: 20 * 1024 * 1024 });
    }

    if (!fs.existsSync(stagedOutput) || fs.statSync(stagedOutput).size < 1024) throw new Error('FFmpeg returned without a usable film file. Check the clips and try again.');
    fs.renameSync(stagedOutput, finalOutput);
    state.phase = 'Film ready';
    state.progress = 100;
    state.completed = clips.length;
    state.message = `Assembled ${clips.length} clips with ${preset.label}${filmGrain ? ' + 35mm grain blend' : ''}.`;
    state.outputUrl = `/out/films/${finalName}`;
  } finally {
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch {}
  }
}

export default r;