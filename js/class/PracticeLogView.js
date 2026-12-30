define(['PracticeLogModel'], function (PracticeLogModel) {
   const MODE_LABELS = { normal: '普通跟打', practice: '薄弱字专练' };
   const STATUS_LABELS = { completed: '已完成', interrupted: '中断', active: '进行中' };
   const PRACTICE_FILTER_LABELS = { all: '全部薄弱字', errors: '错字', slow: '慢字' };
   const END_REASON_LABELS = {
      completed: '正常完成',
      'practice-complete': '专练完成',
      restart: '重打',
      reset: '重打',
      'chapter-change': '切换段落',
      'content-change': '更改文章或字数',
      shuffle: '打乱',
      'practice-start': '进入专练',
      'practice-restart': '重练薄弱字',
      'practice-exit': '退出专练',
      'page-refresh': '页面刷新'
   };
   const UNCERTAINTY_LABELS = {
      'multi-character-commit': '多字同组上屏',
      'no-observed-keydown': '未观察到按键',
      'unknown-key': '存在未知按键',
      'missing-input-context': '缺少上屏上下文',
      'commit-without-contiguous-key-window': '按键与上屏之间缺少连续窗口',
      'composition-still-active': '组合输入尚未结束'
   };
   const TIMING_OMIT_LABELS = {
      'first-commit': '首字没有前序上屏',
      'no-observed-keydown': '未观察到按键',
      'pause-or-boundary': '跨暂停或计时边界',
      'negative-interval': '时间顺序异常'
   };
   const PAUSE_KIND_LABELS = {
      'commit-to-first-key': '上次上屏到首键',
      'encoding-interval': '编码键间间隔',
      'selection-wait': '选字／上屏等待'
   };

   function formatBytes(bytes) {
      const value = Math.max(0, Number(bytes || 0));
      if (value < 1024) return value + ' B';
      if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB';
      return (value / 1024 / 1024).toFixed(2) + ' MB';
   }

   function formatDuration(ms) {
      if (!Number.isFinite(ms)) return '—';
      if (ms < 1000) return Math.round(ms) + ' ms';
      return (ms / 1000).toFixed(2) + ' 秒';
   }

   function localDate(iso) {
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return '';
      const pad = value => String(value).padStart(2, '0');
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
   }

   function formatDate(iso) {
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return '—';
      return date.toLocaleString('zh-CN', { hour12: false });
   }

   function selectionText(selection) {
      if (!selection || selection.start == null || selection.end == null) return '—';
      return selection.start === selection.end ? String(selection.start) : selection.start + '–' + selection.end;
   }

   function previewText(text, max = 120) {
      const value = String(text ?? '');
      const chars = Array.from(value);
      if (chars.length <= max) return value;
      return chars.slice(0, max).join('') + '…（共 ' + chars.length + ' 字）';
   }

   class PracticeLogView {
      constructor(engine, logger) {
         this.engine = engine;
         this.logger = logger;
         engine.logView = this;
         this.sessions = [];
         this.selected = new Set();
         this.detailSession = null;
         this.detailAnalysis = null;
         this.resumeOnClose = false;
         this.pendingOpenWasRunning = false;
         this.filters = { from: '', to: '', mode: 'all', status: 'all', character: '' };
         this.mount();
         this.logger.onStatusChange = () => this.renderStorageStatus();
         this.ready = this.logger.ready.then(() => this.renderStorageStatus());
      }

      mount() {
         const button = document.createElement('button');
         button.type = 'button';
         button.className = 'btn practice-log-open';
         button.textContent = '练习记录';
         button.onclick = () => this.open();
         button.addEventListener('pointerdown', event => {
            if (event.button !== 0) return;
            this.pendingOpenWasRunning = Boolean(this.engine.isStarted && !this.engine.isPaused);
         });
         button.addEventListener('pointercancel', () => { this.pendingOpenWasRunning = false; });
         button.addEventListener('pointerleave', event => {
            if (event.buttons) this.pendingOpenWasRunning = false;
         });
         const group = document.createElement('div');
         group.className = 'btn-group practice-log-entry-group';
         group.appendChild(button);
         const weaknessGroup = document.querySelector('.weakness-entry-group');
         if (weaknessGroup) weaknessGroup.after(group);
         else document.querySelector('.type-pad-container > .tool-bar')?.appendChild(group);

         const alert = document.createElement('div');
         alert.id = 'practice-log-alert';
         alert.className = 'practice-log-alert';
         alert.setAttribute('role', 'alert');
         alert.hidden = true;
         document.body.appendChild(alert);

         const dialog = document.createElement('dialog');
         dialog.id = 'practice-log-dialog';
         dialog.innerHTML = [
            '<div class="practice-log-heading"><div><h2>练习记录</h2><p id="practice-log-usage">正在读取日志…</p></div><button type="button" id="practice-log-close">关闭</button></div>',
            '<p id="practice-log-storage" role="status"></p>',
            '<div class="practice-log-settings"><label>输入法名称 <input id="practice-log-method-name" type="text" maxlength="80" autocomplete="off"></label><label>方案备注 <input id="practice-log-method-note" type="text" maxlength="160" autocomplete="off"></label><span>保存后从下一轮开始写入</span></div>',
            '<div class="practice-log-filters"><label>从 <input type="date" id="practice-log-from"></label><label>到 <input type="date" id="practice-log-to"></label><label>类型 <select id="practice-log-mode"><option value="all">全部</option><option value="normal">普通跟打</option><option value="practice">薄弱字专练</option></select></label><label>状态 <select id="practice-log-status"><option value="all">全部</option><option value="completed">已完成</option><option value="interrupted">中断</option><option value="active">进行中</option></select></label><label>包含字 <input id="practice-log-character" type="text" maxlength="4" placeholder="如：好" autocomplete="off"></label><button type="button" id="practice-log-clear-filters">清空筛选</button></div>',
            '<div class="practice-log-actions"><button type="button" id="practice-log-select-visible">选择当前筛选</button><button type="button" id="practice-log-clear-selection">取消选择</button><button type="button" id="practice-log-export-json">导出完整 JSON</button><button type="button" id="practice-log-export-md">导出 AI Markdown</button><button type="button" id="practice-log-delete-filtered" class="practice-log-danger">删除筛选范围</button><button type="button" id="practice-log-refresh">刷新</button></div>',
            '<p id="practice-log-preview" role="status"></p>',
            '<div class="practice-log-table-wrap"><table class="practice-log-table"><thead><tr><th>选择</th><th>开始时间</th><th>类型</th><th>状态</th><th>来源</th><th>目标字数</th><th>有效用时</th><th>按键</th><th>退格</th><th>错误 / 慢字</th><th>完整性</th><th>操作</th></tr></thead><tbody id="practice-log-rows"></tbody></table></div>',
            '<p id="practice-log-empty"></p><p id="practice-log-notice" role="status"></p>',
            '<section id="practice-log-detail" hidden></section>'
         ].join('');
         document.body.appendChild(dialog);
         this.dialog = dialog;
         this.alert = alert;
         document.querySelector('#practice-log-close').onclick = () => this.close();
         document.querySelector('#practice-log-from').onchange = event => { this.filters.from = event.target.value; this.renderList(); };
         document.querySelector('#practice-log-to').onchange = event => { this.filters.to = event.target.value; this.renderList(); };
         document.querySelector('#practice-log-mode').onchange = event => { this.filters.mode = event.target.value; this.renderList(); };
         document.querySelector('#practice-log-status').onchange = event => { this.filters.status = event.target.value; this.renderList(); };
         document.querySelector('#practice-log-character').oninput = event => { this.filters.character = event.target.value.trim(); this.renderList(); };
         document.querySelector('#practice-log-clear-filters').onclick = () => this.clearFilters();
         document.querySelector('#practice-log-select-visible').onclick = () => this.selectVisible();
         document.querySelector('#practice-log-clear-selection').onclick = () => { this.selected.clear(); this.renderList(); };
         document.querySelector('#practice-log-export-json').onclick = () => this.exportSelected('json');
         document.querySelector('#practice-log-export-md').onclick = () => this.exportSelected('markdown');
         document.querySelector('#practice-log-delete-filtered').onclick = () => this.deleteFiltered();
         document.querySelector('#practice-log-refresh').onclick = () => this.refresh();
         document.querySelector('#practice-log-method-name').onchange = event => this.saveInputMethod();
         document.querySelector('#practice-log-method-note').onchange = event => this.saveInputMethod();
         dialog.addEventListener('close', () => this.handleDialogClosed());
         dialog.addEventListener('click', event => {
            if (event.target === dialog) this.close();
         });
      }

      handleDialogClosed() {
         if (this.resumeOnClose && this.engine.isStarted && this.engine.isPaused) {
            const pad = document.querySelector('#pad');
            if (pad) pad.focus();
            this.engine.resume();
         }
         this.resumeOnClose = false;
      }

      async open() {
         if (this.engine.weakness?.dialog?.open) this.engine.weakness.dialog.close();
         const wasRunning = this.pendingOpenWasRunning || Boolean(this.engine.isStarted && !this.engine.isPaused);
         this.pendingOpenWasRunning = false;
         if (!this.dialog.open) this.resumeOnClose = wasRunning;
         if (wasRunning && this.engine.isStarted && !this.engine.isPaused) this.engine.pause();
         const settings = this.logger.getSettings();
         document.querySelector('#practice-log-method-name').value = settings.inputMethodName;
         document.querySelector('#practice-log-method-note').value = settings.inputMethodNote;
         if (!this.dialog.open) this.dialog.showModal();
         document.querySelector('#practice-log-notice').textContent = '';
         await this.refresh();
      }

      async openForCharacter(character) {
         this.filters = { from: '', to: '', mode: 'all', status: 'all', character: character || '' };
         this.selected.clear();
         document.querySelector('#practice-log-from').value = '';
         document.querySelector('#practice-log-to').value = '';
         document.querySelector('#practice-log-mode').value = 'all';
         document.querySelector('#practice-log-status').value = 'all';
         document.querySelector('#practice-log-character').value = this.filters.character;
         this.detailSession = null;
         document.querySelector('#practice-log-detail').hidden = true;
         await this.open();
         document.querySelector('#practice-log-notice').textContent = this.filters.character ? '已筛选包含“' + this.filters.character + '”的练习记录。' : '';
      }

      close() {
         if (!this.dialog.open) return;
         this.dialog.close();
         this.handleDialogClosed();
      }

      clearFilters() {
         this.filters = { from: '', to: '', mode: 'all', status: 'all', character: '' };
         document.querySelector('#practice-log-from').value = '';
         document.querySelector('#practice-log-to').value = '';
         document.querySelector('#practice-log-mode').value = 'all';
         document.querySelector('#practice-log-status').value = 'all';
         document.querySelector('#practice-log-character').value = '';
         this.renderList();
      }

      saveInputMethod() {
         this.logger.saveSettings({
            inputMethodName: document.querySelector('#practice-log-method-name').value,
            inputMethodNote: document.querySelector('#practice-log-method-note').value
         });
         document.querySelector('#practice-log-notice').textContent = '输入法备注已保存，从下一轮开始写入。';
      }

      async refresh() {
         await this.logger.ready;
         const notice = document.querySelector('#practice-log-notice');
         try {
            this.sessions = await this.logger.listSessions();
            const known = new Set(this.sessions.map(session => session.id));
            for (const id of [...this.selected]) if (!known.has(id)) this.selected.delete(id);
            this.renderStorageStatus();
            await this.renderUsage();
            this.renderList();
         } catch (error) {
            notice.textContent = '读取练习记录失败：' + error.message;
         }
      }

      renderStorageStatus() {
         const error = this.logger.storageError || this.logger.lastSaveError;
         const alert = this.alert;
         const storage = document.querySelector('#practice-log-storage');
         if (error) {
            alert.hidden = false;
            alert.textContent = '按键日志未能保存到浏览器，当前记录保留在内存中，请尽快导出。';
            alert.title = error.message || String(error);
            if (storage) {
               storage.textContent = '保存异常：' + (error.message || '浏览器本地存储不可用') + '。当前记录仍保留在内存中，可继续练习并导出。';
               storage.classList.add('practice-log-error');
            }
         } else {
            alert.hidden = true;
            alert.textContent = '';
            alert.title = '';
            if (storage) {
               storage.textContent = '日志保存在当前浏览器；仅记录输入框内可观察的按键、组合与修改事件，网页无法获取的输入法内部过程会标记为未知或不完整。';
               storage.classList.remove('practice-log-error');
            }
         }
      }

      async renderUsage() {
         const usage = await this.logger.getUsage();
         document.querySelector('#practice-log-usage').textContent = '共 ' + usage.sessions + ' 轮 · 约 ' + formatBytes(usage.bytes) + ' · 仅保存在当前浏览器';
      }

      filteredSessions() {
         const { from, to, mode, status, character } = this.filters;
         return this.sessions.filter(session => {
            const date = localDate(session.startedAt);
            if (from && date < from) return false;
            if (to && date > to) return false;
            if (mode !== 'all' && session.mode !== mode) return false;
            if (status !== 'all' && session.status !== status) return false;
            if (character) {
               const target = session.target || '';
               const involved = session.involvedCharacters || '';
               if (!target.includes(character) && !involved.includes(character)) return false;
            }
            return true;
         });
      }

      exportTargets() {
         const filtered = this.filteredSessions();
         if (!this.selected.size) return filtered;
         return this.sessions.filter(session => this.selected.has(session.id));
      }

      renderPreview(filtered) {
         const targets = this.exportTargets();
         const jsonBytes = PracticeLogModel.estimateBytes(targets, 'json');
         const markdownBytes = PracticeLogModel.estimateBytes(targets, 'markdown');
         const preview = document.querySelector('#practice-log-preview');
         if (!targets.length) {
            preview.textContent = '当前范围没有可导出的轮次。';
            return;
         }
         preview.textContent = '筛选到 ' + filtered.length + ' 轮 · 已选 ' + this.selected.size + ' 轮 · 将导出 ' + targets.length + ' 轮（完整 JSON 预计约 ' + formatBytes(jsonBytes) + '，AI Markdown 预计约 ' + formatBytes(markdownBytes) + '）。';
      }

      renderList() {
         const body = document.querySelector('#practice-log-rows');
         body.replaceChildren();
         const filtered = this.filteredSessions();
         for (const session of filtered) {
            const row = document.createElement('tr');
            const selectCell = document.createElement('td');
            const check = document.createElement('input');
            check.type = 'checkbox';
            check.checked = this.selected.has(session.id);
            check.setAttribute('aria-label', '选择练习记录 ' + session.id);
            check.onchange = () => {
               if (check.checked) this.selected.add(session.id);
               else this.selected.delete(session.id);
               this.renderPreview(filtered);
            };
            selectCell.appendChild(check);
            row.appendChild(selectCell);
            const summary = session.summary || {};
            const values = [
               formatDate(session.startedAt),
               MODE_LABELS[session.mode] || session.mode,
               STATUS_LABELS[session.status] || session.status,
               this.sourceLabel(session),
               summary.targetLength ?? session.targetLength ?? 0,
               formatDuration(summary.effectiveDurationMs),
               summary.pressCount ?? 0,
               summary.backspaceCount ?? 0,
               (summary.errorCount ?? 0) + ' / ' + (summary.slowCount ?? 0),
               this.integrityLabel(session.integrity)
            ];
            for (const value of values) {
               const cell = document.createElement('td');
               cell.textContent = String(value);
               row.appendChild(cell);
            }
            const actionCell = document.createElement('td');
            actionCell.className = 'practice-log-row-actions';
            const viewButton = document.createElement('button');
            viewButton.type = 'button'; viewButton.textContent = '查看';
            viewButton.onclick = () => this.viewSession(session.id);
            const deleteButton = document.createElement('button');
            deleteButton.type = 'button'; deleteButton.textContent = '删除'; deleteButton.className = 'practice-log-danger';
            deleteButton.onclick = () => this.deleteOne(session.id);
            actionCell.append(viewButton, deleteButton);
            row.appendChild(actionCell);
            body.appendChild(row);
         }
         document.querySelector('#practice-log-empty').textContent = filtered.length ? '' : (this.sessions.length ? '没有符合当前筛选条件的练习记录。' : '还没有练习记录。完成一次普通跟打或薄弱字专练后，这里会出现逐键轨迹。');
         this.renderPreview(filtered);
      }

      sourceLabel(session) {
         if (session.mode === 'practice') {
            const filter = session.source?.practiceFilter;
            return '薄弱字专练' + (filter && filter !== 'all' ? ' · ' + (PRACTICE_FILTER_LABELS[filter] || filter) : '');
         }
         const name = session.source?.articleName || session.source?.name || session.source?.kind || '普通跟打';
         return name + (session.source?.chapter ? ' · 第 ' + session.source.chapter + ' 段' : '');
      }

      integrityLabel(integrity) {
         if (!integrity) return '—';
         if (integrity.status === 'incomplete') return '不完整（' + (integrity.warnings?.length || 0) + '）';
         if (integrity.status === 'warnings') return '有提示（' + (integrity.warnings?.length || 0) + '）';
         return '完整';
      }

      selectVisible() {
         for (const session of this.filteredSessions()) this.selected.add(session.id);
         this.renderList();
      }

      async viewSession(id) {
         const notice = document.querySelector('#practice-log-notice');
         try {
            const session = await this.logger.getSession(id);
            if (!session) {
               notice.textContent = '找不到这轮记录，可能已被删除。';
               return;
            }
            const analysis = PracticeLogModel.analyzeSession(session);
            this.detailSession = session;
            this.detailAnalysis = analysis;
            this.renderDetail(session, analysis);
            const detail = document.querySelector('#practice-log-detail');
            detail.hidden = false;
            detail.scrollIntoView({ block: 'nearest' });
            notice.textContent = '';
         } catch (error) {
            notice.textContent = '读取轮次详情失败：' + error.message;
         }
      }

      renderDetail(session, analysis) {
         const detail = document.querySelector('#practice-log-detail');
         detail.replaceChildren();
         const heading = document.createElement('div');
         heading.className = 'practice-log-detail-heading';
         const title = document.createElement('h3');
         title.textContent = '轮次详情 · ' + session.id;
         const actions = document.createElement('div');
         const closeDetail = document.createElement('button');
         closeDetail.type = 'button'; closeDetail.textContent = '收起详情';
         closeDetail.onclick = () => { detail.hidden = true; this.detailSession = null; };
         const deleteButton = document.createElement('button');
         deleteButton.type = 'button'; deleteButton.textContent = '删除本轮'; deleteButton.className = 'practice-log-danger';
         deleteButton.onclick = () => this.deleteOne(session.id);
         actions.append(closeDetail, deleteButton);
         heading.append(title, actions);
         detail.appendChild(heading);

         const summary = analysis.summary;
         const meta = document.createElement('dl');
         meta.className = 'practice-log-meta';
         const metaRows = [
            ['类型', MODE_LABELS[session.mode] || session.mode],
            ['状态', (STATUS_LABELS[session.status] || session.status) + (session.endReason ? ' · ' + (END_REASON_LABELS[session.endReason] || session.endReason) : '')],
            ['开始', formatDate(session.startedAt)],
            ['结束', session.endedAt ? formatDate(session.endedAt) : '进行中'],
            ['来源', this.sourceLabel(session)],
            ['输入法', (session.inputMethod?.name || '未注明') + (session.inputMethod?.note ? ' · ' + session.inputMethod.note : '')],
            ['本轮慢字阈值', formatDuration(session.thresholdMs)],
            ['有效用时', formatDuration(summary.effectiveDurationMs)],
            ['目标文字', previewText(session.target || '', 180) || '—']
         ];
         for (const [label, value] of metaRows) {
            const dt = document.createElement('dt'); dt.textContent = label;
            const dd = document.createElement('dd'); dd.textContent = String(value);
            meta.append(dt, dd);
         }
         detail.appendChild(meta);

         const stats = document.createElement('div');
         stats.className = 'practice-log-stats';
         const statRows = [
            ['目标字数', summary.targetLength],
            ['已上屏位置', summary.committedCharacters],
            ['逐字关联', summary.associationCount],
            ['错误', summary.errorCount],
            ['慢字', summary.slowCount],
            ['按键（keydown）', summary.pressCount],
            ['长按重复', summary.repeatCount ?? 0],
            ['退格', summary.backspaceCount],
            ['空格 / 数字键', (summary.spaceCount ?? 0) + ' / ' + (summary.digitKeyCount ?? 0)],
            ['关联不确定组', summary.uncertainGroupCount],
            ['粘贴 / 拖入', summary.pasteCount + ' / ' + summary.dropCount]
         ];
         for (const [label, value] of statRows) {
            const card = document.createElement('div'); card.className = 'practice-log-stat';
            const strong = document.createElement('strong'); strong.textContent = String(value);
            const span = document.createElement('span'); span.textContent = label;
            card.append(strong, span); stats.appendChild(card);
         }
         detail.appendChild(stats);

         const integrityBox = document.createElement('div');
         integrityBox.className = 'practice-log-integrity ' + (analysis.integrity.status === 'incomplete' ? 'is-incomplete' : analysis.integrity.status === 'warnings' ? 'is-warning' : '');
         const integrityTitle = document.createElement('strong');
         integrityTitle.textContent = '数据完整性：' + (analysis.integrity.status === 'incomplete' ? '不完整' : analysis.integrity.status === 'warnings' ? '有提示' : '完整');
         integrityBox.appendChild(integrityTitle);
         if (analysis.integrity.warnings.length) {
            const list = document.createElement('ul');
            for (const warning of analysis.integrity.warnings) {
               const item = document.createElement('li'); item.textContent = warning; list.appendChild(item);
            }
            integrityBox.appendChild(list);
         }
         detail.appendChild(integrityBox);

         const rhythm = document.createElement('section');
         rhythm.className = 'practice-log-rhythm';
         const rhythmTitle = document.createElement('h4');
         rhythmTitle.textContent = '节奏统计';
         rhythm.appendChild(rhythmTitle);
         const phaseGrid = document.createElement('div');
         phaseGrid.className = 'practice-log-stats';
         const timing = analysis.timing;
         const phaseItems = [
            ['上次上屏 → 首键', timing.previousCommitToFirstKey],
            ['编码键间间隔', timing.encodingIntervals],
            ['最后键 → 上屏', timing.lastKeyToCommit],
            ['可观察按住时长', timing.holdDurations]
         ];
         for (const [label, stats] of phaseItems) {
            const card = document.createElement('div');
            card.className = 'practice-log-stat';
            const strong = document.createElement('strong');
            strong.textContent = stats.count ? formatDuration(stats.median) : '—';
            const span = document.createElement('span');
            span.textContent = label + ' · ' + stats.count + ' 次' + (stats.count ? ' · P90 ' + formatDuration(stats.p90) : '');
            card.append(strong, span);
            phaseGrid.appendChild(card);
         }
         rhythm.appendChild(phaseGrid);
         const histogram = document.createElement('p');
         histogram.className = 'practice-log-rhythm-line';
         histogram.textContent = '键间间隔分布：' + timing.keyIntervalHistogram.map(item => item.label + ' × ' + item.count).join('；');
         rhythm.appendChild(histogram);
         const pairs = document.createElement('p');
         pairs.className = 'practice-log-rhythm-line';
         pairs.textContent = '常见相邻按键组合：' + (timing.commonKeyPairs.length
            ? timing.commonKeyPairs.slice(0, 10).map(item => item.pair + ' × ' + item.count).join('，')
            : '暂无');
         rhythm.appendChild(pairs);
         if (timing.longPauses.length) {
            const pauseTitle = document.createElement('h5');
            pauseTitle.textContent = '较长停顿（≥ 1.5 秒，共 ' + timing.longPauseCount + ' 条）';
            rhythm.appendChild(pauseTitle);
            const pauseList = document.createElement('ul');
            pauseList.className = 'practice-log-pause-list';
            for (const pause of timing.longPauses.slice(0, 8)) {
               const item = document.createElement('li');
               let where = PAUSE_KIND_LABELS[pause.kind] || pause.kind;
               if (pause.fromSeq != null) {
                  where += ' · ' + (pause.fromKey || '未知') + ' → ' + (pause.toKey || '未知') +
                     '（seq ' + pause.fromSeq + ' → ' + pause.toSeq + '）';
               } else if (pause.commitSeq != null) {
                  where += ' · 上屏事件 seq ' + pause.commitSeq +
                     (pause.positionNumber ? ' · 第 ' + pause.positionNumber + ' 字' : '');
               }
               item.textContent = where + ' · ' + formatDuration(pause.ms);
               pauseList.appendChild(item);
            }
            rhythm.appendChild(pauseList);
            if (timing.longPauseCount > Math.min(timing.longPauses.length, 8)) {
               const note = document.createElement('p');
               note.className = 'practice-log-rhythm-line';
               note.textContent = '界面仅展示最长的 8 条停顿；完整样本请导出完整 JSON。';
               rhythm.appendChild(note);
            }
         } else {
            const noPause = document.createElement('p');
            noPause.className = 'practice-log-rhythm-line';
            noPause.textContent = '没有达到 1.5 秒的停顿样本。';
            rhythm.appendChild(noPause);
         }
         detail.appendChild(rhythm);

         const historyTitle = document.createElement('h4');
         historyTitle.textContent = '逐字关联与修改过程';
         detail.appendChild(historyTitle);
         const historyWrap = document.createElement('div');
         historyWrap.className = 'practice-log-history';
         const historyLimit = 400;
         const history = analysis.characterHistory.slice(0, historyLimit);
         if (!history.length) {
            const empty = document.createElement('p');
            empty.textContent = '本轮还没有可关联的上屏汉字（可能只发生粘贴、拒绝输入或尚未上屏）。';
            historyWrap.appendChild(empty);
         }
         for (const position of history) {
            const card = document.createElement('article');
            card.className = 'practice-log-char-card';
            const cardTitle = document.createElement('h5');
            cardTitle.textContent = '第 ' + position.positionNumber + ' 字（position ' + position.position + '） · 目标“' + position.expected + '”';
            card.appendChild(cardTitle);
            for (const attempt of position.attempts) {
               const line = document.createElement('div');
               line.className = 'practice-log-attempt' + (attempt.error ? ' is-error' : '') + (attempt.uncertain ? ' is-uncertain' : '');
               const state = attempt.firstAttempt ? (attempt.correct ? '首次正确' : '首次误打') : (attempt.correct ? '改正' : '再次误打');
               const parts = [
                  state + ' → 实际上屏“' + attempt.actual + '”',
                  '上屏事件 seq ' + attempt.commitSeq,
                  attempt.elapsedMs !== null ? '有效耗时 ' + formatDuration(attempt.elapsedMs) : '无单字有效耗时'
               ];
               if (attempt.batch) parts.push('同组多字上屏（共享按键，不拆分到单字）');
               if (attempt.slow) parts.push('慢字');
               if (attempt.uncertain) parts.push('关联不确定：' + (attempt.uncertaintyReasons.map(reason => UNCERTAINTY_LABELS[reason] || reason).join('、') || '输入法事件不完整'));
               const text = document.createElement('p');
               text.textContent = parts.join(' · ');
               line.appendChild(text);
               const keys = document.createElement('p');
               keys.className = 'practice-log-key-sequence';
               keys.textContent = '按键序列：' + this.keySequenceText(attempt.keys, attempt.lastKeyToCommitMs);
               line.appendChild(keys);
               const timings = document.createElement('p');
               timings.className = 'practice-log-timing-line';
               timings.textContent = '上次上屏到首键：' + (Number.isFinite(attempt.previousCommitToFirstKeyMs) ? formatDuration(attempt.previousCommitToFirstKeyMs) : '无有效边界') +
                  '；最后按键到上屏等待：' + (Number.isFinite(attempt.lastKeyToCommitMs) ? formatDuration(attempt.lastKeyToCommitMs) : '无有效边界');
               line.appendChild(timings);
               if (attempt.timingOmittedReasons.length) {
                  const omitted = document.createElement('p');
                  omitted.className = 'practice-log-omitted';
                  omitted.textContent = '未生成部分耗时的原因：' + attempt.timingOmittedReasons.map(reason => TIMING_OMIT_LABELS[reason] || reason).join('、');
                  line.appendChild(omitted);
               }
               card.appendChild(line);
            }
            historyWrap.appendChild(card);
         }
         if (analysis.characterHistory.length > historyLimit) {
            const note = document.createElement('p');
            note.textContent = '界面仅展示前 ' + historyLimit + ' 个目标位置；完整逐字关联请导出 JSON。';
            historyWrap.appendChild(note);
         }
         detail.appendChild(historyWrap);

         const rawDetails = document.createElement('details');
         rawDetails.className = 'practice-log-raw';
         const rawSummary = document.createElement('summary');
         rawSummary.textContent = '原始事件轨迹（' + session.events.length + ' 条，含按键、组合、修改与生命周期）';
         rawDetails.appendChild(rawSummary);
         const rawList = document.createElement('ol');
         rawList.className = 'practice-log-raw-list';
         const rawLimit = 1500;
         for (const event of session.events.slice(0, rawLimit)) {
            const item = document.createElement('li');
            const head = document.createElement('span'); head.className = 'practice-log-raw-head';
            head.textContent = '#' + event.seq + ' · +' + Math.round(event.atMs) + 'ms · ' + event.type;
            const desc = document.createElement('span'); desc.className = 'practice-log-raw-desc';
            desc.textContent = this.describeEvent(event);
            item.append(head, desc);
            rawList.appendChild(item);
         }
         rawDetails.appendChild(rawList);
         if (session.events.length > rawLimit) {
            const note = document.createElement('p');
            note.textContent = '界面仅展示前 ' + rawLimit + ' 条事件；完整原始事件请导出 JSON。';
            rawDetails.appendChild(note);
         }
         detail.appendChild(rawDetails);
      }

      keySequenceText(keys, lastKeyToCommitMs) {
         if (!keys || !keys.length) return '未观察到按键（关联不确定）';
         const parts = keys.map((key, index) => {
            const label = key.label + (key.repeat ? '（长按）' : '');
            const interval = index && Number.isFinite(key.intervalFromPrevMs) ? '，+' + Math.round(key.intervalFromPrevMs) + 'ms' : '';
            return label + ' [seq ' + key.seq + interval + ']';
         });
         if (Number.isFinite(lastKeyToCommitMs)) parts.push('上屏等待 +' + Math.round(lastKeyToCommitMs) + 'ms');
         return parts.join(' → ');
      }

      describeEvent(event) {
         const sel = '选区 ' + selectionText(event.selection);
         if (event.type === 'keydown' || event.type === 'keyup') {
            const info = PracticeLogModel.describeKey(event);
            const parts = [info.label, 'key=' + JSON.stringify(event.key ?? ''), 'code=' + JSON.stringify(event.code ?? '')];
            const mods = [];
            if (event.modifiers?.shift) mods.push('Shift');
            if (event.modifiers?.ctrl) mods.push('Ctrl');
            if (event.modifiers?.alt) mods.push('Alt');
            if (event.modifiers?.meta) mods.push('Meta');
            if (mods.length) parts.push('组合键 ' + mods.join('+'));
            if (event.repeat) parts.push('长按重复');
            if (event.composing) parts.push('组合中');
            if (event.matchedKeydownSeq != null) parts.push('匹配 keydown #' + event.matchedKeydownSeq);
            if (Number.isFinite(event.holdMs)) parts.push('按住 ' + Math.round(event.holdMs) + 'ms');
            if (event.orphan) parts.push('孤立松键');
            parts.push(sel);
            return parts.join(' · ');
         }
         if (event.type === 'beforeinput' || event.type === 'input') {
            const parts = [event.inputType || event.type];
            if (event.change) parts.push('修改 -' + JSON.stringify(event.change.removed) + ' +' + JSON.stringify(event.change.inserted));
            if (event.pasted) parts.push('粘贴输入');
            if (event.dropped) parts.push('拖入输入');
            if (event.isComposing) parts.push('组合中');
            if (event.excludedKeySeqs?.length) parts.push('排除按键 seq ' + event.excludedKeySeqs.join(','));
            parts.push(sel);
            return parts.join(' · ');
         }
         if (event.type === 'compositionstart' || event.type === 'compositionupdate' || event.type === 'compositionend') {
            return '组合文本 ' + JSON.stringify(event.data ?? '') + ' · ' + sel;
         }
         if (event.type === 'select') return sel;
         if (event.type === 'paste' || event.type === 'drop') {
            return (event.type === 'paste' ? '粘贴' : '拖入') + '文本 ' + JSON.stringify(previewText(event.data || '', 200)) +
               (event.excludedKeySeqs?.length ? ' · 排除按键 seq ' + event.excludedKeySeqs.join(',') : '') + ' · ' + sel;
         }
         if (event.type === 'pause' || event.type === 'resume') return '原因：' + (event.reason || event.type);
         if (event.type === 'rejection') return '拒绝原因：' + (event.reason || '未知') + (event.changedCount != null ? ' · 变更字数 ' + event.changedCount : '') + ' · 已恢复到 ' + JSON.stringify(previewText(event.revertedTo || '', 80));
         if (event.type === 'commit') {
            const pos = (event.positions || []).map(value => (value + 1) + '（position ' + value + '）').join('、');
            const keys = (event.keySeqs || []).join(',') || '无';
            return '组 ' + event.groupId + ' · 目标位置 ' + pos + ' · “' + (event.expected || '') + '” → “' + (event.actual || '') + '”' +
               ' · 按键 seq ' + keys +
               (event.previousCommitToFirstKeyMs != null ? ' · 上次上屏到首键 ' + formatDuration(event.previousCommitToFirstKeyMs) : '') +
               (event.lastKeyToCommitMs != null ? ' · 最后键到上屏 ' + formatDuration(event.lastKeyToCommitMs) : '') +
               (event.uncertain ? ' · 关联不确定（' + (event.uncertaintyReasons || []).map(reason => UNCERTAINTY_LABELS[reason] || reason).join('、') + '）' : '');
         }
         if (event.type === 'end') return '状态 ' + (STATUS_LABELS[event.status] || event.status) + ' · 原因 ' + (END_REASON_LABELS[event.reason] || event.reason) + (event.recovered ? ' · 刷新恢复' : '');
         return '';
      }

      async exportSelected(format) {
         const notice = document.querySelector('#practice-log-notice');
         const targets = this.exportTargets();
         if (!targets.length) {
            notice.textContent = '没有可导出的练习记录。';
            return;
         }
         try {
            const data = await this.logger.exportData(targets.map(session => session.id), format);
            const blob = new Blob([data.text], { type: format === 'markdown' ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url; link.download = data.filename;
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            notice.textContent = '已导出 ' + data.sessionCount + ' 轮，文件大小 ' + formatBytes(data.bytes) + '（' + data.filename + '）。';
         } catch (error) {
            notice.textContent = '导出失败：' + error.message;
         }
      }

      async deleteOne(id) {
         if (!confirm('删除这轮练习记录？此操作不可恢复。')) return;
         const notice = document.querySelector('#practice-log-notice');
         const success = await this.logger.deleteSessions([id]);
         this.selected.delete(id);
         if (this.detailSession?.id === id) {
            this.detailSession = null;
            document.querySelector('#practice-log-detail').hidden = true;
         }
         await this.refresh();
         notice.textContent = success ? '已删除这轮练习记录。' : '已从当前内存移除，但浏览器存储删除失败。';
      }

      async deleteFiltered() {
         const filtered = this.filteredSessions();
         if (!filtered.length) {
            document.querySelector('#practice-log-notice').textContent = '当前筛选范围没有记录可删除。';
            return;
         }
         if (!confirm('删除筛选范围内的 ' + filtered.length + ' 轮练习记录？此操作不可恢复。')) return;
         const ids = filtered.map(session => session.id);
         const success = await this.logger.deleteSessions(ids);
         for (const id of ids) this.selected.delete(id);
         if (this.detailSession && ids.includes(this.detailSession.id)) {
            this.detailSession = null;
            document.querySelector('#practice-log-detail').hidden = true;
         }
         await this.refresh();
         document.querySelector('#practice-log-notice').textContent = success ? '已删除筛选范围内的 ' + ids.length + ' 轮记录。' : '已从当前内存移除，但浏览器存储删除失败。';
      }
   }

   return PracticeLogView;
});
