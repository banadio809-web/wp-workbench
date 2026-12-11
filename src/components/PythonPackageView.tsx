import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, FileCode2, FolderTree, Save, Settings } from 'lucide-react';
import type { WorkbenchSettings } from '../types.ts';

interface PythonFile {
  path: string;
  content: string;
}

interface PythonPackageViewProps {
  settings: WorkbenchSettings;
  onSaveSettings: (next: WorkbenchSettings) => Promise<void>;
}

const BUGFIX_SUMMARY = [
  {
    title: 'Direct Subprocess Execution (No PowerShell Wrappers)',
    detail:
      'Invokes phpstan.bat, psalm.bat, and phpcs directly via subprocess.Popen with list arguments and streams JSON stdout directly to disk, eliminating single-quote folder-name crashes.',
  },
  {
    title: 'Windows Process-Tree Termination (taskkill)',
    detail:
      'Uses taskkill /F /T /PID <pid> on Windows so spawned php.exe workers terminate cleanly when Stop Process is pressed.',
  },
  {
    title: 'Resilient WordPress.org Cache & Closed Detection',
    detail:
      'Transient TimeoutError, URLError, and HTTP 429/5xx failures are never cached as not_found; captures version, last_updated, tested WP compatibility, requires_php, and closed status.',
  },
  {
    title: 'Thread-Safe Queue UI Dispatcher',
    detail:
      'Background workers (runner + ThreadPoolExecutor WP.org client) push immutable events into queue.Queue drained via root.after() on the Tkinter main thread.',
  },
  {
    title: 'SQLite Workspace + Non-PHP Scanner Integration',
    detail:
      'Replaces transient JSON/CSV lists with workspace.db (plugins, scan_hits, findings, triage notes), settings.json persistence, Psalm taint analysis, Semgrep rules, and JS/React/Gutenberg scanning.',
  },
];

export const PythonPackageView: React.FC<PythonPackageViewProps> = ({ settings, onSaveSettings }) => {
  const [subTab, setSubTab] = useState<'package' | 'settings' | 'legacy'>('package');
  const [files, setFiles] = useState<PythonFile[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>('wp_audit_workbench/main.py');
  const [legacyScript, setLegacyScript] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const [draftSettings, setDraftSettings] = useState<WorkbenchSettings>(settings);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);

  useEffect(() => {
    setDraftSettings(settings);
  }, [settings]);

  useEffect(() => {
    fetch('/api/python-package/files')
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data.files) && data.files.length > 0) {
          setFiles(data.files);
          setSelectedPath(data.files.find((f: PythonFile) => f.path === 'wp_audit_workbench/main.py')?.path || data.files[0].path);
        }
      })
      .catch(() => {});

    fetch('/api/legacy-script')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.content) setLegacyScript(data.content);
      })
      .catch(() => {});
  }, []);

  const selectedFile = files.find((f) => f.path === selectedPath) || null;

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const submitSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsSaved(false);
    try {
      await onSaveSettings(draftSettings);
      setSettingsSaved(true);
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Download */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
        <div>
          <h2 className="text-base font-semibold">Modular Python Desktop Package (wp_audit_workbench)</h2>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Refactored from single-file <code className="font-mono">code (1).py</code> with Non-PHP JS/React scanning,
            SQLite persistence, JSON report parsers, and Windows robustness fixes.
          </p>
        </div>
        <a
          href="/api/python-package/download"
          download="wp_audit_workbench_v2.zip"
          className="inline-flex items-center gap-2 rounded-md bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5" />
          Download wp_audit_workbench_v2.zip
        </a>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        <button
          type="button"
          onClick={() => setSubTab('package')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
            subTab === 'package'
              ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <FolderTree className="h-3.5 w-3.5" />
          Package Modules ({files.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('settings')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
            subTab === 'settings'
              ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <Settings className="h-3.5 w-3.5" />
          Desktop Config (settings.json)
        </button>
        <button
          type="button"
          onClick={() => setSubTab('legacy')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
            subTab === 'legacy'
              ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <FileCode2 className="h-3.5 w-3.5" />
          Fixes &amp; Legacy Script
        </button>
      </div>

      {subTab === 'package' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="border-b border-slate-200 dark:border-slate-800 px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              Package Files
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[580px] overflow-y-auto">
              {files.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setSelectedPath(f.path)}
                  className={`w-full text-left px-4 py-2.5 text-xs font-mono transition-colors ${
                    f.path === selectedPath
                      ? 'bg-slate-100 dark:bg-slate-800 font-semibold text-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  {f.path}
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col max-h-[620px]">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-4 py-2.5">
              <span className="text-xs font-mono font-semibold">{selectedFile?.path || ''}</span>
              {selectedFile && (
                <button
                  type="button"
                  onClick={() => handleCopy(selectedFile.content)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy file'}
                </button>
              )}
            </div>
            <pre className="flex-1 overflow-auto bg-slate-50 dark:bg-slate-950 p-4 text-xs font-mono leading-5 text-slate-800 dark:text-slate-200">
              <code>{selectedFile?.content || 'Loading package files...'}</code>
            </pre>
          </div>
        </div>
      )}

      {subTab === 'settings' && (
        <form
          onSubmit={submitSettings}
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Plugin Zips Folder
              </label>
              <input
                type="text"
                value={draftSettings.zipDir}
                onChange={(e) => setDraftSettings({ ...draftSettings, zipDir: e.target.value })}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Scan Output Folder (workspace.db)
              </label>
              <input
                type="text"
                value={draftSettings.outDir}
                onChange={(e) => setDraftSettings({ ...draftSettings, outDir: e.target.value })}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                PHP Tools Folder (phpstan.bat, psalm.bat)
              </label>
              <input
                type="text"
                value={draftSettings.toolsDir}
                onChange={(e) => setDraftSettings({ ...draftSettings, toolsDir: e.target.value })}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                pyprescan.py Path
              </label>
              <input
                type="text"
                value={draftSettings.prescanScript}
                onChange={(e) => setDraftSettings({ ...draftSettings, prescanScript: e.target.value })}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                plugin_tech_scan.csv Path (Non-PHP)
              </label>
              <input
                type="text"
                value={draftSettings.techCsvPath}
                onChange={(e) => setDraftSettings({ ...draftSettings, techCsvPath: e.target.value })}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Target Plugin Folder (Stage 3 PHPCS)
              </label>
              <input
                type="text"
                value={draftSettings.targetPluginDir}
                onChange={(e) => setDraftSettings({ ...draftSettings, targetPluginDir: e.target.value })}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Top N Static Targets
              </label>
              <input
                type="number"
                min={1}
                max={500}
                value={draftSettings.topN}
                onChange={(e) => setDraftSettings({ ...draftSettings, topN: Number(e.target.value) || 15 })}
                className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  PHPStan Level
                </label>
                <input
                  type="text"
                  value={draftSettings.phpstanLevel}
                  onChange={(e) => setDraftSettings({ ...draftSettings, phpstanLevel: e.target.value })}
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  PHPCS Standard
                </label>
                <input
                  type="text"
                  value={draftSettings.phpcsStandard}
                  onChange={(e) => setDraftSettings({ ...draftSettings, phpcsStandard: e.target.value })}
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-1 text-xs text-slate-700 dark:text-slate-300">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draftSettings.skipExcluded}
                onChange={(e) => setDraftSettings({ ...draftSettings, skipExcluded: e.target.checked })}
              />
              Skip excluded vendors
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draftSettings.preferNoAdmin}
                onChange={(e) => setDraftSettings({ ...draftSettings, preferNoAdmin: e.target.checked })}
              />
              Prefer no admin gate
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draftSettings.psalmTaintAnalysis}
                onChange={(e) => setDraftSettings({ ...draftSettings, psalmTaintAnalysis: e.target.checked })}
              />
              Enable Psalm --taint-analysis
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draftSettings.semgrepEnabled}
                onChange={(e) => setDraftSettings({ ...draftSettings, semgrepEnabled: e.target.checked })}
              />
              Enable Semgrep WP rules
            </label>
          </div>

          <div className="flex items-center justify-between border-t border-slate-200 dark:border-slate-800 pt-4">
            <div className="text-xs">
              {settingsSaved && (
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                  <Check className="h-3.5 w-3.5" />
                  Settings persisted to workspace
                </span>
              )}
            </div>
            <button
              type="submit"
              disabled={savingSettings}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {savingSettings ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      )}

      {subTab === 'legacy' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {BUGFIX_SUMMARY.map((item) => (
              <div
                key={item.title}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
              >
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">{item.title}</h3>
                <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{item.detail}</p>
              </div>
            ))}
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="border-b border-slate-200 dark:border-slate-800 px-4 py-2.5 text-xs font-mono font-semibold">
              Original Single-File Script (code (1).py — Read-Only Reference)
            </div>
            <pre className="max-h-[420px] overflow-auto bg-slate-50 dark:bg-slate-950 p-4 text-xs font-mono leading-5 text-slate-800 dark:text-slate-200">
              <code>{legacyScript || 'Original script not present in public assets.'}</code>
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
