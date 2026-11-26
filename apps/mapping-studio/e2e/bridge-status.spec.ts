import { expect, test, type Page } from '@playwright/test';
import { openApp } from './helpers';

/** The dev server's /__bridge endpoints and the bridge itself are faked, so no real process is ever started or stopped. */
async function fake(page: Page, opts: { running: boolean; control?: boolean }) {
  const calls: string[] = [];
  let running = opts.running;
  await page.route(/:5174\//, (route) => (running ? route.fulfill({ json: { ok: true, jobs: ['map-assist'] } }) : route.abort()));
  await page.route(/\/__bridge\//, (route) => {
    if (opts.control === false) return route.fulfill({ status: 404, json: { error: 'x' } });
    const action = route.request().url().split('/').pop()!;
    calls.push(action);
    if (action === 'start' || action === 'restart') running = true;
    return route.fulfill({ json: { state: running ? 'running' : 'stopped', jobs: running ? ['map-assist'] : [] } });
  });
  return calls;
}

test.describe('Bridge status light (M36)', () => {
  test('a stopped bridge shows a grey light and Start, which starts it', async ({ page }) => {
    const calls = await fake(page, { running: false });
    await openApp(page);
    await expect(page.getByTestId('bridge-label')).toHaveText('Claude bridge: stopped');
    await expect(page.getByTestId('bridge-light')).toHaveAttribute('data-running', 'false');
    await page.getByTestId('bridge-start').click();
    await expect(page.getByTestId('bridge-label')).toHaveText('Claude bridge: running');
    expect(calls).toContain('start');
  });

  test('Restart asks first and does nothing on Cancel', async ({ page }) => {
    const calls = await fake(page, { running: true });
    await openApp(page);
    await expect(page.getByTestId('bridge-label')).toHaveText('Claude bridge: running');
    await page.getByTestId('bridge-restart').click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    expect(calls).not.toContain('restart');
    await page.getByTestId('bridge-restart').click();
    await page.getByTestId('bridge-restart-confirm').click();
    await expect(page.getByTestId('bridge-label')).toHaveText('Claude bridge: running');
    expect(calls).toContain('restart');
  });

  test('without dev-server control the light shows but there are no buttons', async ({ page }) => {
    await fake(page, { running: false, control: false });
    await openApp(page);
    await expect(page.getByTestId('bridge-label')).toHaveText('Claude bridge: stopped');
    await expect(page.getByTestId('bridge-start')).toHaveCount(0);
    await expect(page.getByTestId('bridge-restart')).toHaveCount(0);
  });
});
