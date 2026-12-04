import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const app = express();

app.use(cors());
app.use(express.json({ limit: '8mb' }));
app.use('/uploads', express.static(path.join(ROOT, 'uploads')));
app.use('/out', express.static(path.join(ROOT, 'out')));

for (const d of ['uploads/characters', 'uploads/refs', 'uploads/refilm', 'out', 'data']) {
  fs.mkdirSync(path.join(ROOT, d), { recursive: true });
}

import settingsRoutes from './routes/settings.js';
import ideaRoutes from './routes/idea.js';
import geminiRoutes from './routes/gemini.js';
import projectRoutes from './routes/projects.js';
import farmRoutes from './routes/farm.js';
import assemblyRoutes from './routes/assembly.js';
import uploadRoutes from './routes/uploads.js';
import refilmRoutes from './routes/refilm.js';

app.use('/api/settings', settingsRoutes);
app.use('/api/idea', ideaRoutes);
app.use('/api/gemini', geminiRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/farm', farmRoutes);
app.use('/api/assembly', assemblyRoutes);
app.use('/api/uploads', uploadRoutes);
app.use('/api/refilm', refilmRoutes);

app.use('/api', (_req, res) => res.status(404).json({ error: 'API endpoint not found.' }));
app.use('/api', (err, _req, res, _next) => {
  res.status(err?.status || 500).json({ error: err?.message || 'Internal server error.' });
});

const dist = path.join(ROOT, 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_, res) => res.sendFile(path.join(dist, 'index.html')));
}

const PORT = 3000;
app.listen(PORT, '0.0.0.0', () => console.log(`Cinema Engine server listening on http://0.0.0.0:${PORT}`));