import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const allowedKinds = new Set(['characters', 'refs']);
const allowedExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.mp4', '.mov', '.webm']);

const storage = multer.diskStorage({
  destination: (req, _file, callback) => {
    const kind = req.params.kind;
    if (!allowedKinds.has(kind)) return callback(new Error('Unsupported upload type.'));
    const dir = path.join(ROOT, 'uploads', kind);
    fs.mkdirSync(dir, { recursive: true });
    callback(null, dir);
  },
  filename: (_req, file, callback) => {
    const extension = path.extname(path.basename(file.originalname)).toLowerCase();
    callback(null, `${Date.now()}_${randomUUID()}${extension}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024, files: 20 },
  fileFilter: (_req, file, callback) => {
    const extension = path.extname(path.basename(file.originalname)).toLowerCase();
    const isImage = file.mimetype.startsWith('image/');
    const isVideo = file.mimetype.startsWith('video/');
    if (!allowedExtensions.has(extension) || (!isImage && !isVideo)) return callback(new Error('Upload a supported image or video file.'));
    callback(null, true);
  },
});

const r = Router();
r.post('/:kind', (req, res, next) => {
  if (!allowedKinds.has(req.params.kind)) return res.status(400).json({ error: 'Choose Characters or Film references.' });
  next();
}, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose a file to upload.' });
  res.json({ url: `/uploads/${req.params.kind}/${req.file.filename}`, filename: req.file.filename, size: req.file.size, mimeType: req.file.mimetype });
});
r.post('/:kind/multi', (req, res, next) => {
  if (!allowedKinds.has(req.params.kind)) return res.status(400).json({ error: 'Choose Characters or Film references.' });
  next();
}, upload.array('files', 20), (req, res) => {
  res.json((req.files || []).map(file => ({ url: `/uploads/${req.params.kind}/${file.filename}`, size: file.size, mimeType: file.mimetype })));
});

r.use((error, _req, res, _next) => {
  const status = error instanceof multer.MulterError ? (error.code === 'LIMIT_FILE_SIZE' ? 413 : 400) : 400;
  res.status(status).json({ error: error.message || 'Upload failed.' });
});

export default r;