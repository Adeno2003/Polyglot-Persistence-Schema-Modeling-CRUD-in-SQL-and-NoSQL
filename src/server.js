import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError, label, newStop, newTrip } from './model.js';
import { openSql } from './sql.js';
import { openNoSql } from './nosql.js';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/sound.svg', ['sound.svg', 'image/svg+xml']]
]);
const route = /^\/api\/(sql|nosql)\/trips(?:\/([^/]+)(?:\/(stops)(?:\/([^/]+))?)?)?$/;
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

async function readBody(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new HttpError(400, 'Use application/json.');
  }
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 32768) throw new HttpError(400, 'Request is too large.');
  }
  let data;
  try { data = JSON.parse(body); } catch { throw new HttpError(400, 'Invalid JSON.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new HttpError(400, 'Expected a JSON object.');
  }
  return data;
}

async function api(req, path, stores) {
  const match = route.exec(path);
  if (!match) throw new HttpError(404, 'Route not found.');
  const [, engine, id, stops, stopId] = match;
  const store = stores[engine];
  if ((id && !uuid.test(id)) || (stopId && !uuid.test(stopId))) {
    throw new HttpError(400, 'Invalid ID.');
  }

  if (req.method === 'GET' && !stops) {
    return [200, id ? await store.get(id) : await store.list()];
  }
  if (req.method === 'POST' && !id) {
    return [201, await store.create(newTrip(await readBody(req)))];
  }
  if (req.method === 'POST' && stops && !stopId) {
    return [201, await store.addStop(id, newStop((await readBody(req)).name))];
  }
  if (req.method === 'PATCH' && id && !stops) {
    return [200, await store.rename(id, label((await readBody(req)).title))];
  }
  if (req.method === 'PATCH' && stopId) {
    const { visited } = await readBody(req);
    if (typeof visited !== 'boolean') throw new HttpError(400, 'Visited must be true or false.');
    return [200, await store.visit(id, stopId, visited)];
  }
  if (req.method === 'DELETE' && stopId) {
    return [200, await store.removeStop(id, stopId)];
  }
  if (req.method === 'DELETE' && id && !stops) {
    await store.remove(id);
    return [200, { deleted: id }];
  }
  throw new HttpError(405, 'Method not allowed.');
}

export async function start({ directory = resolve('data'), port = 3000, log = console.log } = {}) {
  mkdirSync(directory, { recursive: true });
  const sql = openSql(join(directory, 'trips.sqlite'), log);
  let nosql;
  try {
    nosql = await openNoSql(join(directory, 'level'), log);
  } catch (error) {
    sql.close();
    throw error;
  }
  const stores = { sql, nosql };
  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    res.once('finish', () => log(req.method + ' ' + path + ' → ' + res.statusCode));
    function json(status, payload) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
    }
    try {
      if (req.method === 'GET' && assets.has(path)) {
        const [name, type] = assets.get(path);
        const file = readFileSync(new URL('../public/' + name, import.meta.url));
        res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
        res.end(file);
        return;
      }
      if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) {
        throw new HttpError(403, 'Open the local app to make changes.');
      }
      const [status, data] = await api(req, path, stores);
      json(status, data);
    } catch (error) {
      if (error instanceof HttpError) return json(error.status, { error: error.message });
      if (error.errcode === 787) return json(400, { error: 'FOREIGN KEY constraint failed. Trip does not exist.' });
      console.error(error);
      json(500, { error: 'Database request failed.' });
    }
  });

  async function close() {
    if (server.listening) await new Promise(done => server.close(done));
    sql.close();
    await nosql.close();
  }
  try {
    await new Promise((done, fail) => {
      server.once('error', fail);
      server.listen(port, '127.0.0.1', done);
    });
  } catch (error) {
    await close();
    throw error;
  }
  const url = 'http://127.0.0.1:' + server.address().port;
  return { url, stores, close };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await start({ port: Number(process.env.PORT || 3000) });
  console.log('Daytrip is running at ' + app.url + '  •  Ctrl+C to stop');
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close());
}
