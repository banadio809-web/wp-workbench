import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromCache,
  getDocs,
  getDocsFromCache,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import type {
  CandidatePlugin,
  NormalizedFinding,
  TriageChecklist,
  TriageStatus,
  WorkbenchSettings,
  WorkspaceState,
  WpOrgMetadata,
} from '../types.ts';
import { db, handleFirestoreError, isQuotaError, OperationType } from './firebase.ts';
import {
  candidateToTechEntry,
  loadCachedWorkspace,
  saveCachedWorkspace,
  type CachedTechEntry,
} from './localWorkspaceCache.ts';

export const DEFAULT_SETTINGS: WorkbenchSettings = {
  toolsDir: 'C:\\Users\\ACER\\Desktop\\phptools',
  prescanScript: 'C:\\Users\\ACER\\Desktop\\phptools\\pyprescan.py',
  techCsvPath: 'C:\\Users\\ACER\\Desktop\\phptools\\plugin_tech_scan.csv',
  zipDir: 'C:\\Users\\ACER\\Downloads\\plugins',
  outDir: 'C:\\Users\\ACER\\Desktop\\wp_scan_out',
  targetPluginDir: 'C:\\Users\\ACER\\Desktop\\wp_scan_out\\extracted',
  skipExcluded: true,
  preferNoAdmin: true,
  topN: 15,
  phpstanLevel: '5',
  phpcsStandard: 'WordPress-Extra',
  psalmTaintAnalysis: true,
  semgrepEnabled: true,
};

const EMPTY_WORKSPACE_STATE: WorkspaceState = {
  candidates: [],
  findings: [],
  wporg: {},
  sources: {},
  settings: { ...DEFAULT_SETTINGS },
};

const CACHE_TTL_MS = 30 * 60 * 1000;
const QUOTA_PAUSE_KEY = 'wp_workbench_quota_paused_until';
const syncedProfilesThisSession = new Set<string>();
const unmatchedTechMemory = new Map<string, Record<string, CachedTechEntry>>();
let cloudQuotaPausedUntil = (() => {
  try {
    const raw = localStorage.getItem(QUOTA_PAUSE_KEY);
    return raw ? Number(raw) || 0 : 0;
  } catch {
    return 0;
  }
})();

export function isCloudQuotaPaused(): boolean {
  return Date.now() < cloudQuotaPausedUntil;
}

function markCloudQuotaPaused(): void {
  // Pause cloud requests for 15 minutes across reloads when free-tier daily quota is hit
  cloudQuotaPausedUntil = Date.now() + 15 * 60 * 1000;
  try {
    localStorage.setItem(QUOTA_PAUSE_KEY, String(cloudQuotaPausedUntil));
  } catch {
    // Ignore storage error
  }
}

export function sanitizeDocId(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || 'item';
}

function clip(val: string | undefined | null, maxLen: number): string {
  return String(val ?? '').slice(0, maxLen);
}

function optInt(val: number | null | undefined): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  return Math.max(0, Math.min(1000000000, Math.floor(val)));
}

function buildSettingsPayload(uid: string, settings: WorkbenchSettings) {
  return {
    ownerId: uid,
    toolsDir: clip(settings.toolsDir, 512),
    prescanScript: clip(settings.prescanScript, 512),
    techCsvPath: clip(settings.techCsvPath, 512),
    zipDir: clip(settings.zipDir, 512),
    outDir: clip(settings.outDir, 512),
    targetPluginDir: clip(settings.targetPluginDir, 512),
    skipExcluded: Boolean(settings.skipExcluded),
    preferNoAdmin: Boolean(settings.preferNoAdmin),
    topN: Math.max(1, Math.min(500, Math.floor(Number(settings.topN) || 15))),
    phpstanLevel: clip(settings.phpstanLevel, 32),
    phpcsStandard: clip(settings.phpcsStandard, 128),
    psalmTaintAnalysis: Boolean(settings.psalmTaintAnalysis),
    semgrepEnabled: Boolean(settings.semgrepEnabled),
    updatedAt: serverTimestamp(),
  };
}

function buildCandidateFields(c: CandidatePlugin) {
  return {
    slug: clip(c.slug, 128) || 'unknown-plugin',
    plugin_zip: clip(c.plugin_zip, 256),
    score: Math.max(0, Math.min(1000, Number(c.score) || 0)),
    categories: clip(c.categories, 512),
    high_priv_gate_present: Boolean(c.high_priv_gate_present),
    entry_points: clip(c.entry_points, 2000),
    high_threat_sinks: clip(c.high_threat_sinks, 2000),
    sqli_sinks: clip(c.sqli_sinks, 2000),
    file: clip(c.file, 512),
    line: Math.max(0, Math.min(1000000, Math.floor(Number(c.line) || 0))),
    version_audited: c.version_audited ? clip(c.version_audited, 64) : null,
    phpstan_count: optInt(c.phpstan_count),
    psalm_count: optInt(c.psalm_count),
    phpcs_count: optInt(c.phpcs_count),
    semgrep_count: optInt(c.semgrep_count),
    has_js: Boolean(c.has_js),
    has_react: Boolean(c.has_react),
    has_gutenberg: Boolean(c.has_gutenberg),
    js_file_count: Math.max(0, Math.min(100000, Math.floor(Number(c.js_file_count) || 0))),
    js_sink_count: Math.max(0, Math.min(100000, Math.floor(Number(c.js_sink_count) || 0))),
    tech_evidence: clip(c.tech_evidence, 1000),
    updatedAt: serverTimestamp(),
  };
}

function buildFindingScanFields(f: NormalizedFinding) {
  return {
    severity: f.severity,
    file_path: clip(f.file_path, 512),
    line: Math.max(1, Math.min(1000000, Math.floor(Number(f.line) || 1))),
    rule_id: clip(f.rule_id, 256),
    message: clip(f.message, 4000),
    snippet: clip(f.snippet, 2000),
    updated_at: clip(f.updated_at || new Date().toISOString(), 64),
    updatedAt: serverTimestamp(),
  };
}

function buildWpOrgPayload(uid: string, meta: WpOrgMetadata) {
  return {
    ownerId: uid,
    slug: clip(meta.slug, 128),
    name: meta.name ? clip(meta.name, 256) : null,
    status: meta.status === 'active' || meta.status === 'closed' ? meta.status : 'not_found',
    active_installs: optInt(meta.active_installs),
    version: meta.version ? clip(meta.version, 64) : null,
    last_updated: meta.last_updated ? clip(meta.last_updated, 64) : null,
    tested: meta.tested ? clip(meta.tested, 64) : null,
    requires_php: meta.requires_php ? clip(meta.requires_php, 64) : null,
    fetched_at: clip(meta.fetched_at || new Date().toISOString(), 64),
    error_message: meta.error_message ? clip(meta.error_message, 256) : null,
    updatedAt: serverTimestamp(),
  };
}

async function listUserSubcollection(
  uid: string,
  subcol: string
): Promise<QueryDocumentSnapshot<DocumentData>[]> {
  const path = `users/${uid}/${subcol}`;
  const results: QueryDocumentSnapshot<DocumentData>[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  const pageSize = 500;

  try {
    for (let page = 0; page < 10; page++) {
      const q: Query<DocumentData> = cursor
        ? query(
            collection(db, 'users', uid, subcol),
            where('ownerId', '==', uid),
            orderBy('__name__'),
            startAfter(cursor),
            limit(pageSize)
          )
        : query(
            collection(db, 'users', uid, subcol),
            where('ownerId', '==', uid),
            orderBy('__name__'),
            limit(pageSize)
          );
      let snap: QuerySnapshot<DocumentData>;
      try {
        snap = await getDocs(q);
      } catch (innerErr) {
        if (isQuotaError(innerErr)) {
          markCloudQuotaPaused();
          try {
            snap = await getDocsFromCache(q);
            if (snap.docs.length === 0) throw innerErr;
          } catch {
            throw innerErr;
          }
        } else {
          throw innerErr;
        }
      }
      results.push(...snap.docs);
      if (snap.docs.length < pageSize) break;
      cursor = snap.docs[snap.docs.length - 1];
    }
    return results;
  } catch (err) {
    if (isQuotaError(err)) {
      markCloudQuotaPaused();
      if (results.length > 0) return results;
      throw err;
    }
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

async function commitOperationsInChunks(
  ops: Array<(batch: ReturnType<typeof writeBatch>) => void>,
  path: string
): Promise<boolean> {
  if (ops.length === 0) return true;
  if (isCloudQuotaPaused()) return false;
  const chunkSize = 400;
  try {
    for (let i = 0; i < ops.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const op of ops.slice(i, i + chunkSize)) {
        op(batch);
      }
      await batch.commit();
    }
    return true;
  } catch (err) {
    if (isQuotaError(err)) {
      markCloudQuotaPaused();
      return false;
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

async function getUnmatchedTechMap(uid: string): Promise<Record<string, CachedTechEntry>> {
  const inMem = unmatchedTechMemory.get(uid);
  if (inMem) return inMem;
  const cached = await loadCachedWorkspace(uid);
  const map = cached?.unmatchedTech || {};
  unmatchedTechMemory.set(uid, map);
  return map;
}

async function updateLocalMirror(
  uid: string,
  state: WorkspaceState,
  options?: { lastSyncedAt?: number; unmatchedTech?: Record<string, CachedTechEntry> }
): Promise<void> {
  const existing = await loadCachedWorkspace(uid);
  const unmatched = options?.unmatchedTech ?? unmatchedTechMemory.get(uid) ?? existing?.unmatchedTech ?? {};
  unmatchedTechMemory.set(uid, unmatched);
  await saveCachedWorkspace({
    uid,
    state,
    unmatchedTech: unmatched,
    lastSyncedAt: options?.lastSyncedAt ?? existing?.lastSyncedAt ?? 0,
    updatedAt: Date.now(),
  });
}

export async function syncUserProfile(user: User): Promise<void> {
  const uid = user.uid;
  if (syncedProfilesThisSession.has(uid) || isCloudQuotaPaused()) return;
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    const snap = await getDoc(ref);
    const email = clip(user.email || `${uid}@users.local`, 320);
    const displayName = clip(user.displayName || email.split('@')[0] || 'Researcher', 128);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        email,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const prev = snap.data();
      if (prev.email !== email || prev.displayName !== displayName) {
        await updateDoc(ref, {
          email,
          displayName,
          updatedAt: serverTimestamp(),
        });
      }
    }
    syncedProfilesThisSession.add(uid);
  } catch (err) {
    if (isQuotaError(err)) {
      markCloudQuotaPaused();
      return;
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadUserWorkspace(
  uid: string,
  options?: { forceCloudSync?: boolean }
): Promise<{ state: WorkspaceState; fromCache: boolean; quotaLimited: boolean }> {
  const cached = await loadCachedWorkspace(uid);
  if (cached?.unmatchedTech) {
    unmatchedTechMemory.set(uid, cached.unmatchedTech);
  }

  const cacheFresh =
    cached !== null &&
    cached.lastSyncedAt > 0 &&
    Date.now() - cached.lastSyncedAt < CACHE_TTL_MS;

  if ((!options?.forceCloudSync && cacheFresh) || isCloudQuotaPaused()) {
    return {
      state: cached?.state || { ...EMPTY_WORKSPACE_STATE },
      fromCache: true,
      quotaLimited: isCloudQuotaPaused(),
    };
  }

  const settingsPath = `users/${uid}/settings/workbench`;
  const settingsRef = doc(db, 'users', uid, 'settings', 'workbench');
  let settings: WorkbenchSettings = { ...(cached?.state?.settings || DEFAULT_SETTINGS) };
  try {
    let settingsSnap;
    try {
      settingsSnap = await getDoc(settingsRef);
    } catch (innerErr) {
      if (isQuotaError(innerErr)) {
        markCloudQuotaPaused();
        settingsSnap = await getDocFromCache(settingsRef).catch(() => null);
        if (!settingsSnap) throw innerErr;
      } else {
        throw innerErr;
      }
    }
    if (settingsSnap.exists()) {
      const d = settingsSnap.data();
      settings = {
        ...DEFAULT_SETTINGS,
        toolsDir: typeof d.toolsDir === 'string' ? d.toolsDir : DEFAULT_SETTINGS.toolsDir,
        prescanScript: typeof d.prescanScript === 'string' ? d.prescanScript : DEFAULT_SETTINGS.prescanScript,
        techCsvPath: typeof d.techCsvPath === 'string' ? d.techCsvPath : DEFAULT_SETTINGS.techCsvPath,
        zipDir: typeof d.zipDir === 'string' ? d.zipDir : DEFAULT_SETTINGS.zipDir,
        outDir: typeof d.outDir === 'string' ? d.outDir : DEFAULT_SETTINGS.outDir,
        targetPluginDir:
          typeof d.targetPluginDir === 'string' ? d.targetPluginDir : DEFAULT_SETTINGS.targetPluginDir,
        skipExcluded: typeof d.skipExcluded === 'boolean' ? d.skipExcluded : DEFAULT_SETTINGS.skipExcluded,
        preferNoAdmin: typeof d.preferNoAdmin === 'boolean' ? d.preferNoAdmin : DEFAULT_SETTINGS.preferNoAdmin,
        topN: typeof d.topN === 'number' ? d.topN : DEFAULT_SETTINGS.topN,
        phpstanLevel: typeof d.phpstanLevel === 'string' ? d.phpstanLevel : DEFAULT_SETTINGS.phpstanLevel,
        phpcsStandard: typeof d.phpcsStandard === 'string' ? d.phpcsStandard : DEFAULT_SETTINGS.phpcsStandard,
        psalmTaintAnalysis:
          typeof d.psalmTaintAnalysis === 'boolean' ? d.psalmTaintAnalysis : DEFAULT_SETTINGS.psalmTaintAnalysis,
        semgrepEnabled: typeof d.semgrepEnabled === 'boolean' ? d.semgrepEnabled : DEFAULT_SETTINGS.semgrepEnabled,
      };
    } else if (!isCloudQuotaPaused()) {
      await setDoc(settingsRef, buildSettingsPayload(uid, settings));
    }
  } catch (err) {
    if (isQuotaError(err)) {
      markCloudQuotaPaused();
      return {
        state: cached?.state || { ...EMPTY_WORKSPACE_STATE },
        fromCache: true,
        quotaLimited: true,
      };
    }
    handleFirestoreError(err, OperationType.GET, settingsPath);
  }

  let candDocs: QueryDocumentSnapshot<DocumentData>[];
  let findingDocs: QueryDocumentSnapshot<DocumentData>[];
  let wporgDocs: QueryDocumentSnapshot<DocumentData>[];
  let sourceDocs: QueryDocumentSnapshot<DocumentData>[];
  try {
    [candDocs, findingDocs, wporgDocs, sourceDocs] = await Promise.all([
      listUserSubcollection(uid, 'candidates'),
      listUserSubcollection(uid, 'findings'),
      listUserSubcollection(uid, 'wporg'),
      listUserSubcollection(uid, 'sources'),
    ]);
  } catch (err) {
    if (isQuotaError(err)) {
      markCloudQuotaPaused();
      return {
        state: cached?.state || { ...EMPTY_WORKSPACE_STATE },
        fromCache: true,
        quotaLimited: true,
      };
    }
    throw err;
  }

  const candidates: CandidatePlugin[] = candDocs.map((snap) => {
    const d = snap.data();
    return {
      id: String(d.id || snap.id),
      slug: String(d.slug || ''),
      plugin_zip: String(d.plugin_zip || ''),
      score: Number(d.score) || 0,
      categories: String(d.categories || ''),
      high_priv_gate_present: Boolean(d.high_priv_gate_present),
      entry_points: String(d.entry_points || ''),
      high_threat_sinks: String(d.high_threat_sinks || ''),
      sqli_sinks: String(d.sqli_sinks || ''),
      file: String(d.file || ''),
      line: typeof d.line === 'number' ? d.line : 1,
      triage_status: (d.triage_status as TriageStatus) || 'New',
      version_audited: d.version_audited || undefined,
      phpstan_count: typeof d.phpstan_count === 'number' ? d.phpstan_count : null,
      psalm_count: typeof d.psalm_count === 'number' ? d.psalm_count : null,
      phpcs_count: typeof d.phpcs_count === 'number' ? d.phpcs_count : null,
      semgrep_count: typeof d.semgrep_count === 'number' ? d.semgrep_count : null,
      has_js: Boolean(d.has_js),
      has_react: Boolean(d.has_react),
      has_gutenberg: Boolean(d.has_gutenberg),
      js_file_count: typeof d.js_file_count === 'number' ? d.js_file_count : 0,
      js_sink_count: typeof d.js_sink_count === 'number' ? d.js_sink_count : 0,
      tech_evidence: String(d.tech_evidence || ''),
    };
  });

  const findings: NormalizedFinding[] = findingDocs.map((snap) => {
    const d = snap.data();
    const cl = d.checklist || {};
    return {
      id: String(d.id || snap.id),
      slug: String(d.slug || ''),
      tool: d.tool,
      severity: d.severity,
      file_path: String(d.file_path || ''),
      line: Number(d.line) || 1,
      rule_id: String(d.rule_id || ''),
      message: String(d.message || ''),
      snippet: d.snippet ? String(d.snippet) : undefined,
      triage_status: (d.triage_status as TriageStatus) || 'New',
      checklist: {
        authGate: Boolean(cl.authGate),
        capabilityCheck: Boolean(cl.capabilityCheck),
        nonceCheck: Boolean(cl.nonceCheck),
        sanitization: Boolean(cl.sanitization),
      },
      notes: String(d.notes || ''),
      updated_at: String(d.updated_at || new Date().toISOString()),
    };
  });

  const wporg: Record<string, WpOrgMetadata> = {};
  for (const snap of wporgDocs) {
    const d = snap.data();
    const slug = String(d.slug || snap.id);
    wporg[slug] = {
      slug,
      name: d.name || undefined,
      status: d.status,
      active_installs: typeof d.active_installs === 'number' ? d.active_installs : null,
      version: d.version || undefined,
      last_updated: d.last_updated || undefined,
      tested: d.tested || undefined,
      requires_php: d.requires_php || undefined,
      fetched_at: String(d.fetched_at || ''),
      error_message: d.error_message || undefined,
    };
  }

  const sources: Record<string, string[]> = {};
  for (const snap of sourceDocs) {
    const d = snap.data();
    const slug = String(d.slug || snap.id);
    sources[slug] = Array.isArray(d.files) ? d.files.map(String) : [];
  }

  const freshState: WorkspaceState = { candidates, findings, wporg, sources, settings };
  await updateLocalMirror(uid, freshState, { lastSyncedAt: Date.now() });
  return { state: freshState, fromCache: false, quotaLimited: false };
}

export async function saveSettingsToFirestore(
  uid: string,
  settings: WorkbenchSettings,
  existingState?: WorkspaceState
): Promise<WorkbenchSettings> {
  const path = `users/${uid}/settings/workbench`;
  const ref = doc(db, 'users', uid, 'settings', 'workbench');
  if (existingState) {
    await updateLocalMirror(uid, { ...existingState, settings: { ...settings } });
  }
  if (isCloudQuotaPaused()) return { ...settings };
  try {
    await setDoc(ref, buildSettingsPayload(uid, settings));
    return { ...settings };
  } catch (err) {
    if (isQuotaError(err)) {
      markCloudQuotaPaused();
      return { ...settings };
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function persistCandidatesAndFindings(
  uid: string,
  incomingCandidates: CandidatePlugin[],
  incomingFindings: NormalizedFinding[],
  existingState: WorkspaceState,
  options?: {
    sourceSlug?: string;
    sourcePaths?: string[];
    wporgMeta?: WpOrgMetadata | null;
    replaceFindingScope?: { slug: string; tool: string };
    replaceFindingScopes?: Array<{ slug: string; tool: string }>;
  }
): Promise<WorkspaceState> {
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  const replaceFindingScopes = [
    ...(options?.replaceFindingScope ? [options.replaceFindingScope] : []),
    ...(options?.replaceFindingScopes || []),
  ];

  const nextCandidatesMap = new Map<string, CandidatePlugin>();
  for (const c of existingState.candidates) {
    nextCandidatesMap.set(sanitizeDocId(c.id), c);
  }

  // Merge existing tech metadata from both candidates and local unmatched tech_csv cache
  const techByKey = new Map<string, CachedTechEntry & { id?: string; triage_status?: TriageStatus }>();
  const unmatchedMap = await getUnmatchedTechMap(uid);
  for (const entry of Object.values(unmatchedMap)) {
    techByKey.set(entry.slug.toLowerCase(), entry);
    if (entry.plugin_zip) techByKey.set(entry.plugin_zip.trim().toLowerCase(), entry);
  }
  for (const c of existingState.candidates) {
    if (c.has_js || c.has_react || c.has_gutenberg || (c.js_file_count ?? 0) > 0 || c.id.startsWith('tech-')) {
      const entry = { ...candidateToTechEntry(c), id: c.id, triage_status: c.triage_status };
      techByKey.set(c.slug.toLowerCase(), entry);
      if (c.plugin_zip) techByKey.set(c.plugin_zip.trim().toLowerCase(), entry);
    }
  }

  for (const rawCand of incomingCandidates) {
    const docId = sanitizeDocId(rawCand.id);
    const prev = nextCandidatesMap.get(docId);
    const matchingTech = !rawCand.id.startsWith('tech-')
      ? techByKey.get(rawCand.plugin_zip.trim().toLowerCase()) || techByKey.get(rawCand.slug.toLowerCase())
      : undefined;

    const merged: CandidatePlugin = {
      ...rawCand,
      id: docId,
      triage_status: prev?.triage_status || matchingTech?.triage_status || rawCand.triage_status || 'New',
      version_audited: prev?.version_audited || rawCand.version_audited,
      has_js: Boolean(rawCand.has_js || prev?.has_js || matchingTech?.has_js),
      has_react: Boolean(rawCand.has_react || prev?.has_react || matchingTech?.has_react),
      has_gutenberg: Boolean(rawCand.has_gutenberg || prev?.has_gutenberg || matchingTech?.has_gutenberg),
      js_file_count: Math.max(rawCand.js_file_count ?? 0, prev?.js_file_count ?? 0, matchingTech?.js_file_count ?? 0),
      js_sink_count: Math.max(rawCand.js_sink_count ?? 0, prev?.js_sink_count ?? 0, matchingTech?.js_sink_count ?? 0),
      tech_evidence: rawCand.tech_evidence || prev?.tech_evidence || matchingTech?.tech_evidence || '',
    };

    if (matchingTech?.id && matchingTech.id.startsWith('tech-') && matchingTech.id !== docId) {
      const techDocId = sanitizeDocId(matchingTech.id);
      nextCandidatesMap.delete(techDocId);
      ops.push((b) => b.delete(doc(db, 'users', uid, 'candidates', techDocId)));
    }

    const ref = doc(db, 'users', uid, 'candidates', docId);
    if (prev) {
      ops.push((b) => b.update(ref, buildCandidateFields(merged)));
    } else {
      ops.push((b) =>
        b.set(ref, {
          ownerId: uid,
          id: docId,
          triage_status: merged.triage_status,
          ...buildCandidateFields(merged),
        })
      );
    }
    nextCandidatesMap.set(docId, merged);
  }

  const nextFindingsMap = new Map<string, NormalizedFinding>();
  const incomingFindingIds = new Set(incomingFindings.map((finding) => sanitizeDocId(finding.id)));
  for (const f of existingState.findings) {
    const fId = sanitizeDocId(f.id);
    if (
      replaceFindingScopes.some((scope) => f.slug === scope.slug && f.tool === scope.tool) &&
      !incomingFindingIds.has(fId)
    ) {
      ops.push((b) => b.delete(doc(db, 'users', uid, 'findings', fId)));
    } else {
      nextFindingsMap.set(fId, f);
    }
  }

  const existingFindingById = new Map(existingState.findings.map((f) => [sanitizeDocId(f.id), f]));
  for (const rawFinding of incomingFindings) {
    const fId = sanitizeDocId(rawFinding.id);
    const prev = existingFindingById.get(fId);
    const merged: NormalizedFinding = prev
      ? {
          ...rawFinding,
          id: fId,
          triage_status: prev.triage_status,
          checklist: prev.checklist,
          notes: prev.notes,
          updated_at: prev.updated_at,
        }
      : { ...rawFinding, id: fId };

    const ref = doc(db, 'users', uid, 'findings', fId);
    if (prev && !options?.replaceFindingScope) {
      ops.push((b) => b.update(ref, buildFindingScanFields(merged)));
    } else {
      ops.push((b) =>
        b.set(ref, {
          ownerId: uid,
          id: fId,
          slug: clip(merged.slug, 128),
          tool: merged.tool,
          triage_status: merged.triage_status,
          checklist: merged.checklist,
          notes: clip(merged.notes, 8000),
          ...buildFindingScanFields(merged),
        })
      );
    }
    nextFindingsMap.set(fId, merged);
  }

  // Recompute static tool counts on affected candidates
  const nextFindings = Array.from(nextFindingsMap.values());
  const counts: Record<string, { phpstan: number; psalm: number; phpcs: number; semgrep: number }> = {};
  for (const f of nextFindings) {
    if (!counts[f.slug]) counts[f.slug] = { phpstan: 0, psalm: 0, phpcs: 0, semgrep: 0 };
    if (f.tool === 'phpstan') counts[f.slug].phpstan++;
    if (f.tool === 'psalm') counts[f.slug].psalm++;
    if (f.tool === 'phpcs') counts[f.slug].phpcs++;
    if (f.tool === 'semgrep') counts[f.slug].semgrep++;
  }

  for (const [cId, cand] of nextCandidatesMap.entries()) {
    const toolSet = counts[cand.slug];
    if (!toolSet) continue;
    const nextPhpstan = toolSet.phpstan > 0 ? toolSet.phpstan : cand.phpstan_count;
    const nextPsalm = toolSet.psalm > 0 ? toolSet.psalm : cand.psalm_count;
    const nextPhpcs = toolSet.phpcs > 0 ? toolSet.phpcs : cand.phpcs_count;
    const nextSemgrep = toolSet.semgrep > 0 ? toolSet.semgrep : cand.semgrep_count;
    if (
      nextPhpstan !== cand.phpstan_count ||
      nextPsalm !== cand.psalm_count ||
      nextPhpcs !== cand.phpcs_count ||
      nextSemgrep !== cand.semgrep_count
    ) {
      const updatedCand: CandidatePlugin = {
        ...cand,
        phpstan_count: nextPhpstan,
        psalm_count: nextPsalm,
        phpcs_count: nextPhpcs,
        semgrep_count: nextSemgrep,
      };
      nextCandidatesMap.set(cId, updatedCand);
      ops.push((b) => b.update(doc(db, 'users', uid, 'candidates', cId), buildCandidateFields(updatedCand)));
    }
  }

  // Source manifest update
  const nextSources = { ...existingState.sources };
  if (options?.sourceSlug && options.sourcePaths) {
    const mergedPaths = Array.from(
      new Set([...(nextSources[options.sourceSlug] || []), ...options.sourcePaths])
    )
      .sort()
      .slice(0, 450);
    nextSources[options.sourceSlug] = mergedPaths;
    const sourceId = sanitizeDocId(options.sourceSlug);
    const ref = doc(db, 'users', uid, 'sources', sourceId);
    const exists = Boolean(existingState.sources[options.sourceSlug]);
    const payload = {
      ownerId: uid,
      slug: clip(options.sourceSlug, 128),
      files: mergedPaths.map((p) => clip(p, 512)),
      updatedAt: serverTimestamp(),
    };
    if (exists) {
      ops.push((b) =>
        b.update(ref, {
          slug: payload.slug,
          files: payload.files,
          updatedAt: payload.updatedAt,
        })
      );
    } else {
      ops.push((b) => b.set(ref, payload));
    }
  }

  // WP.org metadata cache update (never persist transient_error)
  const nextWpOrg = { ...existingState.wporg };
  if (options?.wporgMeta && options.wporgMeta.status !== 'transient_error') {
    const meta = options.wporgMeta;
    const wpId = sanitizeDocId(meta.slug);
    const exists = Boolean(existingState.wporg[meta.slug]);
    const ref = doc(db, 'users', uid, 'wporg', wpId);
    const fullPayload = buildWpOrgPayload(uid, meta);
    if (exists) {
      const { ownerId: _ignored, ...updateFields } = fullPayload;
      ops.push((b) => b.update(ref, updateFields));
    } else {
      ops.push((b) => b.set(ref, fullPayload));
    }
    nextWpOrg[meta.slug] = meta;
  }

  const nextState: WorkspaceState = {
    candidates: Array.from(nextCandidatesMap.values()),
    findings: nextFindings,
    wporg: nextWpOrg,
    sources: nextSources,
    settings: existingState.settings,
  };

  await updateLocalMirror(uid, nextState);
  await commitOperationsInChunks(ops, `users/${uid}/workspace`);

  return nextState;
}

export async function persistTechScanRows(
  uid: string,
  techRows: CandidatePlugin[],
  existingState: WorkspaceState
): Promise<WorkspaceState> {
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  const nextCandidates = existingState.candidates.map((c) => ({ ...c }));
  const bySlug = new Map<string, CandidatePlugin[]>();
  const byZip = new Map<string, CandidatePlugin[]>();
  for (const c of nextCandidates) {
    const arr = bySlug.get(c.slug.toLowerCase()) || [];
    arr.push(c);
    bySlug.set(c.slug.toLowerCase(), arr);
    if (c.plugin_zip) {
      const zKey = c.plugin_zip.trim().toLowerCase();
      const zArr = byZip.get(zKey) || [];
      zArr.push(c);
      byZip.set(zKey, zArr);
    }
  }

  const nextUnmatched = { ...(await getUnmatchedTechMap(uid)) };

  for (const t of techRows) {
    const zipKey = t.plugin_zip ? t.plugin_zip.trim().toLowerCase() : '';
    const slugKey = t.slug.toLowerCase();
    const matches = (zipKey && byZip.get(zipKey)) || bySlug.get(slugKey);
    if (matches && matches.length > 0) {
      for (const existing of matches) {
        existing.has_js = Boolean(t.has_js);
        existing.has_react = Boolean(t.has_react);
        existing.has_gutenberg = Boolean(t.has_gutenberg);
        existing.js_file_count = t.js_file_count ?? 0;
        existing.js_sink_count = Math.max(t.js_sink_count ?? 0, existing.js_sink_count ?? 0);
        existing.tech_evidence = t.tech_evidence || existing.tech_evidence || '';
        const ref = doc(db, 'users', uid, 'candidates', sanitizeDocId(existing.id));
        ops.push((b) => b.update(ref, buildCandidateFields(existing)));
      }
    } else {
      // Cache unmatched plugin_tech_scan.csv entries locally in IndexedDB to avoid writing 12,000+ spare docs into Firestore
      const entry = candidateToTechEntry(t);
      nextUnmatched[slugKey] = entry;
      if (zipKey) nextUnmatched[zipKey] = entry;
    }
  }

  const nextState: WorkspaceState = {
    ...existingState,
    candidates: nextCandidates,
  };

  await updateLocalMirror(uid, nextState, { unmatchedTech: nextUnmatched });
  await commitOperationsInChunks(ops, `users/${uid}/candidates`);

  return nextState;
}

export async function persistWpOrgResults(
  uid: string,
  items: WpOrgMetadata[],
  existingWpOrg: Record<string, WpOrgMetadata>,
  existingState?: WorkspaceState
): Promise<Record<string, WpOrgMetadata>> {
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  const next = { ...existingWpOrg };

  for (const item of items) {
    if (item.status === 'transient_error') continue;
    const wpId = sanitizeDocId(item.slug);
    const ref = doc(db, 'users', uid, 'wporg', wpId);
    const fullPayload = buildWpOrgPayload(uid, item);
    if (existingWpOrg[item.slug]) {
      const { ownerId: _ignored, ...updateFields } = fullPayload;
      ops.push((b) => b.update(ref, updateFields));
    } else {
      ops.push((b) => b.set(ref, fullPayload));
    }
    next[item.slug] = item;
  }

  if (existingState) {
    await updateLocalMirror(uid, { ...existingState, wporg: next });
  }
  await commitOperationsInChunks(ops, `users/${uid}/wporg`);
  return next;
}

export async function updateFindingTriageInFirestore(
  uid: string,
  findingId: string,
  triageStatus: TriageStatus,
  checklist: TriageChecklist,
  notes: string,
  existingState?: WorkspaceState
): Promise<{ updated_at: string }> {
  const docId = sanitizeDocId(findingId);
  const path = `users/${uid}/findings/${docId}`;
  const updatedAtIso = new Date().toISOString();

  if (existingState) {
    const nextFindings = existingState.findings.map((f) =>
      f.id === findingId ? { ...f, triage_status: triageStatus, checklist, notes, updated_at: updatedAtIso } : f
    );
    await updateLocalMirror(uid, { ...existingState, findings: nextFindings });
  }

  if (isCloudQuotaPaused()) return { updated_at: updatedAtIso };

  try {
    await updateDoc(doc(db, 'users', uid, 'findings', docId), {
      triage_status: triageStatus,
      checklist: {
        authGate: Boolean(checklist.authGate),
        capabilityCheck: Boolean(checklist.capabilityCheck),
        nonceCheck: Boolean(checklist.nonceCheck),
        sanitization: Boolean(checklist.sanitization),
      },
      notes: clip(notes, 8000),
      updated_at: updatedAtIso,
      updatedAt: serverTimestamp(),
    });
    return { updated_at: updatedAtIso };
  } catch (err) {
    if (isQuotaError(err)) {
      markCloudQuotaPaused();
      return { updated_at: updatedAtIso };
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateCandidateTriageInFirestore(
  uid: string,
  candidateId: string,
  triageStatus: TriageStatus,
  existingState?: WorkspaceState
): Promise<void> {
  const docId = sanitizeDocId(candidateId);
  const path = `users/${uid}/candidates/${docId}`;

  if (existingState) {
    const nextCandidates = existingState.candidates.map((c) =>
      c.id === candidateId ? { ...c, triage_status: triageStatus } : c
    );
    await updateLocalMirror(uid, { ...existingState, candidates: nextCandidates });
  }

  if (isCloudQuotaPaused()) return;

  try {
    await updateDoc(doc(db, 'users', uid, 'candidates', docId), {
      triage_status: triageStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isQuotaError(err)) {
      markCloudQuotaPaused();
      return;
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function clearUserWorkspaceInFirestore(
  uid: string,
  settings?: WorkbenchSettings
): Promise<void> {
  unmatchedTechMemory.delete(uid);
  await saveCachedWorkspace({
    uid,
    state: {
      ...EMPTY_WORKSPACE_STATE,
      settings: settings ? { ...settings } : { ...DEFAULT_SETTINGS },
    },
    unmatchedTech: {},
    lastSyncedAt: Date.now(),
    updatedAt: Date.now(),
  });

  if (isCloudQuotaPaused()) return;

  try {
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
    const subcollections = ['candidates', 'findings', 'wporg', 'sources'] as const;
    const snapshots = await Promise.all(subcollections.map((sub) => listUserSubcollection(uid, sub)));
    snapshots.forEach((docs, idx) => {
      const sub = subcollections[idx];
      for (const snap of docs) {
        ops.push((b) => b.delete(doc(db, 'users', uid, sub, snap.id)));
      }
    });
    await commitOperationsInChunks(ops, `users/${uid}`);
  } catch (err) {
    if (isQuotaError(err)) {
      markCloudQuotaPaused();
      return;
    }
    throw err;
  }
}
