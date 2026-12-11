import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Code2,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  Search,
  X,
} from 'lucide-react';
import type { NormalizedFinding, PluginSearchMatch } from '../types.ts';

interface CodeViewerProps {
  slug: string;
  files: string[];
  activeFilePath: string;
  highlightLine: number;
  fileContent: string | null;
  fileLoading: boolean;
  fileError: string | null;
  findingsInSlug: NormalizedFinding[];
  selectedFindingId: string | null;
  canGoBack: boolean;
  canGoForward: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  onSelectFile: (filePath: string, line?: number) => void;
  onSelectFinding: (finding: NormalizedFinding) => void;
  onTraceSymbol: (symbol: string) => void;
}

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children: TreeNode[];
  findingCount: number;
  highCount: number;
}

function buildFileTree(
  files: string[],
  findingsByFile: Map<string, NormalizedFinding[]>
): TreeNode[] {
  const root: TreeNode = {
    name: '',
    path: '',
    isDir: true,
    children: [],
    findingCount: 0,
    highCount: 0,
  };

  for (const fp of files) {
    const parts = fp.split('/').filter(Boolean);
    let current = root;
    const fileFindings = findingsByFile.get(fp) || [];
    const fCount = fileFindings.length;
    const hCount = fileFindings.filter((f) => f.severity === 'high').length;

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const isLast = i === parts.length - 1;
      const subPath = parts.slice(0, i + 1).join('/');
      let child = current.children.find((c) => c.name === part && c.isDir === !isLast);
      if (!child) {
        child = {
          name: part,
          path: subPath,
          isDir: !isLast,
          children: [],
          findingCount: 0,
          highCount: 0,
        };
        current.children.push(child);
      }
      child.findingCount += fCount;
      child.highCount += hCount;
      current = child;
    }
  }

  function sortTree(node: TreeNode): void {
    node.children.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const c of node.children) {
      if (c.isDir) sortTree(c);
    }
  }
  sortTree(root);
  return root.children;
}

const WP_SECURITY_GOOD_RE =
  /^(?:current_user_can|current_user_can_for_blog|check_ajax_referer|check_admin_referer|wp_verify_nonce|wp_create_nonce|wp_nonce_field|esc_html|esc_html__|esc_html_e|esc_attr|esc_attr__|esc_url|esc_url_raw|esc_textarea|wp_kses|wp_kses_post|sanitize_text_field|sanitize_email|sanitize_file_name|sanitize_key|absint|intval|wp_safe_remote_get|wp_safe_remote_post|wp_json_encode|prepare)$/;

const WP_DANGER_SINK_RE =
  /^(?:unserialize|maybe_unserialize|eval|assert|create_function|exec|shell_exec|system|passthru|proc_open|popen|file_put_contents|move_uploaded_file|unlink|wp_delete_file|update_option|update_site_option|wp_set_current_user|wp_set_auth_cookie|extract|dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML)$/;

const SUPERGLOBAL_TOKEN_RE = /^\$_(?:GET|POST|REQUEST|FILES|COOKIE|SERVER|ENV)$/;

const KEYWORDS_RE =
  /^(?:function|class|public|private|protected|static|final|abstract|return|if|else|elseif|foreach|for|while|switch|case|default|break|continue|new|try|catch|throw|use|namespace|extends|implements|const|let|var|import|export|from|async|await|true|false|null|array|include|include_once|require|require_once|echo|print|isset|empty|unset)$/;

interface Token {
  text: string;
  cls: string;
  symbol?: string;
}

function tokenizeLine(line: string, isJson: boolean): Token[] {
  if (!line) return [{ text: ' ', cls: '' }];
  const tokens: Token[] = [];
  const tokenRe =
    /(\/\/.*$|\/\*.*?\*\/|#.*$|\$[A-Za-z_][A-Za-z0-9_]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\b[A-Za-z_][A-Za-z0-9_]*\b|\b\d+(?:\.\d+)?\b)/g;

  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(line)) !== null) {
    if (m.index > lastIndex) {
      tokens.push({ text: line.slice(lastIndex, m.index), cls: 'text-slate-700 dark:text-slate-300' });
    }
    const val = m[0];
    if (val.startsWith('//') || val.startsWith('/*') || (!isJson && val.startsWith('#'))) {
      tokens.push({ text: val, cls: 'text-slate-400 dark:text-slate-500 italic' });
    } else if (val.startsWith("'") || val.startsWith('"')) {
      tokens.push({ text: val, cls: 'text-emerald-700 dark:text-emerald-400' });
    } else if (val.startsWith('$')) {
      if (SUPERGLOBAL_TOKEN_RE.test(val)) {
        tokens.push({
          text: val,
          cls: 'font-semibold text-red-700 dark:text-red-400 bg-red-100/70 dark:bg-red-950/60 px-0.5 rounded-xs',
        });
      } else {
        tokens.push({ text: val, cls: 'text-sky-700 dark:text-sky-300' });
      }
    } else if (/^\d/.test(val)) {
      tokens.push({ text: val, cls: 'text-amber-700 dark:text-amber-300' });
    } else if (WP_DANGER_SINK_RE.test(val)) {
      tokens.push({
        text: val,
        cls: 'font-semibold text-rose-700 dark:text-rose-400 underline decoration-rose-400/70 decoration-dotted underline-offset-2',
        symbol: val,
      });
    } else if (WP_SECURITY_GOOD_RE.test(val)) {
      tokens.push({
        text: val,
        cls: 'font-semibold text-teal-700 dark:text-teal-300',
        symbol: val,
      });
    } else if (KEYWORDS_RE.test(val)) {
      tokens.push({ text: val, cls: 'font-medium text-indigo-700 dark:text-indigo-300' });
    } else {
      tokens.push({
        text: val,
        cls: 'text-slate-900 dark:text-slate-100',
        symbol: val.length >= 3 ? val : undefined,
      });
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push({ text: line.slice(lastIndex), cls: 'text-slate-700 dark:text-slate-300' });
  }

  return tokens;
}

export const CodeViewer: React.FC<CodeViewerProps> = ({
  slug,
  files,
  activeFilePath,
  highlightLine,
  fileContent,
  fileLoading,
  fileError,
  findingsInSlug,
  selectedFindingId,
  canGoBack,
  canGoForward,
  onGoBack,
  onGoForward,
  onSelectFile,
  onSelectFinding,
  onTraceSymbol,
}) => {
  const [treeOpen, setTreeOpen] = useState(true);
  const [treeFilter, setTreeFilter] = useState('');
  const [onlyFlaggedFiles, setOnlyFlaggedFiles] = useState(false);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());

  const [inFileSearchOpen, setInFileSearchOpen] = useState(false);
  const [inFileQuery, setInFileQuery] = useState('');
  const [inFileMatchIdx, setInFileMatchIdx] = useState(0);

  const highlightRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const findingsByFile = useMemo(() => {
    const map = new Map<string, NormalizedFinding[]>();
    for (const f of findingsInSlug) {
      const list = map.get(f.file_path) || [];
      list.push(f);
      map.set(f.file_path, list);
    }
    return map;
  }, [findingsInSlug]);

  const findingsByLineInActiveFile = useMemo(() => {
    const map = new Map<number, NormalizedFinding[]>();
    const list = findingsByFile.get(activeFilePath) || [];
    for (const f of list) {
      const arr = map.get(f.line) || [];
      arr.push(f);
      map.set(f.line, arr);
    }
    return map;
  }, [findingsByFile, activeFilePath]);

  // Auto-expand directory chain of activeFilePath
  useEffect(() => {
    if (!activeFilePath) return;
    const parts = activeFilePath.split('/').filter(Boolean);
    if (parts.length <= 1) return;
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      for (let i = 1; i < parts.length; i++) {
        next.add(parts.slice(0, i).join('/'));
      }
      return next;
    });
  }, [activeFilePath]);

  // Auto-scroll highlighted line into view
  useEffect(() => {
    if (fileContent !== null && highlightRef.current) {
      highlightRef.current.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
  }, [fileContent, highlightLine, activeFilePath]);

  // Ctrl+F shortcut to focus in-file search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        if (fileContent !== null) {
          e.preventDefault();
          setInFileSearchOpen(true);
          setTimeout(() => searchInputRef.current?.focus(), 20);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fileContent]);

  const filteredFiles = useMemo(() => {
    const q = treeFilter.trim().toLowerCase();
    return files.filter((fp) => {
      if (onlyFlaggedFiles && !findingsByFile.has(fp)) return false;
      if (q && !fp.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [files, treeFilter, onlyFlaggedFiles, findingsByFile]);

  const fileTree = useMemo(
    () => buildFileTree(filteredFiles, findingsByFile),
    [filteredFiles, findingsByFile]
  );

  const codeLines = useMemo(() => {
    return fileContent !== null ? fileContent.split(/\r?\n/) : [];
  }, [fileContent]);

  const inFileMatches = useMemo(() => {
    const q = inFileQuery.trim().toLowerCase();
    if (!q || codeLines.length === 0) return [];
    const lines: number[] = [];
    codeLines.forEach((text, idx) => {
      if (text.toLowerCase().includes(q)) lines.push(idx + 1);
    });
    return lines;
  }, [inFileQuery, codeLines]);

  const activeSearchLine =
    inFileMatches.length > 0 ? inFileMatches[inFileMatchIdx % inFileMatches.length] : null;

  const toggleDir = (dirPath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const renderTreeNodes = (nodes: TreeNode[], depth = 0): React.ReactNode => {
    return nodes.map((node) => {
      if (node.isDir) {
        const isExpanded = Boolean(treeFilter.trim()) || expandedDirs.has(node.path);
        return (
          <div key={`dir:${node.path}`}>
            <button
              type="button"
              onClick={() => toggleDir(node.path)}
              style={{ paddingLeft: `${8 + depth * 12}px` }}
              className="w-full flex items-center justify-between gap-1.5 pr-2 py-1 text-left text-[11px] font-mono text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60"
            >
              <span className="flex items-center gap-1 min-w-0 truncate">
                {isExpanded ? (
                  <ChevronDown className="h-3 w-3 shrink-0 text-slate-400" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0 text-slate-400" />
                )}
                {isExpanded ? (
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                ) : (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                )}
                <span className="truncate">{node.name}</span>
              </span>
              {node.findingCount > 0 && (
                <span
                  className={`shrink-0 tabular-nums text-[10px] font-semibold ${
                    node.highCount > 0
                      ? 'text-red-700 dark:text-red-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {node.findingCount}
                </span>
              )}
            </button>
            {isExpanded && renderTreeNodes(node.children, depth + 1)}
          </div>
        );
      }

      const isActive = node.path === activeFilePath;
      return (
        <button
          key={`file:${node.path}`}
          type="button"
          onClick={() => onSelectFile(node.path, 1)}
          style={{ paddingLeft: `${20 + depth * 12}px` }}
          title={node.path}
          className={`w-full flex items-center justify-between gap-1.5 pr-2 py-1 text-left text-[11px] font-mono transition-colors ${
            isActive
              ? 'bg-slate-200/80 dark:bg-slate-800 font-semibold text-slate-950 dark:text-white'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/40'
          }`}
        >
          <span className="flex items-center gap-1.5 min-w-0 truncate">
            <FileCode2 className="h-3 w-3 shrink-0 text-slate-400" />
            <span className="truncate">{node.name}</span>
          </span>
          {node.findingCount > 0 && (
            <span
              className={`shrink-0 tabular-nums text-[10px] font-semibold ${
                node.highCount > 0
                  ? 'text-red-700 dark:text-red-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {node.findingCount}
            </span>
          )}
        </button>
      );
    });
  };

  const isJsonFile = /\.json$/i.test(activeFilePath);

  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-[500px]">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 px-3 py-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {files.length > 0 && (
            <button
              type="button"
              onClick={() => setTreeOpen((v) => !v)}
              title={treeOpen ? 'Collapse file tree' : 'Expand file tree'}
              className="rounded border border-slate-200 dark:border-slate-700 px-1.5 py-1 text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {treeOpen ? 'Hide Tree' : `Files (${files.length})`}
            </button>
          )}
          <div className="flex items-center">
            <button
              type="button"
              disabled={!canGoBack}
              onClick={onGoBack}
              title="Navigate back"
              className="rounded-l border border-slate-200 dark:border-slate-700 p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-35"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!canGoForward}
              onClick={onGoForward}
              title="Navigate forward"
              className="rounded-r border-y border-r border-slate-200 dark:border-slate-700 p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-35"
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <Code2 className="h-4 w-4 text-slate-500 shrink-0 ml-1" />
          <div className="flex items-center gap-1 text-xs font-mono text-slate-800 dark:text-slate-200 min-w-0 truncate">
            <span className="font-semibold shrink-0">{slug || 'No plugin'}</span>
            {activeFilePath && (
              <>
                <span className="text-slate-400">/</span>
                <span className="truncate" title={activeFilePath}>
                  {activeFilePath}
                </span>
                {highlightLine > 0 && (
                  <span className="text-slate-500 tabular-nums shrink-0">:{highlightLine}</span>
                )}
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {findingsByLineInActiveFile.size > 0 && (
            <span className="text-[11px] font-mono tabular-nums text-amber-700 dark:text-amber-400 mr-1">
              {Array.from(findingsByLineInActiveFile.values()).reduce((sum, arr) => sum + arr.length, 0)} hits in file
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setInFileSearchOpen((v) => !v);
              setTimeout(() => searchInputRef.current?.focus(), 20);
            }}
            className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium transition-colors ${
              inFileSearchOpen
                ? 'border-slate-900 dark:border-slate-200 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
            title="Find in open file (Ctrl+F)"
          >
            <Search className="h-3 w-3" />
            Find
          </button>
        </div>
      </div>

      {/* Optional In-File Search Bar */}
      {inFileSearchOpen && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3 py-1.5 text-xs">
          <div className="flex items-center gap-2">
            <Search className="h-3.5 w-3.5 text-slate-400" />
            <input
              ref={searchInputRef}
              type="text"
              value={inFileQuery}
              onChange={(e) => {
                setInFileQuery(e.target.value);
                setInFileMatchIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && inFileMatches.length > 0) {
                  e.preventDefault();
                  const nextIdx = (inFileMatchIdx + 1) % inFileMatches.length;
                  setInFileMatchIdx(nextIdx);
                  onSelectFile(activeFilePath, inFileMatches[nextIdx]);
                } else if (e.key === 'Escape') {
                  setInFileSearchOpen(false);
                }
              }}
              placeholder="Find in file... (Enter to jump)"
              className="w-56 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-mono focus:outline-none"
            />
            <span className="font-mono tabular-nums text-[11px] text-slate-500">
              {inFileMatches.length > 0
                ? `${(inFileMatchIdx % inFileMatches.length) + 1} / ${inFileMatches.length}`
                : inFileQuery
                  ? '0 matches'
                  : ''}
            </span>
            {inFileMatches.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const nextIdx = (inFileMatchIdx + 1) % inFileMatches.length;
                  setInFileMatchIdx(nextIdx);
                  onSelectFile(activeFilePath, inFileMatches[nextIdx]);
                }}
                className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-0.5 text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Next
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {inFileQuery.trim() && (
              <button
                type="button"
                onClick={() => onTraceSymbol(inFileQuery.trim())}
                className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Search All Files for &ldquo;{inFileQuery.trim()}&rdquo;
              </button>
            )}
            <button
              type="button"
              onClick={() => setInFileSearchOpen(false)}
              aria-label="Close search"
              className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Body: File Tree + Code Viewport */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {treeOpen && files.length > 0 && (
          <aside className="w-56 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-col min-h-0">
            <div className="p-2 border-b border-slate-200 dark:border-slate-800 space-y-1.5">
              <input
                type="text"
                value={treeFilter}
                onChange={(e) => setTreeFilter(e.target.value)}
                placeholder="Filter files..."
                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] font-mono focus:outline-none"
              />
              <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={onlyFlaggedFiles}
                  onChange={(e) => setOnlyFlaggedFiles(e.target.checked)}
                />
                Flagged files only ({findingsByFile.size})
              </label>
            </div>
            <div className="flex-1 overflow-y-auto py-1">
              {fileTree.length === 0 ? (
                <div className="px-3 py-4 text-[11px] text-slate-400">No matching files</div>
              ) : (
                renderTreeNodes(fileTree)
              )}
            </div>
          </aside>
        )}

        <div className="flex-1 overflow-auto bg-slate-50 dark:bg-slate-950 font-mono text-xs leading-5">
          {fileLoading ? (
            <div className="p-6 text-slate-500">Loading source file...</div>
          ) : fileContent !== null ? (
            <div className="min-w-max py-2">
              {codeLines.map((lineText, idx) => {
                const lineNumber = idx + 1;
                const isHighlighted = lineNumber === highlightLine;
                const isSearchMatch = lineNumber === activeSearchLine;
                const lineFindings = findingsByLineInActiveFile.get(lineNumber) || [];
                const hasFindingOnLine = lineFindings.length > 0;
                const hasSelectedFinding = lineFindings.some((lf) => lf.id === selectedFindingId);
                const tokens = tokenizeLine(lineText, isJsonFile);

                return (
                  <div
                    key={lineNumber}
                    ref={isHighlighted ? highlightRef : undefined}
                    className={`flex items-start px-2 ${
                      isHighlighted
                        ? 'bg-amber-200/75 dark:bg-amber-900/45'
                        : isSearchMatch
                          ? 'bg-sky-200/60 dark:bg-sky-900/35'
                          : hasFindingOnLine
                            ? 'bg-red-100/40 dark:bg-red-950/25'
                            : 'hover:bg-slate-200/40 dark:hover:bg-slate-900/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (lineFindings.length > 0) {
                          onSelectFinding(lineFindings[0]);
                        }
                      }}
                      title={
                        lineFindings.length > 0
                          ? `${lineFindings[0].severity.toUpperCase()}: ${lineFindings[0].rule_id} — click to inspect`
                          : undefined
                      }
                      className={`w-5 shrink-0 select-none text-center font-bold ${
                        lineFindings.length > 0 ? 'cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      {hasFindingOnLine ? (
                        <span
                          className={
                            hasSelectedFinding
                              ? 'text-red-700 dark:text-red-400'
                              : lineFindings[0].severity === 'high'
                                ? 'text-red-600/80 dark:text-red-400/80'
                                : 'text-amber-600 dark:text-amber-400'
                          }
                        >
                          ●
                        </span>
                      ) : (
                        ' '
                      )}
                    </button>
                    <span className="w-11 shrink-0 select-none pr-3 text-right text-slate-400 dark:text-slate-600 tabular-nums">
                      {lineNumber}
                    </span>
                    <code className="whitespace-pre">
                      {tokens.map((tok, tIdx) =>
                        tok.symbol ? (
                          <span
                            key={tIdx}
                            onDoubleClick={() => onTraceSymbol(tok.symbol!)}
                            title="Double-click to search symbol across plugin"
                            className={`${tok.cls} cursor-text hover:underline decoration-dotted`}
                          >
                            {tok.text}
                          </span>
                        ) : (
                          <span key={tIdx} className={tok.cls}>
                            {tok.text}
                          </span>
                        )
                      )}
                    </code>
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
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
