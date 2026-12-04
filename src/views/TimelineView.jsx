import React, { useEffect, useRef, useState } from 'react';

const DEFAULT_TRANSITIONS = [
  { id: 'dissolve', label: 'Seamless Cross-Dissolve (0.35s)', hint: 'Blends frames smoothly to hide AI micro-jumps' },
  { id: 'fade', label: 'Soft Cinema Crossfade (0.40s)', hint: 'Gentle photographic blend between shots' },
  { id: 'fadeblack', label: 'Dip Through Black (0.45s)', hint: 'Dramatic chapter-style fade to black' },
  { id: 'smoothleft', label: 'Smooth Editorial Slide (0.35s)', hint: 'Modern rhythmic left-slide transition' },
  { id: 'wipeleft', label: 'Directional Whip Wipe (0.30s)', hint: 'Fast directional momentum cut' },
  { id: 'cut', label: 'Hard Optical Cut (0.00s)', hint: 'Direct frame-exact join with zero overlap' },
];

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export default function TimelineView({ project }) {
  const [shots, setShots] = useState([]);
  const [assembly, setAssembly] = useState({ running: false, phase: 'Ready to assemble', progress: 0, cueSheet: [], transitions: DEFAULT_TRANSITIONS });
  const [transition, setTransition] = useState(project?.transition || 'dissolve');
  const [filmGrain, setFilmGrain] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const videoRef = useRef(null);
  const transitionInitialized = useRef(false);

  useEffect(() => {
    transitionInitialized.current = false;
    setTransition(project?.transition || 'dissolve');
  }, [project?.id]);

  useEffect(() => {
    if (!project) return;
    let active = true;
    const load = async () => {
      try {
        const [shotResponse, assemblyResponse] = await Promise.all([
          fetch(`/api/farm/status/${project.id}`),
          fetch(`/api/assembly/${project.id}`),
        ]);
        const [shotData, assemblyData] = await Promise.all([shotResponse.json(), assemblyResponse.json()]);
        if (!active) return;
        if (shotResponse.ok) setShots(shotData);
        if (assemblyResponse.ok) {
          setAssembly(assemblyData);
          if (!transitionInitialized.current && assemblyData.transition) {
            setTransition(assemblyData.transition);
            transitionInitialized.current = true;
          }
        }
      } catch { /* Retry on next poll */ }
    };
    load();
    const timer = setInterval(load, 2200);
    return () => { active = false; clearInterval(timer); };
  }, [project?.id]);

  const completed = shots.filter(shot => shot.status === 'completed' && shot.mediaUrl);
  const cueSheet = assembly.cueSheet?.length ? assembly.cueSheet : (() => {
    let cursor = 0;
    return completed.map((clip, i) => {
      const duration = Math.max(1, Number(clip.seconds) || 6);
      const entry = {
        id: clip.id,
        index: i + 1,
        scene: clip.scene,
        model: clip.model || 'seedance',
        duration,
        startSec: cursor,
        endSec: cursor + duration,
        prompt: clip.prompt,
      };
      cursor += duration;
      return entry;
    });
  })();
  const masterDuration = cueSheet.length
    ? cueSheet[cueSheet.length - 1].endSec
    : completed.reduce((sum, shot) => sum + (Number(shot.seconds) || 0), 0);
  const allReady = shots.length > 0 && completed.length === shots.length;
  const activeCueIndex = Math.max(
    0,
    cueSheet.findIndex(c => currentTime >= c.startSec && currentTime < c.endSec)
  );
  const activeCue = cueSheet[activeCueIndex] || cueSheet[0] || null;
  const activeShotRecord = activeCue ? completed.find(s => s.id === activeCue.id) : null;
  const transitions = assembly.transitions?.length ? assembly.transitions : DEFAULT_TRANSITIONS;

  const assemble = async () => {
    if (!project || !completed.length || busy || assembly.running) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/assembly/${project.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ transition, filmGrain }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not start FFmpeg film assembly.');
      setAssembly(current => ({
        ...current,
        running: true,
        transition,
        phase: 'Preparing clips',
        message: `Joining ${result.total} completed clips with ${transitions.find(t => t.id === transition)?.label || transition}.`,
        progress: 0,
      }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const seekToCue = (startSec) => {
    if (!videoRef.current) return;
    videoRef.current.currentTime = startSec;
    videoRef.current.play().catch(() => {});
  };

  if (!project) {
    return (
      <div className="surface-panel p-10 text-center">
        <strong className="block text-base font-semibold">Open a film to preview its full cut</strong>
        <p className="mt-2 text-sm text-zinc-400">FFmpeg joins all completed sequential clips with smooth transitions into one playable MP4.</p>
      </div>
    );
  }

  return (
    <div className="view-stack fade-in">
      <div className="page-intro">
        <span className="kicker">Step 05 · Full-Film FFmpeg Assembly & Preview</span>
        <h1>Structured full-length cut with hidden-cut transitions.</h1>
        <p>
          FFmpeg normalizes every 480p clip, blends boundaries with cinema cross-dissolves or editorial transitions, and applies subtle 35mm optical grain so consecutive shots play like a single continuous camera take.
        </p>
      </div>

      {/* Assembly Control Panel + Transition Controls */}
      <section className="surface-panel p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="meta-line">
              {assembly.running && <span className="live-indicator" aria-hidden="true" />}
              <span className="font-semibold text-amber">{assembly.running ? assembly.phase : assembly.outputUrl ? 'Master MP4 ready' : 'FFmpeg assembly'}</span>
              <span className="meta-sep">·</span>
              <span className="tabular-nums">{completed.length} / {shots.length} clips rendered</span>
              <span className="meta-sep">·</span>
              <span className="font-mono tabular-nums">{fmtTime(masterDuration)} master runtime</span>
            </div>
            <h2 className="text-xl font-bold text-white">
              {assembly.outputUrl ? 'Watch, switch transitions & export MP4' : 'Join completed clips with FFmpeg transitions'}
            </h2>
            <p className="text-sm text-zinc-300">
              {assembly.message || (allReady
                ? 'All planned clips are finished. Choose a transition blend and render your full-length master.'
                : completed.length
                  ? `${completed.length} clip${completed.length === 1 ? '' : 's'} ready now — assemble a preview cut anytime or finish all ${shots.length} clips.`
                  : 'Render clips in Step 04 first so FFmpeg has video clips to assemble.')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {assembly.outputUrl && (
              <a
                className="btn-cinema-secondary"
                href={assembly.outputUrl}
                download={`${(project.name || 'film').replace(/[^a-z0-9-_]+/gi, '-')}-master.mp4`}
              >
                Download MP4 ↓
              </a>
            )}
            <button
              className="btn-cinema-primary"
              onClick={assemble}
              disabled={!completed.length || busy || assembly.running}
            >
              {assembly.running ? 'Assembling FFmpeg cut…' : busy ? 'Starting…' : assembly.outputUrl ? 'Re-assemble with transition' : `Assemble ${completed.length} ready clips`} →
            </button>
          </div>
        </div>

        {/* Transition & Grain Strip */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center border-t border-white/10 pt-4">
          <label className="field md:col-span-7">
            <span className="field-label">
              Cut transition between clips
              <small>Hides frame jumps across sequential shots</small>
            </span>
            <select value={transition} onChange={e => setTransition(e.target.value)} disabled={assembly.running}>
              {transitions.map(item => (
                <option key={item.id} value={item.id}>{item.label} — {item.hint}</option>
              ))}
            </select>
          </label>

          <div className="md:col-span-5 flex items-center justify-between md:justify-end pt-2 md:pt-6">
            <label className="inline-flex items-center gap-2.5 text-xs text-zinc-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={filmGrain}
                onChange={e => setFilmGrain(e.target.checked)}
                disabled={assembly.running}
                className="accent-amber h-4 w-4"
              />
              <span>Apply 35mm optical grain blend (removes digital sheen)</span>
            </label>
          </div>
        </div>

        {assembly.running && (
          <div className="space-y-2 border-t border-white/10 pt-4">
            <div className="flex items-center justify-between text-xs text-zinc-300">
              <span>{assembly.phase || 'Processing'}</span>
              <span className="font-mono tabular-nums font-bold text-amber">{assembly.progress || 0}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-amber to-violet transition-all duration-300"
                style={{ width: `${assembly.progress || 0}%` }}
              />
            </div>
          </div>
        )}

        {assembly.error && <div className="alert-error" role="alert">{assembly.error}</div>}
        {error && <div className="alert-error" role="alert">{error}</div>}
      </section>

      {/* Balanced Cinema Theater Stage + Live Shot Inspector (No oversized full-width player) */}
      {assembly.outputUrl && (
        <section className="surface-panel p-5 md:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <span className="text-xs font-semibold text-amber">Full-length master theater</span>
              <h2 className="text-lg font-bold text-white">{project.name}</h2>
            </div>
            <span className="font-mono text-xs text-zinc-400 tabular-nums">
              Playhead {fmtTime(currentTime)} / {fmtTime(masterDuration)}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 flex justify-center rounded-xl bg-black/90 border border-white/10 p-2">
              <video
                ref={videoRef}
                src={assembly.outputUrl}
                controls
                playsInline
                preload="metadata"
                onTimeUpdate={e => setCurrentTime(e.currentTarget.currentTime)}
                className="cinema-theater-video w-full max-w-[700px] aspect-video max-h-[395px] rounded-lg bg-black object-contain"
              />
            </div>

            <div className="lg:col-span-5 flex flex-col justify-between gap-4 rounded-xl border border-white/10 bg-black/35 p-4 min-h-[260px]">
              {activeCue ? (
                <>
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-bold text-amber tabular-nums">
                        Playing Shot #{String(activeCue.index).padStart(2, '0')} · Scene {activeCue.scene}
                      </span>
                      <span className="font-mono text-zinc-400 tabular-nums">
                        {activeCue.model === 'minimax' ? 'MiniMax H3' : 'Seedance 2.0'} · {activeCue.duration}s
                      </span>
                    </div>
                    <p className="text-xs text-zinc-200 leading-relaxed line-clamp-5">{activeCue.prompt}</p>
                  </div>

                  {activeShotRecord?.lastFramePreviewUrl && (
                    <div className="flex items-center gap-3 rounded-lg border border-white/10 bg-black/40 p-2.5">
                      <img
                        src={activeShotRecord.lastFramePreviewUrl}
                        alt="Shot hand-off frame"
                        referrerPolicy="no-referrer"
                        className="h-11 w-20 rounded object-cover border border-white/15 shrink-0"
                      />
                      <span className="text-[11px] text-zinc-400 leading-snug">
                        Continuity anchor handed forward to Shot #{String(Math.min(cueSheet.length, activeCue.index + 1)).padStart(2, '0')}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-3">
                    <button
                      type="button"
                      className="btn-cinema-secondary text-xs min-h-[34px] px-3"
                      disabled={activeCueIndex <= 0}
                      onClick={() => seekToCue(cueSheet[activeCueIndex - 1]?.startSec || 0)}
                    >
                      ← Prev shot
                    </button>
                    <button
                      type="button"
                      className="btn-cinema-secondary text-xs min-h-[34px] px-3"
                      disabled={activeCueIndex >= cueSheet.length - 1}
                      onClick={() => seekToCue(cueSheet[activeCueIndex + 1]?.startSec || 0)}
                    >
                      Next shot →
                    </button>
                  </div>
                </>
              ) : (
                <p className="text-xs text-zinc-400">Play the assembled cut to inspect each shot in real time.</p>
              )}
            </div>
          </div>

          {/* Proportional Interactive Cue Timeline */}
          {cueSheet.length > 0 && (
            <div className="space-y-3 border-t border-white/10 pt-4">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <strong className="text-zinc-200">Structured Shot Timeline (click any shot to seek)</strong>
                <span className="tabular-nums">{cueSheet.length} joined segments · {transitions.find(t => t.id === (assembly.transition || transition))?.label || transition}</span>
              </div>

              <div className="flex gap-1 w-full overflow-x-auto pb-1">
                {cueSheet.map(cue => {
                  const isActive = currentTime >= cue.startSec && currentTime < cue.endSec;
                  const flexPct = masterDuration ? Math.max(6, (cue.duration / masterDuration) * 100) : 10;
                  return (
                    <button
                      key={cue.id}
                      type="button"
                      onClick={() => seekToCue(cue.startSec)}
                      style={{ flexBasis: `${flexPct}%` }}
                      className={`min-w-[96px] flex-grow rounded-lg border p-2.5 text-left transition-all ${
                        isActive
                          ? 'border-amber bg-amber/15 text-white'
                          : 'border-white/10 bg-black/40 text-zinc-400 hover:border-white/25 hover:text-zinc-200'
                      }`}
                    >
                      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                        <span className={isActive ? 'text-amber font-bold' : ''}>#{String(cue.index).padStart(2, '0')}</span>
                        <span>{fmtTime(cue.startSec)}</span>
                      </div>
                      <p className="mt-1 truncate text-[11px]">{cue.prompt}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Individual Completed Clips + Hand-off Frame Inspector */}
      <div className="section-header">
        <div>
          <span className="kicker">Individual Clips</span>
          <h2>Shot-by-shot clips & hand-off frames</h2>
          <p>Inspect every 480p clip and the final frame handed off to the next shot.</p>
        </div>
      </div>

      {completed.length ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {completed.map((shot, index) => (
            <article key={shot.id} className="surface-panel overflow-hidden flex flex-col">
              <div className="relative bg-black">
                <video src={shot.mediaUrl} controls preload="metadata" playsInline className="w-full aspect-video max-h-[220px] object-contain" />
              </div>
              <div className="p-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-bold text-amber tabular-nums">
                    Shot {String(index + 1).padStart(3, '0')} · {shot.seconds}s
                  </span>
                  <span className="text-zinc-400 tabular-nums">
                    {shot.model === 'minimax' ? 'MiniMax H3' : 'Seedance 2.0'} · Sc {shot.scene}
                  </span>
                </div>
                <p className="text-xs text-zinc-300 line-clamp-3 leading-relaxed">{shot.prompt}</p>
                {shot.lastFramePreviewUrl && (
                  <div className="flex items-center gap-2 pt-2 border-t border-white/10">
                    <img src={shot.lastFramePreviewUrl} alt="Extracted final frame" referrerPolicy="no-referrer" className="h-8 w-14 rounded object-cover border border-white/15" />
                    <span className="text-[11px] text-zinc-400">Final frame linked to next shot</span>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="surface-panel p-10 text-center">
          <strong className="block text-base font-semibold">No finished clips yet</strong>
          <p className="mt-2 text-sm text-zinc-400">Render clips sequentially in Step 04. Once clips finish, you can auto-assemble or preview transitions here.</p>
        </div>
      )}
    </div>
  );
}