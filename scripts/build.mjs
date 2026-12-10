import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const [outputPath, mode] = process.argv.slice(2);
const demoOnly = mode === '--demo-only';
if (mode && !demoOnly) throw new Error(`Unknown build option: ${mode}`);
const read = file => readFile(new URL(file, root), 'utf8');
const manifest = JSON.parse(await read('fixtures/index.json'));
const samples = await Promise.all(manifest.map(async ({ file, report }) => ({ file, bundle: JSON.parse(await read(`fixtures/${file}.json`)),
  ...(report ? { report: JSON.parse(await read(`fixtures/${report}`)) } : {}) })));
const css = await read('styles.css');
const notice = await read('fixtures/NOTICE.md');
const license = await read('fixtures/LICENSE-MITRE.txt');
const scripts = await Promise.all(['fhir.js', 'patient-links.js', 'validator.js', 'timeline.js', 'demo.js', 'standards.js', 'app.js'].map(read));
const code = `globalThis.retinaDeskSamples = ${JSON.stringify(samples).replace(/</g, '\\u003c')};\n` +
  scripts.map(script => script.replace(/^import [^\n]+;\r?\n/gm, '').replace(/^export /gm, '')).join('\n');
if (/<\/script/i.test(code) || /<\/style/i.test(css)) throw new Error('Unexpected raw HTML closing tag in the standalone app.');
const hash = value => createHash('sha256').update(value.replace(/\r\n?/g, '\n')).digest('base64');
const policy = `default-src 'none'; script-src 'sha256-${hash(code)}'; style-src 'sha256-${hash(css)}'; img-src data:; base-uri 'none'; form-action 'none'`;
const template = await read('index.html');
const page = (demoOnly ? template.replace('<body>', '<body data-demo-only>') : template)
  .replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${policy}">`)
  .replace('<link rel="stylesheet" href="./styles.css">', () => `<style>${css}</style>`)
  .replace('<script type="module" src="./app.js"></script>', () => `<script type="module">${code}</script>`)
  .replace('</body>', () => `<!--\n${`${notice}\n${license}`.replaceAll('--', '—')}\n-->\n</body>`);
const output = outputPath || new URL('Retina-Desk.html', root);
await mkdir(dirname(output instanceof URL ? fileURLToPath(output) : output), { recursive: true });
await writeFile(output, page);
console.log(`Built offline browser app at ${output}`);
