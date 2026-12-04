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
const allowedOrigins = new Set(['http://127.0.0.1:5173', 'http://localhost:5173']);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(new Error('This local studio only accepts requests from its own interface.'));
  },
}));
app.use(express.json({ limit: '8mb' }));
app.use('/uploads', express.static(path.join(ROOT, 'uploads')));
app.use('/out', express.static(path.join(ROOT, 'out')));

for (const d of ['uploads/characters', 'uploads/refs', 'out', 'data']) {
  fs.mkdirSync(path.join(ROOT, d), { recursive: true });
}

import settingsRoutes from './routes/settings.js';
import ideaRoutes from './routes/idea.js';
import geminiRoutes from './routes/gemini.js';
import projectRoutes from './routes/projects.js';
import farmRoutes from './routes/farm.js';
import assemblyRoutes from './routes/assembly.js';
import uploadRoutes from './routes/uploads.js';

app.use('/api/settings', settingsRoutes);
app.use('/api/idea', ideaRoutes);
app.use('/api/gemini', geminiRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/farm', farmRoutes);
app.use('/api/assembly', assemblyRoutes);
app.use('/api/uploads', uploadRoutes);

const dist = path.join(ROOT, 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_, res) => res.sendFile(path.join(dist, 'index.html')));
}

const PORT = Number(process.env.PORT) || 5174;
app.listen(PORT, '127.0.0.1', () => console.log(`Cinema Engine server listening on http://127.0.0.1:${PORT}`));