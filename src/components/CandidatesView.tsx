import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Download, ExternalLink, Globe, Search, Upload } from 'lucide-react';
import {
  getCompactStackLabel,
  getTechStackBucket,
  matchesTechFilter,
  type TechFilterMode,
} from '../lib/techStack.ts';
import type { CandidatePlugin, NormalizedFinding, TriageStatus, WpOrgMetadata } from '../types.ts';

interface CandidatesViewProps {
  candidates: CandidatePlugin[];
  findings: NormalizedFinding[];
  wporg: Record<string, WpOrgMetadata>;
  preferNoAdmin: boolean;
  onTogglePreferNoAdmin: (val: boolean) => void;
  onInspectPlugin: (slug: string) => void;
  onUpdateCandidateTriage: (candidateId: string, status: TriageStatus) => Promise<void>;
  onCheckWpOrgBatch: (slugs?: string[]) => Promise<void>;
  onLookupSingleSlug: (slug: string) => Promise<void>;
  onOpenImport: (mode: 'folder' | 'zip' | 'report') => void;
  wporgBusy: boolean;
}

const TRIAGE_STATUSES: TriageStatus[] = [
  'New',
  'Reviewing',
  'False Positive',
  'Needs Deeper Trace',
  'Confirmed',
  'Reported',
];

type SortKey =
  | 'score'
  | 'installs'
  | 'slug'
  | 'stack'
  | 'js_files'
  | 'no_admin'
  | 'phpstan'
  | 'psalm'
  | 'js_sinks'
  | 'findings'
  | 'triage';

const PAGE_SIZE = 50;

export const CandidatesView: React.FC<CandidatesViewProps> = ({
  candidates,
  findings,
  wporg,
  preferNoAdmin,
  onTogglePreferNoAdmin,
  onInspectPlugin,
  onUpdateCandidateTriage,
  onCheckWpOrgBatch,
  onLookupSingleSlug,
  onOpenImport,
  wporgBusy,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [techFilter, setTechFilter] = useState<TechFilterMode>('ALL');
  const [installFilter, setInstallFilter] = useState('ALL');
  const [triageFilter, setTriageFilter] = useState<'ALL' | TriageStatus>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('score');
  const [sortDesc, setSortDesc] = useState(true);
  const [page, setPage] = useState(0);
  const [slugLookupInput, setSlugLookupInput] = useState('');
  const [lastLookupSlug, setLastLookupSlug] = useState<string | null>(null);

  const findingsCountBySlug = useMemo(() => {
    const map: Record<string, number> = {};
    for (const f of findings) {
      map[f.slug] = (map[f.slug] || 0) + 1;
    }
    return map;
  }, [findings]);

  const uncachedWpOrgCount = useMemo(() => {
    const unique = new Set(candidates.map((c) => c.slug));
    let pending = 0;
    for (const s of unique) {
      const m = wporg[s];
      if (!m || m.status === 'transient_error') pending++;
    }
    return pending;
  }, [candidates, wporg]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    categoryFilter !== 'ALL' ||
    techFilter !== 'ALL' ||
    installFilter !== 'ALL' ||
    triageFilter !== 'ALL';

  const resetFilters = () => {
    setSearchQuery('');
    setCategoryFilter('ALL');
    setTechFilter('ALL');
    setInstallFilter('ALL');
    setTriageFilter('ALL');
    setPage(0);
  };

  const metrics = useMemo(() => {
    const uniquePlugins = new Set(candidates.map((c) => c.slug)).size;
    const noAdmin = candidates.filter((c) => !c.high_priv_gate_present).length;
    const highThreat = candidates.filter((c) => c.categories.toUpperCase().includes('HIGH_THREAT')).length;
    const reactOrBlock = candidates.filter((c) => c.has_react || c.has_gutenberg).length;
    const closed = Object.values(wporg).filter((w) => w.status === 'closed' || w.status === 'not_found').length;
    return {
      totalHits: candidates.length,
      uniquePlugins,
      noAdmin,
      highThreat,
      reactOrBlock,
      totalFindings: findings.length,
      closed,
    };
  }, [candidates, findings, wporg]);

  const filteredAndSorted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = candidates.filter((c) => {
      const catsUpper = c.categories.toUpperCase();
      const noAdmin = !c.high_priv_gate_present;
      const jsSinks = c.js_sink_count ?? 0;

      if (categoryFilter === 'NO_ADMIN_GATE' && !noAdmin) return false;
      else if (categoryFilter === 'REACT' && !c.has_react) return false;
      else if (categoryFilter === 'GUTENBERG' && !c.has_gutenberg) return false;
      else if (categoryFilter === 'JS_DOM' && jsSinks <= 0 && !catsUpper.includes('JS_DOM')) return false;
      else if (
        categoryFilter !== 'ALL' &&
        categoryFilter !== 'NO_ADMIN_GATE' &&
        categoryFilter !== 'REACT' &&
        categoryFilter !== 'GUTENBERG' &&
        categoryFilter !== 'JS_DOM' &&
        !catsUpper.includes(categoryFilter)
      ) {
        return false;
      }

      const meta = wporg[c.slug];
      const installs = meta?.active_installs ?? null;
      if (installFilter !== 'ALL') {
        if (installFilter === 'CLOSED_OR_NA') {
          if (!meta || (meta.status !== 'closed' && meta.status !== 'not_found')) return false;
        } else {
          if (typeof installs !== 'number') return false;
          if (installFilter === '25+' && installs < 25) return false;
          if (installFilter === '500+' && installs < 500) return false;
          if (installFilter === '50000+' && installs < 50000) return false;
          if (installFilter === 'STD_SCOPE_MATCH') {
            const req = catsUpper.includes('HIGH_THREAT')
              ? 25
              : catsUpper.includes('SQLI') || catsUpper.includes('STORED_XSS')
                ? 500
                : 50000;
            if (installs < req) return false;
          }
        }
      }

      if (triageFilter !== 'ALL' && c.triage_status !== triageFilter) {
        return false;
      }

      if (!matchesTechFilter(c, techFilter)) {
        return false;
      }

      if (q) {
        const bucket = getTechStackBucket(c);
        const hay = `${c.slug} ${c.plugin_zip} ${c.categories} ${bucket} ${c.file} ${c.entry_points} ${c.high_threat_sinks} ${c.sqli_sinks} ${c.tech_evidence || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    return [...list].sort((a, b) => {
      if (preferNoAdmin && sortKey === 'score') {
        const gateA = a.high_priv_gate_present ? 1 : 0;
        const gateB = b.high_priv_gate_present ? 1 : 0;
        if (gateA !== gateB) return gateA - gateB;
      }

      let cmp = 0;
      if (sortKey === 'score') cmp = a.score - b.score;
      else if (sortKey === 'installs') cmp = (wporg[a.slug]?.active_installs ?? -1) - (wporg[b.slug]?.active_installs ?? -1);
      else if (sortKey === 'slug') cmp = a.slug.localeCompare(b.slug);
      else if (sortKey === 'stack') cmp = getCompactStackLabel(a).localeCompare(getCompactStackLabel(b));
      else if (sortKey === 'js_files') cmp = (a.js_file_count ?? 0) - (b.js_file_count ?? 0);
      else if (sortKey === 'no_admin') cmp = (a.high_priv_gate_present ? 0 : 1) - (b.high_priv_gate_present ? 0 : 1);
      else if (sortKey === 'phpstan') cmp = (a.phpstan_count ?? -1) - (b.phpstan_count ?? -1);
      else if (sortKey === 'psalm') cmp = (a.psalm_count ?? -1) - (b.psalm_count ?? -1);
      else if (sortKey === 'js_sinks') cmp = (a.js_sink_count ?? 0) - (b.js_sink_count ?? 0);
      else if (sortKey === 'findings') cmp = (findingsCountBySlug[a.slug] || 0) - (findingsCountBySlug[b.slug] || 0);
      else if (sortKey === 'triage') cmp = a.triage_status.localeCompare(b.triage_status);

      return sortDesc ? -cmp : cmp;
    });
  }, [
    candidates,
    wporg,
    searchQuery,
    categoryFilter,
    techFilter,
    installFilter,
    triageFilter,
    sortKey,
    sortDesc,
    preferNoAdmin,
    findingsCountBySlug,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = filteredAndSorted.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDesc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortDesc(true);
    }
    setPage(0);
  };

  const handleExportCsv = () => {
    if (filteredAndSorted.length === 0) return;
    const headers = [
      'score',
      'active_installs',
      'wporg_status',
      'version',
      'requires_php',
      'plugin_zip',
      'categories',
      'stack',
      'js_files',
      'no_admin_gate',
      'phpstan_issues',
      'psalm_issues',
      'has_js',
      'has_react',
      'has_gutenberg',
      'js_sink_count',
      'tech_evidence',
      'triage_status',
      'file',
    ];
    const escapeCell = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const rows = filteredAndSorted.map((c) => {
      const m = wporg[c.slug];
      return [
        c.score,
        m?.active_installs ?? '',
        m?.status ?? '',
        m?.version ?? '',
        m?.requires_php ?? '',
        c.plugin_zip,
        c.categories,
        getTechStackBucket(c),
        c.js_file_count ?? 0,
        !c.high_priv_gate_present ? 'YES' : 'no',
        c.phpstan_count ?? '',
        c.psalm_count ?? '',
        Boolean(c.has_js),
        Boolean(c.has_react),
        Boolean(c.has_gutenberg),
        c.js_sink_count ?? 0,
        c.tech_evidence ?? '',
        c.triage_status,
        c.file,
      ]
        .map(escapeCell)
        .join(',');
    });
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'shortlist_candidates.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSingleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = slugLookupInput.trim().toLowerCase().replace(/\.zip$/i, '').replace(/(\.[0-9]+)+$/i, '');
    if (!cleaned) return;
    setLastLookupSlug(cleaned);
    await onLookupSingleSlug(cleaned);
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return null;
    return sortDesc ? <ArrowDown className="inline h-3 w-3 ml-1" /> : <ArrowUp className="inline h-3 w-3 ml-1" />;
  };

  const normalizedTyped = slugLookupInput.trim().toLowerCase().replace(/\.zip$/i, '').replace(/(\.[0-9]+)+$/i, '');
  const latestLookupMeta = wporg[normalizedTyped] || (lastLookupSlug ? wporg[lastLookupSlug] : undefined);

  return (
    <div className="space-y-5">
      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="px-4 py-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">Candidate Hits</div>
          <div className="mt-1 text-lg font-semibold font-mono tabular-nums">{metrics.totalHits}</div>
        </div>
        <div className="px-4 py-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">Unique Plugins</div>
          <div className="mt-1 text-lg font-semibold font-mono tabular-nums">{metrics.uniquePlugins}</div>
        </div>
        <div className="px-4 py-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">No Admin Gate</div>
          <div className="mt-1 text-lg font-semibold font-mono tabular-nums">{metrics.noAdmin}</div>
        </div>
        <div className="px-4 py-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">High Threat / React·Block</div>
          <div className="mt-1 text-lg font-semibold font-mono tabular-nums">
            {metrics.highThreat} / {metrics.reactOrBlock}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">Structured Findings</div>
          <div className="mt-1 text-lg font-semibold font-mono tabular-nums">{metrics.totalFindings}</div>
        </div>
        <div className="px-4 py-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">Closed / Delisted</div>
          <div className="mt-1 text-lg font-semibold font-mono tabular-nums">{metrics.closed}</div>
        </div>
      </div>

      {/* Live WordPress.org Slug Verifier */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 px-4 py-3">
        <form onSubmit={handleSingleLookup} className="flex flex-wrap items-center gap-2">
          <Globe className="h-4 w-4 text-slate-500 shrink-0" />
          <label htmlFor="wporg-slug-check" className="text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
            WordPress.org Scope Lookup:
          </label>
          <input
            id="wporg-slug-check"
            type="text"
            value={slugLookupInput}
            onChange={(e) => setSlugLookupInput(e.target.value)}
            placeholder="Enter plugin slug or zip (e.g. surecart)"
            className="w-60 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-400"
          />
          <button
            type="submit"
            disabled={wporgBusy || !slugLookupInput.trim()}
            className="rounded-md bg-slate-900 dark:bg-slate-100 px-3 py-1.5 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            Query WP.org API
          </button>
        </form>

        {latestLookupMeta && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300 font-mono">
            <span className="font-semibold text-slate-900 dark:text-slate-100">{latestLookupMeta.slug}</span>
            <span aria-hidden="true">·</span>
            <span
              className={
                latestLookupMeta.status === 'active'
                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                  : latestLookupMeta.status === 'closed' || latestLookupMeta.status === 'not_found'
                    ? 'text-red-700 dark:text-red-400 font-semibold'
                    : 'text-amber-700 dark:text-amber-400 font-semibold'
              }
            >
              {latestLookupMeta.status.toUpperCase()}
            </span>
            {typeof latestLookupMeta.active_installs === 'number' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{latestLookupMeta.active_installs.toLocaleString()} installs</span>
              </>
            )}
            {latestLookupMeta.version && (
              <>
                <span aria-hidden="true">·</span>
                <span>v{latestLookupMeta.version}</span>
              </>
            )}
            {latestLookupMeta.tested && (
              <>
                <span aria-hidden="true">·</span>
                <span>WP {latestLookupMeta.tested}</span>
              </>
            )}
            {latestLookupMeta.requires_php && (
              <>
                <span aria-hidden="true">·</span>
                <span>PHP {latestLookupMeta.requires_php}+</span>
              </>
            )}
            {latestLookupMeta.error_message && (
              <>
                <span aria-hidden="true">·</span>
                <span>{latestLookupMeta.error_message}</span>
              </>
            )}
          </div>
        )}
      </div>

      {/* Filter & Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(0);
              }}
              placeholder="Filter slug, sink, tech..."
              className="w-52 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-400"
            />
          </div>

          <select
            aria-label="Category filter"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(0);
            }}
            className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs focus:outline-none"
          >
            <option value="ALL">All Categories</option>
            <option value="HIGH_THREAT">HIGH_THREAT</option>
            <option value="SQLI">SQLI</option>
            <option value="STORED_XSS">STORED_XSS</option>
            <option value="NO_ADMIN_GATE">NO_ADMIN_GATE</option>
            <option value="REACT">REACT STACK</option>
            <option value="GUTENBERG">GUTENBERG BLOCKS</option>
            <option value="JS_DOM">JS / DOM SINKS</option>
          </select>

          <select
            aria-label="Tech stack filter"
            value={techFilter}
            onChange={(e) => {
              setTechFilter(e.target.value as TechFilterMode);
              setPage(0);
            }}
            className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono focus:outline-none"
          >
            <option value="ALL">Tech Stack: ALL</option>
            <option value="HAS_REACT">HAS_REACT</option>
            <option value="HAS_GUTENBERG">HAS_GUTENBERG</option>
            <option value="REACT_GUTENBERG">REACT_GUTENBERG</option>
            <option value="CLASSIC_JS">CLASSIC_JS</option>
            <option value="NO_JS">NO_JS (PHP_ONLY)</option>
          </select>

          <select
            aria-label="Wordfence install scope filter"
            value={installFilter}
            onChange={(e) => {
              setInstallFilter(e.target.value);
              setPage(0);
            }}
            className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs focus:outline-none"
          >
            <option value="ALL">All Install Counts</option>
            <option value="STD_SCOPE_MATCH">WF Standard Scope Match</option>
            <option value="25+">25+ Installs (HT)</option>
            <option value="500+">500+ Installs (SQLi/XSS)</option>
            <option value="50000+">50,000+ Installs</option>
            <option value="CLOSED_OR_NA">Closed / Delisted</option>
          </select>

          <select
            aria-label="Candidate triage status filter"
            value={triageFilter}
            onChange={(e) => {
              setTriageFilter(e.target.value as 'ALL' | TriageStatus);
              setPage(0);
            }}
            className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs focus:outline-none"
          >
            <option value="ALL">All Triage</option>
            {TRIAGE_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <label className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={preferNoAdmin}
              onChange={(e) => onTogglePreferNoAdmin(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-700"
            />
            Prefer no admin gate
          </label>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Reset Filters
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={wporgBusy || uncachedWpOrgCount === 0}
            onClick={() => onCheckWpOrgBatch()}
            className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {wporgBusy ? 'Checking WP.org...' : `Check Batch WP.org (${uncachedWpOrgCount})`}
          </button>
          <button
            type="button"
            disabled={filteredAndSorted.length === 0}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Candidates Table or Empty State */}
      {candidates.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-16 text-center">
          <h3 className="text-base font-semibold">No Plugin Candidates Loaded</h3>
          <p className="mt-2 max-w-lg text-sm text-slate-600 dark:text-slate-400">
            Upload a WordPress plugin archive to run Stage 1 PHP &amp; Non-PHP triage, or import reports from{' '}
            <code className="font-mono text-xs">pyprescan.py</code>, <code className="font-mono text-xs">plugin_tech_scan.csv</code>,
            PHPStan, Psalm, PHPCS, or Semgrep.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onOpenImport('folder')}
              className="inline-flex items-center gap-2 rounded-md bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5" />
              Choose Plugin Folder
            </button>
            <button
              type="button"
              onClick={() => onOpenImport('zip')}
              className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Upload Single ZIP
            </button>
            <button
              type="button"
              onClick={() => onOpenImport('report')}
              className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Import Report / Tech CSV
            </button>
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400">
                  <th className="px-3 py-2.5 font-medium cursor-pointer whitespace-nowrap" onClick={() => toggleSort('score')}>
                    Score {renderSortIcon('score')}
                  </th>
                  <th className="px-3 py-2.5 font-medium cursor-pointer whitespace-nowrap text-right" onClick={() => toggleSort('installs')}>
                    Installs {renderSortIcon('installs')}
                  </th>
                  <th className="px-3 py-2.5 font-medium whitespace-nowrap">WP.org</th>
                  <th className="px-3 py-2.5 font-medium cursor-pointer whitespace-nowrap" onClick={() => toggleSort('slug')}>
                    Plugin {renderSortIcon('slug')}
                  </th>
                  <th className="px-3 py-2.5 font-medium whitespace-nowrap">Categories</th>
                  <th className="px-3 py-2.5 font-medium cursor-pointer whitespace-nowrap" onClick={() => toggleSort('stack')}>
                    Stack {renderSortIcon('stack')}
                  </th>
                  <th className="px-3 py-2.5 font-medium cursor-pointer whitespace-nowrap text-right" onClick={() => toggleSort('js_files')}>
                    JS Files {renderSortIcon('js_files')}
                  </th>
                  <th className="px-3 py-2.5 font-medium cursor-pointer whitespace-nowrap" onClick={() => toggleSort('no_admin')}>
                    No Admin {renderSortIcon('no_admin')}
                  </th>
                  <th className="px-3 py-2.5 font-medium cursor-pointer whitespace-nowrap text-right" onClick={() => toggleSort('phpstan')}>
                    PHPStan {renderSortIcon('phpstan')}
                  </th>
                  <th className="px-3 py-2.5 font-medium cursor-pointer whitespace-nowrap text-right" onClick={() => toggleSort('psalm')}>
                    Psalm {renderSortIcon('psalm')}
                  </th>
                  <th className="px-3 py-2.5 font-medium cursor-pointer whitespace-nowrap text-right" onClick={() => toggleSort('js_sinks')}>
                    JS Sinks {renderSortIcon('js_sinks')}
                  </th>
                  <th className="px-3 py-2.5 font-medium cursor-pointer whitespace-nowrap text-right" onClick={() => toggleSort('findings')}>
                    Findings {renderSortIcon('findings')}
                  </th>
                  <th className="px-3 py-2.5 font-medium cursor-pointer whitespace-nowrap" onClick={() => toggleSort('triage')}>
                    Triage {renderSortIcon('triage')}
                  </th>
                  <th className="px-3 py-2.5 font-medium whitespace-nowrap">Entry / File</th>
                  <th className="px-3 py-2.5 font-medium text-right whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {pageRows.length === 0 ? (
                  <tr>
                    <td colSpan={15} className="px-4 py-10 text-center text-xs text-slate-500">
                      No candidates match your current filters.{' '}
                      <button type="button" onClick={resetFilters} className="font-medium text-blue-600 dark:text-blue-400 underline">
                        Reset filters
                      </button>
                    </td>
                  </tr>
                ) : (
                  pageRows.map((c) => {
                    const meta = wporg[c.slug];
                    const fCount = findingsCountBySlug[c.slug] || 0;
                    const stackLabel = getCompactStackLabel(c);
                    const jsFiles = c.js_file_count ?? 0;
                    return (
                      <tr
                        key={c.id}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                      >
                        <td className="px-3 py-2.5 font-mono tabular-nums font-semibold">{c.score}</td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-right">
                          {typeof meta?.active_installs === 'number' ? meta.active_installs.toLocaleString() : '-'}
                        </td>
                        <td className="px-3 py-2.5 font-mono">
                          {meta ? (
                            <span
                              className={
                                meta.status === 'active'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : meta.status === 'closed' || meta.status === 'not_found'
                                    ? 'text-red-700 dark:text-red-400 font-semibold'
                                    : 'text-amber-700 dark:text-amber-400'
                              }
                            >
                              {meta.status === 'active'
                                ? `Active${meta.version ? ` v${meta.version}` : ''}`
                                : meta.status === 'closed'
                                  ? 'Closed'
                                  : meta.status === 'not_found'
                                    ? 'Not Found'
                                    : 'Retry'}
                            </span>
                          ) : (
                            <span className="text-slate-400">Unchecked</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono font-medium">{c.slug}</td>
                        <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">{c.categories || '-'}</td>
                        <td
                          className="px-3 py-2.5 font-mono whitespace-nowrap"
                          title={c.tech_evidence ? `Evidence: ${c.tech_evidence}` : getTechStackBucket(c)}
                        >
                          <span
                            className={
                              stackLabel === 'PHP_ONLY'
                                ? 'text-slate-400'
                                : stackLabel === 'REACT+GUTEN' || stackLabel === 'REACT'
                                  ? 'font-semibold text-blue-700 dark:text-blue-400'
                                  : 'font-semibold text-slate-800 dark:text-slate-200'
                            }
                          >
                            {stackLabel}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-right text-slate-700 dark:text-slate-300">
                          {jsFiles}
                        </td>
                        <td className="px-3 py-2.5 font-mono">
                          {!c.high_priv_gate_present ? (
                            <span className="font-semibold text-amber-700 dark:text-amber-400">YES</span>
                          ) : (
                            <span className="text-slate-500">no</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-right">
                          {c.phpstan_count ?? '-'}
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-right">
                          {c.psalm_count ?? '-'}
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-right">
                          {c.js_sink_count ?? 0}
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-right">{fCount}</td>
                        <td className="px-3 py-2.5">
                          <select
                            aria-label={`Triage status for ${c.slug}`}
                            value={c.triage_status}
                            onChange={(e) => onUpdateCandidateTriage(c.id, e.target.value as TriageStatus)}
                            className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 text-[11px] focus:outline-none"
                          >
                            {TRIAGE_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-600 dark:text-slate-400 max-w-[200px] truncate" title={c.file}>
                          {c.file}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onInspectPlugin(c.slug)}
                            className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            Inspect
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-slate-200 dark:border-slate-800 px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">
            <span className="tabular-nums">
              Showing {filteredAndSorted.length === 0 ? 0 : safePage * PAGE_SIZE + 1}–
              {Math.min((safePage + 1) * PAGE_SIZE, filteredAndSorted.length)} of {filteredAndSorted.length} candidates
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                Prev
              </button>
              <span className="font-mono tabular-nums">
                Page {safePage + 1} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages - 1}
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
