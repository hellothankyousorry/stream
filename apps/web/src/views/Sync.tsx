import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { i18n } from '../i18n';
import type { SyncFailure, SyncState } from '../lib/sync';
import type { SyncMessage } from '../i18n/sync-ui.js';
import { useStore, useSyncState } from '../lib/hooks';
import { describeError, getSyncController } from '../lib/sync';
import { CheckIcon, CopyIcon, KeyIcon, ShieldIcon, SyncIcon, TrashIcon } from '../components/icons';

function shortId(id: string): string {
  return id.length <= 12 ? id : `${id.slice(0, 6)}…${id.slice(-4)}`;
}

function clock(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(i18n.language, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function day(timestamp: number): string {
  const diff = Date.now() - timestamp;
  if (diff < 60_000) return i18n.t('sync.justNow');
  if (diff < 3_600_000) return i18n.t('sync.minutesAgo', { count: Math.round(diff / 60_000) });
  if (diff < 86_400_000) return i18n.t('sync.hoursAgo', { count: Math.round(diff / 3_600_000) });
  return new Date(timestamp).toLocaleDateString(i18n.language);
}

const PLATFORM_LABEL: Record<string, string> = {
  web: 'sync.platformWeb',
  desktop: 'sync.platformDesktop',
  mobile: 'sync.platformMobile',
};

/* ------------------------------------------------------------------ shared */

function StatusDot({ tone }: { tone: 'ok' | 'warn' | 'idle' }) {
  return <span className={`dot dot--${tone === 'idle' ? 'idle' : tone}`} aria-hidden />;
}

function syncText(message: SyncMessage | string): string {
  return typeof message === 'string'
    ? message
    : i18n.t('sync.' + message.key, message.values ?? {});
}

function FlowError({ error }: { error: SyncFailure }) {
  return (
    <div className="error" role="alert">
      <strong>{syncText(error.title)}</strong>
      <p>{syncText(error.detail)}</p>
      {error.action && <p>{syncText(error.action)}</p>}
    </div>
  );
}

function Notice({ state }: { state: SyncState }) {
  if (state.error) {
    return (
      <div className="callout callout--danger" role="alert" data-testid="sync-error">
        <strong>{syncText(state.error.title)}</strong>
        <p>{syncText(state.error.detail)}</p>
        {state.error.action && <p className="callout__action">{syncText(state.error.action)}</p>}
      </div>
    );
  }
  if (state.notice) {
    return (
      <div className="callout callout--ok" data-testid="sync-notice">
        <CheckIcon size={15} />
        <span>{syncText(state.notice)}</span>
      </div>
    );
  }
  return null;
}

/* ------------------------------------------------------------- onboarding */

type Mode = 'create' | 'join' | 'restore' | null;

function ChoiceCard(props: {
  title: string;
  body: string;
  hint: string;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button type="button" className="choice" onClick={props.onClick} data-testid={props.testId}>
      <span className="choice__title">{props.title}</span>
      <span className="choice__body">{props.body}</span>
      <span className="choice__hint">{props.hint}</span>
    </button>
  );
}

/**
 * The 24 words, shown exactly once.
 *
 * Design constraints that are not negotiable:
 *  - never written to storage, never logged, cleared when this unmounts;
 *  - the user must prove they wrote it down before anything is created;
 *  - the consequences of losing it are stated in the same view, not in a doc.
 */
function PhraseSheet(props: {
  words: string[];
  onCancel: () => void;
  onConfirmed: () => void;
  busy: boolean;
}) {
  const [step, setStep] = useState<'show' | 'confirm'>('show');
  const [answers, setAnswers] = useState<string[]>(['', '', '']);
  const [copied, setCopied] = useState(false);
  // 1-based positions the user must reproduce; fixed so the check is deterministic.
  const positions = [4, 12, 20];
  const [wrong, setWrong] = useState(false);

  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(props.words.join(' '));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const check = () => {
    const ok = positions.every(
      (position, index) =>
        (answers[index] ?? '').trim().toLowerCase() ===
        (props.words[position - 1] ?? '').toLowerCase(),
    );
    if (!ok) {
      setWrong(true);
      return;
    }
    setWrong(false);
    props.onConfirmed();
  };

  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={i18n.t('sync.phrase')}>
      <div className="sheet__panel">
        <header className="sheet__header">
          <div>
            <p className="eyebrow">{i18n.t('sync.step', { step: step === 'show' ? 1 : 2 })}</p>
            <h2>{step === 'show' ? i18n.t('sync.writeWords') : i18n.t('sync.confirmWords')}</h2>
          </div>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={props.onCancel}
            disabled={props.busy}
          >
            {i18n.t('sync.cancel')}
          </button>
        </header>

        {step === 'show' ? (
          <>
            <p className="sheet__lede">
              {i18n.t('sync.phraseIntro')}
              <strong>{i18n.t('sync.accountKey')}</strong>
              {i18n.t('sync.phraseIntroTail')}
              <strong>{i18n.t('sync.once')}</strong>
              {i18n.t('sync.notStored')}
            </p>

            <ol className="phrase" data-testid="recovery-phrase">
              {props.words.map((word, index) => (
                <li key={`${index}-${word}`} className="phrase__word">
                  <span className="phrase__index">{index + 1}</span>
                  <span className="phrase__text">{word}</span>
                </li>
              ))}
            </ol>

            <div className="callout callout--warn">
              <ShieldIcon size={16} />
              <div>
                <p>{i18n.t('sync.phraseStorage')}</p>
                <p>
                  {i18n.t('sync.lossPrefix')}
                  <strong>{i18n.t('sync.unrecoverable')}</strong>
                  {i18n.t('sync.lossTail')}
                </p>
              </div>
            </div>

            <footer className="sheet__footer">
              <button type="button" className="btn btn--ghost" onClick={copy}>
                <CopyIcon size={15} />
                {copied ? i18n.t('sync.copied') : i18n.t('sync.copy')}
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => setStep('confirm')}
                data-testid="phrase-continue"
              >
                {i18n.t('sync.continuePhrase')}
              </button>
            </footer>
          </>
        ) : (
          <>
            <p className="sheet__lede">
              {i18n.t('sync.fillWords', { positions: positions.join('、') })}
            </p>
            <div className="phrase-confirm">
              {positions.map((position, index) => (
                <label key={position} className="field">
                  <span>{i18n.t('sync.wordAt', { position })}</span>
                  <input
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    value={answers[index] ?? ''}
                    onChange={(event) => {
                      const next = [...answers];
                      next[index] = event.target.value;
                      setAnswers(next);
                    }}
                    data-testid={`phrase-word-${position}`}
                  />
                </label>
              ))}
            </div>
            {wrong && <p className="error">{i18n.t('sync.wrongWords')}</p>}
            <footer className="sheet__footer">
              <button type="button" className="btn btn--ghost" onClick={() => setStep('show')}>
                {i18n.t('sync.goBack')}
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={check}
                disabled={props.busy}
                data-testid="phrase-confirm"
              >
                {props.busy ? i18n.t('sync.creating') : i18n.t('sync.finish')}
              </button>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}

function CreateAccountFlow({ onDone }: { onDone: () => void }) {
  const controller = getSyncController();
  const state = useSyncState();
  const [userName, setUserName] = useState('');
  const [phrase, setPhrase] = useState<string[] | null>(null);
  const [challenge, setChallenge] = useState<{ challengeId: string; response: unknown } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SyncFailure | null>(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await controller.beginCreateAccount(userName);
      setChallenge(result);
      const created = await controller.createPhrase();
      setPhrase(created.words);
    } catch (cause) {
      setError(describeError(cause, controller.getSnapshot().endpoint));
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    if (!challenge || !phrase) return;
    setBusy(true);
    try {
      await controller.createAccount({
        userName,
        challengeId: challenge.challengeId,
        response: challenge.response,
        recoveryPhrase: phrase.join(' '),
      });
      setPhrase(null);
      setChallenge(null);
      onDone();
    } catch {
      // The controller already turned this into an actionable message.
    } finally {
      setBusy(false);
    }
  };

  if (phrase) {
    return (
      <PhraseSheet
        words={phrase}
        busy={busy || state.busy === 'creating'}
        onCancel={() => {
          setPhrase(null);
          setChallenge(null);
        }}
        onConfirmed={() => void finish()}
      />
    );
  }

  return (
    <div className="panel">
      <h2 className="panel__title">{i18n.t('sync.createAccount')}</h2>
      <p className="hint">
        {i18n.t('sync.passkeyIntro')}
        <strong>{i18n.t('sync.notEncryption')}</strong>
        {i18n.t('sync.passkeyTail')}
      </p>
      <label className="field field--block">
        <span>{i18n.t('sync.accountName')}</span>
        <input
          type="text"
          value={userName}
          placeholder={i18n.t('sync.nameExample')}
          onChange={(event) => setUserName(event.target.value)}
          data-testid="account-name"
        />
      </label>
      <p className="hint">{i18n.t('sync.accountHint')}</p>
      {error && <FlowError error={error} />}
      <div className="flow__actions">
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || userName.trim().length < 3}
          onClick={() => void start()}
          data-testid="create-account"
        >
          {busy ? i18n.t('sync.waitingPasskey') : i18n.t('sync.createWithPasskey')}
        </button>
      </div>
    </div>
  );
}

function JoinFlow() {
  const controller = getSyncController();
  const state = useSyncState();
  const [code, setCode] = useState<{ code: string; expiresAt: number } | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<SyncFailure | null>(null);
  const started = useRef(false);

  const generate = async () => {
    setError(null);
    try {
      setCode(await controller.createJoinCode());
    } catch (cause) {
      setError(describeError(cause, controller.getSnapshot().endpoint));
    }
  };

  const wait = async () => {
    if (!code || waiting) return;
    setWaiting(true);
    started.current = true;
    try {
      await controller.waitForApproval(code.code);
    } catch {
      // Controller surfaces it.
    } finally {
      setWaiting(false);
    }
  };

  return (
    <div className="panel">
      <h2 className="panel__title">{i18n.t('sync.joinAccount')}</h2>
      <p className="hint">
        {i18n.t('sync.joinIntro')}
        <strong>{i18n.t('sync.historyKeys')}</strong>
        {i18n.t('sync.joinTail')}
      </p>
      {!code ? (
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => void generate()}
          data-testid="create-join-code"
        >
          {i18n.t('sync.generateCode')}
        </button>
      ) : (
        <>
          <div className="code-display" data-testid="join-code">
            {code.code}
          </div>
          <p className="hint">{i18n.t('sync.codeExpiry')}</p>
          {waiting ? (
            <p className="hint" data-testid="join-waiting">
              {i18n.t('sync.waitingApproval')}
            </p>
          ) : (
            <div className="flow__actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void wait()}
                data-testid="join-wait"
              >
                {i18n.t('sync.approvedContinue')}
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => void generate()}>
                {i18n.t('sync.newCode')}
              </button>
            </div>
          )}
        </>
      )}
      {error && <FlowError error={error} />}
      {state.busy === 'joining' && <p className="hint">{i18n.t('sync.receivingKeys')}</p>}
    </div>
  );
}

function RestoreFlow() {
  const controller = getSyncController();
  const [userName, setUserName] = useState('');
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SyncFailure | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await controller.restoreWithPhrase({ userName, recoveryPhrase: phrase });
    } catch (cause) {
      setError(describeError(cause, controller.getSnapshot().endpoint));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel">
      <h2 className="panel__title">{i18n.t('sync.restorePhrase')}</h2>
      <p className="hint">
        {i18n.t('sync.restoreIntro')}
        <strong>passkey</strong>
        {i18n.t('sync.restoreMiddle')}
        <strong>{i18n.t('sync.recoveryWords')}</strong>
        {i18n.t('sync.restoreTail')}
      </p>
      <label className="field field--block">
        <span>{i18n.t('sync.accountName')}</span>
        <input
          type="text"
          value={userName}
          onChange={(event) => setUserName(event.target.value)}
          data-testid="restore-name"
        />
      </label>
      <label className="field field--block">
        <span>{i18n.t('sync.words24')}</span>
        <textarea
          rows={4}
          value={phrase}
          spellCheck={false}
          autoComplete="off"
          placeholder={i18n.t('sync.spaceSeparated')}
          onChange={(event) => setPhrase(event.target.value)}
          data-testid="restore-phrase"
        />
      </label>
      {error && <FlowError error={error} />}
      <div className="flow__actions">
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || userName.trim().length < 3 || phrase.trim().split(/\s+/).length < 24}
          onClick={() => void run()}
          data-testid="restore-submit"
        >
          {busy ? i18n.t('sync.restoring') : i18n.t('sync.restorePasskey')}
        </button>
      </div>
      <p className="hint">{i18n.t('sync.restoreEffect')}</p>
    </div>
  );
}

function Onboarding() {
  const [mode, setMode] = useState<Mode>(null);
  return (
    <div className="stack">
      <section className="panel panel--hero">
        <div className="panel__header">
          <div>
            {/* The section heading above already names this; repeating it here
                made the page say "多设备同步" twice in a row. */}
            <h2 className="panel__title">{i18n.t('sync.onboardingTitle')}</h2>
          </div>
          <SyncIcon size={26} />
        </div>
        <p className="hint">{i18n.t('sync.onboardingIntro')}</p>
        <div className="choices">
          <ChoiceCard
            testId="choose-create"
            title={i18n.t('sync.createAccount')}
            body={i18n.t('sync.createBody')}
            hint={i18n.t('sync.createHint')}
            onClick={() => setMode('create')}
          />
          <ChoiceCard
            testId="choose-join"
            title={i18n.t('sync.joinAccount')}
            body={i18n.t('sync.joinBody')}
            hint={i18n.t('sync.joinHint')}
            onClick={() => setMode('join')}
          />
          <ChoiceCard
            testId="choose-restore"
            title={i18n.t('sync.restorePhrase')}
            body={i18n.t('sync.restoreBody')}
            hint={i18n.t('sync.restoreHint')}
            onClick={() => setMode('restore')}
          />
        </div>
      </section>

      {mode === 'create' && <CreateAccountFlow onDone={() => setMode(null)} />}
      {mode === 'join' && <JoinFlow />}
      {mode === 'restore' && <RestoreFlow />}
      {mode && (
        <button type="button" className="btn btn--ghost" onClick={() => setMode(null)}>
          {i18n.t('sync.collapse')}
        </button>
      )}
    </div>
  );
}

/* -------------------------------------------------------------- dashboard */

function AccountPanel({ state }: { state: SyncState }) {
  const controller = getSyncController();
  const { store } = useStore();
  const syncNow = () => void controller.syncNow(store);

  return (
    <section className="panel">
      <div className="panel__header">
        <h2 className="panel__title">{i18n.t('sync.account')}</h2>
        <span className="badge badge--ok">
          <StatusDot tone="ok" />
          {i18n.t('sync.connected')}
        </span>
      </div>
      <dl className="facts">
        <div>
          <dt>{i18n.t('sync.account')}</dt>
          <dd title={state.accountId ?? ''}>{state.accountId ? shortId(state.accountId) : '—'}</dd>
        </div>
        <div>
          <dt>{i18n.t('sync.spaceKey')}</dt>
          <dd>
            {i18n.t('sync.epoch', { epoch: state.keyEpoch ?? 0 })}
            {state.keyEpoch !== null && state.keyEpoch > 0 && i18n.t('sync.rotated')}
          </dd>
        </div>
        <div>
          <dt>{i18n.t('sync.devices')}</dt>
          <dd>
            {i18n.t('sync.activeDevices', {
              count: state.devices.filter((device) => device.revokedAt === null).length,
            })}
          </dd>
        </div>
        <div>
          <dt>{i18n.t('sync.lastSync')}</dt>
          <dd data-testid="last-sync">
            {state.busy === 'syncing'
              ? i18n.t('sync.syncing')
              : state.lastSync
                ? `${day(state.lastSync.at)} · ${clock(state.lastSync.at)}`
                : i18n.t('sync.neverSynced')}
          </dd>
        </div>
      </dl>
      <div className="panel__footer">
        <span className="hint">{i18n.t('sync.autoUpload')}</span>
        <button
          type="button"
          className="btn btn--primary"
          onClick={syncNow}
          disabled={state.busy !== null}
          data-testid="sync-now"
        >
          <SyncIcon size={15} />
          {state.busy === 'syncing' ? i18n.t('sync.syncing') : i18n.t('sync.syncNow')}
        </button>
      </div>
    </section>
  );
}

function ThisDevicePanel({ state }: { state: SyncState }) {
  return (
    <section className="panel">
      <div className="panel__header">
        <h2 className="panel__title">{i18n.t('sync.thisDevice')}</h2>
        <KeyIcon size={18} />
      </div>
      <dl className="facts">
        <div>
          <dt>{i18n.t('sync.name')}</dt>
          <dd data-testid="device-name">{state.deviceName}</dd>
        </div>
        <div>
          <dt>{i18n.t('sync.identifier')}</dt>
          <dd className="mono">{shortId(state.deviceId)}</dd>
        </div>
        <div>
          <dt>{i18n.t('sync.platform')}</dt>
          <dd>{i18n.t('sync.localKeys')}</dd>
        </div>
        <div>
          <dt>{i18n.t('sync.keyStorage')}</dt>
          <dd>{i18n.t('sync.keyWrapping')}</dd>
        </div>
      </dl>
      <p className="hint">
        {i18n.t('sync.browserProtection')}
        <code>docs/SECURITY.md</code>。
      </p>
    </section>
  );
}

function DeviceList({ state }: { state: SyncState }) {
  const controller = getSyncController();
  const [confirming, setConfirming] = useState<string | null>(null);
  const active = state.devices.filter((device) => device.revokedAt === null);
  const revoked = state.devices.filter((device) => device.revokedAt !== null);

  return (
    <section className="panel panel--flush">
      <header className="panel__header panel__header--padded">
        <h2 className="panel__title">{i18n.t('sync.authorized')}</h2>
        <span className="hint">{i18n.t('sync.deviceCount', { count: active.length })}</span>
      </header>
      <ul className="devices" data-testid="device-list">
        {active.map((device) => (
          <li key={device.deviceId} className="devices__row">
            <div className="devices__main">
              <span className="devices__name">
                {device.name}
                {device.deviceId === state.deviceId && (
                  <span className="badge">{i18n.t('sync.currentDevice')}</span>
                )}
              </span>
              <span className="devices__meta">
                {i18n.t(PLATFORM_LABEL[device.platform] ?? device.platform, {
                  defaultValue: device.platform,
                })}{' '}
                · {shortId(device.deviceId)}
                {device.lastSeenAt
                  ? i18n.t('sync.lastSeen', { date: day(device.lastSeenAt) })
                  : i18n.t('sync.notSynced')}
              </span>
            </div>
            {device.deviceId !== state.deviceId &&
              (confirming === device.deviceId ? (
                <div className="devices__confirm">
                  <p>
                    {i18n.t('sync.revocationPrefix')}
                    <strong>{i18n.t('sync.revocationStrong')}</strong>
                    {i18n.t('sync.revocationTail')}
                  </p>
                  <div className="flow__actions">
                    <button
                      type="button"
                      className="btn btn--danger"
                      onClick={async () => {
                        await controller.revokeDevice(device.deviceId);
                        setConfirming(null);
                      }}
                      disabled={state.busy !== null}
                      data-testid={`confirm-revoke-${device.deviceId}`}
                    >
                      {i18n.t('sync.confirmRevoke')}
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => setConfirming(null)}
                    >
                      {i18n.t('sync.cancel')}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => setConfirming(device.deviceId)}
                  data-testid={`revoke-${device.deviceId}`}
                >
                  <TrashIcon size={14} />
                  {i18n.t('sync.revoke')}
                </button>
              ))}
          </li>
        ))}
        {active.length === 0 && <li className="empty">{i18n.t('sync.noDevices')}</li>}
      </ul>
      {revoked.length > 0 && (
        <div className="devices__revoked">
          <p className="hint">{i18n.t('sync.revokedCount', { count: revoked.length })}</p>
          <ul>
            {revoked.map((device) => (
              <li key={device.deviceId}>
                {device.name} ·{' '}
                {i18n.t(PLATFORM_LABEL[device.platform] ?? device.platform, {
                  defaultValue: device.platform,
                })}{' '}
                · {device.revokedAt ? day(device.revokedAt) : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function JoinApprovalPanel({ state }: { state: SyncState }) {
  const controller = getSyncController();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SyncFailure | null>(null);

  const approve = async () => {
    setBusy(true);
    setError(null);
    try {
      await controller.approveJoinCode(code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase());
      setCode('');
    } catch (cause) {
      setError(describeError(cause, controller.getSnapshot().endpoint));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <div className="panel__header">
        <h2 className="panel__title">{i18n.t('sync.approveDevice')}</h2>
        <ShieldIcon size={18} />
      </div>
      <p className="hint">{i18n.t('sync.approveIntro')}</p>
      <div className="flow__row">
        <input
          className="code-input"
          type="text"
          value={code}
          placeholder="ABCD-2345"
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => setCode(event.target.value)}
          data-testid="approve-code"
        />
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || code.replace(/[^a-zA-Z0-9]/g, '').length < 8}
          onClick={() => void approve()}
          data-testid="approve-submit"
        >
          {busy ? i18n.t('sync.approving') : i18n.t('sync.approveJoin')}
        </button>
      </div>
      {error && <FlowError error={error} />}
      <p className="hint">
        {i18n.t('sync.approveExpiry')}
        {state.keyEpoch !== null && state.keyEpoch > 0 && i18n.t('sync.approveHistory')}
      </p>
    </section>
  );
}

function DiagnosticsPanel({ state }: { state: SyncState }) {
  const controller = getSyncController();
  const { store } = useStore();
  const sync = state.lastSync;
  const blocked = sync?.unreadableEpochs ?? [];
  const rejections = sync?.rejections ?? [];

  return (
    <section className="panel">
      <div className="panel__header">
        <h2 className="panel__title">{i18n.t('sync.diagnostics')}</h2>
        <span
          className={`badge${blocked.length === 0 && rejections.length === 0 ? ' badge--ok' : ''}`}
        >
          {blocked.length === 0 && rejections.length === 0
            ? i18n.t('sync.noBlocks')
            : i18n.t('sync.needsAction')}
        </span>
      </div>

      {sync ? (
        <dl className="facts facts--tight">
          <div>
            <dt>{i18n.t('sync.push')}</dt>
            <dd>{i18n.t('sync.counts', { ops: sync.pushed, batches: sync.batchesSent })}</dd>
          </div>
          <div>
            <dt>{i18n.t('sync.merge')}</dt>
            <dd>{i18n.t('sync.counts', { ops: sync.applied, batches: sync.batchesReceived })}</dd>
          </div>
          <div>
            <dt>{i18n.t('sync.duplicates')}</dt>
            <dd>{i18n.t('sync.operationCount', { count: sync.ignored })}</dd>
          </div>
        </dl>
      ) : (
        <p className="hint">{i18n.t('sync.diagnosticsEmpty')}</p>
      )}

      {blocked.length > 0 && (
        <div className="callout callout--warn" data-testid="unreadable-epochs">
          <KeyIcon size={16} />
          <div>
            <strong>
              {i18n.t('sync.blocked', { count: blocked.length, epochs: blocked.join('、') })}
            </strong>
            <p>{i18n.t('sync.blockedBody')}</p>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => void controller.fetchKeys(store)}
              disabled={state.busy !== null}
              data-testid="fetch-keys"
            >
              {i18n.t('sync.retrieveKey')}
            </button>
          </div>
        </div>
      )}

      {rejections.length > 0 && (
        <div className="callout callout--danger" data-testid="rejections">
          <strong>{i18n.t('sync.rejected', { count: rejections.length })}</strong>
          <ul>
            {rejections.map((rejection) => (
              <li key={rejection.id}>
                <code>{rejection.id}</code> · {rejection.reason}
              </li>
            ))}
          </ul>
          <p>{i18n.t('sync.rejectedBody')}</p>
        </div>
      )}
    </section>
  );
}

function ConnectionPanel({ state }: { state: SyncState }) {
  const controller = getSyncController();
  const [value, setValue] = useState(state.endpoint);
  const [testing, setTesting] = useState(false);

  useEffect(() => setValue(state.endpoint), [state.endpoint]);

  const apply = async () => {
    setTesting(true);
    await controller.setEndpoint(value);
    setTesting(false);
  };

  return (
    <section className="panel">
      <div className="panel__header">
        <h2 className="panel__title">{i18n.t('sync.relay')}</h2>
        <span className="badge">
          <StatusDot tone={state.reachable === false ? 'warn' : state.reachable ? 'ok' : 'idle'} />
          {state.reachable === null
            ? i18n.t('sync.unknown')
            : state.reachable
              ? i18n.t('sync.reachable')
              : i18n.t('sync.unreachable')}
        </span>
      </div>
      <div className="flow__row">
        <input
          className="code-input code-input--wide"
          type="url"
          value={value}
          spellCheck={false}
          onChange={(event) => setValue(event.target.value)}
          data-testid="endpoint"
          aria-label={i18n.t('sync.relayUrl')}
        />
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => void apply()}
          disabled={testing}
          data-testid="endpoint-save"
        >
          {testing ? i18n.t('sync.testing') : i18n.t('sync.saveTest')}
        </button>
      </div>
      <p className="hint">{i18n.t('sync.relayPrivacy')}</p>
    </section>
  );
}

/**
 * The sync half of Settings › 数据与同步.
 *
 * No page shell and no `h1`: this renders inside the settings environment, where
 * "数据与同步" is the page title. What it keeps is every control the old top-level
 * page had — account, device, roster, approval, diagnostics, relay.
 */
export function SyncSections() {
  useTranslation();
  const state = useSyncState();

  return (
    <>
      <div className="settings__section-head">
        <div>
          <h3>{state.enrolled ? i18n.t('sync.accountDevices') : i18n.t('sync.multiDevice')}</h3>
          <p className="muted">
            {state.enrolled ? i18n.t('sync.enrolledIntro') : i18n.t('sync.localIntro')}
          </p>
        </div>
        <div className="settings__status">
          <div className="device-chip" data-testid="sync-status">
            <StatusDot
              tone={state.enrolled ? (state.reachable === false ? 'warn' : 'ok') : 'idle'}
            />
            {state.enrolled
              ? state.busy === 'syncing'
                ? i18n.t('sync.syncingShort')
                : i18n.t('sync.on')
              : i18n.t('sync.localOnly')}
          </div>
          <PushStatus enrolled={state.enrolled} stream={state.stream} />
        </div>
      </div>

      <Notice state={state} />

      {!state.enrolled ? (
        <Onboarding />
      ) : (
        <>
          <div className="sync-grid">
            <AccountPanel state={state} />
            <ThisDevicePanel state={state} />
            <DeviceList state={state} />
            <JoinApprovalPanel state={state} />
          </div>
          <DiagnosticsPanel state={state} />
        </>
      )}

      <ConnectionPanel state={state} />
    </>
  );
}

/**
 * What the notification channel is doing — which is not the same question as
 * "is my data up to date".
 *
 * `stream` only says whether the relay will tell us about other devices' writes.
 * When it is down nothing is lost: the five-second tick still runs, and an idle
 * device still checks once a minute. Saying "未连接" without saying that would
 * make a working app look broken; saying "实时同步" would be a promise the
 * transport cannot keep.
 */
function PushStatus({ enrolled, stream }: { enrolled: boolean; stream: SyncState['stream'] }) {
  if (!enrolled) return null;

  const label =
    stream === 'open'
      ? i18n.t('sync.pushOpen')
      : stream === 'connecting'
        ? i18n.t('sync.pushConnecting')
        : i18n.t('sync.pushClosed');

  return (
    <p
      className={`push-status${stream === 'open' ? ' is-live' : ''}`}
      data-testid="push-status"
      data-state={stream}
    >
      <span className={`dot dot--${stream === 'open' ? 'ok' : 'idle'}`} aria-hidden />
      {label}
    </p>
  );
}
