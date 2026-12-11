import crypto from 'node:crypto';
import type {
  CandidatePlugin,
  FindingSeverity,
  NormalizedFinding,
  ScannerTool,
  TriageChecklist,
} from '../src/types.ts';

const DEFAULT_CHECKLIST: TriageChecklist = {
  authGate: false,
  capabilityCheck: false,
  nonceCheck: false,
  sanitization: false,
};

function makeFindingId(
  slug: string,
  tool: ScannerTool,
  filePath: string,
  line: number,
  ruleId: string,
  message: string
): string {
  const hash = crypto
    .createHash('sha1')
    .update(`${slug}|${tool}|${filePath}|${line}|${ruleId}|${message}`)
    .digest('hex')
    .slice(0, 12);
  return `${tool}-${hash}`;
}

function makeCandidateId(prefix: 'cand' | 'tech', key: string): string {
  const hash = crypto.createHash('sha1').update(key).digest('hex').slice(0, 14);
  return `${prefix}-${hash}`;
}

export function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\.zip$/i, '')
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'unknown-plugin';
}

export function normalizePathRelative(rawPath: string, slug: string): string {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const marker = `/extracted/${slug}/`;
  const idx = normalized.toLowerCase().indexOf(marker.toLowerCase());
  if (idx !== -1) {
    return normalized.slice(idx + marker.length);
  }
  const slugPrefix = `${slug}/`;
  if (normalized.toLowerCase().startsWith(slugPrefix.toLowerCase())) {
    return normalized.slice(slugPrefix.length);
  }
  return normalized;
}

export function parsePhpStanJson(slug: string, rawJson: string): NormalizedFinding[] {
  const data = JSON.parse(rawJson);
  const findings: NormalizedFinding[] = [];
  const files = data?.files;
  if (!files || typeof files !== 'object') {
    return findings;
  }
  const now = new Date().toISOString();
  for (const [fileKey, fileEntry] of Object.entries<any>(files)) {
    const messages = Array.isArray(fileEntry?.messages) ? fileEntry.messages : [];
    const relPath = normalizePathRelative(fileKey, slug);
    for (const msg of messages) {
      const line = Number(msg?.line) || 1;
      const ruleId = String(msg?.identifier || 'phpstan.error');
      const text = String(msg?.message || 'PHPStan diagnostic');
      findings.push({
        id: makeFindingId(slug, 'phpstan', relPath, line, ruleId, text),
        slug,
        tool: 'phpstan',
        severity: msg?.ignorable === false ? 'high' : 'medium',
        file_path: relPath,
        line,
        rule_id: ruleId,
        message: text,
        triage_status: 'New',
        checklist: { ...DEFAULT_CHECKLIST },
        notes: '',
        updated_at: now,
      });
    }
  }
  return findings;
}

export function parsePsalmJson(slug: string, rawJson: string): NormalizedFinding[] {
  const data = JSON.parse(rawJson);
  if (!Array.isArray(data)) {
    return [];
  }
  const now = new Date().toISOString();
  return data.map((item: any) => {
    const relPath = normalizePathRelative(String(item?.file_path || item?.file_name || 'unknown.php'), slug);
    const line = Number(item?.line_from || item?.line) || 1;
    const ruleId = String(item?.type || 'psalm.issue');
    const text = String(item?.message || 'Psalm diagnostic');
    const isTaint = ruleId.toLowerCase().includes('taint') || String(item?.shortcode) === '204';
    const rawSev = String(item?.severity || '').toLowerCase();
    const severity: FindingSeverity =
      isTaint || rawSev === 'error' ? 'high' : rawSev === 'info' ? 'info' : 'medium';

    return {
      id: makeFindingId(slug, 'psalm', relPath, line, ruleId, text),
      slug,
      tool: 'psalm',
      severity,
      file_path: relPath,
      line,
      rule_id: ruleId,
      message: text,
      snippet: item?.snippet ? String(item.snippet) : undefined,
      triage_status: 'New',
      checklist: { ...DEFAULT_CHECKLIST },
      notes: '',
      updated_at: now,
    };
  });
}

export function parsePhpcsJson(slug: string, rawJson: string): NormalizedFinding[] {
  const data = JSON.parse(rawJson);
  const files = data?.files;
  if (!files || typeof files !== 'object') {
    return [];
  }
  const findings: NormalizedFinding[] = [];
  const now = new Date().toISOString();
  for (const [fileKey, fileEntry] of Object.entries<any>(files)) {
    const messages = Array.isArray(fileEntry?.messages) ? fileEntry.messages : [];
    const relPath = normalizePathRelative(fileKey, slug);
    for (const msg of messages) {
      const line = Number(msg?.line) || 1;
      const ruleId = String(msg?.source || 'WordPress.Code');
      const text = String(msg?.message || 'PHPCS violation');
      const msgType = String(msg?.type || '').toUpperCase();
      const severity: FindingSeverity =
        msgType === 'ERROR'
          ? ruleId.includes('Security') || ruleId.includes('PreparedSQL')
            ? 'high'
            : 'medium'
          : 'low';
      findings.push({
        id: makeFindingId(slug, 'phpcs', relPath, line, ruleId, text),
        slug,
        tool: 'phpcs',
        severity,
        file_path: relPath,
        line,
        rule_id: ruleId,
        message: text,
        triage_status: 'New',
        checklist: { ...DEFAULT_CHECKLIST },
        notes: '',
        updated_at: now,
      });
    }
  }
  return findings;
}

export function parseSemgrepJson(slug: string, rawJson: string): NormalizedFinding[] {
  const data = JSON.parse(rawJson);
  const results = Array.isArray(data?.results) ? data.results : [];
  const now = new Date().toISOString();
  return results.map((res: any) => {
    const relPath = normalizePathRelative(String(res?.path || 'unknown.php'), slug);
    const line = Number(res?.start?.line) || 1;
    const ruleId = String(res?.check_id || 'semgrep.wp.rule');
    const text = String(res?.extra?.message || 'Semgrep pattern match');
    const rawSev = String(res?.extra?.severity || '').toUpperCase();
    const severity: FindingSeverity =
      rawSev === 'ERROR' ? 'high' : rawSev === 'WARNING' ? 'medium' : 'low';
    return {
      id: makeFindingId(slug, 'semgrep', relPath, line, ruleId, text),
      slug,
      tool: 'semgrep',
      severity,
      file_path: relPath,
      line,
      rule_id: ruleId,
      message: text,
      snippet: res?.extra?.lines ? String(res.extra.lines) : undefined,
      triage_status: 'New',
      checklist: { ...DEFAULT_CHECKLIST },
      notes: '',
      updated_at: now,
    };
  });
}

export function parseCandidatesJson(rawJson: string): {
  candidates: CandidatePlugin[];
  findings: NormalizedFinding[];
} {
  const data = JSON.parse(rawJson);
  if (!Array.isArray(data)) {
    throw new Error('candidates.json must be a JSON array');
  }
  const now = new Date().toISOString();
  const candidates: CandidatePlugin[] = [];
  const findings: NormalizedFinding[] = [];

  for (let i = 0; i < data.length; i++) {
    const row = data[i];
    const pluginZip = String(row?.plugin_zip || `${row?.slug || `plugin-${i}`}.zip`);
    const slug = normalizeSlug(String(row?.slug || pluginZip));
    const fileRel = normalizePathRelative(String(row?.file || 'plugin.php'), slug);
    const line = Number(row?.line) || 1;
    const categories = String(row?.categories || '');
    const highPrivGate = Boolean(row?.high_priv_gate_present);
    const score = Math.max(0, Math.min(1000, Math.round(Number(row?.score) || 0)));

    candidates.push({
      id: makeCandidateId('cand', `${slug}|${fileRel}|${line}|${categories}`),
      slug,
      plugin_zip: pluginZip,
      score,
      categories,
      high_priv_gate_present: highPrivGate,
      entry_points: String(row?.entry_points || ''),
      high_threat_sinks: String(row?.high_threat_sinks || ''),
      sqli_sinks: String(row?.sqli_sinks || ''),
      file: fileRel,
      line: Math.max(0, Math.min(1000000, Math.floor(line))),
      triage_status: 'New',
      phpstan_count: null,
      psalm_count: null,
      phpcs_count: null,
      semgrep_count: null,
      has_js: false,
      has_react: false,
      has_gutenberg: false,
      js_file_count: 0,
      js_sink_count: 0,
      tech_evidence: '',
    });

    const msgParts = [
      categories ? `Categories: ${categories}` : '',
      row?.entry_points ? `Entry: ${row.entry_points}` : '',
      row?.high_threat_sinks ? `HT: ${row.high_threat_sinks}` : '',
      row?.sqli_sinks ? `SQLi: ${row.sqli_sinks}` : '',
      highPrivGate ? 'Privilege gate detected' : 'No admin gate detected',
    ].filter(Boolean);

    findings.push({
      id: makeFindingId(slug, 'pyprescan', fileRel, line, categories || 'PRESCAN_HIT', msgParts.join(' | ')),
      slug,
      tool: 'pyprescan',
      severity: categories.toUpperCase().includes('HIGH_THREAT') || !highPrivGate ? 'high' : 'medium',
      file_path: fileRel,
      line,
      rule_id: categories || 'pyprescan.signal',
      message: msgParts.join(' — ') || 'Candidate hit from pyprescan.py',
      triage_status: 'New',
      checklist: { ...DEFAULT_CHECKLIST },
      notes: '',
      updated_at: now,
    });
  }

  return { candidates, findings };
}

export function extractWpOrgSlug(pluginZipOrSlug: string): string {
  const base = pluginZipOrSlug.trim().replace(/\.zip$/i, '');
  // Strip trailing WordPress.org version suffixes like .4.14.0, .v3.0.0, .20260901, .1.0.0-beta7
  const stripped = base.replace(/\.(?:v?\d+(?:\.\d+)*(?:-[a-z0-9._-]+)?)$/i, '');
  return normalizeSlug(stripped || base);
}

/**
 * Lightweight in-process PHP + Non-PHP (JS/TS/React/Gutenberg) scanner
 * when a user uploads a WordPress plugin .zip directly into the workbench.
 */
export function scanPhpFilesForCandidates(
  slug: string,
  pluginZipName: string,
  phpFiles: Record<string, string>,
  nonPhpFiles: Record<string, string> = {}
): { candidate: CandidatePlugin; findings: NormalizedFinding[] } {
  const now = new Date().toISOString();
  const findings: NormalizedFinding[] = [];
  const allCategories = new Set<string>();
  const entryPoints = new Set<string>();
  const htSinks = new Set<string>();
  const sqliSinks = new Set<string>();
  let anyHighPrivGate = false;
  let primaryFile = Object.keys(phpFiles)[0] || Object.keys(nonPhpFiles)[0] || `${slug}.php`;
  let primaryLine = 1;
  let totalScore = 0;

  const entryPatterns: Array<{ name: string; re: RegExp }> = [
    { name: 'wp_ajax_nopriv', re: /add_action\s*\(\s*['"]wp_ajax_nopriv_([a-zA-Z0-9_-]+)/g },
    { name: 'wp_ajax', re: /add_action\s*\(\s*['"]wp_ajax_([a-zA-Z0-9_-]+)/g },
    { name: 'rest_route', re: /register_rest_route\s*\(/g },
    { name: 'superglobal_input', re: /\$_(?:GET|POST|REQUEST|FILES)\s*\[/g },
    { name: 'shortcode', re: /add_shortcode\s*\(\s*['"]([a-zA-Z0-9_-]+)/g },
  ];

  const sinkRules: Array<{
    category: string;
    ruleId: string;
    severity: FindingSeverity;
    weight: number;
    re: RegExp;
    label: string;
    message: string;
  }> = [
    {
      category: 'HIGH_THREAT',
      ruleId: 'wp.sink.unserialize',
      severity: 'high',
      weight: 30,
      re: /\bunserialize\s*\(/,
      label: 'unserialize()',
      message: 'Potential PHP object injection via unserialize(). Verify input is never user-controlled.',
    },
    {
      category: 'HIGH_THREAT',
      ruleId: 'wp.sink.code_exec',
      severity: 'high',
      weight: 35,
      re: /\b(?:eval|exec|shell_exec|system|passthru|proc_open)\s*\(/,
      label: 'exec/eval()',
      message: 'Dynamic code or OS command execution call detected. Audit reachability and escaping.',
    },
    {
      category: 'HIGH_THREAT',
      ruleId: 'wp.sink.file_write',
      severity: 'high',
      weight: 25,
      re: /\b(?:move_uploaded_file|file_put_contents)\s*\(/,
      label: 'file_write()',
      message: 'Arbitrary file write or upload sink detected. Verify extension checks, path traversal, and capability gates.',
    },
    {
      category: 'HIGH_THREAT',
      ruleId: 'wp.sink.option_update',
      severity: 'high',
      weight: 22,
      re: /\bupdate_option\s*\(\s*\$[a-zA-Z0-9_]+/,
      label: 'dynamic update_option()',
      message: 'Dynamic option name passed to update_option(). Check for privilege escalation to default_role/users_can_register.',
    },
    {
      category: 'SQLI',
      ruleId: 'wp.sqli.wpdb_unprepared',
      severity: 'high',
      weight: 25,
      re: /\$wpdb->(?:query|get_results|get_var|get_row|get_col)\s*\(/,
      label: '$wpdb query',
      message: 'Direct $wpdb database query detected. Confirm $wpdb->prepare() is applied to all interpolated variables.',
    },
    {
      category: 'STORED_XSS',
      ruleId: 'wp.xss.unescaped_output',
      severity: 'medium',
      weight: 15,
      re: /\b(?:echo|print)\s+\$_(?:GET|POST|REQUEST)|echo\s+\$[a-zA-Z0-9_]+(?!.*esc_)/,
      label: 'unescaped echo',
      message: 'Direct variable output without visible esc_html()/esc_attr() wrapper on line.',
    },
  ];

  const gateRe = /\b(?:current_user_can|is_admin|check_ajax_referer|wp_verify_nonce|permission_callback)\b/;

  for (const [relPath, content] of Object.entries(phpFiles)) {
    const lines = content.split(/\r?\n/);
    const fileHasGate = gateRe.test(content);
    if (fileHasGate) {
      anyHighPrivGate = true;
    }

    for (const ep of entryPatterns) {
      ep.re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = ep.re.exec(content)) !== null) {
        entryPoints.add(m[1] ? `${ep.name}:${m[1]}` : ep.name);
      }
    }

    lines.forEach((lineText, idx) => {
      const lineNumber = idx + 1;
      for (const rule of sinkRules) {
        if (rule.re.test(lineText)) {
          if (rule.category === 'SQLI' && lineText.includes('prepare(')) {
            continue;
          }
          allCategories.add(rule.category);
          if (rule.category === 'HIGH_THREAT') htSinks.add(rule.label);
          if (rule.category === 'SQLI') sqliSinks.add(rule.label);

          if (findings.length === 0) {
            primaryFile = relPath;
            primaryLine = lineNumber;
          }
          totalScore += rule.weight + (fileHasGate ? 0 : 15);

          findings.push({
            id: makeFindingId(slug, 'pyprescan', relPath, lineNumber, rule.ruleId, rule.message),
            slug,
            tool: 'pyprescan',
            severity: !fileHasGate && rule.severity === 'high' ? 'high' : rule.severity,
            file_path: relPath,
            line: lineNumber,
            rule_id: rule.ruleId,
            message: `${rule.message}${fileHasGate ? ' (Auth/nonce symbol present in file — verify enforcement)' : ' (No capability/nonce symbol found in file)'}`,
            snippet: lineText.trim().slice(0, 180),
            triage_status: 'New',
            checklist: { ...DEFAULT_CHECKLIST },
            notes: '',
            updated_at: now,
          });
        }
      }
    });
  }

  // Non-PHP / JS / React / Gutenberg scanning
  const nonPhpSummary = scanNonPhpFiles(slug, nonPhpFiles);
  for (const f of nonPhpSummary.findings) {
    findings.push(f);
    allCategories.add('JS_DOM');
    totalScore += f.severity === 'high' ? 12 : 6;
  }

  if (entryPoints.size > 0) {
    totalScore += Math.min(30, entryPoints.size * 5);
  }

  const candidate: CandidatePlugin = {
    id: makeCandidateId('cand', `scan|${slug}`),
    slug,
    plugin_zip: pluginZipName,
    score: Math.max(0, Math.min(100, totalScore || 10)),
    categories: Array.from(allCategories).join(', ') || (nonPhpSummary.hasJs ? 'JS_STACK' : 'INFO'),
    high_priv_gate_present: anyHighPrivGate,
    entry_points: Array.from(entryPoints).slice(0, 6).join(', ') || 'none detected',
    high_threat_sinks: Array.from(htSinks).join(', ') || '-',
    sqli_sinks: Array.from(sqliSinks).join(', ') || '-',
    file: primaryFile,
    line: primaryLine,
    triage_status: 'New',
    phpstan_count: null,
    psalm_count: null,
    phpcs_count: null,
    semgrep_count: null,
    has_js: nonPhpSummary.hasJs,
    has_react: nonPhpSummary.hasReact,
    has_gutenberg: nonPhpSummary.hasGutenberg,
    js_file_count: nonPhpSummary.jsFileCount,
    js_sink_count: nonPhpSummary.findings.length,
    tech_evidence: nonPhpSummary.evidence.join('; '),
  };

  return { candidate, findings };
}

const JS_SINK_PATTERNS: Array<{
  ruleId: string;
  severity: FindingSeverity;
  re: RegExp;
  message: string;
}> = [
  {
    ruleId: 'DOM_DANGEROUS_SET_HTML',
    severity: 'high',
    re: /\bdangerouslySetInnerHTML\b/,
    message: 'React dangerouslySetInnerHTML usage detected. Verify HTML is sanitized with DOMPurify or server-escaped.',
  },
  {
    ruleId: 'DOM_INNER_HTML',
    severity: 'high',
    re: /\b(?:innerHTML|outerHTML|insertAdjacentHTML)\s*=/,
    message: 'Direct DOM HTML injection sink (innerHTML/outerHTML/insertAdjacentHTML) detected.',
  },
  {
    ruleId: 'DOM_DOCUMENT_WRITE',
    severity: 'high',
    re: /\bdocument\.write\s*\(/,
    message: 'document.write() DOM sink detected. Check for untrusted query/hash/postMessage data flows.',
  },
  {
    ruleId: 'POST_MESSAGE_LISTENER',
    severity: 'medium',
    re: /addEventListener\s*\(\s*['"]message['"]/,
    message: 'window.addEventListener("message") handler detected. Verify strict event.origin validation.',
  },
  {
    ruleId: 'OPEN_REDIRECT_SINK',
    severity: 'medium',
    re: /\b(?:window\.location|location)\s*(?:\.\s*href\s*=|\.assign\s*\(|\.replace\s*\()/,
    message: 'Client-side redirect sink (location.href/assign/replace) detected. Verify URL allowlist.',
  },
  {
    ruleId: 'LOCAL_STORAGE_SECRET',
    severity: 'low',
    re: /\b(?:localStorage|sessionStorage)\.(?:setItem|getItem)\s*\(/,
    message: 'Browser storage read/write detected. Confirm no sensitive tokens or unvalidated state are trusted.',
  },
];

const VENDORED_OR_BUILD_RE = /(?:^|\/)(?:node_modules|vendor|vendors|\.git|bower_components)\//i;
const MINIFIED_OR_BUNDLE_JS_RE = /(?:\.min|\.bundle|\.chunk|-min)\.(?:js|mjs)$/i;

export function scanNonPhpFiles(
  slug: string,
  nonPhpFiles: Record<string, string>
): {
  hasJs: boolean;
  hasReact: boolean;
  hasGutenberg: boolean;
  jsFileCount: number;
  evidence: string[];
  findings: NormalizedFinding[];
} {
  const now = new Date().toISOString();
  const findings: NormalizedFinding[] = [];
  const evidence = new Set<string>();
  let jsFileCount = 0;
  let hasReact = false;
  let hasGutenberg = false;

  for (const [relPath, content] of Object.entries(nonPhpFiles)) {
    const lower = relPath.replace(/\\/g, '/').toLowerCase();
    if (VENDORED_OR_BUILD_RE.test(lower)) {
      continue;
    }

    if (lower.endsWith('block.json')) {
      hasGutenberg = true;
      evidence.add('block.json');
    }
    if (lower.includes('gutenberg') || lower.includes('/blocks/')) {
      hasGutenberg = true;
      evidence.add('gutenberg/blocks');
    }
    if (lower.endsWith('package.json')) {
      if (content.includes('@wordpress/blocks')) {
        hasGutenberg = true;
        evidence.add('package.json:blocks');
      }
      if (content.includes('react') || content.includes('@wordpress/element')) {
        hasReact = true;
        evidence.add('package.json:react/@wordpress');
      }
    }

    if (/\.(?:js|jsx|ts|tsx|mjs)$/i.test(lower)) {
      jsFileCount++;
      if (MINIFIED_OR_BUNDLE_JS_RE.test(lower)) {
        // Still record framework hints in built plugin assets without noisy line sink hits
        if (content.includes('registerBlockType')) {
          hasGutenberg = true;
          evidence.add('gutenberg/blocks');
        }
        if (content.includes('wp.element') || content.includes('React.createElement')) {
          hasReact = true;
          evidence.add('react/wp-element');
        }
        continue;
      }
      if (content.includes('wp.element') || content.includes('React.createElement') || content.includes('dangerouslySetInnerHTML')) {
        hasReact = true;
        evidence.add('react/wp-element');
      }
      if (content.includes('registerBlockType')) {
        hasGutenberg = true;
        evidence.add('gutenberg/blocks');
      }

      const lines = content.split(/\r?\n/);
      lines.forEach((lineText, idx) => {
        const lineNumber = idx + 1;
        for (const pat of JS_SINK_PATTERNS) {
          if (pat.re.test(lineText)) {
            findings.push({
              id: makeFindingId(slug, 'js_prescan', relPath, lineNumber, pat.ruleId, pat.message),
              slug,
              tool: 'js_prescan',
              severity: pat.severity,
              file_path: relPath,
              line: lineNumber,
              rule_id: pat.ruleId,
              message: pat.message,
              snippet: lineText.trim().slice(0, 180),
              triage_status: 'New',
              checklist: { ...DEFAULT_CHECKLIST },
              notes: '',
              updated_at: now,
            });
          }
        }
      });
    }
  }

  return {
    hasJs: jsFileCount > 0,
    hasReact,
    hasGutenberg,
    jsFileCount,
    evidence: Array.from(evidence).sort(),
    findings,
  };
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function parseTechScanCsv(rawCsv: string): CandidatePlugin[] {
  const lines = rawCsv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new Error('CSV must include a header row and at least one data row');
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idxZip = headers.indexOf('plugin_zip');
  const idxHasJs = headers.indexOf('has_js');
  const idxHasReact = headers.indexOf('has_react');
  const idxHasGutenberg = headers.indexOf('has_gutenberg');
  const idxJsCount = headers.indexOf('js_file_count');
  const idxEvidence = headers.indexOf('evidence');
  const idxJsSinkCount = headers.indexOf('js_sink_count');
  const idxJsSamples = headers.indexOf('js_sinks_sample');
  const idxPhpScore = headers.indexOf('php_score');
  const idxCategories = headers.indexOf('categories');

  if (idxZip === -1) {
    throw new Error('CSV is missing required "plugin_zip" column');
  }

  const out: CandidatePlugin[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const pluginZip = cols[idxZip] || '';
    if (!pluginZip) continue;

    const slug = extractWpOrgSlug(pluginZip);
    const hasJs = idxHasJs >= 0 ? cols[idxHasJs]?.toLowerCase() === 'true' : false;
    const hasReact = idxHasReact >= 0 ? cols[idxHasReact]?.toLowerCase() === 'true' : false;
    const hasGutenberg = idxHasGutenberg >= 0 ? cols[idxHasGutenberg]?.toLowerCase() === 'true' : false;
    const jsFileCount = idxJsCount >= 0 ? Number(cols[idxJsCount]) || 0 : 0;
    const jsSinkCount = idxJsSinkCount >= 0 ? Number(cols[idxJsSinkCount]) || 0 : 0;
    const evidence = idxEvidence >= 0 ? cols[idxEvidence] || '' : '';
    const samples = idxJsSamples >= 0 ? cols[idxJsSamples] || '' : '';
    const phpScore = idxPhpScore >= 0 ? Number(cols[idxPhpScore]) || 0 : 0;
    const rawCats = idxCategories >= 0 ? cols[idxCategories] || '' : '';

    const stackLabels: string[] = [];
    if (hasReact) stackLabels.push('REACT');
    if (hasGutenberg) stackLabels.push('GUTENBERG');
    if (hasJs && !hasReact && !hasGutenberg) stackLabels.push('JS');

    const derivedScore =
      phpScore > 0
        ? phpScore
        : Math.min(85, (hasReact ? 25 : 0) + (hasGutenberg ? 20 : 0) + Math.min(30, Math.floor(jsFileCount / 25)) + jsSinkCount * 10);

    out.push({
      id: makeCandidateId('tech', `tech|${slug}`),
      slug,
      plugin_zip: pluginZip,
      score: Math.max(0, Math.min(1000, derivedScore)),
      categories: rawCats || stackLabels.join(', ') || 'NON_PHP',
      high_priv_gate_present: false,
      entry_points: samples ? samples.slice(0, 120) : evidence || (hasJs ? `${jsFileCount} JS files` : 'No JS'),
      high_threat_sinks: '-',
      sqli_sinks: '-',
      file: evidence || `${pluginZip}`,
      line: 1,
      triage_status: 'New',
      phpstan_count: null,
      psalm_count: null,
      phpcs_count: null,
      semgrep_count: null,
      has_js: hasJs,
      has_react: hasReact,
      has_gutenberg: hasGutenberg,
      js_file_count: Math.max(0, Math.floor(jsFileCount)),
      js_sink_count: Math.max(0, Math.floor(jsSinkCount)),
      tech_evidence: evidence,
    });
  }

  return out;
}
