import { array, indexBundle, parseBundle, typeId } from './fhir.js';
import { buildTimeline, filters, formatDate, personName } from './timeline.js';
import { operationOutcome, validate } from './validator.js';
import { seedBundle } from './demo.js';
import { bundleDigest, readStandardsReport, standardsEngine, standardsIssuePath } from './standards.js';

const $ = id => document.getElementById(id);
const demoOnly = document.body.hasAttribute('data-demo-only');
const html = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;',
  '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const plural = (number, noun) => `${number} ${noun}${number === 1 ? '' : 's'}`;
const ruleTitles = {
  'missing-reference': 'Unresolved resource reference', 'invalid-reference': 'Invalid resource reference',
  'ambiguous-reference': 'Ambiguous resource reference', 'required-field': 'Missing required field',
  'eye-pressure-unit': 'Eye pressure needs a unit', 'period-order': 'Reversed period dates',
  'encounter-patient': 'Encounter belongs to another patient', 'invalid-date': 'Invalid date',
  'imaging-patient': 'Imaging study belongs to another patient', 'binary-patient': 'Attachment patient context differs',
  'unverified-patient-link': 'Linked patient context is unverified', 'imaging-type': 'Invalid imaging study link',
  'duplicate-full-url': 'Repeated resource version', 'image-data': 'Invalid embedded image',
  'image-location': 'Missing image data or URL', 'image-size': 'Image byte count differs'
};
const labels = ['all', 'error', 'warning'];
const state = {
  sources: [], source: null, timeline: null, issues: [], severity: 'all', selfContained: false,
  group: null, image: null, groupLimit: 6, issueLimit: 6, expanded: new Set(), collapsedMatches: new Set(), detail: null,
  bundleHash: '', standardsReport: null, standardsOpen: false, standardsLimit: 4, selection: 0, importEpoch: 0
};

$('category').innerHTML = filters.map(value => `<option>${html(value)}</option>`).join('');
if (demoOnly) {
  $('import').hidden = true;
  $('file').disabled = $('standards-file').disabled = true;
  $('workspace-mode').textContent = 'Synthetic demo';
  $('workspace-note').textContent = 'Choose a synthetic record to explore.';
}

function announce(message, problem = false) {
  const notice = $('notice');
  notice.textContent = message;
  notice.classList.toggle('problem', problem);
  notice.hidden = !message;
}

function activeImage() {
  return state.timeline.images.find(image => image.key === state.image) || state.timeline.images[0];
}

function load(sourceIndex, patientIndex = null) {
  const selection = ++state.selection;
  state.source = state.sources[sourceIndex];
  const { bundle } = state.source;
  state.timeline = buildTimeline(bundle, patientIndex);
  state.issues = validate(bundle, { selfContained: state.selfContained });
  state.image = state.timeline.images[0]?.key ?? null;
  state.group = state.timeline.images[0]?.encounterIndex ?? state.timeline.events[0]?.encounterIndex ?? 'unlinked';
  state.groupLimit = 6;
  state.issueLimit = 6;
  state.severity = 'all';
  state.bundleHash = '';
  state.standardsReport = null;
  state.standardsLimit = 4;
  state.expanded.clear();
  state.collapsedMatches.clear();
  $('query').value = '';
  $('category').selectedIndex = 0;
  $('validate').disabled = false;
  $('clear-imports').hidden = state.sources.every(source => source.demo);
  for (const draw of [renderRoster, renderPatient, renderTimeline, renderImages, renderQuality]) draw();
  bundleDigest(bundle).then(digest => {
    if (selection !== state.selection) return;
    state.bundleHash = digest;
    state.standardsReport = state.source.reports.get(digest) || null;
    if (state.standardsReport) renderQuality();
  }).catch(() => {
    if (selection === state.selection) announce('Bundle fingerprints are unavailable in this browser context.', true);
  });
}

function renderRoster() {
  let count = 0;
  $('roster-list').innerHTML = state.sources.map((source, sourceIndex) => {
    const patients = source.patients.length ? source.patients : [{ index: -1 }];
    count += source.patients.length;
    return patients.map(patient => {
      const name = patient.resource ? personName(patient.resource, source.demo) : 'Bundle review';
      const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part.at(0)?.toUpperCase()).join('');
      const selected = source === state.source && patient.index === (state.timeline.patient?.index ?? -1);
      const origin = source.demo ? 'Synthetic record' : source.name;
      return `<button type="button" class="roster-item" data-action="patient" data-source="${sourceIndex}" data-patient="${patient.index}" aria-pressed="${selected}">
        <span class="avatar" aria-hidden="true">${html(initials)}</span><span><strong>${html(name)}</strong><small>${html(origin)}</small></span></button>`;
    }).join('');
  }).join('');
  $('roster-count').textContent = plural(count, 'patient');
}

function renderPatient() {
  const { patient, events, images, context } = state.timeline;
  const name = patient ? personName(patient.resource, state.source.demo) : 'Bundle review';
  const id = patient ? typeId(patient.resource) : state.source.bundle.id || state.source.name;
  let origin;
  if (/^https?:\/\//i.test(patient?.fullUrl ?? '')) {
    try { origin = new URL(patient.fullUrl).host; } catch { /* malformed URLs are surfaced by validation */ }
  }
  $('patient').innerHTML = `<div><span class="eyebrow">${patient ? 'Patient record' : 'FHIR R4 bundle'}</span><h1>${html(name)}</h1>
    <div class="patient-meta"><span class="patient-id">${html(id || 'FHIR R4')}</span>
    ${origin ? `<span class="sample-pill">${html(origin)}</span>` : ''}
    <span class="sample-pill">${state.source.demo ? 'Synthetic data' : 'Imported bundle'}</span>${state.source.seeded ? '<span class="sample-pill">Seeded findings</span>' : ''}</div></div>
    <div class="patient-stats"><div><strong>${events.filter(event => event.category === 'Visits').length}</strong><span>Visits</span></div>
    <div><strong>${images.length}</strong><span>Linked images</span></div><div><strong>${context.records.length}</strong><span>FHIR resources</span></div></div>`;
}

function renderTimeline() {
  const query = $('query').value.trim().toLowerCase();
  const category = $('category').value;
  const search = Boolean(query) || category !== filters[0];
  const groups = new Map();
  const visits = new Map(state.timeline.events.filter(event => event.category === 'Visits').map(event => [event.index, event]));
  for (const event of state.timeline.events) {
    if (category !== filters[0] && event.category !== category) continue;
    if (query && ![event.label, event.detail, event.category, event.date, formatDate(event.date), typeId(event.resource)].join(' ').toLowerCase().includes(query)) continue;
    const key = event.encounterIndex ?? 'unlinked';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }
  $('timeline-caption').textContent = `${plural(state.timeline.events.length, 'event')} in this record`;
  if (!groups.size) {
    $('timeline').innerHTML = `<p class="empty">${search ? 'No events match these filters.' : 'This record has no supported timeline events.'}</p>`;
    return;
  }
  $('timeline').innerHTML = Array.from(groups.entries()).slice(0, state.groupLimit).map(([key, events]) => {
    const visit = visits.get(key);
    const eye = state.timeline.images.some(image => image.encounterIndex === key);
    const open = search ? !state.collapsedMatches.has(key) : state.group === key;
    const title = eye ? 'Eye examination' : visit?.label || 'Events without an encounter';
    const date = visit?.date || events[0].date;
    const sorted = [...events].sort((a, b) => {
      const order = ['Imaging', 'Measurements', 'Visits', 'Procedures', 'Reports', 'Conditions', 'Medications'];
      return order.indexOf(a.category) - order.indexOf(b.category);
    });
    const visible = search || state.expanded.has(key) ? sorted : sorted.slice(0, 7);
    return `<article class="visit${open ? ' active' : ''}">
      <button type="button" class="visit-toggle" aria-expanded="${open}" aria-controls="visit-${key}" data-action="visit" data-key="${key}">
        <span><strong>${html(title)}</strong><time>${html(formatDate(date, true))}</time> <span class="event-detail">${plural(events.length, 'event')}</span></span>
        <span class="chevron" aria-hidden="true">${open ? '−' : '+'}</span>
      </button>
      <div id="visit-${key}" class="visit-body"${open ? '' : ' hidden'}>${open ? visible.map(event => `<button type="button" class="event" data-action="resource" data-index="${event.index}">
      <span><strong class="event-name">${html(event.label)}</strong>${event.detail ? `<span class="event-detail">${html(event.detail)}</span>` : ''}</span>
      <span class="tag">${html(event.resource.resourceType)}</span></button>`).join('') : ''}
      ${open && visible.length < events.length ? `<button type="button" class="button ghost more" data-action="show-visit" data-key="${key}">Show ${events.length - visible.length} more events</button>` : ''}</div></article>`;
  }).join('') + (groups.size > state.groupLimit ? '<button type="button" class="button ghost more" data-action="more-groups">Show more encounters</button>' : '');
}

const imageMessages = {
  linked: 'The attachment points to an image outside this bundle.', invalid: 'The embedded image could not be decoded.',
  missing: 'The attachment has no preview data.', unsupported: 'This image format is available as resource metadata.',
  large: 'The embedded image exceeds the preview limit.', quarantined: 'Image held for review because its patient links could not be verified.'
};

function renderImages() {
  const { images } = state.timeline;
  const image = activeImage();
  $('imaging-caption').textContent = images.length ? 'Media and studies in this record' : 'Images connected to this record';
  $('image-nav').innerHTML = images.length ? `<button class="button ghost icon-button" type="button" data-action="image-back" aria-label="Previous image"${images.length < 2 ? ' disabled' : ''}>‹</button>
    <span class="image-count">${images.indexOf(image) + 1} / ${images.length}</span>
    <button class="button ghost icon-button" type="button" data-action="image-next" aria-label="Next image"${images.length < 2 ? ' disabled' : ''}>›</button>` : '';
  if (!image) {
    $('imaging').innerHTML = '<div class="image-text">This record has no linked image attachments.</div><div class="image-meta"></div>';
    return;
  }
  $('imaging').innerHTML = `${image.status === 'ready' ? `<button class="image-preview" data-action="open-image" type="button" aria-label="Enlarge ${html(image.label)}">
    <img alt="${html(image.label)}"><span class="image-expand">Enlarge ↗</span></button>` : `<div class="image-text">${html(imageMessages[image.status])}</div>`}
    <div class="image-meta"><div><strong>${html(image.label)}</strong><small>${html(formatDate(image.date, true))}${image.bodySite ? ` · ${html(image.bodySite)}` : ''}</small><small>${image.laterality ? html(image.laterality) : 'Eye side unspecified'}</small></div>
    <button type="button" class="button ghost" data-action="resource" data-index="${image.studyIndex ?? image.index}">${image.studyIndex === null ? 'View resource' : 'View study'}</button></div>`;
  if (image.status === 'ready') {
    const preview = $('imaging').querySelector('img');
    preview.addEventListener('error', () => {
      if (preview.isConnected) preview.replaceWith(document.createTextNode('The embedded image could not be displayed.'));
    }, { once: true });
    preview.src = `data:${image.mime};base64,${image.data}`;
  }
}

function renderQuality() {
  const issues = state.issues;
  const errors = issues.filter(item => item.severity === 'error').length;
  const selected = issues.map((item, index) => ({ item, index })).filter(({ item }) => state.severity === 'all' || item.severity === state.severity);
  $('quality-content').innerHTML = `<div class="validation-body">
    <div class="quality-tabs" role="group" aria-label="Filter validation findings">${labels.map((level, index) => `<button type="button" data-action="severity" data-value="${level}" aria-pressed="${state.severity === level}">${['All', 'Errors', 'Warnings'][index]} ${[issues.length, errors, issues.length - errors][index]}</button>`).join('')}</div>
    ${selected.slice(0, state.issueLimit).map(({ item, index }) => `<button type="button" class="finding" data-action="finding" data-index="${index}">
      <span class="severity ${item.severity}">${item.severity}</span><span><strong>${html(ruleTitles[item.rule] || item.message)}</strong>
      <code>${html(item.path.replace(/^Bundle\.entry\[\d+\]\.resource\.?/, `${item.resource.split('/')[0]}.`).replace(/\.$/, ''))}</code></span><span aria-hidden="true">›</span></button>`).join('')}
    ${selected.length ? '' : `<p class="no-findings">${issues.length ? 'No findings in this filter.' : 'No findings in the implemented rule set.'}</p>`}
    ${selected.length > state.issueLimit ? '<button type="button" class="button ghost more" data-action="more-issues">Show more findings</button>' : ''}
    <div class="quality-actions"><label class="closed" title="Treat unresolved relative references as errors"><input id="closed" type="checkbox"${state.selfContained ? ' checked' : ''}> Self-contained bundle</label>
    <button type="button" class="button ghost" data-action="export">Export findings</button></div>
    ${state.source.demo ? `<button type="button" class="button ghost more" data-action="toggle-demo">${state.source.seeded ? 'Restore unseeded demo' : 'Seed demo errors'}</button>` : ''}</div>${renderStandards()}`;
}

const officialSeverity = severity => severity === 'fatal' ? 'error' : severity;
const officialIssues = report => [...array(report?.outcome.issue)].sort((a, b) =>
  ['fatal', 'error', 'warning', 'information'].indexOf(a.severity) - ['fatal', 'error', 'warning', 'information'].indexOf(b.severity));

function renderStandards() {
  const report = state.standardsReport;
  const findings = officialIssues(report);
  const errors = findings.filter(issue => officialSeverity(issue.severity) === 'error').length;
  return `<section class="standards-report" aria-label="HL7 standards report">
    <button class="standards-toggle" type="button" data-action="standards-toggle" aria-expanded="${state.standardsOpen}" aria-controls="standards-body">
      <span><strong>HL7 standards report</strong><small>${report ? `${plural(errors, 'error')} · ${plural(findings.length, 'message')}` : demoOnly ? 'No report for this record' : 'Attach a report for this bundle'}</small></span><span aria-hidden="true">${state.standardsOpen ? '−' : '+'}</span>
    </button><div id="standards-body"${state.standardsOpen ? '' : ' hidden'}>
    <p>FHIR ${standardsEngine.fhirVersion} · US Core 6.1.0 for declared profiles · offline terminology</p>
    ${findings.slice(0, state.standardsLimit).map((issue, index) => `<button type="button" class="finding" data-action="standard-finding" data-index="${index}">
      <span class="severity ${officialSeverity(issue.severity)}">${html(issue.severity)}</span>
      <span><strong>${html(issue.details?.text || issue.diagnostics || issue.code || 'Validation message')}</strong>
      <code>${html(standardsIssuePath(issue))}</code></span><span aria-hidden="true">›</span></button>`).join('')}
    ${findings.length > state.standardsLimit ? '<button type="button" class="button ghost more" data-action="standards-more">Show more HL7 messages</button>' : ''}
    ${demoOnly && !report ? '' : `<div class="quality-actions">
      ${demoOnly ? '' : '<button type="button" class="button ghost" data-action="attach-report">Attach HL7 report</button>'}
      ${report ? '<button type="button" class="button ghost" data-action="export-standards">Export HL7 outcome</button>' : ''}</div>`}</div></section>`;
}

function showResource(index, finding = null) {
  const resource = array(state.source.bundle.entry)[index]?.resource ?? state.source.bundle;
  const name = typeId(resource) || resource.resourceType || 'Bundle';
  const json = JSON.stringify(resource, (key, value) => (key === 'data' && typeof value === 'string' && value.length > 200)
    ? `[Embedded data · ${value.length} characters]` : value, 2);
  state.detail = { path: finding?.path || (index == null ? 'Bundle' : `Bundle.entry[${index}].resource`) };
  const field = finding?.path.slice('Bundle'.length).match(/[A-Za-z][A-Za-z0-9_]*|\d+/g)?.reduce(
    (value, key) => value != null && typeof value === 'object' && Object.hasOwn(value, key) ? value[key] : undefined,
    state.source.bundle
  );
  const fieldText = field == null ? 'Field is absent' : typeof field === 'object' ? 'Object or array shown below' :
    typeof field === 'string' && field.length > 200 ? `${field.length} characters` : JSON.stringify(field);
  $('dialog-type').textContent = finding ? `${finding.severity} · ${finding.rule}` : 'FHIR resource';
  $('dialog-title').textContent = finding ? ruleTitles[finding.rule] || 'Validation finding' : resource.resourceType || 'Bundle';
  $('detail').innerHTML = `<p>${html(name)}</p>${finding ? `<p>${html(finding.message)}</p>` : ''}
    <code class="detail-path">${html(state.detail.path)}</code>${finding ? `<p class="field-value">Value <code>${html(fieldText)}</code></p>` : ''}<div class="detail-actions">
      <button class="button ghost" type="button" data-action="copy-path">Copy field path</button><span id="copy-status" role="status"></span></div>
    <pre tabindex="0" class="detail-json">${html(json.length > 45000 ? `${json.slice(0, 45000)}\n… Resource preview truncated` : json)}</pre>`;
  if (!$('inspector').open) $('inspector').showModal();
}

function showImage() {
  const image = activeImage();
  if (image?.status !== 'ready') return;
  $('dialog-type').textContent = 'Linked ophthalmic image';
  $('dialog-title').textContent = image.label;
  $('detail').innerHTML = `<img class="zoomed" alt="${html(image.label)}"><div class="detail-actions"><button class="button ghost" type="button" data-action="resource" data-index="${image.index}">View attachment resource</button></div>`;
  const full = $('detail').querySelector('img');
  full.addEventListener('error', () => full.replaceWith(document.createTextNode('The embedded image could not be displayed.')), { once: true });
  full.src = `data:${image.mime};base64,${image.data}`;
  $('inspector').showModal();
}

function exportFindings(official = false) {
  const outcome = official ? state.standardsReport?.outcome : operationOutcome(state.issues);
  if (!outcome) return;
  const blob = new Blob([`${JSON.stringify(outcome, null, 2)}\n`], { type: 'application/fhir+json' });
  const url = URL.createObjectURL(blob);
  const anchor = Object.assign(document.createElement('a'), { href: url, download: official ? 'hl7-operation-outcome.json' : 'retina-desk-operation-outcome.json' });
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  announce('Exported validation findings as a FHIR OperationOutcome.');
}

function addSource(bundle, name, demo = false) {
  state.sources.push({ bundle, name, demo, clean: demo ? bundle : null, seeded: false,
    reports: new Map(),
    patients: indexBundle(bundle).records.filter(record => record.resource.resourceType === 'Patient') });
}

$('import').addEventListener('click', () => $('file').click());
$('clear-imports').addEventListener('click', () => {
  state.importEpoch++;
  if ($('inspector').open) $('inspector').close();
  state.detail = null;
  state.sources = state.sources.filter(source => source.demo);
  if (state.sources.length) load(0);
  else {
    state.selection++;
    state.source = state.timeline = state.standardsReport = null;
    for (const id of ['roster-list', 'roster-count', 'timeline', 'imaging', 'image-nav', 'quality-content']) $(id).replaceChildren();
    $('patient').innerHTML = '<h1>Import a FHIR bundle</h1>';
    $('validate').disabled = true;
    $('clear-imports').hidden = true;
  }
  $('import').focus();
  announce('Imported bundles and their attached reports were cleared from this session.');
});
$('standards-file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (demoOnly || !file || !state.source) return;
  const selected = state.selection;
  const source = state.source;
  try {
    if (file.size > 8 * 1024 * 1024) throw new Error('Choose a report smaller than 8 MiB.');
    const digest = state.bundleHash || await bundleDigest(source.bundle);
    const report = readStandardsReport(JSON.parse(await file.text()), digest);
    if (selected !== state.selection) return;
    source.reports.set(digest, report);
    state.standardsReport = report;
    state.standardsLimit = 4;
    state.standardsOpen = true;
    renderQuality();
    $('quality').querySelector('[data-action="standards-toggle"]')?.focus({ preventScroll: true });
    announce('Attached the HL7 report to its matching bundle.');
  } catch (error) { announce(error instanceof SyntaxError ? 'The report is not valid JSON.' : error.message, true); }
});
$('file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (demoOnly || !file) return;
  const pendingImport = ++state.importEpoch;
  try {
    if (file.size > 30 * 1024 * 1024) throw new Error('Choose a Bundle JSON file smaller than 30 MiB.');
    const bundle = parseBundle(await file.text());
    if (pendingImport !== state.importEpoch) return;
    addSource(bundle, file.name);
    load(state.sources.length - 1);
    announce(`Imported ${file.name}. ${plural(state.issues.length, 'finding')}.`);
  } catch (error) { if (pendingImport === state.importEpoch) announce(error.message, true); }
});
function timelineFilterChanged() {
  state.groupLimit = 6;
  state.collapsedMatches.clear();
  if (state.timeline) renderTimeline();
}
$('query').addEventListener('input', timelineFilterChanged);
$('category').addEventListener('change', timelineFilterChanged);
$('close').addEventListener('click', () => $('inspector').close());
$('validate').addEventListener('click', () => {
  state.issues = validate(state.source.bundle, { selfContained: state.selfContained });
  state.severity = 'all'; state.issueLimit = 6;
  renderQuality();
  announce(`Validation complete. ${plural(state.issues.length, 'finding')}.`);
  $('quality').focus();
});
$('quality').addEventListener('change', event => {
  if (event.target.id !== 'closed') return;
  state.selfContained = event.target.checked;
  state.issues = validate(state.source.bundle, { selfContained: state.selfContained });
  renderQuality();
  $('closed').focus({ preventScroll: true });
});

document.addEventListener('click', async event => {
  const control = event.target.closest('button[data-action]');
  if (!control || !state.timeline) return;
  const { action, index, key, value, source, patient } = control.dataset;
  const keyValue = key === 'unlinked' ? key : Number(key);
  switch (action) {
    case 'patient':
      announce(''); load(Number(source), Number(patient));
      $('roster-list').querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
      break;
    case 'visit': {
      const opens = control.getAttribute('aria-expanded') === 'false';
      if (opens) state.collapsedMatches.delete(keyValue);
      else state.collapsedMatches.add(keyValue);
      state.group = opens ? keyValue : null;
      if (opens) {
        const preferred = state.timeline.images.find(image => image.encounterIndex === keyValue);
        if (preferred) { state.image = preferred.key; renderImages(); }
      }
      renderTimeline();
      $('timeline').querySelector(`[data-action="visit"][data-key="${keyValue}"]`)?.focus({ preventScroll: true });
      break;
    }
    case 'show-visit':
      state.expanded.add(keyValue); renderTimeline();
      $('timeline').querySelector(`[data-action="visit"][data-key="${keyValue}"]`)?.focus({ preventScroll: true });
      break;
    case 'more-groups': state.groupLimit += 6; renderTimeline(); $('timeline').querySelector('[data-action="more-groups"]')?.focus({ preventScroll: true }); break;
    case 'resource': showResource(Number(index)); break;
    case 'finding': {
      const finding = state.issues[Number(index)]; showResource(finding.entryIndex, finding); break;
    }
    case 'severity':
      state.severity = value; state.issueLimit = 6; renderQuality();
      $('quality').querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true }); break;
    case 'more-issues': state.issueLimit += 6; renderQuality(); $('quality').querySelector('[data-action="more-issues"]')?.focus({ preventScroll: true }); break;
    case 'image-next': case 'image-back': {
      const { images } = state.timeline;
      const position = images.indexOf(activeImage()) + (action === 'image-next' ? 1 : -1);
      state.image = images[(position + images.length) % images.length].key;
      renderImages(); $('image-nav').querySelector(`[data-action="${action}"]`)?.focus({ preventScroll: true }); break;
    }
    case 'open-image': showImage(); break;
    case 'export': exportFindings(); break;
    case 'export-standards': exportFindings(true); break;
    case 'standards-toggle':
      state.standardsOpen = !state.standardsOpen; renderQuality();
      $('quality').querySelector('[data-action="standards-toggle"]')?.focus({ preventScroll: true }); break;
    case 'standards-more':
      state.standardsLimit += 10; renderQuality();
      $('quality').querySelector('[data-action="standards-more"]')?.focus({ preventScroll: true }); break;
    case 'attach-report': $('standards-file').click(); break;
    case 'standard-finding': {
      const finding = officialIssues(state.standardsReport)[Number(index)];
      const path = standardsIssuePath(finding);
      const entryIndex = /^Bundle\.entry\[(\d+)\]\.resource\b/.exec(path)?.[1];
      showResource(entryIndex === undefined ? null : Number(entryIndex), {
        path, severity: officialSeverity(finding.severity), rule: 'hl7-validator',
        message: finding.details?.text || finding.diagnostics || finding.code
      });
      break;
    }
    case 'toggle-demo': {
      const current = state.source;
      current.seeded = !current.seeded;
      current.bundle = current.seeded ? seedBundle(current.clean).bundle : current.clean;
      load(state.sources.indexOf(current), state.timeline.patient?.index);
      announce(current.seeded ? 'Loaded two seeded validation findings in the demo copy.' : 'Restored the unseeded demo bundle.');
      $('quality').querySelector('[data-action="toggle-demo"]')?.focus({ preventScroll: true });
      break;
    }
    case 'copy-path':
      try { await navigator.clipboard.writeText(state.detail.path); $('copy-status').textContent = 'Copied'; }
      catch { $('copy-status').textContent = 'Select the field path to copy it.'; }
      break;
  }
});

async function loadSamples() {
  try {
    const bundled = globalThis.retinaDeskSamples;
    const fetchJson = async path => {
      const response = await fetch(path);
      if (!response.ok) throw new Error(`Could not load ${path}`);
      return response.json();
    };
    const cases = bundled || await Promise.all((await fetchJson('./fixtures/index.json')).map(async item => ({
      file: item.file, bundle: await fetchJson(`./fixtures/${item.file}.json`),
      ...(item.report ? { report: await fetchJson(`./fixtures/${item.report}`) } : {})
    })));
    for (const { file, bundle, report } of cases) {
      addSource(bundle, file, true);
      if (report) {
        const digest = await bundleDigest(bundle);
        state.sources.at(-1).reports.set(digest, readStandardsReport(report, digest));
      }
    }
    state.sources[0].bundle = seedBundle(state.sources[0].clean).bundle;
    state.sources[0].seeded = true;
    load(0);
  } catch {
    $('patient').innerHTML = demoOnly ? '<h1>Demo unavailable</h1>' : '<h1>Import a FHIR bundle</h1>';
    announce(demoOnly ? 'The synthetic records could not be loaded.' :
      'The built-in demo could not be loaded. You can still import a FHIR R4 Bundle.', true);
  }
}

loadSamples();
