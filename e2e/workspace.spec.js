import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { bundleDigest, standardsEngine } from '../standards.js';

const content = JSON.parse(await readFile(new URL('../fixtures/isa.json', import.meta.url), 'utf8'));
const samplePhoto = content.entry.find(entry => entry.resource.resourceType === 'Media').resource.content;
const entry = (resourceType, id, fields = {}) => ({ fullUrl: `urn:uuid:${id}`, resource: { resourceType, id, ...fields } });
const upload = async (input, content, name) => input.setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(content) });

test('review OCT, inspect a seeded field and export both local findings', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Isa Wilkinson' })).toBeVisible();
  await page.getByRole('button', { name: 'Enlarge OCT scan' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect.poll(() => page.getByRole('dialog').getByRole('img').evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Enlarge OCT scan' })).toBeFocused();
  await page.getByRole('button', { name: /Unresolved resource reference/ }).click();
  await expect(page.getByRole('dialog').locator('.detail-path')).toHaveText(/\.encounter\.reference$/);
  await page.keyboard.press('Escape');
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export findings' }).click();
  const outcome = JSON.parse(await readFile(await (await pending).path(), 'utf8'));
  expect(outcome.resourceType).toBe('OperationOutcome');
  expect(outcome.issue).toHaveLength(2);
});

test('quarantine cross-chart images, reject malformed imports and clear uploaded records', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Isa Wilkinson' })).toBeVisible();
  await upload(page.locator('#file'), '{', 'invalid.json');
  await expect(page.locator('#notice')).toContainText('not valid JSON');
  const mixed = { resourceType: 'Bundle', type: 'collection', entry: [
    entry('Patient', 'a', { name: [{ given: ['Patient'], family: 'Alpha' }] }),
    entry('Patient', 'b', { name: [{ given: ['Patient'], family: 'Beta' }] }),
    entry('ImagingStudy', 'scan', { subject: { reference: 'Patient/b' }, status: 'available', procedureCode: [{ text: 'Beta study' }] }),
    entry('Media', 'picture', { status: 'completed', subject: { reference: 'Patient/a' },
      partOf: [{ reference: 'ImagingStudy/scan' }], content: samplePhoto })
  ] };
  await upload(page.locator('#file'), JSON.stringify(mixed), 'cross-chart.json');
  await expect(page.getByRole('heading', { name: 'Patient Alpha' })).toBeVisible();
  await expect(page.getByText('Image held for review', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'View study' })).toHaveCount(0);
  await expect(page.locator('#imaging img')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Imaging study belongs to another patient/ })).toBeVisible();
  await page.getByRole('button', { name: 'Clear imports' }).click();
  await expect(page.getByRole('heading', { name: 'Isa Wilkinson' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Patient Alpha/ })).toHaveCount(0);
});

test('standards reports only attach to the exact matching bundle', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Isa Wilkinson' })).toBeVisible();
  const report = { schemaVersion: 1, engine: standardsEngine, bundleSha256: await bundleDigest(content),
    outcome: { resourceType: 'OperationOutcome', issue: [{ severity: 'information', code: 'informational', diagnostics: 'Test report matches bundle.' }] } };
  await upload(page.locator('#standards-file'), JSON.stringify(report), 'report.json');
  await expect(page.locator('#notice')).toContainText('different bundle');
  await page.getByRole('button', { name: 'Restore unseeded demo' }).click();
  await page.getByRole('button', { name: /HL7 standards report.*11 errors/ }).click();
  await page.getByRole('button', { name: /The extension.*disability-adjusted-life-years/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.detail-path')).toHaveText('Bundle.entry[0].resource.extension[5]');
  await expect(dialog.locator('.field-value')).toContainText('Object or array shown below');
  await page.keyboard.press('Escape');
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export HL7 outcome' }).click();
  const outcome = JSON.parse(await readFile(await (await pending).path(), 'utf8'));
  expect(outcome).toMatchObject({ resourceType: 'OperationOutcome' });
  expect(outcome.issue.filter(issue => issue.severity === 'error')).toHaveLength(11);
  await upload(page.locator('#standards-file'), JSON.stringify(report), 'report.json');
  await expect(page.getByRole('button', { name: /Test report matches bundle/ })).toBeVisible();
  await page.getByRole('button', { name: 'Seed demo errors' }).click();
  await expect(page.getByRole('button', { name: /Test report matches bundle/ })).toHaveCount(0);
});

test('mobile layout and automated accessibility checks', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Isa Wilkinson' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const audit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(audit.violations).toEqual([]);
});

test('standalone release runs directly from a file URL', async ({ page }) => {
  await page.goto(new URL('../dist/Retina-Desk.html', import.meta.url).href);
  await expect(page.getByRole('heading', { name: 'Isa Wilkinson' })).toBeVisible();
  await expect.poll(() => page.locator('#imaging img').evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Restore unseeded demo' }).click();
  await expect(page.getByRole('button', { name: /HL7 standards report.*11 errors/ })).toBeVisible();
});

test('public demo exposes all three synthetic records and keeps file import disabled', async ({ page }) => {
  await page.goto(new URL('../dist/demo/index.html', import.meta.url).href);
  const roster = page.getByRole('complementary', { name: 'Patient roster' });
  await expect(roster.getByRole('button')).toHaveCount(3);
  for (const name of ['Clara Olivera', 'Marybelle Lubowitz', 'Isa Wilkinson']) {
    await roster.getByRole('button', { name: new RegExp(name) }).click();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    await expect.poll(() => page.locator('#imaging img').evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
  }
  await expect(page.getByRole('button', { name: 'Import bundle' })).toBeHidden();
  await expect(page.locator('#file')).toBeDisabled();
  await expect(page.locator('#standards-file')).toBeDisabled();
  await page.getByRole('button', { name: 'Restore unseeded demo' }).click();
  await page.getByRole('button', { name: /HL7 standards report.*11 errors/ }).click();
  await expect(page.getByRole('button', { name: 'Export HL7 outcome' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Attach HL7 report' })).toHaveCount(0);
});
