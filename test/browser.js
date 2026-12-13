import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { start } from '../src/server.js';

const directory = mkdtempSync(join(tmpdir(), 'daytrip-browser-'));
const app = await start({ directory, port: 0, log: () => {} });
let browser;

async function check(viewport) {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(5000);
  const errors = [];
  const requests = [];
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Network.enable');
  devtools.on('Network.responseReceived', ({ response }) => {
    const path = new URL(response.url).pathname;
    if (path.startsWith('/api/')) requests.push({ path, status: response.status });
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => errors.push(request.url()));
  page.on('console', msg => {
    if (['warning', 'error'].includes(msg.type()) &&
        !/^Failed to load resource:.*status of (400|404)\b/.test(msg.text())) {
      errors.push(msg.text());
    }
  });
  page.on('dialog', dialog => dialog.accept());
  const ready = () => page.waitForSelector('main:not([inert])', { state: 'attached' });
  const click = async selector => { await page.locator(selector).click(); await ready(); };
  const fits = async () => {
    assert.deepEqual(await page.evaluate(() => {
      const nodes = document.querySelectorAll('body, h1, nav button, label, pre, .actions, #add');
      return Array.from(nodes).filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.tagName);
    }), [], 'Unexpected horizontal overflow');
  };
  await page.goto(app.url);
  await ready();
  for (const engine of ['sql', 'nosql']) {
    await click('[data-engine="' + engine + '"]');
    const startIndex = requests.length;
    await click('#sample');
    await click('nav button');
    await click('li:first-child input');
    assert.equal(await page.textContent('#visited'), '1 of 3 visited');
    await click('summary');
    assert.equal(JSON.parse(await page.textContent('pre')).stops[0].visited, true);
    await fits();
    await click('#new');
    await page.fill('#trip-title', '   ');
    await click('#save');
    assert.ok(await page.isVisible('dialog'));
    await page.fill('#trip-title', 'B'.repeat(95));
    assert.equal((await page.inputValue('#trip-title')).length, 80);
    await click('#save');
    assert.equal(await page.textContent('h1'), 'B'.repeat(80));
    await page.fill('#name', '   ');
    await click('#add button');
    assert.equal(await page.locator('li').count(), 0);
    await page.fill('#name', 'C'.repeat(80));
    await click('#add button');
    assert.equal(await page.textContent('li span'), 'C'.repeat(80));
    await fits();
    await click('li button');
    await click('#rename');
    await page.fill('#trip-title', 'Seattle & the Sound');
    await click('#save');
    assert.equal(await page.textContent('h1'), 'Seattle & the Sound');
    await click('#delete');
    assert.equal(await page.textContent('h1'), 'Seattle Saturday');
    await click('#delete');
    assert.equal(await page.textContent('#count'), '0');
    assert.ok(await page.isVisible('#sample'));
    assert.ok(requests.slice(startIndex).every(r => [200, 201].includes(r.status)));
    await click('#checks');
    assert.match(await page.textContent('#results'), /400[^]*404/);
    await fits();
    const relevant = requests.slice(startIndex);
    assert.ok(relevant.every(r => r.path.startsWith('/api/' + engine + '/')));
    assert.deepEqual(relevant.map(r => r.status).slice(-2), [400, 404]);
    assert.deepEqual([...new Set(relevant.map(r => r.status))].sort(), [200, 201, 400, 404]);
    assert.deepEqual(errors, []);
    assert.equal(await page.isVisible('#error'), false);
    console.log('PASS', viewport.width + 'x' + viewport.height, engine,
      '| CRUD, validation, layout, console | HTTP', relevant.map(r => r.status).join(' '));
  }
  await page.close();
}

try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  console.log('Chromium', browser.version());
  await check({ width: 1366, height: 880 });
  await check({ width: 375, height: 812 });
} finally {
  await browser?.close();
  await app.close();
  rmSync(directory, { recursive: true, force: true });
}
