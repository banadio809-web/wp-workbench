import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
} from 'lucide-react';
import {
  buildEvidenceBundle,
  formatEvidenceAsMarkdown,
  triggerFileDownload,
} from '../lib/evidenceExport.ts';
import { getRemediationGuide } from '../lib/remediation.ts';
import { aggregateTechForSlug, getStackWorkflowPlaybook } from '../lib/techStack.ts';
import type {
  CandidatePlugin,
  FindingSeverity,
  NormalizedFinding,
  PluginAnalysisResult,
  PluginSearchMatch,
  ScannerTool,
  TriageChecklist,
  TriageStatus,
  WpOrgMetadata,
} from '../types.ts';
import { CodeViewer } from './CodeViewer.tsx';

interface AuditWorkbenchViewProps {
  candidates?: CandidatePlugin[];
  findings: NormalizedFinding[];
  sources: Record<string, string[]>;
  wporg?: Record<string, WpOrgMetadata>;
  selectedSlug: string;
  onChangeSelectedSlug: (slug: string) => void;
  onSaveTriage: (
    findingId: string,
    status: TriageStatus,
    checklist: TriageChecklist,
    notes: string
  ) => Promise<void>;
  onOpenImport: (mode: 'folder' | 'zip' | 'report') => void;
  onRescanLocalPlugin?: (slug: string) => Promise<void>;
}

const TRIAGE_STATUSES: TriageStatus[] = [
  'New',
  'Reviewing',
  'False Positive',
  'Needs Deeper Trace',
  'Confirmed',
  'Reported',
];

const TOOLS: Array<'ALL' | ScannerTool> = [
  'ALL',
  'pyprescan',
  'js_prescan',
  'phpstan',
  'psalm',
  'phpcs',
  'semgrep',
];

type LeftPaneTab = 'findings' | 'entrypoints' | 'functions' | 'search';

interface NavLocation {
  file: string;
  line: number;
}

export const AuditWorkbenchView: React.FC<AuditWorkbenchViewProps> = ({
  candidates = [],
  findings,
  sources,
  wporg = {},
  selectedSlug,
  onChangeSelectedSlug,
  onSaveTriage,
  onOpenImport,
  onRescanLocalPlugin,
}) => {
  const [toolFilter, setToolFilter] = useState<'ALL' | ScannerTool>('ALL');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | FindingSeverity>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TriageStatus>('ALL');
  const [unresolvedOnly, setUnresolvedOnly] = useState(false);
  const [leftTab, setLeftTab] = useState<LeftPaneTab>('findings');
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const [rescanning, setRescanning] = useState(false);
  const [verificationError, setVerificationError] = useState<string | null>(null);

  // Code navigation + history
  const [activeFilePath, setActiveFilePath] = useState<string>('');
  const [highlightLine, setHighlightLine] = useState<number>(1);
  const [navHistory, setNavHistory] = useState<NavLocation[]>([]);
  const [navCursor, setNavCursor] = useState<number>(-1);
  const [fileContent, setFileContent] = useState<string | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  // Live attack-surface analysis & cross-file search
  const [analysis, setAnalysis] = useState<PluginAnalysisResult | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [diskFilesForSlug, setDiskFilesForSlug] = useState<string[]>([]);
  const [globalQuery, setGlobalQuery] = useState('');
  const [searchMatches, setSearchMatches] = useState<PluginSearchMatch[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [fnFilter, setFnFilter] = useState('');

  // Triage editor state
  const [triageStatus, setTriageStatus] = useState<TriageStatus>('New');
  const [checklist, setChecklist] = useState<TriageChecklist>({
    authGate: false,
    capabilityCheck: false,
    nonceCheck: false,
    sanitization: false,
  });
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [showRemediation, setShowRemediation] = useState(true);

  const availableSlugs = useMemo(() => {
    const set = new Set<string>([
      ...Object.keys(sources),
      ...findings.map((f) => f.slug),
      ...candidates.map((c) => c.slug),
    ]);
    if (selectedSlug) set.add(selectedSlug);
    return Array.from(set).sort();
  }, [sources, findings, candidates, selectedSlug]);

  const filteredFindings = useMemo(() => {
    return findings.filter((f) => {
      if (selectedSlug && f.slug !== selectedSlug) return false;
      if (toolFilter !== 'ALL' && f.tool !== toolFilter) return false;
      if (severityFilter !== 'ALL' && f.severity !== severityFilter) return false;
      if (statusFilter !== 'ALL' && f.triage_status !== statusFilter) return false;
      if (unresolvedOnly && ['False Positive', 'Confirmed', 'Reported'].includes(f.triage_status)) return false;
      return true;
    });
  }, [findings, selectedSlug, toolFilter, severityFilter, statusFilter, unresolvedOnly]);

  const reviewProgress = useMemo(() => {
    const resolved = findings.filter((f) =>
      ['False Positive', 'Confirmed', 'Reported'].includes(f.triage_status)
    ).length;
    return {
      resolved,
      total: findings.length,
      percent: findings.length === 0 ? 100 : Math.round((resolved / findings.length) * 100),
    };
  }, [findings]);

  const selectedFinding = useMemo(() => {
    return findings.find((f) => f.id === selectedFindingId) || null;
  }, [findings, selectedFindingId]);

  const activeSlug = selectedFinding?.slug || selectedSlug || availableSlugs[0] || '';
  const findingsInSlug = useMemo(() => {
    return activeSlug ? findings.filter((f) => f.slug === activeSlug) : [];
  }, [findings, activeSlug]);

  const activeCandidates = useMemo(() => {
    return activeSlug ? candidates.filter((c) => c.slug === activeSlug) : [];
  }, [candidates, activeSlug]);

  const activeTech = useMemo(() => {
    return activeSlug ? aggregateTechForSlug(candidates, activeSlug) : null;
  }, [candidates, activeSlug]);

  const stackPlaybook = useMemo(() => getStackWorkflowPlaybook(activeTech), [activeTech]);
  const filesForSlug = useMemo(() => {
    const manifest = activeSlug ? sources[activeSlug] || [] : [];
    return manifest.length >= diskFilesForSlug.length ? manifest : diskFilesForSlug;
  }, [sources, activeSlug, diskFilesForSlug]);

  const navigateTo = useCallback((file: string, line = 1, pushHistory = true) => {
    if (!file) return;
    setActiveFilePath(file);
    setHighlightLine(Math.max(1, line));
    if (pushHistory) {
      setNavHistory((prev) => {
        const sliced = prev.slice(0, navCursor + 1);
        const last = sliced[sliced.length - 1];
        if (last && last.file === file && last.line === line) return sliced;
        const next = [...sliced, { file, line }].slice(-40);
        setNavCursor(next.length - 1);
        return next;
      });
    }
  }, [navCursor]);

  const handleGoBack = () => {
    if (navCursor <= 0) return;
    const prevIdx = navCursor - 1;
    const loc = navHistory[prevIdx];
    if (loc) {
      setNavCursor(prevIdx);
      navigateTo(loc.file, loc.line, false);
    }
  };

  const handleGoForward = () => {
    if (navCursor >= navHistory.length - 1) return;
    const nextIdx = navCursor + 1;
    const loc = navHistory[nextIdx];
    if (loc) {
      setNavCursor(nextIdx);
      navigateTo(loc.file, loc.line, false);
    }
  };

  // Select first finding automatically when filteredFindings or slug changes
  useEffect(() => {
    if (filteredFindings.length > 0) {
      const stillPresent = filteredFindings.some((f) => f.id === selectedFindingId);
      if (!stillPresent) {
        const first = filteredFindings[0];
        setSelectedFindingId(first.id);
        navigateTo(first.file_path, first.line || 1, true);
      }
    } else {
      setSelectedFindingId(null);
      if (filesForSlug.length > 0) {
        const candFile = activeCandidates.find((c) => c.file && filesForSlug.includes(c.file));
        if (candFile) {
          navigateTo(candFile.file, candFile.line || 1, false);
        } else if (!activeFilePath || !filesForSlug.includes(activeFilePath)) {
          navigateTo(filesForSlug[0], 1, false);
        }
      }
    }
  }, [filteredFindings, selectedFindingId, filesForSlug, activeCandidates]);

  // Sync triage editor when selected finding changes
  useEffect(() => {
    if (!selectedFinding) return;
    setTriageStatus(selectedFinding.triage_status);
    setChecklist({ ...selectedFinding.checklist });
    setNotes(selectedFinding.notes || '');
    navigateTo(selectedFinding.file_path, selectedFinding.line || 1, true);
    setSavedNotice(false);
  }, [selectedFinding]);

  // Fetch deep attack-surface analysis when activeSlug changes
  useEffect(() => {
    if (!activeSlug) {
      setAnalysis(null);
      setDiskFilesForSlug([]);
      return;
    }
    let cancelled = false;
    setAnalysisLoading(true);
    fetch(`/api/plugins/${encodeURIComponent(activeSlug)}/analyze`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        if (data?.analysis) {
          setAnalysis(data.analysis);
          if (Array.isArray(data.savedPaths)) setDiskFilesForSlug(data.savedPaths);
        } else {
          setAnalysis(null);
          setDiskFilesForSlug([]);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAnalysis(null);
          setDiskFilesForSlug([]);
        }
      })
      .finally(() => {
        if (!cancelled) setAnalysisLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSlug]);

  // Load source file from server
  useEffect(() => {
    if (!activeSlug || !activeFilePath) {
      setFileContent(null);
      setFileError(null);
      return;
    }

    let cancelled = false;
    setFileLoading(true);
    setFileError(null);
    fetch(`/api/sources/${encodeURIComponent(activeSlug)}/file?path=${encodeURIComponent(activeFilePath)}`)
      .then(async (res) => {
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Source file not indexed in workspace');
        }
        return res.json();
      })
      .then((data) => {
        if (!cancelled) {
          setFileContent(typeof data.content === 'string' ? data.content : '');
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setFileContent(null);
          setFileError(err?.message || 'Unable to load source file');
        }
      })
      .finally(() => {
        if (!cancelled) setFileLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeSlug, activeFilePath]);

  const runCrossFileSearch = useCallback(
    async (queryText: string) => {
      if (!activeSlug || !queryText.trim()) return;
      setGlobalQuery(queryText);
      setLeftTab('search');
      setSearchBusy(true);
      try {
        const res = await fetch(
          `/api/sources/${encodeURIComponent(activeSlug)}/search?q=${encodeURIComponent(queryText.trim())}`
        );
        const data = await res.json();
        setSearchMatches(Array.isArray(data?.matches) ? data.matches : []);
      } catch {
        setSearchMatches([]);
      } finally {
        setSearchBusy(false);
      }
    },
    [activeSlug]
  );

  const handleSelectFinding = (f: NormalizedFinding) => {
    setSelectedFindingId(f.id);
    navigateTo(f.file_path, f.line || 1, true);
  };

  const currentIdx = useMemo(() => {
    if (!selectedFindingId) return -1;
    return filteredFindings.findIndex((f) => f.id === selectedFindingId);
  }, [filteredFindings, selectedFindingId]);

  const stepFinding = (delta: number) => {
    if (filteredFindings.length === 0) return;
    const base = currentIdx >= 0 ? currentIdx : 0;
    const nextIdx = Math.max(0, Math.min(filteredFindings.length - 1, base + delta));
    handleSelectFinding(filteredFindings[nextIdx]);
  };

  const handleSave = async (advanceAfter = false, overrideStatus?: TriageStatus) => {
    if (!selectedFinding) return;
    const statusToSave = overrideStatus ?? triageStatus;
    if (overrideStatus) setTriageStatus(overrideStatus);
    setSaving(true);
    try {
      await onSaveTriage(selectedFinding.id, statusToSave, checklist, notes);
      setSavedNotice(true);
      if (advanceAfter && currentIdx >= 0 && currentIdx + 1 < filteredFindings.length) {
        handleSelectFinding(filteredFindings[currentIdx + 1]);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSourceRescan = async () => {
    if (!onRescanLocalPlugin || !activeSlug || rescanning) return;
    setRescanning(true);
    setVerificationError(null);
    try {
      await onRescanLocalPlugin(activeSlug);
    } catch (err) {
      setVerificationError(err instanceof Error ? err.message : 'Source re-scan failed');
    } finally {
      setRescanning(false);
    }
  };

  const hasUnsavedChanges = useMemo(() => {
    if (!selectedFinding) return false;
    return (
      triageStatus !== selectedFinding.triage_status ||
      notes !== (selectedFinding.notes || '') ||
      checklist.authGate !== selectedFinding.checklist.authGate ||
      checklist.capabilityCheck !== selectedFinding.checklist.capabilityCheck ||
      checklist.nonceCheck !== selectedFinding.checklist.nonceCheck ||
      checklist.sanitization !== selectedFinding.checklist.sanitization
    );
  }, [selectedFinding, triageStatus, notes, checklist]);

  // Keyboard shortcuts: J/K to step findings, Ctrl/Cmd+S to save triage
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        if (selectedFinding && !saving) {
          e.preventDefault();
          void handleSave(false);
        }
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (e.key === 'j' || e.key === 'J') {
        stepFinding(1);
      } else if (e.key === 'k' || e.key === 'K') {
        stepFinding(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Enclosing function scope for the currently active file + line
  const enclosingScope = useMemo(() => {
    if (!analysis || !activeFilePath) return null;
    const matches = analysis.functions.filter(
      (fn) => fn.file === activeFilePath && highlightLine >= fn.startLine && highlightLine <= fn.endLine
    );
    if (matches.length === 0) return null;
    return matches.sort((a, b) => (a.endLine - a.startLine) - (b.endLine - b.startLine))[0];
  }, [analysis, activeFilePath, highlightLine]);

  const remediationGuide = useMemo(() => {
    return selectedFinding ? getRemediationGuide(selectedFinding.rule_id) : null;
  }, [selectedFinding]);

  const filteredFunctions = useMemo(() => {
    if (!analysis) return [];
    const q = fnFilter.trim().toLowerCase();
    return analysis.functions.filter((fn) => {
      if (!q) return true;
      const full = `${fn.className || ''}::${fn.name} ${fn.file}`.toLowerCase();
      return full.includes(q);
    });
  }, [analysis, fnFilter]);

  const handleExportEvidence = async (
    scope: 'single_finding' | 'candidate_plugin',
    format: 'json' | 'md' | 'clipboard'
  ) => {
    if (!activeSlug || exporting) return;
    setExporting(true);
    try {
      const bundle = await buildEvidenceBundle({
        scope,
        slug: activeSlug,
        candidates,
        allFindings: findings,
        selectedFinding,
        activeTech,
        wporgMeta: wporg[activeSlug] || null,
        loadedFilePath: activeFilePath,
        loadedFileContent: fileContent,
        fetchSourceFile: async (slug, fp) => {
          const res = await fetch(
            `/api/sources/${encodeURIComponent(slug)}/file?path=${encodeURIComponent(fp)}`
          );
          if (!res.ok) return null;
          const data = await res.json().catch(() => null);
          return typeof data?.content === 'string' ? data.content : null;
        },
      });

      const suffix =
        scope === 'single_finding' && selectedFinding
          ? `finding-L${selectedFinding.line || 1}`
          : 'candidate-evidence';
      const baseName = `${activeSlug}-${suffix}`.replace(/[^a-zA-Z0-9._-]+/g, '_');

      if (format === 'clipboard') {
        await navigator.clipboard.writeText(formatEvidenceAsMarkdown(bundle));
        setCopiedMd(true);
        setTimeout(() => setCopiedMd(false), 1800);
      } else if (format === 'json') {
        triggerFileDownload(`${baseName}.json`, JSON.stringify(bundle, null, 2), 'application/json;charset=utf-8;');
      } else {
        triggerFileDownload(`${baseName}.md`, formatEvidenceAsMarkdown(bundle), 'text/markdown;charset=utf-8;');
      }
    } finally {
      setExporting(false);
    }
  };

  if (findings.length === 0 && availableSlugs.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-16 text-center">
        <h3 className="text-base font-semibold">Audit Workbench Ready</h3>
        <p className="mt-2 max-w-lg text-sm text-slate-600 dark:text-slate-400">
          Upload a plugin <code className="font-mono text-xs">.zip</code> archive, paste PHP/JS files, load staged local plugins, or import structured
          JSON findings from PHPStan, Psalm, PHPCS, or Semgrep to trace entry points and triage code line-by-line.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onOpenImport('folder')}
            className="rounded-md bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200"
          >
            Choose Plugin Folder
          </button>
          <button
            type="button"
            onClick={() => onOpenImport('zip')}
            className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Scan Single ZIP
          </button>
          <button
            type="button"
            onClick={() => onOpenImport('report')}
            className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Import Report / CSV
          </button>
        </div>
      </div>
    );
  }

  const activeWpMeta = activeSlug ? wporg[activeSlug] : undefined;

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <label htmlFor="wb-slug-select" className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Plugin:
            </label>
            <select
              id="wb-slug-select"
              value={selectedSlug}
              onChange={(e) => onChangeSelectedSlug(e.target.value)}
              className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono focus:outline-none"
            >
              <option value="">All Plugins ({availableSlugs.length})</option>
              {availableSlugs.map((slug) => (
                <option key={slug} value={slug}>
                  {slug}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="wb-tool-select" className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Tool:
            </label>
            <select
              id="wb-tool-select"
              value={toolFilter}
              onChange={(e) => setToolFilter(e.target.value as 'ALL' | ScannerTool)}
              className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono focus:outline-none"
            >
              {TOOLS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="wb-sev-select" className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Severity:
            </label>
            <select
              id="wb-sev-select"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value as 'ALL' | FindingSeverity)}
              className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono focus:outline-none"
            >
              <option value="ALL">ALL</option>
              <option value="high">HIGH</option>
              <option value="medium">MEDIUM</option>
              <option value="low">LOW</option>
              <option value="info">INFO</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="wb-status-select" className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Triage:
            </label>
            <select
              id="wb-status-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | TriageStatus)}
              className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs focus:outline-none"
            >
              <option value="ALL">All Statuses</option>
              {TRIAGE_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          {(selectedSlug !== '' || toolFilter !== 'ALL' || severityFilter !== 'ALL' || statusFilter !== 'ALL') && (
            <button
              type="button"
              onClick={() => {
                onChangeSelectedSlug('');
                setToolFilter('ALL');
                setSeverityFilter('ALL');
                setStatusFilter('ALL');
              }}
              className="rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Reset Filters
            </button>
          )}
        </div>

        <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
          {filteredFindings.length} / {findings.length} findings · J/K step · Ctrl+F find · Ctrl+S save
        </div>
      </div>

      {verificationError && (
        <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-400">
          {verificationError}
        </p>
      )}

      {findings.length > 0 && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              Finding review progress
              <span className="ml-2 font-normal text-slate-500 dark:text-slate-400">
                {reviewProgress.resolved} / {reviewProgress.total} resolved
              </span>
            </div>
            <div className={reviewProgress.percent >= 90 ? 'font-semibold text-emerald-700 dark:text-emerald-400' : 'font-medium text-amber-700 dark:text-amber-400'}>
              {reviewProgress.percent}% · target ≥90%
            </div>
          </div>
          <div
            role="progressbar"
            aria-label="Finding review completion"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={reviewProgress.percent}
            className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
          >
            <div
              className={`h-full rounded-full transition-all ${reviewProgress.percent >= 90 ? 'bg-emerald-500' : 'bg-amber-500'}`}
              style={{ width: `${reviewProgress.percent}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Resolved means marked False Positive, Confirmed, or Reported. Other findings remain in the review queue.
            </p>
            <button
              type="button"
              onClick={() => {
                onChangeSelectedSlug('');
                setToolFilter('ALL');
                setSeverityFilter('ALL');
                setStatusFilter('ALL');
                setUnresolvedOnly((current) => !current);
              }}
              className={`rounded border px-2.5 py-1 text-[11px] font-medium ${unresolvedOnly ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/30 dark:text-blue-300' : 'border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}`}
            >
              {unresolvedOnly ? 'Show all findings' : `Review unresolved (${findings.length - reviewProgress.resolved})`}
            </button>
          </div>
        </div>
      )}

      {/* Plugin Attack Surface Overview & Evidence Export */}
      {activeSlug && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 text-xs space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 font-mono">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {analysis?.header?.name || activeSlug}
              </span>
              {analysis?.header?.version && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-600 dark:text-slate-400">v{analysis.header.version}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-blue-700 dark:text-blue-400">{stackPlaybook.bucket}</span>
              {activeWpMeta && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      activeWpMeta.status === 'active'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-700 dark:text-red-400'
                    }
                  >
                    WP.org: {activeWpMeta.status}
                    {typeof activeWpMeta.active_installs === 'number'
                      ? ` (${activeWpMeta.active_installs.toLocaleString()} installs)`
                      : ''}
                  </span>
                </>
              )}
              {analysis && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-600 dark:text-slate-400 tabular-nums">
                    {analysis.stats.phpFiles} PHP / {analysis.stats.jsFiles} JS · {analysis.stats.entryPointCount} entry points · {analysis.stats.functionCount} functions
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {onRescanLocalPlugin && filesForSlug.length > 0 && (
                <button
                  type="button"
                  disabled={rescanning}
                  onClick={() => void handleSourceRescan()}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                  title="Re-run scope-aware PHP & JS static analyzer on indexed files"
                >
                  <RefreshCw className={`h-3 w-3 ${rescanning ? 'animate-spin' : ''}`} />
                  {rescanning ? 'Re-Scanning...' : 'Re-Scan Source'}
                </button>
              )}
              {selectedFinding && (
                <>
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => handleExportEvidence('single_finding', 'clipboard')}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                    title="Copy selected finding Markdown evidence to clipboard"
                  >
                    {copiedMd ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                    {copiedMd ? 'Copied' : 'Copy .md'}
                  </button>
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => handleExportEvidence('single_finding', 'md')}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3 w-3" />
                    Export Ping (.md)
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={exporting}
                onClick={() => handleExportEvidence('candidate_plugin', 'md')}
                className="inline-flex items-center gap-1 rounded bg-slate-900 dark:bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-3 w-3" />
                {exporting ? 'Bundling...' : 'Export Full Report (.md)'}
              </button>
              <button
                type="button"
                disabled={exporting}
                onClick={() => handleExportEvidence('candidate_plugin', 'json')}
                className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                JSON
              </button>
            </div>
          </div>

          {/* Attack Surface & Top Risks Summary Line */}
          {(activeCandidates.length > 0 || (analysis && analysis.topRisks.length > 0)) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3 py-2 font-mono text-[11px] text-slate-700 dark:text-slate-300">
              {activeCandidates.length > 0 && (
                <>
                  <span>
                    Score: <strong>{Math.max(...activeCandidates.map((c) => c.score))}</strong>
                  </span>
                  <span>
                    Ungated Sinks:{' '}
                    <strong
                      className={
                        (analysis?.stats.ungatedFindings ?? 0) > 0
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-slate-700 dark:text-slate-300'
                      }
                    >
                      {analysis ? `${analysis.stats.ungatedFindings} / ${analysis.stats.ungatedFindings + analysis.stats.gatedFindings}` : activeCandidates.every((c) => !c.high_priv_gate_present) ? 'NO ADMIN GATE' : 'Gated'}
                    </strong>
                  </span>
                  <span>
                    Categories:{' '}
                    <strong>
                      {Array.from(new Set(activeCandidates.map((c) => c.categories).filter(Boolean))).join(', ') || '-'}
                    </strong>
                  </span>
                </>
              )}
              {analysis && analysis.topRisks.length > 0 && (
                <span className="text-amber-700 dark:text-amber-400">
                  Leads: {analysis.topRisks.join(' · ')}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Split Pane */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
        {/* Left: Segmented Findings / Entry Points / Functions / Cross-File Search */}
        <div className="lg:col-span-5 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-[780px]">
          <div className="border-b border-slate-200 dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-950/60">
            <div className="inline-flex items-center gap-1 rounded-md bg-slate-200/70 dark:bg-slate-800 p-0.5 text-[11px] font-medium">
              <button
                type="button"
                onClick={() => setLeftTab('findings')}
                className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
                  leftTab === 'findings'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Findings ({filteredFindings.length})
              </button>
              <button
                type="button"
                onClick={() => setLeftTab('entrypoints')}
                className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
                  leftTab === 'entrypoints'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Entry Points ({analysis?.entryPoints.length ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setLeftTab('functions')}
                className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
                  leftTab === 'functions'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Functions ({analysis?.functions.length ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setLeftTab('search')}
                className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
                  leftTab === 'search'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Search
              </button>
            </div>
          </div>

          {leftTab === 'findings' && (
            <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
              {filteredFindings.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  No structured findings match the selected filters.
                </div>
              ) : (
                filteredFindings.map((f) => {
                  const isSelected = f.id === selectedFindingId;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => handleSelectFinding(f)}
                      className={`w-full text-left px-4 py-3 transition-colors ${
                        isSelected
                          ? 'bg-slate-100 dark:bg-slate-800/80'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-mono">
                        <div className="flex items-center gap-1.5 truncate">
                          <span
                            className={
                              f.severity === 'high'
                                ? 'font-semibold text-red-700 dark:text-red-400'
                                : f.severity === 'medium'
                                  ? 'font-semibold text-amber-700 dark:text-amber-400'
                                  : 'text-slate-600 dark:text-slate-400'
                            }
                          >
                            {f.severity.toUpperCase()}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-700 dark:text-slate-300">{f.tool}</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-500 dark:text-slate-400 truncate">{f.slug}</span>
                        </div>
                        <span
                          className={
                            f.triage_status === 'Confirmed' || f.triage_status === 'Reported'
                              ? 'font-semibold text-emerald-700 dark:text-emerald-400 shrink-0'
                              : f.triage_status === 'False Positive'
                                ? 'text-slate-400 shrink-0'
                                : 'text-slate-600 dark:text-slate-300 shrink-0'
                          }
                        >
                          {f.triage_status}
                        </span>
                      </div>
                      <div className="mt-1 text-xs font-mono text-slate-800 dark:text-slate-200 truncate">
                        {f.file_path}:{f.line}
                      </div>
                      <div className="mt-1 text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                        <span className="font-mono text-slate-500 dark:text-slate-400">[{f.rule_id}]</span> {f.message}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}

          {leftTab === 'entrypoints' && (
            <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
              {analysisLoading ? (
                <div className="px-4 py-10 text-center text-xs text-slate-500">Mapping hooks &amp; endpoints...</div>
              ) : !analysis || analysis.entryPoints.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-slate-500">
                  No WordPress hooks, REST routes, shortcodes, or blocks indexed for this plugin.
                </div>
              ) : (
                analysis.entryPoints.map((ep) => (
                  <div key={ep.id} className="px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs font-mono">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {ep.hookOrRoute}
                      </span>
                      <span
                        className={`shrink-0 font-semibold ${
                          ep.authStatus === 'unauthenticated' || ep.authStatus === 'open_rest'
                            ? 'text-red-700 dark:text-red-400'
                            : ep.authStatus === 'missing_gate'
                              ? 'text-amber-700 dark:text-amber-400'
                              : ep.authStatus === 'gated'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500'
                        }`}
                      >
                        {ep.authStatus === 'unauthenticated'
                          ? 'UNAUTH'
                          : ep.authStatus === 'open_rest'
                            ? 'OPEN REST'
                            : ep.authStatus === 'missing_gate'
                              ? 'NO CAP GATE'
                              : ep.authStatus === 'gated'
                                ? `GATED (${ep.capability || 'cap'})`
                                : 'CHECK'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      <span className="truncate">
                        {ep.kind} · cb: {ep.callback} {ep.nonceChecked ? '· Nonce OK' : ''}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => navigateTo(ep.file, ep.line, true)}
                          className="text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          {ep.file}:{ep.line}
                        </button>
                        {ep.callback && !ep.callback.startsWith('<') && (
                          <button
                            type="button"
                            onClick={() => void runCrossFileSearch(ep.callback.split('::').pop() || ep.callback)}
                            className="text-slate-600 dark:text-slate-300 hover:underline"
                          >
                            Trace
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400">{ep.notes}</div>
                  </div>
                ))
              )}
            </div>
          )}

          {leftTab === 'functions' && (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="p-2.5 border-b border-slate-200 dark:border-slate-800">
                <input
                  type="text"
                  value={fnFilter}
                  onChange={(e) => setFnFilter(e.target.value)}
                  placeholder="Filter PHP function or class name..."
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono focus:outline-none"
                />
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
                {filteredFunctions.length === 0 ? (
                  <div className="px-4 py-10 text-center text-xs text-slate-500">
                    No matching PHP functions indexed.
                  </div>
                ) : (
                  filteredFunctions.map((fn, idx) => (
                    <button
                      key={`${fn.file}-${fn.startLine}-${idx}`}
                      type="button"
                      onClick={() => navigateTo(fn.file, fn.startLine, true)}
                      className="w-full text-left px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-mono">
                        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {fn.className ? `${fn.className}::` : ''}
                          {fn.name}()
                        </span>
                        <span className="tabular-nums text-[11px] text-slate-500 shrink-0">
                          L{fn.startLine}–{fn.endLine}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                        <span className="text-slate-500 truncate max-w-[180px]">{fn.file}</span>
                        <span aria-hidden="true">·</span>
                        <span className={fn.hasCapCheck ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}>
                          {fn.hasCapCheck ? `Cap: ${fn.capability || 'yes'}` : 'No Cap'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={fn.hasNonceCheck ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}>
                          {fn.hasNonceCheck ? 'Nonce' : 'No Nonce'}
                        </span>
                        {fn.hasSuperglobal && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-amber-700 dark:text-amber-400">Reads Input</span>
                          </>
                        )}
                        {fn.isAdminOnlyWarning && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-red-700 dark:text-red-400">is_admin() Trap</span>
                          </>
                        )}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {leftTab === 'search' && (
            <div className="flex-1 flex flex-col min-h-0">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runCrossFileSearch(globalQuery);
                }}
                className="p-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2"
              >
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={globalQuery}
                    onChange={(e) => setGlobalQuery(e.target.value)}
                    placeholder="Search across all plugin files (e.g. $_POST, wp_ajax, $wpdb)..."
                    className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-2.5 py-1.5 text-xs font-mono focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searchBusy || !globalQuery.trim()}
                  className="rounded bg-slate-900 dark:bg-slate-100 px-3 py-1.5 text-xs font-medium text-white dark:text-slate-900 disabled:opacity-50"
                >
                  {searchBusy ? '...' : 'Go'}
                </button>
              </form>
              <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500">
                <span>Quick:</span>
                {['$_POST', '$_GET', 'wp_ajax_', 'current_user_can', '$wpdb->'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => void runCrossFileSearch(preset)}
                    className="hover:text-slate-900 dark:hover:text-slate-100 underline decoration-dotted"
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
                {searchBusy ? (
                  <div className="px-4 py-10 text-center text-xs text-slate-500">Searching codebase...</div>
                ) : searchMatches.length === 0 ? (
                  <div className="px-4 py-10 text-center text-xs text-slate-500">
                    {globalQuery ? 'No matches found.' : 'Enter a symbol, superglobal, or hook name to search across all indexed plugin files.'}
                  </div>
                ) : (
                  searchMatches.map((m, i) => (
                    <button
                      key={`${m.file}-${m.line}-${i}`}
                      type="button"
                      onClick={() => navigateTo(m.file, m.line, true)}
                      className="w-full text-left px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 space-y-1"
                    >
                      <div className="text-xs font-mono text-blue-600 dark:text-blue-400">
                        {m.file}:{m.line}
                      </div>
                      <div className="text-[11px] font-mono text-slate-700 dark:text-slate-300 truncate">
                        {m.preview}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right: Scope Context + Code Viewer + Triage/Remediation */}
        <div className="lg:col-span-7 flex flex-col gap-3">
          {/* Enclosing Function Scope Bar */}
          {activeFilePath && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2 text-[11px] font-mono">
              {enclosingScope ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-slate-500">Scope:</span>
                    <button
                      type="button"
                      onClick={() => navigateTo(enclosingScope.file, enclosingScope.startLine, true)}
                      className="font-semibold text-slate-900 dark:text-slate-100 hover:underline"
                    >
                      {enclosingScope.className ? `${enclosingScope.className}::` : ''}
                      {enclosingScope.name}() L{enclosingScope.startLine}–{enclosingScope.endLine}
                    </button>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        enclosingScope.hasCapCheck
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : 'text-red-700 dark:text-red-400 font-semibold'
                      }
                    >
                      {enclosingScope.hasCapCheck
                        ? `Cap: ${enclosingScope.capability || 'present'}`
                        : enclosingScope.isAdminOnlyWarning
                          ? 'Cap: MISSING (only is_admin()!)'
                          : 'Cap: MISSING'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        enclosingScope.hasNonceCheck
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : 'text-amber-700 dark:text-amber-400'
                      }
                    >
                      Nonce: {enclosingScope.hasNonceCheck ? 'Present' : 'Missing'}
                    </span>
                    {enclosingScope.hasSuperglobal && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-700 dark:text-amber-400 font-semibold">User Input in Scope</span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void runCrossFileSearch(enclosingScope.name)}
                    className="text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                  >
                    Find Callers
                  </button>
                </>
              ) : (
                <div className="text-slate-500">
                  Top-level / non-PHP scope ({activeFilePath}:{highlightLine}) · Double-click any symbol in code to trace across plugin
                </div>
              )}
            </div>
          )}

          <CodeViewer
            slug={activeSlug}
            files={filesForSlug}
            activeFilePath={activeFilePath}
            highlightLine={highlightLine}
            fileContent={fileContent}
            fileLoading={fileLoading}
            fileError={fileError}
            findingsInSlug={findingsInSlug}
            selectedFindingId={selectedFindingId}
            canGoBack={navCursor > 0}
            canGoForward={navCursor < navHistory.length - 1}
            onGoBack={handleGoBack}
            onGoForward={handleGoForward}
            onSelectFile={(fp, ln) => navigateTo(fp, ln || 1, true)}
            onSelectFinding={handleSelectFinding}
            onTraceSymbol={(sym) => void runCrossFileSearch(sym)}
          />

          {/* Triage, Checklist & Remediation Panel */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            {selectedFinding ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Triage &amp; Verification — <span className="font-mono">{selectedFinding.rule_id}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSave(true, 'Confirmed')}
                      className="rounded border border-emerald-300 dark:border-emerald-800 px-2 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50"
                    >
                      Confirm &amp; Next
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSave(true, 'False Positive')}
                      className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      False Positive
                    </button>
                    <select
                      aria-label="Triage status"
                      value={triageStatus}
                      onChange={(e) => setTriageStatus(e.target.value as TriageStatus)}
                      className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs focus:outline-none"
                    >
                      {TRIAGE_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <p className="text-xs text-slate-700 dark:text-slate-300">{selectedFinding.message}</p>

                <div className="rounded border border-blue-200 dark:border-blue-900 bg-blue-50/60 dark:bg-blue-950/20 px-3 py-2.5 space-y-2">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">Verification passes</div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Corroborate the source path with static analysis and code tracing. These checks do not send exploit payloads or test a live site.
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {onRescanLocalPlugin && filesForSlug.length > 0 && (
                      <button
                        type="button"
                        disabled={rescanning}
                        onClick={() => void handleSourceRescan()}
                        className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium hover:bg-white dark:hover:bg-slate-900 disabled:opacity-50"
                      >
                        {rescanning ? 'Re-scanning...' : 'Run static re-scan'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setLeftTab('entrypoints')}
                      className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium hover:bg-white dark:hover:bg-slate-900"
                    >
                      Inspect entry points
                    </button>
                    <button
                      type="button"
                      disabled={!enclosingScope || searchBusy}
                      onClick={() => enclosingScope && void runCrossFileSearch(enclosingScope.name)}
                      className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium hover:bg-white dark:hover:bg-slate-900 disabled:opacity-50"
                    >
                      Trace enclosing function
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenImport('report')}
                      className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium hover:bg-white dark:hover:bg-slate-900"
                    >
                      Add independent scanner report
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-700 dark:text-slate-300">
                  <label className="flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={checklist.authGate}
                      onChange={(e) => setChecklist((c) => ({ ...c, authGate: e.target.checked }))}
                    />
                    Auth gate verified
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={checklist.capabilityCheck}
                      onChange={(e) => setChecklist((c) => ({ ...c, capabilityCheck: e.target.checked }))}
                    />
                    Capability check verified
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={checklist.nonceCheck}
                      onChange={(e) => setChecklist((c) => ({ ...c, nonceCheck: e.target.checked }))}
                    />
                    Nonce check verified
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={checklist.sanitization}
                      onChange={(e) => setChecklist((c) => ({ ...c, sanitization: e.target.checked }))}
                    />
                    Sanitization / Escaping verified
                  </label>
                </div>

                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Researcher trace notes (e.g., wp_ajax_nopriv hook reachable by unauthenticated user, $wpdb->query interpolates $_POST['id'])..."
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-400"
                />

                {remediationGuide && (
                  <div className="rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3 py-2.5 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                        <ShieldAlert className="h-3.5 w-3.5 text-slate-500" />
                        {remediationGuide.title} ({remediationGuide.cwe})
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowRemediation((v) => !v)}
                        className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        {showRemediation ? 'Hide Guide' : 'Show Guide'}
                      </button>
                    </div>
                    {showRemediation && (
                      <div className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                        <ul className="list-disc pl-4 space-y-0.5">
                          {remediationGuide.verificationSteps.map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ul>
                        <div className="pt-1 font-mono text-slate-800 dark:text-slate-200">
                          Remediation: {remediationGuide.remediation}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-slate-500 font-mono">
                    {hasUnsavedChanges ? (
                      <span className="font-semibold text-amber-700 dark:text-amber-400">
                        Unsaved changes (Ctrl+S)
                      </span>
                    ) : savedNotice ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                        <Check className="h-3.5 w-3.5" />
                        Triage state saved
                      </span>
                    ) : (
                      <span>Last updated: {new Date(selectedFinding.updated_at).toLocaleString()}</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={currentIdx <= 0}
                      onClick={() => stepFinding(-1)}
                      className="rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
                    >
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={currentIdx < 0 || currentIdx >= filteredFindings.length - 1}
                      onClick={() => stepFinding(1)}
                      className="rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
                    >
                      Next
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSave(false)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {saving ? 'Saving...' : 'Save Triage'}
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSave(true)}
                      className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 dark:bg-slate-100 px-3.5 py-1.5 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-50"
                    >
                      Save &amp; Next
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Select a finding from the list on the left to inspect enclosing scope, verification checklist, and remediation notes.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
