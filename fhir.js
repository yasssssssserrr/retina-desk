export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const array = value => Array.isArray(value) ? value : [];
export const typeId = resource => resource?.resourceType && resource?.id ? `${resource.resourceType}/${resource.id}` : '';
export const concept = value => typeof value?.text === 'string' ? value.text :
  array(value?.coding).map(code => code?.display || code?.code).find(value => typeof value === 'string') || '';

const relative = /^([A-Z][A-Za-z]+)\/([A-Za-z0-9.-]{1,64})(?:\/_history\/([A-Za-z0-9.-]{1,64}))?$/;
const history = /\/_history\/([A-Za-z0-9.-]{1,64})$/;
const contained = /^#[A-Za-z0-9.-]{1,64}$/;
const urn = /^urn:(uuid|oid):[^\s]+$/i;
const http = /^https?:\/\/[^\s/?#]+(?:\/[^\s]*)?$/i;

const restfulBase = (fullUrl, key) => {
  if (!key || !http.test(fullUrl)) return '';
  const suffix = `/${key}`;
  return fullUrl.endsWith(suffix) ? fullUrl.slice(0, -suffix.length) : '';
};

export function indexBundle(bundle) {
  const byUrl = new Map();
  const byId = new Map();
  const source = new WeakMap();
  const records = array(bundle?.entry).flatMap((entry, index) => {
    const resource = entry?.resource;
    if (!isObject(resource) || typeof resource.resourceType !== 'string') return [];
    const fullUrl = typeof entry.fullUrl === 'string' ? entry.fullUrl : '';
    const record = { index, resource, fullUrl, key: typeId(resource), path: `Bundle.entry[${index}].resource` };
    source.set(resource, record);
    for (const [map, key] of [[byUrl, fullUrl], [byId, record.key]]) {
      if (!key) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(record);
    }
    return [record];
  });

  function resolve(reference, from) {
    if (typeof reference !== 'string') return { status: 'invalid' };
    if (reference === '#') return { status: 'resolved', resource: from?.resource, record: from };
    if (contained.test(reference)) {
      const candidates = array(from?.resource?.contained).filter(item => item?.id === reference.slice(1));
      return candidates.length === 1 ? { status: 'resolved', resource: candidates[0], record: from } :
        { status: candidates.length ? 'ambiguous' : 'missing' };
    }
    const relativeParts = relative.exec(reference);
    const version = reference.match(history)?.[1];
    const target = reference.replace(history, '');
    let candidates;
    if (relativeParts) {
      const base = restfulBase(from?.fullUrl, from?.key);
      candidates = base ? byUrl.get(`${base}/${target}`) : byId.get(target);
    } else if (urn.test(reference) || http.test(reference)) {
      candidates = byUrl.get(target);
    } else {
      return { status: 'invalid' };
    }
    if (version) candidates = candidates?.filter(record => record.resource.meta?.versionId === version);
    if (candidates?.length === 1) return { status: 'resolved', record: candidates[0], resource: candidates[0].resource };
    if (candidates?.length) return { status: 'ambiguous' };
    if (http.test(reference) && !byUrl.has(target)) return { status: 'external' };
    return { status: 'missing', relative: Boolean(relativeParts) };
  }

  return { records, resolve, recordFor: resource => source.get(resource) };
}

export function parseBundle(text) {
  let bundle;
  try { bundle = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw new Error('The file is not valid JSON. Check the file syntax and try again.'); }
  if (!isObject(bundle) || bundle.resourceType !== 'Bundle') {
    throw new Error('Choose a FHIR R4 Bundle JSON file. The root resourceType must be Bundle.');
  }
  return bundle;
}

export const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

export function attachmentList(resource) {
  switch (resource.resourceType) {
    case 'Media': return [{ attachment: resource.content, path: 'content' }];
    case 'DocumentReference': return array(resource.content).map((item, index) => ({
      attachment: item?.attachment, path: `content[${index}].attachment`
    }));
    case 'DiagnosticReport': return array(resource.presentedForm).map((attachment, index) => ({
      attachment, path: `presentedForm[${index}]`
    }));
    case 'Binary': return [{ attachment: resource, path: '' }];
    default: return [];
  }
}

export function imageStatus(attachment) {
  const mime = typeof attachment?.contentType === 'string' ? attachment.contentType.split(';', 1)[0].toLowerCase() : '';
  if (!IMAGE_MIMES.includes(mime)) return { status: 'unsupported', mime };
  const data = attachment?.data;
  if (typeof data !== 'string') return { status: attachment?.url ? 'linked' : 'missing', mime };
  if (data.length > 10 * 1024 * 1024) return { status: 'large', mime };
  const compact = data.replace(/\s/g, '');
  if (compact.length < 16 || compact.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) return { status: 'invalid', mime };
  const prefix = atob(compact.slice(0, 16));
  const matches = {
    'image/jpeg': prefix.startsWith('\xff\xd8\xff'),
    'image/png': prefix.startsWith('\x89PNG\r\n\x1a\n'),
    'image/gif': prefix.startsWith('GIF87a') || prefix.startsWith('GIF89a'),
    'image/webp': prefix.startsWith('RIFF') && prefix.slice(8, 12) === 'WEBP'
  };
  return matches[mime] ? { status: 'ready', mime, data: compact } : { status: 'invalid', mime };
}

export function visit(value, callback, path = '') {
  const pending = [[value, path]];
  while (pending.length) {
    const [item, current] = pending.pop();
    if (!isObject(item) && !Array.isArray(item)) continue;
    callback(item, current);
    const entries = Array.isArray(item) ? item.entries() : Object.entries(item);
    for (const [key, child] of entries) {
      if (key === 'text' && isObject(child) && typeof child.div === 'string') continue;
      pending.push([child, Array.isArray(item) ? `${current}[${key}]` : current ? `${current}.${key}` : key]);
    }
  }
}
