(function (factory) {
   if (typeof define === 'function' && define.amd) define([], factory);
   else if (typeof module === 'object' && module.exports) module.exports = factory();
})(function () {
   const EXPORT_FORMAT = 'typepad-practice-keylog';
   const EXPORT_VERSION = 1;
   const LONG_PAUSE_MS = 1500;
   const UNKNOWN_KEY_VALUES = new Set(['', 'Process', 'Unidentified', 'Dead']);
   const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph', 'Fn', 'OS', 'Super']);
   const PAUSE_KIND_LABELS = {
      'commit-to-first-key': '上次上屏到首键',
      'encoding-interval': '编码键间间隔',
      'selection-wait': '选字／上屏等待'
   };
   const FIELD_DESCRIPTIONS = {
      format: '固定为 typepad-practice-keylog，用于识别练习按键日志导出文件。',
      version: '导出格式版本；当前为 1。',
      exportedAt: '导出时间（ISO 8601，UTC）。',
      generator: '生成该导出文件的模块名称。',
      inputMethod: '导出时的输入法名称与方案备注；每轮也会保存开始时的快照。',
      fieldDescriptions: '本字段说明。',
      selection: '本次导出的轮次数量、轮次 ID 和实际开始时间范围。',
      summary: '所选轮次的整体统计摘要；所有耗时单位均为毫秒。',
      'summary.weakCharacters': '跨轮汇总的薄弱字；Markdown 仅展示前 20 个。',
      'summary.notableGroupCount': '达到错误、慢字、关联不确定或较长等待条件的上屏组总数；summary.notableGroups 最多保留前 50 条。',
      'summary.notableGroups': '按优先级排序的最多 50 个典型片段；完整原始事件见 sessions[].events。',
      'summary.totals': '跨轮汇总的计数，包括按键、退格、空格、数字、粘贴、拖入、错误、慢字与完整性计数。',
      'summary.timing': '跨轮汇总的节奏统计；耗时单位毫秒，长停顿阈值为 1500ms。',
      'summary.timing.longPauseCount': '达到 1500ms 的停顿总数；longPauses 最多保留最长的 50 条。',
      'summary.timing.longPauses': '最长的最多 50 个停顿样本；完整原始事件见 sessions[].events。',
      sessions: '所选轮次的完整记录，包含原始事件、逐字关联、修改过程与完整性标记。',
      'session.id': '轮次唯一标识。',
      'session.mode': 'normal 为普通跟打，practice 为薄弱字专练。',
      'session.status': 'completed 已完成，interrupted 中断，active 进行中。',
      'session.endReason': '结束原因，例如 completed、restart、chapter-change、practice-exit、page-refresh。',
      'session.startedAt': '本轮首次按键的实际时间（ISO 8601，UTC）。',
      'session.endedAt': '本轮结束的实际时间（ISO 8601，UTC）；进行中为 null。',
      'session.lastActivityAt': '最近一次增量写入的实际时间（ISO 8601，UTC）。',
      'session.target': '本轮要求输入的目标文字。',
      'session.targetLength': '目标文字的 Unicode 码点数。',
      'session.source': '文章、单字、自定义文本或薄弱字专练的来源信息。',
      'session.thresholdMs': '本轮开始时固定的慢字阈值（毫秒）。',
      'session.inputMethod': '本轮开始时保存的输入法名称与方案备注快照。',
      'session.environment': '创建本轮时的浏览器 User-Agent、平台、语言、时区和视口。',
      'session.involvedCharacters': '本轮上屏关联中出现过的目标字与实际字，用于快速检索。',
      'session.summary': '本轮统计摘要，字段含义见整体 summary。',
      'session.integrity': '本轮完整性标记和警告。',
      'session.commitGroups': '按上屏事件汇总的输入组，多字上屏共享同一组。',
      'session.analysis': '本轮派生分析，包括 summary、timing、integrity 和 commitGroups。',
      'session.analysis.timing': '本轮派生节奏统计，包含三类耗时、按住时长、间隔分布、长停顿、常见按键组合和选字线索。',
      'session.events': '按 seq 严格递增保存的原始事件；atMs 是相对本轮首次按键起点的单调时钟毫秒值。',
      'session.associations': '由原始事件派生的逐字关联；一次上屏多个字时作为同一组展示，不强行拆分编码。',
      'session.characterHistory': '按目标位置汇总的修改过程，保留同一位置的首次输入与后续改正。',
      'event.seq': '本轮内从 0 开始的事件序号；Markdown 分析引用时使用该序号。',
      'event.atMs': '相对本轮起点的单调时钟时间，不受系统时间调整影响。',
      'event.type': 'keydown、keyup、beforeinput、input、compositionstart、compositionupdate、compositionend、select、paste、drop、pause、resume、rejection、commit、end。',
      'event.key': '浏览器 KeyboardEvent.key 原始值；Process、Unidentified、Dead 等不当作已知字符键。',
      'event.code': '浏览器 KeyboardEvent.code 物理键位原始值；与 key 分开保存。',
      'event.keyKnown': 'key 是否是可识别的字符/功能键值；未知时不伪造。',
      'event.codeKnown': 'code 是否是可识别的物理键位；未知时不伪造。',
      'event.modifiers': 'Shift/Ctrl/Alt/Meta 组合键状态。',
      'event.repeat': '是否为操作系统长按产生的重复 keydown；按键次数只按 keydown 统计。',
      'event.composing': '按键发生时输入法是否处于组合输入状态。',
      'event.holdMs': '同一按键首次 keydown 到 keyup 的可观察按住时长；跨暂停、缺失或无法配对时为 null。',
      'event.timingEpoch': '计时边界编号；暂停、粘贴、拖入或拒绝输入后递增，不同编号之间的间隔不参与节奏统计。',
      'event.inputType': '浏览器 InputEvent.inputType，例如 insertText、insertFromComposition、deleteContentBackward、insertFromPaste、insertFromDrop。',
      'event.data': '输入、组合、粘贴或拖入事件携带的文字数据。',
      'event.pasted': '该 input 是否来自粘贴。',
      'event.dropped': '该 input 是否来自拖入。',
      'event.excludedKeySeqs': '因粘贴或拖入而从击键节奏统计中排除的 keydown 事件序号。',
      'event.reason': '暂停、恢复、拒绝或结束事件的原因代码。',
      'event.selection': '输入框选区起止位置（以 Unicode 码点计）与方向。',
      'event.change': '文本修改的最小变化区间（以 Unicode 码点计）及删除/插入的文字。',
      'event.keySeqs': '本次上屏组关联的 keydown 事件序号；多字上屏时整组共享，不拆分到单字。',
      'event.uncertain': '关联是否不确定；多字上屏、未观察到按键、未知键或缺失上屏上下文时会标记。',
      'analysis.timing': '分别统计上次上屏到首键、编码键间间隔、最后按键到上屏等待和可观察按住时长；暂停/失焦/粘贴会打断计时边界。',
      'analysis.integrity': '完整性标记：序号缺口、缺失松键、孤立松键、未知键、重复组合事件、粘贴/拖入和拒绝输入等。',
      'targetPosition': '目标文字中的位置使用 0 基 position；界面同时显示第 N 字（position + 1）。',
   };

   function clone(value) {
      return value == null ? value : JSON.parse(JSON.stringify(value));
   }

   function isKnownKey(key) {
      return typeof key === 'string' && !UNKNOWN_KEY_VALUES.has(key);
   }

   function isKnownCode(code) {
      return typeof code === 'string' && !UNKNOWN_KEY_VALUES.has(code) && code !== 'Unidentified' && code !== 'Process' && code !== 'Dead';
   }

   function keyIsKnown(event) {
      return typeof event?.keyKnown === 'boolean' ? event.keyKnown : isKnownKey(event?.key);
   }

   function codeIsKnown(event) {
      return typeof event?.codeKnown === 'boolean' ? event.codeKnown : isKnownCode(event?.code);
   }

   function describeKey(event) {
      const keyKnown = keyIsKnown(event || {});
      const codeKnown = codeIsKnown(event || {});
      const key = event?.key ?? '';
      const code = event?.code ?? '';
      const keyLabel = key === ' ' ? 'Space' : key;
      let label = '未知';
      if (keyKnown && codeKnown) label = keyLabel || code;
      else if (!keyKnown && codeKnown) label = code;
      else if (keyKnown) label = keyLabel;
      return {
         label,
         key,
         code,
         keyKnown,
         codeKnown,
         raw: 'key=' + JSON.stringify(key) + ' / code=' + JSON.stringify(code)
      };
   }

   function isModifierEvent(event) {
      const key = event?.key || '';
      const code = event?.code || '';
      return MODIFIER_KEYS.has(key) || /^(Shift|Control|Alt|Meta|CapsLock)/.test(code);
   }

   function isPasteShortcut(event) {
      if (!event || event.type !== 'keydown') return false;
      const modifiers = event.modifiers || {};
      const key = String(event.key || '').toLowerCase();
      return (Boolean(modifiers.ctrl) || Boolean(modifiers.meta)) && key === 'v';
   }

   function utf8Length(text) {
      const value = String(text ?? '');
      if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(value).length;
      return unescape(encodeURIComponent(value)).length;
   }

   function roundMs(value) {
      return Math.round(Number(value || 0) * 10) / 10;
   }

   function computeChange(before, after) {
      const left = Array.from(String(before ?? ''));
      const right = Array.from(String(after ?? ''));
      let start = 0;
      while (start < left.length && start < right.length && left[start] === right[start]) start++;
      let leftEnd = left.length;
      let rightEnd = right.length;
      while (leftEnd > start && rightEnd > start && left[leftEnd - 1] === right[rightEnd - 1]) {
         leftEnd--;
         rightEnd--;
      }
      const removed = left.slice(start, leftEnd).join('');
      const inserted = right.slice(start, rightEnd).join('');
      return {
         start,
         endBefore: leftEnd,
         endAfter: rightEnd,
         removed,
         inserted,
         beforeLength: left.length,
         afterLength: right.length,
         changed: removed.length > 0 || inserted.length > 0
      };
   }

   function createSession(options = {}) {
      const startedAt = options.startedAt || new Date().toISOString();
      const target = String(options.target ?? '');
      return {
         version: 1,
         id: options.id,
         owner: options.owner || '',
         mode: options.mode === 'practice' ? 'practice' : 'normal',
         status: 'active',
         endReason: null,
         startedAt,
         endedAt: null,
         lastActivityAt: startedAt,
         target,
         targetLength: Array.from(target).length,
         source: clone(options.source || {}),
         thresholdMs: Number.isFinite(options.thresholdMs) ? options.thresholdMs : 1500,
         inputMethod: clone(options.inputMethod || { name: '豆包输入法·五笔', note: '五笔方案未注明，可按实际方案修改' }),
         environment: clone(options.environment || {}),
         events: [],
         eventCount: 0,
         lastSeq: -1,
         lastEventAtMs: 0,
         eventBytes: 0,
         sizeBytes: 0,
         involvedCharacters: '',
         summary: null,
         integrity: null
      };
   }

   function stripSessionForMeta(session) {
      const {
         events,
         associations,
         characterHistory,
         analysis,
         commitGroups,
         ...rest
      } = session || {};
      return clone(rest);
   }

   function sortedEvents(log) {
      const events = Array.isArray(log?.events) ? [...log.events] : [];
      return events.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
   }

   function rhythmExcludedSeqs(events) {
      const excluded = new Set();
      for (const event of events) {
         for (const seq of event.excludedKeySeqs || []) excluded.add(seq);
         if (event.type === 'keydown' && (event.excludedFromRhythm || isPasteShortcut(event))) excluded.add(event.seq);
      }
      return excluded;
   }

   function computeEffectiveDurationMs(events) {
      let active = 0;
      let last = 0;
      let paused = false;
      for (const event of events) {
         const at = Number.isFinite(event.atMs) ? event.atMs : last;
         if (event.type === 'pause') {
            if (!paused) {
               active += Math.max(0, at - last);
               paused = true;
            }
         } else if (event.type === 'resume') {
            if (paused) {
               paused = false;
               last = at;
            }
         } else if (event.type === 'end') {
            if (!paused && at > last) active += at - last;
            break;
         } else if (!paused) {
            if (at > last) {
               active += at - last;
               last = at;
            }
         }
      }
      return roundMs(active);
   }

   function computeIntegrity(log, events, commits, summary) {
      const bySeq = new Map(events.map(event => [event.seq, event]));
      const keydowns = events.filter(event => event.type === 'keydown');
      const keyups = events.filter(event => event.type === 'keyup');
      const matchedKeydownSeqs = new Set();
      for (const keyup of keyups) {
         if (Number.isInteger(keyup.matchedKeydownSeq) && bySeq.has(keyup.matchedKeydownSeq)) matchedKeydownSeqs.add(keyup.matchedKeydownSeq);
      }
      const missingKeyups = keydowns
         .filter(event => !event.repeat && !matchedKeydownSeqs.has(event.seq))
         .map(event => ({ seq: event.seq, key: event.key ?? '', code: event.code ?? '', label: describeKey(event).label }));
      const orphanKeyups = keyups
         .filter(event => !Number.isInteger(event.matchedKeydownSeq) || !bySeq.has(event.matchedKeydownSeq))
         .map(event => ({ seq: event.seq, key: event.key ?? '', code: event.code ?? '', label: describeKey(event).label }));
      const unknownKeyEvents = [...keydowns, ...keyups]
         .filter(event => !keyIsKnown(event) && !codeIsKnown(event))
         .map(event => ({ seq: event.seq, type: event.type, key: event.key ?? '', code: event.code ?? '' }));
      const sequenceGaps = [];
      let expectedSeq = 0;
      for (const event of events) {
         if (event.seq !== expectedSeq) {
            sequenceGaps.push({ expected: expectedSeq, found: event.seq });
            expectedSeq = event.seq + 1;
         } else {
            expectedSeq++;
         }
      }
      let composing = false;
      const duplicateCompositionStarts = [];
      const duplicateCompositionEnds = [];
      for (const event of events) {
         if (event.type === 'compositionstart') {
            if (composing) duplicateCompositionStarts.push(event.seq);
            composing = true;
         } else if (event.type === 'compositionend') {
            if (!composing) duplicateCompositionEnds.push(event.seq);
            composing = false;
         }
      }
      const pasted = summary.pasteCount > 0 || summary.pastedInputCount > 0;
      const dropped = summary.dropCount > 0 || summary.droppedInputCount > 0;
      const warnings = [];
      if (sequenceGaps.length) warnings.push('事件序号存在缺口，可能有事件未保存');
      if (missingKeyups.length) warnings.push('有按键未观察到 keyup，无法计算按住时长');
      if (orphanKeyups.length) warnings.push('有 keyup 缺少对应 keydown');
      if (unknownKeyEvents.length) warnings.push('存在 key 与 code 都无法识别的按键');
      if (duplicateCompositionStarts.length) warnings.push('出现重复 compositionstart');
      if (duplicateCompositionEnds.length) warnings.push('出现重复或孤立的 compositionend');
      if (composing) warnings.push('本轮结束时输入法组合尚未结束');
      if (pasted) warnings.push('包含粘贴操作，已从击键节奏统计中排除');
      if (dropped) warnings.push('包含拖入文字操作，已从击键节奏统计中排除');
      if (summary.rejectionCount) warnings.push('包含被拒绝的专练输入');
      if (summary.uncertainGroupCount) warnings.push('有 ' + summary.uncertainGroupCount + ' 个上屏组关联不确定');
      if (log.status === 'active') warnings.push('本轮仍在进行中');
      const incomplete = sequenceGaps.length > 0 || missingKeyups.length > 0 || orphanKeyups.length > 0 ||
         duplicateCompositionStarts.length > 0 || duplicateCompositionEnds.length > 0 || (composing && log.status !== 'active');
      return {
         status: incomplete ? 'incomplete' : warnings.length ? 'warnings' : 'ok',
         sequenceComplete: sequenceGaps.length === 0,
         sequenceGaps,
         missingKeyups,
         orphanKeyups,
         unknownKeyEvents,
         duplicateCompositionStarts,
         duplicateCompositionEnds,
         compositionStateAtEnd: composing,
         pasted,
         dropped,
         rejectionCount: summary.rejectionCount,
         uncertainCommitGroupCount: summary.uncertainGroupCount,
         pageRefreshRecovered: Boolean(log.integrity?.pageRefresh || log.recovered),
         activeAtExport: log.status === 'active',
         warnings
      };
   }

   function summarizeSession(log) {
      const events = sortedEvents(log);
      const excluded = rhythmExcludedSeqs(events);
      const keydowns = events.filter(event => event.type === 'keydown');
      const rhythmKeydowns = keydowns.filter(event => !excluded.has(event.seq));
      const commits = events.filter(event => event.type === 'commit');
      const associations = commits.flatMap(commit => Array.isArray(commit.characters) ? commit.characters : []);
      const involved = [];
      const involvedSet = new Set();
      for (const commit of commits) {
         for (const character of commit.characters || []) {
            for (const value of [character.expected, character.actual]) {
               if (value && !involvedSet.has(value)) {
                  involvedSet.add(value);
                  involved.push(value);
               }
            }
         }
      }
      const summary = {
         mode: log.mode,
         status: log.status,
         targetLength: Array.from(log.target || '').length,
         committedCharacters: new Set(associations.map(item => item.position)).size,
         associationCount: associations.length,
         firstAttemptCount: associations.filter(item => item.firstAttempt).length,
         firstAttemptCorrectCount: associations.filter(item => item.firstAttempt && item.correct).length,
         errorCount: associations.filter(item => item.error).length,
         slowCount: associations.filter(item => item.elapsedMs !== null && item.elapsedMs !== undefined && item.elapsedMs > (item.threshold ?? log.thresholdMs)).length,
         rawKeydownCount: keydowns.length,
         pressCount: rhythmKeydowns.length,
         repeatCount: rhythmKeydowns.filter(item => item.repeat).length,
         backspaceCount: rhythmKeydowns.filter(item => item.key === 'Backspace' || item.code === 'Backspace').length,
         spaceCount: rhythmKeydowns.filter(item => item.key === ' ' || item.code === 'Space').length,
         digitKeyCount: rhythmKeydowns.filter(item => /^[0-9]$/.test(item.key || '') || /^(?:Digit|Numpad)[0-9]$/.test(item.code || '')).length,
         selectionClueCount: rhythmKeydowns.filter(item => item.key === ' ' || item.code === 'Space' || /^[0-9]$/.test(item.key || '') || /^(?:Digit|Numpad)[0-9]$/.test(item.code || '')).length,
         uncertainGroupCount: commits.filter(item => item.uncertain).length,
         pasteCount: events.filter(event => event.type === 'paste').length,
         dropCount: events.filter(event => event.type === 'drop').length,
         pastedInputCount: events.filter(event => event.type === 'input' && /insertFromPaste/i.test(event.inputType || '')).length,
         droppedInputCount: events.filter(event => event.type === 'input' && /insertFromDrop/i.test(event.inputType || '')).length,
         rejectionCount: events.filter(event => event.type === 'rejection').length,
         pauseCount: events.filter(event => event.type === 'pause').length,
         resumeCount: events.filter(event => event.type === 'resume').length,
         effectiveDurationMs: computeEffectiveDurationMs(events),
         eventCount: events.length,
         lastEventAtMs: events.length ? events[events.length - 1].atMs : 0
      };
      return { summary, involvedCharacters: involved.join(''), integrity: computeIntegrity(log, events, commits, summary) };
   }

   function numericStats(values) {
      const list = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
      if (!list.length) return { count: 0, min: null, median: null, p90: null, max: null, mean: null };
      const at = ratio => list[Math.min(list.length - 1, Math.max(0, Math.ceil(list.length * ratio) - 1))];
      const sum = list.reduce((total, value) => total + value, 0);
      const middle = Math.floor(list.length / 2);
      const median = list.length % 2 ? list[middle] : (list[middle - 1] + list[middle]) / 2;
      return {
         count: list.length,
         min: roundMs(list[0]),
         median: roundMs(median),
         p90: roundMs(at(0.9)),
         max: roundMs(list[list.length - 1]),
         mean: roundMs(sum / list.length)
      };
   }

   function intervalHistogram(values) {
      const buckets = [
         { label: '<100ms', min: 0, max: 100, count: 0 },
         { label: '100–199ms', min: 100, max: 200, count: 0 },
         { label: '200–399ms', min: 200, max: 400, count: 0 },
         { label: '400–799ms', min: 400, max: 800, count: 0 },
         { label: '800–1499ms', min: 800, max: 1500, count: 0 },
         { label: '≥1500ms', min: 1500, max: Infinity, count: 0 }
      ];
      for (const value of values) {
         const bucket = buckets.find(item => value >= item.min && value < item.max);
         if (bucket) bucket.count++;
      }
      return buckets.map(({ label, min, max, count }) => ({ label, min, max: max === Infinity ? null : max, count }));
   }

   function buildAssociations(log, events, commits) {
      const bySeq = new Map(events.map(event => [event.seq, event]));
      const associations = [];
      const commitGroups = [];
      for (const commit of commits) {
         const keydowns = (commit.keySeqs || [])
            .map(seq => bySeq.get(seq))
            .filter(event => event && event.type === 'keydown');
         const keyDetails = keydowns.map((event, index) => ({
            seq: event.seq,
            atMs: event.atMs,
            key: event.key ?? '',
            code: event.code ?? '',
            keyKnown: keyIsKnown(event),
            codeKnown: codeIsKnown(event),
            label: describeKey(event).label,
            repeat: Boolean(event.repeat),
            modifiers: clone(event.modifiers || {}),
            intervalFromPrevMs: index ? roundMs(event.atMs - keydowns[index - 1].atMs) : null
         }));
         const characters = Array.isArray(commit.characters) ? commit.characters : [];
         const groupAssociations = characters.map(character => ({
            sessionId: log.id,
            groupId: commit.groupId,
            commitSeq: commit.seq,
            position: character.position,
            positionNumber: character.position + 1,
            expected: character.expected,
            actual: character.actual,
            firstAttempt: Boolean(character.firstAttempt),
            correct: Boolean(character.correct),
            error: Boolean(character.error),
            batch: Boolean(commit.batch),
            elapsedMs: character.elapsedMs ?? null,
            thresholdMs: character.threshold ?? log.thresholdMs,
            slow: character.elapsedMs !== null && character.elapsedMs !== undefined && character.elapsedMs > (character.threshold ?? log.thresholdMs),
            association: commit.association || (commit.batch ? 'group' : 'keys'),
            uncertain: Boolean(commit.uncertain),
            uncertaintyReasons: [...(commit.uncertaintyReasons || [])],
            keys: clone(keyDetails),
            inputSeqs: [...(commit.inputSeqs || [])],
            compositionSeqs: [...(commit.compositionSeqs || [])],
            previousCommitToFirstKeyMs: commit.previousCommitToFirstKeyMs ?? null,
            encodingIntervalsMs: [...(commit.encodingIntervalsMs || [])],
            lastKeyToCommitMs: commit.lastKeyToCommitMs ?? null,
            timingOmittedReasons: [...(commit.timingOmittedReasons || [])]
         }));
         associations.push(...groupAssociations);
         commitGroups.push({
            sessionId: log.id,
            groupId: commit.groupId,
            commitSeq: commit.seq,
            atMs: commit.atMs,
            positions: [...(commit.positions || [])],
            expected: commit.expected || '',
            actual: commit.actual || '',
            characters: clone(characters),
            batch: Boolean(commit.batch),
            association: commit.association || (commit.batch ? 'group' : 'keys'),
            uncertain: Boolean(commit.uncertain),
            uncertaintyReasons: [...(commit.uncertaintyReasons || [])],
            keydowns: keyDetails,
            inputSeqs: [...(commit.inputSeqs || [])],
            compositionSeqs: [...(commit.compositionSeqs || [])],
            previousCommitToFirstKeyMs: commit.previousCommitToFirstKeyMs ?? null,
            encodingIntervalsMs: [...(commit.encodingIntervalsMs || [])],
            lastKeyToCommitMs: commit.lastKeyToCommitMs ?? null,
            timingOmittedReasons: [...(commit.timingOmittedReasons || [])]
         });
      }
      const history = new Map();
      for (const item of associations) {
         if (!history.has(item.position)) {
            history.set(item.position, {
               position: item.position,
               positionNumber: item.positionNumber,
               expected: item.expected,
               attempts: []
            });
         }
         history.get(item.position).attempts.push(item);
      }
      return {
         associations,
         commitGroups,
         characterHistory: [...history.values()].sort((a, b) => a.position - b.position)
      };
   }

   function analyzeSession(log) {
      const events = sortedEvents(log);
      const base = summarizeSession(log);
      const summary = base.summary;
      const commits = events.filter(event => event.type === 'commit');
      const built = buildAssociations(log, events, commits);
      const excluded = rhythmExcludedSeqs(events);
      const bySeq = new Map(events.map(event => [event.seq, event]));
      const keydowns = events.filter(event => event.type === 'keydown' && !excluded.has(event.seq));
      const encodingIntervals = [];
      const commonPairs = new Map();
      const longPauses = [];
      for (const commit of commits) {
         const commitKeydowns = (commit.keySeqs || [])
            .map(seq => bySeq.get(seq))
            .filter(event => event && event.type === 'keydown' && !excluded.has(event.seq));
         const eligiblePairs = [];
         for (let index = 1; index < commitKeydowns.length; index++) {
            const previous = commitKeydowns[index - 1];
            const current = commitKeydowns[index];
            if (previous.timingEpoch === current.timingEpoch && !previous.repeat && !current.repeat &&
               !isModifierEvent(previous) && !isModifierEvent(current)) {
               eligiblePairs.push({ previous, current });
            }
         }
         const storedIntervals = Array.isArray(commit.encodingIntervalsMs)
            ? commit.encodingIntervalsMs.filter(Number.isFinite)
            : null;
         const intervals = storedIntervals || eligiblePairs
            .map(pair => roundMs(pair.current.atMs - pair.previous.atMs))
            .filter(interval => interval >= 0);
         for (let index = 0; index < intervals.length; index++) {
            const interval = roundMs(intervals[index]);
            if (interval < 0) continue;
            const pair = eligiblePairs[index] || null;
            const item = {
               sessionId: log.id,
               fromSeq: pair?.previous.seq ?? null,
               toSeq: pair?.current.seq ?? null,
               fromKey: pair ? describeKey(pair.previous).label : '',
               toKey: pair ? describeKey(pair.current).label : '',
               atMs: pair?.current.atMs ?? commit.atMs,
               ms: interval,
               commitSeq: commit.seq,
               kind: 'encoding-interval'
            };
            encodingIntervals.push(item);
            if (interval >= LONG_PAUSE_MS) longPauses.push(item);
            if (pair) {
               const pairLabel = item.fromKey + ' → ' + item.toKey;
               commonPairs.set(pairLabel, (commonPairs.get(pairLabel) || 0) + 1);
            }
         }
      }
      const previousCommitSamples = [];
      const lastKeyToCommitSamples = [];
      const selectionClues = [];
      for (const commit of commits) {
         if (Number.isFinite(commit.previousCommitToFirstKeyMs)) {
            const sample = {
               sessionId: log.id,
               commitSeq: commit.seq,
               groupId: commit.groupId,
               position: commit.positions?.[0] ?? null,
               positionNumber: commit.positions?.[0] != null ? commit.positions[0] + 1 : null,
               atMs: commit.atMs,
               ms: commit.previousCommitToFirstKeyMs,
               kind: 'commit-to-first-key'
            };
            previousCommitSamples.push(sample);
            if (sample.ms >= LONG_PAUSE_MS) longPauses.push(sample);
         }
         if (Number.isFinite(commit.lastKeyToCommitMs)) {
            const sample = {
               sessionId: log.id,
               commitSeq: commit.seq,
               groupId: commit.groupId,
               position: commit.positions?.[0] ?? null,
               positionNumber: commit.positions?.[0] != null ? commit.positions[0] + 1 : null,
               atMs: commit.atMs,
               ms: commit.lastKeyToCommitMs,
               kind: 'selection-wait'
            };
            lastKeyToCommitSamples.push(sample);
            if (sample.ms >= LONG_PAUSE_MS) longPauses.push(sample);
         }
      }
      for (const keydown of keydowns) {
         const isSpace = keydown.key === ' ' || keydown.code === 'Space';
         const isDigit = /^[0-9]$/.test(keydown.key || '') || /^(?:Digit|Numpad)[0-9]$/.test(keydown.code || '');
         if (isSpace || isDigit) {
            const nextCommit = commits.find(commit => commit.seq > keydown.seq) || null;
            selectionClues.push({
               sessionId: log.id,
               seq: keydown.seq,
               atMs: keydown.atMs,
               key: keydown.key,
               code: keydown.code,
               label: describeKey(keydown).label,
               kind: isSpace ? 'space' : 'digit',
               composing: Boolean(keydown.composing),
               nextCommitSeq: nextCommit?.seq ?? null,
               nextCommitPosition: nextCommit?.positions?.[0] ?? null
            });
         }
      }
      const holdDurations = events
         .filter(event => event.type === 'keyup' && Number.isFinite(event.holdMs) && !excluded.has(event.matchedKeydownSeq))
         .map(event => ({ sessionId: log.id, seq: event.seq, matchedKeydownSeq: event.matchedKeydownSeq, key: event.key, code: event.code, label: describeKey(event).label, ms: event.holdMs }));
      const sortedPairs = [...commonPairs.entries()]
         .map(([pair, count]) => ({ pair, count }))
         .sort((a, b) => b.count - a.count || a.pair.localeCompare(b.pair));
      longPauses.sort((a, b) => b.ms - a.ms);
      const integrity = base.integrity;
      const timing = {
         previousCommitToFirstKey: numericStats(previousCommitSamples.map(item => item.ms)),
         encodingIntervals: numericStats(encodingIntervals.map(item => item.ms)),
         lastKeyToCommit: numericStats(lastKeyToCommitSamples.map(item => item.ms)),
         holdDurations: numericStats(holdDurations.map(item => item.ms)),
         keyIntervalHistogram: intervalHistogram(encodingIntervals.map(item => item.ms)),
         longPauseCount: longPauses.length,
         longPauses,
         commonKeyPairs: sortedPairs,
         selectionClues: {
            count: selectionClues.length,
            examples: selectionClues.slice(0, 50)
         }
      };
      return {
         summary,
         associations: built.associations,
         characterHistory: built.characterHistory,
         commitGroups: built.commitGroups,
         timing,
         integrity,
         involvedCharacters: base.involvedCharacters
      };
   }

   function aggregateLogs(logs) {
      const analyses = logs.map(log => ({ log, analysis: analyzeSession(log) }));
      const totals = {
         sessions: logs.length,
         completed: logs.filter(log => log.status === 'completed').length,
         interrupted: logs.filter(log => log.status === 'interrupted').length,
         active: logs.filter(log => log.status === 'active').length,
         normalSessions: logs.filter(log => log.mode === 'normal').length,
         practiceSessions: logs.filter(log => log.mode === 'practice').length,
         targetCharacters: 0,
         committedCharacters: 0,
         associations: 0,
         errors: 0,
         slowCharacters: 0,
         rawKeydowns: 0,
         presses: 0,
         repeats: 0,
         backspaces: 0,
         spaces: 0,
         digits: 0,
         selectionClues: 0,
         pasteOperations: 0,
         dropOperations: 0,
         rejectedInputs: 0,
         uncertainGroups: 0,
         incompleteSessions: 0,
         sessionsWithWarnings: 0,
         missingKeyups: 0,
         orphanKeyups: 0,
         unknownKeyEvents: 0,
         duplicateCompositionEvents: 0,
         sequenceGaps: 0
      };
      const longPauses = [];
      let longPauseCount = 0;
      const selectionClues = [];
      const pairs = new Map();
      const weakMap = new Map();
      const notableGroups = [];
      let firstStarted = null;
      let lastStarted = null;
      for (const { log, analysis } of analyses) {
         const s = analysis.summary;
         totals.targetCharacters += s.targetLength;
         totals.committedCharacters += s.committedCharacters;
         totals.associations += s.associationCount;
         totals.errors += s.errorCount;
         totals.slowCharacters += s.slowCount;
         totals.rawKeydowns += s.rawKeydownCount;
         totals.presses += s.pressCount;
         totals.repeats += s.repeatCount;
         totals.backspaces += s.backspaceCount;
         totals.spaces += s.spaceCount;
         totals.digits += s.digitKeyCount;
         totals.selectionClues += s.selectionClueCount;
         totals.pasteOperations += s.pasteCount;
         totals.dropOperations += s.dropCount;
         totals.rejectedInputs += s.rejectionCount;
         totals.uncertainGroups += s.uncertainGroupCount;
         if (analysis.integrity.status === 'incomplete') totals.incompleteSessions++;
         if (analysis.integrity.warnings.length) totals.sessionsWithWarnings++;
         totals.missingKeyups += analysis.integrity.missingKeyups.length;
         totals.orphanKeyups += analysis.integrity.orphanKeyups.length;
         totals.unknownKeyEvents += analysis.integrity.unknownKeyEvents.length;
         totals.duplicateCompositionEvents += analysis.integrity.duplicateCompositionStarts.length + analysis.integrity.duplicateCompositionEnds.length;
         totals.sequenceGaps += analysis.integrity.sequenceGaps.length;
         if (!firstStarted || log.startedAt < firstStarted) firstStarted = log.startedAt;
         if (!lastStarted || log.startedAt > lastStarted) lastStarted = log.startedAt;
         for (const item of analysis.timing.commonKeyPairs) pairs.set(item.pair, (pairs.get(item.pair) || 0) + item.count);
         for (const item of analysis.timing.longPauses) longPauses.push(item);
         longPauseCount += analysis.timing.longPauseCount;
         for (const item of analysis.timing.selectionClues.examples) selectionClues.push(item);
         for (const association of analysis.associations) {
            const item = weakMap.get(association.expected) || {
               character: association.expected,
               errors: 0,
               slow: 0,
               attempts: 0,
               firstAttempts: 0,
               elapsedSamples: [],
               lastSeen: log.startedAt,
               examples: []
            };
            if (association.error) item.errors++;
            if (association.slow) item.slow++;
            if (association.firstAttempt) item.firstAttempts++;
            item.attempts++;
            if (association.elapsedMs !== null) item.elapsedSamples.push(association.elapsedMs);
            if (!item.lastSeen || log.startedAt > item.lastSeen) item.lastSeen = log.startedAt;
            if ((association.error || association.slow) && item.examples.length < 3) {
               item.examples.push({
                  sessionId: log.id,
                  commitSeq: association.commitSeq,
                  position: association.position,
                  positionNumber: association.positionNumber,
                  expected: association.expected,
                  actual: association.actual,
                  error: association.error,
                  slow: association.slow,
                  elapsedMs: association.elapsedMs,
                  keys: association.keys.map(key => ({ seq: key.seq, label: key.label, key: key.key, code: key.code }))
               });
            }
            weakMap.set(association.expected, item);
         }
         for (const group of analysis.commitGroups) {
            const hasError = group.characters.some(item => item.error);
            const hasSlow = group.characters.some(item => item.elapsedMs !== null && item.elapsedMs > (item.threshold ?? log.thresholdMs));
            const longWait = Number.isFinite(group.lastKeyToCommitMs) && group.lastKeyToCommitMs >= LONG_PAUSE_MS;
            if (hasError || hasSlow || group.uncertain || longWait) {
               notableGroups.push({
                  sessionId: log.id,
                  groupId: group.groupId,
                  commitSeq: group.commitSeq,
                  positions: group.positions,
                  expected: group.expected,
                  actual: group.actual,
                  batch: group.batch,
                  uncertain: group.uncertain,
                  uncertaintyReasons: group.uncertaintyReasons,
                  hasError,
                  hasSlow,
                  longWait,
                  previousCommitToFirstKeyMs: group.previousCommitToFirstKeyMs,
                  lastKeyToCommitMs: group.lastKeyToCommitMs,
                  keys: group.keydowns.map(key => ({ seq: key.seq, label: key.label, key: key.key, code: key.code, intervalFromPrevMs: key.intervalFromPrevMs }))
               });
            }
         }
      }
      const rawTiming = rebuildPooledTiming(analyses);
      const weakCharacters = [...weakMap.values()]
         .filter(item => item.errors > 0 || item.slow > 0)
         .map(item => {
            const average = item.elapsedSamples.length ? item.elapsedSamples.reduce((a, b) => a + b, 0) / item.elapsedSamples.length : null;
            return {
               character: item.character,
               errors: item.errors,
               slow: item.slow,
               attempts: item.attempts,
               firstAttempts: item.firstAttempts,
               averageElapsedMs: average === null ? null : roundMs(average),
               lastSeen: item.lastSeen,
               examples: item.examples
            };
         })
         .sort((a, b) => b.errors - a.errors || b.slow - a.slow || (b.averageElapsedMs || 0) - (a.averageElapsedMs || 0));
      longPauses.sort((a, b) => b.ms - a.ms);
      notableGroups.sort((a, b) => Number(b.hasError) - Number(a.hasError) || Number(b.hasSlow) - Number(a.hasSlow) || (b.lastKeyToCommitMs || 0) - (a.lastKeyToCommitMs || 0));
      const commonKeyPairs = [...pairs.entries()].map(([pair, count]) => ({ pair, count })).sort((a, b) => b.count - a.count || a.pair.localeCompare(b.pair)).slice(0, 15);
      return {
         dateRange: { from: firstStarted, to: lastStarted },
         totals,
         timing: {
            previousCommitToFirstKey: numericStats(rawTiming.previousCommitToFirstKey),
            encodingIntervals: numericStats(rawTiming.encodingIntervals),
            lastKeyToCommit: numericStats(rawTiming.lastKeyToCommit),
            holdDurations: numericStats(rawTiming.holdDurations),
            keyIntervalHistogram: intervalHistogram(rawTiming.encodingIntervals),
            longPauseCount,
            longPauses: longPauses.slice(0, 50),
            commonKeyPairs,
            selectionClues: { count: totals.selectionClues, examples: selectionClues.slice(0, 50) }
         },
         weakCharacters,
         notableGroupCount: notableGroups.length,
         notableGroups: notableGroups.slice(0, 50),
         integrity: {
            incompleteSessions: totals.incompleteSessions,
            sessionsWithWarnings: totals.sessionsWithWarnings,
            sequenceGaps: totals.sequenceGaps,
            missingKeyups: totals.missingKeyups,
            orphanKeyups: totals.orphanKeyups,
            unknownKeyEvents: totals.unknownKeyEvents,
            duplicateCompositionEvents: totals.duplicateCompositionEvents,
            pastedSessions: analyses.filter(({ analysis }) => analysis.integrity.pasted).length,
            droppedSessions: analyses.filter(({ analysis }) => analysis.integrity.dropped).length,
            uncertainCommitGroups: totals.uncertainGroups
         }
      };
   }

   function rebuildPooledTiming(analyses) {
      const previousCommitToFirstKey = [];
      const encodingIntervals = [];
      const lastKeyToCommit = [];
      const holdDurations = [];
      for (const { log } of analyses) {
         const events = sortedEvents(log);
         const excluded = rhythmExcludedSeqs(events);
         const commits = events.filter(event => event.type === 'commit');
         for (const commit of commits) {
            if (Number.isFinite(commit.previousCommitToFirstKeyMs)) previousCommitToFirstKey.push(commit.previousCommitToFirstKeyMs);
            if (Number.isFinite(commit.lastKeyToCommitMs)) lastKeyToCommit.push(commit.lastKeyToCommitMs);
            for (const interval of commit.encodingIntervalsMs || []) {
               if (Number.isFinite(interval) && interval >= 0) encodingIntervals.push(roundMs(interval));
            }
         }
         for (const event of events) {
            if (event.type === 'keyup' && Number.isFinite(event.holdMs) && !excluded.has(event.matchedKeydownSeq)) holdDurations.push(event.holdMs);
         }
      }
      return { previousCommitToFirstKey, encodingIntervals, lastKeyToCommit, holdDurations };
   }

   function buildExportPacket(logs, options = {}) {
      const sessions = logs.map(log => {
         const analysis = analyzeSession(log);
         const clean = clone(log);
         for (const field of ['owner', 'effective', 'eventBytes', 'sizeBytes', 'lastSeq', 'lastEventAtMs', 'recovered', 'timingEpochAtEnd']) {
            delete clean[field];
         }
         clean.events = sortedEvents(clean);
         clean.associations = analysis.associations;
         clean.characterHistory = analysis.characterHistory;
         clean.analysis = {
            summary: analysis.summary,
            timing: analysis.timing,
            integrity: analysis.integrity,
            commitGroups: analysis.commitGroups
         };
         clean.summary = analysis.summary;
         clean.integrity = analysis.integrity;
         clean.eventCount = clean.events.length;
         return clean;
      });
      return {
         format: EXPORT_FORMAT,
         version: EXPORT_VERSION,
         exportedAt: options.exportedAt || new Date().toISOString(),
         generator: 'Typepad Practice Log',
         inputMethod: clone(options.inputMethod || { name: '豆包输入法·五笔', note: '五笔方案未注明，可按实际方案修改' }),
         fieldDescriptions: clone(FIELD_DESCRIPTIONS),
         selection: {
            sessionCount: sessions.length,
            sessionIds: sessions.map(session => session.id),
            dateFrom: sessions.length ? sessions.map(session => session.startedAt).sort()[0] : null,
            dateTo: sessions.length ? sessions.map(session => session.startedAt).sort().slice(-1)[0] : null
         },
         summary: aggregateLogs(logs),
         sessions
      };
   }

   function formatMs(value) {
      return Number.isFinite(value) ? Math.round(value) + 'ms' : '—';
   }

   function escapeCell(value) {
      return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
   }

   function buildMarkdown(packet) {
      const lines = [];
      const summary = packet.summary;
      const totals = summary.totals;
      const timing = summary.timing;
      lines.push('# Typepad 练习按键日志 · AI 分析材料');
      lines.push('');
      lines.push('- 导出格式：`' + packet.format + '` v' + packet.version);
      lines.push('- 导出时间：' + packet.exportedAt);
      lines.push('- 轮次数量：' + packet.selection.sessionCount + ' 轮');
      lines.push('- 日期范围：' + (summary.dateRange.from || '—') + ' 至 ' + (summary.dateRange.to || '—'));
      lines.push('- 输入法：' + (packet.inputMethod?.name || '未注明') + '；方案备注：' + (packet.inputMethod?.note || '未注明'));
      lines.push('');
      lines.push('## 数据边界与完整性');
      lines.push('');
      lines.push('浏览器只记录跟打输入框内实际收到的按键、组合、文本修改、选择和生命周期事件。输入法内部候选、自动顶字、鼠标选字等若没有对应 DOM 事件，本文件不会凭空补全。`key` 与 `code` 分开保存；`Process`、`Unidentified`、`Dead` 等未知值不会被当作已知字母键。粘贴和拖入作为独立操作记录，并从击键节奏统计中排除。多字同时上屏作为一个输入组展示，不拆分编码。');
      lines.push('本 Markdown 是便于 AI 阅读的摘要；同一导出范围的完整原始事件、逐字关联和全部统计字段请使用完整 JSON。');
      lines.push('');
      lines.push('完整性标记：不完整轮次 ' + summary.integrity.incompleteSessions + '，有警告轮次 ' + summary.integrity.sessionsWithWarnings + '，序号缺口 ' + summary.integrity.sequenceGaps + '，缺失松键 ' + summary.integrity.missingKeyups + '，孤立松键 ' + summary.integrity.orphanKeyups + '，未知键事件 ' + summary.integrity.unknownKeyEvents + '，重复组合事件 ' + summary.integrity.duplicateCompositionEvents + '，关联不确定上屏组 ' + summary.integrity.uncertainCommitGroups + '。');
      lines.push('');
      lines.push('## 整体统计');
      lines.push('');
      lines.push('- 普通跟打 ' + totals.normalSessions + ' 轮，薄弱字专练 ' + totals.practiceSessions + ' 轮；完成 ' + totals.completed + '，中断 ' + totals.interrupted + '，进行中 ' + totals.active + '。');
      lines.push('- 目标字 ' + totals.targetCharacters + '，已上屏位置 ' + totals.committedCharacters + '，逐字关联 ' + totals.associations + '，错误 ' + totals.errors + '，慢字 ' + totals.slowCharacters + '。');
      lines.push('- 非粘贴按键 ' + totals.presses + '（原始 keydown ' + totals.rawKeydowns + '），长按重复 ' + totals.repeats + '，退格 ' + totals.backspaces + '，空格 ' + totals.spaces + '，数字键 ' + totals.digits + '（空格/数字选字线索共 ' + totals.selectionClues + '）。');
      lines.push('- 粘贴 ' + totals.pasteOperations + ' 次，拖入 ' + totals.dropOperations + ' 次，被拒绝的专练输入 ' + totals.rejectedInputs + ' 次。');
      lines.push('');
      lines.push('### 分段耗时');
      lines.push('');
      lines.push('| 指标 | 样本数 | 中位数 | P90 | 最小 | 最大 | 平均 |');
      lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
      const timingRows = [
         ['上次上屏到下一组首键', timing.previousCommitToFirstKey],
         ['编码过程键间间隔', timing.encodingIntervals],
         ['最后按键到上屏等待', timing.lastKeyToCommit],
         ['可观察按住时长', timing.holdDurations]
      ];
      for (const [label, stats] of timingRows) {
         lines.push('| ' + label + ' | ' + stats.count + ' | ' + formatMs(stats.median) + ' | ' + formatMs(stats.p90) + ' | ' + formatMs(stats.min) + ' | ' + formatMs(stats.max) + ' | ' + formatMs(stats.mean) + ' |');
      }
      lines.push('');
      lines.push('键间间隔分布：' + timing.keyIntervalHistogram.map(item => item.label + ' × ' + item.count).join('；') + '。');
      lines.push('');
      lines.push('常见相邻按键组合：' + (timing.commonKeyPairs.length ? timing.commonKeyPairs.map(item => '`' + item.pair + '` × ' + item.count).join('，') : '暂无') + '。');
      lines.push('');
      lines.push('## 主要薄弱字');
      lines.push('');
      if (summary.weakCharacters.length) {
         lines.push('| 字 | 错误 | 慢字 | 尝试 | 平均有效耗时 | 最近出现 |');
         lines.push('| --- | ---: | ---: | ---: | ---: | --- |');
         for (const item of summary.weakCharacters.slice(0, 20)) {
            lines.push('| ' + escapeCell(item.character) + ' | ' + item.errors + ' | ' + item.slow + ' | ' + item.attempts + ' | ' + (item.averageElapsedMs === null ? '—' : Math.round(item.averageElapsedMs) + 'ms') + ' | ' + escapeCell(item.lastSeen) + ' |');
         }
         if (summary.weakCharacters.length > 20) lines.push('', '仅列出前 20 个薄弱字，完整列表见 JSON 的 `summary.weakCharacters`。');
      } else {
         lines.push('暂无薄弱字关联记录。');
      }
      lines.push('');
      lines.push('## 典型停顿与改错片段');
      lines.push('');
      const groups = summary.notableGroups.slice(0, 12);
      if (groups.length) {
         for (const group of groups) {
            const position = group.positions?.length ? group.positions.map(value => (value + 1) + '（position ' + value + '）').join('、') : '未知';
            lines.push('- 轮次 `' + group.sessionId + '` · 目标位置 ' + position + ' · 目标 `' + escapeCell(group.expected) + '` → 实际上屏 `' + escapeCell(group.actual) + '` · 上屏事件 seq ' + group.commitSeq + (group.uncertain ? ' · 关联不确定（' + escapeCell(group.uncertaintyReasons.join('、')) + '）' : '') + '。');
            lines.push('  - 按键序列：' + (group.keys.length ? group.keys.map(key => key.label + ' [seq ' + key.seq + (Number.isFinite(key.intervalFromPrevMs) ? '，+' + Math.round(key.intervalFromPrevMs) + 'ms' : '') + ']').join(' → ') : '未观察到按键'));
            lines.push('  - 上次上屏到首键：' + formatMs(group.previousCommitToFirstKeyMs) + '；最后按键到上屏等待：' + formatMs(group.lastKeyToCommitMs) + '。');
         }
         if (summary.notableGroupCount > groups.length) lines.push('', '仅列出前 12 个典型片段（共 ' + summary.notableGroupCount + ' 条）；JSON 的 `summary.notableGroups` 最多保留 50 条，完整原始事件见各轮 `events`。');
      } else {
         lines.push('未发现错误、慢字或较长选字等待的片段。');
      }
      lines.push('');
      lines.push('### 最长停顿样本');
      lines.push('');
      if (timing.longPauses.length) {
         for (const pause of timing.longPauses.slice(0, 12)) {
            lines.push('- 轮次 `' + pause.sessionId + '` · ' + (PAUSE_KIND_LABELS[pause.kind] || pause.kind) + ' · ' + Math.round(pause.ms) + 'ms' + (pause.fromSeq != null ? ' · 事件 seq ' + pause.fromSeq + ' → ' + pause.toSeq + '（' + pause.fromKey + ' → ' + pause.toKey + '）' : ' · 上屏事件 seq ' + pause.commitSeq) + (pause.positionNumber ? ' · 目标位置 ' + pause.positionNumber + '（position ' + pause.position + '）' : '') + '。');
         }
         if (timing.longPauseCount > Math.min(timing.longPauses.length, 12)) lines.push('', '仅列出最长的 12 个停顿样本（共 ' + timing.longPauseCount + ' 条）；JSON 的 `summary.timing.longPauses` 最多保留 50 条，完整原始事件见各轮 `events`。');
      } else {
         lines.push('没有达到 1500ms 的停顿样本。');
      }
      lines.push('');
      lines.push('## 逐轮概览');
      lines.push('');
      lines.push('| 轮次 | 开始时间 | 类型 | 状态 | 来源 | 目标字数 | 已上屏位置 | 有效用时 | 按键 | 退格 | 错误 | 慢字 | 完整性 |');
      lines.push('| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
      for (const session of packet.sessions) {
         const s = session.summary;
         lines.push('| `' + session.id + '` | ' + escapeCell(session.startedAt) + ' | ' + (session.mode === 'practice' ? '薄弱字专练' : '普通跟打') + ' | ' + escapeCell(session.status) + ' | ' + escapeCell(session.source?.articleName || session.source?.name || session.source?.kind || '') + ' | ' + s.targetLength + ' | ' + s.committedCharacters + ' | ' + formatMs(s.effectiveDurationMs) + ' | ' + s.pressCount + ' | ' + s.backspaceCount + ' | ' + s.errorCount + ' | ' + s.slowCount + ' | ' + escapeCell(session.integrity?.status || '') + ' |');
      }
      lines.push('');
      lines.push('## 可直接使用的分析提示词');
      lines.push('');
      lines.push('```text');
      lines.push('请分析这份 Typepad 中文形码练习按键日志，目标是找出编码、选字、停顿和改错习惯，并给出下一轮练习建议。');
      lines.push('');
      lines.push('要求：');
      lines.push('1. 引用轮次 ID、目标位置（同时写界面第 N 字和 0 基 position）以及事件 seq；不要只给笼统结论。');
      lines.push('2. 把“日志中直接观察到的动作和耗时”与“对原因或输入法行为的假设”分开写。');
      lines.push('3. 浏览器只记录输入框内可观察事件。不要把未观察到的按键直接当成漏打，也不要假设未出现的输入法内部候选、自动顶字或具体五笔方案；遇到 key/code 未知、缺失松键或关联不确定时明确说明局限。');
      lines.push('4. 多字上屏和关联不确定组不要强行拆成逐字编码。粘贴和拖入已从击键节奏统计中排除，不要据此评价速度。');
      lines.push('5. 分别分析：上次上屏到首键的思考/启动时间、编码过程中的键间间隔、最后按键到上屏的选字等待、长按、退格改正、空格/数字选字线索和常见按键组合。');
      lines.push('6. 优先列出最值得练的字和具体错误片段，说明哪些模式有足够样本支持，哪些只是少量样本；最后给出下一轮可执行的薄弱字练习和观察指标。');
      lines.push('```');
      lines.push('');
      return lines.join('\n');
   }

   function estimateBytes(metas, format = 'json') {
      const list = Array.isArray(metas) ? metas : [];
      let eventBytes = 0;
      let metaBytes = 0;
      for (const item of list) {
         if (Array.isArray(item.events)) eventBytes += utf8Length(JSON.stringify(item.events));
         else eventBytes += Number(item.eventBytes || 0);
         const copy = { ...item };
         delete copy.events;
         delete copy.associations;
         delete copy.characterHistory;
         delete copy.analysis;
         delete copy.commitGroups;
         metaBytes += utf8Length(JSON.stringify(copy));
      }
      const overhead = 4096 + list.length * 1400;
      const json = Math.round((eventBytes + metaBytes + overhead) * 1.3);
      if (format === 'markdown') {
         return Math.round(4096 + list.length * 180 + Math.min(eventBytes * 0.025, 12000) + metaBytes * 0.1);
      }
      return json;
   }

   function validatePacket(packet) {
      const fail = message => { throw new Error('练习日志导出格式无效：' + message); };
      if (!packet || packet.format !== EXPORT_FORMAT || packet.version !== EXPORT_VERSION) fail('格式标识或版本不受支持');
      if (!Array.isArray(packet.sessions)) fail('sessions 必须是数组');
      if (!packet.fieldDescriptions || typeof packet.fieldDescriptions !== 'object') fail('缺少字段说明');
      if (!packet.summary || typeof packet.summary !== 'object') fail('缺少整体摘要');
      const ids = new Set();
      for (const session of packet.sessions) {
         if (!session || typeof session.id !== 'string' || ids.has(session.id)) fail('轮次 ID 缺失或重复');
         ids.add(session.id);
         if (!Array.isArray(session.events)) fail('轮次 ' + session.id + ' 缺少原始事件');
         if (!Array.isArray(session.associations)) fail('轮次 ' + session.id + ' 缺少逐字关联');
         let previousSeq = -1;
         for (const event of session.events) {
            if (!event || !Number.isInteger(event.seq) || event.seq <= previousSeq) fail('轮次 ' + session.id + ' 事件序号不递增');
            previousSeq = event.seq;
         }
         if (!session.analysis || !session.analysis.integrity) fail('轮次 ' + session.id + ' 缺少完整性标记');
      }
      return clone(packet);
   }

   return {
      EXPORT_FORMAT,
      EXPORT_VERSION,
      LONG_PAUSE_MS,
      FIELD_DESCRIPTIONS,
      clone,
      isKnownKey,
      isKnownCode,
      keyIsKnown,
      codeIsKnown,
      describeKey,
      isModifierEvent,
      isPasteShortcut,
      utf8Length,
      roundMs,
      computeChange,
      createSession,
      stripSessionForMeta,
      sortedEvents,
      rhythmExcludedSeqs,
      summarizeSession,
      analyzeSession,
      aggregateLogs,
      buildExportPacket,
      buildMarkdown,
      estimateBytes,
      validatePacket
   };
});
