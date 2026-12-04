import { Router } from 'express';
import * as idea from '../services/ideaClient.js';
import { getIdeaCredentials, hasIdeaCredentials } from '../services/runtimeSettings.js';

const r = Router();
const ready = (res) => {
  if (hasIdeaCredentials()) return true;
  res.status(400).json({ error: 'Connect your idea.ai session in Settings first.' });
  return false;
};
const safeError = (res, error) => res.status(error.status || 500).json({ error: error.message || 'The provider request failed.' });

r.post('/listModels', async (_, res) => {
  if (!ready(res)) return;
  const { cookie, bearer } = getIdeaCredentials();
  try { res.json(await idea.listModels(cookie, bearer)); }
  catch (error) { safeError(res, error); }
});

r.post('/initiate', async (req, res) => {
  if (!ready(res)) return;
  const { cookie, bearer } = getIdeaCredentials();
  try { res.json(await idea.initiateSession(req.body?.body, cookie, bearer)); }
  catch (error) { safeError(res, error); }
});

r.post('/poll', async (req, res) => {
  if (!ready(res)) return;
  const { cookie, bearer } = getIdeaCredentials();
  try { res.json(await idea.getSessionMedia(req.body?.sessionId, cookie, bearer)); }
  catch (error) { safeError(res, error); }
});

r.post('/listSessions', async (req, res) => {
  if (!ready(res)) return;
  const { cookie, bearer } = getIdeaCredentials();
  try { res.json(await idea.listSessions(cookie, bearer, req.body?.take)); }
  catch (error) { safeError(res, error); }
});

r.get('/models', (_, res) => res.json(idea.MODELS));
r.get('/resolutions', (_, res) => res.json(idea.RESOLUTIONS));
r.get('/aspects', (_, res) => res.json(idea.ASPECTS));

r.post('/uploadUrl', async (req, res) => {
  if (!ready(res)) return;
  const { cookie, bearer } = getIdeaCredentials();
  try { res.json(await idea.createUploadUrl(req.body?.fileName, req.body?.contentType, cookie, bearer)); }
  catch (error) { safeError(res, error); }
});

export default r;