import { Router } from 'express';
import { directFilm, outlineFilm, enhancePrompt, callGemini } from '../services/geminiDirector.js';

const r = Router();
r.post('/outline', async (req, res) => {
  try { res.json(await outlineFilm(req.body || {})); }
  catch (error) { res.status(500).json({ error: error.message || 'Director outline failed.' }); }
});
r.post('/direct', async (req, res) => {
  try { res.json(await directFilm(req.body || {})); }
  catch (error) { res.status(500).json({ error: error.message || 'Director shot plan failed.' }); }
});
r.post('/enhance', async (req, res) => {
  try { res.json({ prompt: await enhancePrompt(req.body?.prompt, req.body?.styleBible) }); }
  catch (error) { res.status(500).json({ error: error.message || 'Prompt improvement failed.' }); }
});
r.post('/chat', async (req, res) => {
  try { res.json(await callGemini(req.body?.prompt, { system: req.body?.system })); }
  catch (error) { res.status(500).json({ error: error.message || 'Director request failed.' }); }
});
export default r;