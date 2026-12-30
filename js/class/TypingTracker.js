(function (factory) {
   if (typeof define === 'function' && define.amd) define([], factory);
   else if (typeof module === 'object') module.exports = factory();
})(function () {
   const isHan = value => /^\p{Script=Han}$/u.test(value);

   // Pure input state machine: DOM events are normalized by WeaknessController.
   class TypingTracker {
      constructor(onEvent, clock = () => performance.now()) {
         this.onEvent = onEvent;
         this.clock = clock;
         this.reset('', 'normal', 1500);
      }
      reset(target, source, threshold) {
         this.sessionId = `${Date.now()}-${TypingTracker.sequence++}`;
         this.target = Array.from(target);
         this.source = source;
         this.threshold = threshold;
         this.previous = [];
         this.seen = new Set();
         this.errors = new Set();
         this.boundary = null;
         this.invalidNext = false;
         this.composing = false;
      }
      key() {
         if (this.boundary === null) this.boundary = this.clock();
      }
      pause() {
         this.boundary = null;
         this.invalidNext = true;
      }
      commit(value, { pasted = false, composing = false } = {}) {
         if (composing || this.composing) return [];
         // Old Wubi engines expose trailing Latin preedit codes in the textarea.
         const next = Array.from(value.replace(/[a-zA-Z']+$/, ''));
         const before = this.previous;
         let start = 0;
         while (start < before.length && start < next.length && before[start] === next[start]) start++;
         if (start === before.length && start === next.length) return [];
         let oldEnd = before.length, newEnd = next.length;
         while (oldEnd > start && newEnd > start && before[oldEnd - 1] === next[newEnd - 1]) { oldEnd--; newEnd--; }
         this.previous = next;
         const now = this.clock();
         if (pasted) {
            for (let i = start; i < newEnd; i++) this.seen.add(i);
            this.pause();
            return [];
         }
         if (newEnd === start) {
            this.pause();
            return [];
         }
         const single = newEnd - start === 1;
         const duration = this.boundary === null ? null : now - this.boundary;
         const elapsed = !this.invalidNext && duration > 0 && duration <= 10000 && single ? duration : null;
         this.boundary = now;
         this.invalidNext = false;
         const events = [];
         for (let position = start; position < newEnd; position++) {
            const expected = this.target[position], actual = next[position];
            if (!isHan(expected)) continue;
            const firstAttempt = !this.seen.has(position);
            const correct = expected === actual;
            const error = !correct && !this.errors.has(position);
            this.seen.add(position);
            if (error) this.errors.add(position);
            const event = {
               sessionId: this.sessionId, position, expected, actual, source: this.source,
               firstAttempt, correct, error, batch: !single, threshold: this.threshold,
               elapsedMs: firstAttempt && correct ? elapsed : null
            };
            events.push(event);
            this.onEvent(event);
         }
         return events;
      }
   }
   TypingTracker.sequence = 0;
   TypingTracker.isHan = isHan;
   return TypingTracker;
});
