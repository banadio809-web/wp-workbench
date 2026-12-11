export type TriageStatus =
  | 'New'
  | 'Reviewing'
  | 'False Positive'
  | 'Needs Deeper Trace'
  | 'Confirmed'
  | 'Reported';

export type ScannerTool = 'pyprescan' | 'js_prescan' | 'phpstan' | 'psalm' | 'phpcs' | 'semgrep';

export type FindingSeverity = 'high' | 'medium' | 'low' | 'info';

export interface TriageChecklist {
  authGate: boolean;
  capabilityCheck: boolean;
  nonceCheck: boolean;
  sanitization: boolean;
}

export interface NormalizedFinding {
  id: string;
  slug: string;
  tool: ScannerTool;
  severity: FindingSeverity;
  file_path: string;
  line: number;
  rule_id: string;
  message: string;
  snippet?: string;
  triage_status: TriageStatus;
  checklist: TriageChecklist;
  notes: string;
  updated_at: string;
}

export interface WpOrgMetadata {
  slug: string;
  name?: string;
  status: 'active' | 'closed' | 'not_found' | 'transient_error';
  active_installs: number | null;
  version?: string;
  last_updated?: string;
  tested?: string;
  requires_php?: string;
  fetched_at: string;
  error_message?: string;
}

export interface CandidatePlugin {
  id: string;
  slug: string;
  plugin_zip: string;
  score: number;
  categories: string;
  high_priv_gate_present: boolean;
  entry_points: string;
  high_threat_sinks: string;
  sqli_sinks: string;
  file: string;
  line?: number;
  triage_status: TriageStatus;
  version_audited?: string;
  phpstan_count: number | null;
  psalm_count: number | null;
  phpcs_count: number | null;
  semgrep_count: number | null;
  has_js?: boolean;
  has_react?: boolean;
  has_gutenberg?: boolean;
  js_file_count?: number;
  js_sink_count?: number;
  tech_evidence?: string;
}

export interface WorkbenchSettings {
  toolsDir: string;
  prescanScript: string;
  techCsvPath: string;
  zipDir: string;
  outDir: string;
  targetPluginDir: string;
  skipExcluded: boolean;
  preferNoAdmin: boolean;
  topN: number;
  phpstanLevel: string;
  phpcsStandard: string;
  psalmTaintAnalysis: boolean;
  semgrepEnabled: boolean;
}

export interface WorkspaceState {
  candidates: CandidatePlugin[];
  findings: NormalizedFinding[];
  wporg: Record<string, WpOrgMetadata>;
  sources: Record<string, string[]>;
  settings: WorkbenchSettings;
}

export interface ConsoleLogEntry {
  id: string;
  timestamp: string;
  source: string;
  message: string;
  level: 'info' | 'warn' | 'error' | 'success';
}

export interface PluginHeaderMeta {
  name?: string;
  version?: string;
  author?: string;
  requiresPhp?: string;
  requiresWp?: string;
  textDomain?: string;
  mainFile?: string;
}

export interface PluginEntryPoint {
  id: string;
  kind:
    | 'wp_ajax_nopriv'
    | 'wp_ajax'
    | 'admin_post_nopriv'
    | 'admin_post'
    | 'rest_route'
    | 'shortcode'
    | 'lifecycle_hook'
    | 'gutenberg_block';
  hookOrRoute: string;
  callback: string;
  file: string;
  line: number;
  authStatus: 'unauthenticated' | 'open_rest' | 'gated' | 'missing_gate' | 'unknown';
  capability?: string;
  nonceChecked: boolean;
  notes: string;
}

export interface PluginFunctionScope {
  name: string;
  className?: string;
  file: string;
  startLine: number;
  endLine: number;
  hasCapCheck: boolean;
  capability?: string;
  hasNonceCheck: boolean;
  hasSuperglobal: boolean;
  isAdminOnlyWarning: boolean;
}

export interface PluginAnalysisResult {
  slug: string;
  header: PluginHeaderMeta;
  stats: {
    totalFiles: number;
    phpFiles: number;
    jsFiles: number;
    totalLines: number;
    functionCount: number;
    entryPointCount: number;
    unauthenticatedEntryPoints: number;
    gatedFindings: number;
    ungatedFindings: number;
  };
  entryPoints: PluginEntryPoint[];
  functions: PluginFunctionScope[];
  topRisks: string[];
}

export interface PluginSearchMatch {
  file: string;
  line: number;
  column: number;
  preview: string;
}

export interface LocalStagedPlugin {
  slug: string;
  fileCount: number;
}

