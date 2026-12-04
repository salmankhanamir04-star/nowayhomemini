import { GoogleGenAI } from '@google/genai';
import fetch from 'node-fetch';
import { getGeminiApiKey } from './runtimeSettings.js';

const MODEL_CANDIDATES = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'];
const GROUNDED_MODEL_CANDIDATES = ['gemini-4-hydrogen', 'gemini-2.5-flash'];

export const CAMERA_PRESETS = {
  vision3: {
    id: 'vision3',
    label: '35mm Kodak Vision3 500T',
    promptRule: 'Shot on 35mm Kodak Vision3 500T celluloid, spherical prime lens T2.0, organic film grain, soft highlight halation, motivated practical light, unretouched skin micro-pores, matte-to-satin epidermal translucency, zero digital smoothing.',
  },
  anamorphic: {
    id: 'anamorphic',
    label: 'ARRI Alexa Anamorphic',
    promptRule: 'Shot on ARRI Alexa Mini LF with vintage 40mm Panavision anamorphic prime, subtle horizontal optical breathing, shallow depth of field, restrained celluloid grade, natural uneven skin tone and fabric drape.',
  },
  handheld: {
    id: 'handheld',
    label: 'Handheld Documentary Cinema',
    promptRule: 'Human-operated handheld 35mm cinema rig with subtle operator breathing and natural step inertia, available daylight or practical lamps, visible facial pores, stray hairs catching rim light, raw unvarnished textures.',
  },
  noir: {
    id: 'noir',
    label: 'Night Street Practical Light',
    promptRule: 'Shot on 35mm prime lens at T1.8 in night practical lighting (sodium streetlights, tungsten doorways, wet asphalt reflections), deep natural shadow falloff, subtle halation, organic 35mm grain, zero artificial neon CGI sheen.',
  },
};

function createGeminiClient(apiKey) {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function formatGeminiError(error) {
  const raw = String(error?.message || error || 'Gemini request failed.');
  const status = Number(error?.status) || (/\b400\b|API_KEY_INVALID/i.test(raw) ? 400 : /\b403\b|PERMISSION_DENIED/i.test(raw) ? 403 : /\b429\b|RESOURCE_EXHAUSTED/i.test(raw) ? 429 : 500);
  if (/API_KEY_INVALID|API key not valid/i.test(raw)) {
    const err = new Error('The configured Gemini API key is invalid. Enter a valid key in Settings.');
    err.status = 400;
    return err;
  }
  if (/PERMISSION_DENIED/i.test(raw)) {
    const err = new Error('Gemini API permission denied for this key. Check the key permissions in Settings.');
    err.status = 403;
    return err;
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(raw)) {
    const err = new Error('Gemini API quota exhausted (429). Wait briefly or use a billing-enabled key in Settings.');
    err.status = 429;
    return err;
  }
  const err = new Error(raw);
  err.status = status;
  return err;
}

export async function callGemini(prompt, { system = '', json = false, tools = null, grounded = false } = {}) {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    const err = new Error('No Gemini API key configured. Add your Gemini API key in Settings to enable the AI Director.');
    err.status = 400;
    throw err;
  }
  if (typeof prompt !== 'string' || !prompt.trim()) {
    const err = new Error('Add a film idea before asking the Director.');
    err.status = 400;
    throw err;
  }

  const ai = createGeminiClient(apiKey);
  const candidates = grounded ? GROUNDED_MODEL_CANDIDATES : MODEL_CANDIDATES;
  let lastErr;

  for (const model of candidates) {
    try {
      const config = {};
      if (system) config.systemInstruction = system;
      if (json && !tools) config.responseMimeType = 'application/json';
      if (Array.isArray(tools) && tools.length) config.tools = tools;

      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config,
      });

      const text = response?.text || '';
      if (!text.trim()) {
        lastErr = new Error('Gemini returned an empty response. Try again or shorten the request.');
        continue;
      }
      const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const sources = chunks
        .map(c => c?.web)
        .filter(w => w?.uri)
        .map(w => ({ title: w.title || w.uri, uri: w.uri }))
        .slice(0, 6);

      return { model, text, sources };
    } catch (error) {
      const formatted = formatGeminiError(error);
      if (formatted.status === 400 || formatted.status === 403) {
        if (!tools) throw formatted;
      }
      lastErr = formatted;
    }
  }

  throw lastErr || new Error('The AI Director could not complete the request.');
}

export async function testGeminiConnection() {
  const result = await callGemini('Reply with exact JSON: {"ok":true}', { json: true });
  return { ok: true, model: result.model };
}

function parseJson(text) {
  try { return JSON.parse(text); }
  catch {
    const cleaned = String(text || '').replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    try { return JSON.parse(cleaned); } catch {}
    const match = String(text || '').match(/\{[\s\S]*\}/);
    if (!match) throw new Error('The AI Director response was not valid JSON. Try again.');
    try { return JSON.parse(match[0]); }
    catch { throw new Error('The AI Director returned an incomplete plan. Try again.'); }
  }
}

function characterContext(characters = []) {
  if (!Array.isArray(characters) || !characters.length) return 'No saved characters yet.';
  return characters.map((character, index) => {
    const name = String(character.name || 'Unnamed character').trim();
    const description = String(character.description || '').trim();
    return `- [Character ${index + 1}] ${name}: ${description || 'Match the attached character portrait exactly (face structure, hair, age, wardrobe).'}`;
  }).join('\n');
}

function extractSafeUrl(input) {
  const match = String(input || '').match(/https?:\/\/[^\s"'<>]+/i);
  if (!match) return '';
  try {
    const parsed = new URL(match[0]);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.toString();
  } catch { /* ignore invalid url */ }
  return '';
}

function isYouTubeUrl(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'youtu.be' || host.endsWith('youtube.com');
  } catch { return false; }
}

async function fetchYouTubeMeta(url) {
  if (!url || !isYouTubeUrl(url)) return null;
  try {
    const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
    const res = await fetch(endpoint, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      title: String(data?.title || '').trim(),
      author: String(data?.author_name || '').trim(),
      url,
    };
  } catch {
    return null;
  }
}

const RESEARCH_SYSTEM = `You are a veteran Hollywood script doctor, cinematographer (DoP), and AI video reference analyst.
Your job:
1. Even if the user types a messy, 1-line, typo-filled, or vague story idea, understand the REAL story, emotional core, genre, pacing, character intent, and natural spoken dialogue they want.
2. When the user supplies a film name, director, scene name, or YouTube reference, use web search grounding to identify its authentic visual grammar: exact framing/aspect choices, focal lengths, lighting design (practical lamps, shadows, color temperature), camera movement physics, location textures, wardrobe mood, and speech/sound rhythm.
3. Return ONLY valid JSON (no markdown fence, no extra prose):
{
  "interpretedStory": "Clear, vivid, emotionally grounded 3–5 sentence expansion of what the user actually wants their film to be (preserving every character/plot intent they hinted at).",
  "referenceFilmSummary": "What visual/directorial reference style applies (framing, lighting, lens physics, camera movement weight, color temperature, wardrobe/set textures).",
  "framingAndLighting": "Concrete optical spec: focal lengths, aperture, camera rig inertia, shadow contrast, practical light sources, film stock.",
  "dialogueAndAudio": "Spoken dialogue tone, cadence, and realistic ambient soundscape notes.",
  "styleBible": "Single concise 2–3 sentence visual ruleset banning plastic CGI and enforcing 35mm optical realism."
}`;

/**
 * Researches a user's rough story + optional YouTube URL / reference movie/director
 * using Google Search grounding so the AI Director knows exact visual & story intent.
 */
export async function researchStoryAndReference({ subject = '', referenceInput = '', characters = [], cameraPreset = 'vision3' }) {
  const preset = CAMERA_PRESETS[cameraPreset] || CAMERA_PRESETS.vision3;
  const cleanSubject = String(subject || '').trim().slice(0, 3000);
  const cleanRef = String(referenceInput || '').trim().slice(0, 800);
  const url = extractSafeUrl(cleanRef) || extractSafeUrl(cleanSubject);
  const ytMeta = url ? await fetchYouTubeMeta(url) : null;

  const refBlock = [
    cleanRef ? `USER FILM / VIDEO REFERENCE: ${cleanRef}` : '',
    ytMeta ? `YOUTUBE VIDEO METADATA: Title "${ytMeta.title}" by channel "${ytMeta.author}" (${ytMeta.url})` : '',
  ].filter(Boolean).join('\n');

  const prompt = `Interpret the user's raw film idea and analyze any film/YouTube visual reference using live web search if a title, director, scene, or video is mentioned.

RAW STORY IDEA FROM USER (decode their true dramatic intent even if brief or rough):
${cleanSubject || 'No premise entered yet.'}

${refBlock || 'NO EXTERNAL FILM REFERENCE PROVIDED (infer best grounded live-action cinema grammar for this genre).'}

BASE CAMERA PRESET:
${preset.label} — ${preset.promptRule}

SAVED CAST:
${characterContext(characters)}

Return exact JSON matching the schema.`;

  const tools = [{ googleSearch: {} }];
  if (url && !isYouTubeUrl(url)) {
    tools.push({ urlContext: {} });
  }

  let result;
  try {
    result = await callGemini(prompt, { system: RESEARCH_SYSTEM, tools, grounded: true });
  } catch {
    // Fallback cleanly to ungrounded JSON call if grounding tool isn't enabled for a key tier
    result = await callGemini(prompt, { system: RESEARCH_SYSTEM, json: true });
  }

  const parsed = parseJson(result.text);
  return {
    interpretedStory: String(parsed.interpretedStory || cleanSubject),
    referenceFilmSummary: String(parsed.referenceFilmSummary || ''),
    framingAndLighting: String(parsed.framingAndLighting || preset.promptRule),
    dialogueAndAudio: String(parsed.dialogueAndAudio || ''),
    styleBible: String(parsed.styleBible || preset.promptRule),
    youtubeTitle: ytMeta?.title || '',
    sources: result.sources || [],
  };
}

const OUTLINE_SYSTEM = `You are a feature-film story architect for ultra-realistic live-action cinema. Design a coherent, emotionally grounded story, then divide it into chronological one-minute chapters (up to 60 chapters for a 1-hour film).
Return ONLY valid JSON:
{
  "title": "Film title",
  "logline": "One clear sentence",
  "styleBible": "Grounded optical camera, focal length, practical lighting, skin micro-texture, and celluloid grain rules",
  "segments": [{
    "index": 0,
    "summary": "Concrete dramatic beat for this 1-minute chapter",
    "continuityStart": "Exact physical pose, wardrobe, prop, location, and lighting at chapter open",
    "continuityEnd": "Exact physical pose, wardrobe, prop, location, and lighting at chapter close"
  }]
}
Rules:
- Build beginning, escalation, midpoint, climax, and resolution across the full runtime without repeating beats.
- Honor supplied characters by exact name and keep every action physically plausible.
- Enforce 2026 live-action photographic realism: unretouched skin pores, epidermal subsurface scattering, natural fabric physics, motivated practical light, Kodak Vision3 35mm grain — NEVER plastic skin, wax sheen, or CGI buzzwords.`;

export async function outlineFilm({ subject, characters = [], targetSeconds = 60, cameraPreset = 'vision3', referenceBlueprint = null }) {
  const total = Math.max(1, Math.min(3600, Math.round(Number(targetSeconds) || 60)));
  const minutes = Math.ceil(total / 60);
  const preset = CAMERA_PRESETS[cameraPreset] || CAMERA_PRESETS.vision3;

  const blueprintSection = referenceBlueprint
    ? `\nDECODED STORY & VISUAL REFERENCE BLUEPRINT:\n- True Story Intent: ${referenceBlueprint.interpretedStory || ''}\n- Reference Style: ${referenceBlueprint.referenceFilmSummary || ''}\n- Framing & Lighting: ${referenceBlueprint.framingAndLighting || ''}\n- Dialogue/Sound: ${referenceBlueprint.dialogueAndAudio || ''}`
    : '';

  const prompt = `Create the story map for a ${total}-second live-action film (${minutes} one-minute chapter${minutes === 1 ? '' : 's'}; the final chapter may be shorter).

FILM IDEA:
${String(subject || '').trim()}${blueprintSection}

VISUAL CAMERA PRESET:
${preset.label} — ${preset.promptRule}

CHARACTER BIBLE:
${characterContext(characters)}

Return exact segments array of length ${minutes} with index 0..${minutes - 1}. Make continuityStart and continuityEnd concrete enough that a sequential frame-by-frame video model can continue seamlessly across chapters.`;

  const { text } = await callGemini(prompt, { system: OUTLINE_SYSTEM, json: true });
  const outline = parseJson(text);
  if (!Array.isArray(outline.segments) || !outline.segments.length) throw new Error('The story map did not include any chapters. Try again.');
  return {
    title: String(outline.title || 'Untitled film'),
    logline: String(outline.logline || ''),
    styleBible: String(outline.styleBible || referenceBlueprint?.styleBible || preset.promptRule),
    segments: outline.segments.slice(0, minutes).map((segment, index) => ({
      index,
      summary: String(segment.summary || ''),
      continuityStart: String(segment.continuityStart || ''),
      continuityEnd: String(segment.continuityEnd || ''),
    })),
  };
}

const DIRECTOR_SYSTEM = `You are an elite live-action film director and 2026 multimodal AI video prompt engineer mastering BOTH ByteDance Seedance 2.0 Mini and MiniMax Hailuo v3 Fast. You craft ultra-realistic, physically grounded 480p clips (4 to 6 seconds each) engineered to destroy AI plastic skin and floaty CGI motion.

Return ONLY valid JSON:
{
  "title": "Film title",
  "logline": "One sentence",
  "styleBible": "Reusable 35mm photographic rules",
  "scenes": [{
    "scene": 1, "title": "Scene title", "summary": "What changes in this scene",
    "location": "Specific real-world place", "timeOfDay": "Time and practical lighting",
    "shots": [{
      "id": "S01-01",
      "seconds": 6,
      "aspect": "16:9",
      "model": "seedance",
      "modelReason": "Short plain-English reason why Seedance 2.0 Mini or MiniMax H3 Fast fits this shot",
      "prompt": "Model-tuned ultra-realistic shot prompt following the strict optical hierarchy below",
      "camera": "ONE physical camera move (e.g. organic handheld push-in with subtle operator breathing, slow lateral dolly with inertia, locked-off tripod)",
      "lens": "e.g. 35mm spherical prime T2.0, shallow depth of field",
      "lighting": "Motivated directional practical light source and real shadow direction",
      "continuity": "Exact pose, gaze direction, wardrobe state, and prop geometry at shot end",
      "characters": ["Exact saved character names visible in this shot"],
      "dialogue": "Short natural spoken line or empty string",
      "audio": "Realistic foley and ambient room tone"
    }]
  }]
}

ENGINE SELECTION RULES ("model": "seedance" vs "minimax"):
- Choose "seedance" (4–6 seconds) for: physical action, walking/running/combat/vehicular movement, object contact physics, multi-reference continuity hand-offs, and dynamic camera tracking.
- Choose "minimax" (5–6 seconds ONLY — never 4s for minimax!) for: intimate close-up emotional acting, subtle facial micro-expressions, spoken dialogue moments (native synced audio), flowing fabric/hair/rain atmosphere, and moody establishing frames. Begin MiniMax shot prompts with a bracketed camera command like [Push in], [Static close-up], or [Slow tracking left].
- If the user's MODEL MODE forces a specific engine ("seedance_only" or "minimax_only"), use only that engine.

2026 ANTI-CGI & SKIN REALISM RULES (CRITICAL):
1. ZERO AI BUZZWORDS: NEVER write "photorealistic", "hyperrealistic", "8k masterpiece", "unreal engine", "flawless skin", "smooth", or "glowing skin" (these trigger waxy beauty-filter plastic skin!).
2. KILL PLASTIC SKIN WITH MATERIAL PHYSICS: Wherever humans appear, describe "unretouched natural skin texture, visible micro-pores, subtle epidermal subsurface scattering, natural uneven pigmentation, matte-to-satin surface with low specular highlight, fine expression lines around eyes, random stray hairs catching rim light, heavy natural fabric drape".
3. WEIGHTED HUMAN CAMERA (NO FLOATY GLIDE): Pick ONE physical camera motion per shot with human inertia ("organic handheld micro-jitter", "gentle Steadicam drift with slight step weight", "slow 3% push-in with natural deceleration"). Never combine conflicting moves (no orbit + zoom + pan together).
4. HIERARCHICAL PROMPT ORDER (FIRST 25 WORDS ANCHOR FRAME):
   Start immediately with Shot Framing + Subject + Concrete Physical Action -> Camera Movement -> Location & Directional Practical Light -> Optical Lens/Film Stock (35mm Kodak Vision3 500T grain) -> Subtractive guardrail ("no plastic skin, no waxy smoothing, no CGI sheen").
5. SEQUENTIAL LAST-FRAME CONTINUITY: Shot N+1 receives Shot N's final frame as its visual anchor. Keep each clip to ONE continuous physical beat—no teleporting or multi-location jumps inside one clip.
6. RUNTIME MATH: Follow the SHOT DURATION RULE below strictly. Seedance allows 4–6s; MiniMax allows 5–6s.`;

export async function directFilm({
  subject, characters = [], refs = [], targetSeconds = 60,
  segmentIndex = 0, segmentTotal = 1, segmentSummary = '',
  continuityStart = '', continuityEnd = '', previousContinuity = '', styleBible = '',
  cameraPreset = 'vision3', referenceBlueprint = null, modelMode = 'auto', prefer6s = true,
}) {
  const seconds = Math.max(4, Math.min(60, Math.round(Number(targetSeconds) || 60)));
  const preset = CAMERA_PRESETS[cameraPreset] || CAMERA_PRESETS.vision3;

  const blueprintSection = referenceBlueprint
    ? `\nREFERENCE FILM & STORY BLUEPRINT:\n- Decoded Story Intent: ${referenceBlueprint.interpretedStory || ''}\n- Reference Cinematography: ${referenceBlueprint.referenceFilmSummary || ''}\n- Framing & Lighting: ${referenceBlueprint.framingAndLighting || ''}\n- Dialogue & Audio Mood: ${referenceBlueprint.dialogueAndAudio || ''}`
    : '';

  const modeRule = modelMode === 'seedance_only'
    ? 'MODEL MODE: Use "seedance" for every shot.'
    : modelMode === 'minimax_only'
      ? 'MODEL MODE: Use "minimax" for every shot (5–6 seconds each — NEVER 4s).'
      : 'MODEL MODE: AUTO-ROUTE each shot intelligently between "seedance" (motion/continuity/physics) and "minimax" (emotional close-ups, dialogue, fabric/atmosphere).';

  const durationRule = seconds <= 6
    ? `SHOT DURATION RULE (CRITICAL): The user wants ONE SINGLE ${seconds}-second standalone video clip! Return EXACTLY 1 scene with EXACTLY 1 shot whose "seconds" is ${seconds}. Do NOT split it into multiple shots.`
    : prefer6s
      ? `SHOT DURATION RULE (CRITICAL — MAX 6s PERFORMANCE): Make EVERY shot "seconds": 6 (full 6-second duration for maximum quality & continuity) so a ${seconds}s chapter uses ${Math.ceil(seconds / 6)} shots of 6s (only make the final shot 4s or 5s if ${seconds} is not divisible by 6).`
      : `SHOT DURATION RULE: Plan shots between 5 and 6 seconds (never 4s for minimax) totaling ${seconds} seconds.`;

  const prompt = `Write the ultra-realistic shot-by-shot continuity plan for this chapter.

FILM IDEA:
${String(subject || '').trim()}${blueprintSection}

${modeRule}
${durationRule}

CHAPTER: ${Number(segmentIndex) + 1} of ${Math.max(1, Number(segmentTotal) || 1)}
CHAPTER DURATION: ${seconds} seconds
CHAPTER STORY BEAT:
${String(segmentSummary || 'Develop the next coherent dramatic beat of the film.')}

CONTINUITY AT OPEN:
${String(continuityStart || previousContinuity || 'Begin naturally from the established story.')}

CONTINUITY AT CLOSE:
${String(continuityEnd || 'End in a clear physical pose and framing that hands off cleanly to the next clip.')}

PREVIOUS CHAPTER RECAP:
${String(previousContinuity || 'This is the opening chapter.')}

CAMERA & FILM LOOK:
${preset.label} — ${preset.promptRule}

STYLE BIBLE:
${String(styleBible || referenceBlueprint?.styleBible || preset.promptRule)}

CHARACTER BIBLE (include exact character names in each shot's "characters" array):
${characterContext(characters)}

REFERENCE NOTES:
${Array.isArray(refs) && refs.length ? refs.map(ref => `- ${String(ref)}`).join('\n') : 'None'}

Return shots covering ${seconds} seconds. Scene numbers should start at ${Number(segmentIndex) * 10 + 1}. Keep prompts physically grounded and 100% free of plastic CGI keywords.`;

  const { text } = await callGemini(prompt, { system: DIRECTOR_SYSTEM, json: true });
  const parsed = parseJson(text);
  if (!Array.isArray(parsed.scenes)) throw new Error('The Director response has no scenes. Try generating this chapter again.');
  return parsed;
}

export async function enhancePrompt(prompt, styleBible = '', characters = [], model = 'seedance') {
  const isMinimax = model === 'minimax';
  const system = isMinimax
    ? `You are a MiniMax Hailuo v3 Fast cinema prompt engineer. Rewrite this single 480p (5–6s) live-action shot prompt for raw human acting and material realism.
Rules:
- Start with ONE bracketed camera cue like [Push in], [Static close-up], [Gentle tracking], or [Handheld follow].
- Emphasize subtle facial micro-expressions (eye shift, breathing chest, natural lip tension) and clothing/hair physics.
- Specify unretouched skin pores, matte-to-satin surface with low specular shine, epidermal translucency, directional practical light, and 35mm Kodak Vision3 film grain.
- Remove AI buzzwords ("hyperrealistic", "8k masterpiece", "flawless") and plastic skin triggers.
- Return ONLY the rewritten shot prompt under 800 characters.`
    : `You are a ByteDance Seedance 2.0 cinema prompt engineer. Rewrite this single 480p (4–6s) live-action shot prompt for maximum optical realism and seamless frame-to-frame continuity.
Rules:
- Follow hierarchical order: Shot framing + Subject + ONE clear physical micro-action -> ONE weighted human camera move (handheld inertia / Steadicam drift / slow push-in) -> Location & motivated practical lighting -> Optical lens (35mm/50mm T2.0) & 35mm film grain -> Anti-plastic skin guardrail.
- Specify unretouched skin texture (visible micro-pores, natural pigmentation variation, subsurface scattering, low specular sheen, stray hair catching rim light) and natural fabric weight.
- Remove AI buzzwords ("8k masterpiece", "hyperrealistic", "photorealistic", "flawless"), beauty-filter smoothing, and contradictory camera moves.
- Return ONLY the rewritten shot prompt under 800 characters.`;

  const charList = Array.isArray(characters) && characters.length
    ? `\nCHARACTERS: ${characters.map(c => `${c.name}${c.description ? ` (${c.description})` : ''}`).join('; ')}`
    : '';
  const { text } = await callGemini(`STYLE BIBLE:\n${styleBible}${charList}\n\nORIGINAL SHOT PROMPT:\n${prompt}`, { system });
  return text.trim();
}

/**
 * Inspects extracted JPEG thumbnails from 6-second trimmed MP4 segments using Gemini Vision
 * so Refilming preserves the exact framing, lighting, camera move, and setting of each source clip
 * while swapping the main/wanted character cleanly.
 */
export async function analyzeRefilmSegments({
  segments = [],
  characters = [],
  refilmMode = 'replace_main',
  targetCharacterNote = '',
  cameraPreset = 'vision3',
}) {
  const apiKey = getGeminiApiKey();
  if (!apiKey || !segments.length) return new Map();

  const preset = CAMERA_PRESETS[cameraPreset] || CAMERA_PRESETS.vision3;
  const ai = createGeminiClient(apiKey);
  const modeDirective = refilmMode === 'replace_all'
    ? 'Replace ALL visible foreground people with the replacement cast while keeping the exact location, lighting, camera move, and timing of [vid1].'
    : refilmMode === 'visual_remake'
      ? 'Remake this exact 6-second shot from [vid1] in grounded 35mm live-action cinema with the replacement character(s) performing the same motion, camera blocking, and composition.'
      : `Replace ONLY ${targetCharacterNote || 'the main protagonist / central character'} in [vid1] with the replacement character portrait, while keeping every other person, background detail, camera angle, camera motion, lighting, and timing from [vid1] identical.`;

  const system = `You analyze sequential 6-second keyframes extracted from an existing MP4 film for video-to-video character replacement refilming.
Return ONLY valid JSON:
{
  "clips": [
    {
      "index": 0,
      "sceneSummary": "Brief description of location, camera framing, movement, and lighting visible in the frame",
      "prompt": "Direct 250-450 char shot prompt referencing [vid1] for camera/motion/environment preservation and replacement character action with natural skin micro-pores, zero plastic CGI skin."
    }
  ]
}
Rule: NEVER use buzzwords like photorealistic, hyperrealistic, 8k, or flawless skin.`;

  const results = new Map();
  const batchSize = 8;

  for (let start = 0; start < segments.length; start += batchSize) {
    const batch = segments.slice(start, start + batchSize);
    const parts = [
      {
        text: `MODE: ${modeDirective}\nREPLACEMENT CHARACTER(S):\n${characterContext(characters)}\nOPTICAL STYLE: ${preset.promptRule}\n\nAnalyze these ${batch.length} sequential 6s film frames and return JSON for indices ${batch.map(b => b.index).join(', ')}.`,
      },
    ];
    for (const seg of batch) {
      parts.push({ text: `Clip index ${seg.index} (${seg.startSec}s–${seg.endSec}s):` });
      if (seg.thumbBase64) {
        parts.push({ inlineData: { mimeType: 'image/jpeg', data: seg.thumbBase64 } });
      }
    }

    for (const model of MODEL_CANDIDATES) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: parts,
          config: { systemInstruction: system, responseMimeType: 'application/json' },
        });
        const parsed = parseJson(response?.text || '{}');
        for (const item of parsed.clips || []) {
          if (typeof item.index === 'number' && item.prompt) {
            results.set(item.index, {
              sceneSummary: String(item.sceneSummary || '').trim(),
              prompt: String(item.prompt || '').trim(),
            });
          }
        }
        break;
      } catch {
        // Try next model candidate or leave deterministic fallback for batch
      }
    }
  }

  return results;
}