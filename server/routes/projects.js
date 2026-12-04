import { Router } from 'express';
import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(ROOT, 'data');
const FILM_DIR = path.join(ROOT, 'out', 'films');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(FILM_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'cinema.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY, name TEXT, subject TEXT, targetSeconds INTEGER,
    styleBible TEXT, screenplay TEXT, createdAt TEXT
  );
  CREATE TABLE IF NOT EXISTS characters (
    id TEXT PRIMARY KEY, projectId TEXT, name TEXT, description TEXT, imagePath TEXT
  );
  CREATE TABLE IF NOT EXISTS shots (
    id TEXT PRIMARY KEY, projectId TEXT, scene INTEGER, idx INTEGER,
    prompt TEXT, model TEXT, resolution TEXT, aspect TEXT, seconds INTEGER,
    status TEXT, sessionId TEXT, mediaUrl TEXT, file TEXT, firstFrameUrl TEXT,
    lastFrameUrl TEXT, characterRefs TEXT, errorMessage TEXT, startedAt TEXT,
    completedAt TEXT, createdAt TEXT
  );
  CREATE TABLE IF NOT EXISTS refs (
    id TEXT PRIMARY KEY, projectId TEXT, kind TEXT, filePath TEXT, note TEXT
  );
`);
for (const [column, type] of [['lastFrameUrl', 'TEXT'], ['characterRefs', 'TEXT'], ['errorMessage', 'TEXT'], ['startedAt', 'TEXT'], ['completedAt', 'TEXT'], ['firstFrameUrl', 'TEXT'], ['modelReason', 'TEXT'], ['sourceVideoUrl', 'TEXT'], ['refilmMode', 'TEXT']]) {
  try { db.exec(`ALTER TABLE shots ADD COLUMN ${column} ${type}`); } catch { /* Column already exists. */ }
}
for (const [column, type] of [['transition', 'TEXT'], ['referenceQuery', 'TEXT'], ['refilmSourceUrl', 'TEXT'], ['refilmMode', 'TEXT'], ['refilmTargetNote', 'TEXT'], ['prefer6s', 'INTEGER']]) {
  try { db.exec(`ALTER TABLE projects ADD COLUMN ${column} ${type}`); } catch { /* Column already exists. */ }
}

const r = Router();
const makeId = prefix => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const parseStoredJson = value => {
  if (!value) return null;
  try { return JSON.parse(value); } catch { return value; }
};
const projectExists = id => Boolean(db.prepare('SELECT id FROM projects WHERE id=?').get(id));

function runInTransaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

function latestMasterFor(projectId) {
  try {
    const prefix = `${projectId}_`;
    const files = fs.readdirSync(FILM_DIR).filter(file => file.startsWith(prefix) && file.endsWith('.mp4'));
    const sorted = files.map(name => ({ name, time: fs.statSync(path.join(FILM_DIR, name)).mtimeMs })).sort((a, b) => b.time - a.time);
    return sorted.length ? `/out/films/${sorted[0].name}` : null;
  } catch {
    return null;
  }
}

r.get('/', (_, res) => {
  const projects = db.prepare('SELECT * FROM projects ORDER BY createdAt DESC').all();
  const enriched = projects.map(project => {
    const shotStats = db.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completed FROM shots WHERE projectId=?").get(project.id);
    const charStats = db.prepare('SELECT COUNT(*) AS total FROM characters WHERE projectId=?').get(project.id);
    const previewShot = db.prepare("SELECT mediaUrl FROM shots WHERE projectId=? AND status='completed' AND mediaUrl IS NOT NULL ORDER BY scene,idx LIMIT 1").get(project.id);
    const leadChar = db.prepare('SELECT imagePath FROM characters WHERE projectId=? AND imagePath IS NOT NULL LIMIT 1').get(project.id);
    return {
      ...project,
      shotCount: Number(shotStats?.total || 0),
      completedCount: Number(shotStats?.completed || 0),
      characterCount: Number(charStats?.total || 0),
      previewClipUrl: previewShot?.mediaUrl || null,
      leadImageUrl: leadChar?.imagePath || null,
      latestMasterUrl: latestMasterFor(project.id),
    };
  });
  res.json(enriched);
});

r.post('/', (req, res) => {
  const name = String(req.body?.name || '').trim();
  const isRefilm = req.body?.mode === 'refilm' || Boolean(req.body?.refilmMode);
  const rawSubject = String(req.body?.subject || '').trim();
  const subject = rawSubject || (isRefilm ? 'Refilming uploaded MP4 with custom character replacement.' : '');
  const referenceQuery = String(req.body?.referenceQuery || '').trim().slice(0, 800);
  const validTransitions = new Set(['dissolve', 'fade', 'fadeblack', 'smoothleft', 'wipeleft', 'cut']);
  const transition = typeof req.body?.transition === 'string' && validTransitions.has(req.body.transition.trim()) ? req.body.transition.trim() : 'dissolve';
  const validRefilm = new Set(['replace_main', 'replace_all', 'visual_remake']);
  const refilmMode = typeof req.body?.refilmMode === 'string' && validRefilm.has(req.body.refilmMode.trim()) ? req.body.refilmMode.trim() : '';
  const refilmTargetNote = String(req.body?.refilmTargetNote || '').trim().slice(0, 300);
  const prefer6s = req.body?.prefer6s === false ? 0 : 1;
  const targetSeconds = Math.max(1, Math.min(3600, Math.round(Number(req.body?.targetSeconds) || 60)));
  if (!name || name.length > 100 || subject.length > 3000) return res.status(400).json({ error: 'Add a title (up to 100 characters) and a film idea (up to 3,000 characters).' });
  const id = makeId('p');
  const createdAt = new Date().toISOString();
  db.prepare('INSERT INTO projects (id,name,subject,targetSeconds,referenceQuery,transition,refilmMode,refilmTargetNote,prefer6s,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(id, name, subject, targetSeconds, referenceQuery, transition, refilmMode, refilmTargetNote, prefer6s, createdAt);
  res.json({ id, name, subject, targetSeconds, referenceQuery, transition, refilmMode, refilmTargetNote, prefer6s, createdAt });
});

r.get('/:id', (req, res) => {
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(req.params.id);
  if (!project) return res.status(404).json({ error: 'Film not found.' });
  const characters = db.prepare('SELECT * FROM characters WHERE projectId=?').all(req.params.id);
  const shots = db.prepare('SELECT * FROM shots WHERE projectId=? ORDER BY scene,idx').all(req.params.id).map(shot => ({ ...shot, characterRefs: parseStoredJson(shot.characterRefs) || [] }));
  const refs = db.prepare('SELECT * FROM refs WHERE projectId=? ORDER BY rowid').all(req.params.id);
  res.json({ ...project, screenplay: parseStoredJson(project.screenplay), characters, shots, refs, latestMasterUrl: latestMasterFor(req.params.id) });
});

r.put('/:id', (req, res) => {
  if (!projectExists(req.params.id)) return res.status(404).json({ error: 'Film not found.' });
  const { name, subject, targetSeconds, styleBible, screenplay, referenceQuery, transition, refilmMode, refilmTargetNote, prefer6s } = req.body || {};
  const nextName = typeof name === 'string' ? name.trim().slice(0, 100) : null;
  const nextSubject = typeof subject === 'string' ? subject.trim().slice(0, 3000) : null;
  const nextTarget = targetSeconds === undefined ? null : Math.max(1, Math.min(3600, Math.round(Number(targetSeconds) || 60)));
  const nextScreenplay = screenplay === undefined ? null : JSON.stringify(screenplay);
  const nextRefQuery = typeof referenceQuery === 'string' ? referenceQuery.trim().slice(0, 800) : null;
  const nextTransition = typeof transition === 'string' ? transition.trim().slice(0, 32) : null;
  const nextRefilmMode = typeof refilmMode === 'string' ? refilmMode.trim().slice(0, 32) : null;
  const nextRefilmTarget = typeof refilmTargetNote === 'string' ? refilmTargetNote.trim().slice(0, 300) : null;
  const nextPrefer6s = prefer6s === undefined ? null : (prefer6s ? 1 : 0);
  db.prepare('UPDATE projects SET name=COALESCE(?,name), subject=COALESCE(?,subject), targetSeconds=COALESCE(?,targetSeconds), styleBible=COALESCE(?,styleBible), screenplay=COALESCE(?,screenplay), referenceQuery=COALESCE(?,referenceQuery), transition=COALESCE(?,transition), refilmMode=COALESCE(?,refilmMode), refilmTargetNote=COALESCE(?,refilmTargetNote), prefer6s=COALESCE(?,prefer6s) WHERE id=?')
    .run(nextName, nextSubject, nextTarget, styleBible === undefined ? null : String(styleBible).slice(0, 12000), nextScreenplay, nextRefQuery, nextTransition, nextRefilmMode, nextRefilmTarget, nextPrefer6s, req.params.id);
  res.json({ ok: true });
});

r.post('/:id/characters', (req, res) => {
  if (!projectExists(req.params.id)) return res.status(404).json({ error: 'Film not found.' });
  const name = String(req.body?.name || '').trim();
  const description = String(req.body?.description || '').trim();
  const imagePath = String(req.body?.imagePath || '').trim();
  if (!name || name.length > 80 || description.length > 1500) return res.status(400).json({ error: 'Add a character name and a concise description.' });
  if (!imagePath.startsWith('/uploads/characters/')) return res.status(400).json({ error: 'Choose a character image uploaded to this film.' });
  const id = makeId('c');
  db.prepare('INSERT INTO characters (id,projectId,name,description,imagePath) VALUES (?,?,?,?,?)').run(id, req.params.id, name, description, imagePath);
  res.json({ id, name, description, imagePath });
});

r.put('/:id/characters/:cid', (req, res) => {
  if (!projectExists(req.params.id)) return res.status(404).json({ error: 'Film not found.' });
  const existing = db.prepare('SELECT * FROM characters WHERE id=? AND projectId=?').get(req.params.cid, req.params.id);
  if (!existing) return res.status(404).json({ error: 'Character not found.' });
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 80) : existing.name;
  const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 1500) : existing.description;
  const imagePath = typeof req.body?.imagePath === 'string' && req.body.imagePath.startsWith('/uploads/characters/')
    ? req.body.imagePath.trim()
    : existing.imagePath;
  if (!name) return res.status(400).json({ error: 'Character name cannot be empty.' });
  db.prepare('UPDATE characters SET name=?, description=?, imagePath=? WHERE id=? AND projectId=?')
    .run(name, description, imagePath, req.params.cid, req.params.id);
  res.json({ id: req.params.cid, name, description, imagePath });
});

r.delete('/:id/characters/:cid', (req, res) => {
  db.prepare('DELETE FROM characters WHERE id=? AND projectId=?').run(req.params.cid, req.params.id);
  res.json({ ok: true });
});

r.post('/:id/refs', (req, res) => {
  if (!projectExists(req.params.id)) return res.status(404).json({ error: 'Film not found.' });
  const kind = req.body?.kind === 'video' ? 'video' : 'image';
  const filePath = String(req.body?.filePath || '').trim();
  const note = String(req.body?.note || '').trim().slice(0, 500);
  if (!filePath.startsWith('/uploads/refs/')) return res.status(400).json({ error: 'Upload a reference asset to this film first.' });
  const id = makeId('r');
  db.prepare('INSERT INTO refs (id,projectId,kind,filePath,note) VALUES (?,?,?,?,?)').run(id, req.params.id, kind, filePath, note);
  res.json({ id, kind, filePath, note });
});

r.delete('/:id/refs/:rid', (req, res) => {
  db.prepare('DELETE FROM refs WHERE id=? AND projectId=?').run(req.params.rid, req.params.id);
  res.json({ ok: true });
});

r.post('/:id/shots', (req, res) => {
  if (!projectExists(req.params.id)) return res.status(404).json({ error: 'Film not found.' });
  const shots = Array.isArray(req.body?.shots) ? req.body.shots : [];
  if (!shots.length || shots.length > 1200) return res.status(400).json({ error: 'Add between 1 and 1,200 shots.' });
  const existing = db.prepare('SELECT COUNT(*) AS count FROM shots WHERE projectId=?').get(req.params.id).count;
  if (existing) return res.status(409).json({ error: 'This film already has a shot queue. Clear the queue first or start a new film project.' });

  const projectCharacters = db.prepare('SELECT name FROM characters WHERE projectId=?').all(req.params.id).map(c => c.name);
  const insert = db.prepare('INSERT INTO shots (id,projectId,scene,idx,prompt,model,modelReason,resolution,aspect,seconds,status,characterRefs,sourceVideoUrl,refilmMode,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  let inserted = 0;
  runInTransaction(() => {
    for (let index = 0; index < shots.length; index++) {
      const shot = shots[index] || {};
      const prompt = String(shot.prompt || '').trim().slice(0, 6500);
      if (!prompt) continue;
      const model = shot.model === 'minimax' ? 'minimax' : 'seedance';
      const minSec = model === 'minimax' ? 5 : 4;
      const seconds = Math.max(minSec, Math.min(6, Math.round(Number(shot.seconds) || 6)));
      const modelReason = String(shot.modelReason || '').trim().slice(0, 300);
      const sourceVideoUrl = typeof shot.sourceVideoUrl === 'string' && shot.sourceVideoUrl.startsWith('/uploads/refilm/')
        ? shot.sourceVideoUrl.trim().slice(0, 500)
        : '';
      const refilmMode = String(shot.refilmMode || '').trim().slice(0, 32);
      const rawNames = Array.isArray(shot.characterRefs) ? shot.characterRefs.map(name => String(name).slice(0, 80)).filter(Boolean).slice(0, 20) : [];
      const names = rawNames.length ? rawNames : projectCharacters;
      insert.run(makeId('sh'), req.params.id, Math.max(1, Math.round(Number(shot.scene) || 1)), index, prompt, model, modelReason, '480p', '16:9', seconds, 'queued', JSON.stringify(names), sourceVideoUrl, refilmMode, new Date().toISOString());
      inserted++;
    }
  });
  res.json({ ok: true, count: inserted });
});

r.put('/:id/shots/:shotId', (req, res) => {
  if (!projectExists(req.params.id)) return res.status(404).json({ error: 'Film not found.' });
  const existing = db.prepare('SELECT * FROM shots WHERE id=? AND projectId=?').get(req.params.shotId, req.params.id);
  if (!existing) return res.status(404).json({ error: 'Shot not found.' });
  const nextModel = req.body?.model === 'minimax' ? 'minimax' : (req.body?.model === 'seedance' ? 'seedance' : existing.model);
  const minSec = nextModel === 'minimax' ? 5 : 4;
  const nextPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 6500) : existing.prompt;
  const nextSeconds = req.body?.seconds !== undefined
    ? Math.max(minSec, Math.min(6, Math.round(Number(req.body.seconds) || 6)))
    : Math.max(minSec, Math.min(6, Number(existing.seconds) || 6));
  const nextRefs = Array.isArray(req.body?.characterRefs)
    ? JSON.stringify(req.body.characterRefs.map(n => String(n).slice(0, 80)).filter(Boolean))
    : existing.characterRefs;
  const nextReason = typeof req.body?.modelReason === 'string' ? req.body.modelReason.trim().slice(0, 300) : (existing.modelReason || '');
  if (!nextPrompt) return res.status(400).json({ error: 'Shot prompt cannot be empty.' });
  db.prepare('UPDATE shots SET prompt=?, model=?, modelReason=?, seconds=?, characterRefs=? WHERE id=? AND projectId=?')
    .run(nextPrompt, nextModel, nextReason, nextSeconds, nextRefs, req.params.shotId, req.params.id);
  res.json({ ok: true, id: req.params.shotId, model: nextModel, seconds: nextSeconds, prompt: nextPrompt, modelReason: nextReason });
});

r.post('/:id/shots/rebind-cast', (req, res) => {
  if (!projectExists(req.params.id)) return res.status(404).json({ error: 'Film not found.' });
  const characters = db.prepare('SELECT name FROM characters WHERE projectId=?').all(req.params.id).map(c => c.name);
  if (!characters.length) return res.status(400).json({ error: 'Add at least one character to this film first.' });
  const requested = Array.isArray(req.body?.characterNames) && req.body.characterNames.length
    ? req.body.characterNames.map(n => String(n).slice(0, 80))
    : characters;
  const onlyPending = req.body?.onlyPending !== false;
  const sql = onlyPending
    ? "UPDATE shots SET characterRefs=? WHERE projectId=? AND status IN ('queued','failed')"
    : 'UPDATE shots SET characterRefs=? WHERE projectId=?';
  const result = db.prepare(sql).run(JSON.stringify(requested), req.params.id);
  res.json({ ok: true, updated: result.changes || 0, characterRefs: requested });
});

const FRAMES_DIR = path.join(ROOT, 'out', 'frames');

function removeShotArtifacts(shotIds = []) {
  for (const shotId of shotIds) {
    const safeId = String(shotId).replace(/[^a-zA-Z0-9_-]/g, '_');
    for (const suffix of ['_last.jpg', '.mp4']) {
      try { fs.rmSync(path.join(FRAMES_DIR, `${safeId}${suffix}`), { force: true }); } catch {}
    }
  }
}

function removeProjectMasters(projectId) {
  try {
    const prefix = `${projectId}_`;
    for (const name of fs.readdirSync(FILM_DIR)) {
      if (name.startsWith(prefix)) {
        try { fs.rmSync(path.join(FILM_DIR, name), { force: true }); } catch {}
      }
    }
  } catch {}
}

r.delete('/:id/shots', (req, res) => {
  if (!projectExists(req.params.id)) return res.status(404).json({ error: 'Film not found.' });
  const shotIds = db.prepare('SELECT id FROM shots WHERE projectId=?').all(req.params.id).map(s => s.id);
  const result = db.prepare('DELETE FROM shots WHERE projectId=?').run(req.params.id);
  removeShotArtifacts(shotIds);
  if (req.query?.resetPlan === '1') {
    db.prepare('UPDATE projects SET screenplay=NULL, styleBible=NULL WHERE id=?').run(req.params.id);
    removeProjectMasters(req.params.id);
  }
  res.json({ ok: true, deleted: result.changes || 0 });
});

r.delete('/:id', (req, res) => {
  if (!projectExists(req.params.id)) return res.status(404).json({ error: 'Film not found.' });
  const shotIds = db.prepare('SELECT id FROM shots WHERE projectId=?').all(req.params.id).map(s => s.id);
  runInTransaction(() => {
    db.prepare('DELETE FROM shots WHERE projectId=?').run(req.params.id);
    db.prepare('DELETE FROM characters WHERE projectId=?').run(req.params.id);
    db.prepare('DELETE FROM refs WHERE projectId=?').run(req.params.id);
    db.prepare('DELETE FROM projects WHERE id=?').run(req.params.id);
  });
  removeShotArtifacts(shotIds);
  removeProjectMasters(req.params.id);
  try {
    const safeProjId = String(req.params.id).replace(/[^a-zA-Z0-9_-]/g, '_');
    const refilmDir = path.resolve(ROOT, 'uploads', 'refilm', safeProjId);
    const refilmRoot = path.resolve(ROOT, 'uploads', 'refilm') + path.sep;
    if (refilmDir.startsWith(refilmRoot)) fs.rmSync(refilmDir, { recursive: true, force: true });
  } catch {}
  res.json({ ok: true });
});

r.get('/:id/shots', (req, res) => {
  res.json(db.prepare('SELECT * FROM shots WHERE projectId=? ORDER BY scene,idx').all(req.params.id).map(shot => ({ ...shot, characterRefs: parseStoredJson(shot.characterRefs) || [] })));
});

export default r;