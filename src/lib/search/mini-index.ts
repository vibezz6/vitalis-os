import MiniSearch, { type Options as MiniSearchOptions } from 'minisearch';

export interface MiniSearchCorpusDoc {
  id: string;
  kind: string;
  title: string;
  subtitle: string;
  href: string;
  badge?: string;
  date?: string;
  body: string;
  tagsText: string;
  pinned?: boolean;
}

export interface MiniSearchHit {
  id: string;
  score: number;
}

const MINI_OPTIONS: MiniSearchOptions<MiniSearchCorpusDoc> = {
  idField: 'id',
  fields: ['title', 'tagsText', 'body', 'subtitle'],
  storeFields: ['id', 'kind', 'title', 'subtitle', 'href', 'badge', 'date', 'pinned'],
  searchOptions: {
    boost: { title: 4, tagsText: 3, subtitle: 1.5, body: 1 },
    prefix: true,
    fuzzy: (term) => (term.length >= 4 ? 0.2 : false),
    combineWith: 'AND',
  },
};

export function createMiniSearchEngine(docs: MiniSearchCorpusDoc[]): MiniSearch<MiniSearchCorpusDoc> {
  const engine = new MiniSearch<MiniSearchCorpusDoc>(MINI_OPTIONS);
  if (docs.length > 0) {
    engine.addAll(docs);
  }
  return engine;
}

export function queryMiniSearchEngine(
  engine: MiniSearch<MiniSearchCorpusDoc>,
  rawQuery: string,
  limit = 24,
): MiniSearchHit[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];
  const normalized = trimmed.replace(/(^|\s)#([a-zA-Z0-9_-]+)/g, '$1$2');
  const results = engine.search(normalized);
  return results.slice(0, Math.max(0, limit)).map((hit) => ({
    id: String(hit.id),
    score: hit.score,
  }));
}

export function serializeMiniSearchEngine(engine: MiniSearch<MiniSearchCorpusDoc>): string {
  return JSON.stringify(engine);
}

export function hydrateMiniSearchEngine(json: string): MiniSearch<MiniSearchCorpusDoc> | null {
  try {
    return MiniSearch.loadJSON<MiniSearchCorpusDoc>(json, MINI_OPTIONS);
  } catch {
    return null;
  }
}

const IDB_DB_NAME = 'malexos-search-v32';
const IDB_STORE_NAME = 'snapshots';
const IDB_SNAPSHOT_KEY = 'mini-index-v1';

function openSearchDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveMiniIndexSnapshot(serialized: string): Promise<void> {
  const db = await openSearchDB();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      tx.objectStore(IDB_STORE_NAME).put(serialized, IDB_SNAPSHOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadMiniIndexSnapshot(): Promise<string | null> {
  const db = await openSearchDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const req = tx.objectStore(IDB_STORE_NAME).get(IDB_SNAPSHOT_KEY);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}
