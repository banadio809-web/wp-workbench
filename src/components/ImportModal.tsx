import React, { useMemo, useState } from 'react';
import { Check, FileCode2, FileSpreadsheet, FolderOpen, Square, Upload, X } from 'lucide-react';

export type ImportModalMode = 'folder' | 'zip' | 'php' | 'report';

export interface FolderPluginItem {
  id: string;
  kind: 'zip' | 'dir';
  name: string;
  slug: string;
  sizeBytes: number;
  zipFile?: File;
  dirFiles?: Array<{ relPath: string; file: File }>;
}

export interface BatchScanProgress {
  running: boolean;
  done: number;
  total: number;
  current: string;
  stopped: boolean;
}

export interface BatchItemStatus {
  scanned?: boolean;
  scanError?: string;
}

interface ImportModalProps {
  isOpen: boolean;
  initialMode: 'folder' | 'zip' | 'report';
  defaultSlug: string;
  existingSlugs: Set<string>;
  batchProgress: BatchScanProgress | null;
  batchStatuses: Record<string, BatchItemStatus>;
  onClose: () => void;
  onStartBatchScan: (targets: FolderPluginItem[]) => void;
  onStopBatchScan: () => void;
  onScanZip: (filename: string, base64: string) => Promise<void>;
  onUploadPhp: (slug: string, files: Array<{ path: string; content: string }>) => Promise<void>;
  onImportReport: (tool: string, slug: string, content: string) => Promise<void>;
}

type ReportToolOption = 'candidates' | 'tech_csv' | 'phpstan' | 'psalm' | 'phpcs' | 'semgrep';

interface IndexedFileRef {
  relPath: string;
  file: File;
}

const SOURCE_EXT_RE = /\.(php|inc|phtml|js|jsx|ts|tsx|mjs|json|txt|md)$/i;
const SKIP_DIR_SEGMENTS = new Set(['node_modules', '.git', 'vendor', '.svn', '.hg']);
const FOLDER_PAGE_SIZE = 100;

function extractSlugFromName(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/\.zip$/i, '')
      .replace(/\.(?:v?\d+(?:\.\d+)*(?:-[a-z0-9._-]+)?)$/i, '')
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-|-$/g, '') || 'uploaded-plugin'
  );
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export async function fileToBase64(file: File): Promise<string> {
  const arrayBuf = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function collectDroppedFiles(dataTransfer: DataTransfer): Promise<IndexedFileRef[]> {
  const collected: IndexedFileRef[] = [];
  const items = Array.from(dataTransfer.items || []);

  type AnyEntry = {
    isFile: boolean;
    isDirectory: boolean;
    name: string;
    fullPath?: string;
    file?: (cb: (f: File) => void, err?: () => void) => void;
    createReader?: () => { readEntries: (cb: (entries: AnyEntry[]) => void, err?: () => void) => void };
  };

  async function walkEntry(entry: AnyEntry, prefix: string): Promise<void> {
    if (entry.isFile && entry.file) {
      const f = await new Promise<File | null>((resolve) => {
        entry.file?.(
          (file) => resolve(file),
          () => resolve(null)
        );
      });
      if (f) {
        collected.push({ relPath: prefix ? `${prefix}/${f.name}` : f.name, file: f });
      }
      return;
    }

    if (entry.isDirectory && entry.createReader) {
      if (SKIP_DIR_SEGMENTS.has(entry.name)) return;
      const reader = entry.createReader();
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      while (true) {
        const batch = await new Promise<AnyEntry[]>((resolve) => {
          reader.readEntries(
            (entries) => resolve(entries),
            () => resolve([])
          );
        });
        if (batch.length === 0) break;
        for (const child of batch) {
          await walkEntry(child, nextPrefix);
        }
      }
    }
  }

  let usedEntries = false;
  for (const item of items) {
    const getEntry = (item as DataTransferItem & { webkitGetAsEntry?: () => AnyEntry | null }).webkitGetAsEntry;
    const entry = typeof getEntry === 'function' ? getEntry.call(item) : null;
    if (entry) {
      usedEntries = true;
      await walkEntry(entry, '');
    }
  }

  if (!usedEntries && dataTransfer.files.length > 0) {
    for (const f of Array.from(dataTransfer.files)) {
      collected.push({ relPath: f.name, file: f });
    }
  }

  return collected;
}

export const ImportModal: React.FC<ImportModalProps> = ({
  isOpen,
  initialMode,
  defaultSlug,
  existingSlugs,
  batchProgress,
  batchStatuses,
  onClose,
  onStartBatchScan,
  onStopBatchScan,
  onScanZip,
  onUploadPhp,
  onImportReport,
}) => {
  const [mode, setMode] = useState<ImportModalMode>(initialMode);
  const [reportTool, setReportTool] = useState<ReportToolOption>('candidates');
  const [slugInput, setSlugInput] = useState(defaultSlug || 'sample-plugin');
  const [reportText, setReportText] = useState('');
  const [sourceFilename, setSourceFilename] = useState('plugin-ajax.php');
  const [sourceContent, setSourceContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [indexingStatus, setIndexingStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Folder queue state
  const [folderRootName, setFolderRootName] = useState('');
  const [totalRawFiles, setTotalRawFiles] = useState(0);
  const [folderItems, setFolderItems] = useState<FolderPluginItem[]>([]);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [folderFilter, setFolderFilter] = useState('');
  const [folderPage, setFolderPage] = useState(0);
  const [dragActive, setDragActive] = useState(false);

  const batchRunning = Boolean(batchProgress?.running);

  React.useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      if (defaultSlug) setSlugInput(defaultSlug);
      setError(null);
    }
  }, [isOpen, initialMode, defaultSlug]);

  React.useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !indexingStatus) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, indexingStatus, onClose]);

  const filteredFolderItems = useMemo(() => {
    const q = folderFilter.trim().toLowerCase();
    if (!q) return folderItems;
    return folderItems.filter((it) => it.name.toLowerCase().includes(q) || it.slug.toLowerCase().includes(q));
  }, [folderItems, folderFilter]);

  const totalFolderPages = Math.max(1, Math.ceil(filteredFolderItems.length / FOLDER_PAGE_SIZE));
  const safeFolderPage = Math.min(folderPage, totalFolderPages - 1);
  const visibleFolderItems = useMemo(() => {
    const start = safeFolderPage * FOLDER_PAGE_SIZE;
    return filteredFolderItems.slice(start, start + FOLDER_PAGE_SIZE);
  }, [filteredFolderItems, safeFolderPage]);

  if (!isOpen) return null;

  const indexPickedFiles = async (refs: IndexedFileRef[], fallbackRootName: string) => {
    if (refs.length === 0) return;

    setError(null);
    setFolderPage(0);
    setTotalRawFiles(refs.length);
    setIndexingStatus(`Indexing ${refs.length.toLocaleString()} files...`);
    await yieldToMain();

    const firstRel = refs[0].relPath.replace(/\\/g, '/');
    const rootName = firstRel.includes('/') ? firstRel.split('/').filter(Boolean)[0] : fallbackRootName;
    setFolderRootName(rootName || fallbackRootName);

    const zips: FolderPluginItem[] = [];
    const dirMap = new Map<string, Array<{ relPath: string; file: File }>>();
    const rootLooseFiles: Array<{ relPath: string; file: File }> = [];

    for (let i = 0; i < refs.length; i++) {
      if (i > 0 && i % 2000 === 0) {
        setIndexingStatus(`Indexing ${i.toLocaleString()} / ${refs.length.toLocaleString()} files...`);
        await yieldToMain();
      }
      const { relPath, file: f } = refs[i];
      const rel = relPath.replace(/\\/g, '/');
      const parts = rel.split('/').filter(Boolean);
      const insideParts = parts.length > 1 ? parts.slice(1) : parts;
      if (insideParts.length === 0) continue;

      if (f.name.toLowerCase().endsWith('.zip')) {
        zips.push({
          id: `zip:${rel}`,
          kind: 'zip',
          name: f.name,
          slug: extractSlugFromName(f.name),
          sizeBytes: f.size,
          zipFile: f,
        });
        continue;
      }

      if (insideParts.some((p) => SKIP_DIR_SEGMENTS.has(p))) {
        continue;
      }

      if (!SOURCE_EXT_RE.test(f.name) || f.name.toLowerCase().endsWith('.min.js')) continue;

      if (insideParts.length === 1) {
        rootLooseFiles.push({ relPath: insideParts[0], file: f });
      } else {
        const subFolder = insideParts[0];
        const subRel = insideParts.slice(1).join('/');
        const list = dirMap.get(subFolder) || [];
        list.push({ relPath: subRel, file: f });
        dirMap.set(subFolder, list);
      }
    }

    const dirs: FolderPluginItem[] = [];
    for (const [subName, list] of dirMap.entries()) {
      const totalSize = list.reduce((sum, item) => sum + item.file.size, 0);
      dirs.push({
        id: `dir:${subName}`,
        kind: 'dir',
        name: `${subName}/`,
        slug: extractSlugFromName(subName),
        sizeBytes: totalSize,
        dirFiles: list,
      });
    }

    if (zips.length === 0 && dirs.length === 0 && rootLooseFiles.length > 0) {
      const totalSize = rootLooseFiles.reduce((sum, item) => sum + item.file.size, 0);
      dirs.push({
        id: `dir:${rootName || 'folder'}`,
        kind: 'dir',
        name: `${rootName || 'folder'}/`,
        slug: extractSlugFromName(rootName || 'uploaded-plugin'),
        sizeBytes: totalSize,
        dirFiles: rootLooseFiles,
      });
    }

    const combined = [...zips, ...dirs].sort((a, b) => a.name.localeCompare(b.name));
    setFolderItems(combined);

    // Pre-select up to 10 unscanned items so Confirm & Scan is immediately ready
    const unscanned = combined.filter((it) => !existingSlugs.has(it.slug));
    const initialPick = (unscanned.length > 0 ? unscanned : combined).slice(0, 10);
    setCheckedIds(new Set(initialPick.map((it) => it.id)));

    setIndexingStatus(null);
    if (combined.length === 0) {
      setError('No .zip plugin archives or PHP/JS source files were found inside the chosen folder.');
    }
  };

  const handleFolderPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const refs: IndexedFileRef[] = Array.from(fileList).map((f) => ({
      relPath: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
      file: f,
    }));
    e.target.value = '';
    await indexPickedFiles(refs, 'Selected Folder');
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (batchRunning || indexingStatus) return;
    const refs = await collectDroppedFiles(e.dataTransfer);
    await indexPickedFiles(refs, 'Dropped Folder');
  };

  const toggleItemChecked = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllFiltered = () => {
    setCheckedIds(new Set(filteredFolderItems.map((it) => it.id)));
  };

  const clearSelection = () => {
    setCheckedIds(new Set());
  };

  const selectFirstN = (n: number) => {
    setCheckedIds(new Set(filteredFolderItems.slice(0, n).map((it) => it.id)));
  };

  const selectFirstNUnscanned = (n: number) => {
    const unscanned = filteredFolderItems.filter((it) => !batchStatuses[it.id]?.scanned && !existingSlugs.has(it.slug));
    setCheckedIds(new Set(unscanned.slice(0, n).map((it) => it.id)));
  };

  const selectNextN = (n: number) => {
    let lastPos = -1;
    filteredFolderItems.forEach((it, idx) => {
      if (checkedIds.has(it.id)) lastPos = idx;
    });
    const slice = filteredFolderItems.slice(lastPos + 1, lastPos + 1 + n);
    setCheckedIds(new Set(slice.map((it) => it.id)));
  };

  const handleScanChecked = () => {
    const targets = folderItems.filter((it) => checkedIds.has(it.id));
    if (targets.length === 0) {
      setError('Check at least one plugin file or folder to scan.');
      return;
    }
    setError(null);
    onStartBatchScan(targets);
  };

  const handleZipFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const base64 = await fileToBase64(file);
      await onScanZip(file.name, base64);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to scan ZIP file');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handleReportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    if (file.name.toLowerCase().endsWith('.csv')) {
      setReportTool('tech_csv');
    }
    setReportText(text);
  };

  const handleSourceFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setSourceFilename(file.name);
    setSourceContent(text);
  };

  const submitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportText.trim()) {
      setError(reportTool === 'tech_csv' ? 'Paste or upload a CSV file first.' : 'Paste or upload a JSON report first.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await onImportReport(reportTool, slugInput.trim(), reportText);
      setReportText('');
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to parse report');
    } finally {
      setBusy(false);
    }
  };

  const submitSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slugInput.trim() || !sourceContent.trim()) {
      setError('Plugin slug and source code are required.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await onUploadPhp(slugInput.trim(), [{ path: sourceFilename.trim() || 'plugin.php', content: sourceContent }]);
      setSourceContent('');
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to scan source file');
    } finally {
      setBusy(false);
    }
  };

  const needsSlug = reportTool !== 'candidates' && reportTool !== 'tech_csv';
  const checkedCount = folderItems.filter((it) => checkedIds.has(it.id)).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !indexingStatus) onClose();
      }}
    >
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-lg overflow-hidden">
        <div className="shrink-0 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
          <h2 id="import-modal-title" className="text-base font-semibold">
            Choose Plugin Folder, Upload ZIP, or Import Reports
          </h2>
          <button
            type="button"
            disabled={Boolean(indexingStatus)}
            onClick={onClose}
            aria-label="Close modal"
            title={batchRunning ? 'Hide window (scan keeps running in background)' : 'Close'}
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="shrink-0 border-b border-slate-200 dark:border-slate-800 px-6 py-3">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-md bg-slate-100 dark:bg-slate-800 p-1">
            <button
              type="button"
              onClick={() => setMode('folder')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                mode === 'folder'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Choose Folder (Pick N)
            </button>
            <button
              type="button"
              onClick={() => setMode('zip')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                mode === 'zip'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Single Plugin ZIP
            </button>
            <button
              type="button"
              onClick={() => setMode('php')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                mode === 'php'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Index PHP / JS Source
            </button>
            <button
              type="button"
              onClick={() => setMode('report')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                mode === 'report'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Import Report / CSV
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {error && (
            <div className="mb-4 rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {mode === 'folder' && (
            <div
              className="space-y-4"
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Choose or drop a folder of plugin <code className="font-mono">.zip</code> archives or subfolders.
                    Pick individual plugins, <span className="font-medium">First 10</span>, or <span className="font-medium">Select All</span>, then confirm below.
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Tip: For 10,000+ local files, browsers show a folder-read prompt first — or use the Desktop Python Workbench (<code className="font-mono">Folder Queue</code> tab) for instant zero-upload scanning.
                  </p>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-slate-900 dark:bg-slate-100 px-3.5 py-2 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 whitespace-nowrap shrink-0">
                  <FolderOpen className="h-3.5 w-3.5" />
                  {folderItems.length > 0 ? 'Change Folder...' : 'Choose Folder...'}
                  <input
                    type="file"
                    multiple
                    disabled={batchRunning || Boolean(indexingStatus)}
                    onChange={handleFolderPicked}
                    className="sr-only"
                    {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
                  />
                </label>
              </div>

              {indexingStatus && (
                <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-4 py-3 text-xs font-mono text-slate-700 dark:text-slate-300">
                  {indexingStatus}
                </div>
              )}

              {!indexingStatus && folderItems.length === 0 && (
                <div
                  className={`rounded-lg border border-dashed px-6 py-10 text-center transition-colors ${
                    dragActive
                      ? 'border-slate-900 dark:border-slate-200 bg-slate-100 dark:bg-slate-800/60'
                      : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/40'
                  }`}
                >
                  <FolderOpen className="mx-auto mb-2.5 h-6 w-6 text-slate-400" />
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Drag &amp; drop a plugin folder here, or click &ldquo;Choose Folder...&rdquo; above
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Nothing is uploaded until you confirm which checked plugins to scan.
                  </div>
                </div>
              )}

              {folderItems.length > 0 && (
                <>
                  <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 px-3 py-2 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-600 dark:text-slate-300">
                      <span>
                        Indexed <strong className="tabular-nums">{totalRawFiles.toLocaleString()}</strong> files into{' '}
                        <strong className="tabular-nums">{folderItems.length.toLocaleString()}</strong> plugins in{' '}
                        <span className="font-semibold">{folderRootName}</span>
                      </span>
                      <input
                        type="text"
                        value={folderFilter}
                        onChange={(e) => {
                          setFolderFilter(e.target.value);
                          setFolderPage(0);
                        }}
                        placeholder={`Filter ${folderRootName}...`}
                        className="w-48 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-sans focus:outline-none"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={batchRunning}
                        onClick={selectAllFiltered}
                        className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        Select All ({filteredFolderItems.length})
                      </button>
                      <button
                        type="button"
                        disabled={batchRunning}
                        onClick={clearSelection}
                        className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        Clear
                      </button>
                      <button
                        type="button"
                        disabled={batchRunning}
                        onClick={() => selectFirstN(10)}
                        className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        First 10
                      </button>
                      <button
                        type="button"
                        disabled={batchRunning}
                        onClick={() => selectFirstN(25)}
                        className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        First 25
                      </button>
                      <button
                        type="button"
                        disabled={batchRunning}
                        onClick={() => selectFirstNUnscanned(10)}
                        className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        First 10 New
                      </button>
                      <button
                        type="button"
                        disabled={batchRunning}
                        onClick={() => selectNextN(10)}
                        className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        Next 10
                      </button>
                    </div>
                  </div>

                  <div className="max-h-64 overflow-y-auto rounded-md border border-slate-200 dark:border-slate-800">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <tr>
                          <th className="w-9 px-3 py-2">Pick</th>
                          <th className="w-12 px-2 py-2 font-mono">#</th>
                          <th className="px-3 py-2">Plugin Archive / Folder</th>
                          <th className="px-3 py-2">Type</th>
                          <th className="px-3 py-2 text-right">Size</th>
                          <th className="px-3 py-2 text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {visibleFolderItems.map((it, idx) => {
                          const checked = checkedIds.has(it.id);
                          const absIdx = safeFolderPage * FOLDER_PAGE_SIZE + idx + 1;
                          const itemStatus = batchStatuses[it.id];
                          const isScanningNow = batchRunning && batchProgress?.current === it.name;
                          return (
                            <tr
                              key={it.id}
                              onClick={() => !batchRunning && toggleItemChecked(it.id)}
                              className={`cursor-pointer transition-colors ${
                                checked ? 'bg-slate-100/80 dark:bg-slate-800/60' : 'hover:bg-slate-50 dark:hover:bg-slate-800/30'
                              }`}
                            >
                              <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={batchRunning}
                                  onChange={() => toggleItemChecked(it.id)}
                                  aria-label={`Select ${it.name}`}
                                />
                              </td>
                              <td className="px-2 py-2 font-mono tabular-nums text-slate-400">{absIdx}</td>
                              <td className="px-3 py-2 font-mono font-medium">{it.name}</td>
                              <td className="px-3 py-2 font-mono text-slate-500">
                                {it.kind === 'zip' ? 'ZIP' : `Folder (${it.dirFiles?.length || 0} files)`}
                              </td>
                              <td className="px-3 py-2 font-mono tabular-nums text-right text-slate-500">
                                {formatBytes(it.sizeBytes)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono">
                                {itemStatus?.scanError ? (
                                  <span className="text-red-600 dark:text-red-400" title={itemStatus.scanError}>
                                    Error
                                  </span>
                                ) : isScanningNow ? (
                                  <span className="text-blue-600 dark:text-blue-400 font-semibold">Scanning...</span>
                                ) : itemStatus?.scanned ? (
                                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                                    <Check className="h-3 w-3" />
                                    Scanned
                                  </span>
                                ) : existingSlugs.has(it.slug) ? (
                                  <span className="text-blue-600 dark:text-blue-400">In Workspace</span>
                                ) : (
                                  <span className="text-slate-400">Ready</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {totalFolderPages > 1 && (
                    <div className="flex items-center justify-between text-xs font-mono text-slate-500">
                      <span className="tabular-nums">
                        Showing {safeFolderPage * FOLDER_PAGE_SIZE + 1}–
                        {Math.min((safeFolderPage + 1) * FOLDER_PAGE_SIZE, filteredFolderItems.length)} of{' '}
                        {filteredFolderItems.length} plugins
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={safeFolderPage === 0}
                          onClick={() => setFolderPage((p) => Math.max(0, p - 1))}
                          className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
                        >
                          Prev
                        </button>
                        <span className="tabular-nums">
                          Page {safeFolderPage + 1} / {totalFolderPages}
                        </span>
                        <button
                          type="button"
                          disabled={safeFolderPage >= totalFolderPages - 1}
                          onClick={() => setFolderPage((p) => Math.min(totalFolderPages - 1, p + 1))}
                          className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {mode === 'zip' && (
            <div className="space-y-4">
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Upload a single WordPress plugin <code className="font-mono text-xs">.zip</code> archive (up to 25 MB).
                The server unpacks PHP, JS/JSX/TS/TSX, and JSON files (<code className="font-mono text-xs">block.json</code>,{' '}
                <code className="font-mono text-xs">package.json</code>), scans PHP entry points and Non-PHP DOM/React/Gutenberg
                sinks, and queries the WordPress.org Plugin API.
              </p>
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/40 px-6 py-10 text-center hover:border-slate-400 dark:hover:border-slate-600 transition-colors">
                <Upload className="mb-3 h-6 w-6 text-slate-500 dark:text-slate-400" />
                <span className="text-sm font-medium">
                  {busy ? 'Unpacking & scanning archive...' : 'Select a plugin .zip archive'}
                </span>
                <span className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  PHP &amp; Non-PHP source files are indexed locally for line-by-line review
                </span>
                <input
                  type="file"
                  accept=".zip"
                  disabled={busy}
                  onChange={handleZipFileChange}
                  className="sr-only"
                />
              </label>
            </div>
          )}

          {mode === 'php' && (
            <form onSubmit={submitSource} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Plugin Slug
                  </label>
                  <input
                    type="text"
                    value={slugInput}
                    onChange={(e) => setSlugInput(e.target.value)}
                    placeholder="e.g. contact-form-7"
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Relative File Path (.php, .js, .jsx, .ts, .tsx, .json)
                  </label>
                  <input
                    type="text"
                    value={sourceFilename}
                    onChange={(e) => setSourceFilename(e.target.value)}
                    placeholder="includes/ajax-handler.php or src/edit.js"
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-400"
                  />
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    PHP or Non-PHP Source Code
                  </label>
                  <label className="cursor-pointer text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1">
                    <FileCode2 className="h-3.5 w-3.5" />
                    Load source file
                    <input
                      type="file"
                      accept=".php,.inc,.js,.jsx,.ts,.tsx,.mjs,.json"
                      onChange={handleSourceFileChange}
                      className="sr-only"
                    />
                  </label>
                </div>
                <textarea
                  rows={8}
                  value={sourceContent}
                  onChange={(e) => setSourceContent(e.target.value)}
                  placeholder="<?php&#10;add_action('wp_ajax_nopriv_export', 'handle_export');&#10;&#10;// or JS/React block code:&#10;// dangerouslySetInnerHTML={{ __html: userInput }}"
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-400"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-md bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-50"
                >
                  {busy ? 'Scanning...' : 'Scan & Index Source'}
                </button>
              </div>
            </form>
          )}

          {mode === 'report' && (
            <form onSubmit={submitReport} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Scanner / Dataset Format
                  </label>
                  <select
                    value={reportTool}
                    onChange={(e) => setReportTool(e.target.value as ReportToolOption)}
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-400"
                  >
                    <option value="candidates">pyprescan (candidates.json)</option>
                    <option value="tech_csv">Non-PHP Tech Scan (plugin_tech_scan.csv)</option>
                    <option value="phpstan">PHPStan (--error-format=json)</option>
                    <option value="psalm">Psalm (--output-format=json)</option>
                    <option value="phpcs">PHPCS (--report=json)</option>
                    <option value="semgrep">Semgrep (--json)</option>
                  </select>
                </div>
                {needsSlug && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Target Plugin Slug
                    </label>
                    <input
                      type="text"
                      value={slugInput}
                      onChange={(e) => setSlugInput(e.target.value)}
                      placeholder="plugin-slug"
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-400"
                    />
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    {reportTool === 'tech_csv' ? 'Tech Scan CSV Payload' : 'JSON Output Payload'}
                  </label>
                  <label className="cursor-pointer text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1">
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Load .json or .csv file
                    <input type="file" accept=".json,.csv" onChange={handleReportFileChange} className="sr-only" />
                  </label>
                </div>
                <textarea
                  rows={8}
                  value={reportText}
                  onChange={(e) => setReportText(e.target.value)}
                  placeholder={
                    reportTool === 'tech_csv'
                      ? 'plugin_zip,has_js,has_react,has_gutenberg,js_file_count,evidence\nsurecart.4.14.0.zip,True,True,True,118,wp.element|wp.blocks'
                      : 'Paste JSON output from PHPStan, Psalm, PHPCS, Semgrep, or candidates.json...'
                  }
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-400"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-md bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-50"
                >
                  {busy ? 'Importing...' : reportTool === 'tech_csv' ? 'Merge Tech Scan CSV' : 'Parse & Import Findings'}
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Sticky Confirm / Background Scan Footer for Folder Queue */}
        {mode === 'folder' && folderItems.length > 0 && (
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 px-6 py-3.5">
            <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
              {batchProgress ? (
                <span>
                  {batchRunning
                    ? `Scanning ${Math.min(batchProgress.done + 1, batchProgress.total)}/${batchProgress.total}: ${batchProgress.current}`
                    : batchProgress.stopped
                      ? `Stopped after ${batchProgress.done}/${batchProgress.total} plugins`
                      : `Completed ${batchProgress.done}/${batchProgress.total} selected plugins`}
                </span>
              ) : (
                <span>
                  Checked {checkedCount} of {folderItems.length} plugins
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {batchRunning ? (
                <>
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-md bg-slate-900 dark:bg-slate-100 px-3.5 py-1.5 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200"
                  >
                    Run in Background &amp; View Output
                  </button>
                  <button
                    type="button"
                    onClick={onStopBatchScan}
                    className="inline-flex items-center gap-1.5 rounded-md border border-red-300 dark:border-red-800 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <Square className="h-3 w-3" />
                    Stop Batch
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {batchProgress ? 'Done & View Results' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    disabled={checkedCount === 0}
                    onClick={handleScanChecked}
                    className="rounded-md bg-slate-900 dark:bg-slate-100 px-4 py-1.5 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-40"
                  >
                    Confirm &amp; Scan Selected ({checkedCount})
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
