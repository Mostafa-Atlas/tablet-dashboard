'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');

const publicDir = join(__dirname, '../public');
const html = readFileSync(join(publicDir, 'drift.html'), 'utf8');
const script = ['common', 'drift-backend', 'drift-layout', 'drift']
  .map(name => readFileSync(join(publicDir, 'js', name + '.js'), 'utf8'))
  .join('\n');

async function openDashboard(t, route, initialTime, snapshot = {}, preference) {
  const dom = new JSDOM(html, {
    url: 'https://drift.test/#' + route,
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  t.after(() => dom.window.close());
  const { window } = dom;
  let time = Date.parse(initialTime);
  let tick;
  window.Date.now = () => time;
  window.document.fonts = { ready: Promise.resolve() };
  window.scrollTo = () => {};
  window.setInterval = (callback, delay) => { if (delay === 1000) tick = callback; };
  window.fetch = async path => ({
    ok: true,
    json: async () => path === '/api/me' ? { loggedIn: true } : {
      now: time, timeZone: 'Africa/Cairo', ...snapshot
    }
  });
  if (preference !== undefined) window.localStorage.setItem('drift.clock-format', preference);
  window.eval(script);
  await new Promise(resolve => window.requestAnimationFrame(resolve));

  return {
    window,
    query: selector => window.document.querySelector(selector),
    setTime(value) { time = Date.parse(value); tick(); },
    async navigate(route) {
      const changed = new Promise(resolve => window.addEventListener('hashchange', resolve, { once: true }));
      window.location.hash = route;
      await changed;
    }
  };
}

test('Drift defaults to a 12-hour clock and keeps the live clock correct at noon and midnight', async t => {
  const dashboard = await openDashboard(t, 'tablet', '2026-12-09T09:59:00Z');
  const text = () => dashboard.query('[data-live-clock]').textContent;
  assert.equal(text(), '11:59 AM');
  dashboard.setTime('2026-12-09T10:00:00Z');
  assert.equal(text(), '12:00 PM');
  dashboard.setTime('2026-12-09T22:00:00Z');
  assert.equal(text(), '12:00 AM');
});

test('Drift clock preferences save locally and leave scheduling values in 24-hour form', async t => {
  const initialTime = '2026-12-09T13:30:00Z';
  const dashboard = await openDashboard(t, 'clock', initialTime, {
    todos: [
      { id: 'evening', text: 'Evening task', repeat: 'daily', dueTime: '20:00' },
      { id: 'morning', text: 'Morning task', repeat: 'daily', dueTime: '08:15' }
    ]
  });
  const format = dashboard.query('#clock-format');
  const override = dashboard.query('input[type=datetime-local]');
  assert.equal(format.value, '12');
  assert.equal(override.value, '2026-12-09T15:30');
  override.value = '2026-12-09T21:15';
  format.value = '24';
  format.dispatchEvent(new dashboard.window.Event('change', { bubbles: true }));
  assert.equal(dashboard.query('[data-live-clock]').textContent, '15:30');
  assert.equal(dashboard.query('input[type=datetime-local]').value, '2026-12-09T21:15');

  const preference = dashboard.window.localStorage.getItem('drift.clock-format');
  assert.equal(preference, '24');
  await dashboard.navigate('tablet');
  assert.equal(dashboard.query('[data-live-clock]').textContent, '15:30');

  const reloaded = await openDashboard(t, 'tablet', initialTime, {}, preference);
  assert.equal(reloaded.query('[data-live-clock]').textContent, '15:30');

  await dashboard.navigate('clock');
  const select = dashboard.query('#clock-format');
  select.value = '12';
  select.dispatchEvent(new dashboard.window.Event('change', { bubbles: true }));
  await dashboard.navigate('tablet');
  assert.deepEqual(
    Array.from(dashboard.window.document.querySelectorAll('.timeline .entry-top time'), el => el.textContent),
    ['8:15 AM', '8:00 PM']
  );
});

test('the tablet and admin are the only modes and Connections keeps both data sources', async t => {
  const dashboard = await openDashboard(t, 'tablet', '2026-12-09T10:00:00Z', { display: { showTimers: false } });
  const links = dashboard.window.document.querySelectorAll('#mode-nav a');
  assert.deepEqual(Array.from(links, link => link.dataset.mode), ['dashboard', 'admin']);
  assert.equal(dashboard.query('.feature-row'), null);
  await dashboard.navigate('connections');
  assert.equal(dashboard.query('#mode-nav [aria-current]').dataset.mode, 'admin');
  assert.match(dashboard.query('#work-view').textContent, /Calendar feed/);
  assert.match(dashboard.query('#work-view').textContent, /PC agent/);
});
