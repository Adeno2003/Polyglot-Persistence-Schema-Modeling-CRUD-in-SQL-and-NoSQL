import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { openSql } from './src/sql.js';
import { openNoSql } from './src/nosql.js';
import { newTrip, newStop } from './src/model.js';

const mode = process.argv[2];
if (!['sql', 'nosql'].includes(mode)) throw new Error('Choose sql or nosql.');
const sql = mode === 'sql';
const input = process.argv.includes('--step') ? createInterface({ input: process.stdin, output: process.stdout }) : null;
const directory = mkdtempSync(join(tmpdir(), 'daytrip-demo-'));
const store = sql ? openSql(join(directory, 'demo.sqlite')) : await openNoSql(join(directory, 'level'));
const db = store.db;
const trip = newTrip({ title: 'Seattle Saturday', stops: ['Pike Place Market', 'Gas Works Park'] });
const key = 'trip:' + trip.id;
const show = value => console.log(JSON.stringify(value, null, 2));

async function step(title) {
  if (input) await input.question('\nPress Enter for ' + title + ' ... ');
  console.log('\n' + title);
}

function joined() {
  const sql = `SELECT t.title, s.position, s.name, s.visited
               FROM trips t LEFT JOIN stops s ON s.trip_id = t.id
               WHERE t.id = ? ORDER BY s.position`;
  console.log(sql.replace(/\s+/g, ' '));
  const rows = db.prepare(sql).all(trip.id);
  console.table(rows);
  return rows;
}

try {
  console.log((sql ? 'SQLite' : 'LevelDB') + ' • Live database demo • Isolated temporary data');
  await step('1. CREATE a trip with two stops');
  await store.create(trip);
  assert.equal((await store.list()).length, 1);
  if (sql) {
    console.table(db.prepare('SELECT id, title FROM trips').all());
    console.table(db.prepare('SELECT trip_id, position, name FROM stops').all());
  } else {
    console.log('Stored one key:', key);
    assert.deepEqual(await db.keys().all(), [key]);
  }

  await step('2. READ the whole trip');
  if (sql) {
    assert.equal(joined().length, 2);
  } else {
    console.log('One db.get("' + key + '")');
    const record = await db.get(key);
    show(record);
    assert.deepEqual(record, trip);
  }

  await step('3. UPDATE the first stop to visited');
  await store.visit(trip.id, trip.stops[0].id, true);
  if (sql) {
    assert.equal(joined()[0].visited, 1);
  } else {
    const record = await db.get(key);
    show(record.stops);
    assert.equal(record.stops[0].visited, true);
    assert.equal(record.stops[1].visited, false);
  }

  await step('4. DELETE the trip and verify cleanup');
  await store.remove(trip.id);
  if (sql) {
    const counts = db.prepare(`SELECT (SELECT count(*) FROM trips) AS trips_remaining,
                                     (SELECT count(*) FROM stops) AS stops_remaining`).get();
    console.table([counts]);
    assert.equal(counts.trips_remaining + counts.stops_remaining, 0);
    await step('5. Try to add a stop to the deleted trip');
    console.log('PRAGMA foreign_keys =', db.prepare('PRAGMA foreign_keys').get().foreign_keys);
    assert.throws(() => store.addStop(trip.id, newStop('Orphan stop')), error => {
      console.log('SQLite rejected the insert:', error.message, '(' + error.errcode + ')');
      return error.errcode === 787;
    });
    assert.equal(db.prepare('SELECT count(*) AS n FROM stops').get().n, 0);
  } else {
    const missing = await db.get(key);
    console.log('db.get after delete:', missing, '• keys left:', await db.keys().all());
    assert.equal(missing, undefined);
    assert.equal((await db.keys().all()).length, 0);
  }
  console.log('\nPASS • All checks completed.');
} finally {
  input?.close();
  await store.close();
  rmSync(directory, { recursive: true, force: true });
}
