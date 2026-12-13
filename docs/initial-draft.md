# First draft · trip planner

Snapshot of the initial AI design for review. These snippets are for comparison only.
Each trip has a UUID, a title and a list of places. In SQLite the stops are rows.
In LevelDB the value is a JSON document.

```sql
CREATE TABLE trips (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE stops (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  visited INTEGER DEFAULT 0
);
```

```js
// SQLite CRUD using a DatabaseSync handle.
function create(trip) {
  sql.prepare('INSERT INTO trips VALUES (?, ?, ?)').run(trip.id, trip.title, trip.created_at)
  for (const stop of trip.stops) {
    sql.prepare('INSERT INTO stops VALUES (?, ?, ?, 0)').run(stop.id, trip.id, stop.name)
  }
}
const read = id => sql.prepare(
  'SELECT t.*, s.id AS stop_id, s.name, s.visited FROM trips t LEFT JOIN stops s ON s.trip_id=t.id WHERE t.id=?'
).all(id)
const list = () => sql.prepare('SELECT * FROM trips').all()
const rename = (id, title) => sql.prepare('UPDATE trips SET title=? WHERE id=?').run(title, id)
const remove = id => sql.prepare('DELETE FROM trips WHERE id=?').run(id)

// LevelDB CRUD with valueEncoding set to json.
const save = trip => level.put('trip:' + trip.id, trip)
const load = id => level.get('trip:' + id)
const allTrips = () => level.values().all()
async function visit(id, stopId) {
  const trip = await load(id)
  trip.stops.find(stop => stop.id === stopId).visited = true
  await save(trip)
}
const drop = id => level.del('trip:' + id)
```
