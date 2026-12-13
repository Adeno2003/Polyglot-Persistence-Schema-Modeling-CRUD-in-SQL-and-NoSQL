import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { checkCapacity, now, required } from './model.js';

const join = `
  SELECT t.id, t.title, t.created_at, t.updated_at,
         s.id AS stop_id, s.name, s.visited,
         s.created_at AS stop_created, s.updated_at AS stop_updated
  FROM trips AS t LEFT JOIN stops AS s ON s.trip_id = t.id`;

function assemble(rows) {
  const trips = new Map();
  for (const row of rows) {
    const { id, title, created_at, updated_at } = row;
    if (!trips.has(id)) trips.set(id, { id, title, created_at, updated_at, stops: [] });
    if (row.stop_id !== null) {
      trips.get(id).stops.push({
        id: row.stop_id, name: row.name, visited: Boolean(row.visited),
        created_at: row.stop_created, updated_at: row.stop_updated
      });
    }
  }
  return [...trips.values()];
}

export function openSql(file, log = () => {}) {
  const db = new DatabaseSync(file);
  try {
    db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
    if (db.prepare('PRAGMA foreign_keys').get().foreign_keys !== 1) {
      throw new Error('Foreign keys must be enabled.');
    }
  } catch (error) {
    db.close();
    throw error;
  }

  function query(sql) {
    log('SQLite | ' + sql.trim().replace(/\s+/g, ' '));
    return db.prepare(sql);
  }

  // Only synchronous work belongs inside this transaction.
  function write(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function insertStop(id, position, stop) {
    query(`INSERT INTO stops (id, trip_id, position, name, visited, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      stop.id, id, position, stop.name, Number(stop.visited), stop.created_at, stop.updated_at
    );
  }

  function get(id) {
    const rows = query(join + ' WHERE t.id = ? ORDER BY s.position').all(id);
    return required(assemble(rows)[0]);
  }

  function touch(id) {
    query('UPDATE trips SET updated_at = ? WHERE id = ?').run(now(), id);
    return get(id);
  }

  return {
    db, // Used by the CLI and tests for independent inspection.
    get,
    list() {
      return assemble(query(join + ' ORDER BY t.created_at DESC, t.id, s.position').all());
    },
    create(trip) {
      return write(() => {
        query('INSERT INTO trips (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
          .run(trip.id, trip.title, trip.created_at, trip.updated_at);
        trip.stops.forEach((stop, index) => insertStop(trip.id, index + 1, stop));
        return get(trip.id);
      });
    },
    rename(id, title) {
      return write(() => {
        required(query('UPDATE trips SET title = ?, updated_at = ? WHERE id = ?')
          .run(title, now(), id).changes);
        return get(id);
      });
    },
    remove(id) {
      required(query('DELETE FROM trips WHERE id = ?').run(id).changes);
    },
    addStop(id, stop) {
      return write(() => {
        const { count, next } = query(`SELECT count(*) AS count, coalesce(max(position), 0) + 1 AS next
                                       FROM stops WHERE trip_id = ?`).get(id);
        checkCapacity(count + 1);
        // No parent pre-check. An orphan must fail at SQLite's foreign key.
        insertStop(id, next, stop);
        return touch(id);
      });
    },
    visit(id, stopId, visited) {
      return write(() => {
        required(query('UPDATE stops SET visited = ?, updated_at = ? WHERE trip_id = ? AND id = ?')
          .run(Number(visited), now(), id, stopId).changes, 'Stop');
        return touch(id);
      });
    },
    removeStop(id, stopId) {
      return write(() => {
        required(query('DELETE FROM stops WHERE trip_id = ? AND id = ?').run(id, stopId).changes, 'Stop');
        return touch(id);
      });
    },
    close: () => db.close()
  };
}
