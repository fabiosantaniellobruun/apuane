import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sunPosition, romeTime, sunTimes} from '../web/sun.js';

const LAT = 44.0, LON = 10.1, hm = h => `${Math.floor(h)}:${String(Math.round(h % 1 * 60)).padStart(2, '0')}`;

test('solar noon elevation matches 90 - lat ± 23.44 at the solstices', () => {
  const winter = Math.max(...Array.from({length: 240}, (_, i) => sunPosition(romeTime('2026-12-21', 10 + i / 60), LAT, LON).el));
  const summer = Math.max(...Array.from({length: 240}, (_, i) => sunPosition(romeTime('2026-06-21', 11 + i / 60), LAT, LON).el));
  assert.ok(Math.abs(winter - (90 - LAT - 23.44)) < 0.3, `winter ${winter}`);
  assert.ok(Math.abs(summer - (90 - LAT + 23.44)) < 0.3, `summer ${summer}`);
});

test('Rome time handles CET and CEST', () => {
  assert.equal(romeTime('2026-12-18', 12).toISOString(), '2026-12-18T11:00:00.000Z');
  assert.equal(romeTime('2026-07-01', 12).toISOString(), '2026-07-01T10:00:00.000Z');
});

test('Massa in mid December: sunrise ~7:50, sunset ~16:40, sun sets in the south-west', () => {
  const {rise, set} = sunTimes('2026-12-18', LAT, LON);
  console.log('18 dic', hm(rise), hm(set));
  assert.ok(Math.abs(rise - 7.83) < 0.15 && Math.abs(set - 16.67) < 0.15);
  const dusk = sunPosition(romeTime('2026-12-18', set), LAT, LON);
  assert.ok(dusk.az > 232 && dusk.az < 242, `az ${dusk.az}`);
  const morning = sunPosition(romeTime('2026-12-18', 10), LAT, LON);
  assert.ok(morning.az > 120 && morning.az < 170, `morning az ${morning.az}`);
});
