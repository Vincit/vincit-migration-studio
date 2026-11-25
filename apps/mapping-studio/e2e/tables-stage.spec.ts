import { expect, test } from '@playwright/test';
import { csv, goToStage, loadSmallTarget, openApp } from './helpers';

const LIST = csv(
  'ECC_Extract_Table_List.csv',
  [
    'Order,Category,ECC Table,Description,Key Fields,Fields to Extract (SE16N),Suggested Selection,Join To,Mapping Sheets Used',
    '1,Master,CEPC,Profit center master,"MANDT, PRCTR","PRCTR, KOKRS, DATAB",Active only,CEPCT,Profit Center',
    '2,Master,CEPC_BUKRS,Company codes of profit center,"PRCTR","PRCTR, BUKRS",,CEPC,Company Codes',
  ].join('\n'),
);

/** The tests assume the Claude bridge is off, whatever runs on this machine. */
test.beforeEach(async ({ page }) => {
  await page.route(/:5174\//, (route) => route.abort());
});

test.describe('Tables stage (M20)', () => {
  test('the new order is Target, Tables, Sources, Map, Test, Ready', async ({ page }) => {
    await openApp(page);
    const labels = await page.locator('nav[aria-label="Stages"] button').allInnerTexts();
    expect(labels.map((l) => l.split('\n')[0])).toEqual([
      '1. Target',
      '2. Source suggestions',
      '3. Sources',
      '4. Map',
      '5. Test',
      '6. Ready',
    ]);
  });

  test('without a target the stage asks for one', async ({ page }) => {
    await openApp(page);
    await goToStage(page, 'tables');
    await expect(page.getByTestId('tables-needs-target')).toBeVisible();
  });

  test('a table list can be uploaded on screen, accepted and downloaded; the bridge being off is explained', async ({
    page,
  }) => {
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await expect(page.getByTestId('bridge-off')).toBeVisible();
    await expect(page.getByTestId('tables-run')).toBeDisabled();
    await expect(page.getByTestId('tables-file-input-zone')).toBeVisible();

    await page.getByTestId('tables-file-input').setInputFiles(LIST);
    const list = page.getByTestId('tables-list');
    await expect(list).toContainText('CEPC_BUKRS');
    await expect(page.getByTestId('stage-tables-summary')).toContainText('2 tables proposed');

    await page.getByTestId('tables-accept').click();
    await expect(page.getByTestId('stage-tables-summary')).toContainText('2 tables, 2 still to load');
    await expect(page.getByTestId('tables-missing')).toContainText('CEPC, CEPC_BUKRS');

    const download = page.waitForEvent('download');
    await page.getByTestId('tables-download-xlsx').click();
    expect((await download).suggestedFilename()).toBe('ECC_Extract_Table_List.xlsx');
  });

  test('a file without a Table column is refused with a message', async ({ page }) => {
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await page.getByTestId('tables-file-input').setInputFiles(csv('bad.csv', 'Foo,Bar\n1,2'));
    await expect(page.getByTestId('tables-message')).toContainText('Table');
  });
});

test.describe('Import structures (M21)', () => {
  test('Sources lists the tables to load; a header-only file counts as loaded and verifies fields; descriptions can be added', async ({
    page,
  }) => {
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await page.getByTestId('tables-file-input').setInputFiles(LIST);
    await page.getByTestId('tables-accept').click();
    await expect(page.getByTestId('check-CEPC')).toHaveText('Check in SE11');

    await goToStage(page, 'sources');
    await expect(page.getByTestId('table-check-CEPC')).toContainText('not loaded');
    await page
      .getByTestId('tables-files-input')
      .setInputFiles(csv('CEPC.csv', 'PRCTR,KOKRS,DATAB,EXTRA\n'));
    await expect(page.getByTestId('table-check-CEPC')).toContainText('loaded, 3 fields verified');
    await expect(page.getByTestId('table-check-CEPC_BUKRS')).toContainText('not loaded');

    await page
      .getByTestId('descriptions-input')
      .setInputFiles(csv('DD03T.csv', 'TABNAME,FIELDNAME,DDTEXT\nCEPC,PRCTR,Profit center'));
    await expect(page.getByText('Added descriptions to 0 tables and 1 fields.')).toBeVisible();

    await goToStage(page, 'tables');
    await expect(page.getByTestId('check-CEPC')).toHaveText('Verified (3)');
  });
});

test.describe('Styled table list (M25)', () => {
  test('the downloaded table list uploads back with the same tables', async ({ page }, testInfo) => {
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await page.getByTestId('tables-file-input').setInputFiles(LIST);
    await expect(page.getByTestId('tables-list')).toContainText('CEPC_BUKRS');

    const download = page.waitForEvent('download');
    await page.getByTestId('tables-download-xlsx').click();
    const saved = testInfo.outputPath('ECC_Extract_Table_List.xlsx');
    await (await download).saveAs(saved);

    await page.getByRole('button', { name: 'Clear' }).click();
    await expect(page.getByTestId('tables-list')).toHaveCount(0);
    await page.getByTestId('tables-file-input').setInputFiles(saved);
    await expect(page.getByTestId('tables-list')).toContainText('CEPC_BUKRS');
    await expect(page.getByTestId('stage-tables-summary')).toContainText('2 tables proposed');
  });
});

test.describe('Fill the Field List with Claude (M27)', () => {
  /** A stand-in for the bridge: answers every Field List row with ANLA and the same field name. */
  async function fakeBridge(page: import('@playwright/test').Page, failFirstRun = false) {
    let runs = 0;
    await page.route(/:5174\//, async (route) => {
      const url = route.request().url();
      const cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
      if (url.endsWith('/health')) return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ ok: true, jobs: [] }) });
      const input = JSON.parse(route.request().postData() ?? '{}') as { fieldList: { id: string; field: string }[] };
      if (url.endsWith('/preview')) {
        return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ ok: true, payloadJson: JSON.stringify(input, null, 2), prompt: 'p' }) });
      }
      runs++;
      if (failFirstRun && runs === 1) return route.fulfill({ status: 502, headers: cors, body: JSON.stringify({ error: 'Claude CLI exited with 1' }) });
      const output = {
        rows: input.fieldList.map((r) => ({ id: r.id, kind: 'direct', sources: [{ table: 'ANLA', field: r.field }], confidence: 'high', comments: `From ANLA ${r.field}.` })),
        tables: [{ table: 'ANLA', description: 'Asset master record segment' }],
      };
      return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ status: 'ok', output, issues: [], attempts: 1 }) });
    });
  }

  test('the preview shows the Field List, Claude fills every row, the table list is built from the answers, and the filled Field List downloads', async ({ page }) => {
    await fakeBridge(page);
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await expect(page.getByTestId('bridge-off')).toHaveCount(0);

    await page.getByTestId('tables-preview').click();
    await expect(page.getByTestId('tables-payload')).toContainText('fieldList');
    await page.getByTestId('tables-run').click();
    await expect(page.getByTestId('tables-message')).toContainText('Filled 6 rows');
    await expect(page.getByTestId('tables-list')).toContainText('ANLA');
    await expect(page.getByTestId('tables-list')).toContainText('Asset master record segment');
    await expect(page.getByTestId('stage-tables-summary')).toContainText('1 table proposed');

    const download = page.waitForEvent('download');
    await page.getByTestId('fill-download').click();
    expect((await download).suggestedFilename()).toBe('Field_List_Mapping.xlsx');

    await goToStage(page, 'map');
    await expect(page.getByTestId('proposal-summary')).toBeVisible();
    await expect(page.getByTestId('count-green')).toContainText('6');
  });

  test('a failed call keeps what is done and the button continues', async ({ page }) => {
    await fakeBridge(page, true);
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await page.getByTestId('tables-preview').click();
    await page.getByTestId('tables-run').click();
    await expect(page.getByTestId('tables-message')).toContainText('Press the button again');
    await page.getByTestId('tables-preview').click();
    await page.getByTestId('tables-run').click();
    await expect(page.getByTestId('tables-message')).toContainText('Filled 6 rows');
  });
});
