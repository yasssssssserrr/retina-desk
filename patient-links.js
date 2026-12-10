import { array } from './fhir.js';

export function samePatient(first, second) {
  return Boolean(first && second && (first === second || (first.fullUrl && first.fullUrl === second.fullUrl)));
}

function directPatient(context, record) {
  if (!record) return { declared: false, patient: null };
  if (record.resource.resourceType === 'Patient') return { declared: true, patient: record };
  const subject = record.resource.subject ?? record.resource.patient;
  const resolved = context.resolve(subject?.reference, record);
  const patient = resolved.resource?.resourceType === 'Patient' && resolved.record?.resource === resolved.resource
    ? resolved.record : null;
  return { declared: subject != null, patient };
}

function linkedPatient(context, record) {
  const direct = directPatient(context, record);
  if (direct.declared || !record) return direct.patient;
  const encounter = context.resolve(record.resource.encounter?.reference, record);
  return encounter.resource?.resourceType === 'Encounter' ? directPatient(context, encounter.record).patient : null;
}

const references = (values, path, kind, flexible = false) => array(values).map((value, index) => ({
  value, path: `${path}[${index}].reference`, kind, flexible
}));

export function reviewPatientLinks(context, record) {
  const { resource } = record;
  const direct = directPatient(context, record);
  const links = [
    ...(resource.encounter ? [{ value: resource.encounter, path: 'encounter.reference', kind: 'Encounter' }] : []),
    ...references(resource.context?.encounter, 'context.encounter', 'Encounter'),
    ...references(resource.imagingStudy, 'imagingStudy', 'ImagingStudy'),
    ...references(resource.resourceType === 'Media' ? resource.partOf : [], 'partOf', 'ImagingStudy', true)
  ].map(link => ({ ...link, result: context.resolve(link.value?.reference, record) }));
  const related = links.filter(link => !(link.flexible && link.result.status === 'resolved' && link.result.resource?.resourceType !== link.kind));
  const candidates = related.map(link => ({ ...link,
    patient: link.result.resource?.resourceType === link.kind && link.result.record?.resource === link.result.resource
      ? linkedPatient(context, link.result.record) : null
  }));
  const inferred = candidates.find(link => link.patient)?.patient ?? null;
  const owner = direct.declared ? direct.patient : (inferred && candidates.every(link => samePatient(link.patient, inferred)) ? inferred : null);
  const issues = [];
  const usable = [];
  for (const link of candidates) {
    if (link.result.status !== 'resolved') continue;
    if (link.result.resource?.resourceType !== link.kind || link.result.record?.resource !== link.result.resource) {
      issues.push({ rule: link.kind === 'Encounter' ? 'encounter-type' : 'imaging-type', severity: 'error',
        code: 'value', path: link.path, message: `The reference must resolve to a standalone ${link.kind}.` });
    } else if (link.patient && (owner || inferred) && !samePatient(link.patient, owner || inferred)) {
      issues.push({ rule: link.kind === 'Encounter' ? 'encounter-patient' : 'imaging-patient', severity: 'error',
        code: 'business-rule', path: link.path, message: `This ${link.kind === 'Encounter' ? 'encounter' : 'imaging study'} belongs to a different patient.` });
    } else if (owner && !link.patient) {
      issues.push({ rule: 'unverified-patient-link', severity: 'warning', code: 'business-rule', path: link.path,
        message: 'The linked resource has no locally verifiable patient context.' });
    } else if (samePatient(link.patient, owner)) usable.push(link);
  }
  return {
    owner,
    encounter: resource.resourceType === 'Encounter' ? record : usable.find(link => link.kind === 'Encounter')?.result.record,
    study: resource.resourceType === 'ImagingStudy' ? record : usable.find(link => link.kind === 'ImagingStudy')?.result.record,
    attachmentBlocked: !owner || candidates.length !== usable.length,
    issues
  };
}

export function reviewBinaryAttachment(context, record, attachment, owner) {
  if (attachment?.data || typeof attachment?.url !== 'string') return { attachment };
  const target = context.resolve(attachment.url, record);
  if (target.resource?.resourceType !== 'Binary') return { attachment };
  const security = target.resource.securityContext;
  if (security != null) {
    const secured = context.resolve(security.reference, target.record);
    const binaryOwner = secured.record?.resource === secured.resource && linkedPatient(context, secured.record);
    if (!samePatient(binaryOwner, owner)) return { attachment, blocked: true };
  }
  return { attachment: target.resource };
}
