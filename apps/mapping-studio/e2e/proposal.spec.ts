import { expect, test } from '@playwright/test';
import { addSmallSources, csv, goToStage, loadSmallTarget, openApp } from './helpers';

const PROPOSAL = {
  origin: 'upload',
  createdAt: '2026-11-24T10:00:00.000Z',
  items: [
    { sheet: 'Profit Center', field: 'Profit Center', kind: 'direct', sources: [{ table: 'CEPC', field: 'Profit Center' }], rationale: 'Same meaning.' },
    { sheet: 'Profit Center', field: 'Region', kind: 'direct', sources: [{ table: 'CEPC', field: 'Country' }], rationale: 'Country is close.' },
    { sheet: 'Profit Center', field: 'Language', kind: 'none', sources: [], rationale: 'No language in the source.' },
    { sheet: 'Company Codes', field: 'Company Code', kind: 'direct', sources: [{ table: 'CEPC_BUKRS', field: 'Company Code' }], rationale: 'Same meaning.' },
  ],
};
const file = (name: string, body: unknown) => ({
  name,
  mimeType: 'application/json',
  buffer: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
});

/** The tests assume the Claude bridge is off, whatever runs on this machine. */
test.beforeEach(async ({ page }) => {
  await page.route(/:5174\//, (route) => route.abort());
});

test.describe('Proposed mapping (M22)', () => {
  test('without target and sources the panel asks for them', async ({ page }) => {
    await openApp(page);
    await goToStage(page, 'map');
    await expect(page.getByText('Load a target structure first')).toBeVisible();
  });

  test('a proposal can be uploaded on screen; bands are counted; green is applied for review, then approved', async ({ page }) => {
    await openApp(page);
    await addSmallSources(page);
    await loadSmallTarget(page);
    await goToStage(page, 'map');
    await expect(page.getByTestId('proposal-bridge-off')).toBeVisible();
    await expect(page.getByTestId('proposal-run')).toBeDisabled();

    await page.getByTestId('proposal-file-input').setInputFiles(file('proposal.json', PROPOSAL));
    await expect(page.getByTestId('proposal-summary')).toBeVisible();
    await expect(page.getByTestId('count-green')).toContainText('2');
    await expect(page.getByTestId('count-na')).toContainText('1');

    await expect(page.getByTestId('stage-map-summary')).toContainText('0 of 6 fields mapped');
    await page.getByTestId('apply-green').click();
    await expect(page.getByTestId('stage-map-summary')).toContainText('2 of 6 fields mapped');
    await page.getByTestId('approve-green').click();
    await expect(page.getByTestId('stage-map-summary')).toContainText('2 of 6 fields mapped');

    const download = page.waitForEvent('download');
    await page.getByTestId('proposal-download').click();
    expect((await download).suggestedFilename()).toBe('mapping-proposal.json');
  });

  test('a broken proposal file is refused with a message', async ({ page }) => {
    await openApp(page);
    await addSmallSources(page);
    await loadSmallTarget(page);
    await goToStage(page, 'map');
    await page.getByTestId('proposal-file-input').setInputFiles(file('bad.json', '{nope'));
    await expect(page.getByTestId('proposal-message')).toContainText('not valid JSON');
  });
});

test.describe('Mapping sheet in Excel (M23)', () => {
  const SHEET = [
    'Sheet Name,Group Name,Field Description,Importance,Type,Length,Decimal,Target Field,Table,Field,Kind,Note,Confidence,Rationale',
    'Profit Center,,Profit Center,mandatory,Text,10,,Profit Center,CEPC,Profit Center,,,,',
    'Profit Center,,Region,,Text,,,Region,CEPC,Country,,,,',
    'Profit Center,,Language,,Text,,,Language,,,,,,',
    'Company Codes,,Company Code,mandatory,Text,4,,Company Code,CEPC_BUKRS,Company Code,,,,',
    'Company Codes,,Bogus,,Text,,,Bogus,CEPC,Country,,,,',
  ].join('\n');

  test('the mapping sheet downloads as Excel, and a filled copy uploads back and is applied', async ({ page }) => {
    await openApp(page);
    await addSmallSources(page);
    await loadSmallTarget(page);
    await goToStage(page, 'map');

    const download = page.waitForEvent('download');
    await page.getByTestId('sheet-download').click();
    expect((await download).suggestedFilename()).toBe('Mapping_Sheet.xlsx');

    await page.getByTestId('proposal-file-input').setInputFiles(csv('Mapping_Sheet.csv', SHEET));
    await expect(page.getByTestId('proposal-message')).toContainText('Read 3 mapped fields');
    await expect(page.getByTestId('sheet-warnings')).toContainText('Bogus');

    await expect(page.getByTestId('stage-map-summary')).toContainText('0 of 6 fields mapped');
    await page.getByTestId('apply-all-reviewed').click();
    await expect(page.getByTestId('stage-map-summary')).toContainText('3 of 6 fields mapped');
  });

  test('a file that is not a mapping sheet is refused', async ({ page }) => {
    await openApp(page);
    await addSmallSources(page);
    await loadSmallTarget(page);
    await goToStage(page, 'map');
    await page.getByTestId('proposal-file-input').setInputFiles(csv('x.csv', 'Foo,Bar\n1,2'));
    await expect(page.getByTestId('proposal-message')).toContainText('Sheet Name');
  });
});

test.describe('Learning memory (M24)', () => {
  test('approved mappings are remembered, and a later proposal can start from memory', async ({ page }) => {
    await openApp(page);
    await addSmallSources(page);
    await loadSmallTarget(page);
    await goToStage(page, 'map');
    await expect(page.getByTestId('memory-summary')).toContainText('0 customer and 0 general');
    await expect(page.getByTestId('memory-suggest')).toBeDisabled();

    await page.getByTestId('proposal-file-input').setInputFiles(file('proposal.json', PROPOSAL));
    await page.getByTestId('apply-green').click();
    await page.getByTestId('approve-green').click();
    await page.getByTestId('memory-remember').click();
    await expect(page.getByTestId('proposal-message')).toContainText('Remembered 2 approved mappings');
    await expect(page.getByTestId('memory-summary')).toContainText('2 customer and 2 general');

    // Start again from memory: clear the proposal, then suggest.
    await page.getByRole('button', { name: 'Clear' }).click();
    await expect(page.getByTestId('proposal-summary')).toHaveCount(0);
    await page.getByTestId('memory-suggest').click();
    await expect(page.getByTestId('proposal-message')).toContainText('3 fields suggested');
    await expect(page.getByTestId('proposal-summary')).toBeVisible();
    await page.getByTestId('band-green').click();
    await expect(page.getByTestId('band-list-green')).toContainText('Approved');
  });
});

test.describe('Styled mapping sheet (M25)', () => {
  test('the downloaded Excel file, styled with a title band, uploads back unchanged', async ({ page }, testInfo) => {
    await openApp(page);
    await addSmallSources(page);
    await loadSmallTarget(page);
    await goToStage(page, 'map');
    await page.getByTestId('proposal-file-input').setInputFiles(file('proposal.json', PROPOSAL));

    const download = page.waitForEvent('download');
    await page.getByTestId('sheet-download').click();
    const saved = testInfo.outputPath('Mapping_Sheet.xlsx');
    await (await download).saveAs(saved);

    await page.getByRole('button', { name: 'Clear' }).click();
    await expect(page.getByTestId('proposal-summary')).toHaveCount(0);
    await page.getByTestId('proposal-file-input').setInputFiles(saved);
    await expect(page.getByTestId('proposal-message')).toContainText('Read 4 mapped fields');
    await expect(page.getByTestId('count-green')).toContainText('2');
    await expect(page.getByTestId('count-na')).toContainText('1');
  });
});
