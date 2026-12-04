import { Router } from 'express';
import {
  clearRuntimeSettings,
  getIdeaCredentials,
  getPublicSettings,
  isTemporaryIdeaJwt,
  parseBearerInput,
  updateRuntimeSettings,
} from '../services/runtimeSettings.js';
import { mintBearerToken } from '../services/ideaClient.js';

const r = Router();

r.get('/', (_, res) => res.json(getPublicSettings()));

r.post('/', async (req, res) => {
  const body = req.body || {};
  for (const [key, max] of [['cookie', 64000], ['bearer', 12000], ['geminiApiKey', 4096]]) {
    if (body[key] !== undefined && (typeof body[key] !== 'string' || body[key].length > max)) {
      return res.status(400).json({ error: `Invalid ${key} value.` });
    }
  }

  if (typeof body.bearer === 'string' && body.bearer.trim()) {
    const parsedBearer = parseBearerInput(body.bearer);
    if (!parsedBearer || parsedBearer.split('.').length < 3) {
      return res.status(400).json({ error: 'Bearer must be a valid idea.ai JWT token or GraphQL me JSON containing token.' });
    }
    if (isTemporaryIdeaJwt(parsedBearer)) {
      return res.status(400).json({ error: 'That token belongs to an anonymous guest session (isTemporary: true). Copy the token while signed in.' });
    }
  }

  updateRuntimeSettings(body);

  let bearerRefreshed = false;
  let bearerWarning = '';
  if (typeof body.cookie === 'string' && body.cookie.trim() && !String(body.bearer || '').trim()) {
    try {
      const { cookie, bearer } = getIdeaCredentials();
      const token = await mintBearerToken(cookie, bearer);
      bearerRefreshed = Boolean(token);
      if (!token) {
        bearerWarning = 'Cookies saved, but cookies alone did not mint a signed-in user token. Keep or paste your cfToken / GraphQL me JSON in the Bearer field.';
      }
    } catch {
      bearerRefreshed = false;
    }
  }

  res.json({ ...getPublicSettings(), bearerRefreshed, ...(bearerWarning ? { bearerWarning } : {}) });
});

r.post('/refresh-idea', async (_, res) => {
  const { cookie, bearer } = getIdeaCredentials();
  if (!cookie && !bearer) return res.status(400).json({ error: 'Save an idea.ai session cookie or bearer token first.' });
  try {
    const token = await mintBearerToken(cookie, bearer);
    if (!token) return res.status(401).json({ error: 'idea.ai did not return an active signed-in session token. Paste your cfToken or GraphQL me JSON in Settings.' });
    res.json({ ...getPublicSettings(), bearerRefreshed: true });
  } catch (error) {
    res.status(500).json({ error: error?.message || 'Could not refresh idea.ai session token.' });
  }
});

r.delete('/', (_, res) => {
  clearRuntimeSettings();
  res.json(getPublicSettings());
});

export default r;