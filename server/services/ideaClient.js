// Local client for the existing idea.ai video-generation integration.
import fetch from 'node-fetch';
import fs from 'node:fs';

const BASE = 'https://www.idea.ai/idea.studiomediamatrix.v1.StudioMediaMatrixService';

function headers(cookie, bearer) {
  const result = {
    'content-type': 'application/json',
    'connect-protocol-version': '1',
    'accept': '*/*',
    'user-agent': 'Mozilla/5.0 Chrome/158.0',
    'origin': 'https://www.idea.ai',
    'referer': 'https://www.idea.ai/unlimited/ai-video-generator',
  };
  if (cookie) result.cookie = cookie;
  if (bearer) result.authorization = `Bearer ${bearer}`;
  return result;
}

async function call(method, body, cookie, bearer) {
  const response = await fetch(`${BASE}/${method}`, {
    method: 'POST', headers: headers(cookie, bearer), body: JSON.stringify(body), signal: AbortSignal.timeout(60000),
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { json = {}; }
  if (!response.ok) {
    const error = new Error(`idea.ai ${method} request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return json;
}

export async function listModels(cookie, bearer) {
  return call('ListModels', { serviceType: 'SERVICE_TYPE_VIDEO_GENERATOR', surface: 'SURFACE_UNLIMITED' }, cookie, bearer);
}
export async function initiateSession(body, cookie, bearer) { return call('InitiateSession', body, cookie, bearer); }
export async function getSessionMedia(sessionId, cookie, bearer) {
  return call('GetSessionMedia', { serviceType: 'SERVICE_TYPE_VIDEO_GENERATOR', sessionId, pagination: { take: 100 } }, cookie, bearer);
}
export async function listSessions(cookie, bearer, take = 50) {
  return call('ListSessions', { serviceType: 'SERVICE_TYPE_VIDEO_GENERATOR', pagination: { take: Math.max(1, Math.min(100, Number(take) || 50)) }, surface: 'SURFACE_UNLIMITED' }, cookie, bearer);
}
export async function createUploadUrl(fileName, contentType, cookie, bearer) {
  return call('CreateUploadUrl', { serviceType: 'SERVICE_TYPE_VIDEO_GENERATOR', uploadFile: { fileName, contentType } }, cookie, bearer);
}

export async function uploadToPresigned(localPath, fileName, contentType, cookie, bearer) {
  const result = await createUploadUrl(fileName, contentType, cookie, bearer);
  const uploadUrl = result.uploadUrl || result.presignedUrl || result.url;
  const publicUrl = result.fileUrl || result.publicUrl || result.url;
  let parsed;
  try { parsed = new URL(uploadUrl); } catch { throw new Error('The provider returned an invalid upload link.'); }
  if (parsed.protocol !== 'https:') throw new Error('The provider returned an insecure upload link.');
  const buffer = fs.readFileSync(localPath);
  const response = await fetch(uploadUrl, { method: 'PUT', body: buffer, headers: { 'content-type': contentType }, signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error(`Reference upload failed (${response.status}).`);
  return publicUrl || uploadUrl;
}

export const RESOLUTIONS = {
  '480p': 'PROMPT_TO_VIDEO_GENERATOR_CONTENT_RESOLUTION_480P',
  '720p': 'PROMPT_TO_VIDEO_GENERATOR_CONTENT_RESOLUTION_720P',
  '768p': 'PROMPT_TO_VIDEO_GENERATOR_CONTENT_RESOLUTION_768P',
};
export const ASPECTS = {
  '16:9': 'PROMPT_TO_VIDEO_GENERATOR_CONTENT_ASPECT_RATIO_16_9',
  '9:16': 'PROMPT_TO_VIDEO_GENERATOR_CONTENT_ASPECT_RATIO_9_16',
  '1:1': 'PROMPT_TO_VIDEO_GENERATOR_CONTENT_ASPECT_RATIO_1_1',
  '4:3': 'PROMPT_TO_VIDEO_GENERATOR_CONTENT_ASPECT_RATIO_4_3',
  '3:4': 'PROMPT_TO_VIDEO_GENERATOR_CONTENT_ASPECT_RATIO_3_4',
  '21:9': 'PROMPT_TO_VIDEO_GENERATOR_CONTENT_ASPECT_RATIO_21_9',
};
export const MODELS = {
  seedance: 'VIDEO_GENERATOR_MODEL_BYTEDANCE_SEEDANCE_2_MINI',
  minimax: 'VIDEO_GENERATOR_MODEL_MINIMAX_HAILUO_V3_FAST',
  veo: 'VIDEO_GENERATOR_MODEL_VEO_31_FAST_GENERATE_PREVIEW',
};

export function buildShotBody(prompt, options = {}) {
  const model = MODELS[options.model] || options.model || MODELS.seedance;
  const resolution = RESOLUTIONS[options.resolution || '480p'] || RESOLUTIONS['480p'];
  const aspectRatio = ASPECTS[options.aspect || '16:9'] || ASPECTS['16:9'];
  const seconds = Math.max(1, Math.min(6, Math.round(Number(options.seconds) || 6)));
  const content = {
    serviceType: 'SERVICE_TYPE_VIDEO_GENERATOR',
    promptContent: { prompt: String(prompt || '').slice(0, 5000) },
    resolution,
    model,
    aspectRatio,
    videoDuration: { inSeconds: seconds },
  };
  if (Array.isArray(options.files) && options.files.length) {
    content.files = options.files.filter(file => file?.url && file?.role).map(file => {
      const item = { role: file.role, url: file.url };
      if (file.alias) item.alias = String(file.alias).slice(0, 120);
      return item;
    });
  }
  return { visibility: 'SESSION_VISIBILITY_PUBLIC', source: 'SOURCE_UNLIMITED', sessionRequestPromptToVideoGeneratorContent: content };
}

export async function pollUntilDone(sessionId, cookie, bearer, onTick, maxAttempts = 60) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 10000));
    const media = await getSessionMedia(sessionId, cookie, bearer);
    const item = media.items?.[0];
    if (onTick) onTick(attempt, item?.status);
    if (item?.status === 'MEDIA_STATUS_COMPLETED') return item;
    if (/FAILED|ERROR/.test(item?.status || '')) throw new Error(`Video generation ended with status ${item.status}.`);
  }
  throw new Error('Video generation timed out after 10 minutes. Retry this clip when the service is ready.');
}