import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  CandidatePlugin,
  NormalizedFinding,
  TriageChecklist,
  TriageStatus,
  WorkbenchSettings,
  WorkspaceState,
  WpOrgMetadata,
} from '../src/types.ts';
import { normalizeSlug } from './parsers.ts';

const DATA_ROOT = path.resolve(process.cwd(), '.workbench_data');
const WORKSPACE_FILE = path.join(DATA_ROOT, 'workspace.json');
const SOURCES_ROOT = path.join(DATA_ROOT, 'sources');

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

function emptyWorkspace(): WorkspaceState {
  return {
    candidates: [],
    findings: [],
    wporg: {},
    sources: {},
    settings: { ...DEFAULT_SETTINGS },
  };
}

let writeQueue: Promise<void> = Promise.resolve();

export async function ensureDataDirs(): Promise<void> {
  await fs.mkdir(DATA_ROOT, { recursive: true });
  await fs.mkdir(SOURCES_ROOT, { recursive: true });
}

export async function readWorkspace(): Promise<WorkspaceState> {
  await ensureDataDirs();
  try {
    const raw = await fs.readFile(WORKSPACE_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return {
      candidates: Array.isArray(parsed?.candidates) ? parsed.candidates : [],
      findings: Array.isArray(parsed?.findings) ? parsed.findings : [],
      wporg: parsed?.wporg && typeof parsed.wporg === 'object' ? parsed.wporg : {},
      sources: parsed?.sources && typeof parsed.sources === 'object' ? parsed.sources : {},
      settings: { ...DEFAULT_SETTINGS, ...(parsed?.settings || {}) },
    };
  } catch {
    return emptyWorkspace();
  }
}

export async function writeWorkspace(state: WorkspaceState): Promise<void> {
  await ensureDataDirs();
  const task = writeQueue.then(async () => {
    const tmp = `${WORKSPACE_FILE}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(state, null, 2), 'utf-8');
    await fs.rename(tmp, WORKSPACE_FILE);
  });
  writeQueue = task.catch(() => undefined);
  return task;
}

function resolveSlugDir(rawSlug: string): { slug: string; dir: string } {
  const slug = normalizeSlug(rawSlug);
  const resolved = path.resolve(SOURCES_ROOT, slug);
  if (!resolved.startsWith(SOURCES_ROOT + path.sep)) {
    throw new Error('Invalid plugin slug path');
  }
  return { slug, dir: resolved };
}

export function resolveSourceFile(rawSlug: string, relFilePath: string): string {
  const { dir: slugDir } = resolveSlugDir(rawSlug);
  const cleanRel = relFilePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(slugDir, cleanRel);
  if (!resolved.startsWith(slugDir + path.sep)) {
    throw new Error('Path traversal denied');
  }
  return resolved;
}

export async function savePluginSources(
  rawSlug: string,
  files: Record<string, string>
): Promise<string[]> {
  const { slug, dir: slugDir } = resolveSlugDir(rawSlug);
  await fs.mkdir(slugDir, { recursive: true });
  const savedPaths: string[] = [];

  for (const [relPath, content] of Object.entries(files)) {
    const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanRel || cleanRel.includes('..')) {
      continue;
    }
    const targetPath = path.resolve(slugDir, cleanRel);
    if (!targetPath.startsWith(slugDir + path.sep)) {
      continue;
    }
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, content, 'utf-8');
    savedPaths.push(cleanRel);
  }

  return savedPaths.sort();
}

export async function readPluginSourceFile(
  rawSlug: string,
  relFilePath: string
): Promise<string | null> {
  try {
    const targetPath = resolveSourceFile(rawSlug, relFilePath);
    return await fs.readFile(targetPath, 'utf-8');
  } catch {
    return null;
  }
}

const SCANNABLE_PHP_EXT_RE = /\.(?:php|inc|phtml)$/i;
const SCANNABLE_NON_PHP_EXT_RE = /\.(?:js|jsx|ts|tsx|mjs|json)$/i;
const INDEXABLE_TEXT_EXT_RE = /\.(?:php|inc|phtml|js|jsx|ts|tsx|mjs|json|txt|md)$/i;

async function walkPluginDirectory(
  rootDir: string,
  currentDir: string,
  relPrefix: string,
  outPaths: string[],
  maxFiles: number
): Promise<void> {
  if (outPaths.length >= maxFiles) return;
  const entries = await fs.readdir(currentDir, { withFileTypes: true }).catch(() => []);
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (outPaths.length >= maxFiles) break;
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.svn') {
      continue;
    }
    const nextRel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      await walkPluginDirectory(rootDir, fullPath, nextRel, outPaths, maxFiles);
    } else if (entry.isFile() && INDEXABLE_TEXT_EXT_RE.test(entry.name)) {
      outPaths.push(nextRel);
    }
  }
}

export async function listStagedLocalPlugins(): Promise<Array<{ slug: string; fileCount: number }>> {
  await ensureDataDirs();
  const entries = await fs.readdir(SOURCES_ROOT, { withFileTypes: true }).catch(() => []);
  const out: Array<{ slug: string; fileCount: number }> = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const slugDir = path.join(SOURCES_ROOT, entry.name);
    const paths: string[] = [];
    await walkPluginDirectory(slugDir, slugDir, '', paths, 450);
    if (paths.length > 0) {
      out.push({ slug: entry.name, fileCount: paths.length });
    }
  }
  return out.sort((a, b) => a.slug.localeCompare(b.slug));
}

export async function loadPluginSourcesMap(rawSlug: string): Promise<{
  slug: string;
  phpFiles: Record<string, string>;
  nonPhpFiles: Record<string, string>;
  allFiles: Record<string, string>;
  savedPaths: string[];
} | null> {
  const { slug, dir: slugDir } = resolveSlugDir(rawSlug);
  const stat = await fs.stat(slugDir).catch(() => null);
  if (!stat || !stat.isDirectory()) return null;

  const relPaths: string[] = [];
  await walkPluginDirectory(slugDir, slugDir, '', relPaths, 450);
  if (relPaths.length === 0) return null;

  const phpFiles: Record<string, string> = {};
  const nonPhpFiles: Record<string, string> = {};
  const allFiles: Record<string, string> = {};

  for (const rel of relPaths) {
    const abs = path.join(slugDir, rel);
    const fStat = await fs.stat(abs).catch(() => null);
    if (!fStat || fStat.size > 512 * 1024) continue;
    const text = await fs.readFile(abs, 'utf-8').catch(() => null);
    if (text === null) continue;
    allFiles[rel] = text;
    if (SCANNABLE_PHP_EXT_RE.test(rel)) {
      phpFiles[rel] = text;
    } else if (SCANNABLE_NON_PHP_EXT_RE.test(rel)) {
      nonPhpFiles[rel] = text;
    }
  }

  return {
    slug,
    phpFiles,
    nonPhpFiles,
    allFiles,
    savedPaths: Object.keys(allFiles).sort(),
  };
}

export async function mergeFindings(
  incoming: NormalizedFinding[],
  replaceSlugTool?: { slug: string; tool: string }
): Promise<WorkspaceState> {
  const state = await readWorkspace();
  const existingById = new Map(state.findings.map((f) => [f.id, f]));

  if (replaceSlugTool) {
    state.findings = state.findings.filter(
      (f) => !(f.slug === replaceSlugTool.slug && f.tool === replaceSlugTool.tool)
    );
  }

  for (const f of incoming) {
    const prev = existingById.get(f.id);
    if (prev) {
      // Preserve manual triage status & researcher notes across re-scans
      const merged: NormalizedFinding = {
        ...f,
        triage_status: prev.triage_status,
        checklist: prev.checklist,
        notes: prev.notes,
        updated_at: prev.updated_at,
      };
      const idx = state.findings.findIndex((x) => x.id === f.id);
      if (idx >= 0) state.findings[idx] = merged;
      else state.findings.push(merged);
    } else {
      state.findings.push(f);
    }
  }

  recomputeCandidateToolCounts(state);
  await writeWorkspace(state);
  return state;
}

export function recomputeCandidateToolCounts(state: WorkspaceState): void {
  const counts: Record<string, { phpstan: number; psalm: number; phpcs: number; semgrep: number }> = {};
  for (const f of state.findings) {
    if (!counts[f.slug]) {
      counts[f.slug] = { phpstan: 0, psalm: 0, phpcs: 0, semgrep: 0 };
    }
    if (f.tool === 'phpstan') counts[f.slug].phpstan++;
    if (f.tool === 'psalm') counts[f.slug].psalm++;
    if (f.tool === 'phpcs') counts[f.slug].phpcs++;
    if (f.tool === 'semgrep') counts[f.slug].semgrep++;
  }

  state.candidates = state.candidates.map((c) => {
    const toolSet = counts[c.slug];
    if (!toolSet) return c;
    return {
      ...c,
      phpstan_count: toolSet.phpstan > 0 ? toolSet.phpstan : c.phpstan_count,
      psalm_count: toolSet.psalm > 0 ? toolSet.psalm : c.psalm_count,
      phpcs_count: toolSet.phpcs > 0 ? toolSet.phpcs : c.phpcs_count,
      semgrep_count: toolSet.semgrep > 0 ? toolSet.semgrep : c.semgrep_count,
    };
  });
}

export async function mergeCandidates(
  candidates: CandidatePlugin[],
  findings: NormalizedFinding[]
): Promise<WorkspaceState> {
  const state = await readWorkspace();
  const byId = new Map(state.candidates.map((c) => [c.id, c]));
  for (const c of candidates) {
    const prev = byId.get(c.id);
    if (prev) {
      byId.set(c.id, {
        ...prev,
        ...c,
        triage_status: prev.triage_status,
        version_audited: prev.version_audited,
      });
    } else {
      byId.set(c.id, c);
    }
  }
  state.candidates = Array.from(byId.values());

  const fById = new Map(state.findings.map((f) => [f.id, f]));
  for (const f of findings) {
    const prev = fById.get(f.id);
    if (prev) {
      fById.set(f.id, {
        ...f,
        triage_status: prev.triage_status,
        checklist: prev.checklist,
        notes: prev.notes,
        updated_at: prev.updated_at,
      });
    } else {
      fById.set(f.id, f);
    }
  }
  state.findings = Array.from(fById.values());
  recomputeCandidateToolCounts(state);
  await writeWorkspace(state);
  return state;
}

export async function mergeTechCandidates(techRows: CandidatePlugin[]): Promise<WorkspaceState> {
  const state = await readWorkspace();
  const bySlug = new Map<string, CandidatePlugin[]>();
  for (const c of state.candidates) {
    const arr = bySlug.get(c.slug) || [];
    arr.push(c);
    bySlug.set(c.slug, arr);
  }

  for (const t of techRows) {
    const existingList = bySlug.get(t.slug);
    if (existingList && existingList.length > 0) {
      for (const existing of existingList) {
        existing.has_js = t.has_js;
        existing.has_react = t.has_react;
        existing.has_gutenberg = t.has_gutenberg;
        existing.js_file_count = t.js_file_count;
        existing.js_sink_count = t.js_sink_count || existing.js_sink_count;
        existing.tech_evidence = t.tech_evidence;
      }
    } else {
      state.candidates.push(t);
      bySlug.set(t.slug, [t]);
    }
  }

  await writeWorkspace(state);
  return state;
}

export async function updateWpOrgCache(items: WpOrgMetadata[]): Promise<WorkspaceState> {
  const state = await readWorkspace();
  for (const item of items) {
    // Critical bugfix from original script: never persist transient_error as permanent cache
    if (item.status !== 'transient_error') {
      state.wporg[item.slug] = item;
    }
  }
  await writeWorkspace(state);
  return state;
}

export async function updateFindingTriage(
  findingId: string,
  triageStatus: TriageStatus,
  checklist: TriageChecklist,
  notes: string
): Promise<NormalizedFinding | null> {
  const state = await readWorkspace();
  const idx = state.findings.findIndex((f) => f.id === findingId);
  if (idx === -1) return null;

  state.findings[idx] = {
    ...state.findings[idx],
    triage_status: triageStatus,
    checklist,
    notes,
    updated_at: new Date().toISOString(),
  };
  await writeWorkspace(state);
  return state.findings[idx];
}

export async function updateCandidateTriage(
  candidateId: string,
  triageStatus: TriageStatus
): Promise<CandidatePlugin | null> {
  const state = await readWorkspace();
  const idx = state.candidates.findIndex((c) => c.id === candidateId);
  if (idx === -1) return null;

  state.candidates[idx] = {
    ...state.candidates[idx],
    triage_status: triageStatus,
  };
  await writeWorkspace(state);
  return state.candidates[idx];
}

export async function clearWorkspaceData(): Promise<WorkspaceState> {
  const state = await readWorkspace();
  const cleared: WorkspaceState = {
    candidates: [],
    findings: [],
    wporg: {},
    sources: {},
    settings: state.settings,
  };
  await fs.rm(SOURCES_ROOT, { recursive: true, force: true });
  await fs.mkdir(SOURCES_ROOT, { recursive: true });
  await writeWorkspace(cleared);
  return cleared;
}
