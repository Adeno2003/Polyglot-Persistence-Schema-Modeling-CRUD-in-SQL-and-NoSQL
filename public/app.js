const el = id => document.getElementById(id);
const engines = [...document.querySelectorAll('[data-engine]')];
let engine = 'sql';
let trips = [];
let active;
let editing = false;
let busy = false;

async function run(action) {
  if (busy) return;
  busy = true;
  el('error').hidden = true;
  const focused = document.activeElement;
  document.querySelector('main').inert = true;
  engines.forEach(button => { button.disabled = true; });
  try {
    await action();
  } catch (error) {
    el('error').textContent = error.message;
    el('error').hidden = false;
    render();
  } finally {
    busy = false;
    document.querySelector('main').inert = false;
    engines.forEach(button => { button.disabled = false; });
    if (focused?.isConnected) focused.focus({ preventScroll: true });
  }
}

async function request(method = 'GET', path = '', body, expectedError) {
  const response = await fetch('/api/' + engine + '/trips' + path, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const data = await response.json();
  if (expectedError) {
    if (response.status !== expectedError) throw new Error('Unexpected check result: HTTP ' + response.status);
    return response.status + ' · ' + data.error;
  }
  if (!response.ok) throw new Error(data.error);
  el('status').textContent = method + ' ' + response.status;
  return data;
}

function show(trip) {
  if (trip) {
    const index = trips.findIndex(item => item.id === trip.id);
    if (index < 0) trips.unshift(trip);
    else trips[index] = trip;
  }
  if (active?.id !== trip?.id) el('add').reset();
  active = trip;
  render();
}

function render() {
  const sql = engine === 'sql';
  engines.forEach(button => button.setAttribute('aria-pressed', button.dataset.engine === engine));
  el('model').textContent = sql ? 'SQLite · Relational' : 'LevelDB · NoSQL';
  el('hint').textContent = sql
    ? 'Trips and stops live in separate tables. A join brings them together.'
    : 'One key stores a trip with all its stops. One lookup reads the whole plan.';
  el('count').textContent = trips.length;
  el('trips').replaceChildren();
  for (const trip of trips) {
    const button = document.createElement('button');
    button.setAttribute('aria-current', trip.id === active?.id);
    const meta = document.createElement('small');
    meta.textContent = trip.stops.length + (trip.stops.length === 1 ? ' stop' : ' stops');
    button.append(trip.title, meta);
    button.onclick = () => run(async () => show(await request('GET', '/' + trip.id)));
    el('trips').append(button);
  }
  el('welcome').hidden = Boolean(active);
  el('itinerary').hidden = el('inspect').hidden = !active;
  el('title').textContent = active?.title ?? 'Plan a day out';
  el('title').parentElement.classList.toggle('long-title', el('title').textContent.length > 22);
  el('caption').textContent = active ? 'Day trip' : 'Seattle, Washington';
  if (!active) {
    el('data').textContent = '';
    el('stops').replaceChildren();
    return;
  }
  const count = active.stops.filter(stop => stop.visited).length;
  el('progress').max = active.stops.length || 1;
  el('progress').value = count;
  el('visited').textContent = count + ' of ' + active.stops.length + ' visited';
  el('source').textContent = sql ? 'API response assembled from trips LEFT JOIN stops.' : 'JSON stored under trip:' + active.id;
  el('data').textContent = JSON.stringify(active, null, 2);
  el('stops').replaceChildren(...active.stops.map(stopRow));
  el('add').hidden = active.stops.length >= 30;
}

function stopRow(stop) {
  const item = document.createElement('li');
  const label = document.createElement('label');
  const box = document.createElement('input');
  const text = document.createElement('span');
  const remove = document.createElement('button');
  const path = '/' + active.id + '/stops/' + stop.id;
  box.type = 'checkbox';
  box.checked = stop.visited;
  box.onchange = () => run(async () => show(await request('PATCH', path, { visited: box.checked })));
  text.textContent = stop.name;
  remove.textContent = '×';
  remove.setAttribute('aria-label', 'Remove ' + stop.name);
  remove.onclick = () => run(async () => show(await request('DELETE', path)));
  label.append(box, text);
  item.append(label, remove);
  return item;
}

function switchStore(name) {
  return run(async () => {
    engine = name;
    trips = [];
    show(undefined);
    el('results').hidden = true;
    el('inspect').open = false;
    trips = await request();
    show(trips[0]);
  });
}

for (const button of engines) button.onclick = () => switchStore(button.dataset.engine);

function openForm(rename) {
  editing = rename;
  el('dialog-heading').textContent = rename ? 'Rename trip' : 'New trip';
  el('save').textContent = rename ? 'Save name' : 'Create trip';
  el('trip-title').value = rename ? active.title : '';
  el('trip-title').setCustomValidity('');
  el('dialog').showModal();
  el('trip-title').select();
}

el('new').onclick = () => openForm(false);
el('rename').onclick = () => openForm(true);
el('cancel').onclick = () => el('dialog').close();
for (const field of [el('trip-title'), el('name')]) {
  field.oninput = () => field.setCustomValidity(field.value.trim() ? '' : 'Enter a name.');
}

el('edit').onsubmit = event => {
  event.preventDefault();
  const title = el('trip-title').value.trim();
  el('dialog').close();
  run(async () => show(editing
    ? await request('PATCH', '/' + active.id, { title })
    : await request('POST', '', { title })));
};

el('sample').onclick = () => run(async () => show(await request('POST', '', {
  title: 'Seattle Saturday', stops: ['Pike Place Market', 'Seattle Center', 'Gas Works Park']
})));

el('add').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    show(await request('POST', '/' + active.id + '/stops', { name: el('name').value }));
    el('add').reset();
  });
};

el('delete').onclick = () => {
  if (!confirm('Delete this trip and all its stops?')) return;
  run(async () => {
    await request('DELETE', '/' + active.id);
    trips = trips.filter(trip => trip.id !== active.id);
    show(trips.length ? await request('GET', '/' + trips[0].id) : undefined);
  });
};

el('checks').onclick = () => run(async () => {
  const missing = '/' + crypto.randomUUID();
  const first = engine === 'sql'
    ? await request('POST', missing + '/stops', { name: 'Orphan' }, 400)
    : await request('POST', '', { title: ' ' }, 400);
  const second = await request('GET', missing, undefined, 404);
  el('results').textContent = 'Expected responses ✓\n' + first + '\n' + second;
  el('results').hidden = false;
});

switchStore(engine);
