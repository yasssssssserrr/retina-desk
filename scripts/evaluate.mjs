import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { seedBundle, seedRules } from '../demo.js';
import { validate } from '../validator.js';

const root = new URL('../', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('fixtures/index.json', root), 'utf8'));
const signature = finding => `${finding.rule}:${finding.path}`;
const runs = [];

for (const item of manifest) {
  const clean = JSON.parse(await readFile(new URL(`fixtures/${item.file}.json`, root), 'utf8'));
  const checks = [{ rule: 'clean', bundle: clean, expected: [] }, ...seedRules.map(rule => ({
    rule, ...seedBundle(clean, [rule])
  }))];
  for (const { rule, bundle, expected } of checks) {
    const observed = validate(bundle, { selfContained: true });
    const keySets = [expected, observed].map(findings => new Set(findings.map(signature)));
    runs.push({ fixture: item.file, scenario: rule, expected, observed,
      truePositives: expected.filter(finding => keySets[1].has(signature(finding))).length,
      falsePositives: observed.filter(finding => !keySets[0].has(signature(finding))).length,
      falseNegatives: expected.filter(finding => !keySets[1].has(signature(finding))).length });
  }
}
const totals = {};
for (const name of ['truePositives', 'falsePositives', 'falseNegatives']) totals[name] = runs.reduce((sum, item) => sum + item[name], 0);
const safeRatio = (numerator, denominator) => denominator ? numerator / denominator : null;
const { truePositives: tp, falsePositives: fp, falseNegatives: fn } = totals;
const report = {
  fixtures: manifest.length, checks: runs.length, cleanControls: manifest.length, ...totals,
  precision: safeRatio(tp, tp + fp), recall: safeRatio(tp, tp + fn),
  match: 'Exact validation rule and Bundle field path.',
  scope: 'Deterministic seeded-error checks on curated synthetic FHIR examples.', runs
};
await mkdir(new URL('reports/', root), { recursive: true });
await writeFile(new URL('reports/validation-evaluation.json', root), `${JSON.stringify(report, null, 2)}\n`);
console.log(`${tp} seeded findings detected, ${fp} unexpected findings, ${fn} missed findings, ${manifest.length} clean controls.`);
if (fp || fn) process.exitCode = 1;
