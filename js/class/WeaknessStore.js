define(['WeaknessModel'], function (WeaknessModel) {
   class WeaknessStore {
      constructor(onError) {
         this.onError = onError;
         this.queue = Promise.resolve();
         this.ready = this.open().catch(error => { this.onError(error); return WeaknessModel.empty(); });
      }
      open() {
         return new Promise((resolve, reject) => {
            const request = indexedDB.open('TypePadWeakness', 1);
            request.onupgradeneeded = () => request.result.createObjectStore('book');
            request.onerror = () => reject(request.error);
            request.onblocked = () => reject(new Error('字库被其他窗口占用，请关闭其他窗口后刷新。'));
            request.onsuccess = () => {
               this.db = request.result;
               this.db.onversionchange = () => { this.db.close(); this.db = null; };
               const read = this.db.transaction('book').objectStore('book').get('state');
               read.onerror = () => reject(read.error);
               read.onsuccess = () => {
                  try { resolve(read.result ? WeaknessModel.validate(read.result) : WeaknessModel.empty()); }
                  catch (error) { this.db.close(); this.db = null; reject(error); }
               };
            };
         });
      }
      save(state) {
         const snapshot = JSON.parse(JSON.stringify(state));
         const operation = this.queue.then(() => new Promise((resolve, reject) => {
            if (!this.db) return reject(new Error('浏览器本地存储不可用'));
            const transaction = this.db.transaction('book', 'readwrite');
            transaction.objectStore('book').put(snapshot, 'state');
            transaction.oncomplete = () => resolve();
            transaction.onabort = () => reject(transaction.error || new Error('保存被中断'));
            transaction.onerror = () => {};
         }));
         this.queue = operation.catch(error => this.onError(error));
         return operation;
      }
   }
   return WeaknessStore;
});
