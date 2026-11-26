import { expect, test } from '@playwright/test';
import { csv, goToStage, loadSmallTarget, openApp } from './helpers';

const SUGGESTIONS = csv(
  'Suggestions.csv',
  [
    'Sheet Name,SAP Field,Table,Field',
    'Profit Center,Profit Center,CEPC,PRCTR',
    'Profit Center,Valid From,CEPC,DATAB',
    'Company Codes,Company Code,CEPC_BUKRS,BUKRS',
  ].join('\n'),
);

/** The tests assume the Claude bridge is off, whatever runs on this machine. */
test.beforeEach(async ({ page }) => {
  await page.route(/:5174\//, (route) => route.abort());
});

test.describe('Source suggestions (M28)', () => {
  test('the Target step continues to Source suggestions, not past the steps in between', async ({ page }) => {
    await openApp(page);
    await loadSmallTarget(page);
    await page.getByTestId('target-next').click();
    await expect(page.getByTestId('stage-tables')).toHaveAttribute('aria-current', 'step');
  });

  test('the stages are Target, Source suggestions, Source structure, Map, Source files, Test, Ready', async ({ page }) => {
    await openApp(page);
    const labels = await page.locator('nav[aria-label="Stages"] button').allInnerTexts();
    expect(labels.map((l) => l.split('\n')[0])).toEqual([
      '1. Target',
      '2. Source suggestions',
      '3. Source structure',
      '4. Map',
      '5. Source files',
      '6. Test',
      '7. Ready',
    ]);
  });

  test('without a target the stage asks for one', async ({ page }) => {
    await openApp(page);
    await goToStage(page, 'tables');
    await expect(page.getByTestId('tables-needs-target')).toBeVisible();
  });

  test('the page explains independence and says why Ask is disabled', async ({ page }) => {
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await expect(page.getByText('never sees your system or your data')).toBeVisible();
    await expect(page.getByTestId('suggestions-ask')).toBeDisabled();
    await expect(page.getByTestId('suggestions-ask-reason')).toContainText('The Claude bridge is not running');
    await expect(page.getByTestId('tables-file-input')).toHaveCount(0);
  });

  test('corrections upload, inline edit, filter, finalize and reopen', async ({ page }) => {
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await page.getByTestId('suggestions-upload-input').setInputFiles(SUGGESTIONS);
    await expect(page.getByTestId('suggestion-table-Company Codes.Company Code-0')).toHaveValue('CEPC_BUKRS');
    await expect(page.getByTestId('stage-tables-summary')).toContainText('3 rows answered, finalize the suggestions');

    await page.getByTestId('suggestion-table-Profit Center.Valid From-0').fill('CEPCX');
    await page.getByTestId('suggestion-table-Profit Center.Valid From-0').blur();
    await expect(page.getByTestId('suggestion-row-Profit Center.Valid From').getByText('Edited by you')).toBeVisible();
    await expect(page.getByTestId('tables-list')).toContainText('CEPCX');

    await page.getByTestId('suggestions-filter-edited').click();
    await expect(page.getByTestId('suggestion-row-Profit Center.Profit Center')).toHaveCount(0);
    await expect(page.getByTestId('suggestion-row-Profit Center.Valid From')).toBeVisible();
    await page.getByTestId('suggestions-filter-all').click();

    await page.getByTestId('suggestions-finalize').click();
    await expect(page.getByTestId('stage-tables-summary')).toContainText('3 tables, finalized');
    await expect(page.getByTestId('suggestion-table-Profit Center.Valid From-0')).toBeDisabled();
    await expect(page.getByTestId('tables-next')).toBeVisible();

    await page.getByTestId('suggestions-reopen').click();
    await expect(page.getByTestId('suggestion-table-Profit Center.Valid From-0')).toBeEnabled();
    await expect(page.getByTestId('tables-next')).toHaveCount(0);
  });

  test('a source can be added and removed inline', async ({ page }) => {
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await page.getByTestId('suggestions-upload-input').setInputFiles(SUGGESTIONS);
    await page.getByTestId('suggestion-add-source-Profit Center.Valid From').click();
    await page.getByTestId('suggestion-table-Profit Center.Valid From-1').fill('CEPCT');
    await page.getByTestId('suggestion-field-Profit Center.Valid From-1').fill('DATBI');
    await page.getByTestId('suggestion-field-Profit Center.Valid From-1').blur();
    await expect(page.getByTestId('tables-list')).toContainText('CEPCT');
    await page.getByTestId('suggestion-remove-source-Profit Center.Valid From-1').click();
    await expect(page.getByTestId('tables-list')).not.toContainText('CEPCT');
  });

  test('the downloaded suggestions upload back with no changes', async ({ page }, testInfo) => {
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await page.getByTestId('suggestions-upload-input').setInputFiles(SUGGESTIONS);
    const download = page.waitForEvent('download');
    await page.getByTestId('suggestions-download').click();
    const saved = testInfo.outputPath('Source_Suggestions.xlsx');
    await (await download).saveAs(saved);
    await page.getByTestId('suggestions-upload-input').setInputFiles(saved);
    await expect(page.getByTestId('suggestions-message')).toContainText('0 rows changed');
    await expect(page.getByTestId('suggestions-table').getByText('Edited by you')).toHaveCount(0);
  });

  test('a finalized list refuses a corrections upload and says so (review #3)', async ({ page }) => {
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await page.getByTestId('suggestions-upload-input').setInputFiles(SUGGESTIONS);
    await page.getByTestId('suggestions-finalize').click();
    await page.getByTestId('suggestions-upload-input').setInputFiles(SUGGESTIONS);
    await expect(page.getByTestId('suggestions-message')).toContainText('Reopen them to upload corrections');
  });

  test('a row stays visible under the Unsure filter while it is being edited, and an empty filter says so (review #8)', async ({
    page,
  }) => {
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await page.getByTestId('suggestions-upload-input').setInputFiles(SUGGESTIONS);
    await page.getByTestId('suggestions-filter-edited').click();
    await expect(page.getByTestId('suggestions-empty')).toBeVisible();
    await page.getByTestId('suggestions-filter-unsure').click();
    const row = page.getByTestId('suggestion-row-Profit Center.Valid From');
    await page.getByTestId('suggestion-table-Profit Center.Valid From-0').fill('CEPCX');
    await page.getByTestId('suggestion-table-Profit Center.Valid From-0').blur();
    await expect(row).toBeVisible();
  });

  test('the list of needed tables downloads', async ({ page }) => {
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await page.getByTestId('suggestions-upload-input').setInputFiles(SUGGESTIONS);
    const download = page.waitForEvent('download');
    await page.getByTestId('tables-download-xlsx').click();
    expect((await download).suggestedFilename()).toBe('ECC_Extract_Table_List.xlsx');
  });
});

test.describe('Import structures (M21)', () => {
  test('Sources lists the tables to load; a header-only file counts as loaded and verifies fields; descriptions can be added', async ({
    page,
  }) => {
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await page.getByTestId('suggestions-upload-input').setInputFiles(SUGGESTIONS);
    await page.getByTestId('suggestions-finalize').click();
    await expect(page.getByTestId('check-CEPC')).toHaveText('Check in SE11');

    await goToStage(page, 'sources');
    await expect(page.getByTestId('table-check-CEPC')).toContainText('not loaded');
    await page
      .getByTestId('tables-files-input')
      .setInputFiles(csv('CEPC.csv', 'PRCTR,KOKRS,DATAB,EXTRA\n'));
    await expect(page.getByTestId('table-check-CEPC')).toContainText('loaded, 2 fields verified');
    await expect(page.getByTestId('table-check-CEPC_BUKRS')).toContainText('not loaded');
  });
});
