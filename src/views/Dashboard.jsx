import React, { useEffect, useState } from 'react';
import { STUDIO_IMAGES } from '../assets/studioImages.js';

const DURATIONS = [
  { value: 6, label: '6 seconds (1 video clip)', hint: 'Single 6s clip only' },
  { value: 12, label: '12 seconds', hint: '2 connected 6s clips' },
  { value: 18, label: '18 seconds', hint: '3 connected 6s clips' },
  { value: 30, label: '30 seconds', hint: '5 connected 6s clips' },
  { value: 60, label: '1 minute', hint: '10 × 6s clips (1 chapter)' },
  { value: 120, label: '2 minutes', hint: '2 chapters (20 × 6s clips)' },
  { value: 300, label: '5 minutes', hint: '5 chapters (50 × 6s clips)' },
  { value: 600, label: '10 minutes', hint: '10 chapters (100 × 6s clips)' },
  { value: 1800, label: '30 minutes', hint: '30 chapters (300 × 6s clips)' },
  { value: 3600, label: '60 minutes', hint: '1-hour feature (600 × 6s clips)' },
];

const REFILM_OPTIONS = [
  { id: 'replace_main', label: 'Replace Main Character (keep existing film & background)' },
  { id: 'replace_all', label: 'Replace Visible Cast (keep locations, camera & lighting)' },
  { id: 'visual_remake', label: 'Shot-for-Shot 35mm Remake (same motion & framing)' },
];

const PIPELINE_STEPS = [
  {
    num: '01',
    title: 'Lock cast identity',
    text: 'Upload character portraits once. Every clip receives them so faces & clothes stay consistent.',
  },
  {
    num: '02',
    title: 'Story or Refilm MP4',
    text: 'Plan original 6s chapters with AI Director—or upload any MP4 (up to 10 min) to auto-trim into 6s parts.',
  },
  {
    num: '03',
    title: 'Render one by one',
    text: 'Clip N finishes, FFmpeg grabs its final frame, and Clip N+1 continues directly from that frame.',
  },
  {
    num: '04',
    title: 'Auto FFmpeg master',
    text: 'When the final shot finishes, FFmpeg joins every 6s clip with smooth cinema cuts into one MP4.',
  },
];

export default function Dashboard({ onOpen, onOpenGuide }) {
  const [projects, setProjects] = useState([]);
  const [createMode, setCreateMode] = useState('story'); // 'story' | 'refilm'
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [referenceQuery, setReferenceQuery] = useState('');
  const [target, setTarget] = useState(60);
  const [prefer6s, setPrefer6s] = useState(true);
  const [refilmFile, setRefilmFile] = useState(null);
  const [refilmMode, setRefilmMode] = useState('replace_main');
  const [refilmTargetNote, setRefilmTargetNote] = useState('');
  const [activePipeline, setActivePipeline] = useState(2);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    try {
      const response = await fetch('/api/projects');
      if (!response.ok) throw new Error('Could not load your film projects.');
      setProjects(await response.json());
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => { load(); }, []);

  const create = async (event) => {
    event.preventDefault();
    if (!name.trim()) {
      setError('Add a film title to begin.');
      return;
    }
    if (createMode === 'story' && !subject.trim()) {
      setError('Add a short story idea, or switch to Refilming mode to upload an MP4 film instead.');
      return;
    }
    if (createMode === 'refilm' && !refilmFile) {
      setError('Choose an MP4 video file (up to 10 minutes) to trim into 6-second clips.');
      return;
    }

    setBusy(true); setError(''); setStatusMsg('');
    try {
      const response = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          mode: createMode,
          subject: createMode === 'refilm'
            ? (subject.trim() || `Refilming "${refilmFile.name}" (${REFILM_OPTIONS.find(o => o.id === refilmMode)?.label || 'character swap'})`)
            : subject.trim(),
          referenceQuery: createMode === 'story' ? referenceQuery.trim() : '',
          targetSeconds: Number(target),
          prefer6s,
          refilmMode: createMode === 'refilm' ? refilmMode : '',
          refilmTargetNote: createMode === 'refilm' ? refilmTargetNote.trim() : '',
        }),
      });
      const film = await response.json();
      if (!response.ok) throw new Error(film.error || 'Could not create the film.');

      if (createMode === 'refilm' && refilmFile) {
        setStatusMsg('Uploading MP4 and trimming into 6-second clips with FFmpeg…');
        const form = new FormData();
        form.append('file', refilmFile);
        form.append('refilmMode', refilmMode);
        const upRes = await fetch(`/api/refilm/${film.id}/upload`, { method: 'POST', body: form });
        const upData = await upRes.json();
        if (!upRes.ok) {
          await fetch(`/api/projects/${film.id}`, { method: 'DELETE' }).catch(() => {});
          throw new Error(upData.error || 'Could not trim the uploaded MP4.');
        }
        film.targetSeconds = upData.totalDuration || film.targetSeconds;
        film.refilmSourceUrl = upData.segments?.[0]?.videoUrl || '';
      }

      setName(''); setSubject(''); setReferenceQuery(''); setRefilmFile(null); setRefilmTargetNote('');
      await load();
      onOpen(film);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
      setStatusMsg('');
    }
  };

  const deleteProject = async (id) => {
    const response = await fetch(`/api/projects/${id}`, { method: 'DELETE' });
    if (!response.ok) { setError('Could not delete that film project.'); return; }
    setConfirmDeleteId(null);
    await load();
  };

  const featuredFilm = projects.find(p => p.latestMasterUrl || p.previewClipUrl);
  const featuredMedia = featuredFilm?.latestMasterUrl || featuredFilm?.previewClipUrl || null;

  return (
    <div className="view-stack fade-in">
      {/* Split-screen Cinema Hero */}
      <section className="surface-panel overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-7 p-6 md:p-10 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div className="meta-line">
              <span className="text-amber font-semibold">Seedance 2.0 + MiniMax H3 Studio</span>
              <span className="meta-sep">·</span>
              <span>Max 6s/clip continuity</span>
              <span className="meta-sep">·</span>
              <span>Story or MP4 Refilming</span>
            </div>
            <h1 className="text-3xl md:text-5xl font-bold tracking-tight text-white leading-[1.06]">
              Direct continuous films—or refilm any video with your cast.
            </h1>
            <p className="text-sm md:text-base text-zinc-300 leading-relaxed max-w-xl">
              Generate anything from a single 6-second test clip up to a 60-minute continuous film—or upload an MP4 movie (up to 10 min) in Refilming mode to auto-trim it into 6-second clips and replace the main character with yours.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <a href="#new-film-form" className="btn-cinema-primary" onClick={() => setCreateMode('story')}>
              Start a new film →
            </a>
            <a href="#new-film-form" className="btn-cinema-secondary" onClick={() => setCreateMode('refilm')}>
              Refilm an MP4 video
            </a>
            <button type="button" className="btn-cinema-ghost text-xs" onClick={onOpenGuide}>
              Workflow guide
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 relative min-h-[260px] lg:min-h-[340px] overflow-hidden bg-black border-t lg:border-t-0 lg:border-l border-white/10">
          {featuredMedia ? (
            <video
              src={featuredMedia}
              autoPlay
              muted
              loop
              playsInline
              className="h-full w-full object-cover"
            />
          ) : (
            <img
              src={STUDIO_IMAGES.heroCinemaStage}
              alt="Cinema camera production stage"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover animate-ken-burns"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />
          <div className="absolute bottom-4 left-4 right-4 flex items-end justify-between gap-3">
            <div>
              <span className="block font-mono text-[11px] text-amber">
                {featuredMedia ? 'Recent render preview' : 'Production stage'}
              </span>
              <strong className="block text-sm font-semibold text-white">
                {featuredFilm ? featuredFilm.name : '35mm Optical Continuity Pipeline'}
              </strong>
            </div>
            {featuredFilm && (
              <button
                className="btn-cinema-secondary text-xs min-h-[34px] px-3 bg-black/60 backdrop-blur"
                onClick={() => onOpen(featuredFilm)}
              >
                Open →
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Interactive Beginner Continuity Pipeline */}
      <section className="surface-panel p-5 md:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <span className="text-xs font-semibold text-amber">Beginner guide</span>
            <h2 className="text-lg font-bold text-white">How continuous AI filmmaking works here</h2>
          </div>
          <span className="text-xs text-zinc-400">Click any stage to inspect the hand-off</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-stretch">
          {PIPELINE_STEPS.map((step, index) => (
            <button
              key={step.num}
              type="button"
              onClick={() => setActivePipeline(index)}
              className={`rounded-xl border p-4 text-left transition-all flex flex-col justify-between gap-2 ${
                activePipeline === index
                  ? 'border-amber/50 bg-amber/10'
                  : 'border-white/10 bg-black/30 hover:border-white/20'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-amber">{step.num}</span>
                {index < PIPELINE_STEPS.length - 1 && (
                  <div className="chain-connector-line flex-1 ml-2 hidden md:block" aria-hidden="true" />
                )}
              </div>
              <div>
                <strong className="block text-sm font-semibold text-white">{step.title}</strong>
                <p className="mt-1 text-xs leading-relaxed text-zinc-300">{step.text}</p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Create New Film / Refilm Form */}
      <div id="new-film-form" className="section-header flex-wrap">
        <div>
          <span className="kicker">Step 01 · New Project</span>
          <h2>{createMode === 'refilm' ? 'Refilm an existing MP4 video (up to 10 min)' : 'Start a new film project'}</h2>
          <p>
            {createMode === 'refilm'
              ? 'No story needed—upload an MP4 film, auto-trim it into 6-second clips, and swap in your character.'
              : 'Pick anything from a single 6-second clip up to a 60-minute feature planned at full 6-second clip performance.'}
          </p>
        </div>

        <div className="segmented-tabs shrink-0" role="tablist" aria-label="Creation mode">
          <button
            type="button"
            role="tab"
            aria-selected={createMode === 'story'}
            className={`segmented-tab px-4 py-2 text-xs ${createMode === 'story' ? 'active' : ''}`}
            onClick={() => { setCreateMode('story'); setError(''); }}
          >
            Write Story / Reference
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={createMode === 'refilm'}
            className={`segmented-tab px-4 py-2 text-xs ${createMode === 'refilm' ? 'active' : ''}`}
            onClick={() => { setCreateMode('refilm'); setError(''); }}
          >
            Refilming (Upload MP4)
          </button>
        </div>
      </div>

      <form className="surface-panel p-6 space-y-5" onSubmit={create}>
        <div className="form-grid">
          <label className="field">
            <span className="field-label">Film title</span>
            <input value={name} onChange={e => setName(e.target.value)} placeholder={createMode === 'refilm' ? 'e.g. Action Scene Remake' : 'e.g. Midnight Express'} maxLength={100} />
          </label>

          {createMode === 'story' ? (
            <>
              <label className="field">
                <span className="field-label">Target runtime <small>Includes single 6s clip option</small></span>
                <select value={target} onChange={e => setTarget(Number(e.target.value))}>
                  {DURATIONS.map(item => (
                    <option key={item.value} value={item.value}>{item.label} · {item.hint}</option>
                  ))}
                </select>
              </label>

              <label className="field field-wide">
                <span className="field-label">Story premise <small>Rough ideas work — AI Director expands intent & dialogue</small></span>
                <textarea
                  value={subject}
                  onChange={e => setSubject(e.target.value)}
                  placeholder="A young man in a black-and-white checkered jacket walks down a quiet wet street at midnight..."
                  rows={3}
                  maxLength={3000}
                />
              </label>

              <label className="field field-wide">
                <span className="field-label">Reference film or YouTube link (optional) <small>Researches exact framing, lighting & mood</small></span>
                <input
                  value={referenceQuery}
                  onChange={e => setReferenceQuery(e.target.value)}
                  placeholder="e.g. https://youtu.be/... or 'Blade Runner 2049 rain street' or 'No Country for Old Men'"
                  maxLength={800}
                />
              </label>

              <div className="field field-wide">
                <label className="inline-flex items-center gap-2.5 text-xs text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prefer6s}
                    onChange={e => setPrefer6s(e.target.checked)}
                    className="accent-amber"
                  />
                  <span>
                    <strong>Max 6s clip performance</strong> — keep every clip at full 6 seconds instead of 5s for smoother continuity & fewer cuts
                  </span>
                </label>
              </div>
            </>
          ) : (
            <>
              <label className="field">
                <span className="field-label">Refilming behavior <small>Choose how your character replaces the original</small></span>
                <select value={refilmMode} onChange={e => setRefilmMode(e.target.value)}>
                  {REFILM_OPTIONS.map(opt => (
                    <option key={opt.id} value={opt.id}>{opt.label}</option>
                  ))}
                </select>
              </label>

              <label className="field field-wide">
                <span className="field-label">Upload full MP4 film (max 10 minutes / 500 MB) <small>Auto-trimmed into 6-second clips</small></span>
                <input
                  type="file"
                  accept=".mp4,video/mp4"
                  onChange={e => setRefilmFile(e.target.files?.[0] || null)}
                  className="text-xs text-zinc-300 file:mr-4 file:rounded-lg file:border-0 file:bg-amber file:px-4 file:py-2 file:text-xs file:font-semibold file:text-black hover:file:brightness-110"
                />
                {refilmFile && (
                  <span className="text-xs text-emerald-300">
                    Selected: {refilmFile.name} ({(refilmFile.size / (1024 * 1024)).toFixed(1)} MB) — ready to slice into 6s parts
                  </span>
                )}
              </label>

              {refilmMode === 'replace_main' && (
                <label className="field field-wide">
                  <span className="field-label">Who in the video should be replaced? (optional) <small>Leave blank to replace the main lead character</small></span>
                  <input
                    value={refilmTargetNote}
                    onChange={e => setRefilmTargetNote(e.target.value)}
                    placeholder="e.g. 'the main man in black coat' or 'the driver in front seat'"
                    maxLength={300}
                  />
                </label>
              )}
            </>
          )}
        </div>

        {error && <div className="alert-error" role="alert">{error}</div>}
        {statusMsg && (
          <div className="surface-elevated p-3 flex items-center gap-3 text-xs text-zinc-200">
            <span className="spinner" /> <span>{statusMsg}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/10 pt-4">
          <span className="text-xs text-zinc-400 tabular-nums">
            {createMode === 'refilm'
              ? 'Next: upload your character portrait in Cast & refs, then build the 6s Refilm queue.'
              : `${Math.ceil(Number(target) / 60)} chapter${Math.ceil(Number(target) / 60) === 1 ? '' : 's'} · ${Math.ceil(Number(target) / 6)} clip${Math.ceil(Number(target) / 6) === 1 ? '' : 's'} (${prefer6s ? '6s max performance' : 'dynamic 5–6s'})`}
          </span>
          <button className="btn-cinema-primary" disabled={busy}>
            {busy
              ? (createMode === 'refilm' ? 'Uploading & trimming 6s clips…' : 'Creating project…')
              : (createMode === 'refilm' ? 'Upload & Trim into 6s Clips' : 'Create film project')} →
          </button>
        </div>
      </form>

      {/* Film Library */}
      <div className="section-header">
        <div>
          <span className="kicker">Your Library</span>
          <h2>Saved films <span className="font-mono text-sm text-zinc-400 tabular-nums">({projects.length})</span></h2>
        </div>
      </div>

      {projects.length ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {projects.map((film, index) => {
            const stageFallbacks = [
              STUDIO_IMAGES.workflowDirectorStage,
              STUDIO_IMAGES.workflowChainStage,
              STUDIO_IMAGES.workflowMasterStage,
              STUDIO_IMAGES.workflowCastStage,
            ];
            const thumb = film.leadImageUrl || stageFallbacks[index % stageFallbacks.length];
            const previewVideo = film.latestMasterUrl || film.previewClipUrl;

            return (
              <article key={film.id} className="surface-panel overflow-hidden flex flex-col group transition-all hover:border-amber/40">
                <div className="relative h-44 bg-black overflow-hidden">
                  {previewVideo ? (
                    <video
                      src={previewVideo}
                      muted
                      loop
                      playsInline
                      preload="metadata"
                      onMouseEnter={e => e.currentTarget.play().catch(() => {})}
                      onMouseLeave={e => { e.currentTarget.pause(); e.currentTarget.currentTime = 0; }}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <img
                      src={thumb}
                      alt={film.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent pointer-events-none" />
                  <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between text-xs text-zinc-200 pointer-events-none">
                    <span className="font-mono tabular-nums">
                      {film.completedCount || 0}/{film.shotCount || 0} clips
                    </span>
                    <span className="tabular-nums">{Math.round(film.targetSeconds || 60)}s</span>
                  </div>
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div>
                    <div className="meta-line text-xs text-zinc-400">
                      <span>{new Date(film.createdAt).toLocaleDateString()}</span>
                      <span className="meta-sep">·</span>
                      <span className="tabular-nums">{film.characterCount || 0} cast</span>
                      {film.refilmSourceUrl && (
                        <>
                          <span className="meta-sep">·</span>
                          <span className="text-amber">Refilm MP4</span>
                        </>
                      )}
                    </div>
                    <h3 className="mt-1.5 text-base font-bold text-white">{film.name}</h3>
                    <p className="mt-1.5 text-xs text-zinc-400 line-clamp-2 leading-relaxed">
                      {film.subject || 'Open project to write the Director plan or upload a Refilm MP4.'}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-3">
                    <button className="btn-cinema-primary text-xs min-h-[36px] px-4" onClick={() => onOpen(film)}>
                      Open studio →
                    </button>

                    {confirmDeleteId === film.id ? (
                      <div className="flex items-center gap-1">
                        <button className="btn-danger-inline" onClick={() => deleteProject(film.id)}>Confirm</button>
                        <button className="btn-cinema-ghost text-xs" onClick={() => setConfirmDeleteId(null)}>No</button>
                      </div>
                    ) : (
                      <button className="btn-cinema-ghost text-xs text-zinc-400 hover:text-red-300" onClick={() => setConfirmDeleteId(film.id)}>
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="surface-panel p-10 text-center">
          <strong className="block text-base font-semibold">No film projects yet</strong>
          <p className="mt-2 text-sm text-zinc-400">Create your first project above to direct an original film or refilm an existing MP4 with your cast.</p>
        </div>
      )}
    </div>
  );
}