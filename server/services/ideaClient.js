// Client for the idea.ai video-generation service (Seedance 2.0 Mini / MiniMax / Veo).
import fetch from 'node-fetch';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { getIdeaCredentials, isIdeaJwtExpired, isTemporaryIdeaJwt, updateRuntimeSettings } from './runtimeSettings.js';

const BASE = 'https://www.idea.ai/idea.studiomediamatrix.v1.StudioMediaMatrixService';
const GRAPHQL_URL = 'https://www.idea.ai/query';

function baseHeaders(cookie, bearer) {
  const result = {
    'content-type': 'application/json',
    'accept': '*/*',
    'user-agent': 'Mozilla/5.0 Chrome/158.0',
    'origin': 'https://www.idea.ai',
    'referer': 'https://www.idea.ai/unlimited/ai-video-generator',
  };
  if (cookie) result.cookie = cookie;
  if (bearer) result.authorization = `Bearer ${bearer}`;
  return result;
}

function rpcHeaders(cookie, bearer) {
  return {
    ...baseHeaders(cookie, bearer),
    'connect-protocol-version': '1',
  };
}

function parseRpcError(json, method, status) {
  const details = Array.isArray(json?.details) ? json.details : [];
  const debugs = details.map(d => d?.debug).filter(Boolean);

  for (const dbg of debugs) {
    const coinCode = dbg?.coinError?.code || '';
    const coinMsg = dbg?.coinError?.message || '';
    const reason = dbg?.reason || '';

    if (
      coinCode === 'COIN_ERROR_CODE_MISSING_AI_STUDIO_SUBSCRIPTION' ||
      coinCode === 'COIN_ERROR_CODE_MISSING_STUDIO_UNLIMITED_SUBSCRIPTION' ||
      /does not have (?:an ai studio|a required) subscription/i.test(`${coinMsg} ${reason}`)
    ) {
      return 'idea.ai rejected the render: the active session lacks an AI Studio subscription (if your account is subscribed, check Settings — your cookies may be minting an anonymous guest token, so paste your cfToken Bearer from idea.ai).';
    }
    if (coinCode === 'COIN_ERROR_CODE_INSUFFICIENT_FUNDS') {
      return `idea.ai rejected the render: insufficient coins/credits${coinMsg ? ` (${coinMsg})` : ''}.`;
    }
    if (dbg?.type === 'ERROR_TYPE_NSFW') {
      return 'idea.ai safety filter flagged the prompt or reference frame as NSFW. Adjust the shot wording and retry.';
    }
    if (Array.isArray(dbg?.fieldViolations) && dbg.fieldViolations.length) {
      const violations = dbg.fieldViolations.map(v => `${v.field}: ${v.description}`).join('; ');
      return `idea.ai ${method} rejected input (${violations}).`;
    }
    if (coinMsg || reason) {
      return `idea.ai ${method} failed (${status}): ${coinMsg || reason}.`;
    }
  }

  const msg = json?.message ? ` (${json.message})` : '';
  return `idea.ai ${method} failed (${status})${msg}.`;
}

async function queryAuthToken(cookie, bearer = '') {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: baseHeaders(cookie, bearer),
    body: JSON.stringify({ query: 'query userAuth { me { token user { id isTemporary } } }' }),
    signal: AbortSignal.timeout(20000),
  });
  const text = await response.text();
  let json = {};
  try { json = JSON.parse(text); } catch { json = {}; }
  const me = json?.data?.me;
  const token = typeof me?.token === 'string' ? me.token.trim() : '';
  const isTemp = Boolean(me?.user?.isTemporary) || isTemporaryIdeaJwt(token);
  if (response.ok && token && !isTemp) return token;
  return '';
}

/**
 * Mints or refreshes a logged-in (non-temporary) cfToken JWT from idea.ai's GraphQL `userAuth` query.
 * Never overwrites stored credentials with an anonymous/temporary guest JWT.
 */
export async function mintBearerToken(cookie, existingBearer = '') {
  const activeCookie = (cookie || getIdeaCredentials().cookie || '').trim();
  const cleanExisting = String(existingBearer || '').trim();
  const usableExisting = cleanExisting && !isTemporaryIdeaJwt(cleanExisting) ? cleanExisting : '';

  if (activeCookie) {
    const fromCookie = await queryAuthToken(activeCookie, '');
    if (fromCookie) {
      updateRuntimeSettings({ bearer: fromCookie });
      return fromCookie;
    }
  }

  if (usableExisting) {
    const refreshed = await queryAuthToken(activeCookie, usableExisting);
    if (refreshed) {
      updateRuntimeSettings({ bearer: refreshed });
      return refreshed;
    }
  }

  return '';
}

export async function getIdeaAccountStatus(cookie, bearer) {
  const creds = await ensureIdeaBearer(cookie, bearer);
  if (!creds.cookie && !creds.bearer) return null;
  if (creds.bearer && isTemporaryIdeaJwt(creds.bearer)) {
    return { userId: '', isTemporary: true, hasUnlimited: false, studioUnlimited: false, studioAi: false, allAccess: false, coins: false };
  }
  try {
    const response = await fetch(GRAPHQL_URL, {
      method: 'POST',
      headers: baseHeaders(creds.cookie, creds.bearer),
      body: JSON.stringify({
        query: 'query { me { user { id isTemporary subscriptionAccess { allAccess { isSubscribed } studioAi { isSubscribed } studioUnlimited { isSubscribed } coins { isSubscribed } } } } }',
      }),
      signal: AbortSignal.timeout(15000),
    });
    const json = await response.json().catch(() => ({}));
    const user = json?.data?.me?.user;
    if (!user) return null;
    const sub = user.subscriptionAccess || {};
    const isTemporary = Boolean(user.isTemporary);
    const hasUnlimited = !isTemporary && Boolean(sub.studioUnlimited?.isSubscribed || sub.studioAi?.isSubscribed || sub.allAccess?.isSubscribed);
    return {
      userId: user.id,
      isTemporary,
      hasUnlimited,
      studioUnlimited: Boolean(sub.studioUnlimited?.isSubscribed),
      studioAi: Boolean(sub.studioAi?.isSubscribed),
      allAccess: Boolean(sub.allAccess?.isSubscribed),
      coins: Boolean(sub.coins?.isSubscribed),
    };
  } catch {
    return null;
  }
}

export async function ensureIdeaBearer(cookie, bearer) {
  const current = getIdeaCredentials();
  const useCookie = cookie || current.cookie || '';
  const rawBearer = bearer || current.bearer || '';
  const validBearer = rawBearer && !isTemporaryIdeaJwt(rawBearer) ? rawBearer : '';

  if (validBearer) {
    if (isIdeaJwtExpired(validBearer, 600)) {
      const refreshed = await mintBearerToken(useCookie, validBearer).catch(() => '');
      if (refreshed) return { cookie: useCookie, bearer: refreshed };
    }
    return { cookie: useCookie, bearer: validBearer };
  }

  if (!useCookie) return { cookie: '', bearer: '' };
  const minted = await mintBearerToken(useCookie, '');
  return { cookie: useCookie, bearer: minted };
}

async function call(method, body, cookie, bearer) {
  let creds = await ensureIdeaBearer(cookie, bearer);
  let response = await fetch(`${BASE}/${method}`, {
    method: 'POST',
    headers: rpcHeaders(creds.cookie, creds.bearer),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });

  if (response.status === 401 && (creds.cookie || creds.bearer)) {
    const refreshed = await mintBearerToken(creds.cookie, creds.bearer);
    if (refreshed) {
      creds = { cookie: creds.cookie, bearer: refreshed };
      response = await fetch(`${BASE}/${method}`, {
        method: 'POST',
        headers: rpcHeaders(creds.cookie, creds.bearer),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60000),
      });
    }
  }

  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { json = {}; }
  if (!response.ok) {
    const error = new Error(parseRpcError(json, method, response.status));
    error.status = response.status;
    throw error;
  }
  return json;
}

export async function listModels(cookie, bearer) {
  return call('ListModels', { serviceType: 'SERVICE_TYPE_VIDEO_GENERATOR', surface: 'SURFACE_UNLIMITED' }, cookie, bearer);
}

export async function initiateSession(body, cookie, bearer) {
  return call('InitiateSession', body, cookie, bearer);
}

export async function getSessionMedia(sessionId, cookie, bearer) {
  return call('GetSessionMedia', { serviceType: 'SERVICE_TYPE_VIDEO_GENERATOR', sessionId, pagination: { take: 100 } }, cookie, bearer);
}

export async function listSessions(cookie, bearer, take = 50) {
  return call('ListSessions', {
    serviceType: 'SERVICE_TYPE_VIDEO_GENERATOR',
    pagination: { take: Math.max(1, Math.min(100, Number(take) || 50)) },
    surface: 'SURFACE_UNLIMITED',
  }, cookie, bearer);
}

/**
 * Normalizes portrait/reference/last-frame images before sending frame descriptors to idea.ai:
 * - Fixes EXIF rotation and flattens alpha onto dark studio matte
 * - Guarantees Seedance 2.0 minimum 300x300px dimensions and max 1600px side
 * - Returns JPEG bytes + exact width/height metadata required by VideoFrameRequest
 */
export async function prepareFrameAsset(localPath, { type = 'VIDEO_FRAME_TYPE_REFERENCE', ref = '', durationSeconds } = {}) {
  const ext = path.extname(localPath).toLowerCase();
  const isImage = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext);
  const safeBase = path.basename(localPath, ext).replace(/[^a-zA-Z0-9_-]/g, '_') || 'frame';

  if (!isImage) {
    const buffer = fs.readFileSync(localPath);
    const contentType = ({ '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' })[ext] || 'application/octet-stream';
    return {
      type,
      ref,
      buffer,
      fileName: `${safeBase}${ext || '.mp4'}`,
      contentType,
      durationSeconds: durationSeconds ? Math.max(2, Math.min(14, Math.round(durationSeconds))) : undefined,
    };
  }

  let pipelineImg = sharp(localPath)
    .rotate()
    .flatten({ background: { r: 16, g: 18, b: 24 } });

  const meta = await pipelineImg.metadata();
  const w = meta.width || 800;
  const h = meta.height || 800;

  if (w < 320 || h < 320) {
    const scale = Math.max(360 / w, 360 / h);
    pipelineImg = pipelineImg.resize({
      width: Math.round(w * scale),
      height: Math.round(h * scale),
      fit: 'fill',
    });
  } else if (w > 1600 || h > 1600) {
    pipelineImg = pipelineImg.resize({
      width: 1600,
      height: 1600,
      fit: 'inside',
      withoutEnlargement: true,
    });
  }

  const buffer = await pipelineImg.jpeg({ quality: 92, mozjpeg: true }).toBuffer();
  const outMeta = await sharp(buffer).metadata();
  return {
    type,
    ref,
    buffer,
    fileName: `${safeBase}.jpg`,
    contentType: 'image/jpeg',
    width: outMeta.width || 854,
    height: outMeta.height || 480,
  };
}

/**
 * Extracts frames returned by InitiateSession and PUTs each prepared buffer directly to its signed URL.
 */
export async function uploadSessionFrames(initResponse, preparedFrames = []) {
  if (!preparedFrames.length) return;

  const returnedFrames =
    initResponse?.session?.promptToVideoGeneratorContent?.frames ||
    initResponse?.session?.content?.value?.frames ||
    initResponse?.frames ||
    [];

  const uploadable = returnedFrames.filter(f => f?.url);
  if (!uploadable.length) {
    throw new Error('idea.ai did not return presigned upload URLs for the attached reference frames.');
  }

  const remaining = preparedFrames.map((item, idx) => ({ item, idx, used: false }));
  const uploads = [];

  for (const target of uploadable) {
    let match = null;
    if (target.ref) {
      match = remaining.find(r => !r.used && r.item.ref === target.ref);
    }
    if (!match) {
      const targetIsFirst = target.type === 'VIDEO_FRAME_TYPE_FIRST' || target.type === 1;
      const targetIsLast = target.type === 'VIDEO_FRAME_TYPE_LAST' || target.type === 2;
      match = remaining.find(r => {
        if (r.used) return false;
        if (targetIsFirst) return r.item.type === 'VIDEO_FRAME_TYPE_FIRST';
        if (targetIsLast) return r.item.type === 'VIDEO_FRAME_TYPE_LAST';
        return r.item.type === 'VIDEO_FRAME_TYPE_REFERENCE';
      });
    }
    if (!match) match = remaining.find(r => !r.used);
    if (!match) continue;
    match.used = true;

    let parsed;
    try { parsed = new URL(target.url); } catch { throw new Error('The video service returned an invalid upload link.'); }
    if (parsed.protocol !== 'https:') throw new Error('The video service returned an insecure upload link.');

    uploads.push(
      fetch(target.url, {
        method: 'PUT',
        body: match.item.buffer,
        headers: { 'content-type': match.item.contentType },
        signal: AbortSignal.timeout(120000),
      }).then(resp => {
        if (!resp.ok) throw new Error(`Reference frame upload failed (${resp.status}) for ${match.item.fileName}.`);
      })
    );
  }

  await Promise.all(uploads);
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
  const modelKey = options.model === 'minimax' ? 'minimax' : (MODELS[options.model] ? options.model : 'seedance');
  const model = MODELS[modelKey] || options.model || MODELS.seedance;
  const resolution = RESOLUTIONS[options.resolution || '480p'] || RESOLUTIONS['480p'];
  const aspectRatio = ASPECTS[options.aspect || '16:9'] || ASPECTS['16:9'];
  const minSec = modelKey === 'minimax' ? 5 : 4;
  const maxSec = modelKey === 'minimax' ? 10 : 6;
  const seconds = Math.max(minSec, Math.min(maxSec, Math.round(Number(options.seconds) || 6)));
  const maxPrompt = modelKey === 'minimax' ? 6800 : 4800;

  const hasFirstFrame = Array.isArray(options.preparedFrames) && options.preparedFrames.some(f => f?.type === 'VIDEO_FRAME_TYPE_FIRST');

  const content = {
    serviceType: 'SERVICE_TYPE_VIDEO_GENERATOR',
    promptContent: { prompt: String(prompt || '').slice(0, maxPrompt) },
    resolution,
    model,
    videoDuration: { inSeconds: seconds },
  };
  if (!(modelKey === 'minimax' && hasFirstFrame)) {
    content.aspectRatio = aspectRatio;
  }

  if (Array.isArray(options.preparedFrames) && options.preparedFrames.length) {
    content.frames = options.preparedFrames.map(frame => {
      const req = {
        type: frame.type || 'VIDEO_FRAME_TYPE_REFERENCE',
        fileSize: String(frame.buffer.length),
        fileName: frame.fileName,
      };
      if (frame.ref) req.ref = frame.ref;
      if (frame.width && frame.height) {
        req.width = frame.width;
        req.height = frame.height;
      }
      if (frame.durationSeconds) req.durationSeconds = frame.durationSeconds;
      return req;
    });
  }

  return {
    visibility: 'SESSION_VISIBILITY_PUBLIC',
    source: 'SOURCE_UNLIMITED',
    sessionRequestPromptToVideoGeneratorContent: content,
  };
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