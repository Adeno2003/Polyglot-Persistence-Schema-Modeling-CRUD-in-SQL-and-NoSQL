import { ClassicLevel } from 'classic-level';
import { byDate, checkCapacity, now, required } from './model.js';

const key = id => 'trip:' + id;

export async function openNoSql(directory, log = () => {}) {
  const db = new ClassicLevel(directory, { valueEncoding: 'json' });
  await db.open();

  // LevelDB makes one put atomic. Serialize the entire read/edit/put as well,
  // so concurrent requests in this server cannot overwrite each other's edits.
  let lastWrite = Promise.resolve();
  function write(action) {
    const result = lastWrite.then(action);
    lastWrite = result.catch(() => {}); // A rejected edit must not block later requests.
    return result;
  }

  async function get(id) {
    log('LevelDB | GET ' + key(id));
    return required(await db.get(key(id)));
  }

  async function save(trip) {
    log('LevelDB | PUT ' + key(trip.id));
    await db.put(key(trip.id), trip, { sync: true });
    return trip;
  }

  function edit(id, update) {
    return write(async () => {
      const trip = await get(id);
      update(trip);
      trip.updated_at = now();
      return save(trip);
    });
  }

  return {
    db,
    get,
    async list() {
      log('LevelDB | SCAN trip:');
      return (await db.values({ gte: 'trip:', lt: 'trip;' }).all()).sort(byDate);
    },
    create: trip => write(() => save(trip)),
    rename: (id, title) => edit(id, trip => { trip.title = title; }),
    remove: id => write(async () => {
      await get(id);
      log('LevelDB | DEL ' + key(id));
      await db.del(key(id), { sync: true });
    }),
    addStop: (id, stop) => edit(id, trip => {
      checkCapacity(trip.stops.length + 1);
      trip.stops.push(stop);
    }),
    visit: (id, stopId, visited) => edit(id, trip => {
      const stop = required(trip.stops.find(item => item.id === stopId), 'Stop');
      stop.visited = visited;
      stop.updated_at = now();
    }),
    removeStop: (id, stopId) => edit(id, trip => {
      const stop = required(trip.stops.find(item => item.id === stopId), 'Stop');
      trip.stops.splice(trip.stops.indexOf(stop), 1);
    }),
    async close() {
      await lastWrite;
      await db.close();
    }
  };
}
