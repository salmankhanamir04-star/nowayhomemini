import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'cinema.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT,
    updatedAt TEXT
  );
`);

function readStored(key) {
  try {
    const row = db.prepare('SELECT value FROM app_settings WHERE key=?').get(key);
    return typeof row?.value === 'string' ? row.value : '';
  } catch {
    return '';
  }
}

function writeStored(key, value) {
  const now = new Date().toISOString();
  if (!value) {
    db.prepare('DELETE FROM app_settings WHERE key=?').run(key);
    return;
  }
  db.prepare(
    'INSERT INTO app_settings (key, value, updatedAt) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updatedAt=excluded.updatedAt'
  ).run(key, value, now);
}

/**
 * Accepts either a standard HTTP Cookie header (`a=1; b=2`) OR a Chrome/Edge DevTools
 * multi-line cookie table dump (`name\tvalue\tdomain\t...`) and extracts valid idea.ai cookies.
 */
export function parseCookieInput(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';

  // Strip optional leading "Cookie:" prefix
  const withoutHeader = text.replace(/^cookie:\s*/i, '').trim();

  // Detect multi-line DevTools cookie table dump (lines with tabs or >= 3 columns including domain)
  const lines = withoutHeader.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length > 1 || /\t/.test(withoutHeader)) {
    const cookieMap = new Map();
    for (const line of lines) {
      const cols = line.includes('\t') ? line.split('\t') : line.split(/\s{2,}/);
      if (cols.length >= 2) {
        const name = cols[0].trim();
        const value = cols[1].trim();
        const domain = (cols[2] || '').trim().toLowerCase();
        if (!name || !value || /^name$/i.test(name)) continue;
        // Skip cookies explicitly scoped to non-idea domains (e.g. .creativefabrica.com) when parsing DevTools dump
        if (domain && domain.includes('.') && !domain.includes('idea.ai')) continue;
        cookieMap.set(name, value);
      } else if (line.includes('=') && !line.startsWith('http')) {
        const eq = line.indexOf('=');
        const name = line.slice(0, eq).trim();
        const val = line.slice(eq + 1).replace(/;\s*$/, '').trim();
        if (name && val) cookieMap.set(name, val);
      }
    }
    if (cookieMap.size > 0) {
      return [...cookieMap.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    }
  }

  return withoutHeader;
}

export function parseBearerInput(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      const token = parsed?.data?.me?.token || parsed?.token || parsed?.bearer || '';
      if (typeof token === 'string' && token.trim()) return token.trim().replace(/^Bearer\s+/i, '');
    } catch {
      // Fall through to plain token handling.
    }
  }
  return text.replace(/^Bearer\s+/i, '').trim();
}

export function decodeIdeaJwt(token) {
  try {
    const parts = String(token || '').trim().split('.');
    if (parts.length < 2) return null;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return payload && typeof payload === 'object' ? payload : null;
  } catch {
    return null;
  }
}

export function isTemporaryIdeaJwt(token) {
  const payload = decodeIdeaJwt(token);
  if (!payload) return false;
  return payload.atp === 'a' || !/^\d+$/.test(String(payload.sub || ''));
}

export function isIdeaJwtExpired(token, skewSeconds = 300) {
  const payload = decodeIdeaJwt(token);
  if (!payload || typeof payload.exp !== 'number') return false;
  return Date.now() / 1000 >= payload.exp - skewSeconds;
}

function extractUid(cookie, bearer = '') {
  const m = String(cookie || '').match(/(?:^|;\s*)cfauth_uid=([^;]+)/);
  if (m?.[1]) return m[1];
  const payload = decodeIdeaJwt(bearer);
  if (payload && !isTemporaryIdeaJwt(bearer) && payload.sub) return String(payload.sub);
  return '';
}

let ideaSession = {
  cookie: readStored('idea_cookie'),
  bearer: readStored('idea_bearer'),
};
let geminiApiKey = readStored('gemini_api_key');

export function updateRuntimeSettings({ cookie, bearer, geminiApiKey: nextGeminiKey } = {}) {
  if (typeof cookie === 'string') {
    const parsedCookie = parseCookieInput(cookie);
    ideaSession.cookie = parsedCookie;
    writeStored('idea_cookie', parsedCookie);
  }
  if (typeof bearer === 'string') {
    const parsedBearer = parseBearerInput(bearer);
    if (!parsedBearer || !isTemporaryIdeaJwt(parsedBearer)) {
      ideaSession.bearer = parsedBearer;
      writeStored('idea_bearer', parsedBearer);
    }
  }
  if (typeof nextGeminiKey === 'string') {
    geminiApiKey = nextGeminiKey.trim();
    writeStored('gemini_api_key', geminiApiKey);
  }
}

export function getIdeaCredentials() {
  return { ...ideaSession };
}

export function hasIdeaCredentials() {
  const validBearer = Boolean(ideaSession.bearer && !isTemporaryIdeaJwt(ideaSession.bearer));
  return Boolean(ideaSession.cookie || validBearer);
}

export function getGeminiApiKey() {
  return geminiApiKey || process.env.GEMINI_API_KEY || '';
}

export function getPublicSettings() {
  const hasBearer = Boolean(ideaSession.bearer);
  const bearerIsTemp = hasBearer && isTemporaryIdeaJwt(ideaSession.bearer);
  return {
    ideaConnected: hasIdeaCredentials(),
    ideaHasCookie: Boolean(ideaSession.cookie),
    ideaHasBearer: Boolean(ideaSession.bearer && !bearerIsTemp),
    ideaBearerValid: Boolean(ideaSession.bearer && !bearerIsTemp && !isIdeaJwtExpired(ideaSession.bearer, 0)),
    ideaIsTemporary: bearerIsTemp,
    ideaUid: extractUid(ideaSession.cookie, ideaSession.bearer),
    geminiConfigured: Boolean(getGeminiApiKey()),
    geminiSource: geminiApiKey ? 'saved' : (process.env.GEMINI_API_KEY ? 'env' : 'none'),
  };
}

export function clearRuntimeSettings() {
  ideaSession = { cookie: '', bearer: '' };
  geminiApiKey = '';
  writeStored('idea_cookie', '');
  writeStored('idea_bearer', '');
  writeStored('gemini_api_key', '');
}