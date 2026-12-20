import { DatabaseSync } from 'node:sqlite';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type BrowserContext, type CDPSession, type Page } from '@playwright/test';

/**
 * The browser half of the sync story, end to end: two independent browser
 * profiles, a real relay process, real WebAuthn ceremonies.
 *
 * What is real here: HTTP over sockets, CORS, the relay's SQLite file, the
 * WebAuthn verification, the AEAD, the key grants.
 * What is simulated: the authenticator. Chromium's virtual authenticator holds a
 * real P-256 key and signs real assertions, but it is not a hardware key and it
 * does not prove that a *human* approved a ceremony. Every assertion in this file
 * is therefore about server-side verification and product wiring, not about
 * physical authenticator security. docs/TESTING.md states the same boundary.
 */
const WEB_PORT = 5174;
const SERVICE_PORT = 8799;
const ACCOUNT_NAME = 'ada-browser';

/** The relay's database for this run: the newest one written by playwright.config.ts. */
function serviceDatabase(): string {
  const directory = resolve('.playwright');
  const files = readdirSync(directory)
    .filter((name) => name.startsWith('sync-') && name.endsWith('.sqlite'))
    .sort();
  const latest = files.at(-1);
  if (!latest) throw new Error('no relay database found; did the web server start?');
  return resolve(directory, latest);
}
const SEED_TITLE = '跨设备笔记';

let contextA: BrowserContext;
let contextB: BrowserContext;
let pageA: Page;
let pageB: Page;
let cdpA: CDPSession;
let cdpB: CDPSession;
let authenticatorIdA: string;
let authenticatorIdB: string;
let phrase = '';
let phraseWords: string[] = [];

async function useTestEndpoint(context: BrowserContext): Promise<void> {
  await context.addInitScript(
    ([endpoint]) => {
      try {
        localStorage.setItem('stream.sync.endpoint', endpoint as string);
      } catch {
        // The page still works with the default endpoint.
      }
    },
    [`http://127.0.0.1:${SERVICE_PORT}`],
  );
}

/**
 * Chromium's virtual authenticator: real signatures, no hardware.
 *
 * The CDP protocol types in Playwright lag the browser for the WebAuthn domain,
 * so the three calls we need go through one narrow untyped seam instead of
 * scattering casts across the test.
 */
interface AuthProtocol {
  send(method: string, params?: unknown): Promise<unknown>;
}

function authProtocol(cdp: CDPSession): AuthProtocol {
  // `send` on CDPSession is typed per protocol command; the interface above only
  // needs the two-argument shape, which is structurally the same.
  return cdp;
}

async function enableVirtualAuthenticator(
  context: BrowserContext,
  page: Page,
): Promise<{ cdp: CDPSession; authenticatorId: string }> {
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const created = await authProtocol(cdp).send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return { cdp, authenticatorId: (created as { authenticatorId: string }).authenticatorId };
}

/** Copies one profile's credential into another, modelling a synced passkey. */
async function syncCredential(
  from: { cdp: CDPSession; authenticatorId: string },
  to: { cdp: CDPSession; authenticatorId: string },
): Promise<number> {
  const result = (await authProtocol(from.cdp).send('WebAuthn.getCredentials', {
    authenticatorId: from.authenticatorId,
  })) as { credentials: Array<Record<string, unknown>> };

  for (const credential of result.credentials) {
    await authProtocol(to.cdp).send('WebAuthn.addCredential', {
      authenticatorId: to.authenticatorId,
      credential,
    });
  }
  return result.credentials.length;
}

async function openSync(page: Page): Promise<void> {
  await page.goto('/#/sync');
  await expect(page.getByRole('heading', { name: /设置|Settings/ })).toBeVisible();
}

async function syncNow(page: Page): Promise<void> {
  await openSync(page);
  await page.getByTestId('sync-now').click();
  await expect(page.getByTestId('last-sync')).not.toContainText('还没有同步过', {
    timeout: 30_000,
  });
  await expect(page.getByTestId('sync-now')).toBeEnabled({ timeout: 30_000 });
}

async function writeNote(page: Page, title: string, body: string): Promise<void> {
  await page.goto('/#/notes');
  await page
    .getByRole('button', { name: /新建笔记|New note/ })
    .first()
    .click();
  await page.locator('.note-title').fill(title);
  // The editor is the block editor now; its surface is ProseMirror's.
  await page.locator('.ProseMirror').first().click();
  await page.keyboard.type(body);
  // The editor debounces autosave by 600 ms.
  await page.waitForTimeout(1200);
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  contextA = await browser.newContext({ baseURL: `http://localhost:${WEB_PORT}` });
  await useTestEndpoint(contextA);
  pageA = await contextA.newPage();
  const a = await enableVirtualAuthenticator(contextA, pageA);
  cdpA = a.cdp;
  authenticatorIdA = a.authenticatorId;

  contextB = await browser.newContext({ baseURL: `http://localhost:${WEB_PORT}` });
  await useTestEndpoint(contextB);
  pageB = await contextB.newPage();
  const b = await enableVirtualAuthenticator(contextB, pageB);
  cdpB = b.cdp;
  authenticatorIdB = b.authenticatorId;
});

test.afterAll(async () => {
  // Closing a context does not detach a CDP session explicitly created for its
  // virtual authenticator. Leaving the sessions attached keeps Playwright's
  // browser connection alive after the last test has reported success.
  await cdpA?.detach();
  await cdpB?.detach();
  await contextA?.close();
  await contextB?.close();
});

test('creates an account with a real passkey and shows the phrase exactly once', async () => {
  await openSync(pageA);
  await expect(pageA.getByRole('heading', { name: '多设备同步' })).toBeVisible();

  await pageA.getByTestId('choose-create').click();
  await pageA.getByTestId('account-name').fill(ACCOUNT_NAME);
  await pageA.getByTestId('create-account').click();

  // The page shows the phrase before the account exists: abandoning here
  // leaves nothing behind but a half-finished ceremony.
  await expect(pageA.getByTestId('recovery-phrase')).toBeVisible();
  phraseWords = await pageA
    .locator('[data-testid="recovery-phrase"] .phrase__text')
    .allInnerTexts();
  expect(phraseWords).toHaveLength(24);
  phrase = phraseWords.join(' ');

  // The phrase must not be written anywhere reachable after the fact.
  const stored = await pageA.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(stored).not.toContain(phraseWords[0]);
  expect(stored).not.toContain(phraseWords[5]);

  await pageA.getByTestId('phrase-continue').click();
  // Wrong words are rejected rather than silently accepted.
  await pageA.getByTestId('phrase-word-4').fill('wrong-word');
  await pageA.getByTestId('phrase-word-12').fill(phraseWords[11]!);
  await pageA.getByTestId('phrase-word-20').fill(phraseWords[19]!);
  await pageA.getByTestId('phrase-confirm').click();
  await expect(pageA.getByText('这和第 1 步显示的词不一致')).toBeVisible();

  await pageA.getByTestId('phrase-word-4').fill(phraseWords[3]!);
  await pageA.getByTestId('phrase-confirm').click();

  await expect(pageA.getByRole('heading', { name: '账户与设备' })).toBeVisible();
  await expect(pageA.getByTestId('device-list')).toContainText('本机');
  await expect(pageA.getByTestId('sync-notice')).toContainText('账户已建立');
  const pushStatus = pageA.getByTestId('push-status');
  await expect(pushStatus).toBeVisible();
  await expect(pushStatus).toHaveAttribute('data-state', 'open', { timeout: 20_000 });
  await expect(pushStatus).toContainText('推送已连接');

  // Reloading must not resurrect the phrase anywhere in the interface.
  await pageA.reload();
  await expect(pageA.getByRole('heading', { name: '账户与设备' })).toBeVisible();
  await expect(pageA.getByTestId('recovery-phrase')).toHaveCount(0);
});

test('joins a second browser profile and syncs content in both directions', async () => {
  await writeNote(pageA, SEED_TITLE, '这条笔记先写在第 A 台设备上。');
  await syncNow(pageA);

  // B has no account: it asks for a code.
  await openSync(pageB);
  await pageB.getByTestId('choose-join').click();
  await pageB.getByTestId('create-join-code').click();
  const codeText = (await pageB.getByTestId('join-code').innerText()).replace(/\s/g, '');
  expect(codeText).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  // A approves it, which also seals the whole key ring to B.
  await openSync(pageA);
  await pageA.getByTestId('approve-code').fill(codeText);
  await pageA.getByTestId('approve-submit').click();
  await expect(pageA.getByTestId('sync-notice')).toContainText('已批准');

  // B claims the grants and becomes an authorized device.
  await pageB.getByTestId('join-wait').click();
  await expect(pageB.getByRole('heading', { name: '账户与设备' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(pageB.getByTestId('device-list')).toContainText('本机');

  await syncNow(pageB);
  await pageB.goto('/#/notes');
  await expect(pageB.locator('.notes__title').filter({ hasText: SEED_TITLE })).toBeVisible({
    timeout: 30_000,
  });

  // And back the other way.
  await writeNote(pageB, '来自第二台设备', '这条先写在 B 上。');
  await syncNow(pageB);
  await syncNow(pageA);
  await pageA.goto('/#/notes');
  await expect(pageA.locator('.notes__title').filter({ hasText: '来自第二台设备' })).toBeVisible({
    timeout: 30_000,
  });

  // Devices are visible with the local one marked.
  await openSync(pageA);
  await expect(pageA.getByTestId('device-list').locator('.devices__row')).toHaveCount(2);
});

test('a second tab takes over the device after the owner syncs', async () => {
  const successor = await contextA.newPage();
  const identity = await enableVirtualAuthenticator(contextA, successor);
  const copied = await syncCredential({ cdp: cdpA, authenticatorId: authenticatorIdA }, identity);
  expect(copied).toBeGreaterThan(0);

  await successor.goto('/#/notes');
  await expect(successor.getByTestId('database-waiting')).toBeVisible();
  await expect(successor.locator('.ProseMirror')).toHaveCount(0);

  const inboundTitle = 'WP9 same-device inbound';
  const inboundBody = 'WP9 inbound payload from the second profile';
  await writeNote(pageB, inboundTitle, inboundBody);
  await syncNow(pageB);
  await syncNow(pageA);
  await pageA.goto('/#/notes');
  await expect(pageA.locator('.notes__title').filter({ hasText: inboundTitle })).toBeVisible();

  await cdpA.detach();
  await pageA.close();
  pageA = successor;
  cdpA = identity.cdp;
  authenticatorIdA = identity.authenticatorId;
  const received = pageA.locator('.notes__title').filter({ hasText: inboundTitle });
  await expect(received).toBeVisible();
  await received.click();
  await expect(pageA.locator('.ProseMirror').first()).toContainText(inboundBody);

  const outboundTitle = 'WP9 same-device outbound';
  const outboundBody = 'WP9 outbound payload from the successor tab';
  await writeNote(pageA, outboundTitle, outboundBody);
  await syncNow(pageA);
  await syncNow(pageB);
  await pageB.goto('/#/notes');
  const outgoing = pageB.locator('.notes__title').filter({ hasText: outboundTitle });
  await expect(outgoing).toBeVisible();
  await outgoing.click();
  await expect(pageB.locator('.ProseMirror').first()).toContainText(outboundBody);

  const db = new DatabaseSync(serviceDatabase(), { readOnly: true });
  try {
    const rows = db.prepare('SELECT ciphertext FROM batches').all();
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(inboundBody);
    expect(JSON.stringify(rows)).not.toContain(outboundBody);
  } finally {
    db.close();
  }
});

test('revokes the second device and both sides agree', async () => {
  await openSync(pageA);
  const other = pageA.locator('.devices__row').filter({ hasNotText: '本机' }).first();
  await expect(other).toBeVisible();
  await other.getByRole('button', { name: '撤销' }).click();

  // The confirmation states the limit of revocation before doing it.
  await expect(pageA.getByText('仍然能被它解开')).toBeVisible();
  await pageA.getByRole('button', { name: '确认撤销' }).click();

  await expect(pageA.getByTestId('sync-notice')).toContainText('已撤销');
  await expect(pageA.locator('.devices__revoked')).toContainText('已撤销 1 台');
  await expect(pageA.getByTestId('device-list').locator('.devices__row')).toHaveCount(1);

  // The revoked device still holds its data, but the service refuses it — and
  // the interface says so instead of failing quietly.
  await openSync(pageB);
  await pageB.getByTestId('sync-now').click();
  await expect(pageB.getByTestId('sync-error')).toContainText('已被撤销', { timeout: 30_000 });
});

test('restores the account from the phrase after its storage is wiped', async () => {
  // A lost device or a cleared profile: everything local is gone, the passkey
  // lives in the authenticator, and the phrase is on paper.
  // Only the app's own storage is cleared, not the credential store: a platform
  // passkey lives in the OS keychain and survives "clear site data". Chromium's
  // virtual authenticator keeps its credentials outside these two types, which
  // mirrors that. Clearing `all` would delete the credential too and make this
  // test assert something no real user would experience.
  await cdpB.send('Storage.clearDataForOrigin', {
    origin: `http://localhost:${WEB_PORT}`,
    storageTypes: 'indexeddb,local_storage',
  });
  // A hash-only navigation would not reload; the app must boot from scratch to
  // prove the wipe took effect.
  // A platform passkey is the *same* credential on every device of the user
  // (iCloud Keychain, Google Password Manager). The virtual authenticator does
  // not sync, so copying A's credential into B's authenticator models exactly
  // that — and only that. Nothing else is shared between the two profiles.
  const copied = await syncCredential(
    { cdp: cdpA, authenticatorId: authenticatorIdA },
    { cdp: cdpB, authenticatorId: authenticatorIdB },
  );
  expect(copied).toBeGreaterThan(0);

  await cdpB.send('Storage.clearDataForOrigin', {
    origin: `http://localhost:${WEB_PORT}`,
    storageTypes: 'indexeddb,local_storage',
  });
  // A hash-only navigation would not reload; the app must boot from scratch to
  // prove the wipe took effect.
  await pageB.reload();
  await expect(pageB.getByTestId('choose-restore')).toBeVisible();

  await pageB.getByTestId('choose-restore').click();
  await pageB.getByTestId('restore-name').fill(ACCOUNT_NAME);
  await pageB.getByTestId('restore-phrase').fill(phrase);
  await pageB.getByTestId('restore-submit').click();

  await expect(pageB.getByRole('heading', { name: '账户与设备' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(pageB.getByTestId('sync-notice')).toContainText('恢复');

  // Restored keys are enough to read what was written before the rotation.
  await syncNow(pageB);
  await pageB.goto('/#/notes');
  await expect(pageB.locator('.notes__title').filter({ hasText: SEED_TITLE })).toBeVisible({
    timeout: 30_000,
  });

  // A sees the restored device as a new one; the revoked one stays revoked.
  await openSync(pageA);
  await pageA.getByTestId('sync-now').click();
  await expect(pageA.getByTestId('last-sync')).not.toContainText('还没有同步过');
  await expect(pageA.getByTestId('device-list').locator('.devices__row')).toHaveCount(2);
});

test('surfaces an epoch the device cannot read instead of skipping it', async () => {
  // Injected directly into the relay's database: the client cannot produce a
  // batch under a key it does not have, and that is the point — this is the
  // "another device rotated while you were away" state.
  const db = new DatabaseSync(serviceDatabase());
  try {
    const account = db.prepare('SELECT id FROM accounts LIMIT 1').get() as { id: string };
    db.prepare(
      `INSERT INTO batches (id, account_id, device_id, seq_from, seq_to, epoch, nonce, ciphertext, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'forged-epoch-probe',
      account.id,
      'forged-epoch-probe',
      1,
      1,
      9,
      'bm9uY2UtZm9yLXByb2Jl',
      'Y2lwaGVydGV4dC1mb3ItcHJvYmU=',
      Date.now(),
    );
  } finally {
    db.close();
  }

  await openSync(pageB);
  await pageB.getByTestId('sync-now').click();
  await expect(pageB.getByTestId('unreadable-epochs')).toBeVisible({ timeout: 30_000 });
  await expect(pageB.getByTestId('unreadable-epochs')).toContainText('9');
  await expect(pageB.getByTestId('unreadable-epochs')).toContainText('读不出来');
});
