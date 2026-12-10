import { isEyePressure } from './validator.js';

const scenarios = {
  'missing-reference': ['Observation', resource => Boolean(resource.encounter?.reference), resource => {
    resource.encounter.reference = 'urn:uuid:313d2096-fe6a-4a51-a93b-fafe88ebba45';
  }, 'encounter.reference'],
  'eye-pressure-unit': ['Observation', resource => isEyePressure(resource) && typeof resource.valueQuantity?.value === 'number', resource => {
    delete resource.valueQuantity.unit;
    delete resource.valueQuantity.code;
  }, 'valueQuantity'],
  'period-order': ['Encounter', resource => Boolean(resource.period?.start), resource => {
    resource.period.end = '1900-01-01';
  }, 'period.end'],
  'required-field': ['ImagingStudy', resource => Boolean(resource.status), resource => {
    delete resource.status;
  }, 'status'],
  'image-data': ['Media', resource => Boolean(resource.content?.data), resource => {
    resource.content.data = 'AAAA'.repeat(12);
  }, 'content.data'],
  'imaging-patient': ['Media', resource => Boolean(resource.partOf?.[0]?.reference), (resource, fixture) => {
    const patientId = 'c404a6cd-2f21-4640-bae5-3abfe44e0270';
    const studyId = 'c404a6cd-2f21-4640-bae5-3abfe44e0271';
    fixture.entry.push({ fullUrl: `urn:uuid:${patientId}`, resource: { resourceType: 'Patient', id: patientId } },
      { fullUrl: `urn:uuid:${studyId}`, resource: { resourceType: 'ImagingStudy', id: studyId, status: 'available',
        subject: { reference: `urn:uuid:${patientId}` } } });
    resource.partOf[0].reference = `urn:uuid:${studyId}`;
  }, 'partOf[0].reference']
};

export const seedRules = Object.keys(scenarios);

export function seedBundle(bundle, rules = ['missing-reference', 'eye-pressure-unit']) {
  const fixture = structuredClone(bundle);
  const expected = [];
  const alreadyChanged = new Set();
  for (const rule of rules) {
    const [type, canMutate, mutate, field] = scenarios[rule];
    const index = fixture.entry.findIndex((entry, index) => !alreadyChanged.has(index) &&
      entry.resource?.resourceType === type && canMutate(entry.resource));
    if (index < 0) throw new Error(`The demo bundle cannot exercise ${rule}.`);
    mutate(fixture.entry[index].resource, fixture);
    alreadyChanged.add(index);
    expected.push({ rule, path: `Bundle.entry[${index}].resource.${field}` });
  }
  return { bundle: fixture, expected };
}
