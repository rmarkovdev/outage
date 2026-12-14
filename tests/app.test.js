// Run: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as config from '../js/config.js';
import * as time from '../js/time.js';
import * as schedule from '../js/schedule.js';
import * as favs from '../js/favs.js';

const A = { ...config, ...time, ...schedule, ...favs };
const read = rel => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const fixture = JSON.parse(read('./fixtures/Poltavaoblenergo-2026-11-08.json'));

const fmt = slots => A.intervals(slots)
  .map(i => `${i.state === 'maybe' ? '?' : ''}${A.hhmm(i.start * 30)}-${A.hhmm(i.end * 30)}`);

test('real Poltava file: group 2.2 on 2026-11-08', () => {
  const days = A.buildDays(fixture, '2.2');
  assert.deepEqual(Object.keys(days), ['2026-11-08']);
  assert.deepEqual(fmt(days['2026-11-08']), [
    '02:30-06:30', '?06:30-07:00',
    '09:30-13:30', '?13:30-14:00',
    '15:30-19:30', '?19:30-20:00',
    '21:30-24:00'
  ]);
});

test('real Poltava file: sub-groups x.1 and x.2 are 30 min apart', () => {
  const d21 = fmt(A.buildDays(fixture, '2.1')['2026-11-08']);
  assert.equal(d21[0], '02:00-06:00');
  assert.equal(d21[1], '?06:00-06:30');
});

test('msecond continues the previous state in its first half', () => {
  const hours = {};
  for (let h = 1; h <= 24; h++) hours[h] = 'yes';
  Object.assign(hours, { 3: 'no', 4: 'msecond' });
  const s = A.slotsFromHours(hours);
  assert.deepEqual(s.slice(4, 8), ['off', 'off', 'off', 'maybe']);
});

test('msecond in hour 1 carries over from the previous day', () => {
  const hours = { 1: 'msecond' };
  assert.deepEqual(A.slotsFromHours(hours, 'off').slice(0, 2), ['off', 'maybe']);
  assert.deepEqual(A.slotsFromHours(hours, 'on').slice(0, 2), ['on', 'maybe']);
});

test('status at 14:25 Kyiv: light on, off at 15:30', () => {
  const st = A.status(A.buildDays(fixture, '2.2'), new Date('2026-11-08T14:25:00+02:00'));
  assert.equal(st.state, 'on');
  assert.equal(st.change.next, 'off');
  assert.equal(A.hhmm(st.change.atMin), '15:30');
  assert.equal(A.duration(st.change.remaining), '1 год 5 хв');
});

test('status crosses midnight into tomorrow', () => {
  const ts = d => String(Date.parse(d + 'T00:00:00+02:00') / 1000);
  const all = v => Object.fromEntries(Array.from({ length: 24 }, (_, i) => [i + 1, v]));
  const json = { fact: { data: {
    [ts('2026-11-08')]: { 'GPV2.2': Object.assign(all('yes'), { 24: 'no' }) },
    [ts('2026-11-09')]: { 'GPV2.2': Object.assign(all('yes'), { 1: 'no', 2: 'no' }) }
  } } };
  const st = A.status(A.buildDays(json, '2.2'), new Date('2026-11-08T23:10:00+02:00'));
  assert.equal(st.state, 'off');
  assert.equal(st.change.tomorrow, true);
  assert.equal(A.hhmm(st.change.atMin), '02:00');
});

test('unknown day -> known: false', () => {
  const st = A.status(A.buildDays(fixture, '2.2'), new Date('2026-11-20T10:00:00+02:00'));
  assert.equal(st.known, false);
});

test('periods: "on" mode lists only times with power', () => {
  const slots = A.buildDays(fixture, '2.2')['2026-11-08'];
  const on = A.periods(slots, 'on').map(i => `${A.hhmm(i.start * 30)}-${A.hhmm(i.end * 30)}`);
  assert.deepEqual(on, ['00:00-02:30', '07:00-09:30', '14:00-15:30', '20:00-21:30']);
  assert.ok(A.periods(slots, 'on').every(i => i.state === 'on'));
});

test('periods: "off" mode matches intervals()', () => {
  const slots = A.buildDays(fixture, '2.2')['2026-11-08'];
  assert.deepEqual(A.periods(slots, 'off'), A.intervals(slots));
});

test('maybeAsOn: "maybe" slots become "on", others unchanged', () => {
  const days = A.maybeAsOn(A.buildDays(fixture, '2.2'));
  const s = days['2026-11-08'];
  assert.ok(!s.includes('maybe'));
  assert.deepEqual(fmt(s), ['02:30-06:30', '09:30-13:30', '15:30-19:30', '21:30-24:00']);
});

test('VERSION in js/config.js matches CACHE in sw.js', () => {
  const sw = read('../sw.js');
  assert.equal(sw.match(/const CACHE = 'svitlo-v(\d+)'/)[1], String(A.VERSION));
});

test('toggleFav: add, remove, keep at most three', () => {
  assert.deepEqual(A.toggleFav([], '2.2'), ['2.2']);
  assert.deepEqual(A.toggleFav(['2.2'], '4.1'), ['2.2', '4.1']);
  assert.deepEqual(A.toggleFav(['2.2', '4.1'], '2.2'), ['4.1']);
  assert.deepEqual(A.toggleFav(['2.2', '4.1'], '3.1'), ['2.2', '4.1', '3.1']);
  assert.deepEqual(A.toggleFav(['2.2', '4.1', '3.1'], '1.1'), ['4.1', '3.1', '1.1']);
  assert.equal(A.MAX_FAVS, 3);
});

test('scheduleChanged: only a change in a day present in both counts', () => {
  const clone = o => JSON.parse(JSON.stringify(o));
  const ts = Object.keys(fixture.fact.data)[0];
  assert.equal(A.scheduleChanged(fixture, clone(fixture)), false);

  const updOnly = clone(fixture); updOnly.fact.update = '08.11.2026 23:59';
  assert.equal(A.scheduleChanged(fixture, updOnly), false);

  const newDay = clone(fixture); newDay.fact.data['1794175200'] = fixture.fact.data[ts];
  assert.equal(A.scheduleChanged(fixture, newDay), false);

  const changed = clone(fixture); changed.fact.data[ts]['GPV2.2']['12'] = 'yes';
  assert.equal(A.scheduleChanged(fixture, changed), true);

  assert.equal(A.scheduleChanged(null, fixture), false);
});

test('nextFav: swipe cycles through saved queues', () => {
  assert.equal(A.nextFav([], '2.2', 1), null);
  assert.equal(A.nextFav(['2.2'], '2.2', 1), null);
  assert.equal(A.nextFav(['2.2'], '3.1', 1), '2.2');
  assert.equal(A.nextFav(['2.2', '4.1'], '2.2', 1), '4.1');
  assert.equal(A.nextFav(['2.2', '4.1'], '2.2', -1), '4.1');
  assert.equal(A.nextFav(['2.2', '4.1'], '4.1', 1), '2.2');
  assert.equal(A.nextFav(['2.2', '4.1'], '3.1', -1), '4.1');
});

test('service worker caches every module in js/', () => {
  const sw = read('../sw.js');
  const modules = fs.readdirSync(new URL('../js/', import.meta.url)).filter(f => f.endsWith('.js'));
  for (const f of modules) assert.ok(sw.includes(`'${f.replace('.js', '')}'`), `sw.js SHELL is missing js/${f}`);
});
