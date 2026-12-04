import { Router } from 'express';
import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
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
for (const [column, type] of [['lastFrameUrl', 'TEXT'], ['characterRefs', 'TEXT'], ['errorMessage', 'TEXT'], ['startedAt', 'TEXT'], ['completedAt', 'TEXT'], ['firstFrameUrl', 'TEXT']]) {
  try { db.exec(`ALTER TABLE shots ADD COLUMN ${column} ${type}`); } catch { /* Column already exists. */ }
}

const r = Router();
const makeId = prefix => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const parseStoredJson = value => {
  if (!value) return null;
  try { return JSON.parse(value); } catch { return value; }
};
const projectExists = id => Boolean(db.prepare('SELECT id FROM projects WHERE id=?').get(id));

r.get('/', (_, res) => res.json(db.prepare('SELECT * FROM projects ORDER BY createdAt DESC').all()));
r.post('/', (req, res) => {
  const name = String(req.body?.name || '').trim();
  const subject = String(req.body?.subject || '').trim();
  const targetSeconds = Math.max(1, Math.min(3600, Math.round(Number(req.body?.targetSeconds) || 60)));
  if (!name || name.length > 100 || subject.length > 3000) return res.status(400).json({ error: 'Add a title (up to 100 characters) and a film idea (up to 3,000 characters).' });
  const id = makeId('p');
  db.prepare('INSERT INTO projects (id,name,subject,targetSeconds,createdAt) VALUES (?,?,?,?,?)')
    .run(id, name, subject, targetSeconds, new Date().toISOString());
  res.json({ id, name, subject, targetSeconds });
});
r.get('/:id', (req, res) => {
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(req.params.id);
  if (!project) return res.status(404).json({ error: 'Film not found.' });
  const characters = db.prepare('SELECT * FROM characters WHERE projectId=?').all(req.params.id);
  const shots = db.prepare('SELECT * FROM shots WHERE projectId=? ORDER BY scene,idx').all(req.params.id).map(shot => ({ ...shot, characterRefs: parseStoredJson(shot.characterRefs) || [] }));
  const refs = db.prepare('SELECT * FROM refs WHERE projectId=? ORDER BY rowid').all(req.params.id);
  res.json({ ...project, screenplay: parseStoredJson(project.screenplay), characters, shots, refs });
});
r.put('/:id', (req, res) => {
  if (!projectExists(req.params.id)) return res.status(404).json({ error: 'Film not found.' });
  const { name, subject, targetSeconds, styleBible, screenplay } = req.body || {};
  const nextName = typeof name === 'string' ? name.trim().slice(0, 100) : null;
  const nextSubject = typeof subject === 'string' ? subject.trim().slice(0, 3000) : null;
  const nextTarget = targetSeconds === undefined ? null : Math.max(1, Math.min(3600, Math.round(Number(targetSeconds) || 60)));
  const nextScreenplay = screenplay === undefined ? null : JSON.stringify(screenplay);
  db.prepare('UPDATE projects SET name=COALESCE(?,name), subject=COALESCE(?,subject), targetSeconds=COALESCE(?,targetSeconds), styleBible=COALESCE(?,styleBible), screenplay=COALESCE(?,screenplay) WHERE id=?')
    .run(nextName, nextSubject, nextTarget, styleBible === undefined ? null : String(styleBible).slice(0, 12000), nextScreenplay, req.params.id);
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
r.delete('/:id/characters/:cid', (req, res) => {
  db.prepare('DELETE FROM characters WHERE id=? AND projectId=?').run(req.params.cid, req.params.id);
  res.json({ ok: true });
});

r.post('/:id/refs', (req, res) => {
  if (!projectExists(req.params.id)) return res.status(404).json({ error: 'Film not found.' });
  const kind = req.body?.kind === 'video' ? 'video' : 'image';
  const filePath = String(req.body?.filePath || '').trim();
  const note = String(req.body?.note || '').trim().slice(0, 500);
  const expected = kind === 'video' ? '/uploads/refs/' : '/uploads/refs/';
  if (!filePath.startsWith(expected)) return res.status(400).json({ error: 'Upload a reference asset to this film first.' });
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
  if (existing) return res.status(409).json({ error: 'This film already has a shot queue. Start a new film project to avoid duplicating clips.' });
  const insert = db.prepare('INSERT INTO shots (id,projectId,scene,idx,prompt,model,resolution,aspect,seconds,status,characterRefs,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  let inserted = 0;
  const tx = db.transaction(items => {
    for (let index = 0; index < items.length; index++) {
      const shot = items[index] || {};
      const prompt = String(shot.prompt || '').trim().slice(0, 5000);
      if (!prompt) continue;
      const seconds = Math.max(1, Math.min(6, Math.round(Number(shot.seconds) || 6)));
      const names = Array.isArray(shot.characterRefs) ? shot.characterRefs.map(name => String(name).slice(0, 80)).slice(0, 20) : [];
      insert.run(makeId('sh'), req.params.id, Math.max(1, Math.round(Number(shot.scene) || 1)), index, prompt, 'seedance', '480p', '16:9', seconds, 'queued', JSON.stringify(names), new Date().toISOString());
      inserted++;
    }
  });
  tx(shots);
  res.json({ ok: true, count: inserted });
});

r.delete('/:id', (req, res) => {
  const tx = db.transaction(id => {
    db.prepare('DELETE FROM shots WHERE projectId=?').run(id);
    db.prepare('DELETE FROM characters WHERE projectId=?').run(id);
    db.prepare('DELETE FROM refs WHERE projectId=?').run(id);
    db.prepare('DELETE FROM projects WHERE id=?').run(id);
  });
  tx(req.params.id);
  res.json({ ok: true });
});
r.get('/:id/shots', (req, res) => {
  res.json(db.prepare('SELECT * FROM shots WHERE projectId=? ORDER BY scene,idx').all(req.params.id).map(shot => ({ ...shot, characterRefs: parseStoredJson(shot.characterRefs) || [] })));
});

export default r;