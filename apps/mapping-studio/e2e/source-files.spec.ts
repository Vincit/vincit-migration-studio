import { expect, test, type Page } from '@playwright/test';
import { csv, goToStage, loadSmallTarget, openApp } from './helpers';

const SUGGESTIONS = csv(
  'Suggestions.csv',
  ['Sheet Name,SAP Field,Table,Field', 'Profit Center,Profit Center,CEPC,PRCTR', 'Profit Center,Valid From,CEPC,DATAB'].join('\n'),
);
const STRUCTURE = csv('structure.csv', 'TABNAME,FIELDNAME,DDTEXT\nCEPC,PRCTR,Profit center\nCEPC,DATAB,Valid from');

test.beforeEach(async ({ page }) => {
  await page.route(/:5174\//, (route) => route.abort());
});

async function withTables(page: Page) {
  await openApp(page);
  await loadSmallTarget(page);
  await goToStage(page, 'tables');
  await page.getByTestId('suggestions-upload-input').setInputFiles(SUGGESTIONS);
  await page.getByTestId('suggestions-finalize').click();
  await goToStage(page, 'structure');
  await page.getByTestId('structure-upload-input').setInputFiles(STRUCTURE);
  await goToStage(page, 'sources');
}

test.describe('Source files (M32)', () => {
  test('a file with reordered columns attaches by name and shows the report', async ({ page }) => {
    await withTables(page);
    await expect(page.getByTestId('files-row-CEPC')).toContainText('Missing');
    await page.getByTestId('source-files-input').setInputFiles(csv('S4H_CEPC_20261105.csv', 'DATAB,PRCTR\n2026-01-01,P1\n2026-02-01,P2\n'));
    await expect(page.getByTestId('files-row-CEPC')).toContainText('Received, 2 rows');
    await expect(page.getByTestId('files-report-CEPC')).toContainText('Matched 2 of 2 fields');
  });

  test('missing and extra columns are reported and an extra one can be matched by hand', async ({ page }) => {
    await withTables(page);
    await page.getByTestId('source-files-input').setInputFiles(csv('CEPC.csv', 'PRCTR,Start\nP1,2026-01-01\n'));
    const report = page.getByTestId('files-report-CEPC');
    await expect(report).toContainText('Matched 1 of 2 fields');
    await expect(report).toContainText('Missing in the file: DATAB');
    await expect(report).toContainText('Start');
    await page.getByTestId('extra-CEPC-0').selectOption({ label: 'DATAB' });
    await expect(report).toContainText('Matched 2 of 2 fields');
    await expect(report).not.toContainText('Missing in the file');
  });

  test('a file for no table is listed and can be assigned', async ({ page }) => {
    await withTables(page);
    await page.getByTestId('source-files-input').setInputFiles(csv('Centers.csv', 'PRCTR,DATAB\nP1,2026-01-01\n'));
    await expect(page.getByTestId('files-unmatched')).toContainText('Centers');
    await expect(page.getByTestId('files-row-CEPC')).toContainText('Missing');
    await page.getByTestId('assign-0').selectOption({ label: 'CEPC' });
    await expect(page.getByTestId('files-row-CEPC')).toContainText('Received, 1 rows');
    await expect(page.getByTestId('files-unmatched')).toHaveCount(0);
  });

  test('a file named like a structure table adds no second table', async ({ page }) => {
    await withTables(page);
    await page.getByTestId('source-files-input').setInputFiles(csv('CEPC.csv', 'PRCTR,DATAB\nP1,2026-01-01\n'));
    await expect(page.getByTestId('files-row-CEPC')).toContainText('Received');
    await expect(page.getByTestId('dataset-CEPC')).toHaveCount(1);
  });
});
