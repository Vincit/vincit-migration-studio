import { expect, test, type Page } from '@playwright/test';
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
const FULL = csv('full.csv', 'TABNAME,FIELDNAME,DDTEXT\nCEPC,PRCTR,Profit center\nCEPC,DATAB,Valid from\nCEPC_BUKRS,BUKRS,Company Code');

test.beforeEach(async ({ page }) => {
  await page.route(/:5174\//, (route) => route.abort());
});

async function prefilled(page: Page) {
  await openApp(page);
  await loadSmallTarget(page);
  await goToStage(page, 'tables');
  await page.getByTestId('suggestions-upload-input').setInputFiles(SUGGESTIONS);
  await page.getByTestId('suggestions-finalize').click();
  await goToStage(page, 'structure');
  await page.getByTestId('structure-upload-input').setInputFiles(FULL);
  await page.getByTestId('generate-mapping').click();
}

test.describe('Map over structure-only tables (M31)', () => {
  test('pre-fill is optional and named so; Map is usable without it', async ({ page }) => {
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await page.getByTestId('suggestions-upload-input').setInputFiles(SUGGESTIONS);
    await page.getByTestId('suggestions-finalize').click();
    await goToStage(page, 'structure');
    await expect(page.getByTestId('generate-mapping')).toHaveText('Pre-fill from suggestions');
    await page.getByTestId('structure-upload-input').setInputFiles(FULL);
    // No pre-fill: the source tables are there as soon as the structure is.
    await goToStage(page, 'map');
    await page.getByRole('tab', { name: 'Visual Mapper' }).click();
    await expect(page.getByTestId('dataset-group-CEPC')).toBeVisible();
    await expect(page.getByTestId('stage-map-summary')).toContainText('0 of 6 fields mapped');
  });

  test('pre-fill again after a field left the structure asks before removing the mapping', async ({ page }) => {
    await prefilled(page);
    await expect(page.getByTestId('stage-map-summary')).toContainText('3 of 6 fields mapped');
    await page
      .getByTestId('structure-upload-input')
      .setInputFiles(csv('cepc.csv', 'TABNAME,FIELDNAME\nCEPC,PRCTR'));
    await expect(page.getByTestId('generate-removals')).toContainText('Profit Center.Valid From');
    await expect(page.getByTestId('stage-map-summary')).toContainText('3 of 6 fields mapped');
    await page.getByTestId('generate-confirm').click();
    await expect(page.getByTestId('stage-map-summary')).toContainText('2 of 6 fields mapped');
    await expect(page.getByTestId('generate-removals')).toHaveCount(0);
    // The rebuild can be undone (M37).
    await expect(page.getByTestId('undo-bar')).toContainText('Valid From');
    await page.getByTestId('undo-bar').getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByTestId('stage-map-summary')).toContainText('3 of 6 fields mapped');
  });

  test('the rebuild Undo goes away once the project changes, so it cannot wipe later work (M37 review)', async ({ page }) => {
    await prefilled(page);
    await page.getByTestId('structure-upload-input').setInputFiles(csv('cepc.csv', 'TABNAME,FIELDNAME\nCEPC,PRCTR'));
    await page.getByTestId('generate-confirm').click();
    await expect(page.getByTestId('undo-bar')).toBeVisible();
    await goToStage(page, 'map');
    await page.getByRole('tab', { name: 'Table' }).click();
    await page.getByTestId('row-Company Codes-Profit Center').click();
    await page.getByTestId('candidate-0').click();
    await page.getByRole('button', { name: 'Save mapping' }).click();
    await expect(page.getByTestId('undo-bar')).toHaveCount(0);
  });

  test('both Map views list the structure-built tables and no data blocks mapping', async ({ page }) => {
    await prefilled(page);
    await page.getByTestId('generate-open-map').click();
    await expect(page.getByRole('table', { name: 'Mapping table' })).toBeVisible();
    await page.getByRole('tab', { name: 'Visual Mapper' }).click();
    await expect(page.getByTestId('dataset-group-CEPC')).toBeVisible();
    await expect(page.getByTestId('dataset-group-CEPC_BUKRS')).toBeVisible();
    await expect(page.getByTestId('map-waiting')).toContainText('No data yet');
  });

  test('an unmapped target offers suggested sources and picking one saves a mapping', async ({ page }) => {
    await prefilled(page);
    await page.getByTestId('generate-open-map').click();
    await page.getByRole('tab', { name: 'Table' }).click();
    await page.getByTestId('row-Profit Center-Region').click();
    await expect(page.getByTestId('mapping-editor')).toBeVisible();
    // Region has nothing similar; the list is absent rather than empty.
    await expect(page.getByTestId('candidate-0')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByTestId('row-Company Codes-Profit Center').click();
    await expect(page.getByTestId('candidate-0')).toContainText('PRCTR');
    await page.getByTestId('candidate-0').click();
    await page.getByRole('button', { name: 'Save mapping' }).click();
    await expect(page.getByTestId('stage-map-summary')).toContainText('4 of 6 fields mapped');
  });

  test('tables without a structure are listed as waiting', async ({ page }) => {
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await page.getByTestId('suggestions-upload-input').setInputFiles(SUGGESTIONS);
    await page.getByTestId('suggestions-finalize').click();
    await goToStage(page, 'structure');
    await page.getByTestId('structure-upload-input').setInputFiles(csv('cepc.csv', 'TABNAME,FIELDNAME\nCEPC,PRCTR'));
    await page.getByTestId('generate-mapping').click();
    await page.getByTestId('generate-open-map').click();
    await expect(page.getByTestId('map-waiting')).toContainText('CEPC_BUKRS');
  });

  test('the Map says when tables were not updated because a rebuild would remove something (review #2a)', async ({ page }) => {
    await prefilled(page);
    await page.getByTestId('structure-upload-input').setInputFiles(csv('cepc.csv', 'TABNAME,FIELDNAME\nCEPC,PRCTR'));
    await page.getByTestId('generate-open-map').click();
    await expect(page.getByTestId('map-waiting')).toContainText('not updated');
    await expect(page.getByTestId('map-waiting')).toContainText('Profit Center.Valid From');
    await expect(page.getByTestId('stage-map-summary')).toContainText('3 of 6 fields mapped');
  });
});

