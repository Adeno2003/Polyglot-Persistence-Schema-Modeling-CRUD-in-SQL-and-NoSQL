import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newTrip, newStop } from '../src/model.js';
import { start } from '../src/server.js';

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'daytrip-api-'));
  const lines = [];
  const open = () => start({ port: 0, directory, log: line => lines.push(line) });
  let app = await open();
  t.after(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });

  async function send(engine, method = 'GET', path = '', body, expected = 200) {
    const response = await fetch(app.url + '/api/' + engine + '/trips' + path, {
      method, headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body)
    });
    const data = await response.json();
    assert.equal(response.status, expected, method + ' ' + path + ': ' + JSON.stringify(data));
    if (expected >= 400) assert.ok(data.error);
    return data;
  }
  return {
    lines, send, stores: app.stores,
    async restart() { await app.close(); app = await open(); }
  };
}

for (const engine of ['sql', 'nosql']) {
  test(engine + ' | full HTTP CRUD, empty trips, stop ownership and read-back', async t => {
    const { send, stores } = await fixture(t);
    const request = (...args) => send(engine, ...args);
    const first = await request('POST', '', { title: ' Seattle ', stops: ['Market', 'Pier'] }, 201);
    const path = '/' + first.id;
    assert.equal(first.title, 'Seattle');
    assert.deepEqual(first.stops.map(s => s.name), ['Market', 'Pier']);
    assert.deepEqual(await request('GET', path), first);
    const second = await request('POST', '', { title: 'Portland' }, 201);
    assert.deepEqual(second.stops, []);
    assert.equal((await request()).length, 2);
    const stopPath = '/stops/' + first.stops[0].id;
    await request('PATCH', '/' + second.id + stopPath, { visited: true }, 404);
    await request('DELETE', '/' + second.id + stopPath, undefined, 404);
    await request('PATCH', path, { title: 'Seattle weekend' });
    await request('PATCH', path + stopPath, { visited: true });
    const changed = await request('GET', path);
    assert.equal(changed.title, 'Seattle weekend');
    assert.deepEqual(changed.stops.map(s => s.visited), [true, false]);
    await request('DELETE', path + stopPath);
    await request('POST', path + '/stops', { name: 'Park' }, 201);
    assert.deepEqual((await request('GET', path)).stops.map(s => s.name), ['Pier', 'Park']);
    await request('DELETE', path);
    await request('GET', path, undefined, 404);
    await request('DELETE', path, undefined, 404);
    assert.deepEqual(await request(), [second]);
    if (engine === 'sql') {
      assert.equal(stores.sql.db.prepare('SELECT count(*) AS n FROM stops WHERE trip_id = ?').get(first.id).n, 0);
    } else {
      assert.equal(await stores.nosql.db.get('trip:' + first.id), undefined);
    }
  });

  test(engine + ' | validation, 30-stop limit and missing parents', async t => {
    const { send } = await fixture(t);
    for (const payload of ['{', 'null', [], {}, { title: '  ' }, { title: 'a'.repeat(81) },
      { title: 'A', stops: ['first', ''] }, { title: 'A', stops: 'first' },
      { title: 'A', stops: Array(31).fill('x') }]) {
      await send(engine, 'POST', '', payload, 400);
    }
    assert.deepEqual(await send(engine), []);
    const trip = await send(engine, 'POST', '', { title: 'a'.repeat(80), stops: Array(30).fill('A') }, 201);
    await send(engine, 'POST', '/' + trip.id + '/stops', { name: '31' }, 400);
    await send(engine, 'PATCH', '/' + trip.id + '/stops/' + trip.stops[0].id, { visited: 'true' }, 400);
    assert.deepEqual(await send(engine, 'GET', '/' + trip.id), trip);
    await send(engine, 'GET', '/bad-id', undefined, 400);
    await send(engine, 'PATCH', '/' + randomUUID(), { title: 'Lost' }, 404);
    const bad = await send(engine, 'POST', '/' + randomUUID() + '/stops', { name: 'Orphan' }, engine === 'sql' ? 400 : 404);
    if (engine === 'sql') assert.match(bad.error, /FOREIGN KEY/);
  });

  test(engine + ' | 12 parallel requests keep every stop', async t => {
    const { send } = await fixture(t);
    const trip = await send(engine, 'POST', '', { title: 'Concurrent' }, 201);
    const labels = Array.from({ length: 12 }, (_, i) => 'Stop ' + i);
    await Promise.all(labels.map(name => send(engine, 'POST', '/' + trip.id + '/stops', { name }, 201)));
    const fresh = await send(engine, 'GET', '/' + trip.id);
    assert.deepEqual(fresh.stops.map(s => s.name).sort(), labels.sort());
  });
}

test('SQLite | enforced foreign key, indexed cascade, rollback on a failed second child', async t => {
  const { stores: { sql } } = await fixture(t);
  assert.equal(sql.db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.equal(sql.db.prepare('PRAGMA foreign_key_list(stops)').get().on_delete, 'CASCADE');
  assert.equal(sql.db.prepare('PRAGMA index_info(stops_by_trip)').get().name, 'trip_id');
  assert.throws(() => sql.addStop(randomUUID(), newStop('No trip')), { errcode: 787 });
  const bad = newTrip({ title: 'Roll back', stops: ['First', 'Second'] });
  bad.stops[1].id = bad.stops[0].id;
  assert.throws(() => sql.create(bad), /UNIQUE constraint failed/);
  assert.equal(sql.db.prepare('SELECT count(*) AS n FROM trips').get().n, 0);
  assert.equal(sql.db.prepare('SELECT count(*) AS n FROM stops').get().n, 0);
  assert.equal(sql.db.isTransaction, false);
});

test('SQLite | quotes stay literal, SQL logs contain placeholders', async t => {
  const { send, lines } = await fixture(t);
  const title = "O'Brien's summer trip";
  const saved = await send('sql', 'POST', '', { title, stops: ["Molly Moon's"] }, 201);
  assert.deepEqual(await send('sql', 'GET', '/' + saved.id), saved);
  assert.equal(saved.title, title);
  assert.ok(lines.some(line => line.includes('LEFT JOIN') && line.includes('WHERE t.id = ?')));
  assert.ok(lines.some(line => line.includes('VALUES (?, ?, ?, ?)')));
  assert.ok(lines.every(line => !line.includes(title)));
});

test('LevelDB | one real get returns all embedded stops', async t => {
  const { send, stores: { nosql } } = await fixture(t);
  const trip = await send('nosql', 'POST', '', { title: 'Tacoma', stops: ['Bridge', 'Park'] }, 201);
  const spy = t.mock.method(nosql.db, 'get');
  assert.deepEqual(await send('nosql', 'GET', '/' + trip.id), trip);
  assert.equal(spy.mock.callCount(), 1);
  assert.deepEqual(spy.mock.calls[0].arguments, ['trip:' + trip.id]);
  assert.deepEqual(await nosql.db.keys().all(), ['trip:' + trip.id]);
});

test('Both stores | isolated data survives close and reopen', async t => {
  const { send, restart } = await fixture(t);
  const a = await send('sql', 'POST', '', { title: 'SQL only' }, 201);
  const b = await send('nosql', 'POST', '', { title: 'NoSQL only' }, 201);
  await restart();
  assert.deepEqual(await send('sql'), [a]);
  assert.deepEqual(await send('nosql'), [b]);
});
