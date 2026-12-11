import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { FileUp, LogOut, Moon, Square, Sun, Trash2, Upload } from 'lucide-react';
import { AuditWorkbenchView } from './components/AuditWorkbenchView.tsx';
import { AuthGate } from './components/AuthGate.tsx';
import { CandidatesView } from './components/CandidatesView.tsx';
import { ConsoleView } from './components/ConsoleView.tsx';
import { GuidesView } from './components/GuidesView.tsx';
import {
  fileToBase64,
  ImportModal,
  type BatchItemStatus,
  type BatchScanProgress,
  type FolderPluginItem,
} from './components/ImportModal.tsx';
import { PythonPackageView } from './components/PythonPackageView.tsx';
import { auth, formatUserFriendlyError, logOut, signInWithGoogle } from './lib/firebase.ts';
import {
  clearUserWorkspaceInFirestore,
  DEFAULT_SETTINGS,
  isCloudQuotaPaused,
  loadUserWorkspace,
  persistCandidatesAndFindings,
  persistTechScanRows,
  persistWpOrgResults,
  saveSettingsToFirestore,
  syncUserProfile,
  updateCandidateTriageInFirestore,
  updateFindingTriageInFirestore,
} from './lib/workspaceFirestore.ts';
import type {
  ConsoleLogEntry,
  TriageChecklist,
  TriageStatus,
  WorkbenchSettings,
  WorkspaceState,
} from './types.ts';

type ActiveTab = 'candidates' | 'workbench' | 'python' | 'guides' | 'console';

const EMPTY_WORKSPACE: WorkspaceState = {
  candidates: [],
  findings: [],
  wporg: {},
  sources: {},
  settings: DEFAULT_SETTINGS,
};

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('candidates');
  const [workspace, setWorkspace] = useState<WorkspaceState>(EMPTY_WORKSPACE);
  const workspaceRef = useRef<WorkspaceState>(EMPTY_WORKSPACE);
  const [loading, setLoading] = useState(true);
  const [selectedSlug, setSelectedSlug] = useState('');
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importModalMode, setImportModalMode] = useState<'folder' | 'zip' | 'report'>('folder');
  const [wporgBusy, setWporgBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'error' | 'info'; message: string } | null>(null);
  const [logs, setLogs] = useState<ConsoleLogEntry[]>([]);
  const [batchProgress, setBatchProgress] = useState<BatchScanProgress | null>(null);
  const [batchStatuses, setBatchStatuses] = useState<Record<string, BatchItemStatus>>({});
  const stopBatchRef = useRef(false);
  const activeTabRef = useRef<ActiveTab>('candidates');
  activeTabRef.current = activeTab;

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('wp_workbench_theme') === 'dark';
    } catch {
      return false;
    }
  });

  const commitWorkspace = useCallback((next: WorkspaceState) => {
    workspaceRef.current = next;
    setWorkspace(next);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('wp_workbench_theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage error
    }
  }, [darkMode]);

  const appendLog = useCallback(
    (source: string, message: string, level: ConsoleLogEntry['level'] = 'info') => {
      const entry: ConsoleLogEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toLocaleTimeString([], { hour12: false }),
        source,
        message,
        level,
      };
      setLogs((prev) => [entry, ...prev].slice(0, 300));
    },
    []
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        commitWorkspace(EMPTY_WORKSPACE);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        await syncUserProfile(nextUser);
        const { state, quotaLimited } = await loadUserWorkspace(nextUser.uid);
        commitWorkspace(state);
        if (quotaLimited) {
          const msg =
            'Firestore free-tier daily quota was reached. Continuing in local IndexedDB storage so you can keep scanning and reviewing.';
          setBanner({ kind: 'info', message: msg });
          appendLog('database', msg, 'warn');
        } else {
          appendLog('database', 'Loaded workspace.', 'info');
        }
      } catch (err: any) {
        const friendly = formatUserFriendlyError(err);
        setBanner({ kind: 'error', message: friendly });
        appendLog('database', friendly, 'error');
      } finally {
        setLoading(false);
      }
    });
    return unsub;
  }, [appendLog, commitWorkspace]);

  const handleOpenImport = (mode: 'folder' | 'zip' | 'report') => {
    setImportModalMode(mode);
    setImportModalOpen(true);
  };

  const handleScanZip = async (filename: string, base64: string, quiet = false) => {
    if (!user) throw new Error('Sign in required.');
    const res = await fetch('/api/plugins/scan-zip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename, base64 }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to scan plugin ZIP');

    const nextState = await persistCandidatesAndFindings(
      user.uid,
      [data.candidate],
      data.findings || [],
      workspaceRef.current,
      {
        sourceSlug: data.slug,
        sourcePaths: data.savedPaths || [],
        wporgMeta: data.wporg || null,
      }
    );
    commitWorkspace(nextState);
    if (!quiet || activeTabRef.current !== 'workbench') {
      setSelectedSlug(data.slug);
    }
    const msg = `Scanned ${filename}: ${data.filesIndexed} files indexed, ${data.findingsCount} findings (${data.wporg?.status || 'wporg unchecked'}).`;
    if (!quiet) {
      setBanner({ kind: 'info', message: msg });
    }
    appendLog('scan-zip', msg, 'success');
  };

  const handleUploadPhp = async (slug: string, files: Array<{ path: string; content: string }>, quiet = false) => {
    if (!user) throw new Error('Sign in required.');
    const res = await fetch('/api/plugins/upload-php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug, files }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to scan source file');

    const nextState = await persistCandidatesAndFindings(
      user.uid,
      [data.candidate],
      data.findings || [],
      workspaceRef.current,
      {
        sourceSlug: data.slug,
        sourcePaths: data.savedPaths || [],
      }
    );
    commitWorkspace(nextState);
    if (!quiet || activeTabRef.current !== 'workbench') {
      setSelectedSlug(data.slug);
    }
    const msg = `Indexed ${data.filesIndexed} file(s) for ${data.slug}: ${data.findingsCount} prescan findings.`;
    if (!quiet) {
      setBanner({ kind: 'info', message: msg });
    }
    appendLog('upload-source', msg, 'success');
  };

  const handleRescanLocalPlugin = async (slug: string) => {
    if (!user) throw new Error('Sign in required.');
    const res = await fetch('/api/plugins/scan-local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to re-scan plugin source');

    const nextState = await persistCandidatesAndFindings(
      user.uid,
      [data.candidate],
      data.findings || [],
      workspaceRef.current,
      {
        sourceSlug: data.slug,
        sourcePaths: data.savedPaths || [],
        replaceFindingScopes: [
          { slug: data.slug, tool: 'pyprescan' },
          { slug: data.slug, tool: 'js_prescan' },
        ],
      }
    );
    commitWorkspace(nextState);
    const msg = `Re-scanned ${data.slug}: ${data.filesIndexed} files checked, ${data.findingsCount} static findings.`;
    setBanner({ kind: 'info', message: msg });
    appendLog('rescan-source', msg, 'success');
  };

  const handleStartBatchScan = (targets: FolderPluginItem[]) => {
    if (!user || targets.length === 0 || batchProgress?.running) return;
    stopBatchRef.current = false;
    setBatchProgress({
      running: true,
      done: 0,
      total: targets.length,
      current: targets[0].name,
      stopped: false,
    });
    appendLog('batch-scan', `Started background folder scan for ${targets.length} selected plugin(s).`, 'info');

    void (async () => {
      let completed = 0;
      for (const item of targets) {
        if (stopBatchRef.current) break;
        setBatchProgress({
          running: true,
          done: completed,
          total: targets.length,
          current: item.name,
          stopped: false,
        });
        try {
          if (item.kind === 'zip' && item.zipFile) {
            const base64 = await fileToBase64(item.zipFile);
            await handleScanZip(item.name, base64, true);
          } else if (item.kind === 'dir' && item.dirFiles) {
            const prioritized = [...item.dirFiles].sort((a, b) => {
              const rank = (p: string) =>
                /\.php$/i.test(p) ? 0 : /(?:block|package)\.json$/i.test(p) ? 1 : /\.(?:js|jsx|ts|tsx)$/i.test(p) ? 2 : 3;
              return rank(a.relPath) - rank(b.relPath);
            });
            const payload: Array<{ path: string; content: string }> = [];
            for (const df of prioritized.slice(0, 250)) {
              if (df.file.size > 512 * 1024) continue;
              const content = await df.file.text();
              payload.push({ path: df.relPath, content });
            }
            if (payload.length > 0) {
              await handleUploadPhp(item.slug, payload, true);
            }
          }
          setBatchStatuses((prev) => ({ ...prev, [item.id]: { scanned: true } }));
        } catch (err: any) {
          const msg = err?.message || 'Scan failed';
          setBatchStatuses((prev) => ({ ...prev, [item.id]: { scanError: msg } }));
          appendLog('batch-scan', `${item.name}: ${msg}`, 'error');
        }
        completed += 1;
      }

      const wasStopped = stopBatchRef.current;
      setBatchProgress({
        running: false,
        done: completed,
        total: targets.length,
        current: '',
        stopped: wasStopped,
      });
      appendLog(
        'batch-scan',
        wasStopped
          ? `Batch scan stopped at ${completed}/${targets.length} plugins.`
          : `Background batch scan completed (${completed}/${targets.length} plugins).`,
        wasStopped ? 'warn' : 'success'
      );
    })();
  };

  const handleStopBatchScan = () => {
    stopBatchRef.current = true;
    appendLog('batch-scan', 'Stop requested; finishing active item...', 'warn');
  };

  const handleImportReport = async (tool: string, slug: string, content: string) => {
    if (!user) throw new Error('Sign in required.');
    const res = await fetch('/api/reports/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool, slug, content }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to import report');

    let nextState: WorkspaceState;
    if (tool === 'tech_csv') {
      nextState = await persistTechScanRows(user.uid, data.candidates || [], workspaceRef.current);
    } else if (tool === 'candidates') {
      nextState = await persistCandidatesAndFindings(
        user.uid,
        data.candidates || [],
        data.findings || [],
        workspaceRef.current
      );
    } else {
      nextState = await persistCandidatesAndFindings(
        user.uid,
        [],
        data.findings || [],
        workspaceRef.current,
        { replaceFindingScope: { slug: data.slug, tool } }
      );
    }
    commitWorkspace(nextState);
    if (data.slug) setSelectedSlug(data.slug);

    const msg =
      tool === 'tech_csv'
        ? `Merged ${data.importedCandidates} Non-PHP tech rows from CSV.`
        : tool === 'candidates'
          ? `Imported ${data.importedCandidates} candidates and ${data.importedFindings} prescan findings.`
          : `Imported ${data.importedFindings} normalized ${tool} findings for ${data.slug}.`;
    setBanner({ kind: 'info', message: msg });
    appendLog(`import:${tool}`, msg, 'success');
  };

  const handleLookupSingleSlug = async (slug: string) => {
    if (!user) return;
    setWporgBusy(true);
    try {
      const res = await fetch(`/api/wporg/${encodeURIComponent(slug)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'WordPress.org lookup failed');
      const meta = data.meta;
      const nextWpOrg = await persistWpOrgResults(
        user.uid,
        [meta],
        workspaceRef.current.wporg,
        workspaceRef.current
      );
      commitWorkspace({ ...workspaceRef.current, wporg: nextWpOrg });
      appendLog(
        'wporg',
        `${meta.slug}: status=${meta.status}, installs=${meta.active_installs ?? 'n/a'}, version=${meta.version || '-'}`,
        meta.status === 'transient_error' ? 'warn' : 'info'
      );
    } catch (err: any) {
      const friendly = formatUserFriendlyError(err);
      setBanner({ kind: 'error', message: friendly });
      appendLog('wporg', friendly, 'error');
    } finally {
      setWporgBusy(false);
    }
  };

  const handleCheckWpOrgBatch = async (slugs?: string[]) => {
    if (!user) return;
    setWporgBusy(true);
    try {
      const current = workspaceRef.current;
      const sourceSlugs = Array.isArray(slugs)
        ? slugs
        : Array.from(new Set(current.candidates.map((c) => c.slug)));
      const uncached = sourceSlugs
        .filter((s) => {
          const cached = current.wporg[s];
          return !cached || cached.status === 'transient_error';
        })
        .slice(0, 60);

      if (uncached.length === 0) {
        setBanner({ kind: 'info', message: 'All candidate slugs are already cached.' });
        return;
      }

      const res = await fetch('/api/wporg/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slugs: uncached }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Batch WP.org check failed');
      const nextWpOrg = await persistWpOrgResults(
        user.uid,
        data.results || [],
        workspaceRef.current.wporg,
        workspaceRef.current
      );
      commitWorkspace({ ...workspaceRef.current, wporg: nextWpOrg });
      const msg = `Checked ${data.checked} uncached plugin slug(s) via WordPress.org Plugin API.`;
      setBanner({ kind: 'info', message: msg });
      appendLog('wporg-batch', msg, 'success');
    } catch (err: any) {
      const friendly = formatUserFriendlyError(err);
      setBanner({ kind: 'error', message: friendly });
      appendLog('wporg-batch', friendly, 'error');
    } finally {
      setWporgBusy(false);
    }
  };

  const handleSaveTriage = async (
    findingId: string,
    triage_status: TriageStatus,
    checklist: TriageChecklist,
    notes: string
  ) => {
    if (!user) return;
    const current = workspaceRef.current;
    const { updated_at } = await updateFindingTriageInFirestore(
      user.uid,
      findingId,
      triage_status,
      checklist,
      notes,
      current
    );
    const nextFindings = current.findings.map((f) =>
      f.id === findingId ? { ...f, triage_status, checklist, notes, updated_at } : f
    );
    const target = nextFindings.find((f) => f.id === findingId);
    commitWorkspace({ ...current, findings: nextFindings });
    appendLog(
      'triage',
      `Updated ${target?.slug || findingId} (${target?.rule_id || ''}) -> ${triage_status}${isCloudQuotaPaused() ? ' (saved locally)' : ''}`,
      'success'
    );
  };

  const handleUpdateCandidateTriage = async (candidateId: string, triage_status: TriageStatus) => {
    if (!user) return;
    const current = workspaceRef.current;
    await updateCandidateTriageInFirestore(user.uid, candidateId, triage_status, current);
    const nextCandidates = current.candidates.map((c) =>
      c.id === candidateId ? { ...c, triage_status } : c
    );
    const target = nextCandidates.find((c) => c.id === candidateId);
    commitWorkspace({ ...current, candidates: nextCandidates });
    appendLog('candidate-triage', `Marked ${target?.slug || candidateId} -> ${triage_status}`, 'info');
  };

  const existingSlugs = useMemo(() => {
    const set = new Set<string>(Object.keys(workspace.sources));
    for (const c of workspace.candidates) set.add(c.slug);
    return set;
  }, [workspace.candidates, workspace.sources]);

  const handleSaveSettings = async (next: WorkbenchSettings) => {
    if (!user) return;
    const saved = await saveSettingsToFirestore(user.uid, next, workspaceRef.current);
    commitWorkspace({ ...workspaceRef.current, settings: saved });
    appendLog('settings', 'Saved desktop workbench settings.', 'info');
  };

  const handleTogglePreferNoAdmin = async (val: boolean) => {
    const next = { ...workspaceRef.current.settings, preferNoAdmin: val };
    commitWorkspace({ ...workspaceRef.current, settings: next });
    try {
      await handleSaveSettings(next);
    } catch {
      // Ignore transient failure
    }
  };

  const handleClearWorkspace = async () => {
    if (!user) return;
    try {
      await clearUserWorkspaceInFirestore(user.uid, workspaceRef.current.settings);
      commitWorkspace({
        ...EMPTY_WORKSPACE,
        settings: workspaceRef.current.settings,
      });
      setSelectedSlug('');
      setConfirmClear(false);
      setBanner({ kind: 'info', message: 'Workspace candidates, findings, and indexed files cleared.' });
      appendLog('workspace', 'Cleared workspace data.', 'warn');
    } catch (err: any) {
      setBanner({ kind: 'error', message: formatUserFriendlyError(err) });
    }
  };

  const handleInspectPlugin = (slug: string) => {
    setSelectedSlug(slug);
    setActiveTab('workbench');
  };

  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: 'candidates', label: 'Candidates' },
    { id: 'workbench', label: 'Audit Workbench' },
    { id: 'python', label: 'Python Package' },
    { id: 'guides', label: 'Guides & Scope' },
    { id: 'console', label: 'Console' },
  ];

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
        Initializing session...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthGate
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((d) => !d)}
        onSignIn={async () => {
          await signInWithGoogle();
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Strict 3-Zone Top Navigation Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6">
          <div className="text-sm font-semibold tracking-tight whitespace-nowrap shrink-0">
            WP Audit Workbench
          </div>

          <nav aria-label="Primary navigation" className="flex items-center gap-6 overflow-x-auto">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`border-b-2 py-4 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === item.id
                    ? 'border-slate-900 text-slate-900 dark:border-slate-100 dark:text-slate-100'
                    : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <button
            type="button"
            onClick={() => handleOpenImport('folder')}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 dark:bg-slate-100 px-3.5 py-1.5 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            Choose Plugin Folder
          </button>
        </div>
      </header>

      {/* Secondary Workspace Toolbar */}
      <div className="border-b border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/50">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
          <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
            <span>{workspace.candidates.length} hits</span>
            <span aria-hidden="true">·</span>
            <span>{workspace.findings.length} findings</span>
            <span aria-hidden="true">·</span>
            <span>{Object.keys(workspace.sources).length} indexed plugins</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleOpenImport('report')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <FileUp className="h-3.5 w-3.5" />
              Import Report / Tech CSV
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label="Toggle color theme"
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              {darkMode ? 'Light' : 'Dark'}
            </button>

            {confirmClear ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleClearWorkspace}
                  className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap shrink-0"
                >
                  Confirm Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear Workspace
              </button>
            )}

            <div className="flex items-center gap-2 sm:pl-2 sm:border-l border-slate-200 dark:border-slate-800">
              <span className="hidden sm:inline text-xs font-mono text-slate-600 dark:text-slate-400 truncate max-w-[180px]" title={user.email || ''}>
                {user.email}
              </span>
              <button
                type="button"
                onClick={() => logOut()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 space-y-5">
        {batchProgress && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                {batchProgress.running ? (
                  <span>
                    Background Scan Running:{' '}
                    <strong>
                      {Math.min(batchProgress.done + 1, batchProgress.total)} / {batchProgress.total}
                    </strong>{' '}
                    — {batchProgress.current} (results update live below)
                  </span>
                ) : batchProgress.stopped ? (
                  <span>
                    Batch scan stopped at {batchProgress.done} / {batchProgress.total} plugins.
                  </span>
                ) : (
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                    Background scan completed: {batchProgress.done} / {batchProgress.total} plugins indexed.
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenImport('folder')}
                  className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Open Queue
                </button>
                {batchProgress.running ? (
                  <button
                    type="button"
                    onClick={handleStopBatchScan}
                    className="inline-flex items-center gap-1 rounded border border-red-300 dark:border-red-800 px-2.5 py-1 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <Square className="h-3 w-3" />
                    Stop Batch
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setBatchProgress(null)}
                    className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 underline"
                  >
                    Dismiss
                  </button>
                )}
              </div>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded bg-slate-200 dark:bg-slate-800">
              <div
                className={`h-full transition-all duration-200 ${
                  batchProgress.running
                    ? 'bg-blue-600 dark:bg-blue-500'
                    : batchProgress.stopped
                      ? 'bg-amber-600'
                      : 'bg-emerald-600'
                }`}
                style={{
                  width: `${Math.min(100, Math.round((batchProgress.done / Math.max(1, batchProgress.total)) * 100))}%`,
                }}
              />
            </div>
          </div>
        )}

        {banner && (
          <div
            className={`flex items-center justify-between gap-4 rounded-lg border px-4 py-2.5 text-xs ${
              banner.kind === 'error'
                ? 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
            }`}
          >
            <span>{banner.message}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs font-medium underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {loading ? (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-12 text-center text-xs text-slate-500">
            Loading workbench state...
          </div>
        ) : (
          <>
            {activeTab === 'candidates' && (
              <CandidatesView
                candidates={workspace.candidates}
                findings={workspace.findings}
                wporg={workspace.wporg}
                preferNoAdmin={workspace.settings.preferNoAdmin}
                onTogglePreferNoAdmin={handleTogglePreferNoAdmin}
                onInspectPlugin={handleInspectPlugin}
                onUpdateCandidateTriage={handleUpdateCandidateTriage}
                onCheckWpOrgBatch={handleCheckWpOrgBatch}
                onLookupSingleSlug={handleLookupSingleSlug}
                onOpenImport={handleOpenImport}
                wporgBusy={wporgBusy}
              />
            )}

            {activeTab === 'workbench' && (
              <AuditWorkbenchView
                candidates={workspace.candidates}
                findings={workspace.findings}
                sources={workspace.sources}
                wporg={workspace.wporg}
                selectedSlug={selectedSlug}
                onChangeSelectedSlug={setSelectedSlug}
                onSaveTriage={handleSaveTriage}
                onOpenImport={handleOpenImport}
                onRescanLocalPlugin={handleRescanLocalPlugin}
              />
            )}

            {activeTab === 'python' && (
              <PythonPackageView
                settings={workspace.settings}
                onSaveSettings={handleSaveSettings}
              />
            )}

            {activeTab === 'guides' && <GuidesView />}

            {activeTab === 'console' && (
              <ConsoleView logs={logs} onClearLogs={() => setLogs([])} />
            )}
          </>
        )}
      </main>

      <ImportModal
        isOpen={importModalOpen}
        initialMode={importModalMode}
        defaultSlug={selectedSlug}
        existingSlugs={existingSlugs}
        batchProgress={batchProgress}
        batchStatuses={batchStatuses}
        onClose={() => setImportModalOpen(false)}
        onStartBatchScan={handleStartBatchScan}
        onStopBatchScan={handleStopBatchScan}
        onScanZip={(fn, b64) => handleScanZip(fn, b64)}
        onUploadPhp={(s, files) => handleUploadPhp(s, files)}
        onImportReport={handleImportReport}
      />
    </div>
  );
}
