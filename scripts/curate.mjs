import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { array, concept } from '../fhir.js';
import { bundleDigest, readStandardsReport } from '../standards.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const source = resolve(process.argv[2] || join(root, '..', 'eye-source'));
const manifest = [
  { file: 'isa', source: 'Isa815_Alysa236_Wilkinson796_2e8cd653-606c-497c-eafd-32e44992d437.json', input: 'Isa815.json' },
  { file: 'clara', source: 'Clara183_Mercedes82_Olivera810_685a8c8c-40e8-d40c-477f-2317c5ab7a15.json', input: 'Clara183.json' },
  { file: 'marybelle', source: 'Marybelle759_Lubowitz58_164f7061-3e60-1f79-5f9a-e8cc1f3c9b76.json', input: 'marybelle.json' }
];

const eyeTerms = /acuity|intraocular|eye pressure|tonometry|coherence tomography|fundoscopy|fundus|retina|ophthalm|glaucoma|macula/i;
const facilityFields = {
  Patient: ['address', 'telecom', 'identifier', 'generalPractitioner', 'managingOrganization', 'contact'],
  Encounter: ['participant', 'location', 'serviceProvider', 'diagnosis', 'reasonReference', 'partOf'],
  Observation: ['performer', 'basedOn', 'derivedFrom', 'hasMember'],
  Procedure: ['location', 'performer', 'reasonReference', 'basedOn', 'usedReference', 'report', 'partOf'],
  ImagingStudy: ['location', 'referrer', 'interpreter', 'endpoint', 'reasonReference', 'basedOn', 'procedureReference'],
  Condition: ['recorder', 'asserter', 'evidence'],
  Media: ['operator', 'device', 'reasonCode', 'basedOn']
};

export function curate(bundle) {
  const entries = array(bundle.entry);
  const indexed = new Map(entries.filter(entry => entry.resource?.id).flatMap(entry => [
    [entry.fullUrl, entry.resource], [`${entry.resource.resourceType}/${entry.resource.id}`, entry.resource]
  ]));
  const images = entries.filter(entry => entry.resource?.resourceType === 'Media' && entry.resource.content?.data);
  const visits = new Set([...new Set(images.map(entry => entry.resource.encounter?.reference))]
    .filter(key => indexed.get(key)?.period?.start)
    .sort((a, b) => indexed.get(b).period.start.localeCompare(indexed.get(a).period.start)).slice(0, 4));
  const chosen = entries.filter(entry => {
    const resource = entry.resource;
    if (!resource) return false;
    if (resource.resourceType === 'Patient' || visits.has(entry.fullUrl)) return true;
    if (!visits.has(resource.encounter?.reference)) return false;
    if (['Media', 'ImagingStudy'].includes(resource.resourceType)) return true;
    return ['Observation', 'Condition', 'Procedure'].includes(resource.resourceType) && eyeTerms.test(concept(resource.code));
  });
  return { resourceType: 'Bundle', type: 'collection', entry: chosen.map(entry => {
    const resource = { ...entry.resource };
    delete resource.text;
    delete resource.meta;
    if (resource.resourceType === 'Patient') resource.meta = { profile: ['http://hl7.org/fhir/us/core/StructureDefinition/us-core-patient|6.1.0'] };
    for (const field of facilityFields[resource.resourceType] || []) delete resource[field];
    return { fullUrl: entry.fullUrl, resource };
  }) };
}

const fixturesDir = join(root, 'fixtures');
const index = [];
await mkdir(fixturesDir, { recursive: true });
for (const { file, source: original, input } of manifest) {
  let text;
  try { text = await readFile(join(source, original), 'utf8'); }
  catch { text = await readFile(join(source, input), 'utf8'); }
  const bundle = curate(JSON.parse(text));
  await writeFile(join(fixturesDir, `${file}.json`), JSON.stringify(bundle) + '\n');
  const item = { file, source: original };
  const report = `${file}.hl7.json`;
  try {
    const saved = JSON.parse(await readFile(join(fixturesDir, report), 'utf8'));
    readStandardsReport(saved, await bundleDigest(bundle));
    item.report = report;
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`Skipping ${report}. ${error.message}`);
  }
  index.push(item);
}
await writeFile(join(fixturesDir, 'index.json'), JSON.stringify(index, null, 2) + '\n');
