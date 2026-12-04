import React, { useEffect, useState } from 'react';

const LABELS = {
  queued: 'Waiting',
  submitting: 'Uploading refs',
  processing: 'Rendering',
  completed: 'Ready',
  failed: 'Needs retry',
};

export default function FarmView({ project, auth, onNavigate }) {
  const [shots, setShots] = useState([]);
  const [characters, setCharacters] = useState([]);
  const [run, setRun] = useState({ running: false, phase: 'Idle', total: 0, completed: 0, failed: 0, message: '' });
  const [autoAssemble, setAutoAssemble] = useState(true);
  const [editingShotId, setEditingShotId] = useState(null);
  const [editPrompt, setEditPrompt] = useState('');
  const [editModel, setEditModel] = useState('seedance');
  const [editSeconds, setEditSeconds] = useState(6);
  const [confirmClearQueue, setConfirmClearQueue] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const loadAll = async () => {
    if (!project) return;
    try {
      const [shotResponse, runResponse, projResponse] = await Promise.all([
        fetch(`/api/farm/status/${project.id}`),
        fetch(`/api/farm/run-status/${project.id}`),
        fetch(`/api/projects/${project.id}`),
      ]);
      const [shotData, runData, projData] = await Promise.all([
        shotResponse.json(),
        runResponse.json(),
        projResponse.json(),
      ]);
      if (shotResponse.ok) setShots(shotData);
      if (runResponse.ok) setRun(runData);
      if (projResponse.ok) setCharacters(projData.characters || []);
    } catch { /* Retry on next poll */ }
  };

  useEffect(() => {
    if (!project) return;
    loadAll();
    const timer = setInterval(loadAll, 2000);
    return () => clearInterval(timer);
  }, [project?.id]);

  const completed = shots.filter(shot => shot.status === 'completed').length;
  const failed = shots.filter(shot => shot.status === 'failed').length;
  const activeShot = shots.find(shot => ['submitting', 'processing'].includes(shot.status));
  const queue = shots.filter(shot => ['queued', 'failed'].includes(shot.status)).length;
  const pct = shots.length ? Math.round((completed / shots.length) * 100) : 0;

  const charByName = new Map(characters.map(c => [c.name, c]));

  const start = async () => {
    if (!project || run.running || !auth?.ideaConnected) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/farm/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId: project.id, autoAssemble }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not start the sequential render.');
      setRun(current => ({
        ...current,
        running: true,
        phase: 'Preparing references',
        total: result.count,
        message: 'Uploading cast portraits & rendering sequentially one clip at a time.',
      }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const rebindCast = async () => {
    if (!project) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(`/api/projects/${project.id}/shots/rebind-cast`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ onlyPending: true }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not bind cast to queued shots.');
      setNotice(`Bound ${result.characterRefs.join(', ')} to ${result.updated} pending shot${result.updated === 1 ? '' : 's'}.`);
      await loadAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const retrySingle = async (shotId) => {
    setError(''); setNotice('');
    const response = await fetch(`/api/farm/retry/${shotId}`, { method: 'POST' });
    if (!response.ok) { setError('Could not re-queue that shot.'); return; }
    setNotice('Shot returned to the sequential queue.');
    await loadAll();
  };

  const retryFailed = async () => {
    if (!project) return;
    setError(''); setNotice('');
    const response = await fetch(`/api/farm/retryAll/${project.id}`, { method: 'POST' });
    if (!response.ok) { setError('Could not return failed clips to the queue.'); return; }
    setNotice('All failed shots returned to the sequential queue. Start the render chain to resume.');
    await loadAll();
  };

  const saveEditedShot = async (shotId) => {
    if (!editPrompt.trim()) return;
    const minSec = editModel === 'minimax' ? 5 : 4;
    const clampedSec = Math.max(minSec, Math.min(6, Number(editSeconds) || 6));
    const response = await fetch(`/api/projects/${project.id}/shots/${shotId}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: editPrompt.trim(), model: editModel, seconds: clampedSec }),
    });
    if (!response.ok) { setError('Could not update shot prompt.'); return; }
    setEditingShotId(null);
    setNotice(`Shot prompt, engine (${editModel === 'minimax' ? 'MiniMax H3' : 'Seedance 2.0'}), and ${clampedSec}s duration updated.`);
    await loadAll();
  };

  const clearQueue = async () => {
    if (!project) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(`/api/projects/${project.id}/shots`, { method: 'DELETE' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not clear the shot queue.');
      setConfirmClearQueue(false);
      setNotice('Shot queue and cached frames cleared.');
      await loadAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!project) {
    return (
      <div className="surface-panel p-10 text-center">
        <strong className="block text-base font-semibold">Open a film to render its clips</strong>
        <p className="mt-2 text-sm text-zinc-400">The sequential render queue belongs to an active film project.</p>
      </div>
    );
  }

  return (
    <div className="view-stack fade-in">
      <div className="page-intro">
        <span className="kicker">Step 04 · Sequential Continuity Chain</span>
        <h1>Render one connected clip at a time.</h1>
        <p>
          Concurrent workers break film continuity. Here, Shot 1 renders at 480p (max 6s) with your cast portraits, FFmpeg extracts its exact last frame, and Shot 2 opens directly from that frame.
        </p>
      </div>

      {/* Sequential Overview */}
      <section className="surface-panel p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-3 max-w-2xl">
          <div className="meta-line">
            {run.running && <span className="live-indicator" aria-hidden="true" />}
            <span className="font-semibold text-amber">{run.running ? run.phase : run.phase || 'Ready'}</span>
            <span className="meta-sep">·</span>
            <span className="tabular-nums">1 sequential worker</span>
            <span className="meta-sep">·</span>
            <span>Seedance 2.0 + MiniMax H3 · 480p</span>
          </div>
          <h2 className="text-2xl font-bold text-white">
            {run.running ? 'Rendering frame-to-frame sequence…' : 'Every shot waits for the previous clip’s last frame.'}
          </h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            {run.message || 'If any clip or frame extraction fails, the sequence pauses cleanly so later clips never lose continuity.'}
          </p>
          <div className="flex flex-wrap gap-6 pt-1 text-xs text-zinc-400 tabular-nums">
            <span><strong className="text-base font-bold text-white">{completed}</strong> / {shots.length} completed</span>
            <span><strong className="text-base font-bold text-white">{queue}</strong> queued or failed</span>
            <span><strong className="text-base font-bold text-white">{characters.length}</strong> cast portraits attached</span>
          </div>
        </div>

        <div className="flex items-center gap-5 shrink-0 rounded-xl border border-white/10 bg-black/40 px-5 py-4">
          <div>
            <span className="block font-mono text-2xl font-bold text-white tabular-nums">{pct}%</span>
            <span className="block text-xs text-zinc-400">Queue complete</span>
          </div>
          {run.assemblyStarted && onNavigate && (
            <button className="btn-cinema-secondary" onClick={() => onNavigate('timeline')}>
              View Auto-Assembly →
            </button>
          )}
        </div>
      </section>

      {/* Controls & Cast Sync */}
      <div className="surface-panel p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="meta-line">
            <strong className="text-sm text-white">
              {auth?.ideaConnected ? 'idea.ai session ready' : 'Connect idea.ai session in Settings'}
            </strong>
            <span className="meta-sep">·</span>
            <span className="text-xs text-zinc-400 tabular-nums">{queue} clip{queue === 1 ? '' : 's'} remaining</span>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={autoAssemble}
              onChange={e => setAutoAssemble(e.target.checked)}
              className="accent-amber"
            />
            Auto-assemble full film MP4 with FFmpeg when the final clip finishes
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {characters.length > 0 && queue > 0 && !run.running && (
            <button className="btn-cinema-secondary text-xs" onClick={rebindCast} disabled={busy}>
              Sync cast portraits to queue
            </button>
          )}
          {failed > 0 && !run.running && (
            <button className="btn-cinema-secondary text-xs" onClick={retryFailed} disabled={busy}>
              Re-queue {failed} failed
            </button>
          )}
          {shots.length > 0 && !run.running && (
            confirmClearQueue ? (
              <div className="flex items-center gap-2">
                <button className="btn-danger-inline" onClick={clearQueue} disabled={busy}>Confirm clear queue</button>
                <button className="btn-cinema-ghost text-xs" onClick={() => setConfirmClearQueue(false)} disabled={busy}>Cancel</button>
              </div>
            ) : (
              <button className="btn-cinema-ghost text-xs text-red-300" onClick={() => setConfirmClearQueue(true)} disabled={busy}>
                Clear queue
              </button>
            )
          )}
          <button
            className="btn-cinema-primary"
            onClick={start}
            disabled={!auth?.ideaConnected || run.running || busy || !queue}
          >
            {run.running ? 'Rendering sequentially…' : busy ? 'Starting…' : 'Start sequential render'} →
          </button>
        </div>
      </div>

      {error && <div className="alert-error" role="alert">{error}</div>}
      {run.error && <div className="alert-error" role="alert">{run.error}</div>}
      {notice && <div className="alert-success" role="status">{notice}</div>}

      {activeShot && (
        <div className="surface-elevated p-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="spinner" />
            <div className="min-w-0">
              <strong className="block text-sm text-white tabular-nums">Rendering Shot · {activeShot.seconds}s</strong>
              <p className="truncate text-xs text-zinc-400">{activeShot.live?.message || activeShot.prompt}</p>
            </div>
          </div>
          <span className="font-mono text-sm font-bold text-amber tabular-nums shrink-0">{activeShot.live?.pct || 0}%</span>
        </div>
      )}

      {/* Shot Queue Chain */}
      <div className="section-header">
        <div>
          <span className="kicker">Ordered Shot Chain</span>
          <h2>Clip-by-clip reference chain</h2>
          <p>Each shot displays its attached character portraits, hand-off frame, and rendered preview.</p>
        </div>
      </div>

      {shots.length ? (
        <div className="grid gap-3">
          {shots.map((shot, index) => {
            const prevShot = index > 0 ? shots[index - 1] : null;
            const incomingHandOff = prevShot?.lastFramePreviewUrl || null;
            const statusColor = {
              completed: 'text-emerald-400',
              processing: 'text-amber',
              submitting: 'text-amber',
              failed: 'text-red-400',
              queued: 'text-zinc-400',
            }[shot.status] || 'text-zinc-400';

            return (
              <article key={shot.id} className="surface-panel p-4 md:p-5 space-y-4">
                <div className="flex flex-col lg:flex-row gap-4 justify-between">
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <span className="font-mono font-bold text-white tabular-nums">
                        #{String(index + 1).padStart(3, '0')}
                      </span>
                      <span className={`font-semibold ${statusColor}`}>
                        {LABELS[shot.status] || shot.status}
                      </span>
                      <span className="text-zinc-500">·</span>
                      <span className="font-mono text-zinc-300 tabular-nums">
                        {shot.seconds}s · Scene {shot.scene} · {shot.model === 'minimax' ? 'MiniMax H3' : 'Seedance 2.0'}
                      </span>
                      {shot.firstFrameUrl && (
                        <>
                          <span className="text-zinc-500">·</span>
                          <span className="text-amber">Linked to Shot #{String(index).padStart(3, '0')} final frame</span>
                        </>
                      )}
                    </div>

                    {editingShotId === shot.id ? (
                      <div className="space-y-2.5 pt-1">
                        <div className="flex flex-wrap items-center gap-3">
                          <div className="segmented-tabs" role="group" aria-label="Shot engine">
                            <button type="button" onClick={() => setEditModel('seedance')} className={`segmented-tab min-h-[28px] px-3 py-1 text-[11px] ${editModel === 'seedance' ? 'active' : ''}`}>
                              Seedance 2.0 Mini
                            </button>
                            <button type="button" onClick={() => { setEditModel('minimax'); setEditSeconds(s => Math.max(5, s)); }} className={`segmented-tab min-h-[28px] px-3 py-1 text-[11px] ${editModel === 'minimax' ? 'active' : ''}`}>
                              MiniMax H3 Fast
                            </button>
                          </div>

                          <div className="segmented-tabs" role="group" aria-label="Clip seconds">
                            {(editModel === 'minimax' ? [5, 6] : [4, 5, 6]).map(sec => (
                              <button
                                key={sec}
                                type="button"
                                onClick={() => setEditSeconds(sec)}
                                className={`segmented-tab min-h-[28px] px-2.5 py-1 text-[11px] tabular-nums ${editSeconds === sec ? 'active' : ''}`}
                              >
                                {sec}s{sec === 6 ? ' max' : ''}
                              </button>
                            ))}
                          </div>
                        </div>
                        <textarea
                          value={editPrompt}
                          onChange={e => setEditPrompt(e.target.value)}
                          rows={3}
                          className="w-full rounded-lg border border-white/15 bg-black/50 p-3 text-xs text-white"
                        />
                        <div className="flex items-center gap-2">
                          <button className="btn-cinema-primary text-xs min-h-[32px] px-3" onClick={() => saveEditedShot(shot.id)}>Save shot</button>
                          <button className="btn-cinema-ghost text-xs" onClick={() => setEditingShotId(null)}>Cancel</button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <p className="text-sm text-zinc-200 leading-relaxed">{shot.prompt}</p>
                        {shot.modelReason && (
                          <p className="text-[11px] text-zinc-400">{shot.modelReason}</p>
                        )}
                      </>
                    )}

                    {shot.errorMessage && <p className="text-xs text-red-300">{shot.errorMessage}</p>}
                    {shot.live?.message && <p className="text-xs text-zinc-400">{shot.live.message}</p>}

                    {/* Attached References Row */}
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      {(shot.characterRefs || []).map(name => {
                        const char = charByName.get(name);
                        return (
                          <div key={name} className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-black/35 px-2.5 py-1">
                            {char?.imagePath && (
                              <img src={char.imagePath} alt={name} referrerPolicy="no-referrer" className="h-5 w-5 rounded object-cover" />
                            )}
                            <span className="text-xs text-zinc-200">{name}</span>
                          </div>
                        );
                      })}

                      {shot.sourceVideoUrl && (
                        <div className="inline-flex items-center gap-2 rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-2.5 py-1">
                          <span className="text-xs text-cyan-200 font-mono">[vid1] Refilm source</span>
                        </div>
                      )}

                      {incomingHandOff && (
                        <div className="inline-flex items-center gap-2 rounded-lg border border-amber/30 bg-amber/5 px-2.5 py-1">
                          <img src={incomingHandOff} alt="Previous shot last frame" referrerPolicy="no-referrer" className="h-5 w-9 rounded object-cover" />
                          <span className="text-xs text-amber">First frame</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right Side: Video Preview + Actions */}
                  <div className="flex flex-col items-end justify-between gap-3 shrink-0">
                    {shot.mediaUrl && (
                      <video
                        src={shot.mediaUrl}
                        controls
                        preload="metadata"
                        playsInline
                        className="w-full sm:w-56 aspect-video rounded-lg bg-black border border-white/10"
                      />
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      {['queued', 'failed'].includes(shot.status) && !run.running && editingShotId !== shot.id && (
                        <button
                          className="btn-cinema-secondary text-xs min-h-[32px] px-3"
                          onClick={() => {
                            setEditingShotId(shot.id);
                            setEditPrompt(shot.prompt);
                            setEditModel(shot.model === 'minimax' ? 'minimax' : 'seedance');
                            setEditSeconds(Math.max(shot.model === 'minimax' ? 5 : 4, Math.min(6, Number(shot.seconds) || 6)));
                          }}
                        >
                          Edit prompt / model
                        </button>
                      )}
                      {shot.status === 'failed' && !run.running && (
                        <button
                          className="btn-cinema-primary text-xs min-h-[32px] px-3"
                          onClick={() => retrySingle(shot.id)}
                        >
                          Retry clip
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="h-1 w-full rounded-full bg-white/5 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-amber to-violet transition-all duration-300"
                    style={{ width: `${shot.live?.pct ?? (shot.status === 'completed' ? 100 : 0)}%` }}
                  />
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="surface-panel p-10 text-center">
          <strong className="block text-base font-semibold">Your sequential queue is empty</strong>
          <p className="mt-2 text-sm text-zinc-400">Plan your shots in Step 03 (Director) and add them to this queue.</p>
        </div>
      )}
    </div>
  );
}