import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { indexBundle, parseBundle, imageStatus } from '../fhir.js';
import { validate, operationOutcome } from '../validator.js';
import { buildTimeline, formatDate } from '../timeline.js';
import { seedBundle, seedRules } from '../demo.js';
import { bundleDigest, readStandardsReport, standardsEngine } from '../standards.js';

const specimen = async name => JSON.parse(await readFile(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'));
const entry = (resourceType, id, fields = {}, fullUrl = `urn:uuid:${id}`) => ({ fullUrl, resource: { resourceType, id, ...fields } });
const bundle = (...entry) => ({ resourceType: 'Bundle', type: 'collection', entry });
const observation = (id, fields = {}) => entry('Observation', id, { status: 'final', code: { text: 'Visual acuity' }, ...fields });

test('bundle parser handles BOMs, invalid JSON and an invalid root', () => {
  assert.equal(parseBundle('\uFEFF{"resourceType":"Bundle","type":"collection"}').type, 'collection');
  assert.throws(() => parseBundle('{'), /not valid JSON/);
  assert.throws(() => parseBundle('{"resourceType":"Patient"}'), /root resourceType/);
  assert.equal(validate({ resourceType: 'Bundle', type: 'collection', entry: {} })[0].rule, 'entry-array');
  assert.doesNotThrow(() => validate(bundle(entry('__proto__', 'safe'), null)));
});

test('resolves contained, exact, relative and version-specific references within the correct namespace', () => {
  const doc = bundle(
    entry('Patient', 'p1', { meta: { versionId: 'v1' } }, 'https://one.example/r4/Patient/p1'),
    entry('Patient', 'p1', { meta: { versionId: 'v2' } }, 'https://one.example/r4/Patient/p1'),
    entry('Patient', 'p1', {}, 'https://two.example/r4/Patient/p1'),
    entry('Observation', 'o', { contained: [{ resourceType: 'Device', id: 'device' }] }, 'https://one.example/r4/Observation/o')
  );
  const context = indexBundle(doc);
  const from = context.records[3];
  assert.equal(context.resolve('Patient/p1', from).status, 'ambiguous');
  assert.equal(context.resolve('Patient/p1/_history/v2', from).record.index, 1);
  assert.equal(context.resolve('#device', from).resource.resourceType, 'Device');
  assert.equal(context.resolve('https://two.example/r4/Patient/p1', from).record.index, 2);
  assert.equal(context.resolve('https://elsewhere.example/r4/Patient/p1', from).status, 'external');
  assert.equal(context.resolve('Patient/p1/_history/v9', from).status, 'missing');
});

test('findings distinguish missing local URNs, relative and external references', () => {
  const doc = bundle(
    observation('1', { subject: { reference: 'Patient/missing' } }),
    observation('2', { subject: { reference: 'urn:uuid:missing' } }),
    observation('3', { subject: { reference: 'https://elsewhere.example/Patient/remote' } })
  );
  assert.deepEqual(validate(doc).map(item => [item.entryIndex, item.severity]), [[1, 'error'], [0, 'warning']]);
  assert.deepEqual(validate(doc, { selfContained: true }).map(item => item.severity), ['error', 'error']);
});

test('cross-patient encounters stay distinct even with absolute references', () => {
  const first = entry('Patient', 'p1');
  const second = entry('Patient', 'p2');
  const visit = entry('Encounter', 'e', { status: 'finished', class: { code: 'AMB' }, subject: { reference: first.fullUrl } });
  const result = observation('o', { subject: { reference: second.fullUrl }, encounter: { reference: visit.fullUrl } });
  const doc = bundle(first, second, visit, result);
  assert.equal(validate(doc)[0].rule, 'encounter-patient');
  assert.deepEqual(buildTimeline(doc, 0).events.map(event => event.index), [2]);
  assert.deepEqual(buildTimeline(doc, 1).events.map(event => event.index), [3]);
  assert.equal(buildTimeline(doc, 1).events[0].encounterIndex, null);
});

test('a same-ID patient on another server cannot leak imaging metadata or preview bytes', async () => {
  const picture = (await specimen('isa')).entry.find(item => item.resource.resourceType === 'Media').resource.content;
  const serverA = 'https://one.example/r4';
  const serverB = 'https://two.example/r4';
  const doc = bundle(
    entry('Patient', 'shared-id', {}, `${serverA}/Patient/shared-id`),
    entry('Patient', 'shared-id', {}, `${serverB}/Patient/shared-id`),
    entry('ImagingStudy', 'scan', { subject: { reference: 'Patient/shared-id' }, status: 'available',
      started: '2025-03-01', procedureCode: [{ text: 'Private study title' }] }, `${serverB}/ImagingStudy/scan`),
    entry('Media', 'image', { subject: { reference: 'Patient/shared-id' }, status: 'completed',
      content: picture, partOf: [{ reference: `${serverB}/ImagingStudy/scan` }] }, `${serverA}/Media/image`)
  );
  const finding = validate(doc).find(item => item.rule === 'imaging-patient');
  assert.equal(finding?.path, 'Bundle.entry[3].resource.partOf[0].reference');
  const timeline = buildTimeline(doc, 0);
  assert.equal(timeline.images[0].status, 'quarantined');
  assert.equal(timeline.images[0].data, undefined);
  assert.equal(timeline.images[0].studyIndex, null);
  assert.equal(timeline.images[0].date, '');
  assert.equal(timeline.events.some(item => item.label.includes('Private study')), false);
  assert.equal(buildTimeline(doc, 1).images.length, 0);
});

test('Binary attachments honour their explicit security context', async () => {
  const picture = (await specimen('isa')).entry.find(item => item.resource.resourceType === 'Media').resource.content;
  const first = entry('Patient', 'one');
  const second = entry('Patient', 'two');
  const binary = entry('Binary', 'scan', { data: picture.data, contentType: 'image/jpeg', securityContext: { reference: 'Patient/two' } });
  const media = entry('Media', 'media', { subject: { reference: 'Patient/one' }, status: 'completed', content: { url: 'Binary/scan' } });
  const doc = bundle(first, second, binary, media);
  assert.equal(validate(doc).find(item => item.rule === 'binary-patient')?.path, 'Bundle.entry[3].resource.content.url');
  assert.equal(buildTimeline(doc, 0).images[0].status, 'quarantined');
  binary.resource.securityContext.reference = 'Patient/one';
  assert.equal(validate(doc).some(item => item.rule === 'binary-patient'), false);
  assert.equal(buildTimeline(doc, 0).images[0].status, 'ready');
});

test('duplicate versions, dates and outcome paths are checked precisely', () => {
  const bad = observation('duplicate', { effectiveDateTime: '2023-02-29T12:00:00Z' });
  const good = observation('second', { effectiveDateTime: '2024-02-29' });
  const doc = bundle(bad, { ...structuredClone(bad), resource: { ...bad.resource, effectiveDateTime: '2023-02' } }, good);
  const issues = validate(doc);
  assert.deepEqual(issues.map(({ rule }) => rule), ['invalid-date', 'duplicate-full-url']);
  assert.equal(operationOutcome(issues).issue[0].expression[0], 'Bundle.entry[0].resource.effectiveDateTime');
  assert.equal(operationOutcome([]).issue[0].severity, 'information');
  assert.equal(formatDate('2025-02-31'), '2025-02-31');
});

test('image preview keeps unsafe types and external URLs out of the media renderer', () => {
  assert.equal(imageStatus({ contentType: 'image/svg+xml', data: btoa('<svg/>') }).status, 'unsupported');
  assert.equal(imageStatus({ contentType: 'image/png', url: 'https://elsewhere.example/tracker' }).status, 'linked');
  assert.equal(imageStatus({ contentType: 'image/jpeg', data: btoa('hello world text') }).status, 'invalid');
});

test('standards report is tied to the same Bundle and pinned engine', async () => {
  const clean = await specimen('isa');
  const expected = await bundleDigest(clean);
  const report = { schemaVersion: 1, engine: standardsEngine, bundleSha256: expected, outcome: operationOutcome([]) };
  assert.equal(readStandardsReport(report, expected), report);
  assert.throws(() => readStandardsReport(report, '0'.repeat(64)), /different bundle/);
  assert.throws(() => readStandardsReport({ ...report, engine: { ...standardsEngine, version: 'latest' } }, expected), /pinned HL7 validator/);
});

test('curated NIH/MITRE records preserve OCT, fundus and all seeded issue paths', async () => {
  const source = await specimen('isa');
  const { images } = buildTimeline(source);
  assert.ok(images.some(image => image.label === 'OCT scan' && image.status === 'ready'));
  assert.ok(images.some(image => image.label === 'Fundus photograph' && image.status === 'ready'));
  assert.ok(images.every(image => image.studyIndex != null && image.encounterIndex != null));
  for (const name of ['isa', 'clara', 'marybelle']) {
    const clean = await specimen(name);
    assert.deepEqual(validate(clean, { selfContained: true }), []);
    const { bundle, expected } = seedBundle(clean, seedRules);
    const findings = validate(bundle, { selfContained: true });
    assert.deepEqual(findings.map(f => `${f.rule}:${f.path}`).sort(), expected.map(f => `${f.rule}:${f.path}`).sort());
    assert.deepEqual(validate(clean), []);
  }
});
