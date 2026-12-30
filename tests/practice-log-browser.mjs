import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const artifactDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.artifacts/browser');
await fs.mkdir(artifactDir, { recursive: true });
const spaceName = 'typepad practice log QA';
const existing = (await listTaskSpaces()).find(space => space.name === spaceName);
const task = existing ? await useTaskSpace(spaceName) : await createTaskSpace(spaceName);
const page = task.page('p1');
await page.goto('http://127.0.0.1:4174');
await page.cdp('Storage.clearDataForOrigin', { origin: 'http://127.0.0.1:4174', storageTypes: 'indexeddb,local_storage' });
await page.reload();
await page.waitForFunction(() => typeof engine !== 'undefined' && engine.weakness?.loaded && engine.logger && engine.logView);
await page.evaluate(async () => { await engine.logger.ready; });

const results = [];
async function test(name, run) {
   try { await run(); results.push({ name, passed: true }); console.log('PASS ' + name); }
   catch (error) { results.push({ name, passed: false, error: error.message }); console.log('FAIL ' + name + ': ' + error.message); }
}
async function capture(name) {
   try {
      await page.screenshot({ path: path.join(artifactDir, name) });
   } catch (error) {
      console.log('Screenshot skipped (' + name + '): ' + String(error.message || error).split('\n')[0]);
   }
}

async function installHelpers() {
   await page.evaluate(() => {
   window.qaLogErrors = [];
   addEventListener('error', event => window.qaLogErrors.push(event.message));
   window.qaClock = 0;
   window.qaReset = (target = '好学好') => {
      const w = engine.weakness;
      if (w.practice) w.exitPractice();
      if (w.dialog.open) w.dialog.close();
      if (engine.logView?.dialog?.open) engine.logView.close();
      engine.config.isAutoNext = false;
      engine.currentWords = target;
      engine.reset(true, false, 'qa-reset');
      engine.logger.clock = () => window.qaClock;
      w.tracker.clock = () => window.qaClock;
      window.qaClock = 0;
      typingPad.value = '';
      typingPad.focus();
   };
   window.qaKeyDown = (key, code, opts = {}) => {
      if (opts.at != null) window.qaClock = opts.at;
      typingPad.dispatchEvent(new KeyboardEvent('keydown', {
         key, code, bubbles: true, cancelable: true, repeat: Boolean(opts.repeat),
         shiftKey: Boolean(opts.shift), ctrlKey: Boolean(opts.ctrl), altKey: Boolean(opts.alt), metaKey: Boolean(opts.meta)
      }));
   };
   window.qaKeyUp = (key, code, opts = {}) => {
      if (opts.at != null) window.qaClock = opts.at;
      typingPad.dispatchEvent(new KeyboardEvent('keyup', {
         key, code, bubbles: true, cancelable: true,
         shiftKey: Boolean(opts.shift), ctrlKey: Boolean(opts.ctrl), altKey: Boolean(opts.alt), metaKey: Boolean(opts.meta)
      }));
   };
   window.qaTypeValue = (value, opts = {}) => {
      if (opts.at != null) window.qaClock = opts.at;
      typingPad.value = value;
      if (opts.selectionStart != null) {
         try { typingPad.setSelectionRange(opts.selectionStart, opts.selectionEnd ?? opts.selectionStart); } catch (_) {}
      }
      typingPad.dispatchEvent(new InputEvent('input', {
         inputType: opts.inputType || 'insertText',
         data: opts.data === undefined ? value : opts.data,
         bubbles: true, cancelable: true, isComposing: Boolean(opts.isComposing)
      }));
   };
   window.qaComposition = (type, data, opts = {}) => {
      if (opts.at != null) window.qaClock = opts.at;
      typingPad.dispatchEvent(new CompositionEvent(type, { data: data ?? '', bubbles: true, cancelable: true }));
   };
      window.qaDispatchPaste = (text, at) => {
         if (at != null) window.qaClock = at;
         const pasteEvent = new Event('paste', { bubbles: true, cancelable: true });
         Object.defineProperty(pasteEvent, 'clipboardData', { value: { getData: () => text } });
         typingPad.dispatchEvent(pasteEvent);
      };
      window.qaDispatchDrop = (text, at) => {
         if (at != null) window.qaClock = at;
         const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
         Object.defineProperty(dropEvent, 'dataTransfer', { value: { getData: () => text } });
         typingPad.dispatchEvent(dropEvent);
      };
   });
}
await installHelpers();

await test('normal round records keydown/keyup, input, correction history, completion and trailing keyup', async () => {
   await page.evaluate(() => qaReset('好学好'));
   await page.evaluate(() => {
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaKeyDown('b', 'KeyB', { at: 100 });
      qaTypeValue('好', { at: 160 });
      qaKeyUp('b', 'KeyB', { at: 200 });
      qaKeyUp('a', 'KeyA', { at: 220 });
   });
   const id = await page.evaluate(async () => {
      await engine.logger.flush();
      return engine.logger.current?.id;
   });
   assert.ok(id, 'first effective input should create a log');
   const active = await page.evaluate(async id => await engine.logger.getSession(id), id);
   assert.equal(active.status, 'active');
   assert.equal(active.events.filter(event => event.type === 'keydown').length, 2);
   assert.equal(active.events.filter(event => event.type === 'commit').length, 1);
   assert.equal(active.associations[0].keys.length, 2);
   assert.equal(active.associations[0].lastKeyToCommitMs, 60);
   assert.equal(active.associations[0].encodingIntervalsMs[0], 100);
   await page.evaluate(() => {
      qaKeyDown('x', 'KeyX', { at: 500 });
      qaTypeValue('好号', { at: 600 });
      qaKeyUp('x', 'KeyX', { at: 650 });
      qaKeyDown('Backspace', 'Backspace', { at: 700 });
      qaTypeValue('好', { at: 760, inputType: 'deleteContentBackward', data: null });
      qaKeyUp('Backspace', 'Backspace', { at: 800 });
      qaKeyDown('a', 'KeyA', { at: 900 });
      qaTypeValue('好学', { at: 960 });
      qaKeyUp('a', 'KeyA', { at: 1000 });
      qaKeyDown('x', 'KeyX', { at: 1100 });
      qaTypeValue('好学好', { at: 1160 });
   });
   const finishedState = await page.evaluate(async id => {
      const ended = engine.logger.current === null && engine.isFinished;
      qaKeyUp('x', 'KeyX', { at: 1200 });
      await engine.logger.flush();
      const session = await engine.logger.getSession(id);
      return { ended, session, activeCount: (await engine.logger.listSessions()).length };
   }, id);
   assert.equal(finishedState.ended, true);
   const log = finishedState.session;
   assert.equal(log.status, 'completed');
   assert.equal(log.endReason, 'completed');
   assert.equal(log.associations.length, 4);
   assert.equal(log.summary.errorCount, 1);
   assert.equal(log.characterHistory.find(item => item.position === 1).attempts.length, 2);
   assert.equal(log.characterHistory.find(item => item.position === 1).attempts[1].firstAttempt, false);
   assert.equal(log.characterHistory.find(item => item.position === 1).attempts[1].correct, true);
   assert.deepEqual(log.characterHistory.find(item => item.position === 1).attempts[1].keys.map(key => key.key), ['a']);
   assert.equal(log.characterHistory.find(item => item.position === 1).attempts[1].encodingIntervalsMs.length, 0);
   const endIndex = log.events.findIndex(event => event.type === 'end');
   const trailingKeyup = log.events.find(event => event.type === 'keyup' && event.key === 'x' && event.seq > log.events[endIndex].seq);
   assert.ok(trailingKeyup, 'keyup after completion should be attached to the completed session');
   assert.equal(trailingKeyup.matchedKeydownSeq, log.events.find(event => event.type === 'keydown' && event.key === 'x' && event.atMs === 1100).seq);
   assert.equal(log.integrity.missingKeyups.length, 0);
   assert.equal(log.events.filter(event => event.type === 'input' && event.inputType === 'deleteContentBackward').length, 1);
});

await test('blank reset does not create a log, while reset after input ends it as interrupted', async () => {
   const before = await page.evaluate(async () => (await engine.logger.listSessions()).length);
   await page.evaluate(() => {
      qaReset('好学好');
      qaKeyDown('a', 'KeyA', { at: 0 });
      engine.reset(true, false, 'blank-restart');
   });
   await page.evaluate(() => engine.logger.flush());
   const blankCount = await page.evaluate(async () => (await engine.logger.listSessions()).length);
   assert.equal(blankCount, before);
   await page.evaluate(() => {
      qaReset('好学好');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('好', { at: 100 });
      window.qaPartialId = engine.logger.current.id;
      engine.reset(true, false, 'qa-interrupted');
   });
   const partial = await page.evaluate(async () => {
      await engine.logger.flush();
      return engine.logger.getSession(window.qaPartialId);
   });
   assert.equal(partial.status, 'interrupted');
   assert.equal(partial.endReason, 'qa-interrupted');
   assert.equal(partial.events.at(-1).type, 'end');
});

await test('composition events, unknown key fallback, duplicate input and multi-character batch are handled without double counting', async () => {
   await page.evaluate(() => {
      qaReset('好学好');
      qaKeyDown('Process', 'KeyV', { at: 0 });
      qaComposition('compositionstart', '', { at: 10 });
      typingPad.value = 'v';
      typingPad.dispatchEvent(new InputEvent('input', { inputType: 'insertCompositionText', data: 'v', isComposing: true, bubbles: true }));
      qaComposition('compositionupdate', '好', { at: 100 });
      typingPad.value = '好';
      typingPad.dispatchEvent(new InputEvent('input', { inputType: 'insertCompositionText', data: '好', isComposing: true, bubbles: true }));
      qaComposition('compositionend', '好', { at: 120 });
      qaTypeValue('好', { at: 140 });
      window.qaCompositionId = engine.logger.current.id;
   });
   const composition = await page.evaluate(async () => {
      await engine.logger.flush();
      return engine.logger.getSession(window.qaCompositionId);
   });
   assert.equal(composition.associations.length, 1);
   assert.equal(composition.associations[0].expected, '好');
   assert.equal(composition.associations[0].keys[0].key, 'Process');
   assert.equal(composition.associations[0].keys[0].code, 'KeyV');
   assert.equal(composition.associations[0].keys[0].label, 'KeyV');
   assert.equal(composition.associations[0].association, 'composition');
   assert.ok(composition.events.some(event => event.type === 'compositionstart'));
   assert.ok(composition.events.some(event => event.type === 'compositionupdate'));
   assert.ok(composition.events.some(event => event.type === 'compositionend'));
   assert.equal(composition.events.filter(event => event.type === 'input').length, 3);

   await page.evaluate(() => {
      qaReset('好学好');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaKeyDown('b', 'KeyB', { at: 40 });
      qaTypeValue('号学', { at: 100 });
      window.qaBatchId = engine.logger.current.id;
   });
   const batch = await page.evaluate(async () => {
      await engine.logger.flush();
      return engine.logger.getSession(window.qaBatchId);
   });
   assert.equal(batch.associations.length, 2);
   assert.equal(batch.commitGroups.length, 1);
   assert.equal(batch.commitGroups[0].batch, true);
   assert.equal(batch.commitGroups[0].uncertain, true);
   assert.ok(batch.associations.every(item => item.elapsedMs === null && item.batch));
   assert.ok(batch.associations[0].uncertaintyReasons.includes('multi-character-commit'));
   assert.deepEqual(batch.associations.map(item => item.keys.map(key => key.label)), [['a', 'b'], ['a', 'b']]);
});

await test('punctuation and duplicate input do not bleed keys into the next Han commit', async () => {
   const state = await page.evaluate(async () => {
      qaReset('好，学');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('好', { at: 100 });
      window.qaPunctuationId = engine.logger.current.id;
      qaKeyUp('a', 'KeyA', { at: 150 });
      qaTypeValue('好', { at: 160 });
      qaKeyDown('Comma', 'Comma', { at: 200 });
      qaTypeValue('好，', { at: 260, data: '，' });
      qaKeyUp('Comma', 'Comma', { at: 300 });
      qaKeyDown('b', 'KeyB', { at: 400 });
      qaTypeValue('好，学', { at: 460, data: '学' });
      qaKeyUp('b', 'KeyB', { at: 500 });
      await engine.logger.flush();
      const session = await engine.logger.getSession(window.qaPunctuationId);
      qaReset('好学好');
      return { session };
   });
   assert.equal(state.session.associations.length, 2);
   assert.deepEqual(state.session.associations.map(item => item.position), [0, 2]);
   assert.equal(state.session.events.filter(event => event.type === 'commit').length, 2);
   const second = state.session.associations[1];
   assert.deepEqual(second.keys.map(key => key.key), ['b']);
   assert.equal(second.encodingIntervalsMs.length, 0);
   assert.equal(second.previousCommitToFirstKeyMs, 140);
   assert.equal(second.lastKeyToCommitMs, 60);
});

await test('pause and resume stay in one round and break timing boundaries', async () => {
   await page.evaluate(() => {
      qaReset('好学好');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('好', { at: 100 });
      qaKeyUp('a', 'KeyA', { at: 150 });
      window.qaPauseId = engine.logger.current.id;
      qaClock = 400;
      engine.pause();
      qaClock = 3400;
      engine.resume();
      qaKeyDown('b', 'KeyB', { at: 4000 });
      qaTypeValue('好学', { at: 4060 });
      qaKeyUp('b', 'KeyB', { at: 4100 });
   });
   const paused = await page.evaluate(async () => {
      await engine.logger.flush();
      return { session: await engine.logger.getSession(window.qaPauseId), currentId: engine.logger.current?.id, expectedId: window.qaPauseId };
   });
   assert.equal(paused.currentId, paused.expectedId);
   assert.equal(paused.session.id, paused.currentId);
   assert.ok(paused.session.events.some(event => event.type === 'pause'));
   assert.ok(paused.session.events.some(event => event.type === 'resume'));
   const secondCommit = paused.session.commitGroups[1];
   assert.equal(secondCommit.previousCommitToFirstKeyMs, null);
   assert.ok(secondCommit.timingOmittedReasons.includes('pause-or-boundary'));
   assert.equal(secondCommit.lastKeyToCommitMs, 60);
});

await test('opening the log viewer while manually paused does not resume the round', async () => {
   const id = await page.evaluate(async () => {
      qaReset('好学好');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('好', { at: 100 });
      qaKeyUp('a', 'KeyA', { at: 150 });
      window.qaManualPauseId = engine.logger.current.id;
      qaClock = 300;
      engine.pause();
      await engine.logger.flush();
      await engine.logView.open();
      return window.qaManualPauseId;
   });
   await page.waitForFunction(() => document.querySelector('#practice-log-dialog')?.open);
   await page.evaluate(() => engine.logView.close());
   await page.waitForFunction(() => !document.querySelector('#practice-log-dialog')?.open);
   const state = await page.evaluate(async id => {
      await engine.logger.flush();
      const session = await engine.logger.getSession(id);
      const result = {
         paused: engine.isPaused,
         currentId: engine.logger.current?.id,
         pauseCount: session.events.filter(event => event.type === 'pause').length,
         resumeCount: session.events.filter(event => event.type === 'resume').length
      };
      qaReset('好学好');
      return result;
   }, id);
   assert.equal(state.paused, true);
   assert.equal(state.currentId, id);
   assert.equal(state.pauseCount, 1);
   assert.equal(state.resumeCount, 0);
});

await test('clicking the log button while running resumes the round after closing', async () => {
   const id = await page.evaluate(() => {
      qaReset('好学好');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('好', { at: 100 });
      qaKeyUp('a', 'KeyA', { at: 150 });
      window.qaRunningViewId = engine.logger.current?.id;
      typingPad.focus();
      return window.qaRunningViewId;
   });
   await page.click('button.practice-log-open');
   await page.waitForFunction(() => document.querySelector('#practice-log-dialog')?.open);
   assert.equal(await page.evaluate(() => engine.isPaused), true);
   await page.click('#practice-log-close');
   await page.waitForFunction(() => !document.querySelector('#practice-log-dialog')?.open);
   const state = await page.evaluate(async id => {
      await engine.logger.flush();
      const session = await engine.logger.getSession(id);
      const result = {
         paused: engine.isPaused,
         currentId: engine.logger.current?.id,
         pauseCount: session.events.filter(event => event.type === 'pause').length,
         resumeCount: session.events.filter(event => event.type === 'resume').length
      };
      qaReset('好学好');
      return result;
   }, id);
   assert.equal(state.paused, false);
   assert.equal(state.currentId, id);
   assert.equal(state.pauseCount, 1);
   assert.equal(state.resumeCount, 1);
});

await test('pause before the first effective input excludes the inactive gap from log timing', async () => {
   const state = await page.evaluate(async () => {
      qaReset('好');
      qaKeyDown('a', 'KeyA', { at: 0 });
      window.qaEarlyPauseId = engine.logger.current?.id;
      qaClock = 200;
      engine.pause();
      qaClock = 5200;
      engine.resume();
      qaTypeValue('好', { at: 5300 });
      qaKeyUp('a', 'KeyA', { at: 5350 });
      await engine.logger.flush();
      const session = await engine.logger.getSession(window.qaEarlyPauseId);
      qaReset('好学好');
      return { session };
   });
   assert.equal(state.session.status, 'completed');
   assert.equal(state.session.events.filter(event => event.type === 'pause').length, 1);
   assert.equal(state.session.events.filter(event => event.type === 'resume').length, 1);
   assert.equal(state.session.associations[0].lastKeyToCommitMs, null);
   assert.ok(state.session.associations[0].timingOmittedReasons.includes('pause-or-boundary'));
   assert.equal(state.session.summary.effectiveDurationMs, 300);
});

await test('practice rejection, restart, mastery, exit and active-practice interruption create correct sessions', async () => {
   await page.evaluate(async () => {
      const Ctor = engine.weakness.model.constructor;
      engine.weakness.model = new Ctor();
      engine.weakness.reset(); engine.weakness.render();
      qaReset('好');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('号', { at: 100 });
      qaKeyUp('a', 'KeyA', { at: 150 });
      await engine.weakness.store.queue;
      await engine.logger.flush();
   });
   await page.evaluate(async () => {
      qaReset('好');
      engine.weakness.startPractice('all');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('好好', { at: 50 });
      window.qaRejectedId = engine.logger.current.id;
      await engine.logger.flush();
   });
   const rejected = await page.evaluate(async () => {
      const session = await engine.logger.getSession(window.qaRejectedId);
      const state = { value: typingPad.value, roundEvents: engine.weakness.roundEvents.length, session };
      engine.weakness.restartPractice();
      await engine.logger.flush();
      return state;
   });
   assert.equal(rejected.value, '');
   assert.equal(rejected.roundEvents, 0);
   assert.equal(rejected.session.mode, 'practice');
   assert.equal(rejected.session.target, '好好好');
   assert.equal(rejected.session.summary.rejectionCount, 1);
   assert.ok(rejected.session.events.some(event => event.type === 'rejection' && event.reason === 'practice-multi-character'));

   await page.evaluate(() => {
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('好', { at: 500 });
      qaKeyUp('a', 'KeyA', { at: 550 });
      qaKeyDown('a', 'KeyA', { at: 1000 });
      qaTypeValue('好好', { at: 1500 });
      qaKeyUp('a', 'KeyA', { at: 1550 });
      qaKeyDown('a', 'KeyA', { at: 2000 });
      qaTypeValue('好好好', { at: 2500 });
      window.qaPracticeId = engine.logger.current?.id;
   });
   const practice = await page.evaluate(async () => {
      const ended = engine.isFinished;
      qaKeyUp('a', 'KeyA', { at: 2550 });
      await engine.logger.flush();
      const latest = (await engine.logger.listSessions()).find(session => session.mode === 'practice' && session.status === 'completed');
      const full = latest ? await engine.logger.getSession(latest.id) : null;
      const mastered = engine.weakness.model.rows('mastered').map(item => item.character);
      engine.weakness.exitPractice();
      return { ended, full, mastered };
   });
   assert.equal(practice.ended, true);
   assert.ok(practice.full, 'completed practice session should exist');
   assert.equal(practice.full.status, 'completed');
   assert.equal(practice.full.commitGroups.length, 3);
   assert.ok(practice.mastered.includes('好'));

   await page.evaluate(async () => {
      qaReset('学');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('字', { at: 100 });
      qaKeyUp('a', 'KeyA', { at: 150 });
      await engine.weakness.store.queue;
      engine.weakness.startPractice('all');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('学', { at: 500 });
      qaKeyUp('a', 'KeyA', { at: 550 });
      window.qaExitPracticeId = engine.logger.current.id;
      engine.weakness.exitPractice();
      await engine.logger.flush();
   });
   const exited = await page.evaluate(async () => await engine.logger.getSession(window.qaExitPracticeId));
   assert.equal(exited.status, 'interrupted');
   assert.equal(exited.endReason, 'practice-exit');
   assert.equal(exited.mode, 'practice');
});

await test('paste is an independent operation excluded from rhythm, and storage failure retains memory for export', async () => {
   await page.evaluate(async () => {
      qaReset('好');
      qaKeyDown('Meta', 'MetaLeft', { at: 0, meta: true });
      qaKeyDown('v', 'KeyV', { at: 10, meta: true });
      qaDispatchPaste('好', 30);
      window.qaPasteId = engine.logger.current?.id;
      qaTypeValue('好', { at: 40, inputType: 'insertFromPaste' });
      qaKeyUp('v', 'KeyV', { at: 60, meta: true });
      qaKeyUp('Meta', 'MetaLeft', { at: 70, meta: true });
      await engine.logger.flush();
   });
   const pasted = await page.evaluate(async () => await engine.logger.getSession(window.qaPasteId));
   assert.equal(pasted.status, 'completed');
   assert.equal(pasted.summary.pasteCount, 1);
   assert.equal(pasted.summary.rawKeydownCount, 2);
   assert.equal(pasted.summary.pressCount, 0);
   assert.equal(pasted.integrity.pasted, true);
   assert.ok(pasted.events.some(event => event.type === 'paste'));
   assert.ok(pasted.events.some(event => event.type === 'input' && event.pasted));

   const failure = await page.evaluate(async () => {
      qaReset('好');
      const db = engine.logger.store.db;
      engine.logger.store.db = null;
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('好', { at: 100 });
      qaKeyUp('a', 'KeyA', { at: 150 });
      await engine.logger.flush();
      const failedId = engine.logger.current?.id || null;
      const sessions = await engine.logger.listSessions();
      const alertHidden = document.querySelector('#practice-log-alert').hidden;
      const memorySession = sessions[0] || null;
      const exportable = memorySession ? await engine.logger.exportData([memorySession.id], 'json') : null;
      engine.logger.store.db = db;
      await engine.logger.flush();
      const afterRetry = { lastSaveError: Boolean(engine.logger.lastSaveError), alertHidden: document.querySelector('#practice-log-alert').hidden };
      return { failed: Boolean(engine.logger.storageError || engine.logger.lastSaveError || sessions.length), alertHidden, memoryCount: sessions.length, exportable: Boolean(exportable?.text), afterRetry, failedId };
   });
   assert.equal(failure.memoryCount > 0, true);
   assert.equal(failure.alertHidden, false);
   assert.equal(failure.exportable, true);
   assert.equal(failure.afterRetry.lastSaveError, false);
   assert.equal(failure.afterRetry.alertHidden, true);
});

await test('logs survive reload, reloaded active rounds are marked interrupted, and existing history remains readable', async () => {
   const before = await page.evaluate(async () => {
      qaReset('好学好');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('好', { at: 100 });
      window.qaReloadId = engine.logger.current.id;
      await engine.logger.flush();
      return { id: window.qaReloadId, history: document.querySelector('.table-container tbody')?.children.length || 0 };
   });
   await page.reload();
   await page.waitForFunction(() => typeof engine !== 'undefined' && engine.weakness?.loaded && engine.logger && engine.logView);
   await page.evaluate(async () => { await engine.logger.ready; });
   await installHelpers();
   const after = await page.evaluate(async id => {
      const session = await engine.logger.getSession(id);
      const sessions = await engine.logger.listSessions();
      return {
         session,
         found: sessions.some(item => item.id === id),
         history: document.querySelector('.table-container tbody')?.children.length || 0
      };
   }, before.id);
   assert.equal(after.found, true);
   assert.ok(after.session);
   assert.equal(after.session.status, 'interrupted');
   assert.equal(after.session.endReason, 'page-refresh');
   assert.ok(after.session.events.some(event => event.type === 'end' && event.reason === 'page-refresh'));
   assert.ok(after.session.events.some(event => event.type === 'commit'));
   assert.ok(after.history >= before.history);
});

await test('auto-next creates a fresh round while preserving the completed round', async () => {
   const state = await page.evaluate(async () => {
      qaReset('好');
      const old = {
         chapter: engine.config.chapter,
         chapterTotal: engine.config.chapterTotal,
         count: engine.config.count,
         articleType: engine.config.articleType,
         isAutoNext: engine.config.isAutoNext,
         currentOriginWords: engine.currentOriginWords,
         currentWords: engine.currentWords
      };
      engine.config.articleType = 'character';
      engine.config.count = 1;
      engine.config.chapter = 1;
      engine.config.chapterTotal = 2;
      engine.currentOriginWords = ['好', '学'];
      engine.currentWords = '好';
      engine.config.isAutoNext = true;
      engine.reset(true, false, 'qa-auto-next-setup');

      qaKeyDown('a', 'KeyA', { at: 0 });
      const firstId = engine.logger.current?.id;
      qaTypeValue('好', { at: 100 });
      qaKeyUp('a', 'KeyA', { at: 150 });
      await engine.logger.flush();
      const first = await engine.logger.getSession(firstId);
      const afterFirst = {
         currentWords: engine.currentWords,
         isFinished: engine.isFinished,
         chapter: engine.config.chapter
      };

      qaKeyDown('b', 'KeyB', { at: 200 });
      const secondId = engine.logger.current?.id;
      qaTypeValue('学', { at: 300 });
      qaKeyUp('b', 'KeyB', { at: 350 });
      await engine.logger.flush();
      const second = await engine.logger.getSession(secondId);

      engine.config.isAutoNext = old.isAutoNext;
      engine.config.count = old.count;
      engine.config.articleType = old.articleType;
      engine.config.chapter = old.chapter;
      engine.config.chapterTotal = old.chapterTotal;
      engine.currentOriginWords = old.currentOriginWords;
      engine.config.save();
      engine.currentWords = old.currentWords;
      engine.reset(true, false, 'qa-auto-next-restore');
      return { firstId, secondId, first, second, afterFirst };
   });
   assert.ok(state.firstId && state.secondId);
   assert.notEqual(state.secondId, state.firstId);
   assert.equal(state.first.status, 'completed');
   assert.equal(state.first.endReason, 'completed');
   assert.equal(state.second.target, '学');
   assert.equal(state.second.status, 'completed');
   assert.equal(state.afterFirst.currentWords, '学');
   assert.equal(state.afterFirst.isFinished, false);
   assert.equal(state.afterFirst.chapter, 2);
});

await test('long press, middle cursor correction and drop stay attributed to the right round', async () => {
   const state = await page.evaluate(async () => {
      qaReset('好学好');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaKeyDown('a', 'KeyA', { at: 300, repeat: true });
      qaTypeValue('好', { at: 380 });
      qaKeyUp('a', 'KeyA', { at: 420 });
      window.qaLongPressId = engine.logger.current.id;
      await engine.logger.flush();
      const longPress = await engine.logger.getSession(window.qaLongPressId);

      qaReset('好学好');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('好', { at: 100 });
      qaKeyUp('a', 'KeyA', { at: 150 });
      qaKeyDown('x', 'KeyX', { at: 200 });
      qaTypeValue('好号', { at: 280 });
      qaKeyUp('x', 'KeyX', { at: 320 });
      typingPad.setSelectionRange(1, 2);
      typingPad.dispatchEvent(new Event('select', { bubbles: true }));
      qaKeyDown('b', 'KeyB', { at: 400 });
      qaTypeValue('好学', { at: 470, selectionStart: 1, selectionEnd: 1 });
      qaKeyUp('b', 'KeyB', { at: 520 });
      window.qaMiddleEditId = engine.logger.current.id;
      await engine.logger.flush();
      const middleEdit = await engine.logger.getSession(window.qaMiddleEditId);

      qaReset('好');
      qaDispatchDrop('好', 20);
      window.qaDropId = engine.logger.current?.id;
      qaTypeValue('好', { at: 40, inputType: 'insertFromDrop' });
      await engine.logger.flush();
      const dropped = await engine.logger.getSession(window.qaDropId);
      return { longPress, middleEdit, dropped };
   });
   assert.equal(state.longPress.summary.pressCount, 2);
   assert.equal(state.longPress.summary.repeatCount, 1);
   assert.equal(state.longPress.associations[0].keys.length, 2);
   assert.equal(state.longPress.associations[0].keys[1].repeat, true);
   assert.equal(state.longPress.associations[0].encodingIntervalsMs.length, 0);
   assert.equal(state.longPress.analysis.timing.holdDurations.count, 1);
   assert.equal(state.longPress.analysis.timing.holdDurations.max, 420);

   const middleHistory = state.middleEdit.characterHistory.find(item => item.position === 1);
   assert.equal(middleHistory.attempts.length, 2);
   assert.equal(middleHistory.attempts[0].actual, '号');
   assert.equal(middleHistory.attempts[1].actual, '学');
   assert.equal(middleHistory.attempts[1].firstAttempt, false);
   assert.ok(state.middleEdit.events.some(event => event.type === 'select' && event.selection.start === 1 && event.selection.end === 2));
   assert.ok(state.middleEdit.events.some(event => event.type === 'input' && event.change.start === 1 && event.change.removed === '号' && event.change.inserted === '学'));

   assert.equal(state.dropped.summary.dropCount, 1);
   assert.equal(state.dropped.summary.pressCount, 0);
   assert.equal(state.dropped.integrity.dropped, true);
   assert.ok(state.dropped.events.some(event => event.type === 'drop'));
   assert.ok(state.dropped.events.some(event => event.type === 'input' && event.dropped));
});

await test('input and paste after first commit flush on schedule or immediately', async () => {
   const state = await page.evaluate(async () => {
      qaReset('好，学');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('好', { at: 100 });
      qaKeyUp('a', 'KeyA', { at: 150 });
      const id = engine.logger.current.id;
      await engine.logger.flush();
      const persistedAfterFirst = engine.logger.persistedSeq.get(id);

      // No keydown here: punctuation input after the session is already effective
      // must still schedule the 250ms incremental write.
      qaTypeValue('好，', { at: 200 });
      const deadline = performance.now() + 1500;
      while ((engine.logger.persistedSeq.get(id) ?? -1) < engine.logger.current.lastSeq && performance.now() < deadline) {
         await new Promise(resolve => setTimeout(resolve, 25));
      }
      await engine.logger.writeQueue;
      const afterInput = await engine.logger.store.getSession(id);
      const inputPersisted = afterInput.events.some(event => event.type === 'input' && event.change?.inserted === '，');

      // Context-menu paste without keydowns should be queued immediately.
      qaDispatchPaste('学', 300);
      qaTypeValue('好，学', { at: 320, inputType: 'insertFromPaste' });
      await engine.logger.writeQueue;
      const afterPaste = await engine.logger.store.getSession(id);
      const pastePersisted = afterPaste.events.some(event => event.type === 'paste' && event.data === '学');
      qaReset('好学好');
      return { id, persistedAfterFirst, inputPersisted, pastePersisted };
   });
   assert.ok(state.id);
   assert.ok(state.persistedAfterFirst >= 2);
   assert.equal(state.inputPersisted, true);
   assert.equal(state.pastePersisted, true);
});

await test('practice rejection clears pending keys and breaks the next timing boundary', async () => {
   const state = await page.evaluate(async () => {
      const Ctor = engine.weakness.model.constructor;
      engine.weakness.model = new Ctor();
      engine.weakness.reset(); engine.weakness.render();
      qaReset('好');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('号', { at: 100 });
      qaKeyUp('a', 'KeyA', { at: 150 });
      await engine.weakness.store.queue;
      await engine.logger.flush();

      qaReset('好');
      engine.weakness.startPractice('all');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('好', { at: 500 });
      qaKeyUp('a', 'KeyA', { at: 550 });
      const practiceId = engine.logger.current.id;
      qaKeyDown('b', 'KeyB', { at: 600 });
      qaKeyDown('c', 'KeyC', { at: 650 });
      qaTypeValue('好好好', { at: 700 });
      qaKeyUp('c', 'KeyC', { at: 720 });
      qaKeyUp('b', 'KeyB', { at: 740 });
      const afterRejectValue = typingPad.value;
      qaKeyDown('a', 'KeyA', { at: 1000 });
      qaTypeValue('好好', { at: 1500 });
      qaKeyUp('a', 'KeyA', { at: 1550 });
      await engine.logger.flush();
      const session = await engine.logger.getSession(practiceId);
      engine.weakness.exitPractice();
      qaReset('好学好');
      return { session, afterRejectValue };
   });
   assert.equal(state.afterRejectValue, '好');
   assert.equal(state.session.commitGroups.length, 2);
   const second = state.session.commitGroups[1];
   assert.equal(second.previousCommitToFirstKeyMs, null);
   assert.ok(second.timingOmittedReasons.includes('pause-or-boundary'));
   assert.deepEqual(second.keydowns.map(item => item.key), ['a']);
});

await test('event buffer flushes incrementally after the timer and after 100 events', async () => {
   const state = await page.evaluate(async () => {
      qaReset('好学好');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('好', { at: 100 });
      const id = engine.logger.current.id;
      qaKeyDown('b', 'KeyB', { at: 120 });
      qaKeyDown('c', 'KeyC', { at: 140 });
      const deadline = performance.now() + 1500;
      while ((engine.logger.persistedSeq.get(id) ?? -1) < 4 && performance.now() < deadline) {
         await new Promise(resolve => setTimeout(resolve, 25));
      }
      await engine.logger.writeQueue;
      const afterTimer = await engine.logger.store.getSession(id);
      const timerSeq = Math.max(...afterTimer.events.map(event => event.seq));
      for (let index = 0; index < 100; index++) qaKeyDown('d', 'KeyD', { at: 400 + index });
      await engine.logger.writeQueue;
      const afterLimit = await engine.logger.store.getSession(id);
      return {
         id,
         currentId: engine.logger.current?.id,
         timerCount: afterTimer.events.length,
         timerSeq,
         limitCount: afterLimit.events.length,
         lastSeq: afterLimit.lastSeq
      };
   });
   assert.equal(state.currentId, state.id);
   assert.ok(state.timerCount >= 5, 'buffered events should be written after 250ms');
   assert.ok(state.limitCount > state.timerCount + 90, '100 events should trigger an incremental write');
   assert.ok(state.lastSeq >= 100);
   await page.evaluate(() => qaReset('好学好'));
});

await test('log viewer filters, previews size, exports JSON/Markdown, opens character history, deletes and links from weakness library', async () => {
   await page.evaluate(async () => {
      const Ctor = engine.weakness.model.constructor;
      engine.weakness.model = new Ctor();
      engine.weakness.reset(); engine.weakness.render();
      qaReset('天');
      qaKeyDown('a', 'KeyA', { at: 0 });
      qaTypeValue('地', { at: 100 });
      qaKeyUp('a', 'KeyA', { at: 150 });
      await engine.weakness.store.queue;
      await engine.logger.flush();
   });
   await page.evaluate(() => {
      const group = document.querySelector('.practice-log-entry-group');
      window.qaLogGroup = group;
   });
   await page.click('button.practice-log-open');
   await page.waitForFunction(() => document.querySelector('#practice-log-dialog')?.open &&
      (document.querySelectorAll('#practice-log-rows tr').length > 0 || document.querySelector('#practice-log-empty').textContent.trim().length > 0));
   const initial = await page.evaluate(() => ({
      rows: document.querySelectorAll('#practice-log-rows tr').length,
      preview: document.querySelector('#practice-log-preview').textContent,
      usage: document.querySelector('#practice-log-usage').textContent,
      method: document.querySelector('#practice-log-method-name').value
   }));
   assert.ok(initial.rows > 0);
   assert.match(initial.preview, /将导出 \d+ 轮/);
   assert.match(initial.preview, /预计约/);
   assert.match(initial.usage, /共 \d+ 轮/);
   assert.equal(initial.method, '豆包输入法·五笔');

   await page.evaluate(() => {
      const input = document.querySelector('#practice-log-method-name');
      input.value = '豆包输入法·五笔（测试）';
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const mode = document.querySelector('#practice-log-mode');
      mode.value = 'practice';
      mode.dispatchEvent(new Event('change', { bubbles: true }));
   });
   const filtered = await page.evaluate(() => ({
      method: engine.logger.getSettings().inputMethodName,
      rows: [...document.querySelectorAll('#practice-log-rows tr')].map(row => row.textContent)
   }));
   assert.equal(filtered.method, '豆包输入法·五笔（测试）');
   assert.ok(filtered.rows.length > 0);
   assert.ok(filtered.rows.every(text => text.includes('薄弱字专练')));
   await page.evaluate(() => {
      const mode = document.querySelector('#practice-log-mode');
      mode.value = 'all';
      mode.dispatchEvent(new Event('change', { bubbles: true }));
      const character = document.querySelector('#practice-log-character');
      character.value = '天';
      character.dispatchEvent(new Event('input', { bubbles: true }));
   });
   assert.ok(await page.evaluate(() => document.querySelectorAll('#practice-log-rows tr').length) >= 1);
   await page.click('#practice-log-clear-filters');
   await page.click('#practice-log-rows tr:first-child input[type="checkbox"]');
   const selectedPreview = await page.evaluate(() => document.querySelector('#practice-log-preview').textContent);
   assert.match(selectedPreview, /已选 1 轮/);
   assert.match(selectedPreview, /将导出 1 轮/);

   const jsonDownloadPromise = page.waitForEvent('download', { timeout: 10000 });
   await page.click('#practice-log-export-json');
   const jsonDownload = await jsonDownloadPromise;
   const jsonPath = path.join(artifactDir, 'practice-log-export.json');
   await jsonDownload.saveAs(jsonPath);
   const jsonPacket = JSON.parse(await fs.readFile(jsonPath, 'utf8'));
   assert.equal(jsonPacket.format, 'typepad-practice-keylog');
   assert.equal(jsonPacket.version, 1);
   assert.equal(jsonPacket.inputMethod.name, '豆包输入法·五笔（测试）');
   assert.equal(jsonPacket.inputMethod.note, '五笔方案未注明，可按实际方案修改');
   assert.equal(jsonPacket.selection.sessionCount, 1);
   assert.ok(jsonPacket.sessions[0].events.length > 0);
   assert.ok(Array.isArray(jsonPacket.sessions[0].associations));
   assert.ok(jsonPacket.sessions[0].analysis.integrity);
   assert.equal(jsonPacket.fieldDescriptions.format.includes('typepad'), true);

   await page.click('#practice-log-clear-selection');
   const mdDownloadPromise = page.waitForEvent('download', { timeout: 10000 });
   await page.click('#practice-log-export-md');
   const mdDownload = await mdDownloadPromise;
   const mdPath = path.join(artifactDir, 'practice-log-analysis.md');
   await mdDownload.saveAs(mdPath);
   const markdown = await fs.readFile(mdPath, 'utf8');
   assert.match(markdown, /可直接使用的分析提示词/);
   assert.match(markdown, /豆包输入法·五笔（测试）/);
   assert.match(markdown, /目标位置/);
   assert.match(markdown, /事件 seq/);
   assert.match(markdown, /观察到的动作和耗时/);

   await page.click('#practice-log-rows tr:first-child .practice-log-row-actions button:first-child');
   await page.waitForFunction(() => !document.querySelector('#practice-log-detail').hidden);
   const detailText = await page.evaluate(() => document.querySelector('#practice-log-detail').textContent);
   assert.match(detailText, /逐字关联与修改过程/);
   assert.match(detailText, /按键序列/);
   assert.match(detailText, /节奏统计/);
   assert.match(detailText, /编码键间间隔/);
   assert.match(detailText, /常见相邻按键组合/);
   assert.match(detailText, /长按重复/);
   assert.match(detailText, /原始事件轨迹/);
   await capture('practice-log-detail.png');

   await page.click('#practice-log-close');
   await page.click('button.weakness-open');
   await page.waitForFunction(() => document.querySelector('#weakness-dialog')?.open);
   await page.click('button.weakness-log-link');
   await page.waitForFunction(() => document.querySelector('#practice-log-dialog')?.open && document.querySelector('#practice-log-notice').textContent.includes('已筛选包含'));
   const linked = await page.evaluate(() => ({
      character: document.querySelector('#practice-log-character').value,
      notice: document.querySelector('#practice-log-notice').textContent,
      rows: document.querySelectorAll('#practice-log-rows tr').length
   }));
   assert.equal(linked.character, '天');
   assert.match(linked.notice, /已筛选包含“天”/);
   assert.ok(linked.rows >= 1);
   await page.click('#practice-log-close');
   await page.click('button.practice-log-open');
   await page.waitForFunction(() => document.querySelector('#practice-log-dialog')?.open && document.querySelectorAll('#practice-log-rows tr').length > 0);

   await page.evaluate(() => { window.qaOriginalConfirm = window.confirm; window.confirm = () => true; });
   const countBeforeDelete = await page.evaluate(() => document.querySelectorAll('#practice-log-rows tr').length);
   await page.evaluate(count => { window.qaBeforeDelete = count; }, countBeforeDelete);
   await page.click('#practice-log-rows tr:first-child .practice-log-row-actions button:last-child');
   await page.waitForFunction(() => document.querySelectorAll('#practice-log-rows tr').length < window.qaBeforeDelete);
   await page.evaluate(() => { window.confirm = window.qaOriginalConfirm; });
   await page.click('#practice-log-close');
});

await test('practice log toolbar group aligns and stays enabled during practice, and dialog fits narrow dark viewport', async () => {
   const measurements = [];
   for (const dark of [false, true]) {
      await page.evaluate(dark => { if (engine.config.darkMode !== dark) engine.enterDarkMode(); }, dark);
      for (const width of [1920, 390]) {
         await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 960, deviceScaleFactor: 1, mobile: false });
         const geometry = await page.evaluate(() => {
            const group = document.querySelector('.practice-log-entry-group');
            const rect = group.getBoundingClientRect();
            const previous = group.previousElementSibling.getBoundingClientRect();
            const next = group.nextElementSibling.getBoundingClientRect();
            const peers = [...group.parentElement.querySelectorAll(':scope > .btn-group')].filter(item => item !== group).map(item => item.getBoundingClientRect());
            return {
               top: rect.top, bottom: rect.bottom, height: rect.height, left: rect.left, right: rect.right,
               previousTop: previous.top, previousBottom: previous.bottom, nextTop: next.top, nextBottom: next.bottom, nextHeight: next.height,
               overlap: peers.some(peer => Math.min(rect.right, peer.right) - Math.max(rect.left, peer.left) > 1 && Math.min(rect.bottom, peer.bottom) - Math.max(rect.top, peer.top) > 1)
            };
         });
         assert.ok(Math.abs(geometry.height - geometry.nextHeight) <= 1);
         assert.ok(geometry.left >= 0 && geometry.right <= width);
         assert.equal(geometry.overlap, false);
         if (width === 1920) {
            for (const top of [geometry.previousTop, geometry.nextTop]) assert.ok(Math.abs(geometry.top - top) <= 1);
            for (const bottom of [geometry.previousBottom, geometry.nextBottom]) assert.ok(Math.abs(geometry.bottom - bottom) <= 1);
         }
         measurements.push({ dark, width, ...geometry });
      }
   }
   console.log('Practice log toolbar geometry: ' + JSON.stringify(measurements));
   await page.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
   await page.evaluate(() => {
      if (engine.logView?.dialog?.open) engine.logView.close();
      if (engine.weakness?.dialog?.open) engine.weakness.dialog.close();
   });
   await page.evaluate(() => { engine.weakness.startPractice('all'); });
   assert.equal(await page.evaluate(() => document.querySelector('.practice-log-entry-group').inert), false);
   assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.practice-log-entry-group')).opacity), '1');
   await page.click('button.practice-log-open');
   await page.waitForFunction(() => document.querySelector('#practice-log-dialog')?.open);
   await page.click('#practice-log-clear-filters');
   await page.waitForFunction(() => document.querySelectorAll('#practice-log-rows tr').length > 0);
   const bounds = await page.evaluate(() => { const r = document.querySelector('#practice-log-dialog').getBoundingClientRect(); return { x: r.x, right: r.right, width: innerWidth }; });
   assert.ok(bounds.x >= 0 && bounds.right <= bounds.width);
   await capture('practice-log-narrow.png');
   await page.click('#practice-log-close');
   await page.evaluate(() => { if (engine.weakness.practice) engine.weakness.exitPractice(); });
   await page.cdp('Emulation.clearDeviceMetricsOverride');
   await page.evaluate(() => { if (engine.config.darkMode) engine.enterDarkMode(); });
});

await test('no uncaught page errors during practice logging and viewer flows', async () => {
   const errors = await page.evaluate(() => window.qaLogErrors || []);
   assert.deepEqual(errors, []);
});

console.log(JSON.stringify({ passed: results.filter(result => result.passed).length, failed: results.filter(result => !result.passed).length, results }, null, 2));
if (results.some(result => !result.passed)) throw new Error('Practice log browser test failed');
