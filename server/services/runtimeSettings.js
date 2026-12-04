let ideaSession = { cookie: '', bearer: '' };
let geminiApiKey = '';

export function updateRuntimeSettings({ cookie, bearer, geminiApiKey: nextGeminiKey } = {}) {
  if (typeof cookie === 'string') ideaSession.cookie = cookie.trim();
  if (typeof bearer === 'string') ideaSession.bearer = bearer.trim().replace(/^Bearer\s+/i, '');
  if (typeof nextGeminiKey === 'string') geminiApiKey = nextGeminiKey.trim();
}

export function getIdeaCredentials() {
  return { ...ideaSession };
}

export function hasIdeaCredentials() {
  return Boolean(ideaSession.cookie && ideaSession.bearer);
}

export function getGeminiApiKey() {
  return geminiApiKey || process.env.GEMINI_API_KEY || '';
}

export function getPublicSettings() {
  return {
    ideaConnected: hasIdeaCredentials(),
    geminiConfigured: Boolean(getGeminiApiKey()),
  };
}

export function clearRuntimeSettings() {
  ideaSession = { cookie: '', bearer: '' };
  geminiApiKey = '';
}