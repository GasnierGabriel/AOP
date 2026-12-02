import { useRef, useState } from 'react';
import api, { errorMessage } from '../api';
import { useConfirm } from './ConfirmProvider';
import Avatar from './Avatar';

const MAX_BYTES = 15 * 1024 * 1024;

/**
 * Photo de profil modifiable : choisir une image (recadrée en carré par le serveur, sans métadonnées) ou la retirer.
 * onChange(avatarUrl | null) après chaque modification réussie.
 */
export default function AvatarEditor({ url, name, onChange }) {
  const inputRef = useRef(null);
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  const upload = async (file) => {
    if (!file) return;
    setError('');
    setStatus('');
    if (file.size > MAX_BYTES) {
      setError('Image trop lourde (15 Mo au plus).');
      return;
    }
    setBusy(true);
    try {
      const res = await api.post('/annuaire/profile/avatar', file, {
        headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name || '') },
      });
      onChange(res.data.avatarUrl);
      setStatus('Photo enregistrée.');
    } catch (err) {
      setError(errorMessage(err, "Impossible d'enregistrer la photo"));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const remove = async () => {
    const ok = await confirm('Tes initiales s’afficheront à la place.', { title: 'Retirer ta photo', confirmLabel: 'Retirer' });
    if (!ok) return;
    setBusy(true);
    setError('');
    try {
      await api.delete('/annuaire/profile/avatar');
      onChange(null);
      setStatus('Photo retirée.');
    } catch (err) {
      setError(errorMessage(err, 'Impossible de retirer la photo'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="avatar-editor">
      <Avatar url={url} name={name} className="avatar avatar-lg" />
      <div className="avatar-editor-actions">
        <input
          ref={inputRef}
          type="file"
          accept="image/*,.heic,.heif"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => upload(e.target.files?.[0])}
        />
        <button type="button" className="btn btn-outline btn-sm" onClick={() => inputRef.current?.click()} disabled={busy} aria-busy={busy}>
          {busy ? 'Envoi…' : url ? 'Changer la photo' : 'Ajouter une photo'}
        </button>
        {url && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={remove} disabled={busy}>
            Retirer
          </button>
        )}
      </div>
      <p className="avatar-editor-status small" role="status">
        {error ? <span className="avatar-editor-error">{error}</span> : status}
      </p>
    </div>
  );
}
