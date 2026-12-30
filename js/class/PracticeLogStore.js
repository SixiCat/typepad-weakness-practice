define(['PracticeLogModel'], function (PracticeLogModel) {
   const DB_NAME = 'TypePadPracticeLog';
   const DB_VERSION = 1;
   const SESSION_STORE = 'sessions';
   const CHUNK_STORE = 'chunks';
   const CHUNK_SIZE = 100;

   function requestToPromise(request) {
      return new Promise((resolve, reject) => {
         request.onsuccess = () => resolve(request.result);
         request.onerror = () => reject(request.error || new Error('IndexedDB 请求失败'));
      });
   }

   function transactionDone(transaction) {
      return new Promise((resolve, reject) => {
         transaction.oncomplete = () => resolve();
         transaction.onabort = () => reject(transaction.error || new Error('日志存储事务被中止'));
         transaction.onerror = () => reject(transaction.error || new Error('日志存储事务失败'));
      });
   }

   class PracticeLogStore {
      constructor() {
         this.db = null;
         this.queue = Promise.resolve();
         this.ready = this.open();
      }

      open() {
         return new Promise((resolve, reject) => {
            if (typeof indexedDB === 'undefined') {
               reject(new Error('当前浏览器不支持 IndexedDB，按键日志只能保留在内存中'));
               return;
            }
            const request = indexedDB.open(DB_NAME, DB_VERSION);
            request.onupgradeneeded = () => {
               const db = request.result;
               if (!db.objectStoreNames.contains(SESSION_STORE)) {
                  const sessions = db.createObjectStore(SESSION_STORE, { keyPath: 'id' });
                  sessions.createIndex('startedAt', 'startedAt', { unique: false });
               }
               if (!db.objectStoreNames.contains(CHUNK_STORE)) {
                  const chunks = db.createObjectStore(CHUNK_STORE, { keyPath: ['sessionId', 'firstSeq'] });
                  chunks.createIndex('sessionId', 'sessionId', { unique: false });
               }
            };
            request.onerror = () => reject(request.error || new Error('无法打开练习日志数据库'));
            request.onblocked = () => reject(new Error('练习日志数据库被其他窗口占用，请关闭其他窗口后刷新'));
            request.onsuccess = () => {
               this.db = request.result;
               this.db.onversionchange = () => {
                  this.db.close();
                  this.db = null;
               };
               resolve(this.db);
            };
         });
      }

      requireDb() {
         if (!this.db) throw new Error('浏览器本地日志存储不可用');
         return this.db;
      }

      async recoverStale(currentOwner) {
         await this.ready;
         const db = this.requireDb();
         return new Promise((resolve, reject) => {
            const transaction = db.transaction([SESSION_STORE, CHUNK_STORE], 'readwrite');
            const sessions = transaction.objectStore(SESSION_STORE);
            const chunks = transaction.objectStore(CHUNK_STORE);
            const cursorRequest = sessions.openCursor();
            let recovered = 0;
            cursorRequest.onerror = () => reject(cursorRequest.error || new Error('无法检查未结束的练习日志'));
            cursorRequest.onsuccess = () => {
               const cursor = cursorRequest.result;
               if (!cursor) return;
               const meta = cursor.value;
               if (meta && meta.status === 'active' && meta.owner !== currentOwner) {
                  const seq = Number.isInteger(meta.lastSeq) ? meta.lastSeq + 1 : 0;
                  const atMs = Number.isFinite(meta.lastEventAtMs) ? meta.lastEventAtMs : 0;
                  const endedAt = meta.lastActivityAt || new Date().toISOString();
                  const endEvent = {
                     seq,
                     atMs,
                     type: 'end',
                     status: 'interrupted',
                     reason: 'page-refresh',
                     recovered: true,
                     wallAt: endedAt
                  };
                  const updated = {
                     ...meta,
                     status: 'interrupted',
                     endReason: 'page-refresh',
                     endedAt,
                     lastSeq: seq,
                     lastEventAtMs: atMs,
                     eventCount: (meta.eventCount || 0) + 1,
                     eventBytes: (meta.eventBytes || 0) + PracticeLogModel.utf8Length(JSON.stringify(endEvent)),
                     recovered: true,
                     integrity: { ...(meta.integrity || {}), pageRefresh: true },
                     summary: meta.summary ? { ...meta.summary, status: 'interrupted' } : meta.summary
                  };
                  updated.sizeBytes = PracticeLogModel.utf8Length(JSON.stringify(PracticeLogModel.stripSessionForMeta(updated))) + updated.eventBytes;
                  cursor.update(updated);
                  chunks.put({ sessionId: updated.id, firstSeq: seq, lastSeq: seq, events: [endEvent] });
                  recovered++;
               }
               cursor.continue();
            };
            transactionDone(transaction).then(() => resolve(recovered), reject);
         });
      }

      async listSessions() {
         await this.ready;
         const db = this.requireDb();
         const transaction = db.transaction(SESSION_STORE, 'readonly');
         const done = transactionDone(transaction);
         const request = transaction.objectStore(SESSION_STORE).getAll();
         const metas = await requestToPromise(request);
         await done;
         return metas.sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')));
      }

      async getSession(id) {
         await this.ready;
         const db = this.requireDb();
         return new Promise((resolve, reject) => {
            const transaction = db.transaction([SESSION_STORE, CHUNK_STORE], 'readonly');
            const metaRequest = transaction.objectStore(SESSION_STORE).get(id);
            const chunksRequest = transaction.objectStore(CHUNK_STORE).index('sessionId').getAll(id);
            let meta;
            let chunks;
            metaRequest.onerror = () => reject(metaRequest.error || new Error('读取练习日志失败'));
            chunksRequest.onerror = () => reject(chunksRequest.error || new Error('读取练习事件失败'));
            metaRequest.onsuccess = () => { meta = metaRequest.result; };
            chunksRequest.onsuccess = () => { chunks = chunksRequest.result; };
            transactionDone(transaction).then(() => {
               if (!meta) {
                  resolve(null);
                  return;
               }
               const bySeq = new Map();
               for (const chunk of (chunks || []).sort((a, b) => a.firstSeq - b.firstSeq)) {
                  for (const event of chunk.events || []) {
                     if (event && Number.isInteger(event.seq)) bySeq.set(event.seq, event);
                  }
               }
               const events = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
               resolve({ ...meta, events });
            }, reject);
         });
      }

      async save(meta, events = []) {
         await this.ready;
         const db = this.requireDb();
         const snapshotMeta = PracticeLogModel.clone(meta);
         const snapshotEvents = PracticeLogModel.clone(events).sort((a, b) => a.seq - b.seq);
         return new Promise((resolve, reject) => {
            const transaction = db.transaction([SESSION_STORE, CHUNK_STORE], 'readwrite');
            transaction.objectStore(SESSION_STORE).put(snapshotMeta);
            const chunkStore = transaction.objectStore(CHUNK_STORE);
            for (let index = 0; index < snapshotEvents.length; index += CHUNK_SIZE) {
               const slice = snapshotEvents.slice(index, index + CHUNK_SIZE);
               chunkStore.put({
                  sessionId: snapshotMeta.id,
                  firstSeq: slice[0].seq,
                  lastSeq: slice[slice.length - 1].seq,
                  events: slice
               });
            }
            transactionDone(transaction).then(resolve, reject);
         });
      }

      async removeMany(ids) {
         await this.ready;
         const db = this.requireDb();
         const uniqueIds = [...new Set(ids)];
         if (!uniqueIds.length) return;
         return new Promise((resolve, reject) => {
            const transaction = db.transaction([SESSION_STORE, CHUNK_STORE], 'readwrite');
            const sessionStore = transaction.objectStore(SESSION_STORE);
            const chunkStore = transaction.objectStore(CHUNK_STORE);
            const index = chunkStore.index('sessionId');
            for (const id of uniqueIds) {
               sessionStore.delete(id);
               const cursorRequest = index.openCursor(IDBKeyRange.only(id));
               cursorRequest.onerror = () => reject(cursorRequest.error || new Error('删除练习事件失败'));
               cursorRequest.onsuccess = () => {
                  const cursor = cursorRequest.result;
                  if (cursor) {
                     cursor.delete();
                     cursor.continue();
                  }
               };
            }
            transactionDone(transaction).then(resolve, reject);
         });
      }

      async remove(id) {
         return this.removeMany([id]);
      }

      async usage() {
         await this.ready;
         const db = this.requireDb();
         const transaction = db.transaction(SESSION_STORE, 'readonly');
         const done = transactionDone(transaction);
         const metas = await requestToPromise(transaction.objectStore(SESSION_STORE).getAll());
         await done;
         let bytes = 0;
         for (const meta of metas) {
            if (Number.isFinite(meta.sizeBytes) && meta.sizeBytes > 0) bytes += meta.sizeBytes;
            else bytes += PracticeLogModel.utf8Length(JSON.stringify(meta));
         }
         return { sessions: metas.length, bytes: Math.round(bytes * 1.08) };
      }

      close() {
         if (this.db) {
            this.db.close();
            this.db = null;
         }
      }
   }

   PracticeLogStore.DB_NAME = DB_NAME;
   return PracticeLogStore;
});
