import type { CandidatePlugin, WorkspaceState } from '../types.ts';

export interface CachedTechEntry {
  slug: string;
  plugin_zip: string;
  has_js: boolean;
  has_react: boolean;
  has_gutenberg: boolean;
  js_file_count: number;
  js_sink_count: number;
  tech_evidence: string;
}

export interface LocalWorkspaceRecord {
  uid: string;
  state: WorkspaceState;
  unmatchedTech: Record<string, CachedTechEntry>;
  lastSyncedAt: number;
  updatedAt: number;
}

const DB_NAME = 'wp_audit_workbench_local';
const DB_VERSION = 1;
const STORE_NAME = 'workspaces';

function openCacheDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'uid' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open local cache DB'));
  });
}

export async function loadCachedWorkspace(uid: string): Promise<LocalWorkspaceRecord | null> {
  try {
    const db = await openCacheDB();
    return await new Promise<LocalWorkspaceRecord | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(uid);
      req.onsuccess = () => resolve((req.result as LocalWorkspaceRecord) || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function saveCachedWorkspace(record: LocalWorkspaceRecord): Promise<void> {
  try {
    const db = await openCacheDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore cache write errors in restricted browsing contexts
  }
}

export function candidateToTechEntry(c: CandidatePlugin): CachedTechEntry {
  return {
    slug: c.slug.toLowerCase(),
    plugin_zip: c.plugin_zip || '',
    has_js: Boolean(c.has_js),
    has_react: Boolean(c.has_react),
    has_gutenberg: Boolean(c.has_gutenberg),
    js_file_count: c.js_file_count ?? 0,
    js_sink_count: c.js_sink_count ?? 0,
    tech_evidence: c.tech_evidence || '',
  };
}
