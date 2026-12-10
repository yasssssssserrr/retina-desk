import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

const root = new URL('./', import.meta.url);
const staticFiles = new Set(['index.html', 'styles.css', 'app.js', 'fhir.js', 'timeline.js', 'validator.js', 'demo.js', 'patient-links.js', 'standards.js',
  'fixtures/index.json', 'fixtures/isa.json', 'fixtures/clara.json', 'fixtures/marybelle.json', 'fixtures/isa.hl7.json']);
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json' };
const port = Number(process.env.PORT ?? 4173);

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
  const path = req.url?.split('?')[0];
  if (path === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : '{"status":"ok"}');
    return;
  }
  const file = path === '/' ? 'index.html' : path?.slice(1);
  if (!staticFiles.has(file)) { res.writeHead(404).end('File not found'); return; }
  try {
    const body = await readFile(new URL(file, root));
    res.writeHead(200, { 'Content-Type': `${mime[extname(file)]}; charset=utf-8`, 'Content-Length': body.byteLength });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch (error) {
    console.error(error.message);
    res.writeHead(500).end('Unable to serve the file');
  }
});

server.listen(port, '127.0.0.1', () => console.log(`Retina Desk is ready at http://127.0.0.1:${server.address().port}/`));
