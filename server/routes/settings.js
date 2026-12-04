import { Router } from 'express';
import { clearRuntimeSettings, getPublicSettings, updateRuntimeSettings } from '../services/runtimeSettings.js';

const r = Router();

r.get('/', (_, res) => res.json(getPublicSettings()));

r.post('/', (req, res) => {
  const body = req.body || {};
  for (const [key, max] of [['cookie', 16000], ['bearer', 12000], ['geminiApiKey', 4096]]) {
    if (body[key] !== undefined && (typeof body[key] !== 'string' || body[key].length > max)) {
      return res.status(400).json({ error: `Invalid ${key} value.` });
    }
  }
  updateRuntimeSettings(body);
  res.json(getPublicSettings());
});

r.delete('/', (_, res) => {
  clearRuntimeSettings();
  res.json(getPublicSettings());
});

export default r;