import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/hooks.js';
import { resolvePlatform } from '../platform/index.js';
import { buildLibraryExport, libraryExportFileName } from '../lib/library-export.js';

export function LibraryExport() {
  const { t } = useTranslation();
  const { store } = useStore();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{
    key: string;
    values?: Record<string, number>;
    warning: boolean;
  } | null>(null);

  const onExport = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const platform = await resolvePlatform();
      const { bytes, counts } = await buildLibraryExport(store, platform);
      const destination = await platform.saveFile(
        bytes,
        libraryExportFileName(),
        'application/zip',
      );
      if (destination === null) return;
      setNotice({
        key: counts.missingAttachments ? 'libraryExport.partial' : 'libraryExport.saved',
        values: { ...counts },
        warning: counts.missingAttachments > 0,
      });
    } catch {
      setNotice({ key: 'libraryExport.failed', warning: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" data-testid="library-export-panel">
      <div className="panel__head">
        <h3>{t('libraryExport.title')}</h3>
        <p className="muted">{t('libraryExport.description')}</p>
      </div>
      <div className="backup__actions">
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy}
          onClick={() => void onExport()}
          data-testid="library-export-create"
        >
          {t(busy ? 'libraryExport.creating' : 'libraryExport.create')}
        </button>
      </div>
      <p className="hint">{t('libraryExport.plaintext')}</p>
      {notice && (
        <p
          className={notice.warning ? 'backup__notice is-error' : 'backup__notice'}
          data-testid="library-export-notice"
          role="status"
        >
          {t(notice.key, notice.values ?? {})}
        </p>
      )}
    </section>
  );
}
