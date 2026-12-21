import { expect, test } from '@playwright/test';

test('quick capture keeps the draft, saves Markdown, restores focus and opens the note', async ({
  page,
}) => {
  await page.goto('/');
  const rail = page.getByRole('navigation', { name: '主导航' });
  const note = page.getByRole('textbox', { name: '快速笔记正文' });
  await expect(note).toBeFocused();
  await expect(page.getByRole('heading', { name: '首页' })).toHaveCount(0);
  await expect(page.getByText('本地工作区')).toHaveCount(0);
  await note.fill('Home upgrade capture');
  await note.press('Shift+Enter');
  await note.pressSequentially('**Markdown body**');
  await expect(note).toHaveValue('Home upgrade capture\n**Markdown body**');
  await note.dispatchEvent('compositionstart');
  await note.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(note).toHaveValue('Home upgrade capture\n**Markdown body**');
  await note.dispatchEvent('compositionend');
  await rail.getByRole('button', { name: 'AI', exact: true }).click();
  await rail.getByRole('button', { name: '首页' }).click();
  await expect(note).toHaveValue('Home upgrade capture\n**Markdown body**');
  await expect(note).toBeFocused();

  await note.press('Enter');
  await expect(note).toHaveValue('');
  await expect(note).toBeFocused();
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  await expect(page.getByRole('button', { name: /Home upgrade capture/ })).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath('home-capture-light.png'),
    animations: 'disabled',
  });

  const focus = rail.getByRole('button', { name: '进入沉浸模式' });
  await focus.click();
  const restore = page.getByRole('button', { name: '退出沉浸模式' });
  await expect(restore).toBeFocused();
  await expect(rail).not.toBeVisible();
  await restore.click();
  await expect(focus).toBeFocused();

  await page.getByRole('button', { name: '打开笔记' }).click();
  await expect(page).toHaveURL(/#\/notes\/.+/);
  const title = page.getByRole('textbox', { name: '标题' });
  await expect(title).toHaveValue('Home upgrade capture');
  await expect(page.locator('.ProseMirror strong')).toHaveText('Markdown body');
  await page.keyboard.press('Control+Shift+f');
  await expect(restore).toBeVisible();
  await expect(title).toHaveValue('Home upgrade capture');
  await page.keyboard.press('Control+Shift+f');
  await page.reload();
  await expect(title).toHaveValue('Home upgrade capture');
  await expect(page.locator('.ProseMirror strong')).toHaveText('Markdown body');
});

test('public surfaces switch languages in place and mobile immersion is reversible', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByTestId('toggle-language').click();
  const rail = page.getByRole('navigation', { name: 'Main navigation' });
  const note = page.getByRole('textbox', { name: 'Quick note text' });
  await expect(note).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Recent notes' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save note' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');

  await rail.getByRole('button', { name: 'Connectors' }).click();
  await expect(page.getByRole('heading', { name: 'Connectors' })).toBeVisible();
  await expect(page.getByText('No connector instances yet.')).toBeVisible();
  await expect(page.getByText('Web page', { exact: true }).first()).toBeVisible();

  await rail.getByRole('button', { name: 'AI', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'AI capabilities' })).toBeVisible();
  await expect(page.getByText('Disabled. No content is sent to a model service.')).toBeVisible();

  await rail.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Multi-device sync' })).toBeVisible();
  await expect(page.getByTestId('choose-create')).toContainText('Create account');
  await page.getByTestId('choose-restore').click();
  await expect(page.getByRole('heading', { name: 'Restore with recovery phrase' })).toBeVisible();
  await expect(page.getByText(/Recovery words alone cannot register/)).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath('settings-en.png'),
    animations: 'disabled',
  });

  await page.getByTestId('endpoint').fill('http://127.0.0.1:1');
  await page.getByTestId('endpoint-save').click();
  await expect(page.getByText('Unreachable', { exact: true })).toBeVisible();
  await page.getByTestId('choose-create').click();
  await page.getByTestId('account-name').fill('local-test-only');
  await page.getByTestId('create-account').click();
  await expect(page.getByRole('alert')).toContainText('Could not connect to the sync service');
  await page.getByTestId('toggle-language').click();
  await expect(page.getByRole('alert')).toContainText('连不上同步服务');
  await page.getByTestId('toggle-language').click();

  await rail.getByRole('button', { name: 'Home' }).click();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(note).toBeFocused();
  await note.fill('Keep this draft');
  await rail.getByRole('button', { name: 'Enter immersive mode' }).click();
  await expect(rail).not.toBeVisible();
  await expect(note).toHaveValue('Keep this draft');
  await page.screenshot({
    path: test.info().outputPath('home-mobile-immersive-dark.png'),
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'Exit immersive mode' }).click();
  await expect(rail).toBeVisible();
  await page.getByTestId('toggle-language').click();
  await expect(page.getByRole('textbox', { name: '快速笔记正文' })).toHaveValue('Keep this draft');
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
});

test('a persistence failure retains the draft and retry saves one note', async ({ page }) => {
  await page.goto('/');
  const note = page.getByRole('textbox', { name: '快速笔记正文' });
  await expect(note).toBeFocused();
  await page.evaluate(() => {
    const put = Reflect.get<IDBObjectStore, 'put'>(IDBObjectStore.prototype, 'put');
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if (this.name === 'snapshots') {
        IDBObjectStore.prototype.put = put;
        throw new DOMException('Injected snapshot write failure', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
  });
  await note.fill('Retryable Home note');
  await note.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('保存失败，草稿仍在。请重试。');
  await expect(note).toHaveValue('Retryable Home note');
  await note.press('Enter');
  await expect(note).toHaveValue('');
  await expect(page.getByRole('button', { name: /Retryable Home note/ })).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole('button', { name: /Retryable Home note/ })).toHaveCount(1);
});

test('an unsent draft survives reopening and a failed submission can be recovered', async ({
  page,
}) => {
  await page.goto('/');
  const note = page.getByRole('textbox', { name: '快速笔记正文' });
  const body = 'Durable quick draft\n  **keep indentation**';
  await note.fill(body);
  await page.reload();
  await expect(note).toHaveValue(body);
  await page.evaluate(() => {
    const put = Reflect.get<IDBObjectStore, 'put'>(IDBObjectStore.prototype, 'put');
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if (this.name === 'snapshots') {
        IDBObjectStore.prototype.put = put;
        throw new DOMException('Injected snapshot write failure', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
  });
  await note.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('保存失败，草稿仍在。请重试。');
  await page.reload();
  await expect(note).toHaveValue(body);
  await expect(page.getByRole('button', { name: /Durable quick draft/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '存为笔记' })).toBeEnabled();
  await note.press('Enter');
  await expect(note).toHaveValue('');
  await page.reload();
  await expect(note).toHaveValue('');
  await expect(page.getByRole('button', { name: /Durable quick draft/ })).toHaveCount(1);
});

test('reopening acknowledges a completed submission and preserves subsequently typed text', async ({
  page,
}) => {
  await page.goto('/');
  const note = page.getByRole('textbox', { name: '快速笔记正文' });
  const text = 'One completed note';
  await note.fill(text);
  await note.press('Enter');
  await expect(note).toHaveValue('');
  await page.getByRole('button', { name: '打开笔记' }).click();
  await expect(page).toHaveURL(/#\/notes\/.+/);
  const id = new URL(page.url()).hash.split('/').at(-1)!;
  // Simulate closing the process between durable DB save and draft acknowledgement.
  await page.evaluate(
    ({ id, text }) => {
      localStorage.setItem('stream.homeDraft.v1', JSON.stringify({ text, pending: { id, text } }));
    },
    { id, text },
  );
  await page.goto('/');
  await page.reload();
  await expect(note).toHaveValue('');
  await expect(page.getByRole('button', { name: /One completed note/ })).toHaveCount(1);

  await page.evaluate(
    ({ id, text }) => {
      localStorage.setItem(
        'stream.homeDraft.v1',
        JSON.stringify({ text: 'New unsent draft', pending: { id, text } }),
      );
    },
    { id, text },
  );
  await page.reload();
  await expect(note).toHaveValue('New unsent draft');
  await expect(page.getByRole('button', { name: '存为笔记' })).toBeEnabled();
  await expect(page.getByRole('button', { name: /One completed note/ })).toHaveCount(1);
});
