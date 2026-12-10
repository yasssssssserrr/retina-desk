import { array, isObject } from './fhir.js';

export const standardsEngine = Object.freeze({
  name: 'HL7 FHIR Validator', version: '6.10.4', fhirVersion: '4.0.1',
  implementationGuide: 'hl7.fhir.us.core#6.1.0', terminology: 'offline'
});

export async function bundleDigest(bundle) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(bundle)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function readStandardsReport(report, expectedDigest) {
  if (!isObject(report) || report.schemaVersion !== 1 ||
      !Object.keys(standardsEngine).every(key => report.engine?.[key] === standardsEngine[key]) ||
      report.outcome?.resourceType !== 'OperationOutcome' || !Array.isArray(report.outcome.issue) ||
      !report.outcome.issue.every(issue => isObject(issue) && ['fatal', 'error', 'warning', 'information'].includes(issue.severity))) {
    throw new Error('Choose a Retina Desk report made with the pinned HL7 validator.');
  }
  if (report.bundleSha256 !== expectedDigest) throw new Error('This HL7 report was generated for a different bundle.');
  return report;
}

export function standardsIssuePath(issue) {
  const path = [...array(issue.expression), ...array(issue.location)].find(value => typeof value === 'string' && value);
  return path?.replace(/\/\*[\s\S]*?\*\//g, '') || 'Bundle';
}
