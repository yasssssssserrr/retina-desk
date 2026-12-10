import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { array, parseBundle } from '../fhir.js';
import { bundleDigest, readStandardsReport, standardsEngine } from '../standards.js';

const validatorHash = '1106b9d58f9e363e47bea7c4fc065841e5fc91fe9d062775c3bfdd212bd653cc';
const [input, output] = process.argv.slice(2);
const { RETINA_FHIR_JAR: jarSetting, RETINA_FHIR_CACHE_HOME: cacheHome } = process.env;
if (!input || !output || !jarSetting || !cacheHome) {
  console.error('Set RETINA_FHIR_JAR and RETINA_FHIR_CACHE_HOME, then run npm run validate:fhir -- <bundle.json> <report.json>.');
  process.exit(2);
}
const jar = resolve(jarSetting);
const hash = createHash('sha256');
for await (const chunk of createReadStream(jar)) hash.update(chunk);
if (hash.digest('hex') !== validatorHash) throw new Error('FHIR validator SHA-256 differs from the pinned release digest.');

const path = resolve(input);
const outPath = resolve(output);
if (path === outPath) throw new Error('Choose a different path for the report.');
if ((await stat(path)).size > 30 * 1024 * 1024) throw new Error('Choose a Bundle JSON file smaller than 30 MiB.');
const source = parseBundle(await readFile(path, 'utf8'));
const digest = await bundleDigest(source);
const scratch = await mkdtemp(join(tmpdir(), 'retina-fhir-report-'));
try {
  const normalized = join(scratch, 'bundle.json');
  const outcomePath = join(scratch, 'outcome.json');
  await writeFile(normalized, JSON.stringify(source), { mode: 0o600 });
  const args = [`-Duser.home=${resolve(cacheHome)}`, '-Dfile.encoding=UTF-8', '-Xmx3g', '-jar', jar, normalized,
    '-version', standardsEngine.fhirVersion, '-ig', standardsEngine.implementationGuide,
    '-no-http-access', '-disable-default-resource-fetcher', '-tx', 'n/a', '-output', outcomePath];
  const code = await new Promise((done, reject) => {
    const diagnostics = process.env.RETINA_FHIR_DIAGNOSTICS === '1';
    const child = spawn('java', args, { stdio: diagnostics ? 'inherit' : 'ignore', windowsHide: true, timeout: 600_000 });
    child.once('error', reject);
    child.once('exit', (value, signal) => signal ? reject(new Error('FHIR validation stopped or exceeded the time limit.')) : done(value));
  });
  let outcome;
  try { outcome = JSON.parse(await readFile(outcomePath, 'utf8')); }
  catch { throw new Error(`The validator returned ${code} without an OperationOutcome. Check that the pinned packages are preloaded into the cache.`); }
  if (outcome.resourceType === 'Bundle') {
    if (!array(outcome.entry).length || !array(outcome.entry).every(item => item?.resource?.resourceType === 'OperationOutcome')) {
      throw new Error('The validator produced an unsupported result.');
    }
    outcome = { resourceType: 'OperationOutcome', issue: outcome.entry.flatMap(item => array(item.resource.issue)) };
  }
  const extensions = array(outcome.extension).filter(extension =>
    extension?.url !== 'http://hl7.org/fhir/StructureDefinition/operationoutcome-file');
  if (extensions.length) outcome.extension = extensions;
  else delete outcome.extension;
  const report = readStandardsReport({ schemaVersion: 1, engine: standardsEngine, bundleSha256: digest, outcome }, digest);
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  const counts = Object.groupBy(outcome.issue, issue => issue.severity);
  const errors = (counts.error?.length ?? 0) + (counts.fatal?.length ?? 0);
  console.log(`HL7 report written. ${errors} error(s), ${counts.warning?.length ?? 0} warning(s).`);
  if (errors) process.exitCode = 1;
} finally {
  if (dirname(scratch) === resolve(tmpdir()) && basename(scratch).startsWith('retina-fhir-report-')) {
    await rm(scratch, { recursive: true, force: true });
  }
}
