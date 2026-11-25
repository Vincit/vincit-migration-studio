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
});
