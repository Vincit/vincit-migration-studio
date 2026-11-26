import { expect, test, type Page } from '@playwright/test';
import { csv, goToStage, loadSmallTarget, openApp, runTest } from './helpers';

const SUGGESTIONS = csv(
  'Suggestions.csv',
  [
    'Sheet Name,SAP Field,Table,Field',
    'Profit Center,Profit Center,CEPC,PRCTR',
    'Profit Center,Valid From,CEPC,DATAB',
    'Company Codes,Company Code,CEPC_BUKRS,BUKRS',
    'Company Codes,Profit Center,CEPC_BUKRS,PRCTR',
  ].join('\n'),
);
const STRUCTURE = csv(
  'structure.csv',
  'TABNAME,FIELDNAME,DDTEXT\nCEPC,PRCTR,Profit center\nCEPC,DATAB,Valid from\nCEPC_BUKRS,BUKRS,Company Code\nCEPC_BUKRS,PRCTR,Profit center',
);

test.beforeEach(async ({ page }) => {
  await page.route(/:5174\//, (route) => route.abort());
});

/** Map first from structure alone, then give the files. */
async function mappedFromStructure(page: Page) {
  await openApp(page);
  await loadSmallTarget(page);
  await goToStage(page, 'tables');
  await page.getByTestId('suggestions-upload-input').setInputFiles(SUGGESTIONS);
  await page.getByTestId('suggestions-finalize').click();
  await goToStage(page, 'structure');
  await page.getByTestId('structure-upload-input').setInputFiles(STRUCTURE);
  await page.getByTestId('generate-mapping').click();
}

test.describe('Run on attached data (M33)', () => {
  test('map from structure, attach files with reordered columns, then test and see the rows', async ({ page }) => {
    await mappedFromStructure(page);
    await goToStage(page, 'sources');
    await page.getByTestId('source-files-input').setInputFiles([
      csv('S4H_CEPC_20261105.csv', 'DATAB,PRCTR\n2026-01-01,P100\n2026-05-01,P200\n'),
      csv('CEPC_BUKRS.csv', 'PRCTR,BUKRS\nP100,FI01\nP200,FI02\n'),
    ]);
    await expect(page.getByTestId('files-row-CEPC')).toContainText('Received, 2 rows');
    await expect(page.getByTestId('stage-sources-summary')).not.toContainText('data not loaded');
    await runTest(page);
    await expect(page.getByTestId('run-structure-Profit Center')).toContainText('2 rows from 2 of 2 source rows');
    await expect(page.getByTestId('cell-1-Profit Center')).toHaveText('P100');
    await expect(page.getByTestId('cell-2-Profit Center')).toHaveText('P200');
  });

  test('testing before the files are attached says which tables have no rows', async ({ page }) => {
    await mappedFromStructure(page);
    await goToStage(page, 'test');
    await expect(page.getByTestId('test-no-data')).toContainText('CEPC');
    await expect(page.getByRole('button', { name: 'Run test' })).toBeDisabled();
  });
});
