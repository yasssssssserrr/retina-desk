import { array, attachmentList, concept, imageStatus, indexBundle, isObject, visit } from './fhir.js';
import { reviewBinaryAttachment, reviewPatientLinks } from './patient-links.js';

const bundleTypes = new Set(['document', 'message', 'transaction', 'transaction-response', 'batch',
  'batch-response', 'history', 'searchset', 'collection']);
const required = {
  Encounter: ['status', 'class'], Observation: ['status', 'code'], DiagnosticReport: ['status', 'code'],
  ImagingStudy: ['status', 'subject'], Media: ['status', 'content'], Procedure: ['status', 'subject'],
  Condition: ['subject'], DocumentReference: ['status', 'content'], Binary: ['contentType']
};
const patientTypes = new Set(['Encounter', 'Observation', 'ImagingStudy', 'Media', 'Procedure', 'DiagnosticReport',
  'Condition', 'DocumentReference', 'MedicationRequest', 'MedicationAdministration']);
const idPattern = /^[A-Za-z0-9.-]{1,64}$/;
const blank = value => value == null || value === '' || (typeof value === 'string' && !value.trim()) ||
  (Array.isArray(value) && !value.length);

function fhirDate(value) {
  if (typeof value !== 'string') return false;
  const parts = /^(\d{4})(?:-(\d{2})(?:-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2}))?)?)?$/.exec(value);
  if (!parts) return false;
  const [, year, month = '01', day = '01', hour, minute, seconds, zone] = parts;
  const february = +year % 4 === 0 && (+year % 100 !== 0 || +year % 400 === 0) ? 29 : 28;
  const lengths = [31, february, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return +year > 0 && +day >= 1 && +day <= lengths[+month - 1] && (!hour ||
    (+hour < 24 && +minute < 60 && +seconds <= 60 && (zone === 'Z' ||
      (+zone.slice(1, 3) < 14 && +zone.slice(4) < 60) || /^(?:\+|-)14:00$/.test(zone))));
}

const temporalField = /^(birthDate|date|issued|recordedDate|started|authoredOn|occurrenceDateTime|effectiveDateTime|createdDateTime|performedDateTime|onsetDateTime|abatementDateTime)$/;
const knownPeriod = /(?:^|\.)(?:period|effectivePeriod|performedPeriod|onsetPeriod|abatementPeriod|createdPeriod|occurrencePeriod)$/;

export function isEyePressure(resource) {
  return resource.resourceType === 'Observation' && (array(resource.code?.coding).some(c =>
    c?.system === 'http://snomed.info/sct' && c?.code === '41633001') || /intraocular pressure|eye pressure|tonometry/i.test(concept(resource.code)));
}

export function validate(bundle, { selfContained = false } = {}) {
  const issues = [];
  const add = (rule, severity, code, path, message, record) => issues.push({
    rule, severity, code, path, message, entryIndex: record?.index ?? null, resource: record?.key || 'Bundle'
  });
  if (!isObject(bundle) || bundle.resourceType !== 'Bundle') {
    add('bundle-root', 'error', 'structure', 'Bundle', 'The root resource must be a FHIR Bundle.');
    return issues;
  }
  if (!bundleTypes.has(bundle.type)) add('bundle-type', 'error', 'value', 'Bundle.type', 'Use a valid FHIR R4 Bundle type.');
  if (bundle.entry != null && !Array.isArray(bundle.entry)) add('entry-array', 'error', 'structure', 'Bundle.entry', 'Bundle entries must be an array.');

  const context = indexBundle(bundle);
  const recordByIndex = new Map(context.records.map(record => [record.index, record]));
  const seenVersions = new Set();
  for (const [index, entry] of array(bundle.entry).entries()) {
    const root = `Bundle.entry[${index}]`;
    const record = recordByIndex.get(index);
    if (!isObject(entry) || (entry.resource != null && !record) ||
       (!record && !isObject(entry.request) && !isObject(entry.response))) {
      add('entry-resource', 'error', 'structure', `${root}.resource`, 'Provide a resource with a resourceType or a request/response entry.');
      continue;
    }
    if (!record) continue;
    const { resource, fullUrl, path } = record;
    if (resource.id != null && (typeof resource.id !== 'string' || !idPattern.test(resource.id))) {
      add('resource-id', 'error', 'value', `${path}.id`, 'Use a FHIR id with 1–64 letters, digits, hyphens or periods.', record);
    }
    if (entry.fullUrl != null && (typeof entry.fullUrl !== 'string' || !/^[a-z][a-z0-9+.-]*:\S+$/i.test(fullUrl) || /\/_history\//.test(fullUrl))) {
      add('full-url-format', 'error', 'value', `${root}.fullUrl`, 'Use a version-independent absolute URL or URN.', record);
    }
    if (fullUrl && bundle.type !== 'history') {
      const signature = JSON.stringify([fullUrl, resource.meta?.versionId ?? '']);
      if (seenVersions.has(signature)) add('duplicate-full-url', 'error', 'duplicate', `${root}.fullUrl`, 'The same fullUrl and resource version already occur in this bundle.', record);
      seenVersions.add(signature);
    }
    for (const field of Object.hasOwn(required, resource.resourceType) ? required[resource.resourceType] : []) {
      if (blank(resource[field])) add('required-field', 'error', 'required', `${path}.${field}`, `Add the required ${field} field to ${resource.resourceType}.`, record);
    }

    visit(resource, (value, fieldPath) => {
      if (isObject(value) && Object.hasOwn(value, 'reference')) {
        const target = context.resolve(value.reference, record);
        const pointer = `${path}.${fieldPath ? `${fieldPath}.` : ''}reference`;
        if (target.status === 'invalid' || (value.reference === '#' && !fieldPath.startsWith('contained['))) {
          add('invalid-reference', 'error', 'value', pointer, 'Use a valid relative, fullUrl, UUID/URN or contained reference.', record);
        } else if (target.status === 'missing') {
          const severity = target.relative && !selfContained ? 'warning' : 'error';
          add('missing-reference', severity, 'not-found', pointer, `Cannot resolve ${value.reference} within this bundle.`, record);
        } else if (target.status === 'ambiguous') {
          add('ambiguous-reference', 'error', 'multiple-matches', pointer, `More than one resource matches ${value.reference}.`, record);
        } else if (target.resource && typeof value.type === 'string' && value.type.split('/').at(-1) !== target.resource.resourceType) {
          add('reference-type', 'error', 'value', pointer, `Reference declares ${value.type} but resolves to ${target.resource.resourceType}.`, record);
        }
      }
      if (!isObject(value)) return;
      for (const [field, data] of Object.entries(value)) {
        if (temporalField.test(field) && data != null && !fhirDate(data)) {
          add('invalid-date', 'error', 'value', `${path}.${fieldPath ? `${fieldPath}.` : ''}${field}`, 'Use a valid FHIR calendar date or dateTime.', record);
        }
      }
      if (!knownPeriod.test(fieldPath)) return;
      for (const field of ['start', 'end']) {
        if (value[field] != null && !fhirDate(value[field])) add('invalid-date', 'error', 'value', `${path}.${fieldPath}.${field}`, 'Use a valid FHIR calendar date or dateTime.', record);
      }
      if (fhirDate(value.start) && fhirDate(value.end) && value.start.length >= 10 && value.end.length >= 10 &&
          ((value.start.includes('T') && value.end.includes('T')) ? Date.parse(value.end) < Date.parse(value.start) : value.end.slice(0, 10) < value.start.slice(0, 10))) {
        add('period-order', 'error', 'invariant', `${path}.${fieldPath}.end`, 'The period end precedes its start.', record);
      }
    });

    const review = patientTypes.has(resource.resourceType) ? reviewPatientLinks(context, record) : null;
    if (review) {
      const patient = context.resolve(resource.subject?.reference, record).resource;
      if (patient && resource.resourceType === 'Encounter' && !['Patient', 'Group'].includes(patient.resourceType)) {
        add('subject-type', 'error', 'value', `${path}.subject.reference`, `Encounter.subject resolves to ${patient.resourceType}.`, record);
      }
      for (const finding of review.issues) add(finding.rule, finding.severity, finding.code, `${path}.${finding.path}`, finding.message, record);
    }

    if (isEyePressure(resource) && typeof resource.valueQuantity?.value === 'number' &&
        !resource.valueQuantity.unit?.trim?.() && !resource.valueQuantity.code?.trim?.()) {
      add('eye-pressure-unit', 'warning', 'business-rule', `${path}.valueQuantity`, 'Add a unit or UCUM code to the eye-pressure measurement.', record);
    }
    for (const { attachment, path: attachmentPath } of attachmentList(resource)) {
      if (!isObject(attachment)) continue;
      const result = imageStatus(attachment);
      const pointer = attachmentPath ? `${path}.${attachmentPath}` : path;
      if (review && reviewBinaryAttachment(context, record, attachment, review.owner).blocked) {
        add('binary-patient', 'error', 'business-rule', `${pointer}.url`, 'The attachment security context does not identify the same patient.', record);
      }
      if (result.status === 'invalid') add('image-data', 'error', 'invalid', `${pointer}.data`, 'Embedded image data does not match the declared format.', record);
      if (result.status === 'missing') add('image-location', 'warning', 'business-rule', pointer, 'The image has neither embedded data nor an attachment URL.', record);
      if (result.status === 'ready' && Number.isInteger(attachment.size)) {
        const data = result.data;
        const bytes = data.length * 3 / 4 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
        if (bytes !== attachment.size) add('image-size', 'warning', 'value', `${pointer}.size`, 'The declared byte count differs from the embedded image.', record);
      }
    }
  }
  const order = { error: 0, warning: 1 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity] || (a.entryIndex ?? -1) - (b.entryIndex ?? -1) || a.path.localeCompare(b.path));
}

export function operationOutcome(issues) {
  const issue = issues.length ? issues.map(item => ({
    severity: item.severity, code: item.code,
    details: { coding: [{ system: 'urn:retina-desk:validation-rule', code: item.rule }], text: item.message },
    expression: [item.path]
  })) : [{ severity: 'information', code: 'informational', diagnostics: 'No findings in the implemented rule set.' }];
  return { resourceType: 'OperationOutcome', issue };
}
