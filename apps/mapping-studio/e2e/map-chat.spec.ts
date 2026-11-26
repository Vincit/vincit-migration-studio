import { expect, test, type Page } from '@playwright/test';
import { csv, goToStage, loadSmallTarget, openApp } from './helpers';

const SUGGESTIONS = csv('S.csv', ['Sheet Name,SAP Field,Table,Field', 'Profit Center,Profit Center,CEPC,PRCTR', 'Profit Center,Valid From,CEPC,DATAB'].join('\n'));
const STRUCTURE = csv('structure.csv', 'TABNAME,FIELDNAME,DDTEXT\nCEPC,PRCTR,Profit center\nCEPC,DATAB,Valid from\nCEPC,REGIO,Region');

type Change = { sheet: string; field: string; action: string; source?: { table: string; field: string }; constantText?: string; why: string };

/** The bridge, faked in the browser: health, preview and one answer. */
async function fakeBridge(page: Page, answer: { reply: string; changes: Change[] }, seen: { bodies: string[] } = { bodies: [] }) {
  await page.route(/:5174\//, async (route) => {
    const url = route.request().url();
    if (url.endsWith('/health')) return route.fulfill({ json: { ok: true, jobs: ['map-assist'] } });
    if (url.endsWith('/jobs/map-assist/preview')) {
      const body = route.request().postData() ?? '';
      return route.fulfill({ json: { ok: true, payloadJson: body, prompt: `PROMPT ${body}` } });
    }
    if (url.endsWith('/jobs/map-assist/run')) {
      seen.bodies.push(route.request().postData() ?? '');
      return route.fulfill({ json: { status: 'ok', output: answer, issues: [], attempts: 1 } });
    }
    return route.abort();
  });
}

async function openChat(page: Page) {
  await page.getByTestId('chat-toggle').click();
  await expect(page.getByTestId('chat-input')).toBeVisible();
}

async function onMap(page: Page) {
  await openApp(page);
  await loadSmallTarget(page);
  await goToStage(page, 'tables');
  await page.getByTestId('suggestions-upload-input').setInputFiles(SUGGESTIONS);
  await page.getByTestId('suggestions-finalize').click();
  await goToStage(page, 'structure');
  await page.getByTestId('structure-upload-input').setInputFiles(STRUCTURE);
  await goToStage(page, 'map');
}

test.describe('Map chat (M34)', () => {
  test('without the bridge the chat says so and keeps what was typed', async ({ page }) => {
    await page.route(/:5174\//, (route) => route.abort());
    await onMap(page);
    await openChat(page);
    await expect(page.getByTestId('chat-offline')).toBeVisible();
    await page.getByTestId('chat-input').fill('Where does Region come from?');
    await expect(page.getByTestId('chat-send')).toBeDisabled();
    await expect(page.getByTestId('chat-input')).toHaveValue('Where does Region come from?');
  });

  test('a bridge started later is found with Check again', async ({ page }) => {
    await page.route(/:5174\//, (route) => route.abort());
    await onMap(page);
    await openChat(page);
    await expect(page.getByTestId('chat-offline')).toBeVisible();
    await page.unroute(/:5174\//);
    await fakeBridge(page, { reply: 'ok', changes: [] });
    // A slow earlier check may already have found the bridge; either way the offline note must go.
    await page.getByTestId('chat-recheck').click({ timeout: 3000 }).catch(() => undefined);
    await expect(page.getByTestId('chat-offline')).toHaveCount(0);
    await page.getByTestId('chat-input').fill('hello');
    await expect(page.getByTestId('chat-send')).toBeEnabled();
  });

  test('a question about the selected field gives a reply and a card; Apply makes a needs-review mapping, Skip drops the card', async ({ page }) => {
    await fakeBridge(page, {
      reply: 'Region comes from REGIO.',
      changes: [
        { sheet: 'Profit Center', field: 'Region', action: 'setDirect', source: { table: 'CEPC', field: 'REGIO' }, why: 'Same meaning.' },
        { sheet: 'Profit Center', field: 'Language', action: 'setConstant', constantText: 'EN', why: 'Default language.' },
      ],
    });
    await onMap(page);
    await page.getByTestId('row-Profit Center-Region').click();
    await page.keyboard.press('Escape');
    await openChat(page);
    await expect(page.getByTestId('chat-scope')).toContainText('Region');
    await page.getByTestId('chat-input').fill('Where does Region come from?');
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('chat-message-1')).toContainText('Region comes from REGIO.');
    await expect(page.getByTestId('chat-card-0')).toContainText('CEPC.REGIO');
    await page.getByTestId('chat-apply-0').click();
    await expect(page.getByTestId('chat-card-0')).toContainText('Applied');
    await expect(page.getByTestId('status-Profit Center-Region')).toContainText('Needs review');
    await page.getByTestId('chat-skip-1').click();
    await expect(page.getByTestId('chat-card-1')).toContainText('Skipped');
    await expect(page.getByTestId('status-Profit Center-Language')).not.toContainText('Needs review');
  });

  test('a card for an approved row nobody asked about is not shown, and the chat says so; Apply all applies the rest', async ({ page }) => {
    await fakeBridge(page, {
      reply: 'Two ideas.',
      changes: [
        { sheet: 'Profit Center', field: 'Profit Center', action: 'remove', why: 'Cleanup.' },
        { sheet: 'Profit Center', field: 'Region', action: 'setDirect', source: { table: 'CEPC', field: 'REGIO' }, why: 'Same meaning.' },
        { sheet: 'Profit Center', field: 'Language', action: 'setConstant', constantText: 'EN', why: 'Default.' },
      ],
    });
    await onMap(page);
    // A mapping the user made by hand in the editor counts as approved.
    await page.getByTestId('row-Profit Center-Profit Center').click();
    await page.getByTestId('candidate-0').click();
    await page.getByRole('button', { name: 'Save mapping' }).click();
    await expect(page.getByTestId('status-Profit Center-Profit Center')).toContainText('Mapped');
    await openChat(page);
    // The field just edited is in scope; asking about the whole structure is a different question.
    await page.getByTestId('chat-whole-structure').click();
    await expect(page.getByTestId('chat-scope')).toContainText('Structure: Profit Center');
    await page.getByTestId('chat-input').fill('suggest the rest');
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('chat-dropped')).toContainText('approved');
    await page.getByTestId('chat-apply-all').click();
    await expect(page.getByTestId('status-Profit Center-Region')).toContainText('Needs review');
    await expect(page.getByTestId('status-Profit Center-Language')).toContainText('Needs review');
    await expect(page.getByTestId('status-Profit Center-Profit Center')).not.toContainText('Needs review');
  });

  test('the preview shows what is sent: structure and the question, no row values', async ({ page }) => {
    const seen = { bodies: [] as string[] };
    await fakeBridge(page, { reply: 'ok', changes: [] }, seen);
    await onMap(page);
    await openChat(page);
    await page.getByTestId('chat-input').fill('Is anything missing?');
    await page.getByTestId('chat-preview-toggle').click();
    const preview = page.getByTestId('chat-preview');
    await expect(preview).toContainText('Is anything missing?');
    await expect(preview).toContainText('REGIO');
    await expect(preview).not.toContainText('"rows"');
  });

  test('the conversation stays after leaving the Map; Undo puts the mapping back (M35)', async ({ page }) => {
    await fakeBridge(page, {
      reply: 'Region comes from REGIO.',
      changes: [{ sheet: 'Profit Center', field: 'Region', action: 'setDirect', source: { table: 'CEPC', field: 'REGIO' }, why: 'Same meaning.' }],
    });
    await onMap(page);
    await page.getByTestId('row-Profit Center-Region').click();
    await page.keyboard.press('Escape');
    await openChat(page);
    await page.getByTestId('chat-input').fill('Where does Region come from?');
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('chat-message-1')).toContainText('REGIO');
    await page.getByTestId('chat-apply-0').click();
    await expect(page.getByTestId('status-Profit Center-Region')).toContainText('Needs review');
    // Leaving the Map and coming back keeps the conversation.
    await goToStage(page, 'structure');
    await goToStage(page, 'map');
    await openChat(page);
    await expect(page.getByTestId('chat-message-0')).toContainText('Where does Region come from?');
    await expect(page.getByTestId('chat-card-0')).toContainText('Applied');
    // Undo restores the state before the card.
    await page.getByTestId('chat-undo-0').click();
    await expect(page.getByTestId('chat-card-0')).toContainText('Undone');
    await expect(page.getByTestId('status-Profit Center-Region')).not.toContainText('Needs review');
    // Clear removes the conversation, not the mappings.
    await page.getByTestId('chat-clear').click();
    await expect(page.getByTestId('chat-message-0')).toHaveCount(0);
  });

  test('a running question can be cancelled and the text stays (M37)', async ({ page }) => {
    await page.route(/:5174\//, async (route) => {
      const url = route.request().url();
      if (url.endsWith('/health')) return route.fulfill({ json: { ok: true, jobs: ['map-assist'] } });
      // The answer never comes; only Cancel ends the wait.
      if (url.endsWith('/jobs/map-assist/run')) return new Promise<void>(() => undefined);
      return route.abort();
    });
    await onMap(page);
    await openChat(page);
    await page.getByTestId('chat-input').fill('Where does Region come from?');
    await page.getByTestId('chat-send').click();
    await page.getByTestId('chat-cancel').click();
    await expect(page.getByTestId('chat-error')).toContainText('Cancelled');
    await expect(page.getByTestId('chat-input')).toHaveValue('Where does Region come from?');
    await expect(page.getByTestId('chat-send')).toBeEnabled();
    await expect(page.getByTestId('chat-message-0')).toHaveCount(0);
  });
});
