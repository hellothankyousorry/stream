import { useEffect, useRef, useState } from 'react';
import type { SyncState } from '../lib/sync';
import { useStore, useSyncState } from '../lib/hooks';
import { getSyncController } from '../lib/sync';
import { CheckIcon, CopyIcon, KeyIcon, ShieldIcon, SyncIcon, TrashIcon } from '../components/icons';

function shortId(id: string): string {
  return id.length <= 12 ? id : `${id.slice(0, 6)}…${id.slice(-4)}`;
}

function clock(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

function day(timestamp: number): string {
  const diff = Date.now() - timestamp;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)} 小时前`;
  return new Date(timestamp).toLocaleDateString('zh-CN');
}

const PLATFORM_LABEL: Record<string, string> = {
  web: '浏览器',
  desktop: '桌面',
  mobile: '手机',
};

/* ------------------------------------------------------------------ shared */

function StatusDot({ tone }: { tone: 'ok' | 'warn' | 'idle' }) {
  return <span className={`dot dot--${tone === 'idle' ? 'idle' : tone}`} aria-hidden />;
}

function Notice({ state }: { state: SyncState }) {
  if (state.error) {
    return (
      <div className="callout callout--danger" role="alert" data-testid="sync-error">
        <strong>{state.error.title}</strong>
        <p>{state.error.detail}</p>
        {state.error.action && <p className="callout__action">{state.error.action}</p>}
      </div>
    );
  }
  if (state.notice) {
    return (
      <div className="callout callout--ok" data-testid="sync-notice">
        <CheckIcon size={15} />
        <span>{state.notice}</span>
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
    <div className="sheet" role="dialog" aria-modal="true" aria-label="恢复短语">
      <div className="sheet__panel">
        <header className="sheet__header">
          <div>
            <p className="eyebrow">第 {step === 'show' ? '1' : '2'} 步，共 2 步</p>
            <h2>{step === 'show' ? '抄下这 24 个词' : '确认你已经抄好了'}</h2>
          </div>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={props.onCancel}
            disabled={props.busy}
          >
            取消
          </button>
        </header>

        {step === 'show' ? (
          <>
            <p className="sheet__lede">
              这 24 个词合起来就是你的<strong>账户密钥</strong>：它决定数据能否被解开。
              <strong>只显示这一次</strong>，Stream 不保存它，也没有任何“找回”按钮。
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
                <p>
                  抄在纸上或密码管理器里。不要截图，不要发到聊天里 —— 任何拿到这 24
                  个词的人都能解开你的数据。
                </p>
                <p>
                  丢失的后果：如果所有已授权设备也都不在了，这份数据<strong>无法恢复</strong>。
                  passkey 只能证明“你是账户主人”，不能解密任何一个字。
                </p>
              </div>
            </div>

            <footer className="sheet__footer">
              <button type="button" className="btn btn--ghost" onClick={copy}>
                <CopyIcon size={15} />
                {copied ? '已复制到剪贴板' : '复制'}
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => setStep('confirm')}
                data-testid="phrase-continue"
              >
                抄好了，继续
              </button>
            </footer>
          </>
        ) : (
          <>
            <p className="sheet__lede">
              请填写第 {positions.join('、')} 个词，确认它们是同一份短语。
            </p>
            <div className="phrase-confirm">
              {positions.map((position, index) => (
                <label key={position} className="field">
                  <span>第 {position} 个词</span>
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
            {wrong && <p className="error">这和第 1 步显示的词不一致，请再对照一遍。</p>}
            <footer className="sheet__footer">
              <button type="button" className="btn btn--ghost" onClick={() => setStep('show')}>
                回去看看
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={check}
                disabled={props.busy}
                data-testid="phrase-confirm"
              >
                {props.busy ? '正在建立账户…' : '确认并完成'}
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
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await controller.beginCreateAccount(userName);
      setChallenge(result);
      const created = await controller.createPhrase();
      setPhrase(created.words);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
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
      <h2 className="panel__title">建立账户</h2>
      <p className="hint">
        账户用一个 passkey 认人（指纹、面容或系统 PIN），没有密码。passkey 只证明身份，
        <strong>不参与加密</strong>；数据的钥匙是下一步显示的 24 个词。
      </p>
      <label className="field field--block">
        <span>账户名</span>
        <input
          type="text"
          value={userName}
          placeholder="例如 ada"
          onChange={(event) => setUserName(event.target.value)}
          data-testid="account-name"
        />
      </label>
      <p className="hint">
        这个名称用于以后在别的设备上找回账户，不需要唯一到像用户名那样严格，但必须记得住。
      </p>
      {error && <p className="error">{error}</p>}
      <div className="flow__actions">
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || userName.trim().length < 3}
          onClick={() => void start()}
          data-testid="create-account"
        >
          {busy ? '等待 passkey…' : '用 passkey 建立账户'}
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
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  const generate = async () => {
    setError(null);
    try {
      setCode(await controller.createJoinCode());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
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
      <h2 className="panel__title">加入已有账户</h2>
      <p className="hint">
        这台设备还没有任何密钥。先生成一个短码，拿到已经授权的设备上批准；批准时会把
        <strong>全部历史密钥</strong>封给这台设备，服务端看不到其中任何一个。
      </p>
      {!code ? (
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => void generate()}
          data-testid="create-join-code"
        >
          生成加入码
        </button>
      ) : (
        <>
          <div className="code-display" data-testid="join-code">
            {code.code}
          </div>
          <p className="hint">
            10 分钟内有效，只能用一次。在已授权的设备上打开「同步 → 批准新设备」，输入这个码。
          </p>
          {waiting ? (
            <p className="hint" data-testid="join-waiting">
              正在等待另一台设备批准…
            </p>
          ) : (
            <div className="flow__actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void wait()}
                data-testid="join-wait"
              >
                我已经批准了，继续
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => void generate()}>
                换一个码
              </button>
            </div>
          )}
        </>
      )}
      {error && <p className="error">{error}</p>}
      {state.busy === 'joining' && <p className="hint">正在领取密钥…</p>}
    </div>
  );
}

function RestoreFlow() {
  const controller = getSyncController();
  const [userName, setUserName] = useState('');
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await controller.restoreWithPhrase({ userName, recoveryPhrase: phrase });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel">
      <h2 className="panel__title">用恢复短语恢复</h2>
      <p className="hint">
        需要两样东西，缺一不可：账户的 <strong>passkey</strong>（证明你是账户主人）和 24 个
        <strong>恢复词</strong>（解开来数据的钥匙）。只有恢复词、没有 passkey 时无法注册新设备 ——
        这是当前的明确限制。
      </p>
      <label className="field field--block">
        <span>账户名</span>
        <input
          type="text"
          value={userName}
          onChange={(event) => setUserName(event.target.value)}
          data-testid="restore-name"
        />
      </label>
      <label className="field field--block">
        <span>24 个恢复词</span>
        <textarea
          rows={4}
          value={phrase}
          spellCheck={false}
          autoComplete="off"
          placeholder="用空格分隔"
          onChange={(event) => setPhrase(event.target.value)}
          data-testid="restore-phrase"
        />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="flow__actions">
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || userName.trim().length < 3 || phrase.trim().split(/\s+/).length < 24}
          onClick={() => void run()}
          data-testid="restore-submit"
        >
          {busy ? '正在恢复…' : '用 passkey 恢复账户'}
        </button>
      </div>
      <p className="hint">
        恢复会把这台设备登记成账户的新设备，并用恢复词取回轮换过的空间密钥。旧设备不会因此下线，需要的话请单独撤销。
      </p>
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
            <h2 className="panel__title">让同一份数据出现在你的每台设备上</h2>
          </div>
          <SyncIcon size={26} />
        </div>
        <p className="hint">
          同步是可选的。不开启时，Stream
          就是一台完全离线的本机应用：能写、能读、能搜索，只是不会跨设备。
          开启后，内容在本机加密后才发往中继服务，服务端只看到密文、序号和时间。
        </p>
        <div className="choices">
          <ChoiceCard
            testId="choose-create"
            title="建立账户"
            body="这台设备成为第一台设备，立刻生成恢复短语。"
            hint="适合第一次使用"
            onClick={() => setMode('create')}
          />
          <ChoiceCard
            testId="choose-join"
            title="加入已有账户"
            body="从一台已授权的设备拿短码，把密钥接过来。"
            hint="适合手机、第二台电脑"
            onClick={() => setMode('join')}
          />
          <ChoiceCard
            testId="choose-restore"
            title="用恢复短语恢复"
            body="设备丢了或浏览器数据被清掉，用 24 个词把账户接回来。"
            hint="需要 passkey + 恢复词"
            onClick={() => setMode('restore')}
          />
        </div>
      </section>

      {mode === 'create' && <CreateAccountFlow onDone={() => setMode(null)} />}
      {mode === 'join' && <JoinFlow />}
      {mode === 'restore' && <RestoreFlow />}
      {mode && (
        <button type="button" className="btn btn--ghost" onClick={() => setMode(null)}>
          收起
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
        <h2 className="panel__title">账户</h2>
        <span className="badge badge--ok">
          <StatusDot tone="ok" />
          已连接
        </span>
      </div>
      <dl className="facts">
        <div>
          <dt>账户</dt>
          <dd title={state.accountId ?? ''}>{state.accountId ? shortId(state.accountId) : '—'}</dd>
        </div>
        <div>
          <dt>空间密钥</dt>
          <dd>
            第 {state.keyEpoch ?? 0} 代
            {state.keyEpoch !== null && state.keyEpoch > 0 && '（撤销设备后轮换过）'}
          </dd>
        </div>
        <div>
          <dt>设备</dt>
          <dd>{state.devices.filter((device) => device.revokedAt === null).length} 台在线授权</dd>
        </div>
        <div>
          <dt>上次同步</dt>
          <dd data-testid="last-sync">
            {state.busy === 'syncing'
              ? '同步中…'
              : state.lastSync
                ? `${day(state.lastSync.at)} · ${clock(state.lastSync.at)}`
                : '还没有同步过'}
          </dd>
        </div>
      </dl>
      <div className="panel__footer">
        <span className="hint">本地改动会在几秒后自动上传。</span>
        <button
          type="button"
          className="btn btn--primary"
          onClick={syncNow}
          disabled={state.busy !== null}
          data-testid="sync-now"
        >
          <SyncIcon size={15} />
          {state.busy === 'syncing' ? '同步中…' : '立即同步'}
        </button>
      </div>
    </section>
  );
}

function ThisDevicePanel({ state }: { state: SyncState }) {
  return (
    <section className="panel">
      <div className="panel__header">
        <h2 className="panel__title">这台设备</h2>
        <KeyIcon size={18} />
      </div>
      <dl className="facts">
        <div>
          <dt>名称</dt>
          <dd data-testid="device-name">{state.deviceName}</dd>
        </div>
        <div>
          <dt>标识</dt>
          <dd className="mono">{shortId(state.deviceId)}</dd>
        </div>
        <div>
          <dt>平台</dt>
          <dd>浏览器 · 密钥由本机保管</dd>
        </div>
        <div>
          <dt>密钥存储</dt>
          <dd>AES-GCM 包裹，包裹密钥不可导出</dd>
        </div>
      </dl>
      <p className="hint">
        浏览器端没有系统钥匙串可用，所以这里的保护弱于桌面应用：能挡住读取存储的攻击，挡不住在页面里运行的恶意脚本。
        详细边界见 <code>docs/SECURITY.md</code>。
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
        <h2 className="panel__title">已授权设备</h2>
        <span className="hint">{active.length} 台</span>
      </header>
      <ul className="devices" data-testid="device-list">
        {active.map((device) => (
          <li key={device.deviceId} className="devices__row">
            <div className="devices__main">
              <span className="devices__name">
                {device.name}
                {device.deviceId === state.deviceId && <span className="badge">本机</span>}
              </span>
              <span className="devices__meta">
                {PLATFORM_LABEL[device.platform] ?? device.platform} · {shortId(device.deviceId)}
                {device.lastSeenAt ? ` · 最近 ${day(device.lastSeenAt)}` : ' · 尚未同步'}
              </span>
            </div>
            {device.deviceId !== state.deviceId &&
              (confirming === device.deviceId ? (
                <div className="devices__confirm">
                  <p>
                    撤销后这台设备无法再上传或下载新数据，密钥会立刻轮换。
                    <strong>但它已经下载到本地、以及轮换之前就存在的密文，仍然能被它解开</strong>
                    —— 撤销只保证未来的数据。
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
                      确认撤销
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => setConfirming(null)}
                    >
                      取消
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
                  撤销
                </button>
              ))}
          </li>
        ))}
        {active.length === 0 && <li className="empty">还没有设备。</li>}
      </ul>
      {revoked.length > 0 && (
        <div className="devices__revoked">
          <p className="hint">已撤销 {revoked.length} 台（不能再访问任何数据）</p>
          <ul>
            {revoked.map((device) => (
              <li key={device.deviceId}>
                {device.name} · {PLATFORM_LABEL[device.platform] ?? device.platform} ·{' '}
                {device.revokedAt ? day(device.revokedAt) : ''}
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
  const [error, setError] = useState<string | null>(null);

  const approve = async () => {
    setBusy(true);
    setError(null);
    try {
      await controller.approveJoinCode(code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase());
      setCode('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <div className="panel__header">
        <h2 className="panel__title">批准新设备</h2>
        <ShieldIcon size={18} />
      </div>
      <p className="hint">
        在新设备上点「生成加入码」，把 8
        位短码输在这里。批准的同时会把整串空间密钥封给它，服务端全程看不到密钥。
      </p>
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
          {busy ? '批准中…' : '批准加入'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      <p className="hint">
        短码 10 分钟内有效、只能用一次。没有你在这里的这一次点击，新设备拿不到任何密钥。
        {state.keyEpoch !== null &&
          state.keyEpoch > 0 &&
          '（它会同时拿到轮换前所有 epoch 的密钥，因此能读到历史数据。）'}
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
        <h2 className="panel__title">同步诊断</h2>
        <span
          className={`badge${blocked.length === 0 && rejections.length === 0 ? ' badge--ok' : ''}`}
        >
          {blocked.length === 0 && rejections.length === 0 ? '无阻塞' : '需要处理'}
        </span>
      </div>

      {sync ? (
        <dl className="facts facts--tight">
          <div>
            <dt>推送到服务端</dt>
            <dd>
              {sync.pushed} 条操作 / {sync.batchesSent} 个批次
            </dd>
          </div>
          <div>
            <dt>从服务端合并</dt>
            <dd>
              {sync.applied} 条操作 / {sync.batchesReceived} 个批次
            </dd>
          </div>
          <div>
            <dt>重复投递被跳过</dt>
            <dd>{sync.ignored} 条</dd>
          </div>
        </dl>
      ) : (
        <p className="hint">还没有同步过，这里会显示每个批次的收发数量。</p>
      )}

      {blocked.length > 0 && (
        <div className="callout callout--warn" data-testid="unreadable-epochs">
          <KeyIcon size={16} />
          <div>
            <strong>
              有 {blocked.length} 个 epoch 的数据读不出来（{blocked.join('、')}）
            </strong>
            <p>
              这些批次是用更新一代的空间密钥写的，本机还没有那把钥匙 ——
              通常是别的设备撤销过设备、轮换过密钥。 让一台已授权设备确认你在这里，然后取回密钥。
            </p>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => void controller.fetchKeys(store)}
              disabled={state.busy !== null}
              data-testid="fetch-keys"
            >
              获取密钥并重试
            </button>
          </div>
        </div>
      )}

      {rejections.length > 0 && (
        <div className="callout callout--danger" data-testid="rejections">
          <strong>服务端拒绝了 {rejections.length} 个批次</strong>
          <ul>
            {rejections.map((rejection) => (
              <li key={rejection.id}>
                <code>{rejection.id}</code> · {rejection.reason}
              </li>
            ))}
          </ul>
          <p>本地数据没有丢失。原因通常是序号区间和已有记录重叠，重试不会解决，需要人工看一眼。</p>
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
        <h2 className="panel__title">中继服务</h2>
        <span className="badge">
          <StatusDot tone={state.reachable === false ? 'warn' : state.reachable ? 'ok' : 'idle'} />
          {state.reachable === null ? '未知' : state.reachable ? '可连接' : '连不上'}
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
          aria-label="同步服务地址"
        />
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => void apply()}
          disabled={testing}
          data-testid="endpoint-save"
        >
          {testing ? '测试中…' : '保存并测试'}
        </button>
      </div>
      <p className="hint">
        中继只保存密文批次与设备名册：它知道你有几个设备、什么时候同步、数据有多大，但读不到任何内容。
      </p>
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
  const state = useSyncState();

  return (
    <>
      <div className="settings__section-head">
        <div>
          <h3>{state.enrolled ? '账户与设备' : '多设备同步'}</h3>
          <p className="muted">
            {state.enrolled
              ? '身份用 passkey，数据用空间密钥。中继服务只搬运密文。'
              : '本机已经能独立工作。开启同步只是让同一份数据出现在更多设备上。'}
          </p>
        </div>
        <div className="settings__status">
          <div className="device-chip" data-testid="sync-status">
            <StatusDot
              tone={state.enrolled ? (state.reachable === false ? 'warn' : 'ok') : 'idle'}
            />
            {state.enrolled ? (state.busy === 'syncing' ? '同步中' : '已开启') : '仅本机'}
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
      ? '推送已连接 · 其它设备的改动会立即通知'
      : stream === 'connecting'
        ? '推送连接中…'
        : '推送未连接 · 仍每分钟检查一次';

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
