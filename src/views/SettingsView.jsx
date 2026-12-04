import React, { useState } from 'react';

export default function SettingsView({ auth, setAuth, onSaved }) {
  const [cookie, setCookie] = useState('');
  const [bearer, setBearer] = useState('');
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const save = async event => {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    const body = {};
    if (cookie.trim()) body.cookie = cookie.trim();
    if (bearer.trim()) body.bearer = bearer.trim();
    if (geminiApiKey.trim()) body.geminiApiKey = geminiApiKey.trim();
    if (!Object.keys(body).length) {
      setBusy(false);
      setError('Enter at least one credential before saving.');
      return;
    }
    try {
      const response = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save settings.');
      setCookie(''); setBearer(''); setGeminiApiKey('');
      setAuth({ ...result, loading: false });
      onSaved?.();
      const tokenNote = result.bearerRefreshed ? ' Fresh idea.ai bearer token verified.' : '';
      if (result.bearerWarning) {
        setError(result.bearerWarning);
      } else {
        setMessage(`Settings saved permanently to studio database.${tokenNote}`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const testIdea = async () => {
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await fetch('/api/idea/listModels', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'idea.ai connection test failed.');
      const modelCount = result.models?.length || result.items?.length || 0;
      const sub = result.accountStatus;
      onSaved?.();
      if (sub?.isTemporary) {
        setError(`Connected as an anonymous guest session (${modelCount} models loaded, but renders will fail). Paste your cfToken JWT or GraphQL {"data":{"me":...}} JSON below.`);
      } else if (sub && !sub.hasUnlimited) {
        setError(`Session connected for UID ${sub.userId} (${modelCount} models loaded), but no active AI Studio / Unlimited subscription was found on that user.`);
      } else {
        const planLabel = sub?.studioAi ? 'AI Studio active' : (sub?.studioUnlimited ? 'Unlimited active' : 'Subscription active');
        setMessage(`idea.ai session connected${sub?.userId ? ` · UID ${sub.userId}` : ''}${modelCount ? ` · ${modelCount} video models` : ''}${sub?.hasUnlimited ? ` · ${planLabel}` : ''}.`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const testGemini = async () => {
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await fetch('/api/gemini/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Gemini connection test failed.');
      setMessage(`AI Director connected · active model: ${result.model}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const clear = async () => {
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await fetch('/api/settings', { method: 'DELETE' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not clear saved credentials.');
      setAuth({ ...result, loading: false });
      onSaved?.();
      setCookie(''); setBearer(''); setGeminiApiKey('');
      setConfirmClear(false);
      setMessage('Saved studio credentials cleared.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const ideaSummary = auth?.ideaConnected
    ? (auth?.ideaHasBearer
      ? `Connected${auth?.ideaUid ? ` · UID ${auth.ideaUid}` : ''} · Signed-in Bearer active`
      : `Cookie saved${auth?.ideaUid ? ` · UID ${auth.ideaUid}` : ''} · Paste cfToken Bearer if cookie-only minting returns guest`)
    : 'Not connected yet';

  const geminiSummary = auth?.geminiConfigured
    ? `Configured (${auth?.geminiSource === 'env' ? 'environment secret' : 'saved in studio DB'}) · Ready for Director`
    : 'Add a Gemini API key below or in .env';

  return (
    <div className="view-stack fade-in">
      <div className="page-intro">
        <span className="kicker">Settings & Connections</span>
        <h1>One-time setup for your render & AI Director engines.</h1>
        <p>Credentials are stored persistently in your local studio database across restarts and are never sent back to the browser.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="surface-panel p-5 flex items-center justify-between gap-4">
          <div>
            <strong className="block text-sm font-semibold text-white">idea.ai Seedance 2.0 Render Session</strong>
            <span className="block mt-1 text-xs text-zinc-400">{ideaSummary}</span>
          </div>
          <span className={`text-xs font-semibold ${auth?.ideaConnected ? 'text-emerald-400' : 'text-zinc-500'}`}>
            {auth?.ideaConnected ? 'Connected' : 'Offline'}
          </span>
        </div>

        <div className="surface-panel p-5 flex items-center justify-between gap-4">
          <div>
            <strong className="block text-sm font-semibold text-white">AI Director (Gemini)</strong>
            <span className="block mt-1 text-xs text-zinc-400">{geminiSummary}</span>
          </div>
          <span className={`text-xs font-semibold ${auth?.geminiConfigured ? 'text-emerald-400' : 'text-zinc-500'}`}>
            {auth?.geminiConfigured ? 'Configured' : 'Needs key'}
          </span>
        </div>
      </div>

      <form className="surface-panel p-6 space-y-5" onSubmit={save}>
        <div className="section-header">
          <div>
            <h2>Update saved credentials</h2>
            <p>Leave any field blank to keep its existing value. Pasting cookies automatically fetches your bearer token.</p>
          </div>
        </div>

        <div className="space-y-4">
          <label className="field">
            <span className="field-label">idea.ai session cookies <small>Supports Cookie header or Chrome DevTools table paste</small></span>
            <textarea value={cookie} onChange={e => setCookie(e.target.value)} rows={4} placeholder="Paste Cookie header or full DevTools cookie rows from idea.ai" autoComplete="off" spellCheck="false" />
          </label>

          <label className="field">
            <span className="field-label">idea.ai bearer token (cfToken) <small>Supports raw JWT or full GraphQL {"{\"data\":{\"me\":{\"token\":...}}}"} JSON paste</small></span>
            <textarea value={bearer} onChange={e => setBearer(e.target.value)} rows={2} placeholder="Paste cfToken JWT or full GraphQL me JSON response from idea.ai" autoComplete="off" spellCheck="false" />
          </label>

          <label className="field">
            <span className="field-label">Gemini API key <small>Optional if GEMINI_API_KEY is set in environment</small></span>
            <input type="password" value={geminiApiKey} onChange={e => setGeminiApiKey(e.target.value)} placeholder="Paste Gemini key or leave blank to keep current configuration" autoComplete="new-password" spellCheck="false" />
          </label>
        </div>

        {error && <div className="alert-error" role="alert">{error}</div>}
        {message && <div className="alert-success" role="status">{message}</div>}

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/10 pt-4">
          <div className="flex flex-wrap items-center gap-3">
            <button className="btn-cinema-primary" disabled={busy}>{busy ? 'Working…' : 'Save credentials'} →</button>
            <button type="button" className="btn-cinema-secondary" onClick={testIdea} disabled={busy || !auth?.ideaConnected}>
              Test video connection
            </button>
            <button type="button" className="btn-cinema-secondary" onClick={testGemini} disabled={busy || !auth?.geminiConfigured}>
              Test AI Director
            </button>
          </div>

          {confirmClear ? (
            <div className="flex items-center gap-2">
              <button type="button" className="btn-danger-inline" onClick={clear} disabled={busy}>Confirm clear</button>
              <button type="button" className="btn-cinema-ghost text-xs" onClick={() => setConfirmClear(false)}>Cancel</button>
            </div>
          ) : (
            <button type="button" className="btn-cinema-ghost text-xs text-red-300" onClick={() => setConfirmClear(true)} disabled={busy}>
              Clear saved credentials
            </button>
          )}
        </div>
      </form>
    </div>
  );
}