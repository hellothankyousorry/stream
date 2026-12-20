import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery } from '../lib/hooks';
import './note-history.css';

export function NoteHistory({
  nodeId,
  onClose,
  onRestore,
}: {
  nodeId: string;
  onClose: () => void;
  onRestore: (text: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const [opId, setOpId] = useState('');
  const history = useQuery((store) => store.listNoteHistory(nodeId), [nodeId]);
  const restore = useMutation((store, versionId: string) =>
    store.restoreNoteBody(nodeId, versionId),
  );
  const versions = history.data ?? [];
  const selected = versions.find((version) => version.opId === opId);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const restoreSelected = async () => {
    if (!selected || !window.confirm(t('notes.historyConfirm'))) return;
    const text = await restore(selected.opId);
    if (text !== undefined) onRestore(text);
  };

  return (
    <dialog
      ref={ref}
      className="note-history"
      aria-label={t('notes.history')}
      onCancel={(event) => {
        event.preventDefault();
        if (!restore.pending) onClose();
      }}
    >
      <h2>{t('notes.history')}</h2>
      <p>{t('notes.historyDescription')}</p>
      {history.error && <p role="alert">{t('notes.historyLoadFailed')}</p>}
      {!history.loading && !history.error && versions.length === 0 && (
        <p>{t('notes.historyEmpty')}</p>
      )}
      {versions.length > 0 && (
        <>
          <label htmlFor="note-history-version">{t('notes.historyVersion')}</label>
          <select
            id="note-history-version"
            value={opId}
            disabled={restore.pending}
            onChange={(event) => setOpId(event.target.value)}
          >
            <option value="">{t('notes.historyChoose')}</option>
            {versions.map((version) => (
              <option key={version.opId} value={version.opId}>
                {new Date(version.savedAt).toLocaleString(i18n.language)} ·{' '}
                {version.deviceId.slice(0, 8)} ·{' '}
                {version.text.slice(0, 40) || t('notes.historyBlank')}
              </option>
            ))}
          </select>
          {selected && (
            <textarea readOnly aria-label={t('notes.historyPreview')} value={selected.text} />
          )}
        </>
      )}
      {restore.error && <p role="alert">{t('notes.historyRestoreFailed')}</p>}
      <div className="note-history__actions">
        <button className="btn" disabled={restore.pending} type="button" onClick={onClose}>
          {t('notes.historyClose')}
        </button>
        <button
          className="btn"
          disabled={!selected || restore.pending || history.loading}
          type="button"
          onClick={() => void restoreSelected()}
        >
          {t('notes.historyRestore')}
        </button>
      </div>
    </dialog>
  );
}
