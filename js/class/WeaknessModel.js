(function (factory) {
   if (typeof define === 'function' && define.amd) define(['TypingTracker'], factory);
   else if (typeof module === 'object') module.exports = factory(require('./TypingTracker'));
})(function (TypingTracker) {
   const multipliers = { sensitive: 1.5, standard: 1.8, relaxed: 2.2 };
   const empty = () => ({ version: 1, sensitivity: 'standard', baseline: [], characters: [] });
   const clone = value => JSON.parse(JSON.stringify(value));
   class WeaknessModel {
      constructor(state = empty()) { this.state = state; }
      threshold() {
         if (this.state.baseline.length < 30) return 1500;
         const sorted = [...this.state.baseline].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
         const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
         return Math.max(300, median * multipliers[this.state.sensitivity]);
      }
      apply(event) {
         let item = this.state.characters.find(row => row.character === event.expected);
         if (!item) {
            item = { character: event.expected, attempts: 0, errors: 0, slow: 0, samples: [], lastSeen: 0, lastWrong: '', streak: 0, mastered: false };
            this.state.characters.push(item);
         }
         if (event.firstAttempt) item.attempts++;
         const slow = event.elapsedMs !== null && event.elapsedMs > event.threshold;
         if (event.error) { item.errors++; item.lastWrong = event.actual; }
         if (slow) item.slow++;
         if (event.elapsedMs !== null) {
            item.samples.push(event.elapsedMs);
            item.samples = item.samples.slice(-20);
            if (event.source === 'normal') {
               this.state.baseline.push(event.elapsedMs);
               this.state.baseline = this.state.baseline.slice(-200);
            }
         }
         if (event.error || slow) { item.mastered = false; item.streak = 0; }
         if (event.source === 'practice' && event.firstAttempt) {
            if (event.correct && !event.batch && event.elapsedMs !== null && !slow) {
               item.streak = Math.min(3, item.streak + 1);
               if (item.streak >= 3) item.mastered = true;
            } else item.streak = 0;
         }
         item.lastSeen = Date.now();
         return item;
      }
      rows(filter = 'all') {
         return this.state.characters.filter(item => {
            if (!item.errors && !item.slow) return false;
            if (filter === 'mastered') return item.mastered;
            if (item.mastered) return false;
            return filter === 'errors' ? item.errors > 0 : filter === 'slow' ? item.slow > 0 : true;
         }).sort((a, b) => b.errors - a.errors || b.slow - a.slow || b.lastSeen - a.lastSeen);
      }
      round(filter = 'all', selected = null, random = Math.random) {
         const rows = this.rows(filter).filter(row => !selected || selected.includes(row.character)).slice(0, 10);
         const remaining = rows.map(row => ({ character: row.character, count: 3 }));
         const result = [];
         while (remaining.some(row => row.count)) {
            const available = remaining.filter(row => row.count);
            const different = available.filter(row => row.character !== result[result.length - 1]);
            const pool = different.length ? different : available;
            const max = Math.max(...pool.map(row => row.count));
            const candidates = pool.filter(row => row.count === max);
            const next = candidates[Math.floor(random() * candidates.length)];
            result.push(next.character); next.count--;
         }
         return result;
      }
      export() { return clone(this.state); }
      static validate(value) {
         const fail = () => { throw new Error('备份格式无效或版本不受支持，原字库未改变。'); };
         const count = n => Number.isSafeInteger(n) && n >= 0;
         const samples = (list, max) => Array.isArray(list) && list.length <= max && list.every(n => Number.isFinite(n) && n > 0 && n <= 10000);
         if (!value || value.version !== 1 || !Object.hasOwn(multipliers, value.sensitivity) || !samples(value.baseline, 200) || !Array.isArray(value.characters) || value.characters.length > 100000) fail();
         const seen = new Set();
         const characters = value.characters.map(item => {
            if (!item || !TypingTracker.isHan(item.character) || seen.has(item.character) ||
               !['attempts', 'errors', 'slow', 'lastSeen', 'streak'].every(key => count(item[key])) ||
               item.streak > 3 || typeof item.mastered !== 'boolean' || typeof item.lastWrong !== 'string' ||
               Array.from(item.lastWrong).length > 1 || !samples(item.samples, 20)) fail();
            seen.add(item.character);
            return { character: item.character, attempts: item.attempts, errors: item.errors, slow: item.slow, samples: [...item.samples], lastSeen: item.lastSeen, lastWrong: item.lastWrong, streak: item.streak, mastered: item.mastered };
         });
         return { version: 1, sensitivity: value.sensitivity, baseline: [...value.baseline], characters };
      }
   }
   WeaknessModel.empty = empty;
   return WeaknessModel;
});
