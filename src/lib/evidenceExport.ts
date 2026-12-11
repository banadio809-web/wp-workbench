import { getStackWorkflowPlaybook, getTechStackBucket, type TechStackInput } from './techStack.ts';
import type { CandidatePlugin, NormalizedFinding, WpOrgMetadata } from '../types.ts';

export interface FindingWithContext extends NormalizedFinding {
  context_excerpt: string;
  full_source: string | null;
}

export interface CandidateEvidenceBundle {
  exported_at: string;
  scope: 'single_finding' | 'candidate_plugin';
  plugin: {
    slug: string;
    tech_stack: string;
    has_js: boolean;
    has_react: boolean;
    has_gutenberg: boolean;
    js_file_count: number;
    js_sink_count: number;
    tech_evidence: string;
    wporg: WpOrgMetadata | null;
    stage2_guidance: string;
    stage3_guidance: string;
  };
  candidate_triggers: Array<{
    id: string;
    plugin_zip: string;
    score: number;
    categories: string;
    high_priv_gate_present: boolean;
    entry_points: string;
    high_threat_sinks: string;
    sqli_sinks: string;
    file: string;
    line: number;
    triage_status: string;
    phpstan_count: number | null;
    psalm_count: number | null;
    phpcs_count: number | null;
    semgrep_count: number | null;
  }>;
  findings: FindingWithContext[];
  additional_trigger_sources: Array<{ file_path: string; content: string }>;
}

export function extractLineContext(source: string | null, targetLine: number, radius = 25): string {
  if (!source) return '';
  const lines = source.split(/\r?\n/);
  const safeLine = Math.max(1, Math.min(lines.length, targetLine || 1));
  const start = Math.max(1, safeLine - radius);
  const end = Math.min(lines.length, safeLine + radius);
  const out: string[] = [];
  for (let ln = start; ln <= end; ln++) {
    const marker = ln === safeLine ? '>>>' : '   ';
    const num = String(ln).padStart(5, ' ');
    out.push(`${marker} ${num} | ${lines[ln - 1] ?? ''}`);
  }
  return out.join('\n');
}

export async function buildEvidenceBundle(params: {
  scope: 'single_finding' | 'candidate_plugin';
  slug: string;
  candidates: CandidatePlugin[];
  allFindings: NormalizedFinding[];
  selectedFinding: NormalizedFinding | null;
  activeTech: TechStackInput | null;
  wporgMeta: WpOrgMetadata | null;
  loadedFilePath: string;
  loadedFileContent: string | null;
  fetchSourceFile: (slug: string, filePath: string) => Promise<string | null>;
}): Promise<CandidateEvidenceBundle> {
  const {
    scope,
    slug,
    candidates,
    allFindings,
    selectedFinding,
    activeTech,
    wporgMeta,
    loadedFilePath,
    loadedFileContent,
    fetchSourceFile,
  } = params;

  const matchingCandidates = candidates.filter((c) => c.slug === slug);
  const pluginFindings = allFindings.filter((f) => f.slug === slug);

  let targetFindings: NormalizedFinding[] = [];
  if (scope === 'single_finding' && selectedFinding) {
    // Include the selected finding plus any co-located findings in the same file & line neighborhood
    const relatedSameFile = pluginFindings.filter(
      (f) => f.id !== selectedFinding.id && f.file_path === selectedFinding.file_path
    );
    targetFindings = [selectedFinding, ...relatedSameFile];
  } else {
    targetFindings = pluginFindings;
  }

  const fileCache = new Map<string, string | null>();
  if (loadedFilePath && loadedFileContent !== null) {
    fileCache.set(loadedFilePath, loadedFileContent);
  }

  const pathsToFetch = new Set<string>();
  for (const f of targetFindings) {
    if (f.file_path) pathsToFetch.add(f.file_path);
  }
  for (const c of matchingCandidates) {
    if (c.file && !c.file.endsWith('.zip')) pathsToFetch.add(c.file);
  }

  // Cap batch fetches cleanly at 30 source files
  for (const fp of Array.from(pathsToFetch).slice(0, 30)) {
    if (!fileCache.has(fp)) {
      const content = await fetchSourceFile(slug, fp).catch(() => null);
      fileCache.set(fp, content);
    }
  }

  const findingsWithContext: FindingWithContext[] = targetFindings.map((f) => {
    const src = fileCache.get(f.file_path) ?? null;
    return {
      ...f,
      context_excerpt: extractLineContext(src, f.line, 25) || f.snippet || '',
      full_source: src,
    };
  });

  const findingFileSet = new Set(targetFindings.map((f) => f.file_path));
  const additionalTriggerSources: Array<{ file_path: string; content: string }> = [];
  for (const c of matchingCandidates) {
    if (c.file && !findingFileSet.has(c.file)) {
      const content = fileCache.get(c.file);
      if (content) {
        additionalTriggerSources.push({ file_path: c.file, content });
        findingFileSet.add(c.file);
      }
    }
  }

  const playbook = getStackWorkflowPlaybook(activeTech);

  return {
    exported_at: new Date().toISOString(),
    scope,
    plugin: {
      slug,
      tech_stack: getTechStackBucket(activeTech),
      has_js: Boolean(activeTech?.has_js),
      has_react: Boolean(activeTech?.has_react),
      has_gutenberg: Boolean(activeTech?.has_gutenberg),
      js_file_count: activeTech?.js_file_count ?? 0,
      js_sink_count: activeTech?.js_sink_count ?? 0,
      tech_evidence: activeTech?.tech_evidence || '',
      wporg: wporgMeta,
      stage2_guidance: playbook.stage2Guidance,
      stage3_guidance: playbook.stage3Guidance,
    },
    candidate_triggers: matchingCandidates.map((c) => ({
      id: c.id,
      plugin_zip: c.plugin_zip,
      score: c.score,
      categories: c.categories,
      high_priv_gate_present: c.high_priv_gate_present,
      entry_points: c.entry_points,
      high_threat_sinks: c.high_threat_sinks,
      sqli_sinks: c.sqli_sinks,
      file: c.file,
      line: c.line ?? 1,
      triage_status: c.triage_status,
      phpstan_count: c.phpstan_count,
      psalm_count: c.psalm_count,
      phpcs_count: c.phpcs_count,
      semgrep_count: c.semgrep_count,
    })),
    findings: findingsWithContext,
    additional_trigger_sources: additionalTriggerSources,
  };
}

export function formatEvidenceAsMarkdown(bundle: CandidateEvidenceBundle): string {
  const lines: string[] = [];
  const p = bundle.plugin;

  lines.push(`# Audit Evidence Bundle: ${p.slug}`);
  lines.push(`- **Exported:** ${bundle.exported_at}`);
  lines.push(`- **Scope:** ${bundle.scope === 'single_finding' ? 'Selected Finding + Co-located File Signals' : 'Full Candidate Plugin Report'}`);
  lines.push(`- **Tech Stack:** ${p.tech_stack} (JS files: ${p.js_file_count}, JS sinks: ${p.js_sink_count})`);
  if (p.tech_evidence) lines.push(`- **Tech Evidence:** ${p.tech_evidence}`);
  if (p.wporg) {
    lines.push(
      `- **WordPress.org:** status=${p.wporg.status}, active_installs=${p.wporg.active_installs ?? 'n/a'}, version=${p.wporg.version || '-'}, tested=${p.wporg.tested || '-'}, requires_php=${p.wporg.requires_php || '-'}`
    );
  }
  lines.push(`- **Stage 2 Guidance:** ${p.stage2_guidance}`);
  lines.push(`- **Stage 3 Guidance:** ${p.stage3_guidance}`);
  lines.push('');

  lines.push(`## Candidate Prescan Triggers (${bundle.candidate_triggers.length})`);
  if (bundle.candidate_triggers.length === 0) {
    lines.push('_No candidate row recorded (finding imported from standalone static report)._');
  } else {
    for (const c of bundle.candidate_triggers) {
      lines.push(`### ${c.plugin_zip || p.slug} — Score ${c.score}`);
      lines.push(`- **Categories:** ${c.categories || '-'}`);
      lines.push(`- **Admin / Capability Gate Present:** ${c.high_priv_gate_present ? 'Yes' : 'No (unauthenticated / low-priv risk)'}`);
      lines.push(`- **Entry Points:** ${c.entry_points || '-'}`);
      lines.push(`- **High Threat Sinks:** ${c.high_threat_sinks || '-'}`);
      lines.push(`- **SQLi Sinks:** ${c.sqli_sinks || '-'}`);
      lines.push(`- **Primary File:** \`${c.file}:${c.line}\``);
      lines.push(`- **Triage Status:** ${c.triage_status}`);
      lines.push('');
    }
  }

  lines.push(`## Triggered Findings & Code Context (${bundle.findings.length})`);
  const attachedFullFiles = new Map<string, string>();

  bundle.findings.forEach((f, idx) => {
    lines.push(`### ${idx + 1}. [${f.severity.toUpperCase()}] ${f.tool} — \`${f.rule_id}\``);
    lines.push(`- **Location:** \`${f.file_path}:${f.line}\``);
    lines.push(`- **Message:** ${f.message}`);
    lines.push(`- **Triage Status:** ${f.triage_status}`);
    lines.push(
      `- **Verification Checklist:** Auth Gate=${f.checklist.authGate}, Capability Check=${f.checklist.capabilityCheck}, Nonce Check=${f.checklist.nonceCheck}, Sanitization=${f.checklist.sanitization}`
    );
    if (f.notes) lines.push(`- **Researcher Notes:** ${f.notes}`);
    if (f.context_excerpt) {
      const lang = /\.(?:js|jsx|ts|tsx|mjs)$/i.test(f.file_path) ? 'javascript' : 'php';
      lines.push('');
      lines.push('```' + lang);
      lines.push(f.context_excerpt);
      lines.push('```');
    }
    if (f.full_source && !attachedFullFiles.has(f.file_path)) {
      attachedFullFiles.set(f.file_path, f.full_source);
    }
    lines.push('');
  });

  for (const extra of bundle.additional_trigger_sources) {
    if (!attachedFullFiles.has(extra.file_path)) {
      attachedFullFiles.set(extra.file_path, extra.content);
    }
  }

  if (attachedFullFiles.size > 0) {
    lines.push(`## Full Triggered Source Files (${attachedFullFiles.size})`);
    for (const [fp, content] of attachedFullFiles.entries()) {
      const lang = /\.(?:js|jsx|ts|tsx|mjs)$/i.test(fp) ? 'javascript' : /\.(?:json)$/i.test(fp) ? 'json' : 'php';
      lines.push(`### \`${fp}\``);
      lines.push('```' + lang);
      lines.push(content);
      lines.push('```');
      lines.push('');
    }
  }

  return lines.join('\n');
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
