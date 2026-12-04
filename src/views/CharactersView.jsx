import React, { useEffect, useState } from 'react';

export default function CharactersView({ project }) {
  const [characters, setCharacters] = useState([]);
  const [refs, setRefs] = useState([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [file, setFile] = useState(null);
  const [refFile, setRefFile] = useState(null);
  const [refNote, setRefNote] = useState('');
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
  useEffect(() => { load().catch(err => setError(err.message)); }, [project]);

  const addCharacter = async event => {
    event.preventDefault();
    if (!project) { setError('Create or open a film project first.'); return; }
    if (!name.trim() || !description.trim() || !file) { setError('Add a name, a short identity description, and a reference image.'); return; }
    if (!file.type.startsWith('image/')) { setError('Choose an image file for the character reference.'); return; }
    if (file.size > 20 * 1024 * 1024) { setError('Choose an image smaller than 20 MB.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const form = new FormData(); form.append('file', file);
      const uploadResponse = await fetch('/api/uploads/characters', { method: 'POST', body: form });
      const upload = await uploadResponse.json();
      if (!uploadResponse.ok) throw new Error(upload.error || 'Image upload failed.');
      const response = await fetch(`/api/projects/${project.id}/characters`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), description: description.trim(), imagePath: upload.url }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save the character.');
      setName(''); setDescription(''); setFile(null); setNotice(`${result.name} is ready for the Director’s cast list.`);
      await load();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const addReference = async event => {
    event.preventDefault();
    if (!project) { setError('Open a film project first.'); return; }
    if (!refFile) { setError('Choose an image or short video reference.'); return; }
    if (!refFile.type.startsWith('image/') && !refFile.type.startsWith('video/')) { setError('Choose a supported image or video file.'); return; }
    if (refFile.size > 100 * 1024 * 1024) { setError('Choose a reference smaller than 100 MB.'); return; }
    setRefBusy(true); setError(''); setNotice('');
    try {
      const form = new FormData(); form.append('file', refFile);
      const uploadResponse = await fetch('/api/uploads/refs', { method: 'POST', body: form });
      const upload = await uploadResponse.json();
      if (!uploadResponse.ok) throw new Error(upload.error || 'Reference upload failed.');
      const kind = refFile.type.startsWith('video/') ? 'video' : 'image';
      const response = await fetch(`/api/projects/${project.id}/refs`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind, filePath: upload.url, note: refNote.trim() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save the reference.');
      setRefFile(null); setRefNote(''); setNotice(`${kind === 'video' ? 'Video' : 'Image'} reference added. It will be sent with each shot in this film.`);
      await load();
    } catch (err) { setError(err.message); }
    finally { setRefBusy(false); }
  };

  const removeCharacter = async character => {
    if (!window.confirm(`Remove ${character.name} from this film’s cast?`)) return;
    const response = await fetch(`/api/projects/${project.id}/characters/${character.id}`, { method: 'DELETE' });
    if (!response.ok) { setError('Could not remove that character.'); return; }
    setCharacters(list => list.filter(item => item.id !== character.id));
  };
  const removeRef = async ref => {
    if (!window.confirm('Remove this reference from the film?')) return;
    const response = await fetch(`/api/projects/${project.id}/refs/${ref.id}`, { method: 'DELETE' });
    if (!response.ok) { setError('Could not remove that reference.'); return; }
    setRefs(list => list.filter(item => item.id !== ref.id));
  };

  if (!project) return <div className="empty-state panel"><strong>Open a film to build its cast</strong><p>Characters and references belong to one film project.</p></div>;
  return <div className="view-stack fade-in">
    <div className="page-intro"><span className="eyebrow">STEP 02 · CAST & REFERENCES</span><h1>Give every character a clear identity.</h1><p>Use a sharp, well-lit image and concrete details that should stay the same. Film references can guide a look, place, or movement.</p></div>
    <form className="panel form-panel" onSubmit={addCharacter}>
      <div className="section-heading compact-heading"><div><h2>Add a character</h2><p>Specific details help the Director and render references agree.</p></div><span className="reference-chip">IDENTITY REFERENCE</span></div>
      <div className="form-grid"><label className="field"><span>Character name</span><input value={name} onChange={event => setName(event.target.value)} placeholder="e.g. Mara" maxLength={80} /></label><label className="field"><span>Reference image</span><input type="file" accept="image/*" onChange={event => setFile(event.target.files?.[0] || null)} /><small>{file ? `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB` : 'PNG or JPG, up to 20 MB'}</small></label><label className="field field-wide"><span>Identity details</span><textarea value={description} onChange={event => setDescription(event.target.value)} placeholder="Age range, face shape, hair, skin tone, wardrobe, distinctive details. Keep it visual and concrete." rows={3} maxLength={1500} /></label></div>
      <div className="form-footer"><span>Use one consistent, front-facing image per character.</span><button className="button-primary" disabled={busy}>{busy ? 'Saving character…' : 'Add to cast'} <span>→</span></button></div>
    </form>

    <form className="panel form-panel" onSubmit={addReference}>
      <div className="section-heading compact-heading"><div><h2>Add a film reference</h2><p>Attach a visual mood, location, or motion reference to shots in this film.</p></div><span className="reference-chip">IMAGE OR VIDEO</span></div>
      <div className="form-grid"><label className="field"><span>Reference file</span><input type="file" accept="image/*,video/*" onChange={event => setRefFile(event.target.files?.[0] || null)} /><small>{refFile ? `${refFile.name} · ${(refFile.size / 1024 / 1024).toFixed(1)} MB` : 'Image or video, up to 100 MB'}</small></label><label className="field"><span>What should this reference guide?</span><input value={refNote} onChange={event => setRefNote(event.target.value)} placeholder="e.g. rainy station lighting and muted blue palette" maxLength={500} /></label></div>
      <div className="form-footer"><span>Keep references focused so the model can follow them.</span><button className="button-secondary" disabled={refBusy}>{refBusy ? 'Uploading…' : 'Add film reference'} <span>＋</span></button></div>
    </form>
    {error && <div className="inline-error" role="alert">{error}</div>}{notice && <div className="inline-success" role="status">{notice}</div>}

    <div className="section-heading"><div><span className="eyebrow">CAST LIST</span><h2>{characters.length} saved character{characters.length === 1 ? '' : 's'}</h2></div></div>
    {characters.length ? <div className="cast-grid">{characters.map(character => <article key={character.id} className="cast-card panel"><div className="cast-image-wrap">{character.imagePath ? <img src={character.imagePath} alt={`${character.name} reference`} /> : <div className="cast-placeholder">{character.name?.slice(0, 1)?.toUpperCase() || '?'}</div>}<span className="image-badge">IDENTITY IMAGE</span></div><div className="cast-card-body"><div className="cast-name-row"><h3>{character.name}</h3><button className="small-danger" onClick={() => removeCharacter(character)}>Remove</button></div><p>{character.description}</p></div></article>)}</div> : <div className="empty-state panel"><span className="empty-icon">◉</span><strong>Your cast starts here</strong><p>Add a character before directing so the shot plan can identify who appears in each clip.</p></div>}

    <div className="section-heading"><div><span className="eyebrow">FILM REFERENCE LIBRARY</span><h2>{refs.length} saved reference{refs.length === 1 ? '' : 's'}</h2></div></div>
    {refs.length ? <div className="reference-grid">{refs.map(ref => <article key={ref.id} className="reference-card panel">{ref.kind === 'video' ? <video src={ref.filePath} controls preload="metadata" /> : <img src={ref.filePath} alt={ref.note || 'Film reference'} />}<div><div className="reference-card-top"><span>{ref.kind === 'video' ? 'VIDEO REFERENCE' : 'IMAGE REFERENCE'}</span><button className="small-danger" onClick={() => removeRef(ref)}>Remove</button></div><p>{ref.note || 'No note added'}</p></div></article>)}</div> : <div className="empty-state compact-empty panel"><strong>No film references yet</strong><p>Add an image or video above to help guide the visual style or motion.</p></div>}
  </div>;
}