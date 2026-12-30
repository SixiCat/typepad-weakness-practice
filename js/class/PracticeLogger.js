define(['PracticeLogModel', 'PracticeLogStore'], function (PracticeLogModel, PracticeLogStore) {
   const SETTINGS_KEY = 'TypePadPracticeLogSettings';
   const DEFAULT_SETTINGS = {
      inputMethodName: '豆包输入法·五笔',
      inputMethodNote: '五笔方案未注明，可按实际方案修改'
   };
   const FLUSH_DELAY_MS = 250;
   const FLUSH_EVENT_LIMIT = 100;

   class PracticeLogger {
      constructor(engine, options = {}) {
         this.engine = engine;
         engine.logger = this;
         this.clock = options.clock || (() => performance.now());
         this.pad = document.querySelector('#pad');
         this.owner = 'page-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
         this.settings = this.loadSettings();
         this.store = new PracticeLogStore();
         this.ready = this.initialize();
         this.current = null;
         this.pending = this.newPending();
         this.pressed = new Map();
         this.endedStates = [];
         this.memorySessions = new Map();
         this.persistedSeq = new Map();
         this.deletedIds = new Set();
         this.writeQueue = Promise.resolve();
         this.flushTimer = null;
         this.timingEpoch = 0;
         this.paused = false;
         this.compositionActive = false;
         this.startPerf = 0;
         this.lastValue = '';
         this.lastBeforeValue = null;
         this.lastTriggerEvent = null;
         this.lastCommit = null;
         this.lastOutputBoundary = null;
         this.commitSequence = 0;
         this.storageError = null;
         this.lastSaveError = null;
         this.recoveredCount = 0;
         this.onStatusChange = null;
         this.installListeners();
      }

      async initialize() {
         try {
            await this.store.ready;
            this.recoveredCount = await this.store.recoverStale(this.owner);
            this.storageError = null;
         } catch (error) {
            this.storageError = error;
         }
         this.notifyStatus();
      }

      loadSettings() {
         try {
            const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
            if (stored && typeof stored === 'object') {
               return {
                  inputMethodName: typeof stored.inputMethodName === 'string' ? stored.inputMethodName : DEFAULT_SETTINGS.inputMethodName,
                  inputMethodNote: typeof stored.inputMethodNote === 'string' ? stored.inputMethodNote : DEFAULT_SETTINGS.inputMethodNote
               };
            }
         } catch (_) {}
         return { ...DEFAULT_SETTINGS };
      }

      getSettings() {
         return { ...this.settings };
      }

      saveSettings(patch = {}) {
         this.settings = {
            inputMethodName: String(patch.inputMethodName ?? this.settings.inputMethodName).trim() || '未注明输入法',
            inputMethodNote: String(patch.inputMethodNote ?? this.settings.inputMethodNote).trim()
         };
         try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings)); }
         catch (_) {}
         this.notifyStatus();
         return this.getSettings();
      }

      notifyStatus() {
         if (typeof this.onStatusChange === 'function') {
            try { this.onStatusChange(); } catch (_) {}
         }
      }

      environment() {
         let timezone = '';
         try { timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (_) {}
         return {
            userAgent: navigator.userAgent || '',
            platform: navigator.platform || '',
            language: navigator.language || '',
            timezone,
            viewport: { width: innerWidth, height: innerHeight }
         };
      }

      sourceSnapshot() {
         const config = this.engine.config || {};
         const weakness = this.engine.weakness;
         if (weakness && weakness.practice) {
            return {
               kind: 'weakness-practice',
               name: '薄弱字专项练习',
               articleName: '薄弱字专项练习',
               practiceFilter: weakness.practiceFilter || 'all',
               roundCharacters: (weakness.roundCharacters || []).join('')
            };
         }
         return {
            kind: config.articleType || 'unknown',
            articleIdentifier: config.articleIdentifier || '',
            articleName: config.articleName || config.customizedTitle || '未命名内容',
            articleType: config.articleType || '',
            chapter: config.chapter ?? null,
            chapterTotal: config.chapterTotal ?? null,
            count: config.count ?? null,
            isShuffle: Boolean(config.isShuffle)
         };
      }

      newPending() {
         return {
            keySeqs: [],
            inputSeqs: [],
            compositionSeqs: [],
            contextSeqs: [],
            startSeq: null
         };
      }

      selection() {
         try {
            const value = this.pad.value || '';
            const start = this.pad.selectionStart;
            const end = this.pad.selectionEnd;
            return {
               start: start == null ? null : Array.from(value.slice(0, start)).length,
               end: end == null ? null : Array.from(value.slice(0, end)).length,
               direction: this.pad.selectionDirection || 'none'
            };
         } catch (_) {
            return { start: null, end: null, direction: 'none' };
         }
      }

      ensureSession() {
         if (this.current) return this.current;
         if (this.engine.isFinished) return null;
         const startedAt = new Date().toISOString();
         const id = 'log-' + Date.now().toString(36) + '-' + (++PracticeLogger.sequence) + '-' + Math.random().toString(36).slice(2, 8);
         const session = PracticeLogModel.createSession({
            id,
            owner: this.owner,
            target: this.engine.currentWords || '',
            mode: this.engine.weakness?.practice ? 'practice' : 'normal',
            source: this.sourceSnapshot(),
            thresholdMs: this.engine.weakness?.tracker?.threshold ?? 1500,
            inputMethod: {
               name: this.settings.inputMethodName,
               note: this.settings.inputMethodNote
            },
            environment: this.environment(),
            startedAt
         });
         session.effective = false;
         this.startPerf = this.clock();
         this.timingEpoch = 0;
         this.paused = false;
         this.compositionActive = false;
         this.pending = this.newPending();
         this.pressed = new Map();
         this.lastCommit = null;
         this.lastOutputBoundary = null;
         this.lastTriggerEvent = null;
         this.lastBeforeValue = null;
         this.lastValue = this.pad.value || '';
         this.commitSequence = 0;
         this.current = session;
         this.persistedSeq.set(session.id, -1);
         return session;
      }

      runtimeStateFor(session) {
         if (session === this.current) return { perfStart: this.startPerf, timingEpoch: this.timingEpoch };
         for (let index = this.endedStates.length - 1; index >= 0; index--) {
            if (this.endedStates[index].session === session) return this.endedStates[index];
         }
         return { perfStart: this.startPerf, timingEpoch: session.timingEpochAtEnd ?? this.timingEpoch };
      }

      atMsFor(session) {
         const state = this.runtimeStateFor(session);
         return PracticeLogModel.roundMs(Math.max(0, this.clock() - state.perfStart));
      }

      appendEventTo(session, type, fields = {}, options = {}) {
         const state = this.runtimeStateFor(session);
         const atMs = Number.isFinite(options.atMs) ? PracticeLogModel.roundMs(options.atMs) : this.atMsFor(session);
         const timingEpoch = Number.isInteger(options.timingEpoch) ? options.timingEpoch : state.timingEpoch;
         const event = {
            ...fields,
            seq: session.lastSeq + 1,
            atMs,
            type,
            timingEpoch
         };
         session.events.push(event);
         session.lastSeq = event.seq;
         session.lastEventAtMs = event.atMs;
         session.eventCount = session.events.length;
         session.eventBytes += PracticeLogModel.utf8Length(JSON.stringify(event)) + 1;
         return event;
      }

      markEffective(session = this.current, immediate = true) {
         if (!session || this.deletedIds.has(session.id)) return;
         if (session.effective) {
            if (immediate) this.queueSessionWrite(session);
            else this.scheduleFlush(session);
            return;
         }
         session.effective = true;
         this.memorySessions.set(session.id, session);
         if (immediate) this.queueSessionWrite(session);
         else this.scheduleFlush(session);
      }

      scheduleFlush(session = this.current, immediate = false) {
         if (!session || !session.effective || this.deletedIds.has(session.id)) return;
         if (immediate) {
            this.queueSessionWrite(session);
            return;
         }
         const persisted = this.persistedSeq.get(session.id) ?? -1;
         if (session.lastSeq - persisted >= FLUSH_EVENT_LIMIT) {
            this.queueSessionWrite(session);
            return;
         }
         if (this.flushTimer) return;
         this.flushTimer = setTimeout(() => {
            this.flushTimer = null;
            this.flush();
         }, FLUSH_DELAY_MS);
      }

      queueSessionWrite(session) {
         if (!session || !session.effective || this.deletedIds.has(session.id)) return this.writeQueue;
         const sessionId = session.id;
         this.writeQueue = this.writeQueue.then(async () => {
            if (this.deletedIds.has(sessionId)) return;
            const persisted = this.persistedSeq.get(sessionId) ?? -1;
            const events = session.events.filter(event => event.seq > persisted).sort((a, b) => a.seq - b.seq);
            if (!events.length && persisted >= session.lastSeq) return;
            const summary = PracticeLogModel.summarizeSession(session);
            const meta = PracticeLogModel.stripSessionForMeta(session);
            meta.effective = true;
            meta.summary = summary.summary;
            meta.integrity = summary.integrity;
            meta.involvedCharacters = summary.involvedCharacters;
            meta.eventCount = session.events.length;
            meta.lastSeq = session.lastSeq;
            meta.lastEventAtMs = session.lastEventAtMs;
            meta.eventBytes = session.eventBytes;
            meta.lastActivityAt = new Date().toISOString();
            meta.sizeBytes = PracticeLogModel.utf8Length(JSON.stringify(meta)) + meta.eventBytes;
            session.summary = meta.summary;
            session.integrity = meta.integrity;
            session.involvedCharacters = meta.involvedCharacters;
            session.eventCount = meta.eventCount;
            session.lastSeq = meta.lastSeq;
            session.lastEventAtMs = meta.lastEventAtMs;
            session.eventBytes = meta.eventBytes;
            session.lastActivityAt = meta.lastActivityAt;
            session.sizeBytes = meta.sizeBytes;
            try {
               await this.store.save(meta, events);
               this.lastSaveError = null;
               if (!this.deletedIds.has(sessionId)) {
                  const persistedThrough = events.length ? events[events.length - 1].seq : persisted;
                  this.persistedSeq.set(sessionId, Math.max(persisted, persistedThrough));
                  if (session.status !== 'active' && this.current?.id !== sessionId && (this.persistedSeq.get(sessionId) ?? -1) >= session.lastSeq) {
                     this.memorySessions.delete(sessionId);
                  }
               }
            } catch (error) {
               this.lastSaveError = error;
               this.memorySessions.set(sessionId, session);
            }
            this.notifyStatus();
         }).catch(error => {
            this.lastSaveError = error;
            this.notifyStatus();
         });
         return this.writeQueue;
      }

      flush() {
         if (this.flushTimer) {
            clearTimeout(this.flushTimer);
            this.flushTimer = null;
         }
         const sessions = new Set();
         if (this.current?.effective) sessions.add(this.current);
         for (const session of this.memorySessions.values()) {
            if (session.effective) sessions.add(session);
         }
         for (const session of sessions) this.queueSessionWrite(session);
         return this.writeQueue;
      }

      keyFields(event) {
         return {
            key: event.key ?? '',
            code: event.code ?? '',
            keyKnown: PracticeLogModel.isKnownKey(event.key),
            codeKnown: PracticeLogModel.isKnownCode(event.code),
            modifiers: {
               shift: Boolean(event.shiftKey),
               ctrl: Boolean(event.ctrlKey),
               alt: Boolean(event.altKey),
               meta: Boolean(event.metaKey)
            },
            repeat: Boolean(event.repeat),
            composing: Boolean(event.isComposing || this.compositionActive),
            selection: this.selection()
         };
      }

      keyIdentity(event, fallback = null) {
         if (PracticeLogModel.isKnownCode(event.code)) return 'code:' + event.code;
         if (PracticeLogModel.isKnownKey(event.key)) return 'key:' + event.key;
         return fallback === null ? 'unknown:keyup' : 'unknown:' + fallback;
      }

      onKeyDown(event) {
         if (this.engine.isFinished && !this.current) return;
         const session = this.ensureSession();
         if (!session) return;
         const keyEvent = this.appendEventTo(session, 'keydown', this.keyFields(event));
         const identity = this.keyIdentity(event, keyEvent.seq);
         if (event.repeat && this.pressed.has(identity)) {
            this.pressed.get(identity).lastSeq = keyEvent.seq;
         } else {
            this.pressed.set(identity, {
               startSeq: keyEvent.seq,
               startAtMs: keyEvent.atMs,
               timingEpoch: keyEvent.timingEpoch,
               lastSeq: keyEvent.seq
            });
         }
         if (this.pending.startSeq === null) this.pending.startSeq = keyEvent.seq;
         this.pending.keySeqs.push(keyEvent.seq);
         this.pending.contextSeqs.push(keyEvent.seq);
         this.scheduleFlush(session);
      }

      onKeyUp(event) {
         const identity = this.keyIdentity(event);
         let session = null;
         let pressedMap = null;
         let endedState = null;
         if (this.current && this.pressed.has(identity)) {
            session = this.current;
            pressedMap = this.pressed;
         } else {
            for (let index = this.endedStates.length - 1; index >= 0; index--) {
               if (this.endedStates[index].pressed.has(identity)) {
                  endedState = this.endedStates[index];
                  session = endedState.session;
                  pressedMap = endedState.pressed;
                  break;
               }
            }
            if (!session && this.current) {
               session = this.current;
               pressedMap = this.pressed;
            }
         }
         if (!session) return;
         const matched = pressedMap.get(identity);
         let matchedKeydownSeq = null;
         let holdMs = null;
         const atMs = this.atMsFor(session);
         const epoch = endedState ? endedState.timingEpoch : this.timingEpoch;
         if (matched) {
            matchedKeydownSeq = matched.startSeq;
            const delta = PracticeLogModel.roundMs(atMs - matched.startAtMs);
            if (matched.timingEpoch === epoch && delta >= 0 && delta <= 60000) holdMs = delta;
            pressedMap.delete(identity);
         }
         const fields = {
            ...this.keyFields(event),
            matchedKeydownSeq,
            holdMs,
            orphan: !matched
         };
         this.appendEventTo(session, 'keyup', fields, { atMs, timingEpoch: epoch });
         if (endedState) {
            this.queueSessionWrite(session);
            if (endedState.pressed.size === 0) {
               this.endedStates = this.endedStates.filter(item => item !== endedState);
            }
         } else {
            this.scheduleFlush(session);
         }
      }

      onBeforeInput(event) {
         if (this.engine.isFinished && !this.current) return;
         const session = this.ensureSession();
         if (!session) return;
         const beforeValue = this.pad.value || '';
         this.lastBeforeValue = beforeValue;
         const inputEvent = this.appendEventTo(session, 'beforeinput', {
            inputType: event.inputType || '',
            data: event.data ?? null,
            selection: this.selection(),
            valueLength: Array.from(beforeValue).length
         });
         if (this.pending.startSeq === null) this.pending.startSeq = inputEvent.seq;
         this.pending.contextSeqs.push(inputEvent.seq);
         this.scheduleFlush(session);
      }

      onInput(event) {
         if (this.engine.isFinished && !this.current) return;
         const session = this.ensureSession();
         if (!session) return;
         const before = this.lastBeforeValue !== null ? this.lastBeforeValue : this.lastValue;
         const after = this.pad.value || '';
         const change = PracticeLogModel.computeChange(before, after);
         const inputType = event.inputType || '';
         const pasted = /insertFromPaste/i.test(inputType);
         const dropped = /insertFromDrop/i.test(inputType);
         const fields = {
            inputType,
            data: event.data ?? null,
            isComposing: Boolean(event.isComposing || this.compositionActive),
            selection: this.selection(),
            change,
            valueLength: change.afterLength,
            pasted,
            dropped
         };
         if (pasted || dropped) fields.excludedKeySeqs = [...this.pending.keySeqs];
         const inputEvent = this.appendEventTo(session, 'input', fields);
         this.lastBeforeValue = null;
         this.lastValue = after;
         if (pasted || dropped) {
            this.timingEpoch++;
            this.pending = this.newPending();
            this.lastTriggerEvent = null;
            if (change.changed || pasted || dropped) this.markEffective(session, true);
            else this.scheduleFlush(session);
            return;
         }
         if (this.pending.startSeq === null) this.pending.startSeq = inputEvent.seq;
         this.pending.inputSeqs.push(inputEvent.seq);
         this.pending.contextSeqs.push(inputEvent.seq);
         this.lastTriggerEvent = { seq: inputEvent.seq, atMs: inputEvent.atMs, type: 'input', timingEpoch: inputEvent.timingEpoch };
         if (change.changed) this.markEffective(session, false);
         else this.scheduleFlush(session);
      }

      onCompositionStart(event) {
         if (this.engine.isFinished && !this.current) return;
         const session = this.ensureSession();
         if (!session) return;
         const compositionEvent = this.appendEventTo(session, 'compositionstart', {
            data: event.data ?? '',
            selection: this.selection(),
            valueLength: Array.from(this.pad.value || '').length
         });
         this.compositionActive = true;
         if (this.pending.startSeq === null) this.pending.startSeq = compositionEvent.seq;
         this.pending.compositionSeqs.push(compositionEvent.seq);
         this.pending.contextSeqs.push(compositionEvent.seq);
         this.scheduleFlush(session);
      }

      onCompositionUpdate(event) {
         if (this.engine.isFinished && !this.current) return;
         const session = this.current || this.ensureSession();
         if (!session) return;
         this.compositionActive = true;
         const compositionEvent = this.appendEventTo(session, 'compositionupdate', {
            data: event.data ?? '',
            selection: this.selection(),
            valueLength: Array.from(this.pad.value || '').length
         });
         if (this.pending.startSeq === null) this.pending.startSeq = compositionEvent.seq;
         this.pending.compositionSeqs.push(compositionEvent.seq);
         this.pending.contextSeqs.push(compositionEvent.seq);
         this.scheduleFlush(session);
      }

      onCompositionEnd(event) {
         if (this.engine.isFinished && !this.current) return;
         const session = this.ensureSession();
         if (!session) return;
         const changed = (this.pad.value || '') !== this.lastValue;
         const compositionEvent = this.appendEventTo(session, 'compositionend', {
            data: event.data ?? '',
            selection: this.selection(),
            valueLength: Array.from(this.pad.value || '').length,
            changed
         });
         this.compositionActive = false;
         if (this.pending.startSeq === null) this.pending.startSeq = compositionEvent.seq;
         this.pending.compositionSeqs.push(compositionEvent.seq);
         this.pending.contextSeqs.push(compositionEvent.seq);
         this.lastTriggerEvent = { seq: compositionEvent.seq, atMs: compositionEvent.atMs, type: 'compositionend', timingEpoch: compositionEvent.timingEpoch };
         if (changed) this.markEffective(session, false);
         else this.scheduleFlush(session);
      }

      onSelect() {
         if (!this.current) return;
         const selectEvent = this.appendEventTo(this.current, 'select', { selection: this.selection() });
         this.pending.contextSeqs.push(selectEvent.seq);
         this.scheduleFlush(this.current);
      }

      onPaste(event) {
         if (this.engine.isFinished && !this.current) return;
         const session = this.ensureSession();
         if (!session) return;
         let text = '';
         try { text = event.clipboardData?.getData('text/plain') || event.clipboardData?.getData('text') || ''; }
         catch (_) {}
         const pasteEvent = this.appendEventTo(session, 'paste', {
            data: text,
            selection: this.selection(),
            excludedKeySeqs: [...this.pending.keySeqs]
         });
         this.pending = this.newPending();
         this.timingEpoch++;
         this.lastTriggerEvent = null;
         if (text.length > 0) this.markEffective(session, true);
         else this.scheduleFlush(session);
         return pasteEvent;
      }

      onDrop(event) {
         if (this.engine.isFinished && !this.current) return;
         const session = this.ensureSession();
         if (!session) return;
         let text = '';
         try { text = event.dataTransfer?.getData('text/plain') || event.dataTransfer?.getData('text') || ''; }
         catch (_) {}
         const dropEvent = this.appendEventTo(session, 'drop', {
            data: text,
            selection: this.selection(),
            excludedKeySeqs: [...this.pending.keySeqs]
         });
         this.pending = this.newPending();
         this.timingEpoch++;
         this.lastTriggerEvent = null;
         if (text.length > 0) this.markEffective(session, true);
         else this.scheduleFlush(session);
         return dropEvent;
      }

      pause(reason = 'pause') {
         if (!this.current || this.paused) return;
         this.paused = true;
         this.timingEpoch++;
         const pauseEvent = this.appendEventTo(this.current, 'pause', { reason });
         this.pending.contextSeqs.push(pauseEvent.seq);
         if (this.current.effective) this.queueSessionWrite(this.current);
      }

      resume(reason = 'resume') {
         if (!this.current || !this.paused) return;
         this.paused = false;
         this.timingEpoch++;
         const resumeEvent = this.appendEventTo(this.current, 'resume', { reason });
         this.pending.contextSeqs.push(resumeEvent.seq);
         if (this.current.effective) this.scheduleFlush(this.current);
      }

      recordCommit(events, meta = {}) {
         if (!Array.isArray(events)) return null;
         if (!events.length) {
            // Punctuation, deletions and duplicate input events do not create a Han
            // association, but their keys must not bleed into the next character.
            const trigger = this.lastTriggerEvent && this.current
               ? this.current.events.find(event => event.seq === this.lastTriggerEvent.seq)
               : null;
            const isOutput = Boolean(trigger && (
               (trigger.type === 'input' && trigger.change?.changed && trigger.change?.inserted) ||
               (trigger.type === 'compositionend' && (trigger.changed || trigger.data))
            ));
            if (isOutput) {
               this.lastOutputBoundary = { seq: trigger.seq, atMs: trigger.atMs, timingEpoch: trigger.timingEpoch };
            }
            this.pending = this.newPending();
            this.lastTriggerEvent = null;
            this.lastBeforeValue = null;
            this.lastValue = this.pad.value || '';
            return null;
         }
         const session = this.current || this.ensureSession();
         if (!session) return null;
         const trigger = this.lastTriggerEvent;
         const triggerEvent = trigger ? session.events.find(event => event.seq === trigger.seq) : null;
         const atMs = trigger ? trigger.atMs : this.atMsFor(session);
         const commitEpoch = trigger ? trigger.timingEpoch : this.timingEpoch;
         const keySeqs = [...this.pending.keySeqs];
         const inputSeqs = [...this.pending.inputSeqs];
         const compositionSeqs = [...this.pending.compositionSeqs];
         const keydowns = keySeqs
            .map(seq => session.events.find(event => event.seq === seq))
            .filter(event => event && event.type === 'keydown');
         const firstKey = keydowns[0] || null;
         const lastKey = keydowns[keydowns.length - 1] || null;
         const timingOmittedReasons = [];
         let previousCommitToFirstKeyMs = null;
         if (!this.lastOutputBoundary) timingOmittedReasons.push('first-commit');
         else if (!firstKey) timingOmittedReasons.push('no-observed-keydown');
         else if (this.lastOutputBoundary.timingEpoch !== firstKey.timingEpoch || firstKey.timingEpoch !== commitEpoch) timingOmittedReasons.push('pause-or-boundary');
         else {
            const delta = PracticeLogModel.roundMs(firstKey.atMs - this.lastOutputBoundary.atMs);
            if (delta >= 0) previousCommitToFirstKeyMs = delta;
            else timingOmittedReasons.push('negative-interval');
         }
         const encodingIntervalsMs = [];
         for (let index = 1; index < keydowns.length; index++) {
            const previous = keydowns[index - 1];
            const current = keydowns[index];
            if (previous.timingEpoch === current.timingEpoch && !previous.repeat && !current.repeat &&
               !PracticeLogModel.isModifierEvent(previous) && !PracticeLogModel.isModifierEvent(current)) {
               const delta = PracticeLogModel.roundMs(current.atMs - previous.atMs);
               if (delta >= 0) encodingIntervalsMs.push(delta);
            }
         }
         let lastKeyToCommitMs = null;
         if (!lastKey) timingOmittedReasons.push('no-observed-keydown');
         else if (lastKey.timingEpoch !== commitEpoch) timingOmittedReasons.push('pause-or-boundary');
         else {
            const delta = PracticeLogModel.roundMs(atMs - lastKey.atMs);
            if (delta >= 0) lastKeyToCommitMs = delta;
            else timingOmittedReasons.push('negative-interval');
         }
         const batch = events.length > 1 || events.some(event => event.batch);
         const characters = events.map(event => ({
            position: event.position,
            expected: event.expected,
            actual: event.actual,
            firstAttempt: Boolean(event.firstAttempt),
            correct: Boolean(event.correct),
            error: Boolean(event.error),
            batch: Boolean(event.batch),
            elapsedMs: event.elapsedMs ?? null,
            threshold: event.threshold ?? session.thresholdMs,
            source: event.source
         }));
         const uncertaintyReasons = [];
         if (batch) uncertaintyReasons.push('multi-character-commit');
         if (!keydowns.length) uncertaintyReasons.push('no-observed-keydown');
         if (keydowns.some(event => !PracticeLogModel.isKnownKey(event.key) && !PracticeLogModel.isKnownCode(event.code))) uncertaintyReasons.push('unknown-key');
         if (!triggerEvent) uncertaintyReasons.push('missing-input-context');
         if (lastKeyToCommitMs === null && keydowns.length) uncertaintyReasons.push('commit-without-contiguous-key-window');
         if (this.compositionActive) uncertaintyReasons.push('composition-still-active');
         const association = batch ? 'group' : compositionSeqs.length ? 'composition' : keydowns.length ? 'keys' : 'none';
         const fields = {
            trackerSessionId: meta.trackerSessionId || null,
            groupId: 'g' + (++this.commitSequence),
            positions: [...new Set(characters.map(item => item.position))],
            characters,
            expected: characters.map(item => item.expected).join(''),
            actual: characters.map(item => item.actual).join(''),
            batch,
            association,
            uncertain: uncertaintyReasons.length > 0,
            uncertaintyReasons: [...new Set(uncertaintyReasons)],
            keySeqs,
            inputSeqs,
            compositionSeqs,
            contextStartSeq: this.pending.startSeq,
            previousCommitSeq: this.lastCommit?.seq ?? null,
            previousCommitToFirstKeyMs,
            encodingIntervalsMs,
            lastKeyToCommitMs,
            timingOmittedReasons: [...new Set(timingOmittedReasons)],
            error: characters.some(item => item.error),
            slow: characters.some(item => item.elapsedMs !== null && item.elapsedMs > item.threshold),
            elapsedMs: characters.length === 1 ? characters[0].elapsedMs : null
         };
         const commitEvent = this.appendEventTo(session, 'commit', fields, { atMs, timingEpoch: commitEpoch });
         this.lastCommit = { seq: commitEvent.seq, atMs: commitEvent.atMs, timingEpoch: commitEvent.timingEpoch };
         this.lastOutputBoundary = { seq: commitEvent.seq, atMs: commitEvent.atMs, timingEpoch: commitEvent.timingEpoch };
         this.pending = this.newPending();
         this.lastTriggerEvent = null;
         this.lastBeforeValue = null;
         this.lastValue = this.pad.value || '';
         if (!session.effective) this.markEffective(session, true);
         else this.queueSessionWrite(session);
         return commitEvent;
      }

      reject(reason, details = {}) {
         if (!this.current) return null;
         const session = this.current;
         this.timingEpoch++;
         const event = this.appendEventTo(session, 'rejection', {
            reason,
            ...details,
            revertedTo: this.pad.value || ''
         });
         this.pending = this.newPending();
         this.lastTriggerEvent = null;
         this.lastBeforeValue = null;
         this.lastValue = this.pad.value || '';
         if (!session.effective) this.markEffective(session, true);
         else this.queueSessionWrite(session);
         return event;
      }

      end(status = 'interrupted', reason = 'restart') {
         const session = this.current;
         if (!session) return null;
         if (this.flushTimer) {
            clearTimeout(this.flushTimer);
            this.flushTimer = null;
         }
         if (!session.effective) {
            this.persistedSeq.delete(session.id);
            this.current = null;
            this.pending = this.newPending();
            this.pressed = new Map();
            this.paused = false;
            this.lastTriggerEvent = null;
            this.lastBeforeValue = null;
            this.compositionActive = false;
            return null;
         }
         const endedAt = new Date().toISOString();
         this.appendEventTo(session, 'end', { status, reason });
         session.status = status;
         session.endReason = reason;
         session.endedAt = endedAt;
         session.lastActivityAt = endedAt;
         session.timingEpochAtEnd = this.timingEpoch;
         if (this.pressed.size > 0) {
            this.endedStates.push({
               session,
               pressed: this.pressed,
               timingEpoch: this.timingEpoch,
               perfStart: this.startPerf
            });
            if (this.endedStates.length > 4) this.endedStates.shift();
         }
         this.current = null;
         this.pending = this.newPending();
         this.pressed = new Map();
         this.paused = false;
         this.lastTriggerEvent = null;
         this.lastBeforeValue = null;
         this.compositionActive = false;
         this.queueSessionWrite(session);
         this.notifyStatus();
         return session;
      }

      finish(status = 'completed', reason = 'completed') {
         return this.end(status, reason);
      }

      onVisibilityChange() {
         if (document.hidden && this.current?.effective) this.flush();
      }

      onPageHide() {
         if (this.current) this.end('interrupted', 'page-refresh');
      }

      installListeners() {
         const capture = { capture: true };
         this.pad.addEventListener('keydown', event => this.onKeyDown(event), capture);
         this.pad.addEventListener('keyup', event => this.onKeyUp(event), capture);
         this.pad.addEventListener('beforeinput', event => this.onBeforeInput(event), capture);
         this.pad.addEventListener('input', event => this.onInput(event), capture);
         this.pad.addEventListener('compositionstart', event => this.onCompositionStart(event), capture);
         this.pad.addEventListener('compositionupdate', event => this.onCompositionUpdate(event), capture);
         this.pad.addEventListener('compositionend', event => this.onCompositionEnd(event), capture);
         this.pad.addEventListener('select', () => this.onSelect(), capture);
         this.pad.addEventListener('paste', event => this.onPaste(event), capture);
         this.pad.addEventListener('drop', event => this.onDrop(event), capture);
         document.addEventListener('visibilitychange', () => this.onVisibilityChange());
         window.addEventListener('pagehide', () => this.onPageHide());
         window.addEventListener('beforeunload', () => this.onPageHide());
      }

      liveMeta(session) {
         const base = PracticeLogModel.summarizeSession(session);
         const meta = PracticeLogModel.stripSessionForMeta(session);
         meta.effective = true;
         meta.summary = base.summary;
         meta.integrity = base.integrity;
         meta.involvedCharacters = base.involvedCharacters;
         meta.eventCount = session.events.length;
         meta.lastSeq = session.lastSeq;
         meta.lastEventAtMs = session.lastEventAtMs;
         meta.eventBytes = session.eventBytes;
         meta.sizeBytes = PracticeLogModel.utf8Length(JSON.stringify(meta)) + meta.eventBytes;
         return meta;
      }

      async listSessions() {
         await this.ready;
         let stored = [];
         try {
            stored = await this.store.listSessions();
         } catch (error) {
            this.lastSaveError = error;
         }
         const byId = new Map(stored.map(meta => [meta.id, meta]));
         for (const session of this.memorySessions.values()) {
            if (!session.effective || this.deletedIds.has(session.id)) continue;
            byId.set(session.id, this.liveMeta(session));
         }
         if (this.current?.effective) byId.set(this.current.id, this.liveMeta(this.current));
         return [...byId.values()].sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')));
      }

      async getSession(id) {
         await this.ready;
         const memory = this.memorySessions.get(id) || (this.current?.id === id ? this.current : null);
         let session = null;
         if (memory && memory.effective) {
            session = PracticeLogModel.clone(memory);
            session.events = PracticeLogModel.sortedEvents(session);
         } else {
            try {
               session = await this.store.getSession(id);
            } catch (error) {
               this.lastSaveError = error;
               this.notifyStatus();
               return null;
            }
         }
         if (!session) return null;
         const analysis = PracticeLogModel.analyzeSession(session);
         return {
            ...session,
            events: PracticeLogModel.sortedEvents(session),
            associations: analysis.associations,
            characterHistory: analysis.characterHistory,
            commitGroups: analysis.commitGroups,
            summary: analysis.summary,
            integrity: analysis.integrity,
            analysis: {
               summary: analysis.summary,
               timing: analysis.timing,
               integrity: analysis.integrity,
               commitGroups: analysis.commitGroups
            }
         };
      }

      async deleteSessions(ids) {
         await this.ready;
         const unique = [...new Set(ids)].filter(Boolean);
         if (!unique.length) return true;
         const deleting = new Set(unique);
         for (const id of unique) this.deletedIds.add(id);
         if (this.current && deleting.has(this.current.id)) {
            if (this.flushTimer) {
               clearTimeout(this.flushTimer);
               this.flushTimer = null;
            }
            this.current = null;
            this.pending = this.newPending();
            this.pressed = new Map();
            this.paused = false;
            this.lastTriggerEvent = null;
            this.lastBeforeValue = null;
            this.compositionActive = false;
         }
         this.endedStates = this.endedStates.filter(state => !deleting.has(state.session.id));
         for (const id of unique) {
            this.memorySessions.delete(id);
            this.persistedSeq.delete(id);
         }
         let success = true;
         this.writeQueue = this.writeQueue.then(async () => {
            try {
               await this.store.removeMany(unique);
               this.lastSaveError = null;
            } catch (error) {
               this.lastSaveError = error;
               success = false;
            }
            this.notifyStatus();
         }).catch(error => {
            this.lastSaveError = error;
            success = false;
            this.notifyStatus();
         });
         await this.writeQueue;
         return success;
      }

      async getUsage() {
         await this.ready;
         let usage = { sessions: 0, bytes: 0 };
         let storedAvailable = true;
         try {
            usage = await this.store.usage();
         } catch (error) {
            storedAvailable = false;
            this.lastSaveError = error;
         }
         const memoryIds = new Set();
         for (const session of this.memorySessions.values()) {
            if (!session.effective || this.deletedIds.has(session.id)) continue;
            memoryIds.add(session.id);
            const persisted = this.persistedSeq.get(session.id) ?? -1;
            if (!storedAvailable || persisted < 0) {
               usage.sessions++;
               usage.bytes += PracticeLogModel.utf8Length(JSON.stringify(this.liveMeta(session))) + session.eventBytes;
            } else if (session.lastSeq > persisted) {
               const extra = session.events.filter(event => event.seq > persisted);
               usage.bytes += extra.reduce((total, event) => total + PracticeLogModel.utf8Length(JSON.stringify(event)) + 1, 0);
            }
         }
         if (this.current?.effective && !memoryIds.has(this.current.id) && !storedAvailable) {
            usage.sessions++;
            usage.bytes += PracticeLogModel.utf8Length(JSON.stringify(this.liveMeta(this.current))) + this.current.eventBytes;
         }
         return { sessions: usage.sessions, bytes: Math.round(usage.bytes) };
      }

      async exportData(ids, format = 'json') {
         await this.ready;
         const logs = [];
         for (const id of ids) {
            const session = await this.getSession(id);
            if (session) logs.push(session);
         }
         logs.sort((a, b) => String(a.startedAt || '').localeCompare(String(b.startedAt || '')));
         if (!logs.length) throw new Error('没有可导出的练习记录');
         const settings = this.getSettings();
         const packet = PracticeLogModel.buildExportPacket(logs, {
            inputMethod: { name: settings.inputMethodName, note: settings.inputMethodNote },
            exportedAt: new Date().toISOString()
         });
         const text = format === 'markdown' ? PracticeLogModel.buildMarkdown(packet) : JSON.stringify(packet, null, 2);
         const date = new Date().toISOString().slice(0, 10);
         const filename = format === 'markdown'
            ? 'typepad-ai-analysis-' + date + '.md'
            : 'typepad-practice-logs-' + date + '.json';
         return {
            text,
            packet,
            bytes: PracticeLogModel.utf8Length(text),
            filename,
            sessionCount: logs.length
         };
      }
   }

   PracticeLogger.sequence = 0;
   PracticeLogger.SETTINGS_KEY = SETTINGS_KEY;
   PracticeLogger.DEFAULT_SETTINGS = DEFAULT_SETTINGS;
   return PracticeLogger;
});
