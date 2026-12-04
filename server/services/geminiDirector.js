import fetch from 'node-fetch';
import { getGeminiApiKey } from './runtimeSettings.js';

const MODEL_CANDIDATES = ['gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemma-4-26b-a4b-it'];

export async function callGemini(prompt, { system = '', json = false } = {}) {
  const apiKey = getGeminiApiKey();
  if (!apiKey) throw new Error('Add a Gemini API key in Settings to use the AI Director.');
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('Add a film idea before asking the Director.');

  let lastErr;
  for (const model of MODEL_CANDIDATES) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const body = {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.65, topP: 0.9, maxOutputTokens: 8192 },
      };
      if (system) body.systemInstruction = { parts: [{ text: system }] };
      if (json) body.generationConfig.responseMimeType = 'application/json';
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120000),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        lastErr = new Error(payload.error?.message || `Gemini request failed (${response.status}).`);
        continue;
      }
      const text = payload.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('') || '';
      if (!text.trim()) {
        lastErr = new Error('Gemini returned an empty response. Try again or shorten the request.');
        continue;
      }
      return { model, text };
    } catch (error) {
      lastErr = error;
    }
  }
  throw lastErr || new Error('The AI Director could not complete the request.');
}

function parseJson(text) {
  try { return JSON.parse(text); }
  catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('The AI Director response was not valid JSON. Try again.');
    try { return JSON.parse(match[0]); }
    catch { throw new Error('The AI Director returned an incomplete shot plan. Try a shorter segment.'); }
  }
}

function characterContext(characters = []) {
  if (!Array.isArray(characters) || !characters.length) return 'No saved characters yet.';
  return characters.map(character => {
    const name = String(character.name || 'Unnamed character').trim();
    const description = String(character.description || '').trim();
    return `- ${name}: ${description || 'Use the uploaded reference image as the identity source.'}`;
  }).join('\n');
}

const OUTLINE_SYSTEM = `You are a feature-film story architect. Design a coherent, emotionally clear story for a live-action film, then divide it into chronological one-minute chapters. Return only valid JSON with title, logline, styleBible, and segments: [{index, summary, continuityStart, continuityEnd}]. Keep each chapter summary concrete and brief. Build a beginning, escalation, midpoint, climax, and resolution across the complete runtime. Do not repeat beats. Honor the supplied characters and premise. Keep events physically plausible and the visual style photographic rather than glossy or synthetic.`;

export async function outlineFilm({ subject, characters = [], targetSeconds = 60 }) {
  const total = Math.max(1, Math.min(3600, Math.round(Number(targetSeconds) || 60)));
  const minutes = Math.ceil(total / 60);
  const prompt = `Create the story map for a ${total}-second live-action film (${minutes} one-minute chapter${minutes === 1 ? '' : 's'}; the final chapter may be shorter).\n\nFILM IDEA:\n${String(subject || '').trim()}\n\nCHARACTER BIBLE:\n${characterContext(characters)}\n\nThe segments array must contain exactly ${minutes} items with indexes 0 through ${minutes - 1}. Give every segment a distinct dramatic purpose, and make the final segment resolve the central story. Keep the summaries compact enough to guide a later shot-by-shot breakdown. The styleBible should describe grounded photographic lighting, restrained color, natural skin and material texture, and a consistent camera language.`;
  const { text } = await callGemini(prompt, { system: OUTLINE_SYSTEM, json: true });
  const outline = parseJson(text);
  if (!Array.isArray(outline.segments) || !outline.segments.length) throw new Error('The story map did not include any chapters. Try again.');
  return {
    title: String(outline.title || 'Untitled film'),
    logline: String(outline.logline || ''),
    styleBible: String(outline.styleBible || ''),
    segments: outline.segments.slice(0, minutes).map((segment, index) => ({
      index,
      summary: String(segment.summary || ''),
      continuityStart: String(segment.continuityStart || ''),
      continuityEnd: String(segment.continuityEnd || ''),
    })),
  };
}

const DIRECTOR_SYSTEM = `You are a careful live-action film director, cinematographer, and continuity supervisor. Write concise, shootable shot prompts for real photographic cinema. The goal is believable human performance and naturalistic imagery—not glossy AI imagery.

Return only valid JSON in this shape:
{
  "title": "Film title",
  "logline": "One sentence",
  "styleBible": "Short, reusable visual rules",
  "scenes": [{
    "scene": 1, "title": "Scene title", "summary": "What changes in this scene",
    "location": "Specific place", "timeOfDay": "Time and light",
    "shots": [{
      "id": "S01-01", "seconds": 6, "aspect": "16:9", "model": "seedance",
      "prompt": "One self-contained cinematic shot prompt",
      "camera": "One camera movement or locked camera",
      "continuity": "Details that must carry through",
      "characters": ["Exact saved character names visible in this shot"],
      "dialogue": "Short line or empty string", "audio": "Natural ambience or empty string"
    }]
  }]
}

Director rules:
- Use the supplied character bible as identity truth. Keep names, face shape, age range, hair, wardrobe, and distinguishing details consistent. Put the exact saved character names in each shot's characters array.
- Write each shot as one understandable action, one camera choice, and one lighting setup. No contradictory camera moves or overloaded action lists.
- Describe natural skin texture, fine facial detail, real fabric and surfaces, physically plausible movement, motivated practical light, and restrained grading when relevant. Avoid waxy/plastic skin, beauty-filter smoothing, synthetic gloss, excessive bloom, impossible anatomy, and game-like imagery.
- Prefer specific visible details to stacks of quality adjectives. Do not promise perfection or use generic 'masterpiece' filler.
- Keep the same wardrobe, prop placement, geography, time progression, and screen direction unless the story deliberately changes them.
- Use the attached image references for identity, not as permission to invent a different face. If a previous-frame reference is supplied, continue from that frame's pose, framing, lighting, and spatial layout before changing the action.
- Each clip is 1 to 6 seconds. Use the requested duration exactly in total; the final shot may be shorter. Use 480p and 16:9 unless the user asks otherwise.
- Make the story cinematic but practical to render as adjoining short clips. Never rely on an invisible cut being guaranteed.`;

export async function directFilm({
  subject, characters = [], refs = [], targetSeconds = 60,
  segmentIndex = 0, segmentTotal = 1, segmentSummary = '',
  continuityStart = '', continuityEnd = '', previousContinuity = '', styleBible = '',
}) {
  const seconds = Math.max(1, Math.min(60, Math.round(Number(targetSeconds) || 60)));
  const prompt = `Write the shot-by-shot plan for this film chapter.\n\nFILM IDEA:\n${String(subject || '').trim()}\n\nCHAPTER: ${Number(segmentIndex) + 1} of ${Math.max(1, Number(segmentTotal) || 1)}\nCHAPTER DURATION: exactly ${seconds} seconds\nCHAPTER STORY BEAT:\n${String(segmentSummary || 'Develop the next coherent beat of the film.')}\n\nCONTINUITY AT OPEN:\n${String(continuityStart || previousContinuity || 'Begin naturally from the established story.')}\n\nCONTINUITY AT CLOSE:\n${String(continuityEnd || 'End in a clear pose or composition that can continue into the next chapter.')}\n\nPREVIOUS CHAPTER RECAP:\n${String(previousContinuity || 'This is the opening chapter.')}\n\nSTYLE BIBLE:\n${String(styleBible || 'Naturalistic live-action cinema; believable light and texture.')}\n\nCHARACTER BIBLE:\n${characterContext(characters)}\n\nREFERENCE NOTES:\n${Array.isArray(refs) ? refs.map(ref => `- ${String(ref)}`).join('\n') : ''}\n\nReturn enough shots to cover exactly ${seconds} seconds. Every shot must be no longer than 6 seconds, and the sum of all shot durations must equal ${seconds}. Use the same title, logline, and styleBible across chapters. Scene numbers should start at ${Number(segmentIndex) * 10 + 1}.`;
  const { text } = await callGemini(prompt, { system: DIRECTOR_SYSTEM, json: true });
  const parsed = parseJson(text);
  if (!Array.isArray(parsed.scenes)) throw new Error('The Director response has no scenes. Try generating this chapter again.');
  return parsed;
}

export async function enhancePrompt(prompt, styleBible = '') {
  const system = `Improve this single live-action video shot prompt. Make it specific and physically believable, with natural skin/material texture, motivated light, one clear action, and one unambiguous camera choice. Remove vague hype, plastic/glossy CGI cues, impossible motion, and contradictory instructions. Keep the identity and story facts intact. Return only the rewritten prompt, under 700 characters.`;
  const { text } = await callGemini(`STYLE BIBLE:\n${styleBible}\n\nSHOT:\n${prompt}`, { system });
  return text.trim();
}