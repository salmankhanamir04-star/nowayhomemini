import { Router } from 'express';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { Readable, Transform } from 'node:stream';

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
  const limiter = new Transform({ transform(chunk, _encoding, callback) {
    bytes += chunk.length;
    if (bytes > MAX_CLIP_BYTES) return callback(new Error('A clip exceeded the 500 MB import limit.'));
    callback(null, chunk);
  } });
  await pipeline(Readable.fromWeb(response.body), limiter, createWriteStream(destination));
  return bytes;
}
async function latestFilmUrl(projectId) {
  const prefix = `${safeId(projectId)}_`;
  const files = fs.readdirSync(FILM_DIR).filter(file => file.startsWith(prefix) && file.endsWith('.mp4'));
  const sorted = files.map(name => ({ name, time: fs.statSync(path.join(FILM_DIR, name)).mtimeMs })).sort((a, b) => b.time - a.time);
  return sorted.length ? `/out/films/${sorted[0].name}` : null;
}
async function normalizeClip(source, destination) {
  const probe = await execFileAsync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=index', '-of', 'csv=p=0', source], { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 });
  const hasAudio = Boolean(probe.stdout.trim());
  const args = ['-y', '-i', source];
  if (!hasAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
  args.push('-map', '0:v:0', '-map', hasAudio ? '0:a:0' : '1:a:0', '-vf', 'scale=854:480:force_original_aspect_ratio=decrease,pad=854:480:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', '-af', 'apad', '-shortest', '-movflags', '+faststart', destination);
  await execFileAsync('ffmpeg', args, { windowsHide: true, timeout: 20 * 60 * 1000, maxBuffer: 12 * 1024 * 1024 });
}

r.get('/:projectId', async (req, res) => {
  try {
    const projectId = safeId(req.params.projectId);
    const state = jobs.get(projectId) || { running: false, phase: 'Ready to assemble', progress: 0, message: '' };
    res.json({ ...state, outputUrl: state.outputUrl || await latestFilmUrl(projectId) });
  } catch (error) { res.status(400).json({ error: error.message }); }
});

r.post('/:projectId', (req, res) => {
  let projectId;
  try { projectId = safeId(req.params.projectId); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  if (jobs.get(projectId)?.running) return res.status(409).json({ error: 'This film is already being assembled.' });
  const clips = db.prepare("SELECT id,scene,idx,seconds,mediaUrl FROM shots WHERE projectId=? AND status='completed' AND mediaUrl IS NOT NULL ORDER BY scene,idx").all(projectId);
  if (!clips.length) return res.status(400).json({ error: 'Render at least one clip before assembling the film.' });
  const state = { running: true, phase: 'Preparing clips', progress: 0, completed: 0, total: clips.length, message: `Preparing ${clips.length} clips in story order.`, outputUrl: null, error: '' };
  jobs.set(projectId, state);
  assemble(projectId, clips, state)
    .catch(error => { state.phase = 'Assembly stopped'; state.error = error.message || 'FFmpeg could not assemble the film.'; state.message = state.error; })
    .finally(() => { state.running = false; });
  res.status(202).json({ ok: true, total: clips.length });
});

async function assemble(projectId, clips, state) {
  const timestamp = Date.now();
  const temp = path.join(TEMP_DIR, `${projectId}_${timestamp}`);
  const finalName = `${projectId}_${timestamp}.mp4`;
  const stagedOutput = path.join(temp, 'assembled.mp4');
  const finalOutput = path.join(FILM_DIR, finalName);
  fs.mkdirSync(temp, { recursive: true });
  let totalBytes = 0;
  try {
    await execFileAsync('ffmpeg', ['-version'], { windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 });
    state.phase = 'Downloading clips';
    for (let index = 0; index < clips.length; index++) {
      state.progress = Math.round(index / clips.length * 45);
      state.message = `Downloading clip ${index + 1} of ${clips.length}.`;
      const name = `${String(index + 1).padStart(5, '0')}.mp4`;
      totalBytes += await downloadClip(clips[index].mediaUrl, path.join(temp, name));
      state.completed = index + 1;
      if (totalBytes > MAX_FILM_BYTES) throw new Error('This film exceeds the 20 GB assembly limit. Export it in shorter parts.');
    }

    const manifest = clips.map((_clip, index) => `file '${String(index + 1).padStart(5, '0')}.mp4'`).join('\n');
    fs.writeFileSync(path.join(temp, 'clips.txt'), manifest, 'utf8');
    state.phase = 'Joining clips'; state.progress = 50; state.message = 'Joining clips in story order with FFmpeg.';
    try {
      await execFileAsync('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', 'clips.txt', '-c', 'copy', '-movflags', '+faststart', 'assembled.mp4'], { cwd: temp, windowsHide: true, timeout: 2 * 60 * 60 * 1000, maxBuffer: 20 * 1024 * 1024 });
    } catch {
      state.phase = 'Normalizing video'; state.progress = 55;
      fs.mkdirSync(path.join(temp, 'normalized'), { recursive: true });
      for (let index = 0; index < clips.length; index++) {
        state.progress = 55 + Math.round(index / clips.length * 35);
        state.message = `Making clip ${index + 1} of ${clips.length} compatible with the full film.`;
        const name = `${String(index + 1).padStart(5, '0')}.mp4`;
        await normalizeClip(path.join(temp, name), path.join(temp, 'normalized', name));
      }
      const normalizedList = clips.map((_clip, index) => `file 'normalized/${String(index + 1).padStart(5, '0')}.mp4'`).join('\n');
      fs.writeFileSync(path.join(temp, 'normalized.txt'), normalizedList, 'utf8');
      state.phase = 'Joining normalized clips'; state.progress = 92; state.message = 'Joining the normalized 480p clips into one master.';
      await execFileAsync('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', 'normalized.txt', '-c', 'copy', '-movflags', '+faststart', 'assembled.mp4'], { cwd: temp, windowsHide: true, timeout: 2 * 60 * 60 * 1000, maxBuffer: 20 * 1024 * 1024 });
    }
    if (!fs.existsSync(stagedOutput) || fs.statSync(stagedOutput).size < 1024) throw new Error('FFmpeg returned without a usable film file. Check the clips and try again.');
    fs.renameSync(stagedOutput, finalOutput);
    state.phase = 'Film ready'; state.progress = 100; state.completed = clips.length;
    state.message = `Assembled ${clips.length} clips into one playable MP4.`;
    state.outputUrl = `/out/films/${finalName}`;
  } finally {
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch {}
  }
}

export default r;