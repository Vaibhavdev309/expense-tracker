/* =========================================================
   db.js — tiny promise wrapper around IndexedDB
   The rest of the app only calls DB.* and never touches
   IndexedDB directly (a "repository" layer).

   Database: "expense-tracker"
     ├─ store "transactions"  (keyPath: id, index on date)
     └─ store "settings"      (key/value, e.g. budget)
   ========================================================= */

const DB = (() => {
  const DB_NAME = "expense-tracker";
  const DB_VERSION = 1;
  let dbPromise;

  // Open once and reuse the same connection.
  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      // Runs only when the DB is new or DB_VERSION goes up — this is our "schema migration".
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("transactions")) {
          const store = db.createObjectStore("transactions", { keyPath: "id" });
          store.createIndex("by_date", "date");
        }
        if (!db.objectStoreNames.contains("settings")) {
          db.createObjectStore("settings");
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  // Run one operation inside a transaction and wait for it to commit.
  async function run(storeName, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = fn(store);
      let result;
      if (req) req.onsuccess = () => (result = req.result);
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  return {
    // transactions
    getAll: () => run("transactions", "readonly", (s) => s.getAll()),
    put: (tx) => run("transactions", "readwrite", (s) => s.put(tx)), // insert or update
    remove: (id) => run("transactions", "readwrite", (s) => s.delete(id)),
    clear: () => run("transactions", "readwrite", (s) => s.clear()),
    putMany: (list) =>
      run("transactions", "readwrite", (s) => {
        list.forEach((t) => s.put(t)); // all in ONE transaction → all or nothing
      }),

    // settings (key/value)
    getSetting: (key) => run("settings", "readonly", (s) => s.get(key)),
    setSetting: (key, value) => run("settings", "readwrite", (s) => s.put(value, key)),
  };
})();
