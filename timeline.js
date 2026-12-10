import { array, attachmentList, concept, imageStatus, indexBundle } from './fhir.js';
import { reviewBinaryAttachment, reviewPatientLinks, samePatient } from './patient-links.js';

const categories = {
  Encounter: 'Visits', Observation: 'Measurements', ImagingStudy: 'Imaging', Media: 'Imaging',
  Procedure: 'Procedures', DiagnosticReport: 'Reports', DocumentReference: 'Reports', Condition: 'Conditions',
  MedicationRequest: 'Medications', MedicationAdministration: 'Medications'
};

export const filters = ['All activity', ...new Set(Object.values(categories))];
export const stripSctSuffix = value => String(value || '').replace(/ \((procedure|disorder|observable entity|body structure|finding)\)$/i, '');

export function personName(resource, synthetic = false) {
  const name = array(resource?.name).find(item => item?.use === 'official') || array(resource?.name)[0];
  const parts = [array(name?.given)[0], name?.family].filter(value => typeof value === 'string');
  return parts.map(value => synthetic ? value.replace(/\d+$/, '') : value).join(' ') ||
    [name?.text, resource?.id].find(value => typeof value === 'string' && value.trim()) || 'Unnamed patient';
}

function displayDate(resource) {
  return [resource.period?.start, resource.effectiveDateTime, resource.effectivePeriod?.start,
    resource.performedDateTime, resource.performedPeriod?.start, resource.started, resource.createdDateTime,
    resource.createdPeriod?.start, resource.date, resource.onsetDateTime, resource.recordedDate,
    resource.authoredOn, resource.issued].find(value => typeof value === 'string' && /^\d{4}(?:-|$)/.test(value)) || '';
}

export function formatDate(value, short = false) {
  if (!value) return 'Date unavailable';
  if (!/^\d{4}-\d{2}-\d{2}/.test(value)) return value;
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value.slice(0, 10)) return value;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: short ? 'short' : 'long', year: 'numeric', timeZone: 'UTC'
  }).format(date);
}

const displayStatus = value => typeof value === 'string' ? value.replaceAll('-', ' ') : '';
const bodySite = resource => [concept(resource.bodySite), concept(resource.view), ...array(resource.series).flatMap(series => [
  series?.laterality?.display, series?.bodySite?.display
])].filter(Boolean).map(stripSctSuffix).join(' · ');

function eyeSide(resource, study) {
  const values = [concept(resource.bodySite), concept(resource.view), ...array(study?.series).map(series => series?.laterality?.display || series?.laterality?.code || '')];
  const sides = new Set(values.flatMap(value => {
    const label = String(value).trim();
    if (/^(B|OU)$|both eyes|bilateral/i.test(label)) return ['Right eye', 'Left eye'];
    if (/^(R|OD)$|\bright\b/i.test(label)) return ['Right eye'];
    if (/^(L|OS)$|\bleft\b/i.test(label)) return ['Left eye'];
    return [];
  }));
  return sides.size > 1 ? 'Both eyes / mixed series' : [...sides][0] || '';
}

export function measurement(resource) {
  const quantity = resource.valueQuantity;
  if (typeof quantity?.value === 'number') {
    const unit = String(quantity.unit || quantity.code || '').replace('mm[Hg]', 'mmHg').replace('{logmar}', 'logMAR');
    return [quantity.comparator, quantity.value, unit].filter(value => value != null && value !== '').join(' ');
  }
  if (typeof resource.valueString === 'string') return resource.valueString;
  if (typeof resource.valueBoolean === 'boolean') return resource.valueBoolean ? 'True' : 'False';
  return stripSctSuffix(concept(resource.valueCodeableConcept));
}

function modality(resource) {
  const series = array(resource?.series);
  const kinds = [...array(resource?.modality), ...series.map(series => series?.modality)];
  if (kinds.some(kind => ['OPT', 'OCT'].includes(kind?.code))) return 'OCT scan';
  if (kinds.some(kind => kind?.code === 'OP')) return 'Fundus photograph';
  const procedure = stripSctSuffix(concept(array(resource?.procedureCode)[0]));
  if (/coherence tomography/i.test(procedure)) return 'OCT scan';
  if (/fundoscopy|fundus/i.test(procedure)) return 'Fundus photograph';
  return procedure || 'Imaging study';
}

export function buildTimeline(bundle, patientIndex = null) {
  const context = indexBundle(bundle);
  const patients = context.records.filter(record => record.resource.resourceType === 'Patient');
  const patient = patients.find(record => record.index === patientIndex) || patients[0];
  const records = context.records.filter(record => Object.hasOwn(categories, record.resource.resourceType));
  const events = [];
  const images = [];
  for (const record of records) {
    const { resource } = record;
    const { owner, encounter, study, attachmentBlocked } = reviewPatientLinks(context, record);
    if (patient && !samePatient(owner, patient)) continue;
    const date = displayDate(resource) || displayDate(study?.resource || {}) || displayDate(encounter?.resource || {});
    const title = stripSctSuffix(resource.resourceType === 'Encounter' ? concept(array(resource.type)[0]) :
      concept(resource.code) || concept(resource.type) || concept(resource.medicationCodeableConcept));
    const label = resource.resourceType === 'Encounter' ? title || 'Encounter' : resource.resourceType === 'ImagingStudy'
      ? modality(resource) : resource.resourceType === 'Media' ? (study ? modality(study.resource) : resource.content?.title || 'Linked image')
        : title || resource.resourceType;
    events.push({ index: record.index, resource, date, label, category: categories[resource.resourceType],
      encounterIndex: encounter?.index ?? null, status: displayStatus(resource.status), detail: measurement(resource) || bodySite(resource) });
    for (const { attachment, path } of attachmentList(resource)) {
      const binary = reviewBinaryAttachment(context, record, attachment, owner);
      const quarantined = attachmentBlocked || binary.blocked;
      const preview = quarantined ? { status: 'quarantined', mime: typeof attachment?.contentType === 'string' ? attachment.contentType : '' } : imageStatus(binary.attachment);
      if (preview.status === 'unsupported' && !/^image\/|^application\/dicom/i.test(preview.mime)) continue;
      images.push({ key: `${record.index}:${path}`, index: record.index, studyIndex: quarantined ? null : study?.index ?? null,
        encounterIndex: encounter?.index ?? null, date: typeof attachment?.creation === 'string' ? attachment.creation : date,
        label: (study && modality(study.resource)) || attachment?.title || 'Linked image',
        bodySite: bodySite(resource) || bodySite(study?.resource || {}), laterality: eyeSide(resource, study?.resource), ...preview });
    }
  }
  const compare = (first, second) => second.date.localeCompare(first.date) || first.index - second.index;
  events.sort(compare);
  images.sort((first, second) => second.date.localeCompare(first.date) ||
    Number(second.label === 'OCT scan') - Number(first.label === 'OCT scan') || first.index - second.index);
  return { patients, patient, events, images, context };
}
