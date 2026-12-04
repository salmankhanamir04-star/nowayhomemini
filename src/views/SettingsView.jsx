import React, { useState } from 'react';

export default function SettingsView({ auth, setAuth, onSaved }) {
  const [cookie, setCookie] = useState('');
  const [bearer, setBearer] = useState('');
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const save = async event => {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    const body = {};
    if (cookie.trim()) body.cookie = cookie.trim();
    if (bearer.trim()) body.bearer = bearer.trim();
    if (geminiApiKey.trim()) body.geminiApiKey = geminiApiKey.trim();
    if (!Object.keys(body).length) { setBusy(false); setError('Enter at least one value, or use Clear session credentials.'); return; }
    try {
      const response = await fetch('/api/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save settings.');
      setCookie(''); setBearer(''); setGeminiApiKey('');
      setAuth({ ...result, loading: false }); onSaved?.();
      setMessage('Saved to the local server’s memory. Secret values are not sent back to the browser.');
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const test = async () => {
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await fetch('/api/idea/listModels', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Connection test failed.');
      const modelCount = result.models?.length || result.items?.length || 0;
      setMessage(`Connection succeeded${modelCount ? ` · ${modelCount} models returned` : ''}.`);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const clear = async () => {
    if (!window.confirm('Clear the idea.ai session and any Gemini key entered in this app’s memory? A GEMINI_API_KEY in .env will remain active.')) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await fetch('/api/settings', { method: 'DELETE' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not clear the local session.');
      setAuth({ ...result, loading: false }); onSaved?.();
      setCookie(''); setBearer(''); setGeminiApiKey('');
      setMessage('In-memory session details cleared.');
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  return <div className="view-stack fade-in">
    <div className="page-intro"><span className="eyebrow">SETTINGS & CONNECTIONS</span><h1>Connect the tools that power your film.</h1><p>Credentials stay on the local server and are kept in memory only. They are never returned to the browser or written to browser storage by this version.</p></div>
    <div className="settings-status-grid"><div className="settings-status-card panel"><span className={`live-dot ${auth?.ideaConnected ? '' : 'offline'}`} /><div><strong>Video render session</strong><small>{auth?.ideaConnected ? 'Connected for this server session' : 'Not connected'}</small></div></div><div className="settings-status-card panel"><span className={`live-dot ${auth?.geminiConfigured ? '' : 'offline'}`} /><div><strong>AI Director</strong><small>{auth?.geminiConfigured ? 'Gemini key configured' : 'Add a Gemini API key'}</small></div></div></div>
    <form className="panel form-panel settings-form" onSubmit={save}>
      <div className="section-heading compact-heading"><div><span className="eyebrow">LOCAL CONNECTIONS</span><h2>Update credentials</h2><p>Leave a field blank to keep its current in-memory value.</p></div><span className="privacy-chip">LOCAL SERVER MEMORY</span></div>
      <label className="field"><span>idea.ai session cookie</span><textarea value={cookie} onChange={event => setCookie(event.target.value)} rows={3} placeholder="Paste the session cookie string" autoComplete="off" spellCheck="false" /></label>
      <label className="field"><span>idea.ai bearer token</span><input type="password" value={bearer} onChange={event => setBearer(event.target.value)} placeholder="Paste the bearer token" autoComplete="off" spellCheck="false" /></label>
      <label className="field"><span>Gemini API key <small>Optional if GEMINI_API_KEY is set in .env</small></span><input type="password" value={geminiApiKey} onChange={event => setGeminiApiKey(event.target.value)} placeholder="Paste a key, or leave blank to keep the existing configuration" autoComplete="new-password" spellCheck="false" /></label>
      {error && <div className="inline-error" role="alert">{error}</div>}{message && <div className="inline-success" role="status">{message}</div>}
      <div className="settings-actions"><button className="button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save to local server'} <span>→</span></button><button type="button" className="button-secondary" onClick={test} disabled={busy || !auth?.ideaConnected}>Test render connection</button><button type="button" className="text-button danger-text" onClick={clear} disabled={busy}>Clear session credentials</button></div>
    </form>
    <section className="panel settings-note"><span className="eyebrow">GOOD TO KNOW</span><ul><li>Session details entered here exist only in the local Node server’s memory. Restarting the server clears them.</li><li>A Gemini key in the local <code>.env</code> file remains server-side and is not returned to the interface.</li><li>Generated clips and uploaded references are saved in this project’s local folders. Keep those folders private if you share this computer.</li><li>The app sends prompts and selected references to the connected video provider and sends Director prompts to Gemini.</li></ul></section>
  </div>;
}