import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Code2, Download, FileText, Save } from 'lucide-react';
import {
  buildEvidenceBundle,
  formatEvidenceAsMarkdown,
  triggerFileDownload,
} from '../lib/evidenceExport.ts';
import { aggregateTechForSlug, getStackWorkflowPlaybook } from '../lib/techStack.ts';
import type {
  CandidatePlugin,
  NormalizedFinding,
  ScannerTool,
  TriageChecklist,
  TriageStatus,
  WpOrgMetadata,
} from '../types.ts';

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
}

const TRIAGE_STATUSES: TriageStatus[] = [
  'New',
  'Reviewing',
  'False Positive',
  'Needs Deeper Trace',
  'Confirmed',
  'Reported',
];

const TOOLS: Array<'ALL' | ScannerTool> = ['ALL', 'pyprescan', 'js_prescan', 'phpstan', 'psalm', 'phpcs', 'semgrep'];

export const AuditWorkbenchView: React.FC<AuditWorkbenchViewProps> = ({
  candidates = [],
  findings,
  sources,
  wporg = {},
  selectedSlug,
  onChangeSelectedSlug,
  onSaveTriage,
  onOpenImport,
}) => {
  const [toolFilter, setToolFilter] = useState<'ALL' | ScannerTool>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TriageStatus>('ALL');
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [activeFilePath, setActiveFilePath] = useState<string>('');
  const [highlightLine, setHighlightLine] = useState<number>(1);
  const [fileContent, setFileContent] = useState<string | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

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

  const highlightRef = useRef<HTMLDivElement | null>(null);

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
      if (statusFilter !== 'ALL' && f.triage_status !== statusFilter) return false;
      return true;
    });
  }, [findings, selectedSlug, toolFilter, statusFilter]);

  const selectedFinding = useMemo(() => {
    return findings.find((f) => f.id === selectedFindingId) || null;
  }, [findings, selectedFindingId]);

  const activeSlug = selectedFinding?.slug || selectedSlug || availableSlugs[0] || '';
  const activeCandidates = useMemo(() => {
    return activeSlug ? candidates.filter((c) => c.slug === activeSlug) : [];
  }, [candidates, activeSlug]);
  const activeTech = useMemo(() => {
    return activeSlug ? aggregateTechForSlug(candidates, activeSlug) : null;
  }, [candidates, activeSlug]);
  const stackPlaybook = useMemo(() => getStackWorkflowPlaybook(activeTech), [activeTech]);
  const filesForSlug = useMemo(() => {
    return activeSlug ? sources[activeSlug] || [] : [];
  }, [sources, activeSlug]);

  // Select first finding automatically when filteredFindings or slug changes
  useEffect(() => {
    if (filteredFindings.length > 0) {
      const stillPresent = filteredFindings.some((f) => f.id === selectedFindingId);
      if (!stillPresent) {
        const first = filteredFindings[0];
        setSelectedFindingId(first.id);
        setActiveFilePath(first.file_path);
        setHighlightLine(first.line || 1);
      }
    } else {
      setSelectedFindingId(null);
      if (filesForSlug.length > 0) {
        const candFile = activeCandidates.find((c) => c.file && filesForSlug.includes(c.file));
        if (candFile) {
          setActiveFilePath(candFile.file);
          setHighlightLine(candFile.line || 1);
        } else {
          setActiveFilePath((prev) => (prev && filesForSlug.includes(prev) ? prev : filesForSlug[0]));
          setHighlightLine(1);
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
    setActiveFilePath(selectedFinding.file_path);
    setHighlightLine(selectedFinding.line || 1);
    setSavedNotice(false);
  }, [selectedFinding]);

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

  // Auto-scroll highlighted line into view
  useEffect(() => {
    if (fileContent && highlightRef.current) {
      highlightRef.current.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
  }, [fileContent, highlightLine, selectedFindingId]);

  const handleSelectFinding = (f: NormalizedFinding) => {
    setSelectedFindingId(f.id);
    setActiveFilePath(f.file_path);
    setHighlightLine(f.line || 1);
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

  const handleSave = async (advanceAfter = false) => {
    if (!selectedFinding) return;
    setSaving(true);
    try {
      await onSaveTriage(selectedFinding.id, triageStatus, checklist, notes);
      setSavedNotice(true);
      if (advanceAfter && currentIdx >= 0 && currentIdx + 1 < filteredFindings.length) {
        handleSelectFinding(filteredFindings[currentIdx + 1]);
      }
    } finally {
      setSaving(false);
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

  const handleExportEvidence = async (
    scope: 'single_finding' | 'candidate_plugin',
    format: 'json' | 'md'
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

      if (format === 'json') {
        triggerFileDownload(`${baseName}.json`, JSON.stringify(bundle, null, 2), 'application/json;charset=utf-8;');
      } else {
        triggerFileDownload(`${baseName}.md`, formatEvidenceAsMarkdown(bundle), 'text/markdown;charset=utf-8;');
      }
    } finally {
      setExporting(false);
    }
  };

  const codeLines = useMemo(() => {
    return fileContent ? fileContent.split(/\r?\n/) : [];
  }, [fileContent]);

  if (findings.length === 0 && availableSlugs.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-16 text-center">
        <h3 className="text-base font-semibold">Audit Workbench Ready</h3>
        <p className="mt-2 max-w-lg text-sm text-slate-600 dark:text-slate-400">
          Upload a plugin <code className="font-mono text-xs">.zip</code> archive, paste PHP/JS files, or import structured
          JSON findings from PHPStan, Psalm, PHPCS, or Semgrep to inspect code line-by-line and track triage checklists.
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

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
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

          <div className="flex items-center gap-2">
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

          <div className="flex items-center gap-2">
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
          {(selectedSlug !== '' || toolFilter !== 'ALL' || statusFilter !== 'ALL') && (
            <button
              type="button"
              onClick={() => {
                onChangeSelectedSlug('');
                setToolFilter('ALL');
                setStatusFilter('ALL');
              }}
              className="rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Reset Filters
            </button>
          )}
        </div>

        <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
          Showing {filteredFindings.length} of {findings.length} structured findings · J/K step · Ctrl+S save
        </div>
      </div>

      {/* Candidate Ping Triggers, Stack Playbook & Evidence Export */}
      {activeSlug && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 text-xs space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 font-mono">
              <span className="font-semibold text-slate-900 dark:text-slate-100">{activeSlug}</span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-blue-700 dark:text-blue-400">{stackPlaybook.bucket}</span>
              <span aria-hidden="true">·</span>
              <span className="text-slate-600 dark:text-slate-400 tabular-nums">
                {activeTech?.js_file_count ?? 0} JS files
              </span>
              {activeTech?.tech_evidence && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-500 dark:text-slate-400 truncate max-w-md" title={activeTech.tech_evidence}>
                    {activeTech.tech_evidence}
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(activeTech?.has_js || (activeTech?.js_sink_count ?? 0) > 0) && toolFilter !== 'js_prescan' && (
                <button
                  type="button"
                  onClick={() => setToolFilter('js_prescan')}
                  className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 font-mono text-[11px] hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Focus Non-PHP
                </button>
              )}
              {selectedFinding && (
                <>
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => handleExportEvidence('single_finding', 'md')}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                    title="Export selected finding, trigger signals, surrounding code context, and full source as Markdown"
                  >
                    <Download className="h-3 w-3" />
                    Export Ping (.md)
                  </button>
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => handleExportEvidence('single_finding', 'json')}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                    title="Export selected finding and source context as structured JSON"
                  >
                    <Download className="h-3 w-3" />
                    Export Ping (.json)
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={exporting}
                onClick={() => handleExportEvidence('candidate_plugin', 'md')}
                className="inline-flex items-center gap-1 rounded bg-slate-900 dark:bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap shrink-0"
                title="Export all candidate prescan triggers, all plugin findings, and all flagged source files"
              >
                <Download className="h-3 w-3" />
                {exporting ? 'Bundling...' : 'Export All Candidate Evidence (.md)'}
              </button>
              <button
                type="button"
                disabled={exporting}
                onClick={() => handleExportEvidence('candidate_plugin', 'json')}
                className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                title="Export full candidate evidence bundle as structured JSON"
              >
                JSON
              </button>
            </div>
          </div>

          {activeCandidates.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3 py-1.5 font-mono text-[11px] text-slate-700 dark:text-slate-300">
              <span>
                Score: <strong>{Math.max(...activeCandidates.map((c) => c.score))}</strong>
              </span>
              <span>
                Gate:{' '}
                <strong
                  className={
                    activeCandidates.every((c) => !c.high_priv_gate_present)
                      ? 'text-red-700 dark:text-red-400'
                      : 'text-slate-700 dark:text-slate-300'
                  }
                >
                  {activeCandidates.every((c) => !c.high_priv_gate_present) ? 'NO ADMIN GATE' : 'Admin Gate Present'}
                </strong>
              </span>
              <span>
                Categories: <strong>{Array.from(new Set(activeCandidates.map((c) => c.categories).filter(Boolean))).join(', ') || '-'}</strong>
              </span>
              <span>
                Entry Points:{' '}
                <strong>{Array.from(new Set(activeCandidates.map((c) => c.entry_points).filter(Boolean))).join(', ') || '-'}</strong>
              </span>
              <span>
                HT Sinks:{' '}
                <strong>{Array.from(new Set(activeCandidates.map((c) => c.high_threat_sinks).filter((v) => v && v !== '-'))).join(', ') || '-'}</strong>
              </span>
              <span>
                SQLi Sinks:{' '}
                <strong>{Array.from(new Set(activeCandidates.map((c) => c.sqli_sinks).filter((v) => v && v !== '-'))).join(', ') || '-'}</strong>
              </span>
              {activeCandidates[0]?.file && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveFilePath(activeCandidates[0].file);
                    setHighlightLine(activeCandidates[0].line || 1);
                  }}
                  className="underline decoration-dotted underline-offset-2 hover:text-slate-950 dark:hover:text-white"
                  title="Jump to candidate primary trigger location"
                >
                  Trigger: {activeCandidates[0].file}:{activeCandidates[0].line || 1}
                </button>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-2 md:grid-cols-2 text-slate-600 dark:text-slate-400 leading-relaxed">
            <div>
              <span className="font-semibold text-slate-800 dark:text-slate-200">Stage 2: </span>
              {stackPlaybook.stage2Guidance}
            </div>
            <div>
              <span className="font-semibold text-slate-800 dark:text-slate-200">Stage 3 Focus: </span>
              {stackPlaybook.stage3Guidance}
            </div>
          </div>
          {stackPlaybook.guardrailNote && (
            <div className="text-[11px] text-amber-700 dark:text-amber-400">
              Guardrail: {stackPlaybook.guardrailNote}
            </div>
          )}
        </div>
      )}

      {/* Split Pane */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Findings List */}
        <div className="lg:col-span-5 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col max-h-[680px]">
          <div className="border-b border-slate-200 dark:border-slate-800 px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
            Normalized Findings
          </div>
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
        </div>

        {/* Right: Code Viewer + Triage Controls */}
        <div className="lg:col-span-7 flex flex-col gap-4">
          <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-[410px]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 px-4 py-2.5">
              <div className="flex items-center gap-2 text-xs font-mono text-slate-700 dark:text-slate-300 min-w-0">
                <Code2 className="h-4 w-4 text-slate-500 shrink-0" />
                <span className="font-semibold truncate">{activeSlug || 'No plugin selected'}</span>
                {activeFilePath && (
                  <>
                    <span aria-hidden="true">/</span>
                    <span className="truncate">{activeFilePath}</span>
                    {highlightLine > 0 && <span className="text-slate-500">:{highlightLine}</span>}
                  </>
                )}
              </div>

              {filesForSlug.length > 0 && (
                <select
                  aria-label="Indexed source files"
                  value={activeFilePath}
                  onChange={(e) => {
                    setActiveFilePath(e.target.value);
                    setHighlightLine(1);
                  }}
                  className="max-w-[260px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs font-mono focus:outline-none"
                >
                  {filesForSlug.map((fp) => (
                    <option key={fp} value={fp}>
                      {fp}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex-1 overflow-auto bg-slate-50 dark:bg-slate-950 font-mono text-xs leading-5">
              {fileLoading ? (
                <div className="p-6 text-slate-500">Loading source file...</div>
              ) : fileContent !== null ? (
                <div className="min-w-max py-2">
                  {codeLines.map((lineText, idx) => {
                    const lineNumber = idx + 1;
                    const isHighlighted = lineNumber === highlightLine;
                    return (
                      <div
                        key={lineNumber}
                        ref={isHighlighted ? highlightRef : undefined}
                        className={`flex px-3 ${
                          isHighlighted
                            ? 'bg-amber-200/70 dark:bg-amber-900/40 text-slate-950 dark:text-amber-100'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <span className="w-12 shrink-0 select-none pr-3 text-right text-slate-400 dark:text-slate-600 tabular-nums">
                          {lineNumber}
                        </span>
                        <code className="whitespace-pre">{lineText || ' '}</code>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-6 space-y-2 text-xs text-slate-600 dark:text-slate-400">
                  <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
                    <FileText className="h-4 w-4" />
                    Source preview unavailable on disk
                  </div>
                  <p>{fileError || 'Upload the plugin ZIP or PHP/JS source file to inspect full lines here.'}</p>
                  {selectedFinding?.snippet && (
                    <div className="mt-3 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                      {selectedFinding.snippet}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Triage & Verification Panel */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            {selectedFinding ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Triage &amp; Verification Checklist — <span className="font-mono">{selectedFinding.rule_id}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <label htmlFor="triage-status-edit" className="text-xs text-slate-600 dark:text-slate-400">
                      Status:
                    </label>
                    <select
                      id="triage-status-edit"
                      value={triageStatus}
                      onChange={(e) => setTriageStatus(e.target.value as TriageStatus)}
                      className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs focus:outline-none"
                    >
                      {TRIAGE_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-400">{selectedFinding.message}</p>

                <div className="flex flex-wrap items-center gap-5 pt-1 text-xs text-slate-700 dark:text-slate-300">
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
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Researcher trace notes (e.g., wp_ajax_nopriv hook reachable by unauthenticated user, $wpdb->query interpolates $_POST['id'])..."
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-400"
                />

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
                      onClick={() => handleSave(false)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {saving ? 'Saving...' : 'Save Triage'}
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleSave(true)}
                      className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 dark:bg-slate-100 px-3.5 py-1.5 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-50"
                    >
                      Save &amp; Next
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Select a finding from the list on the left to review source context and record triage notes.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
