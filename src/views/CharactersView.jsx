import React, { useEffect, useState } from 'react';

export default function CharactersView({ project, onNavigate }) {
  const [characters, setCharacters] = useState([]);
  const [refs, setRefs] = useState([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [file, setFile] = useState(null);
  const [refFile, setRefFile] = useState(null);
  const [refNote, setRefNote] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [confirmRemoveChar, setConfirmRemoveChar] = useState(null);
  const [confirmRemoveRef, setConfirmRemoveRef] = useState(null);
  const [busy, setBusy] = useState(false);
  const [refBusy, setRefBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async () => {
    if (!project) return;
    const response = await fetch(`/api/projects/${project.id}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load cast and references.');
    setCharacters(data.characters || []);
    setRefs(data.refs || []);
  };

  useEffect(() => {
    load().catch(err => setError(err.message));
  }, [project?.id]);

  const addCharacter = async event => {
    event.preventDefault();
    if (!project) { setError('Create or open a film project first.'); return; }
    if (!name.trim() || !file) { setError('Add a character name and upload a reference portrait image.'); return; }
    if (!file.type.startsWith('image/')) { setError('Choose an image file for the character portrait.'); return; }
    if (file.size > 20 * 1024 * 1024) { setError('Choose an image smaller than 20 MB.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const form = new FormData();
      form.append('file', file);
      const uploadResponse = await fetch('/api/uploads/characters', { method: 'POST', body: form });
      const upload = await uploadResponse.json();
      if (!uploadResponse.ok) throw new Error(upload.error || 'Image upload failed.');
      const response = await fetch(`/api/projects/${project.id}/characters`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), description: description.trim(), imagePath: upload.url }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save the character.');
      setName(''); setDescription(''); setFile(null);
      setNotice(`${result.name} saved. Every sequential render shot will now attach this portrait.`);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const saveEditCharacter = async (cid) => {
    if (!editName.trim()) { setError('Character name cannot be empty.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(`/api/projects/${project.id}/characters/${cid}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: editName.trim(), description: editDesc.trim() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not update character.');
      setEditingId(null);
      setNotice(`Updated ${result.name} identity details.`);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const addReference = async event => {
    event.preventDefault();
    if (!project) { setError('Open a film project first.'); return; }
    if (!refFile) { setError('Choose an image or short video reference.'); return; }
    if (!refFile.type.startsWith('image/') && !refFile.type.startsWith('video/')) { setError('Choose a supported image or video file.'); return; }
    if (refFile.size > 100 * 1024 * 1024) { setError('Choose a reference smaller than 100 MB.'); return; }
    setRefBusy(true); setError(''); setNotice('');
    try {
      const form = new FormData();
      form.append('file', refFile);
      const uploadResponse = await fetch('/api/uploads/refs', { method: 'POST', body: form });
      const upload = await uploadResponse.json();
      if (!uploadResponse.ok) throw new Error(upload.error || 'Reference upload failed.');
      const kind = refFile.type.startsWith('video/') ? 'video' : 'image';
      const response = await fetch(`/api/projects/${project.id}/refs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind, filePath: upload.url, note: refNote.trim() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save the reference.');
      setRefFile(null); setRefNote('');
      setNotice(`${kind === 'video' ? 'Video' : 'Image'} reference added. Seedance will receive it alongside your cast.`);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setRefBusy(false);
    }
  };

  const removeCharacter = async cid => {
    const response = await fetch(`/api/projects/${project.id}/characters/${cid}`, { method: 'DELETE' });
    if (!response.ok) { setError('Could not remove that character.'); return; }
    setConfirmRemoveChar(null);
    setCharacters(list => list.filter(item => item.id !== cid));
  };

  const removeRef = async rid => {
    const response = await fetch(`/api/projects/${project.id}/refs/${rid}`, { method: 'DELETE' });
    if (!response.ok) { setError('Could not remove that reference.'); return; }
    setConfirmRemoveRef(null);
    setRefs(list => list.filter(item => item.id !== rid));
  };

  if (!project) {
    return (
      <div className="surface-panel p-10 text-center">
        <strong className="block text-base font-semibold">Open a film to build its cast</strong>
        <p className="mt-2 text-sm text-zinc-400">Characters and visual references belong to a specific film project.</p>
      </div>
    );
  }

  return (
    <div className="view-stack fade-in">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="page-intro">
          <span className="kicker">Step 02 · Cast & Reference Lock</span>
          <h1>Lock in who appears in every shot.</h1>
          <p>
            Upload a sharp, un-airbrushed portrait for each character. During rendering, Cinema Engine automatically normalizes and attaches these portraits to Seedance 2.0 so faces and outfits stay consistent.
          </p>
        </div>
        {characters.length > 0 && onNavigate && (
          <button className="btn-cinema-primary" onClick={() => onNavigate('director')}>
            Next: Plan shots with Director →
          </button>
        )}
      </div>

      {error && <div className="alert-error" role="alert">{error}</div>}
      {notice && <div className="alert-success" role="status">{notice}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form className="surface-panel p-6 space-y-5" onSubmit={addCharacter}>
          <div className="section-header">
            <div>
              <h2>Add a character portrait</h2>
              <p>Use natural lighting with visible skin detail—avoid overly smooth AI portraits.</p>
            </div>
          </div>

          <div className="space-y-4">
            <label className="field">
              <span className="field-label">Character name</span>
              <input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Medrayan" maxLength={80} />
            </label>

            <label className="field">
              <span className="field-label">Portrait image <small>PNG or JPG up to 20 MB</small></span>
              <input type="file" accept="image/*" onChange={e => setFile(e.target.files?.[0] || null)} />
              {file && <span className="field-hint tabular-nums">{file.name} · {(file.size / 1024 / 1024).toFixed(1)} MB</span>}
            </label>

            <label className="field">
              <span className="field-label">Physical & wardrobe description <small>Helps Seedance anchor details</small></span>
              <textarea
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="e.g. Mid-20s man, messy dark hair, black-and-white checkered flannel jacket over charcoal hoodie, dark jeans, realistic skin texture."
                rows={3}
                maxLength={1500}
              />
            </label>
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-white/10 pt-4">
            <span className="text-xs text-zinc-400">Uploaded images are auto-optimized with Sharp before sending to Seedance.</span>
            <button className="btn-cinema-primary" disabled={busy}>{busy ? 'Saving…' : 'Add to cast'} →</button>
          </div>
        </form>

        <form className="surface-panel p-6 space-y-5" onSubmit={addReference}>
          <div className="section-header">
            <div>
              <h2>Add a look or motion reference</h2>
              <p>Optional image or short video guiding location, lighting mood, or camera movement.</p>
            </div>
          </div>

          <div className="space-y-4">
            <label className="field">
              <span className="field-label">Reference image or video <small>Up to 100 MB</small></span>
              <input type="file" accept="image/*,video/*" onChange={e => setRefFile(e.target.files?.[0] || null)} />
              {refFile && <span className="field-hint tabular-nums">{refFile.name} · {(refFile.size / 1024 / 1024).toFixed(1)} MB</span>}
            </label>

            <label className="field">
              <span className="field-label">What should Seedance take from this reference?</span>
              <input
                value={refNote}
                onChange={e => setRefNote(e.target.value)}
                placeholder="e.g. wet suburban street lighting and sodium streetlight palette"
                maxLength={500}
              />
            </label>
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-white/10 pt-4">
            <span className="text-xs text-zinc-400">Sent alongside your character portraits on each shot.</span>
            <button className="btn-cinema-secondary" disabled={refBusy}>{refBusy ? 'Uploading…' : 'Add reference'} +</button>
          </div>
        </form>
      </div>

      <div className="section-header">
        <div>
          <span className="kicker">Saved cast bible</span>
          <h2>{characters.length} character{characters.length === 1 ? '' : 's'} ready for Seedance</h2>
        </div>
      </div>

      {characters.length ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {characters.map(character => (
            <article key={character.id} className="surface-panel overflow-hidden flex flex-col">
              <div className="relative h-56 bg-black">
                {character.imagePath ? (
                  <img src={character.imagePath} alt={`${character.name} portrait`} referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                ) : (
                  <div className="grid place-items-center h-full text-3xl font-bold text-zinc-500">
                    {character.name?.slice(0, 1)?.toUpperCase() || '?'}
                  </div>
                )}
              </div>

              <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                {editingId === character.id ? (
                  <div className="space-y-3">
                    <label className="field">
                      <span className="field-label text-xs">Name</span>
                      <input value={editName} onChange={e => setEditName(e.target.value)} maxLength={80} />
                    </label>
                    <label className="field">
                      <span className="field-label text-xs">Identity & wardrobe details</span>
                      <textarea value={editDesc} onChange={e => setEditDesc(e.target.value)} rows={3} maxLength={1500} placeholder="Add hair, face, wardrobe details..." />
                    </label>
                    <div className="flex items-center gap-2">
                      <button className="btn-cinema-primary text-xs" onClick={() => saveEditCharacter(character.id)} disabled={busy}>Save</button>
                      <button className="btn-cinema-ghost text-xs" onClick={() => setEditingId(null)}>Cancel</button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-base font-bold text-white">{character.name}</h3>
                        <span className="text-xs text-zinc-400">Portrait locked</span>
                      </div>
                      <p className="mt-2 text-sm text-zinc-300 leading-relaxed">
                        {character.description || 'No description added yet — click Edit details to specify wardrobe & facial traits for stronger consistency.'}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-3">
                      <button
                        className="btn-cinema-secondary text-xs min-h-[34px] px-3"
                        onClick={() => { setEditingId(character.id); setEditName(character.name); setEditDesc(character.description || ''); }}
                      >
                        Edit details
                      </button>
                      {confirmRemoveChar === character.id ? (
                        <div className="flex items-center gap-2">
                          <button className="btn-danger-inline" onClick={() => removeCharacter(character.id)}>Confirm</button>
                          <button className="btn-cinema-ghost text-xs" onClick={() => setConfirmRemoveChar(null)}>Cancel</button>
                        </div>
                      ) : (
                        <button className="btn-cinema-ghost text-xs text-red-300" onClick={() => setConfirmRemoveChar(character.id)}>Remove</button>
                      )}
                    </div>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="surface-panel p-8 text-center">
          <strong className="block text-base font-semibold">No cast portraits yet</strong>
          <p className="mt-2 text-sm text-zinc-400">Add at least one character above so Seedance locks their appearance across every clip.</p>
        </div>
      )}

      <div className="section-header">
        <div>
          <span className="kicker">Film reference library</span>
          <h2>{refs.length} mood or motion reference{refs.length === 1 ? '' : 's'}</h2>
        </div>
      </div>

      {refs.length ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {refs.map(ref => (
            <article key={ref.id} className="surface-panel overflow-hidden flex flex-col">
              <div className="h-44 bg-black">
                {ref.kind === 'video' ? (
                  <video src={ref.filePath} controls preload="metadata" className="h-full w-full object-cover" />
                ) : (
                  <img src={ref.filePath} alt={ref.note || 'Film reference'} referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                )}
              </div>
              <div className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="block text-xs font-semibold text-amber">{ref.kind === 'video' ? 'Video reference' : 'Image reference'}</span>
                  <p className="mt-1 truncate text-xs text-zinc-300">{ref.note || 'No note added'}</p>
                </div>
                {confirmRemoveRef === ref.id ? (
                  <div className="flex items-center gap-1 shrink-0">
                    <button className="btn-danger-inline" onClick={() => removeRef(ref.id)}>Delete</button>
                    <button className="btn-cinema-ghost text-xs" onClick={() => setConfirmRemoveRef(null)}>No</button>
                  </div>
                ) : (
                  <button className="btn-cinema-ghost text-xs text-red-300 shrink-0" onClick={() => setConfirmRemoveRef(ref.id)}>Remove</button>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="surface-panel p-6 text-center text-sm text-zinc-400">
          No extra mood or motion references added yet.
        </div>
      )}
    </div>
  );
}