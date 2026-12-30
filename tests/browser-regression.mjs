import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const artifactDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.artifacts/browser');
await fs.mkdir(artifactDir, { recursive: true });
const spaceName = 'typepad implementation QA';
const existing = (await listTaskSpaces()).find(space => space.name === spaceName);
const task = existing ? await useTaskSpace(spaceName) : await createTaskSpace(spaceName);
const page = task.page('p1');
await page.goto('http://127.0.0.1:4174');
// This origin is reserved for automated tests; never clear the user's 4173 data.
await page.cdp('Storage.clearDataForOrigin', { origin: 'http://127.0.0.1:4174', storageTypes: 'indexeddb,local_storage' });
await page.reload();
await page.waitForFunction(() => typeof engine !== 'undefined' && engine.weakness?.loaded);
const results = [];
async function test(name, run) {
   try { await run(); results.push({ name, passed: true }); console.log('PASS ' + name); }
   catch (error) { results.push({ name, passed: false, error: error.message }); console.log('FAIL ' + name + ': ' + error.message); }
}
await page.evaluate(() => {
   window.qaErrors = [];
   addEventListener('error', event => window.qaErrors.push(event.message));
   window.qaReset = (target = '好学好') => {
      const w = engine.weakness;
      if (w.practice) w.exitPractice();
      if (w.dialog.open) w.dialog.close();
      engine.currentWords = target; engine.reset();
      window.qaClock = 0;
      w.tracker.clock = () => window.qaClock;
      typingPad.focus();
   };
   window.qaInput = (value, advance = 500, inputType = 'insertText') => {
      typingPad.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      window.qaClock += advance;
      typingPad.value = value;
      typingPad.dispatchEvent(new InputEvent('input', { inputType, data: value, bubbles: true }));
   };
});

await test('Chromium IME preedit and composition-end sequence collect exactly once', async () => {
   await page.evaluate(() => {
      window.qaReset(); window.qaTrace = [];
      for (const type of ['compositionstart', 'compositionupdate', 'compositionend', 'input']) typingPad.addEventListener(type, event => window.qaTrace.push({ type, trusted: event.isTrusted, data: event.data, composing: event.isComposing }));
   });
   await page.cdp('Input.imeSetComposition', { text: 'vb', selectionStart: 2, selectionEnd: 2 });
   assert.equal(await page.evaluate(() => engine.weakness.model.rows().length), 0);
   await page.evaluate(() => { window.qaClock = 500; });
   await page.cdp('Input.insertText', { text: '号' });
   const state = await page.evaluate(() => ({ rows: engine.weakness.model.rows(), trace: window.qaTrace }));
   console.log('Native IME event trace: ' + JSON.stringify(state.trace));
   assert.equal(state.rows[0].character, '好'); assert.equal(state.rows[0].errors, 1);
   assert.ok(state.trace.some(event => event.type === 'compositionupdate' && event.trusted));
   // ego's automation host synthesizes compositionend, so do not claim native OS IME coverage.
   assert.ok(state.trace.some(event => event.type === 'compositionend'));
   await page.evaluate(() => typingPad.dispatchEvent(new InputEvent('input', { inputType: 'insertText', bubbles: true })));
   assert.equal(await page.evaluate(() => engine.weakness.model.rows()[0].errors), 1);
});
await test('correction, duplicate input, slow characters and batch timing', async () => {
   const state = await page.evaluate(async () => {
      qaInput('好', 300); qaInput('好', 300); qaInput('好学', 2000); qaInput('好学好', 500);
      await engine.weakness.store.queue;
      const rows = engine.weakness.model.rows();
      qaReset('天地人'); qaInput('天帝', 3000);
      return { rows, batch: engine.weakness.model.state.characters.find(item => item.character === '地') };
   });
   assert.equal(state.rows.find(row => row.character === '好').errors, 1);
   assert.equal(state.rows.find(row => row.character === '学').slow, 1);
   assert.equal(state.batch.errors, 1); assert.equal(state.batch.samples.length, 0);
});
await test('paste, blur, reset and final-character handling', async () => {
   const state = await page.evaluate(async () => {
      qaReset('中国'); qaInput('错国', 3000, 'insertFromPaste');
      const pasted = engine.weakness.model.state.characters.find(row => row.character === '中');
      qaReset('中国'); engine.pause(); qaInput('中', 5000); qaInput('中国', 500);
      await engine.weakness.store.queue;
      return { pasted: pasted || null, middle: engine.weakness.model.state.characters.find(row => row.character === '中'), finished: engine.isFinished };
   });
   assert.equal(state.pasted, null); assert.equal(state.middle.samples.length, 0); assert.equal(state.finished, true);
});
await test('library filters, priority practice, single-character enforcement and summary', async () => {
   await page.evaluate(() => {
      engine.config.chapter = 2; engine.applyConfig(); engine.reset(); window.qaOriginalWords = engine.currentWords;
      window.qaOriginalConfig = JSON.stringify(engine.config);
   });
   await page.snapshot();
   await page.click('button.weakness-open');
   await page.selectOption('#weakness-filter', 'slow');
   assert.match(await page.evaluate(() => document.querySelector('#weakness-rows').textContent), /学/);
   await page.click('[data-practice="all"]');
   const length = await page.evaluate(() => Array.from(engine.currentWords).length);
   assert.equal(length, 9);
   const state = await page.evaluate(async () => {
      const w = engine.weakness;
      w.tracker.clock = () => window.qaClock;
      qaInput(engine.currentWords.slice(0, 2));
      const rejected = typingPad.value === '' && w.roundEvents.length === 0;
      // Start a fresh valid drill after the deliberate invalid batch.
      w.restartPractice();
      for (const character of Array.from(engine.currentWords)) qaInput(typingPad.value + character, 500);
      await w.store.queue;
      return { rejected, summary: document.querySelector('#weakness-summary').textContent, mastered: w.model.rows('mastered').length, normalConfig: JSON.stringify(engine.config) === window.qaOriginalConfig };
   });
   assert.equal(state.rejected, true); assert.equal(state.mastered, 3);
   assert.match(state.summary, /正确率 100%/); assert.equal(state.normalConfig, true);
   await page.click('#weakness-exit');
   assert.equal(await page.evaluate(() => engine.currentWords === window.qaOriginalWords && engine.config.chapter === 2), true);
});
await test('mastered characters reactivate and persist across reload', async () => {
   await page.evaluate(async () => { qaReset('好'); qaInput('号'); await engine.weakness.store.queue; });
   await page.reload();
   await page.waitForFunction(() => typeof engine !== 'undefined' && engine.weakness?.loaded);
   const row = await page.evaluate(() => engine.weakness.model.rows().find(row => row.character === '好'));
   assert.equal(row.errors, 2); assert.equal(row.mastered, false);
});
await test('export schema, valid restore and malformed backup leave data consistent', async () => {
   const result = await page.evaluate(async () => {
      const w = engine.weakness, saved = w.model.export(), before = JSON.stringify(saved);
      const originalConfirm = window.confirm;
      window.confirm = () => true;
      await w.importBackup({ value: 'fixture', files: [new File([JSON.stringify({ version: 9 })], 'invalid.json')] });
      const invalidUnchanged = before === JSON.stringify(w.model.export());
      const valid = { ...saved, sensitivity: 'relaxed' };
      await w.importBackup({ value: 'fixture', files: [new File([JSON.stringify(valid)], 'valid.json')] });
      window.confirm = originalConfirm;
      return { invalidUnchanged, sensitivity: w.model.state.sensitivity, roundTrip: JSON.stringify(w.model.constructor.validate(saved)) === before };
   });
   assert.equal(result.invalidUnchanged, true); assert.equal(result.sensitivity, 'relaxed'); assert.equal(result.roundTrip, true);
});
await test('failed database write retains memory, warns and rejects restore atomically', async () => {
   const result = await page.evaluate(async () => {
      const w = engine.weakness, db = w.store.db;
      const before = JSON.stringify(w.model.export());
      w.store.db = null;
      const originalConfirm = window.confirm; window.confirm = () => true;
      await w.importBackup({ value: '', files: [new File([JSON.stringify({ ...w.model.export(), sensitivity: 'sensitive' })], 'restore.json')] });
      window.confirm = originalConfirm;
      const unchanged = before === JSON.stringify(w.model.export());
      w.store.db = db;
      return { unchanged, warning: document.querySelector('#weakness-save').textContent };
   });
   assert.equal(result.unchanged, true); assert.match(result.warning, /请导出备份/);
});
await test('visible checkboxes launch only selected characters', async () => {
   await page.evaluate(() => engine.weakness.open());
   await page.snapshot();
   await page.click('input[aria-label="选择 好"]');
   await page.click('#weakness-selected');
   assert.equal(await page.evaluate(() => engine.currentWords), '好好好');
   await page.click('#weakness-exit');
});
await test('export produces a downloadable JSON backup and file input restores it', async () => {
   await page.click('button.weakness-open');
   await page.snapshot();
   const saved = await page.evaluate(() => engine.weakness.model.export());
   const downloadPromise = page.waitForEvent('download', { timeout: 10000 });
   await page.click('#weakness-export');
   const download = await downloadPromise;
   const filename = path.join(artifactDir, 'backup.json');
   await download.saveAs(filename);
   assert.deepEqual(JSON.parse(await fs.readFile(filename, 'utf8')), saved);
   await page.evaluate(() => { window.qaConfirm = window.confirm; window.confirm = () => true; });
   await page.setInputFiles('#weakness-file', [filename]);
   await page.waitForFunction(() => document.querySelector('#weakness-notice').textContent === '备份恢复成功。');
   await page.evaluate(() => { window.confirm = window.qaConfirm; });
   assert.deepEqual(await page.evaluate(() => engine.weakness.model.export()), saved);
   assert.equal(await page.evaluate(() => document.querySelector('#weakness-save').textContent), '');
});
await test('original history stays present and auto-next starts a fresh collector round', async () => {
   const result = await page.evaluate(async () => {
      engine.weakness.dialog.close();
      const before = document.querySelector('.table-container tbody').children.length;
      engine.config.isAutoNext = true;
      engine.currentWords = '好'; engine.reset();
      const oldSession = engine.weakness.tracker.sessionId;
      typingPad.value = '好';
      typingPad.dispatchEvent(new InputEvent('input', { inputType: 'insertText', bubbles: true }));
      typingPad.dispatchEvent(new InputEvent('input', { inputType: 'insertText', bubbles: true }));
      const fresh = engine.weakness.tracker.sessionId !== oldSession && !engine.isStarted;
      engine.config.isAutoNext = false;
      return { before, fresh };
   });
   assert.ok(result.before >= 2); assert.equal(result.fresh, true);
});
await test('dark theme and library remain usable in a narrow viewport', async () => {
   await page.evaluate(() => { if (!engine.config.darkMode) engine.enterDarkMode(); engine.weakness.open(); });
   await page.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
   const bounds = await page.evaluate(() => { const r = document.querySelector('#weakness-dialog').getBoundingClientRect(); return { x: r.x, right: r.right, width: innerWidth }; });
   assert.ok(bounds.x >= 0 && bounds.right <= bounds.width);
   await page.cdp('Emulation.clearDeviceMetricsOverride');
});
await test('practice preserves typography and the big-character preference through repeats and exit', async () => {
   await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 960, deviceScaleFactor: 1, mobile: false });
   const normal = await page.evaluate(() => {
      engine.weakness.dialog.close();
      const toggle = document.querySelector('#bigCharacter');
      toggle.checked = false; engine.bigCharacter();
      window.qaTypography = () => ['.template-container p', '#pad'].map(selector => {
         const style = getComputedStyle(document.querySelector(selector));
         return { fontSize: style.fontSize, letterSpacing: style.letterSpacing, lineHeight: style.lineHeight };
      });
      return window.qaTypography();
   });
   await page.snapshot();
   await page.click('#weakness-quick');
   assert.deepEqual(await page.evaluate(() => window.qaTypography()), normal);
   assert.equal(await page.evaluate(() => document.querySelector('#bigCharacter').disabled), false);
   await page.click('label[for="bigCharacter"]');
   const enlarged = await page.evaluate(() => window.qaTypography());
   assert.ok(enlarged.every((style, i) => parseFloat(style.fontSize) > parseFloat(normal[i].fontSize)));
   await page.evaluate(() => engine.weakness.restartPractice());
   assert.deepEqual(await page.evaluate(() => window.qaTypography()), enlarged);
   await page.evaluate(() => engine.weakness.startPractice('all'));
   assert.deepEqual(await page.evaluate(() => window.qaTypography()), enlarged);
   await page.click('#weakness-exit');
   assert.deepEqual(await page.evaluate(() => window.qaTypography()), enlarged);
   await page.click('#weakness-quick');
   assert.deepEqual(await page.evaluate(() => window.qaTypography()), enlarged);
   await page.click('label[for="bigCharacter"]');
   assert.deepEqual(await page.evaluate(() => window.qaTypography()), normal);
   await page.evaluate(() => engine.weakness.restartPractice());
   assert.deepEqual(await page.evaluate(() => window.qaTypography()), normal);
   await page.press('button.weakness-open', 'Enter');
   assert.equal(await page.evaluate(() => engine.weakness.dialog.open), true);
   await page.click('#weakness-close');
   await page.click('#weakness-exit');
   assert.deepEqual(await page.evaluate(() => window.qaTypography()), normal);
   assert.equal(await page.evaluate(() => engine.config.isBigCharacter), false);
   await page.cdp('Emulation.clearDeviceMetricsOverride');
});
await test('library toolbar button aligns in both themes and wraps without overlap', async () => {
   const measurements = [];
   for (const dark of [false, true]) {
      await page.evaluate(dark => { if (engine.config.darkMode !== dark) engine.enterDarkMode(); }, dark);
      for (const width of [1920, 390]) {
         await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 960, deviceScaleFactor: 1, mobile: false });
         const geometry = await page.evaluate(() => {
            const group = document.querySelector('.weakness-entry-group');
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
   console.log('Toolbar geometry: ' + JSON.stringify(measurements));
   await page.cdp('Emulation.clearDeviceMetricsOverride');
   await page.evaluate(() => { if (engine.config.darkMode) engine.enterDarkMode(); engine.weakness.startPractice('all'); });
   assert.equal(await page.evaluate(() => document.querySelector('.weakness-entry-group').inert), false);
   assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.weakness-entry-group')).opacity), '1');
   await page.screenshot({ path: path.join(artifactDir, 'practice-display-fixed.png') });
   await page.click('button.weakness-open');
   assert.equal(await page.evaluate(() => engine.weakness.dialog.open), true);
});
await page.screenshot({ path: path.join(artifactDir, 'library.png') });
console.log(JSON.stringify({ passed: results.filter(r => r.passed).length, failed: results.filter(r => !r.passed).length, results }, null, 2));
if (results.some(result => !result.passed)) throw new Error('Browser regression failed');
