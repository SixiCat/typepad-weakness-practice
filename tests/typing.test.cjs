const { test } = require('node:test');
const assert = require('node:assert/strict');
const Tracker = require('../js/class/TypingTracker');
const Model = require('../js/class/WeaknessModel');

function setup(target = '好学好') {
   let now = 0;
   const events = [], model = new Model();
   const tracker = new Tracker(event => { events.push(event); model.apply(event); }, () => now);
   tracker.reset(target, 'normal', 1500);
   return { tracker, events, model, advance: ms => { now += ms; } };
}
test('mistake survives correction and duplicate composition/input events count once', () => {
   const { tracker, events, model, advance } = setup();
   tracker.key(); advance(500); tracker.commit('号'); tracker.commit('号');
   tracker.commit(''); tracker.key(); advance(400); tracker.commit('好');
   tracker.commit('号'); tracker.commit('好');
   assert.equal(model.rows()[0].character, '好');
   assert.equal(model.rows()[0].errors, 1);
   assert.equal(model.rows()[0].attempts, 1);
   assert.equal(events.filter(event => event.error).length, 1);
   assert.ok(events.slice(1).every(event => event.elapsedMs === null));
});
test('preedit codes and in-progress composition do not become errors', () => {
   const { tracker, events, advance } = setup();
   tracker.key(); tracker.commit('v'); tracker.commit('vb');
   tracker.composing = true; tracker.commit('候选'); tracker.composing = false;
   advance(600); tracker.commit('好'); tracker.commit('好v');
   assert.equal(events.length, 1); assert.equal(events[0].elapsedMs, 600);
});
test('multi-character commit has no per-character timing but does record mistakes', () => {
   const { tracker, events, advance, model } = setup();
   tracker.key(); advance(3000); tracker.commit('号学');
   assert.equal(events.length, 2); assert.ok(events.every(event => event.elapsedMs === null));
   assert.equal(model.rows()[0].errors, 1); assert.equal(model.rows()[0].slow, 0);
});
test('pause, long gaps, paste and corrections do not create slow samples', () => {
   for (const scenario of ['pause', 'long', 'paste']) {
      const { tracker, model, events, advance } = setup();
      tracker.key(); advance(2000);
      if (scenario === 'pause') tracker.pause();
      if (scenario === 'long') advance(10000);
      tracker.commit('好', { pasted: scenario === 'paste' });
      assert.equal(model.rows('slow').length, 0);
      assert.ok(events.every(event => event.elapsedMs === null));
   }
});
test('normal slow characters collect independently at repeated target positions', () => {
   const { tracker, model, advance } = setup();
   tracker.key(); advance(2000); tracker.commit('好');
   advance(500); tracker.commit('好学');
   advance(2200); tracker.commit('好学好');
   assert.equal(model.rows('slow')[0].slow, 2);
   assert.equal(model.rows('slow')[0].attempts, 2);
});
test('replacement compares only changed span and not unchanged suffix', () => {
   const { tracker, events } = setup();
   tracker.commit('好号好'); const count = events.length;
   tracker.commit('好学好');
   assert.equal(events.length, count + 1);
   assert.equal(events.at(-1).position, 1); assert.equal(events.at(-1).elapsedMs, null);
});
test('new round re-enables error counting and excludes punctuation and Latin targets', () => {
   const { tracker, model } = setup('好，A');
   tracker.commit('号。B'); tracker.reset('好', 'normal', 1500); tracker.commit('号');
   assert.equal(model.rows().length, 1); assert.equal(model.rows()[0].errors, 2);
});
test('astral Han characters use code-point positions', () => {
   const { tracker, events } = setup('𠮷好');
   tracker.commit('吉号');
   assert.deepEqual(events.map(e => e.expected), ['𠮷', '好']);
});
test('adaptive threshold warms up, caps history and excludes practice data', () => {
   const model = new Model();
   const event = { expected: '好', actual: '好', firstAttempt: true, correct: true, error: false, elapsedMs: 500, threshold: 1500, source: 'normal', batch: false };
   for (let i = 0; i < 29; i++) model.apply(event);
   assert.equal(model.threshold(), 1500); model.apply(event); assert.equal(model.threshold(), 900);
   model.state.sensitivity = 'sensitive'; assert.equal(model.threshold(), 750);
   model.state.sensitivity = 'relaxed'; assert.equal(model.threshold(), 1100);
   model.apply({ ...event, source: 'practice', elapsedMs: 3000 }); assert.equal(model.state.baseline.length, 30);
   for (let i = 0; i < 250; i++) model.apply({ ...event, elapsedMs: 100 });
   assert.equal(model.state.baseline.length, 200); assert.equal(model.threshold(), 300);
});
test('three clean practice occurrences master a character; future mistakes reactivate it', () => {
   const model = new Model();
   const event = { expected: '好', actual: '号', firstAttempt: true, correct: false, error: true, elapsedMs: null, threshold: 1500, source: 'normal', batch: false };
   model.apply(event);
   for (let i = 0; i < 3; i++) model.apply({ ...event, actual: '好', correct: true, error: false, elapsedMs: 500, source: 'practice' });
   assert.equal(model.rows().length, 0); assert.equal(model.rows('mastered').length, 1);
   model.apply(event); assert.equal(model.rows().length, 1); assert.equal(model.rows()[0].streak, 0);
});
test('null timing, errors and batches interrupt practice mastery', () => {
   const model = new Model();
   const event = { expected: '好', actual: '好', firstAttempt: true, correct: true, error: false, elapsedMs: 500, threshold: 1500, source: 'practice', batch: false };
   model.apply(event); model.apply(event); model.apply({ ...event, elapsedMs: null });
   assert.equal(model.state.characters[0].streak, 0);
});
test('practice limits to ten priority characters, three repeats and no adjacent repeats', () => {
   const model = new Model();
   for (const character of '好学习天地玄黄宇宙洪荒中国') model.apply({ expected: character, actual: '错', firstAttempt: true, error: true, correct: false, elapsedMs: null, source: 'normal' });
   const round = model.round('all', null, () => 0.5);
   assert.equal(round.length, 30); assert.equal(new Set(round).size, 10);
   assert.ok(round.every((character, i) => !i || character !== round[i - 1]));
   for (const character of new Set(round)) assert.equal(round.filter(c => c === character).length, 3);
   assert.deepEqual(model.round('all', ['好']), ['好', '好', '好']);
   assert.deepEqual(model.round('slow'), []);
});
test('backup validation round-trips and rejects unsupported versions, duplicates and invalid fields', () => {
   const model = new Model();
   model.apply({ expected: '好', actual: '号', firstAttempt: true, error: true, elapsedMs: null });
   const backup = model.export(); assert.deepEqual(Model.validate(backup), backup);
   for (const invalid of [{ ...backup, version: 2 }, { ...backup, baseline: [-1] }, { ...backup, sensitivity: '__proto__' }, { ...backup, characters: [...backup.characters, ...backup.characters] }, { ...backup, characters: [{ ...backup.characters[0], character: 'ab' }] }]) assert.throws(() => Model.validate(invalid));
   assert.deepEqual(model.export(), backup);
});
