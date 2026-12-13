# Daytrip · One itinerary, two databases

**Week 05 · Polyglot persistence, schema modeling and CRUD**

A traveler creates a day trip, adds an ordered list of stops and checks off each place they visit. The main question is “Where am I going today?” A second question is “Which stops are still open across all my trips?” Those questions favor different database designs.

Switch between **SQLite** and **LevelDB** in the same local web app. Each selection has its own saved trips. The app never copies data between the two databases.

![SQLite ER diagram alongside a LevelDB trip document](docs/models.svg)

[Setup](#run-locally) · [Live database demos](#live-database-demos) · [AI audit](#ai-disclosure-and-prompt-appendix) · [QA checklist](#qa-checklist) · [Test output](docs/qa-run.txt)

## Run locally

Use **Node.js 24.15 or newer** with npm and a current browser. A recent Node 24 LTS release is recommended. Both database engines run inside Node. No database accounts, credentials, Docker containers or cloud deployment are needed.

1. Download the repository ZIP, extract it, and open a terminal in the folder containing `package.json`. Alternatively, clone it with Git.

   ```sh
   git clone https://github.com/Adeno2003/Polyglot-Persistence-Schema-Modeling-CRUD-in-SQL-and-NoSQL.git
   cd Polyglot-Persistence-Schema-Modeling-CRUD-in-SQL-and-NoSQL
   ```

2. Install the dependencies and start the server.

   ```sh
   npm ci
   npm start
   ```

3. Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Pick **Use Seattle sample** to create a trip with three stops, or **New trip** to start empty. Check a stop, rename the trip and expand **View trip data**. Select a saved trip to read it again by ID.
4. Switch to **LevelDB** and repeat. The sample button is available whenever the selected store is empty. **Delete trip** asks for confirmation and removes that trip and all its stops.

The server creates `data/trips.sqlite`, applies [schema.sql](src/schema.sql) on startup and opens `data/level/`. The schema can run again without erasing data. The sample button is the optional seed step. Only run one app instance per data folder because LevelDB holds an exclusive lock. Press **Ctrl+C** to close both databases. This is a local, single-user teaching app.

## Live database demos

In a second terminal inside the project, run one command at a time. Each demo uses fresh temporary files and the same database code as the app. It inspects the databases directly and removes only its own temporary folder.

```sh
npm run demo:sql -- --step
npm run demo:nosql -- --step
```

Press **Enter** at each step. Omit `-- --step` to run straight through.

| Demo | Evidence to look for |
| --- | --- |
| SQLite | The parent ID matches both foreign keys. The join returns two stops. The first visited value changes from 0 to 1. Deleting the trip leaves both counts at zero. An attempted orphan insert produces SQLite error 787. |
| LevelDB | One key returns the trip and its two stops. The first visited field changes to true. After deletion the same key is undefined and the key list is empty. |

## SQLite design

[SQLite adapter](src/sql.js) · [DDL source](src/schema.sql)

A trip has zero or more stops. A stop is a visit planned for this specific trip. The same place may appear twice or on different trips with different visit status. In third normal form, the title belongs only to the trip. Each stop stores its own name, order, visit status and timestamps. The visited count is computed, so the app never has to keep a second copy of that count in sync.

```sql
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS trips (
  id         TEXT PRIMARY KEY NOT NULL,
  title      TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 80),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS stops (
  id         TEXT PRIMARY KEY NOT NULL,
  trip_id    TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL CHECK (position > 0),
  name       TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  visited    INTEGER NOT NULL DEFAULT 0 CHECK (visited IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS stops_by_trip ON stops(trip_id, position);
CREATE INDEX IF NOT EXISTS trips_by_date ON trips(created_at DESC, id);
```

- The unique index starts with `trip_id`, so SQLite can find a trip’s children for a join or cascade. It also prevents two stops from occupying one position. The date index supports the newest-first trip list.
- One `LEFT JOIN` keeps empty trips visible. User inputs go into bound `?` parameters. The IDs are server-generated UUIDs for both models.
- Creating a trip and its initial stops runs in one `BEGIN IMMEDIATE` transaction. A failed insert rolls the whole operation back. The same rule protects multi-statement edits. A parent deletion is one statement with an enforced cascade.

## LevelDB design

[LevelDB adapter](src/nosql.js) · [Shared validation](src/model.js)

LevelDB is a key-value NoSQL database. Each key points to a complete JSON value. For a trip detail screen the server calls `db.get(key)` once. Array order is the itinerary order. There is no separate stop collection or second lookup.

**Example key** `trip:82ad7634-485b-4d08-b58a-50dbd5a69ea0`

```json
{
  "id": "82ad7634-485b-4d08-b58a-50dbd5a69ea0",
  "title": "Seattle Saturday",
  "created_at": "2026-12-12T17:00:00.000Z",
  "updated_at": "2026-12-12T18:15:00.000Z",
  "stops": [
    {
      "id": "cd013a81-f94f-4524-a27f-063dceab8065",
      "name": "Pike Place Market",
      "visited": true,
      "created_at": "2026-12-12T17:00:00.000Z",
      "updated_at": "2026-12-12T18:15:00.000Z"
    },
    {
      "id": "6ff2708a-e282-4c65-9215-d97b6768f750",
      "name": "Gas Works Park",
      "visited": false,
      "created_at": "2026-12-12T17:00:00.000Z",
      "updated_at": "2026-12-12T17:00:00.000Z"
    }
  ]
}
```

Editing an embedded stop reads the value, changes the array and atomically replaces the whole value with one `put`. A queue serializes these steps within this server. LevelDB does not perform an in-place JSON field update. This approach fits a short itinerary with a limit of 30 stops. Listing trips scans the `trip:` keys and sorts the results. Large lists, frequent independent edits and reports across trips would favor SQLite here.

## Shared HTTP API

Use `/api/sql/trips` or `/api/nosql/trips` as the base path. Send JSON with `Content-Type: application/json`. Replace each ID in braces with a UUID returned by the server. Names are trimmed and limited to 80 characters.

| Method | Path after base | Example request | Success |
| --- | --- | --- | --- |
| POST | base only | `{"title":"Seattle","stops":["Market","Pier"]}` | 201, new trip |
| GET | base only | | 200, trip list |
| GET | `/{tripId}` | | 200, trip with stops |
| PATCH | `/{tripId}` | `{"title":"Saturday"}` | 200, renamed trip |
| POST | `/{tripId}/stops` | `{"name":"Gas Works Park"}` | 201, updated trip |
| PATCH | `/{tripId}/stops/{stopId}` | `{"visited":true}` | 200, updated trip |
| DELETE | `/{tripId}/stops/{stopId}` | | 200, updated trip |
| DELETE | `/{tripId}` | | 200, deleted ID |

Malformed data returns 400. A missing trip or stop normally returns 404. An orphan insert in SQLite reaches the foreign key and returns 400 with the constraint message. LevelDB returns 404 because the parent key is missing.

## AI disclosure and prompt appendix

**Tool used** · ChatGPT with Codex and the GitHub integration. AI generated the initial design and CRUD snippets, reviewed the draft, implemented the corrections, wrote the UI and tests, ran the checks and prepared this documentation.

**Exact user prompt** · One request with the GitHub mention and link shown as plain text. The Week 05 assignment brief was attached.

```text
@GitHub https://github.com/Adeno2003/Polyglot-Persistence-Schema-Modeling-CRUD-in-SQL-and-NoSQL do this assignment for me
```

The attachment specified two related entities, SQL and NoSQL CRUD, a schema audit, a shared app, QA checks and a live walkthrough. Its sample prompt was part of the instructions. No separate follow-up prompt was entered.

### Review of the first draft

The [first draft](docs/initial-draft.md) used bound parameters, a real foreign key with a cascade, a left join and an embedded stops array. The review found several gaps before execution.

| Review item | What needed attention | Change and evidence |
| --- | --- | --- |
| SQL integrity | The draft declared a foreign key without explicitly checking enforcement or indexing the child key. | Enable and verify foreign keys on connection. Add the unique trip and position index. SQLite rejects an orphan with code 787. |
| SQL atomicity | A failure on the second stop could leave a saved trip and its first stop. | Wrap creation in a transaction. A test forces a duplicate child ID and verifies both tables are empty afterward. |
| NoSQL modeling | Embedding fits the detail screen, but the original array had no size limit. | Cap both models at 30 stops. A test counts exactly one LevelDB get for the detail request. |
| Concurrent edits | Two readers could change the same old JSON value and overwrite one edit. | Queue the full read, edit and write operation in this single server. Tests keep all 12 simultaneous additions. |
| Parameters and IDs | Placeholders were correct. The draft assumed IDs already existed. | Generate UUIDs on the server, validate route IDs and bind all SQL values. A name containing an apostrophe survives a round trip. |

## QA checklist

**Local run** · 10 of 10 API and storage tests passed. All four browser combinations passed. Both live CLI demos passed. See the [captured run](docs/qa-run.txt), [API tests](test/api.test.js) and [browser tests](test/browser.js).

- [x] **SQLite CRUD** · Created a trip with two stops, read a join, listed trips, renamed a trip, changed a stop, read back changes and checked the cascade directly.
- [x] **SQL rejection and rollback** · Rejected the orphan and confirmed a failed second child left zero partial rows.
- [x] **LevelDB CRUD** · Verified one key and one lookup, updated an embedded stop, appended and removed stops, deleted the trip and checked the missing key.
- [x] **Persistence and concurrent edits** · Closed and reopened both stores, confirmed independent data and kept 12 concurrent additions in each engine.
- [x] **Forms and layout** · Chromium at 1366 × 880 and 375 × 812. Checked blank fields, 80-character names, input limits, wrapping, progress, rename, removal and delete confirmation.
- [x] **Network and console** · Chromium DevTools Protocol recorded 201 and 200 for normal operations. The two deliberate negative checks returned 400 and 404. No unexpected console errors, warnings, failed connections or uncaught exceptions appeared.
- [x] **Terminal** · SQL logs showed placeholders. No database driver warnings appeared with `--trace-warnings`. The close and reopen test successfully reacquired both data stores.

### Repeat the checks

```sh
npm test
npx playwright install chromium
npm run test:ui
```

The browser installation is needed only for the automated UI checks. To use an existing Chromium executable, set `CHROMIUM_PATH` to its path instead. The tests use temporary databases.

For a live Network check, open the app, press **F12**, select **Network** and filter by **Fetch/XHR**. Create a trip for 201, then click its name for 200. Click **Run API checks** to see the two expected failures. In SQLite, the first attempts an orphan insert. In LevelDB, it submits an empty title. The second reads a missing trip in either engine. The browser may mark those requests in red. Both are intentional and leave saved trips unchanged.

**Design takeaway** · For a report of every unvisited stop across trips, choose SQLite. For a small itinerary that is usually opened and saved as a unit, one LevelDB key is a good fit.
