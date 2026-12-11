import type { CandidatePlugin } from '../types.ts';

export type TechStackBucket =
  | 'REACT_GUTENBERG'
  | 'REACT_ONLY'
  | 'GUTENBERG_ONLY'
  | 'CLASSIC_JS'
  | 'NO_JS_PHP_ONLY';

export type TechFilterMode =
  | 'ALL'
  | 'HAS_REACT'
  | 'HAS_GUTENBERG'
  | 'REACT_GUTENBERG'
  | 'CLASSIC_JS'
  | 'NO_JS';

export interface TechStackInput {
  has_js?: boolean;
  has_react?: boolean;
  has_gutenberg?: boolean;
  js_file_count?: number;
  js_sink_count?: number;
  tech_evidence?: string;
}

export function getTechStackBucket(item?: TechStackInput | null): TechStackBucket {
  const hasReact = Boolean(item?.has_react);
  const hasGutenberg = Boolean(item?.has_gutenberg);
  const hasJs = Boolean(item?.has_js);

  if (hasReact && hasGutenberg) return 'REACT_GUTENBERG';
  if (hasReact) return 'REACT_ONLY';
  if (hasGutenberg) return 'GUTENBERG_ONLY';
  if (hasJs) return 'CLASSIC_JS';
  return 'NO_JS_PHP_ONLY';
}

export function getCompactStackLabel(item?: TechStackInput | null): string {
  switch (getTechStackBucket(item)) {
    case 'REACT_GUTENBERG':
      return 'REACT+GUTEN';
    case 'REACT_ONLY':
      return 'REACT';
    case 'GUTENBERG_ONLY':
      return 'GUTENBERG';
    case 'CLASSIC_JS':
      return 'JS';
    case 'NO_JS_PHP_ONLY':
      return 'PHP_ONLY';
  }
}

export function matchesTechFilter(item: TechStackInput, mode: TechFilterMode): boolean {
  if (mode === 'ALL') return true;
  const hasJs = Boolean(item.has_js);
  const hasReact = Boolean(item.has_react);
  const hasGutenberg = Boolean(item.has_gutenberg);

  if (mode === 'HAS_REACT') return hasReact;
  if (mode === 'HAS_GUTENBERG') return hasGutenberg;
  if (mode === 'REACT_GUTENBERG') return hasReact && hasGutenberg;
  if (mode === 'CLASSIC_JS') return hasJs && !hasReact && !hasGutenberg;
  if (mode === 'NO_JS') return !hasJs && !hasReact && !hasGutenberg;
  return true;
}

export interface StackWorkflowPlaybook {
  bucket: TechStackBucket;
  compactLabel: string;
  stage2Guidance: string;
  stage3Guidance: string;
  checklistFocus: string[];
  guardrailNote: string | null;
}

export function getStackWorkflowPlaybook(item?: TechStackInput | null): StackWorkflowPlaybook {
  const bucket = getTechStackBucket(item);
  const jsCount = item?.js_file_count ?? 0;
  const hasElevatedJs = Boolean(item?.has_js) || jsCount >= 15;

  const guardrailNote =
    jsCount >= 40
      ? `Elevated js_file_count (${jsCount}) — exclude node_modules, build artifacts, and .min.js bundles; verify client sinks are reachable at unauthenticated or low-privilege levels per Wordfence Standard rules.`
      : hasElevatedJs
        ? 'Filter out minified/vendored bundles first, then verify reachability and privilege level on exposed REST/AJAX or DOM paths.'
        : null;

  if (bucket === 'REACT_GUTENBERG' || bucket === 'GUTENBERG_ONLY') {
    return {
      bucket,
      compactLabel: getCompactStackLabel(item),
      stage2Guidance: 'Run PHPStan + Psalm taint on PHP callbacks and queue Non-PHP sink checks (js_prescan).',
      stage3Guidance:
        'Inspect block.json metadata, block edit/save attribute handling, and PHP render_callback escaping and capability checks (+ phpcs).',
      checklistFocus: [
        'block.json apiVersion & attributes schema',
        'edit()/save() dangerouslySetInnerHTML & attribute sanitization',
        'PHP render_callback escaping (esc_html/wp_kses_post) & capability gates',
      ],
      guardrailNote,
    };
  }

  if (bucket === 'REACT_ONLY' || bucket === 'CLASSIC_JS') {
    return {
      bucket,
      compactLabel: getCompactStackLabel(item),
      stage2Guidance: 'Run PHPStan + Psalm taint on REST/AJAX endpoints and run Non-PHP sink checks (has_js = True).',
      stage3Guidance:
        'Audit DOM/HTML sinks (innerHTML, dangerouslySetInnerHTML, document.write), postMessage origin validation, client route/nonce usage, and backing REST/AJAX handlers (+ phpcs).',
      checklistFocus: [
        'DOM HTML sinks & postMessage event.origin checks',
        'Client-side route & wp_rest nonce verification',
        'Backing WP REST permission_callback / wp_ajax capability enforcement',
      ],
      guardrailNote,
    };
  }

  return {
    bucket,
    compactLabel: getCompactStackLabel(item),
    stage2Guidance: 'Run PHPStan + Psalm (--taint-analysis) across top PHP candidates.',
    stage3Guidance:
      'Focus on PHP entry points (wp_ajax_nopriv, REST, admin-post, shortcodes), SQL/file/option/object sinks, and auth/capability boundaries (+ phpcs).',
    checklistFocus: [
      'Unauthenticated entry points & missing permission_callback',
      '$wpdb->prepare(), unserialize(), dynamic update_option(), file writes',
      'Nonce checks (check_ajax_referer / wp_verify_nonce) & escaping',
    ],
    guardrailNote,
  };
}

export function aggregateTechForSlug(candidates: CandidatePlugin[], slug: string): TechStackInput | null {
  const matches = candidates.filter((c) => c.slug === slug);
  if (matches.length === 0) return null;
  const evidences = new Set<string>();
  let hasJs = false;
  let hasReact = false;
  let hasGutenberg = false;
  let jsFileCount = 0;
  let jsSinkCount = 0;

  for (const m of matches) {
    if (m.has_js) hasJs = true;
    if (m.has_react) hasReact = true;
    if (m.has_gutenberg) hasGutenberg = true;
    jsFileCount = Math.max(jsFileCount, m.js_file_count ?? 0);
    jsSinkCount = Math.max(jsSinkCount, m.js_sink_count ?? 0);
    if (m.tech_evidence) {
      for (const part of m.tech_evidence.split(/[;|]/)) {
        const trimmed = part.trim();
        if (trimmed) evidences.add(trimmed);
      }
    }
  }

  return {
    has_js: hasJs,
    has_react: hasReact,
    has_gutenberg: hasGutenberg,
    js_file_count: jsFileCount,
    js_sink_count: jsSinkCount,
    tech_evidence: Array.from(evidences).join('; '),
  };
}
