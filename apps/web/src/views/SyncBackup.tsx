/**
 * Backup and restore, on the page that owns "my data lives here".
 *
 * Deliberately small: two buttons and one confirmation. The interesting work is
 * in `lib/backup.ts`, and the point of this file is to make the user see what
 * they are about to do — how big the file is, what it contains, and that
 * restoring replaces the current data.
 */
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/hooks';
import {
  BackupError,
  backupFileName,
  buildBackup,
  inspectBackup,
  runRestore,
  type BackupManifest,
} from '../lib/backup';
import { indexedDbGuard } from '../lib/restore-guard';
import { resolvePlatform } from '../platform';

type Busy = 'backup' | 'restore' | null;

interface PendingRestore {
  bytes: Uint8Array;
  manifest: BackupManifest;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(at: number): string {
  if (!at) return '—';
  return new Date(at).toLocaleString();
}

export function SyncBackup({ enrolled }: { enrolled: boolean }) {
  const { t } = useTranslation();
  const { store } = useStore();
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [pending, setPending] = useState<PendingRestore | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const describeError = (error: unknown): string => {
    if (error instanceof BackupError)
      return t(`backup.errors.${error.code}`, { defaultValue: error.message });
    return error instanceof Error ? error.message : String(error);
  };

  const onBackup = async () => {
    setBusy('backup');
    setNotice(null);
    try {
      const platform = await resolvePlatform();
      const { bytes, manifest } = await buildBackup({ store, platform });
      const name = backupFileName();
      const where = await platform.saveBackup(bytes, name);
      // `null` means the user cancelled the save dialog. That is not a failure,
      // and saying "backup failed" would be a lie.
      if (where === null) return;
      setNotice({
        tone: 'ok',
        text: t('backup.saved', {
          name: where,
          size: formatBytes(bytes.length),
          attachments: manifest.attachments,
        }),
      });
      if (manifest.missingAttachments > 0) {
        setNotice({
          tone: 'error',
          text: t('backup.savedPartial', {
            count: manifest.missingAttachments,
            size: formatBytes(bytes.length),
          }),
        });
      }
    } catch (error) {
      setNotice({ tone: 'error', text: describeError(error) });
    } finally {
      setBusy(null);
    }
  };

  const onPickFile = async (file: File | null) => {
    if (!file) return;
    setBusy('restore');
    setNotice(null);
    setPending(null);
    try {
      const platform = await resolvePlatform();
      const bytes = new Uint8Array(await file.arrayBuffer());
      const inspected = await inspectBackup(bytes, { platform });
      setPending({ bytes, manifest: inspected.manifest });
    } catch (error) {
      setNotice({ tone: 'error', text: describeError(error) });
    } finally {
      setBusy(null);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const onConfirmRestore = async () => {
    if (!pending) return;
    setBusy('restore');
    setNotice(null);
    try {
      const platform = await resolvePlatform();
      const result = await runRestore({
        store,
        platform,
        guard: indexedDbGuard,
        bytes: pending.bytes,
        reload: () => window.location.reload(),
      });
      setPending(null);
      setNotice({
        tone: 'ok',
        text: t('backup.restored', { spaces: result.spaces, notes: result.notes }),
      });
    } catch (error) {
      setPending(null);
      setNotice({ tone: 'error', text: describeError(error) });
      setBusy(null);
    }
  };

  return (
    <section className="panel" data-testid="backup-panel">
      <div className="panel__head">
        <h2>{t('backup.title')}</h2>
        <p className="muted">{t('backup.lede')}</p>
      </div>

      <div className="backup__actions">
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => void onBackup()}
          disabled={busy !== null}
          data-testid="backup-create"
        >
          {busy === 'backup' ? t('backup.creating') : t('backup.create')}
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => fileInput.current?.click()}
          disabled={busy !== null}
          data-testid="backup-restore"
        >
          {t('backup.restore')}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".sqlite,application/vnd.sqlite3,application/octet-stream"
          hidden
          data-testid="backup-file"
          onChange={(event) => void onPickFile(event.target.files?.[0] ?? null)}
        />
      </div>

      <p className="hint">{t('backup.plaintext')}</p>

      {notice && (
        <p
          className={notice.tone === 'error' ? 'backup__notice is-error' : 'backup__notice'}
          role="status"
          data-testid="backup-notice"
        >
          {notice.text}
        </p>
      )}

      {pending && (
        <div className="backup__confirm" data-testid="backup-confirm">
          <h3>{t('backup.confirmTitle')}</h3>
          <dl className="facts">
            <dt>{t('backup.madeAt')}</dt>
            <dd>{formatTime(pending.manifest.createdAt)}</dd>
            <dt>{t('backup.contains')}</dt>
            <dd>
              {t('backup.counts', {
                spaces: pending.manifest.counts.spaces ?? 0,
                notes: pending.manifest.counts.notes ?? 0,
                attachments: pending.manifest.attachments,
              })}
            </dd>
          </dl>
          <p>{t('backup.confirmBody')}</p>
          {enrolled && <p className="backup__warning">{t('backup.confirmSync')}</p>}
          <div className="backup__actions">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void onConfirmRestore()}
              disabled={busy !== null}
              data-testid="backup-confirm-apply"
            >
              {t('backup.confirmApply')}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setPending(null)}
              disabled={busy !== null}
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
