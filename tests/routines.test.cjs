const { test } = require('node:test'), assert = require('node:assert/strict');
const { isDue } = require('../shop/routines.js');
const at = (s) => new Date(s + 'T10:00:00');
test('never done is due', () => assert.equal(isDue({ every: 'week' }, at('2026-12-29')), true));
test('daily comes back the next day', () => { assert.equal(isDue({ every: 'day', last_done: '2026-12-29' }, at('2026-12-29')), false); assert.equal(isDue({ every: 'day', last_done: '2026-12-29' }, at('2026-12-30')), true); });
test('weekly comes back on Monday, including after a Sunday', () => { assert.equal(isDue({ every: 'week', last_done: '2027-01-02' }, at('2027-01-03')), false); assert.equal(isDue({ every: 'week', last_done: '2027-01-03' }, at('2027-01-04')), true); });
test('monthly and quarterly', () => { assert.equal(isDue({ every: 'month', last_done: '2026-12-31' }, at('2027-01-01')), true); assert.equal(isDue({ every: 'quarter', last_done: '2027-01-02' }, at('2027-03-31')), false); assert.equal(isDue({ every: 'quarter', last_done: '2027-01-02' }, at('2027-04-01')), true); });
test('yearly comes back after 11 months', () => { assert.equal(isDue({ every: 'year', last_done: '2026-12-16' }, at('2027-11-15')), false); assert.equal(isDue({ every: 'year', last_done: '2026-12-16' }, at('2027-11-16')), true); });
