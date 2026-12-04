import { Router } from 'express';
import multer from 'multer';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { analyzeRefilmSegments, CAMERA_PRESETS } from '../services/geminiDirector.js';
import { getGeminiApiKey } from '../services/runtimeSettings.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(ROOT, 'data');
const REFILM_ROOT = path.resolve(ROOT, 'uploads', 'refilm');
const FRAMES_DIR = path.join(ROOT, 'out', 'frames');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(REFILM_ROOT, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'cinema.db'));

function safeProjectId(raw) {
  const id = String(raw || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) {
    const err = new Error('Invalid film project ID.');
    err.status = 400;
    throw err;
  }
  const row = db.prepare('SELECT id FROM projects WHERE id=?').get(id);
  if (!row) {
    const err = new Error('Film project not found.');
    err.status = 404;
    throw err;
  }
  return id;
}

function projectRefilmDir(projectId) {
  const dir = path.resolve(REFILM_ROOT, projectId);
  if (!dir.startsWith(REFILM_ROOT + path.sep)) {
    throw new Error('Invalid refilm workspace path.');
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function makeId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function runInTransaction(fn) {
  db.exec('BEGIN');
  try {
    const res = fn();
    db.exec('COMMIT');
    return res;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

async function probeMedia(filePath) {
  const { stdout } = await execFileAsync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration,format_name:stream=codec_type,width,height', '-of', 'json', filePath],
    { windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024 }
  );
  const info = JSON.parse(stdout || '{}');
  const streams = Array.isArray(info.streams) ? info.streams : [];
  const vStream = streams.find(s => s.codec_type === 'video');
  const duration = parseFloat(info.format?.duration || '0') || 0;
  return {
    hasVideo: Boolean(vStream),
    width: Number(vStream?.width || 0),
    height: Number(vStream?.height || 0),
    duration,
  };
}

function cleanSegmentsInDir(dir) {
  for (const name of fs.readdirSync(dir)) {
    if (/^(part_\d+\.(mp4|jpg)|manifest\.json)$/.test(name)) {
      try { fs.rmSync(path.join(dir, name), { force: true }); } catch {}
    }
  }
}

function readManifest(dir) {
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return null;
  }
}

const storage = multer.diskStorage({
  destination: (req, _file, callback) => {
    try {
      const pid = safeProjectId(req.params.projectId);
      const dir = projectRefilmDir(pid);
      callback(null, dir);
    } catch (err) {
      callback(err);
    }
  },
  filename: (_req, _file, callback) => {
    callback(null, `upload_${Date.now()}_${randomUUID()}.mp4`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 500 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    const ext = path.extname(path.basename(file.originalname || '')).toLowerCase();
    const okMime = file.mimetype === 'video/mp4' || file.mimetype === 'application/octet-stream';
    if (ext !== '.mp4' || !okMime) {
      return callback(new Error('Refilming accepts MP4 (.mp4) video files only.'));
    }
    callback(null, true);
  },
});

const r = Router();

r.get('/:projectId', (req, res) => {
  try {
    const pid = safeProjectId(req.params.projectId);
    const dir = projectRefilmDir(pid);
    const manifest = readManifest(dir);
    res.json(manifest || { projectId: pid, segments: [], totalDuration: 0 });
  } catch (err) {
    res.status(err?.status || 400).json({ error: err.message });
  }
});

r.post('/:projectId/upload', upload.single('file'), async (req, res) => {
  let rawPath = '';
  try {
    const pid = safeProjectId(req.params.projectId);
    const dir = projectRefilmDir(pid);
    if (!req.file) return res.status(400).json({ error: 'Choose an MP4 video file (up to 10 minutes).' });
    rawPath = req.file.path;

    const meta = await probeMedia(rawPath);
    if (!meta.hasVideo || meta.duration <= 0) {
      throw Object.assign(new Error('The uploaded file does not contain a readable MP4 video stream.'), { status: 400 });
    }
    if (meta.duration < 2.5) {
      throw Object.assign(new Error('The uploaded MP4 must be at least 3 seconds long.'), { status: 400 });
    }
    if (meta.duration > 605) {
      const mins = (meta.duration / 60).toFixed(1);
      throw Object.assign(new Error(`This video is ${mins} minutes long. Refilming supports MP4 uploads up to 10 minutes (600 seconds).`), { status: 400 });
    }

    cleanSegmentsInDir(dir);

    // Choose normalized dimensions meeting Seedance 2.0 minFramePixels (>= 409,600) & <= 2.08M
    let outW = 960;
    let outH = 540;
    if (meta.height > meta.width) {
      outW = 540;
      outH = 960;
    } else if (Math.abs(meta.width - meta.height) <= 40) {
      outW = 720;
      outH = 720;
    }

    const vf = `scale=${outW}:${outH}:force_original_aspect_ratio=decrease,pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format=yuv420p`;
    const segPattern = path.join(dir, 'part_%04d.mp4');

    await execFileAsync(
      'ffmpeg',
      [
        '-y', '-i', rawPath,
        '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', vf,
        '-force_key_frames', 'expr:gte(t,n_forced*6)',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
        '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
        '-f', 'segment', '-segment_time', '6', '-reset_timestamps', '1',
        segPattern,
      ],
      { windowsHide: true, timeout: 10 * 60 * 1000, maxBuffer: 20 * 1024 * 1024 }
    );

    let partNames = fs.readdirSync(dir).filter(n => /^part_\d+\.mp4$/.test(n)).sort();
    if (!partNames.length) {
      throw new Error('FFmpeg could not trim the uploaded MP4 into 6-second clips.');
    }

    // Merge tiny <2.5s final tail segment into the previous chunk so Seedance/MiniMax minDuration (2s) always passes
    if (partNames.length > 1) {
      const lastFile = path.join(dir, partNames[partNames.length - 1]);
      const lastMeta = await probeMedia(lastFile);
      if (lastMeta.duration < 2.5) {
        const prevName = partNames[partNames.length - 2];
        const prevStartSec = (partNames.length - 2) * 6;
        try { fs.rmSync(lastFile, { force: true }); } catch {}
        await execFileAsync(
          'ffmpeg',
          [
            '-y', '-ss', String(prevStartSec), '-i', rawPath,
            '-map', '0:v:0', '-map', '0:a:0?',
            '-vf', vf,
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
            '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
            path.join(dir, prevName),
          ],
          { windowsHide: true, timeout: 120000, maxBuffer: 8 * 1024 * 1024 }
        );
        partNames = fs.readdirSync(dir).filter(n => /^part_\d+\.mp4$/.test(n)).sort();
      }
    }

    const segments = [];
    let cursor = 0;
    for (let i = 0; i < partNames.length; i++) {
      const fileName = partNames[i];
      const videoDisk = path.join(dir, fileName);
      const segMeta = await probeMedia(videoDisk);
      const dur = Math.max(2, Number(segMeta.duration.toFixed(2)) || 6);
      const thumbName = fileName.replace(/\.mp4$/, '.jpg');
      const thumbDisk = path.join(dir, thumbName);
      const seekPoint = Math.min(1.0, Math.max(0.1, dur * 0.35)).toFixed(2);
      await execFileAsync(
        'ffmpeg',
        ['-y', '-ss', seekPoint, '-i', videoDisk, '-frames:v', '1', '-q:v', '3', thumbDisk],
        { windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024 }
      ).catch(() => {});

      const startSec = Number(cursor.toFixed(2));
      const endSec = Number((cursor + dur).toFixed(2));
      cursor += dur;

      segments.push({
        index: i,
        fileName,
        videoUrl: `/uploads/refilm/${pid}/${fileName}`,
        thumbUrl: fs.existsSync(thumbDisk) ? `/uploads/refilm/${pid}/${thumbName}` : '',
        duration: dur,
        startSec,
        endSec,
      });
    }

    const totalDuration = Math.round(cursor || meta.duration);
    const manifest = {
      projectId: pid,
      originalName: path.basename(req.file.originalname || 'film.mp4'),
      width: outW,
      height: outH,
      totalDuration,
      segmentCount: segments.length,
      uploadedAt: new Date().toISOString(),
      segments,
    };
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

    const refilmMode = ['replace_main', 'replace_all', 'visual_remake'].includes(req.body?.refilmMode)
      ? req.body.refilmMode
      : 'replace_main';
    db.prepare('UPDATE projects SET targetSeconds=?, refilmSourceUrl=?, refilmMode=?, prefer6s=1 WHERE id=?')
      .run(Math.max(4, Math.min(600, totalDuration)), segments[0]?.videoUrl || '', refilmMode, pid);

    res.json(manifest);
  } catch (err) {
    res.status(err?.status || 500).json({ error: err.message || 'Could not process the uploaded MP4 film.' });
  } finally {
    if (rawPath) {
      try { fs.rmSync(rawPath, { force: true }); } catch {}
    }
  }
});

r.post('/:projectId/build-queue', async (req, res) => {
  try {
    const pid = safeProjectId(req.params.projectId);
    const dir = projectRefilmDir(pid);
    const manifest = readManifest(dir);
    if (!manifest?.segments?.length) {
      return res.status(400).json({ error: 'Upload and trim an MP4 film first before generating the Refilm queue.' });
    }

    const refilmMode = ['replace_main', 'replace_all', 'visual_remake'].includes(req.body?.refilmMode)
      ? req.body.refilmMode
      : 'replace_main';
    const targetCharacterNote = String(req.body?.targetCharacterNote || '').trim().slice(0, 300);
    const model = req.body?.model === 'minimax' ? 'minimax' : 'seedance';
    const cameraPreset = CAMERA_PRESETS[req.body?.cameraPreset] ? req.body.cameraPreset : 'vision3';
    const presetRule = CAMERA_PRESETS[cameraPreset].promptRule;
    const useGeminiVision = Boolean(req.body?.useGeminiVision) && Boolean(getGeminiApiKey());
    const replaceExistingQueue = req.body?.replaceExistingQueue !== false;

    const allCharacters = db.prepare('SELECT * FROM characters WHERE projectId=?').all(pid);
    const requestedNames = Array.isArray(req.body?.characterNames) && req.body.characterNames.length
      ? req.body.characterNames.map(n => String(n).trim()).filter(Boolean)
      : allCharacters.map(c => c.name);
    const selectedCharacters = allCharacters.filter(c => requestedNames.includes(c.name));
    const effectiveNames = selectedCharacters.length ? selectedCharacters.map(c => c.name) : allCharacters.map(c => c.name);

    if ((refilmMode === 'replace_main' || refilmMode === 'replace_all') && !effectiveNames.length) {
      return res.status(400).json({ error: 'Upload at least one replacement character in Step 02 (Cast & refs) before building a character-replacement queue.' });
    }

    const existingShots = db.prepare('SELECT id FROM shots WHERE projectId=?').all(pid);
    if (existingShots.length && !replaceExistingQueue) {
      return res.status(409).json({ error: 'This film already has a shot queue. Enable queue replacement or clear it first.' });
    }

    let visionMap = new Map();
    if (useGeminiVision) {
      const enriched = manifest.segments.map(seg => {
        let thumbBase64 = '';
        if (seg.thumbUrl) {
          const thumbDisk = path.join(dir, path.basename(seg.thumbUrl));
          if (fs.existsSync(thumbDisk)) {
            thumbBase64 = fs.readFileSync(thumbDisk).toString('base64');
          }
        }
        return { ...seg, thumbBase64 };
      });
      visionMap = await analyzeRefilmSegments({
        segments: enriched,
        characters: selectedCharacters.length ? selectedCharacters : allCharacters,
        refilmMode,
        targetCharacterNote,
        cameraPreset,
      });
    }

    const castDesc = (selectedCharacters.length ? selectedCharacters : allCharacters)
      .map(c => `${c.name}${c.description ? ` (${c.description})` : ''}`)
      .join(', ') || 'the uploaded cast portrait';
    const targetWho = targetCharacterNote || 'the main character';

    const insert = db.prepare(
      'INSERT INTO shots (id,projectId,scene,idx,prompt,model,modelReason,resolution,aspect,seconds,status,characterRefs,sourceVideoUrl,refilmMode,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
    );

    const createdShots = [];
    runInTransaction(() => {
      if (existingShots.length) {
        db.prepare('DELETE FROM shots WHERE projectId=?').run(pid);
      }
      db.prepare('UPDATE projects SET refilmMode=?, refilmTargetNote=?, prefer6s=1 WHERE id=?')
        .run(refilmMode, targetCharacterNote, pid);

      for (let i = 0; i < manifest.segments.length; i++) {
        const seg = manifest.segments[i];
        const minSec = model === 'minimax' ? 5 : 4;
        const seconds = Math.max(minSec, Math.min(6, Math.round(Number(seg.duration) || 6)));
        const vision = visionMap.get(seg.index);

        let prompt;
        if (vision?.prompt) {
          prompt = vision.prompt;
        } else if (refilmMode === 'replace_all') {
          prompt = `Refilm clip ${i + 1} (${seg.startSec}s–${seg.endSec}s) from [vid1]: preserve exact camera movement, framing, set architecture, practical lighting, and beat timing of [vid1], seamlessly replacing all foreground characters with ${castDesc}. Natural unretouched skin micro-pores, low specular sheen, organic fabric weight, ${presetRule}`;
        } else if (refilmMode === 'visual_remake') {
          prompt = `Live-action 35mm cinema remake of clip ${i + 1} (${seg.startSec}s–${seg.endSec}s) from [vid1]: match exact shot composition, camera trajectory, lighting contrast, and timing from [vid1] starring ${castDesc}. Unretouched skin texture, visible pores, real material physics, ${presetRule}`;
        } else {
          prompt = `Character replacement clip ${i + 1} (${seg.startSec}s–${seg.endSec}s) from [vid1]: keep the entire existing film scene, background actors, environment, camera motion, and practical lighting from [vid1] unchanged while seamlessly replacing ${targetWho} with ${castDesc}. Natural unretouched skin pores, realistic shadow integration on face and clothes, ${presetRule}`;
        }

        const reason = vision?.sceneSummary
          ? `Refilm Part ${i + 1}: ${vision.sceneSummary}`
          : `Refilm Part ${i + 1} (${seg.startSec}s–${seg.endSec}s) anchored to [vid1]`;

        const shotId = makeId('sh');
        const sceneNum = Math.floor(i / 10) + 1;
        insert.run(
          shotId, pid, sceneNum, i, prompt.slice(0, 6000), model, reason.slice(0, 300),
          '480p', '16:9', seconds, 'queued', JSON.stringify(effectiveNames),
          seg.videoUrl, refilmMode, new Date().toISOString()
        );
        createdShots.push({ id: shotId, idx: i, seconds, sourceVideoUrl: seg.videoUrl });
      }
    });

    for (const s of existingShots) {
      const safeId = String(s.id).replace(/[^a-zA-Z0-9_-]/g, '_');
      for (const suffix of ['_last.jpg', '.mp4']) {
        try { fs.rmSync(path.join(FRAMES_DIR, `${safeId}${suffix}`), { force: true }); } catch {}
      }
    }

    res.json({
      ok: true,
      count: createdShots.length,
      analyzedWithVision: visionMap.size,
      refilmMode,
      model,
    });
  } catch (err) {
    res.status(err?.status || 500).json({ error: err.message || 'Could not build Refilm queue.' });
  }
});

r.delete('/:projectId', (req, res) => {
  try {
    const pid = safeProjectId(req.params.projectId);
    const dir = projectRefilmDir(pid);
    cleanSegmentsInDir(dir);
    db.prepare("UPDATE projects SET refilmSourceUrl='', refilmMode='' WHERE id=?").run(pid);
    res.json({ ok: true });
  } catch (err) {
    res.status(err?.status || 400).json({ error: err.message });
  }
});

r.use((error, _req, res, _next) => {
  const status = error instanceof multer.MulterError
    ? (error.code === 'LIMIT_FILE_SIZE' ? 413 : 400)
    : (error?.status || 400);
  res.status(status).json({ error: error.message || 'MP4 upload failed.' });
});

export default r;
