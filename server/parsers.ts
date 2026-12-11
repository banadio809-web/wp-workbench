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

export { scanNonPhpFiles } from './analyzer.ts';
import { analyzePluginCodebase } from './analyzer.ts';

/**
 * Scope-aware in-process PHP + Non-PHP (JS/TS/React/Gutenberg) scanner
 * when a user uploads a WordPress plugin .zip or local folder into the workbench.
 */
export function scanPhpFilesForCandidates(
  slug: string,
  pluginZipName: string,
  phpFiles: Record<string, string>,
  nonPhpFiles: Record<string, string> = {}
): { candidate: CandidatePlugin; findings: NormalizedFinding[] } {
  const { candidate, findings } = analyzePluginCodebase(slug, pluginZipName, phpFiles, nonPhpFiles);
  return { candidate, findings };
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
