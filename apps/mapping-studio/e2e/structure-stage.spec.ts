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

test.beforeEach(async ({ page }) => {
  await page.route(/:5174\//, (route) => route.abort());
});

async function finalized(page: import('@playwright/test').Page) {
  await openApp(page);
  await loadSmallTarget(page);
  await goToStage(page, 'tables');
  await page.getByTestId('suggestions-upload-input').setInputFiles(SUGGESTIONS);
  await page.getByTestId('suggestions-finalize').click();
  await goToStage(page, 'structure');
}

test.describe('Source structure (M29)', () => {
  test('without finalized suggestions the stage asks for them', async ({ page }) => {
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'structure');
    await expect(page.getByTestId('structure-needs-suggestions')).toBeVisible();
  });

  test('a structure file for one of two tables shows what is received and what is missing', async ({ page }) => {
    await finalized(page);
    await page
      .getByTestId('structure-upload-input')
      .setInputFiles(csv('S.csv', 'TABNAME,FIELDNAME,DDTEXT,LENG\nCEPC,PRCTR,Profit Center,000010\nCEPC,.INCLUDE,,'));
    await expect(page.getByTestId('structure-status')).toContainText('Received 1 of 2 tables');
    await expect(page.getByTestId('structure-missing')).toContainText('CEPC_BUKRS');
    await expect(page.getByTestId('stage-structure-summary')).toContainText('Received 1 of 2 tables');
    await expect(page.getByTestId('structure-fields-summary')).toContainText('1 fields in 1 tables, 1 with a description');
  });

  test('the detected columns are shown and can be changed', async ({ page }) => {
    await finalized(page);
    await page
      .getByTestId('structure-upload-input')
      .setInputFiles(csv('S.csv', 'TABNAME,FIELDNAME,DDTEXT,LENG\nCEPC,PRCTR,Profit Center,000010'));
    await expect(page.getByTestId('structure-column-table')).toHaveValue('TABNAME');
    await expect(page.getByTestId('structure-column-description')).toHaveValue('DDTEXT');
    await expect(page.getByTestId('structure-column-userLength')).toHaveValue('LENG');
    await page.getByTestId('structure-column-description').selectOption('(none)');
    await expect(page.getByTestId('structure-fields-summary')).toContainText('0 with a description');
  });

  test('a file without Table and Field columns is refused and names what it found', async ({ page }) => {
    await finalized(page);
    await page.getByTestId('structure-upload-input').setInputFiles(csv('bad.csv', 'Foo,Bar\n1,2'));
    await expect(page.getByTestId('structure-message')).toContainText('Foo, Bar');
  });

  test('the list of needed tables downloads', async ({ page }) => {
    await finalized(page);
    const download = page.waitForEvent('download');
    await page.getByTestId('structure-download-list').click();
    expect((await download).suggestedFilename()).toBe('Needed_Tables.xlsx');
  });

  test('a file nobody recognises can be mapped by hand and saved as a template for the next file', async ({ page }) => {
    await finalized(page);
    await page.getByTestId('structure-upload-input').setInputFiles(csv('odd.csv', 'Tbl,Fld,Txt\nCEPC,PRCTR,Profit Center'));
    await expect(page.getByTestId('structure-message')).toContainText('Tbl, Fld, Txt');
    await page.getByTestId('structure-column-table').selectOption('Tbl');
    await page.getByTestId('structure-column-field').selectOption('Fld');
    await page.getByTestId('structure-column-description').selectOption('Txt');
    await expect(page.getByTestId('structure-status')).toContainText('Received 1 of 2 tables');
    await page.getByTestId('structure-template-name').fill('my export');
    await page.getByTestId('structure-template-save').click();

    await page.getByTestId('structure-upload-input').setInputFiles(csv('next.csv', 'Tbl,Fld,Txt\nCEPC_BUKRS,BUKRS,Company Code'));
    await expect(page.getByTestId('structure-message')).toContainText('Template applied: my export');
    await expect(page.getByTestId('structure-status')).toContainText('Received 2 of 2 tables');
    await expect(page.getByTestId('structure-fields-summary')).toContainText('2 with a description');
  });

  test('structures from several files add up (review #2)', async ({ page }) => {
    await finalized(page);
    await page.getByTestId('structure-upload-input').setInputFiles(csv('a.csv', 'TABNAME,FIELDNAME\nCEPC,PRCTR'));
    await expect(page.getByTestId('structure-status')).toContainText('Received 1 of 2 tables');
    await page.getByTestId('structure-upload-input').setInputFiles(csv('b.csv', 'TABNAME,FIELDNAME\nCEPC_BUKRS,BUKRS'));
    await expect(page.getByTestId('structure-status')).toContainText('Received 2 of 2 tables');
    await expect(page.getByTestId('stage-structure-summary')).toContainText('2 tables received');
  });

  test('Next on the suggestions screen leads to Source structure (review #8)', async ({ page }) => {
    await openApp(page);
    await loadSmallTarget(page);
    await goToStage(page, 'tables');
    await page.getByTestId('suggestions-upload-input').setInputFiles(SUGGESTIONS);
    await page.getByTestId('suggestions-finalize').click();
    await page.getByTestId('tables-next').click();
    await expect(page.getByTestId('structure-download-list')).toBeVisible();
  });

  test('Generate mapping is disabled with a reason until a structure is received (M30)', async ({ page }) => {
    await finalized(page);
    await expect(page.getByTestId('generate-mapping')).toBeDisabled();
    await expect(page.getByTestId('generate-reason')).toContainText('No structure received yet');
  });

  test('Generate mapping fills the Map from the suggestions and the structure, with no data loaded (M30)', async ({ page }) => {
    await finalized(page);
    await page
      .getByTestId('structure-upload-input')
      .setInputFiles(csv('S.csv', 'TABNAME,FIELDNAME,DDTEXT\nCEPC,PRCTR,Profit center\nCEPC,DATAB,Valid from'));
    await page.getByTestId('generate-mapping').click();
    await expect(page.getByTestId('generate-summary')).toContainText('2 mapped for review');
    await expect(page.getByTestId('generate-summary')).toContainText('CEPC_BUKRS');
    await expect(page.getByTestId('stage-map-summary')).toContainText('2 of 6 fields mapped');
    await page.getByTestId('generate-open-map').click();
    await expect(page.getByRole('table', { name: 'Mapping table' })).toBeVisible();
  });

  test('a suggested field the structure lacks is a near-miss; fixing it with Claude needs the bridge (M30)', async ({ page }) => {
    await finalized(page);
    await page.getByTestId('structure-upload-input').setInputFiles(csv('S.csv', 'TABNAME,FIELDNAME\nCEPC,PRCTR\nCEPC,KOKRS'));
    await page.getByTestId('generate-mapping').click();
    await expect(page.getByTestId('gaps-count')).toContainText('1');
    await expect(page.getByTestId('gaps-run')).toBeDisabled();
    await expect(page.getByTestId('gaps-reason')).toContainText('The Claude bridge is not running');
  });

  test('the generated mapping downloads as the mapping sheet (M30)', async ({ page }) => {
    await finalized(page);
    await page.getByTestId('structure-upload-input').setInputFiles(csv('S.csv', 'TABNAME,FIELDNAME\nCEPC,PRCTR'));
    await page.getByTestId('generate-mapping').click();
    const download = page.waitForEvent('download');
    await page.getByTestId('generate-download').click();
    expect((await download).suggestedFilename()).toBe('Mapping_Sheet.xlsx');
  });
});
