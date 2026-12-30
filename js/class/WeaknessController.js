define(['TypingTracker', 'WeaknessModel', 'WeaknessStore'], function (TypingTracker, WeaknessModel, WeaknessStore) {
   class WeaknessController {
      constructor(engine) {
         this.engine = engine;
         engine.weakness = this;
         this.model = new WeaknessModel();
         this.tracker = new TypingTracker(event => this.record(event));
         this.selected = new Set();
         this.filter = 'all';
         this.mount();
         this.store = new WeaknessStore(error => this.storageError(error));
         typingPad.disabled = true;
         this.ready = this.store.ready.then(state => {
            this.model = new WeaknessModel(state);
            this.loaded = true;
            typingPad.disabled = false;
            this.reset(); this.render();
         });
         typingPad.addEventListener('keydown', event => {
            if (!event.ctrlKey && !event.metaKey && !event.altKey && (event.key.length === 1 || event.key === 'Process' || event.key === 'Unidentified')) this.tracker.key();
         }, true);
         typingPad.addEventListener('compositionstart', () => { this.tracker.key(); this.tracker.composing = true; });
         typingPad.addEventListener('compositionend', () => {
            this.tracker.composing = false;
            // Some IMEs send no final input after compositionend. Identical input is deduplicated.
            this.engine.handleInput({ isComposing: false, inputType: 'insertFromComposition' });
         });
         typingPad.addEventListener('paste', () => { this.pasting = true; });
         typingPad.addEventListener('blur', () => this.pause());
         document.addEventListener('visibilitychange', () => {
            if (document.hidden) { this.pause(); if (engine.isStarted && !engine.isPaused) engine.pause(); }
         });
      }
      mount() {
         const button = document.createElement('button');
         button.type = 'button'; button.className = 'btn weakness-open'; button.textContent = '薄弱字库';
         button.onclick = () => this.open();
         const buttonGroup = document.createElement('div');
         buttonGroup.className = 'btn-group weakness-entry-group';
         buttonGroup.appendChild(button);
         document.querySelector('#article').parentElement.after(buttonGroup);
         const status = document.createElement('div');
         status.id = 'weakness-status'; status.className = 'weakness-status';
         status.innerHTML = '<span id="weakness-threshold">正在读取字库…</span><button type="button" id="weakness-quick">练全部薄弱字</button><span id="weakness-save" role="status"></span>';
         document.querySelector('.type-pad').before(status);
         document.querySelector('#weakness-quick').onclick = () => this.startPractice('all');
         const session = document.createElement('section');
         session.id = 'weakness-session'; session.hidden = true;
         session.innerHTML = '<div class="weakness-session-heading"><strong>薄弱字专项练习</strong><span id="weakness-progress"></span><button type="button" id="weakness-exit">退出专练</button></div><p id="weakness-instruction">请逐字上屏；每字正确且够快 3 次后标记为已掌握。</p><div id="weakness-summary" role="status"></div><button type="button" id="weakness-again" hidden>再练薄弱字</button>';
         status.after(session);
         document.querySelector('#weakness-exit').onclick = () => this.exitPractice();
         document.querySelector('#weakness-again').onclick = () => this.startPractice(this.practiceFilter);
         const dialog = document.createElement('dialog');
         dialog.id = 'weakness-dialog';
         dialog.innerHTML = [
            '<div class="weakness-dialog-heading"><div><h2>薄弱字库</h2><p>平时照常跟打，错字和慢字自动积累。</p></div><button type="button" id="weakness-close" aria-label="关闭薄弱字库">关闭</button></div>',
            '<div class="weakness-actions"><label>查看 <select id="weakness-filter"><option value="all">全部待练</option><option value="errors">错字</option><option value="slow">慢字</option><option value="mastered">已掌握</option></select></label>',
            '<label>慢字灵敏度 <select id="weakness-sensitivity"><option value="sensitive">敏感</option><option value="standard">标准</option><option value="relaxed">宽松</option></select></label></div>',
            '<p id="weakness-calibration"></p>',
            '<div class="weakness-actions"><button type="button" data-practice="all">练全部薄弱字</button><button type="button" data-practice="errors">只练错字</button><button type="button" data-practice="slow">只练慢字</button><button type="button" id="weakness-selected">练选中字</button></div>',
            '<div class="weakness-table-wrap"><table class="weakness-table"><thead><tr><th>选择</th><th>汉字</th><th>错误</th><th>慢速</th><th>最近耗时</th><th>最近出现</th><th>状态</th><th>按键记录</th></tr></thead><tbody id="weakness-rows"></tbody></table></div>',
            '<p id="weakness-empty"></p><p id="weakness-notice" role="status"></p>',
            '<div class="weakness-actions weakness-footer"><button type="button" id="weakness-export">导出备份</button><button type="button" id="weakness-import">恢复备份</button><input type="file" id="weakness-file" accept=".json,application/json" hidden><span>仅保存在当前浏览器</span></div>'
         ].join('');
         document.body.appendChild(dialog);
         this.dialog = dialog;
         document.querySelector('#weakness-close').onclick = () => dialog.close();
         document.querySelector('#weakness-filter').onchange = event => { this.filter = event.target.value; this.render(); };
         document.querySelector('#weakness-sensitivity').onchange = event => {
            this.model.state.sensitivity = event.target.value; this.persist(); this.render();
            document.querySelector('#weakness-notice').textContent = '灵敏度已保存，下轮练习生效。';
         };
         dialog.querySelectorAll('[data-practice]').forEach(control => control.onclick = () => this.startPractice(control.dataset.practice));
         document.querySelector('#weakness-selected').onclick = () => this.startPractice('all', [...this.selected]);
         document.querySelector('#weakness-export').onclick = () => this.exportBackup();
         document.querySelector('#weakness-import').onclick = () => document.querySelector('#weakness-file').click();
         document.querySelector('#weakness-file').onchange = event => this.importBackup(event.target);
      }
      reset() {
         this.pasting = false;
         this.tracker.reset(this.engine.currentWords, this.practice ? 'practice' : 'normal', this.practice ? this.roundThreshold : this.model.threshold());
         this.renderThreshold();
      }
      pause() { this.tracker.pause(); }
      processInput(event) {
         if (!this.loaded || this.engine.isFinished) return true;
         if (event.isComposing || this.tracker.composing) return true;
         const pasted = this.pasting || /insertFromPaste|insertFromDrop/.test(event.inputType || '');
         this.pasting = false;
         if (this.practice) {
            if (!this.engine.isStarted) this.engine.start();
            const previous = this.tracker.previous.join('');
            const changes = this.changedCount(previous, typingPad.value);
            if (pasted || changes > 1) {
               typingPad.value = previous; this.tracker.pause();
               this.engine.logger?.reject(pasted ? 'practice-paste' : 'practice-multi-character', { changedCount: pasted ? null : changes });
               document.querySelector('#weakness-instruction').textContent = pasted ? '专练请手动逐字输入，粘贴不计入练习。' : '请一次上屏一个字；本次多字输入未计入进度。';
               return true;
            }
         }
         const committed = this.tracker.commit(typingPad.value, { pasted });
         this.engine.logger?.recordCommit(committed, { trackerSessionId: this.tracker.sessionId });
         if (this.practice) {
            this.engine.compare(); this.updateProgress();
            if (typingPad.value === this.engine.currentWords) this.finishPractice();
            return true;
         }
         return false;
      }
      changedCount(before, after) {
         const left = Array.from(before), right = Array.from(after.replace(/[a-zA-Z']+$/, ''));
         let start = 0, end = right.length, oldEnd = left.length;
         while (start < left.length && start < right.length && left[start] === right[start]) start++;
         while (end > start && oldEnd > start && right[end - 1] === left[oldEnd - 1]) { end--; oldEnd--; }
         return end - start;
      }
      record(event) {
         this.model.apply(event);
         if (this.practice && event.firstAttempt) this.roundEvents.push(event);
         this.persist(); this.renderThreshold();
      }
      persist() { this.store.save(this.model.export()).then(() => this.storageSaved()).catch(() => {}); }
      storageSaved() {
         const status = document.querySelector('#weakness-save');
         status.textContent = ''; status.title = ''; status.classList.remove('weakness-error');
      }
      storageError(error) {
         const status = document.querySelector('#weakness-save');
         status.textContent = '未能保存到浏览器，请导出备份。';
         status.title = error.message; status.classList.add('weakness-error');
      }
      open() { this.engine.pause(); this.render(); this.dialog.showModal(); }
      renderThreshold() {
         if (!this.loaded) return;
         const count = this.model.state.baseline.length;
         const message = '本轮慢字门槛 ' + (this.tracker.threshold / 1000).toFixed(2) + ' 秒 · ' + (count < 30 ? '校准 ' + count + '/30' : '已适应你的速度') + ' · 待练 ' + this.model.rows().length + ' 字';
         document.querySelector('#weakness-threshold').textContent = message;
         document.querySelector('#weakness-calibration').textContent = message + '。整词上屏不拆算耗时。';
      }
      render() {
         this.renderThreshold();
         document.querySelector('#weakness-sensitivity').value = this.model.state.sensitivity;
         const body = document.querySelector('#weakness-rows'); body.replaceChildren();
         const rows = this.model.rows(this.filter);
         for (const item of rows) {
            const row = document.createElement('tr'), selectCell = document.createElement('td'), check = document.createElement('input');
            check.type = 'checkbox'; check.checked = this.selected.has(item.character); check.disabled = item.mastered;
            check.setAttribute('aria-label', '选择 ' + item.character);
            check.onchange = () => check.checked ? this.selected.add(item.character) : this.selected.delete(item.character);
            selectCell.appendChild(check); row.appendChild(selectCell);
            const time = item.samples.length ? (item.samples[item.samples.length - 1] / 1000).toFixed(2) + ' 秒' : '—';
            for (const value of [item.character, item.errors, item.slow, time, new Date(item.lastSeen).toLocaleString('zh-CN'), item.mastered ? '已掌握' : '待练 ' + item.streak + '/3']) {
               const cell = document.createElement('td'); cell.textContent = value; row.appendChild(cell);
            }
            if (item.lastWrong) row.children[2].title = '最近误输入：' + item.lastWrong;
            const logCell = document.createElement('td');
            const logButton = document.createElement('button');
            logButton.type = 'button'; logButton.className = 'weakness-log-link'; logButton.textContent = '查看';
            logButton.setAttribute('aria-label', '查看 ' + item.character + ' 的练习记录');
            logButton.onclick = () => {
               this.dialog.close();
               this.engine.logView?.openForCharacter(item.character);
            };
            logCell.appendChild(logButton); row.appendChild(logCell);
            body.appendChild(row);
         }
         document.querySelector('#weakness-empty').textContent = rows.length ? '' : this.filter === 'mastered' ? '还没有已掌握的字，完成专项练习后会出现在这里。' : '这里还没有薄弱字。先跟打一段，错字和慢字会自动收集。';
      }
      startPractice(filter = 'all', selected = null) {
         if (!this.loaded) return;
         const round = this.model.round(filter, selected);
         if (!round.length) {
            this.render(); if (!this.dialog.open) this.dialog.showModal();
            document.querySelector('#weakness-notice').textContent = selected ? '请勾选尚未掌握的字。' : '当前没有需要练习的字，先进行普通跟打。';
            return;
         }
         if (!this.practice) this.savedWords = this.engine.currentWords;
         this.practice = true; this.practiceFilter = filter;
         this.roundThreshold = this.model.threshold();
         this.roundEvents = []; this.roundCharacters = [...new Set(round)];
         this.engine.currentWords = round.join(''); this.engine.reset(true, true, 'practice-start');
         this.engine.englishModeLeave();
         document.body.classList.add('weakness-practicing');
         document.querySelectorAll('.type-pad-container > .tool-bar .btn-group:not(.weakness-entry-group):not(.practice-log-entry-group)').forEach(group => { group.inert = true; });
         for (const id of ['shuffleMode', 'autoNext', 'autoRepeat', 'shuffleRepeat']) document.getElementById(id).disabled = true;
         document.querySelector('#weakness-session').hidden = false;
         document.querySelector('#weakness-summary').textContent = '';
         document.querySelector('#weakness-again').hidden = true;
         document.querySelector('#weakness-instruction').textContent = '请逐字上屏；每字正确且够快 3 次后标记为已掌握。';
         this.dialog.close(); this.updateProgress(); typingPad.focus();
      }
      restartPractice(shuffle = false) {
         if (shuffle) this.engine.currentWords = this.model.round(this.practiceFilter, this.roundCharacters).join('') || this.engine.currentWords;
         this.roundEvents = []; this.engine.reset(true, true, 'practice-restart');
         document.querySelector('#weakness-summary').textContent = '';
         document.querySelector('#weakness-again').hidden = true;
         this.updateProgress(); typingPad.focus();
      }
      updateProgress() { document.querySelector('#weakness-progress').textContent = this.roundEvents.length + ' / ' + Array.from(this.engine.currentWords).length + ' 字'; }
      finishPractice() {
         this.engine.logger?.finish('completed', 'practice-complete');
         this.engine.isStarted = false; this.engine.isFinished = true; this.engine.stopRefresh();
         const events = this.roundEvents;
         const accuracy = events.length ? events.filter(event => event.correct).length / events.length * 100 : 0;
         const samples = events.filter(event => event.elapsedMs !== null).map(event => event.elapsedMs);
         const average = samples.length ? (samples.reduce((a, b) => a + b, 0) / samples.length / 1000).toFixed(2) + ' 秒' : '暂无有效样本';
         const mastered = this.roundCharacters.filter(character => this.model.state.characters.find(item => item.character === character)?.mastered);
         const pending = this.roundCharacters.filter(character => !mastered.includes(character));
         document.querySelector('#weakness-summary').textContent = '本轮完成 · 正确率 ' + accuracy.toFixed(0) + '% · 平均耗时 ' + average + '。已掌握：' + (mastered.join(' ') || '暂无') + '；仍需练习：' + (pending.join(' ') || '无') + '。';
         document.querySelector('#weakness-again').hidden = false; this.renderThreshold();
      }
      exitPractice() {
         if (!this.practice) return;
         this.practice = false; this.engine.currentWords = this.savedWords;
         document.body.classList.remove('weakness-practicing');
         document.querySelectorAll('.type-pad-container > .tool-bar .btn-group:not(.weakness-entry-group):not(.practice-log-entry-group)').forEach(group => { group.inert = false; });
         for (const id of ['shuffleMode', 'autoNext', 'autoRepeat', 'shuffleRepeat']) document.getElementById(id).disabled = false;
         document.querySelector('#weakness-session').hidden = true;
         this.engine.applyConfig(); this.engine.currentWords = this.savedWords;
         this.engine.reset(true, false, 'practice-exit'); typingPad.focus();
      }
      exportBackup() {
         const blob = new Blob([JSON.stringify(this.model.export(), null, 2)], { type: 'application/json' });
         const url = URL.createObjectURL(blob), link = document.createElement('a');
         link.href = url; link.download = 'typepad-薄弱字库-' + new Date().toISOString().slice(0, 10) + '.json';
         link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      async importBackup(input) {
         const file = input.files[0]; input.value = '';
         if (!file) return;
         const notice = document.querySelector('#weakness-notice');
         try {
            if (file.size > 20 * 1024 * 1024) throw new Error('备份文件过大，原字库未改变。');
            const state = WeaknessModel.validate(JSON.parse(await file.text()));
            if (!confirm('用备份中的 ' + state.characters.filter(item => item.errors || item.slow).length + ' 个薄弱字替换当前字库？建议先导出当前备份。')) return;
            await this.store.save(state);
            this.storageSaved();
            if (this.practice) this.exitPractice();
            this.model = new WeaknessModel(state); this.selected.clear(); this.engine.reset(); this.render();
            notice.textContent = '备份恢复成功。';
         } catch (error) { notice.textContent = '恢复失败：' + error.message + ' 原字库未改变。'; }
      }
   }
   return WeaknessController;
});
