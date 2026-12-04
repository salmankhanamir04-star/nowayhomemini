import { Router } from 'express';
import {
  directFilm,
  outlineFilm,
  enhancePrompt,
  researchStoryAndReference,
  callGemini,
  testGeminiConnection,
  CAMERA_PRESETS,
} from '../services/geminiDirector.js';

const r = Router();
const sendError = (res, error, fallback) => res.status(error?.status || 500).json({ error: error?.message || fallback });

r.get('/presets', (_, res) => res.json(Object.values(CAMERA_PRESETS)));

r.post('/test', async (_, res) => {
  try { res.json(await testGeminiConnection()); }
  catch (error) { sendError(res, error, 'Gemini connection test failed.'); }
});

r.post('/research', async (req, res) => {
  try { res.json(await researchStoryAndReference(req.body || {})); }
  catch (error) { sendError(res, error, 'Reference film research failed.'); }
});

r.post('/outline', async (req, res) => {
  try { res.json(await outlineFilm(req.body || {})); }
  catch (error) { sendError(res, error, 'Director outline failed.'); }
});

r.post('/direct', async (req, res) => {
  try { res.json(await directFilm(req.body || {})); }
  catch (error) { sendError(res, error, 'Director shot plan failed.'); }
});

r.post('/enhance', async (req, res) => {
  try {
    res.json({
      prompt: await enhancePrompt(req.body?.prompt, req.body?.styleBible, req.body?.characters, req.body?.model),
    });
  } catch (error) { sendError(res, error, 'Prompt improvement failed.'); }
});

r.post('/chat', async (req, res) => {
  try { res.json(await callGemini(req.body?.prompt, { system: req.body?.system })); }
  catch (error) { sendError(res, error, 'Director request failed.'); }
});

export default r;