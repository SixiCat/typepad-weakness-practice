const { test } = require('node:test');
const assert = require('node:assert/strict');
const Model = require('../js/class/PracticeLogModel');

function makeEvent(seq, atMs, type, fields = {}) {
   return { seq, atMs, type, timingEpoch: 0, ...fields };
}

function makeLog(id, events, options = {}) {
   return {
      ...Model.createSession({
         id,
         target: options.target || '好学好',
         mode: options.mode || 'normal',
         source: options.source || { articleName: '测试文章' },
         thresholdMs: options.thresholdMs || 1500,
         startedAt: options.startedAt || '2026-12-30T08:00:00.000Z'
      }),
      status: options.status || 'completed',
      endReason: options.endReason || 'completed',
      endedAt: options.endedAt || '2026-12-30T08:00:10.000Z',
      effective: true,
      events
   };
}

function commitEvent(seq, atMs, characters, fields = {}) {
   return makeEvent(seq, atMs, 'commit', {
      groupId: fields.groupId || 'g1',
      positions: characters.map(item => item.position),
      characters,
      expected: characters.map(item => item.expected).join(''),
      actual: characters.map(item => item.actual).join(''),
      batch: characters.length > 1,
      association: characters.length > 1 ? 'group' : 'keys',
      uncertain: characters.length > 1,
      uncertaintyReasons: characters.length > 1 ? ['multi-character-commit'] : [],
      keySeqs: fields.keySeqs || [],
      inputSeqs: fields.inputSeqs || [],
      compositionSeqs: fields.compositionSeqs || [],
      previousCommitToFirstKeyMs: fields.previousCommitToFirstKeyMs ?? null,
      encodingIntervalsMs: fields.encodingIntervalsMs || [],
      lastKeyToCommitMs: fields.lastKeyToCommitMs ?? null,
      timingOmittedReasons: fields.timingOmittedReasons || [],
      ...fields
   });
}

test('text change diff uses codepoint positions and preserves removed/inserted text', () => {
   assert.deepEqual(Model.computeChange('好号', '好学好'), {
      start: 1, endBefore: 2, endAfter: 3, removed: '号', inserted: '学好',
      beforeLength: 2, afterLength: 3, changed: true
   });
   const emoji = Model.computeChange('𠮷号', '𠮷好');
   assert.equal(emoji.start, 1);
   assert.equal(emoji.removed, '号');
   assert.equal(emoji.inserted, '好');
   assert.equal(Model.computeChange('好', '好').changed, false);
});

test('raw key and physical code stay separate and unknown values are never invented', () => {
   const processWithCode = Model.describeKey({ key: 'Process', code: 'KeyV', keyKnown: false, codeKnown: true });
   assert.equal(processWithCode.label, 'KeyV');
   assert.equal(processWithCode.key, 'Process');
   assert.equal(processWithCode.code, 'KeyV');
   const unknown = Model.describeKey({ key: 'Process', code: 'Process', keyKnown: false, codeKnown: false });
   assert.equal(unknown.label, '未知');
   assert.match(unknown.raw, /Process/);
   const space = Model.describeKey({ key: ' ', code: 'Space' });
   assert.equal(space.label, 'Space');
});

test('session analysis links keys to commits and separates all timing phases', () => {
   const events = [
      makeEvent(0, 0, 'keydown', { key: 'a', code: 'KeyA', keyKnown: true, codeKnown: true }),
      makeEvent(1, 120, 'keydown', { key: 'b', code: 'KeyB', keyKnown: true, codeKnown: true }),
      makeEvent(2, 180, 'input', { inputType: 'insertText', change: Model.computeChange('', '好') }),
      commitEvent(3, 180, [{ position: 0, expected: '好', actual: '好', firstAttempt: true, correct: true, error: false, elapsedMs: 180, threshold: 1500 }], {
         keySeqs: [0, 1], inputSeqs: [2], encodingIntervalsMs: [120], lastKeyToCommitMs: 60
      }),
      makeEvent(4, 230, 'keyup', { key: 'b', code: 'KeyB', keyKnown: true, codeKnown: true, matchedKeydownSeq: 1, holdMs: 110 }),
      makeEvent(5, 250, 'keyup', { key: 'a', code: 'KeyA', keyKnown: true, codeKnown: true, matchedKeydownSeq: 0, holdMs: 250 }),
      makeEvent(6, 600, 'keydown', { key: 'x', code: 'KeyX', keyKnown: true, codeKnown: true }),
      makeEvent(7, 760, 'keydown', { key: 'i', code: 'KeyI', keyKnown: true, codeKnown: true }),
      makeEvent(8, 840, 'input', { inputType: 'insertText', change: Model.computeChange('好', '好号') }),
      commitEvent(9, 840, [{ position: 1, expected: '好', actual: '号', firstAttempt: true, correct: false, error: true, elapsedMs: null, threshold: 1500 }], {
         keySeqs: [6, 7], inputSeqs: [8], previousCommitToFirstKeyMs: 420, encodingIntervalsMs: [160], lastKeyToCommitMs: 80
      }),
      makeEvent(10, 900, 'keyup', { key: 'i', code: 'KeyI', keyKnown: true, codeKnown: true, matchedKeydownSeq: 7, holdMs: 140 }),
      makeEvent(11, 910, 'keyup', { key: 'x', code: 'KeyX', keyKnown: true, codeKnown: true, matchedKeydownSeq: 6, holdMs: 310 })
   ];
   const analysis = Model.analyzeSession(makeLog('round-1', events));
   assert.equal(analysis.associations.length, 2);
   assert.deepEqual(analysis.associations[0].keys.map(key => key.label), ['a', 'b']);
   assert.equal(analysis.associations[0].lastKeyToCommitMs, 60);
   assert.equal(analysis.associations[1].previousCommitToFirstKeyMs, 420);
   assert.equal(analysis.associations[1].keys[1].intervalFromPrevMs, 160);
   assert.equal(analysis.summary.pressCount, 4);
   assert.equal(analysis.summary.errorCount, 1);
   assert.equal(analysis.timing.previousCommitToFirstKey.count, 1);
   assert.equal(analysis.timing.lastKeyToCommit.count, 2);
   assert.equal(analysis.timing.encodingIntervals.count, 2);
   assert.equal(analysis.timing.encodingIntervals.max, 160);
   assert.equal(analysis.timing.keyIntervalHistogram.find(bucket => bucket.min === 400).count, 0);
   assert.equal(analysis.timing.holdDurations.count, 4);
   assert.deepEqual(analysis.timing.commonKeyPairs[0], { pair: 'a → b', count: 1 });
   assert.equal(analysis.timing.commonKeyPairs.some(item => /b.*x/.test(item.pair)), false);
   assert.equal(analysis.integrity.status, 'ok');
   const aggregate = Model.aggregateLogs([makeLog('round-1', events)]);
   assert.equal(aggregate.timing.encodingIntervals.count, 2);
   assert.equal(aggregate.timing.encodingIntervals.max, 160);
   assert.equal(aggregate.timing.keyIntervalHistogram.find(bucket => bucket.min === 400).count, 0);
});

test('multi-character commit is one grouped association and has no per-character elapsed time', () => {
   const events = [
      makeEvent(0, 0, 'keydown', { key: 'a', code: 'KeyA', keyKnown: true, codeKnown: true }),
      makeEvent(1, 80, 'keydown', { key: 'b', code: 'KeyB', keyKnown: true, codeKnown: true }),
      makeEvent(2, 140, 'input', { inputType: 'insertText', change: Model.computeChange('', '号学') }),
      commitEvent(3, 140, [
         { position: 0, expected: '好', actual: '号', firstAttempt: true, correct: false, error: true, elapsedMs: null, threshold: 1500 },
         { position: 1, expected: '学', actual: '学', firstAttempt: true, correct: true, error: false, elapsedMs: null, threshold: 1500 }
      ], { keySeqs: [0, 1], inputSeqs: [2], encodingIntervalsMs: [80], lastKeyToCommitMs: 60 }),
      makeEvent(4, 200, 'keyup', { key: 'b', code: 'KeyB', keyKnown: true, codeKnown: true, matchedKeydownSeq: 1, holdMs: 120 }),
      makeEvent(5, 210, 'keyup', { key: 'a', code: 'KeyA', keyKnown: true, codeKnown: true, matchedKeydownSeq: 0, holdMs: 210 })
   ];
   const log = makeLog('round-batch', events);
   const analysis = Model.analyzeSession(log);
   assert.equal(analysis.commitGroups.length, 1);
   assert.equal(analysis.commitGroups[0].batch, true);
   assert.equal(analysis.commitGroups[0].uncertain, true);
   assert.match(analysis.commitGroups[0].uncertaintyReasons.join(','), /multi-character-commit/);
   assert.equal(analysis.associations.length, 2);
   assert.ok(analysis.associations.every(item => item.batch && item.elapsedMs === null && item.keys.length === 2));
   assert.equal(analysis.characterHistory.length, 2);
});

test('paste and drop keydowns are excluded from rhythm statistics and marked as independent operations', () => {
   const events = [
      makeEvent(0, 0, 'keydown', { key: 'Meta', code: 'MetaLeft', modifiers: { meta: true } }),
      makeEvent(1, 20, 'keydown', { key: 'v', code: 'KeyV', modifiers: { meta: true } }),
      makeEvent(2, 80, 'paste', { data: '好', excludedKeySeqs: [0, 1] }),
      makeEvent(3, 90, 'input', { inputType: 'insertFromPaste', pasted: true, excludedKeySeqs: [0, 1], change: Model.computeChange('', '好') }),
      makeEvent(4, 120, 'keyup', { key: 'v', code: 'KeyV', matchedKeydownSeq: 1, holdMs: 100 }),
      makeEvent(5, 140, 'keyup', { key: 'Meta', code: 'MetaLeft', matchedKeydownSeq: 0, holdMs: 140 })
   ];
   const analysis = Model.analyzeSession(makeLog('round-paste', events));
   assert.equal(analysis.summary.rawKeydownCount, 2);
   assert.equal(analysis.summary.pressCount, 0);
   assert.equal(analysis.summary.pasteCount, 1);
   assert.equal(analysis.timing.encodingIntervals.count, 0);
   assert.equal(analysis.timing.holdDurations.count, 0);
   assert.equal(analysis.integrity.pasted, true);
   assert.ok(analysis.integrity.warnings.some(warning => /粘贴/.test(warning)));
});

test('missing keyups, orphan keyups, unknown keys, duplicate composition and sequence gaps are flagged', () => {
   const events = [
      makeEvent(0, 0, 'keydown', { key: 'Process', code: 'Process', keyKnown: false, codeKnown: false }),
      makeEvent(1, 20, 'compositionstart', { data: '' }),
      makeEvent(2, 30, 'compositionstart', { data: '' }),
      makeEvent(3, 40, 'compositionend', { data: '好' }),
      makeEvent(4, 50, 'compositionend', { data: '好' }),
      makeEvent(5, 80, 'keyup', { key: 'z', code: 'KeyZ', keyKnown: true, codeKnown: true }),
      makeEvent(8, 120, 'keydown', { key: 'a', code: 'KeyA', keyKnown: true, codeKnown: true })
   ];
   const analysis = Model.analyzeSession(makeLog('round-broken', events, { status: 'interrupted', endReason: 'restart' }));
   assert.equal(analysis.integrity.status, 'incomplete');
   assert.equal(analysis.integrity.missingKeyups.length, 2);
   assert.equal(analysis.integrity.orphanKeyups.length, 1);
   assert.equal(analysis.integrity.unknownKeyEvents.length, 1);
   assert.equal(analysis.integrity.duplicateCompositionStarts.length, 1);
   assert.equal(analysis.integrity.duplicateCompositionEnds.length, 1);
   assert.ok(analysis.integrity.sequenceGaps.length >= 1);
});

test('pause and resume epochs prevent timing from crossing an inactive boundary', () => {
   const events = [
      makeEvent(0, 0, 'keydown', { key: 'a', code: 'KeyA', keyKnown: true, codeKnown: true }),
      makeEvent(1, 100, 'input', { inputType: 'insertText', change: Model.computeChange('', '好') }),
      commitEvent(2, 100, [{ position: 0, expected: '好', actual: '好', firstAttempt: true, correct: true, error: false, elapsedMs: 100, threshold: 1500 }], {
         keySeqs: [0], inputSeqs: [1], lastKeyToCommitMs: 0
      }),
      makeEvent(3, 150, 'keyup', { key: 'a', code: 'KeyA', keyKnown: true, codeKnown: true, matchedKeydownSeq: 0, holdMs: 150 }),
      makeEvent(4, 200, 'pause', { reason: 'pause' }),
      makeEvent(5, 3000, 'resume', { reason: 'resume' }),
      makeEvent(6, 3500, 'keydown', { key: 'b', code: 'KeyB', keyKnown: true, codeKnown: true, timingEpoch: 2 }),
      makeEvent(7, 3600, 'input', { inputType: 'insertText', change: Model.computeChange('好', '好学'), timingEpoch: 2 }),
      commitEvent(8, 3600, [{ position: 1, expected: '学', actual: '学', firstAttempt: true, correct: true, error: false, elapsedMs: 100, threshold: 1500 }], {
         keySeqs: [6], inputSeqs: [7], previousCommitToFirstKeyMs: null, lastKeyToCommitMs: 100, timingOmittedReasons: ['pause-or-boundary'], timingEpoch: 2
      }),
      makeEvent(9, 3650, 'keyup', { key: 'b', code: 'KeyB', keyKnown: true, codeKnown: true, matchedKeydownSeq: 6, holdMs: 150, timingEpoch: 2 })
   ];
   const analysis = Model.analyzeSession(makeLog('round-pause', events));
   assert.equal(analysis.timing.previousCommitToFirstKey.count, 0);
   assert.equal(analysis.timing.encodingIntervals.count, 0);
   assert.equal(analysis.timing.lastKeyToCommit.count, 2);
   assert.equal(analysis.summary.effectiveDurationMs, 850);
});

test('effective duration stops at end even when a trailing keyup arrives later', () => {
   const events = [
      makeEvent(0, 0, 'keydown', { key: 'a', code: 'KeyA', keyKnown: true, codeKnown: true }),
      makeEvent(1, 100, 'input', { inputType: 'insertText', change: Model.computeChange('', '好') }),
      commitEvent(2, 100, [{ position: 0, expected: '好', actual: '好', firstAttempt: true, correct: true, error: false, elapsedMs: 100, threshold: 1500 }], {
         keySeqs: [0], inputSeqs: [1], lastKeyToCommitMs: 0
      }),
      makeEvent(3, 150, 'end', { status: 'completed', reason: 'completed' }),
      makeEvent(4, 1000, 'keyup', { key: 'a', code: 'KeyA', keyKnown: true, codeKnown: true, matchedKeydownSeq: 0, holdMs: 1000 })
   ];
   const analysis = Model.analyzeSession(makeLog('round-end-boundary', events, { status: 'completed', endedAt: '2026-12-30T00:00:00.150Z' }));
   assert.equal(analysis.summary.effectiveDurationMs, 150);
});

test('export packet is versioned, validates, aggregates weak characters, and Markdown includes an AI prompt with evidence rules', () => {
   const events = [
      makeEvent(0, 0, 'keydown', { key: 'a', code: 'KeyA', keyKnown: true, codeKnown: true }),
      makeEvent(1, 120, 'input', { inputType: 'insertText', change: Model.computeChange('', '号') }),
      commitEvent(2, 120, [{ position: 0, expected: '好', actual: '号', firstAttempt: true, correct: false, error: true, elapsedMs: null, threshold: 1500 }], {
         keySeqs: [0], inputSeqs: [1], lastKeyToCommitMs: 0
      }),
      makeEvent(3, 180, 'keyup', { key: 'a', code: 'KeyA', keyKnown: true, codeKnown: true, matchedKeydownSeq: 0, holdMs: 120 }),
      makeEvent(4, 200, 'keydown', { key: 'Backspace', code: 'Backspace', keyKnown: true, codeKnown: true }),
      makeEvent(5, 260, 'keyup', { key: 'Backspace', code: 'Backspace', keyKnown: true, codeKnown: true, matchedKeydownSeq: 4, holdMs: 60 }),
      makeEvent(6, 300, 'keydown', { key: 'b', code: 'KeyB', keyKnown: true, codeKnown: true }),
      makeEvent(7, 360, 'input', { inputType: 'insertText', change: Model.computeChange('号', '好') }),
      commitEvent(8, 360, [{ position: 0, expected: '好', actual: '好', firstAttempt: false, correct: true, error: false, elapsedMs: null, threshold: 1500 }], {
         keySeqs: [6], inputSeqs: [7], previousCommitToFirstKeyMs: 180, lastKeyToCommitMs: 60
      }),
      makeEvent(9, 420, 'keyup', { key: 'b', code: 'KeyB', keyKnown: true, codeKnown: true, matchedKeydownSeq: 6, holdMs: 60 })
   ];
   const log = makeLog('round-export', events, { target: '好' });
   const packet = Model.buildExportPacket([log], {
      exportedAt: '2026-12-30T08:10:00.000Z',
      inputMethod: { name: '豆包输入法·五笔', note: '五笔86' }
   });
   assert.equal(packet.format, Model.EXPORT_FORMAT);
   assert.equal(packet.version, 1);
   assert.equal(packet.sessions.length, 1);
   assert.equal(packet.sessions[0].events.length, events.length);
   assert.equal(packet.sessions[0].associations.length, 2);
   assert.equal(packet.summary.totals.errors, 1);
   assert.equal(packet.summary.weakCharacters[0].character, '好');
   assert.equal(packet.summary.weakCharacters[0].errors, 1);
   assert.equal(packet.summary.integrity.missingKeyups, 0);
   assert.doesNotThrow(() => Model.validatePacket(packet));
   assert.throws(() => Model.validatePacket({ ...packet, version: 2 }));
   const markdown = Model.buildMarkdown(packet);
   assert.match(markdown, /可直接使用的分析提示词/);
   assert.match(markdown, /豆包输入法·五笔/);
   assert.match(markdown, /五笔86/);
   assert.match(markdown, /round-export/);
   assert.match(markdown, /目标位置/);
   assert.match(markdown, /事件 seq/);
   assert.match(markdown, /观察到的动作和耗时/);
   assert.match(markdown, /不要假设/);
   assert.match(markdown, /粘贴和拖入/);
   assert.ok(Model.estimateBytes([packet.sessions[0]], 'json') > 0);
   assert.ok(Model.estimateBytes([packet.sessions[0]], 'markdown') > 0);
});
