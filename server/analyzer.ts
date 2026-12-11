import crypto from 'node:crypto';
import type {
  CandidatePlugin,
  FindingSeverity,
  NormalizedFinding,
  PluginAnalysisResult,
  PluginEntryPoint,
  PluginFunctionScope,
  PluginHeaderMeta,
  PluginSearchMatch,
  ScannerTool,
  TriageChecklist,
} from '../src/types.ts';

const DEFAULT_CHECKLIST: TriageChecklist = {
  authGate: false,
  capabilityCheck: false,
  nonceCheck: false,
  sanitization: false,
};

export const VENDOR_PATH_RE =
  /(?:^|\/)(?:node_modules|vendor|vendors|jetpack_vendor|vendor_packages|bower_components|\.git|\.svn)\//i;
export const MINIFIED_JS_RE = /(?:\.min|\.bundle|\.chunk|-min)\.(?:js|mjs)$/i;

export function makeFindingId(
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

export function makeCandidateId(prefix: 'cand' | 'tech', key: string): string {
  const hash = crypto.createHash('sha1').update(key).digest('hex').slice(0, 14);
  return `${prefix}-${hash}`;
}

/**
 * Strips single-line and block comments from source text while keeping line count 1:1.
 */
function stripCommentsPreserveLines(source: string): string[] {
  const outChars: string[] = [];
  let i = 0;
  const n = source.length;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1] || '';

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        outChars.push('\n');
      } else {
        outChars.push(' ');
      }
      i++;
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        outChars.push('  ');
        i += 2;
      } else if (ch === '\n') {
        outChars.push('\n');
        i++;
      } else {
        outChars.push(' ');
        i++;
      }
      continue;
    }

    if (inSingle) {
      outChars.push(ch);
      if (ch === '\\' && i + 1 < n) {
        outChars.push(next);
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i++;
      continue;
    }

    if (inDouble) {
      outChars.push(ch);
      if (ch === '\\' && i + 1 < n) {
        outChars.push(next);
        i += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      outChars.push('  ');
      i += 2;
      continue;
    }

    if (ch === '#') {
      inLineComment = true;
      outChars.push(' ');
      i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlockComment = true;
      outChars.push('  ');
      i += 2;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      outChars.push(ch);
      i++;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      outChars.push(ch);
      i++;
      continue;
    }

    outChars.push(ch);
    i++;
  }

  return outChars.join('').split(/\r?\n/);
}

interface InternalFunctionScope extends PluginFunctionScope {
  bodyText: string;
}

const CAP_CHECK_RE = /\bcurrent_user_can(?:_for_blog)?\s*\(\s*['"]([a-zA-Z0-9_-]+)['"]/i;
const ANY_CAP_CHECK_RE = /\bcurrent_user_can(?:_for_blog)?\s*\(/;
const NONCE_CHECK_RE = /\b(?:check_ajax_referer|check_admin_referer|wp_verify_nonce)\s*\(/;
const SUPERGLOBAL_RE = /\$_(?:GET|POST|REQUEST|FILES|COOKIE)\b|\$request->get_(?:param|params|json_params|body_params|query_params)\b/;
const IS_ADMIN_RE = /\bis_admin\s*\(/;

function extractPhpFunctionScopes(
  relPath: string,
  rawLines: string[],
  cleanLines: string[]
): InternalFunctionScope[] {
  const scopes: InternalFunctionScope[] = [];
  let braceDepth = 0;
  let currentClass: string | undefined;
  let classBraceDepth = -1;

  const activeFnStack: Array<{
    name: string;
    className?: string;
    startLine: number;
    targetDepth: number;
    waitingForBrace: boolean;
  }> = [];

  for (let i = 0; i < cleanLines.length; i++) {
    const lineNo = i + 1;
    const clean = cleanLines[i];

    const classMatch = clean.match(/^\s*(?:abstract\s+|final\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (classMatch) {
      currentClass = classMatch[1];
      classBraceDepth = braceDepth;
    }

    const fnMatch = clean.match(
      /^\s*(?:(?:public|protected|private|static|final|abstract)\s+)*function\s+&?\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(/
    );
    if (fnMatch) {
      activeFnStack.push({
        name: fnMatch[1],
        className: currentClass,
        startLine: lineNo,
        targetDepth: braceDepth,
        waitingForBrace: true,
      });
    }

    // Count braces outside quoted strings on clean line
    let inS = false;
    let inD = false;
    for (let c = 0; c < clean.length; c++) {
      const ch = clean[c];
      if (inS) {
        if (ch === '\\') {
          c++;
          continue;
        }
        if (ch === "'") inS = false;
        continue;
      }
      if (inD) {
        if (ch === '\\') {
          c++;
          continue;
        }
        if (ch === '"') inD = false;
        continue;
      }
      if (ch === "'") {
        inS = true;
        continue;
      }
      if (ch === '"') {
        inD = true;
        continue;
      }

      if (ch === '{') {
        braceDepth++;
        const top = activeFnStack[activeFnStack.length - 1];
        if (top && top.waitingForBrace) {
          top.waitingForBrace = false;
        }
      } else if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
        while (activeFnStack.length > 0) {
          const top = activeFnStack[activeFnStack.length - 1];
          if (!top.waitingForBrace && braceDepth <= top.targetDepth) {
            activeFnStack.pop();
            const bodyText = cleanLines.slice(top.startLine - 1, lineNo).join('\n');
            const capM = bodyText.match(CAP_CHECK_RE);
            const hasCap = ANY_CAP_CHECK_RE.test(bodyText);
            const hasNonce = NONCE_CHECK_RE.test(bodyText);
            const hasSuperglobal = SUPERGLOBAL_RE.test(bodyText);
            const isAdminOnlyWarning = IS_ADMIN_RE.test(bodyText) && !hasCap;
            scopes.push({
              name: top.name,
              className: top.className,
              file: relPath,
              startLine: top.startLine,
              endLine: lineNo,
              hasCapCheck: hasCap,
              capability: capM ? capM[1] : undefined,
              hasNonceCheck: hasNonce,
              hasSuperglobal,
              isAdminOnlyWarning,
              bodyText,
            });
          } else {
            break;
          }
        }
        if (currentClass && braceDepth <= classBraceDepth) {
          currentClass = undefined;
          classBraceDepth = -1;
        }
      } else if (ch === ';') {
        // Abstract/interface method declaration without body
        const top = activeFnStack[activeFnStack.length - 1];
        if (top && top.waitingForBrace && braceDepth === top.targetDepth) {
          activeFnStack.pop();
        }
      }
    }
  }

  // Fallback for unclosed braces
  for (const leftover of activeFnStack) {
    if (!leftover.waitingForBrace) {
      const bodyText = cleanLines.slice(leftover.startLine - 1).join('\n');
      const capM = bodyText.match(CAP_CHECK_RE);
      const hasCap = ANY_CAP_CHECK_RE.test(bodyText);
      scopes.push({
        name: leftover.name,
        className: leftover.className,
        file: relPath,
        startLine: leftover.startLine,
        endLine: rawLines.length,
        hasCapCheck: hasCap,
        capability: capM ? capM[1] : undefined,
        hasNonceCheck: NONCE_CHECK_RE.test(bodyText),
        hasSuperglobal: SUPERGLOBAL_RE.test(bodyText),
        isAdminOnlyWarning: IS_ADMIN_RE.test(bodyText) && !hasCap,
        bodyText,
      });
    }
  }

  return scopes;
}

function findEnclosingScope(
  scopes: InternalFunctionScope[],
  lineNo: number
): InternalFunctionScope | null {
  let best: InternalFunctionScope | null = null;
  for (const s of scopes) {
    if (lineNo >= s.startLine && lineNo <= s.endLine) {
      if (!best || s.endLine - s.startLine < best.endLine - best.startLine) {
        best = s;
      }
    }
  }
  return best;
}

function extractCallbackName(rawArg: string): string {
  const trimmed = rawArg.trim();
  const strM = trimmed.match(/^['"]([^'"]+)['"]$/);
  if (strM) return strM[1];
  const arrM = trimmed.match(/(?:array\s*\(|\[)\s*([^,]+),\s*['"]([^'"]+)['"]\s*(?:\)|\])/);
  if (arrM) {
    const target = arrM[1].trim();
    return target === '$this' || target === '__CLASS__' ? arrM[2] : `${target}::${arrM[2]}`;
  }
  if (/^function\s*\(/i.test(trimmed)) return '<closure>';
  return trimmed.slice(0, 64) || '<callback>';
}

function extractPluginHeader(phpFiles: Record<string, string>): PluginHeaderMeta {
  const orderedPaths = Object.keys(phpFiles).sort((a, b) => {
    const da = a.split('/').length;
    const db = b.split('/').length;
    return da - db || a.localeCompare(b);
  });

  for (const fp of orderedPaths) {
    if (VENDOR_PATH_RE.test(fp)) continue;
    const head = phpFiles[fp].slice(0, 4096);
    if (!/Plugin Name\s*:/i.test(head)) continue;
    const pick = (label: string) => {
      const m = head.match(new RegExp(`^[ \\t\\/*#@]*${label}\\s*:\\s*(.+)$`, 'mi'));
      return m ? m[1].trim() : undefined;
    };
    return {
      name: pick('Plugin Name'),
      version: pick('Version'),
      author: pick('Author'),
      requiresPhp: pick('Requires PHP'),
      requiresWp: pick('Requires at least'),
      textDomain: pick('Text Domain'),
      mainFile: fp,
    };
  }
  return {};
}

interface SinkRule {
  category: 'HIGH_THREAT' | 'SQLI' | 'STORED_XSS' | 'ACCESS_CONTROL' | 'FILE_OP' | 'SSRF' | 'CSRF';
  ruleId: string;
  severity: FindingSeverity;
  weight: number;
  re: RegExp;
  label: string;
  message: string;
  guardCheck?: (lineText: string, enclosing: InternalFunctionScope | null) => boolean;
}

const PHP_SINK_RULES: SinkRule[] = [
  {
    category: 'HIGH_THREAT',
    ruleId: 'wp.obj.unserialize',
    severity: 'high',
    weight: 30,
    re: /\b(?:maybe_)?unserialize\s*\(\s*\$[a-zA-Z_]/,
    label: 'unserialize()',
    message: 'PHP object deserialization on dynamic variable. Verify untrusted user or DB input cannot reach unserialize().',
  },
  {
    category: 'HIGH_THREAT',
    ruleId: 'wp.rce.code_exec',
    severity: 'high',
    weight: 38,
    re: /\b(?:eval|assert|create_function)\s*\(/,
    label: 'eval()',
    message: 'Dynamic PHP code evaluation primitive detected. Audit reachability and replace with static dispatch.',
  },
  {
    category: 'HIGH_THREAT',
    ruleId: 'wp.rce.command_exec',
    severity: 'high',
    weight: 35,
    re: /\b(?:exec|shell_exec|system|passthru|proc_open|popen|pcntl_exec)\s*\(/,
    label: 'OS command exec',
    message: 'OS command execution sink detected. Confirm inputs are never user-controlled and escapeshellarg() is enforced.',
  },
  {
    category: 'FILE_OP',
    ruleId: 'wp.file.arbitrary_write',
    severity: 'high',
    weight: 26,
    re: /\b(?:move_uploaded_file|file_put_contents|wp_handle_upload|unzip_file|->extractTo)\s*\(/,
    label: 'file_write/upload',
    message: 'File write, upload, or archive extraction sink detected. Audit extension validation, path traversal, and auth gates.',
    guardCheck: (line) => /\bfile_put_contents\s*\(\s*(?:__DIR__|ABSPATH|[A-Z_]+_DIR)\b/.test(line) && !/\$_/.test(line),
  },
  {
    category: 'FILE_OP',
    ruleId: 'wp.file.dynamic_include',
    severity: 'high',
    weight: 24,
    re: /\b(?:include|include_once|require|require_once)\s*(?:\(?\s*)?\$(?!this\b)[a-zA-Z_][a-zA-Z0-9_]*(?:\[|->|\s*[;)])/,
    label: 'dynamic include',
    message: 'Dynamic file inclusion with variable path detected. Verify path cannot be influenced by request parameters (LFI).',
    guardCheck: (line) => /\b(?:plugin_dir_path|dirname\s*\(\s*__FILE__|ABSPATH)\b/.test(line) && !/\$_(?:GET|POST|REQUEST)/.test(line),
  },
  {
    category: 'FILE_OP',
    ruleId: 'wp.file.arbitrary_delete_read',
    severity: 'medium',
    weight: 18,
    re: /\b(?:unlink|wp_delete_file|readfile|file_get_contents)\s*\(\s*\$[a-zA-Z_]/,
    label: 'file read/delete',
    message: 'Variable path passed to file read/delete function. Ensure canonical path validation and capability checks.',
    guardCheck: (line, scope) => !scope?.hasSuperglobal && !/\$_(?:GET|POST|REQUEST)/.test(line) && /file_get_contents/.test(line) && !/php:\/\/input/.test(line),
  },
  {
    category: 'HIGH_THREAT',
    ruleId: 'wp.auth.dynamic_option_update',
    severity: 'high',
    weight: 26,
    re: /\bupdate_(?:site_)?option\s*\(\s*(?:\$[a-zA-Z0-9_]+|['"](?:default_role|users_can_register|admin_email)['"])/,
    label: 'option update',
    message: 'Dynamic or security-critical WordPress option passed to update_option(). Check for unauthenticated privilege escalation.',
  },
  {
    category: 'ACCESS_CONTROL',
    ruleId: 'wp.auth.session_switch',
    severity: 'high',
    weight: 30,
    re: /\b(?:wp_set_current_user|wp_set_auth_cookie)\s*\(/,
    label: 'auth cookie/user switch',
    message: 'Programmatic user session / auth cookie assignment detected. Verify strict cryptographic token validation.',
  },
  {
    category: 'SQLI',
    ruleId: 'wp.sqli.prepare_interpolation',
    severity: 'high',
    weight: 30,
    re: /\$wpdb->prepare\s*\(\s*"[^"]*\$[a-zA-Z_{]/,
    label: 'broken $wpdb->prepare()',
    message: 'PHP variable interpolated directly inside double-quoted $wpdb->prepare() SQL template instead of %s/%d placeholder.',
  },
  {
    category: 'SQLI',
    ruleId: 'wp.sqli.wpdb_unprepared',
    severity: 'high',
    weight: 26,
    re: /\$wpdb->(?:query|get_results|get_var|get_row|get_col)\s*\(/,
    label: '$wpdb query',
    message: 'Direct $wpdb query call without $wpdb->prepare() on line. Confirm all dynamic identifiers/values are safely prepared or allowlisted.',
    guardCheck: (line) => /\$wpdb->prepare\s*\(/.test(line) || /\$wpdb->(?:query|get_results|get_var|get_row|get_col)\s*\(\s*['"][^$"]*['"]\s*\)/.test(line),
  },
  {
    category: 'SSRF',
    ruleId: 'wp.ssrf.remote_request',
    severity: 'medium',
    weight: 16,
    re: /\b(?:wp_remote_get|wp_remote_post|wp_remote_request|curl_exec)\s*\(\s*\$[a-zA-Z_]/,
    label: 'remote request SSRF',
    message: 'Outbound HTTP request using a variable URL. Prefer wp_safe_remote_*() or enforce strict scheme/host allowlists.',
  },
  {
    category: 'STORED_XSS',
    ruleId: 'wp.xss.unescaped_output',
    severity: 'medium',
    weight: 16,
    re: /\b(?:echo|print)\s+(?:\$_(?:GET|POST|REQUEST)|["'][^"']*\$_(?:GET|POST|REQUEST)|\$[a-zA-Z0-9_]+\s*(?:;|,|\.))/,
    label: 'unescaped output',
    message: 'Direct variable or superglobal output without escaping helper (esc_html, esc_attr, esc_url, wp_kses_post).',
    guardCheck: (line) => /\b(?:esc_html|esc_attr|esc_url|esc_textarea|wp_kses|intval|absint|\(int\)|wp_json_encode|json_encode)\b/.test(line),
  },
  {
    category: 'HIGH_THREAT',
    ruleId: 'wp.input.extract_superglobal',
    severity: 'high',
    weight: 24,
    re: /\bextract\s*\(\s*\$_(?:GET|POST|REQUEST|COOKIE)\b/,
    label: 'extract(superglobal)',
    message: 'extract() called directly on PHP superglobal, enabling arbitrary variable overwrite.',
  },
];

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
    ruleId: 'DOM_JQUERY_HTML',
    severity: 'medium',
    re: /\$\([^)]+\)\.(?:html|append|prepend)\s*\(\s*(?!['"`]\s*['"`]\s*\))[^)]*[a-zA-Z_$]/,
    message: 'jQuery DOM HTML insertion (.html/.append/.prepend) with dynamic expression detected. Verify escaping against DOM XSS.',
  },
  {
    ruleId: 'DOM_DOCUMENT_WRITE',
    severity: 'high',
    re: /\bdocument\.write\s*\(/,
    message: 'document.write() DOM sink detected. Check for untrusted query/hash/postMessage data flows.',
  },
  {
    ruleId: 'JS_DYNAMIC_EVAL',
    severity: 'high',
    re: /\b(?:eval|new\s+Function)\s*\(/,
    message: 'Dynamic JavaScript code execution (eval / new Function) detected.',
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
    if (VENDOR_PATH_RE.test(lower)) {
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
      if (MINIFIED_JS_RE.test(lower)) {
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

      const rawLines = content.split(/\r?\n/);
      const cleanLines = stripCommentsPreserveLines(content);
      cleanLines.forEach((cleanLine, idx) => {
        const lineNumber = idx + 1;
        const rawLine = rawLines[idx] ?? '';
        for (const pat of JS_SINK_PATTERNS) {
          if (pat.re.test(cleanLine)) {
            let extraHint = '';
            if (pat.ruleId === 'POST_MESSAGE_LISTENER') {
              const windowSlice = cleanLines.slice(idx, idx + 15).join('\n');
              extraHint = /\.origin\b/.test(windowSlice)
                ? ' (event.origin reference seen nearby — verify strict equality check)'
                : ' (No event.origin check detected in next 15 lines)';
            }
            findings.push({
              id: makeFindingId(slug, 'js_prescan', relPath, lineNumber, pat.ruleId, pat.message),
              slug,
              tool: 'js_prescan',
              severity: pat.severity,
              file_path: relPath,
              line: lineNumber,
              rule_id: pat.ruleId,
              message: `${pat.message}${extraHint}`,
              snippet: rawLine.trim().slice(0, 220),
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

export function analyzePluginCodebase(
  slug: string,
  pluginZipName: string,
  phpFiles: Record<string, string>,
  nonPhpFiles: Record<string, string> = {}
): {
  candidate: CandidatePlugin;
  findings: NormalizedFinding[];
  analysis: PluginAnalysisResult;
} {
  const now = new Date().toISOString();
  const findings: NormalizedFinding[] = [];
  const allCategories = new Set<string>();
  const entryPointLabels = new Set<string>();
  const htSinks = new Set<string>();
  const sqliSinks = new Set<string>();

  const header = extractPluginHeader(phpFiles);
  const allFunctions: InternalFunctionScope[] = [];
  const entryPoints: PluginEntryPoint[] = [];

  let totalLines = 0;
  let scannedPhpCount = 0;
  let anyHighPrivGate = false;
  let gatedFindingsCount = 0;
  let ungatedFindingsCount = 0;
  let primaryFile = '';
  let primaryLine = 1;
  let totalScore = 0;

  // Pass 1: Extract all function scopes across non-vendor PHP files so callback lookups work cross-file
  const fileLineData = new Map<string, { rawLines: string[]; cleanLines: string[]; scopes: InternalFunctionScope[] }>();

  for (const [relPath, content] of Object.entries(phpFiles)) {
    if (VENDOR_PATH_RE.test(relPath)) continue;
    scannedPhpCount++;
    const rawLines = content.split(/\r?\n/);
    totalLines += rawLines.length;
    const cleanLines = stripCommentsPreserveLines(content);
    const scopes = extractPhpFunctionScopes(relPath, rawLines, cleanLines);
    fileLineData.set(relPath, { rawLines, cleanLines, scopes });
    allFunctions.push(...scopes);
  }

  const fnByName = new Map<string, InternalFunctionScope[]>();
  for (const fn of allFunctions) {
    const bare = fn.name.toLowerCase();
    const list = fnByName.get(bare) || [];
    list.push(fn);
    fnByName.set(bare, list);
    if (fn.className) {
      const qual = `${fn.className}::${fn.name}`.toLowerCase();
      const qList = fnByName.get(qual) || [];
      qList.push(fn);
      fnByName.set(qual, qList);
    }
  }

  function resolveCallbackScope(cbRaw: string, sameFile: string): InternalFunctionScope | null {
    const clean = cbRaw.replace(/^['"]|['"]$/g, '').trim().toLowerCase();
    const direct = fnByName.get(clean);
    if (direct && direct.length > 0) {
      return direct.find((d) => d.file === sameFile) || direct[0];
    }
    const methodPart = clean.split('::').pop() || clean;
    const byBare = fnByName.get(methodPart);
    if (byBare && byBare.length > 0) {
      return byBare.find((d) => d.file === sameFile) || byBare[0];
    }
    return null;
  }

  // Pass 2: Extract entry points and scan sinks with exact enclosing-scope analysis
  for (const [relPath, { rawLines, cleanLines, scopes }] of fileLineData.entries()) {
    const joinedClean = cleanLines.join('\n');

    // Detect WP AJAX & admin_post hooks
    const hookRe = /add_action\s*\(\s*['"](wp_ajax_nopriv_|wp_ajax_|admin_post_nopriv_|admin_post_|init|admin_init|wp_loaded)([a-zA-Z0-9_-]*)['"]\s*,\s*([^,)]+)/g;
    let m: RegExpExecArray | null;
    while ((m = hookRe.exec(joinedClean)) !== null) {
      const prefix = m[1];
      const suffix = m[2] || '';
      const fullHook = `${prefix}${suffix}`;
      const lineNo = joinedClean.slice(0, m.index).split('\n').length;
      const callback = extractCallbackName(m[3]);
      const targetScope = resolveCallbackScope(callback, relPath);

      const isNopriv = prefix.includes('nopriv_');
      const isLifecycle = prefix === 'init' || prefix === 'admin_init' || prefix === 'wp_loaded';

      // Only record lifecycle hooks if callback reads superglobals
      if (isLifecycle && (!targetScope || !targetScope.hasSuperglobal)) {
        continue;
      }

      const kind: PluginEntryPoint['kind'] = prefix.startsWith('wp_ajax_nopriv')
        ? 'wp_ajax_nopriv'
        : prefix.startsWith('wp_ajax')
          ? 'wp_ajax'
          : prefix.startsWith('admin_post_nopriv')
            ? 'admin_post_nopriv'
            : prefix.startsWith('admin_post')
              ? 'admin_post'
              : 'lifecycle_hook';

      entryPointLabels.add(`${kind}:${suffix || fullHook}`);

      let authStatus: PluginEntryPoint['authStatus'] = 'unknown';
      if (isNopriv) {
        authStatus = 'unauthenticated';
      } else if (targetScope) {
        authStatus = targetScope.hasCapCheck ? 'gated' : 'missing_gate';
      }

      entryPoints.push({
        id: `ep-${relPath}-${lineNo}-${fullHook}`,
        kind,
        hookOrRoute: fullHook,
        callback,
        file: relPath,
        line: lineNo,
        authStatus,
        capability: targetScope?.capability,
        nonceChecked: Boolean(targetScope?.hasNonceCheck),
        notes: targetScope
          ? `${targetScope.className ? `${targetScope.className}::` : ''}${targetScope.name}() (${targetScope.file}:${targetScope.startLine})${targetScope.isAdminOnlyWarning ? ' — uses is_admin() without current_user_can()' : ''}`
          : 'Callback defined dynamically or outside indexed files',
      });

      // Flag unauthenticated AJAX/admin_post handlers or missing capability gates in admin_post/wp_ajax
      if (isNopriv && targetScope && !targetScope.hasNonceCheck && targetScope.hasSuperglobal) {
        allCategories.add('ACCESS_CONTROL');
        totalScore += 18;
        const msg = `Unauthenticated ${fullHook} handler (${callback}) processes request superglobals without nonce check.`;
        findings.push({
          id: makeFindingId(slug, 'pyprescan', relPath, lineNo, 'wp.auth.nopriv_entrypoint', msg),
          slug,
          tool: 'pyprescan',
          severity: 'medium',
          file_path: relPath,
          line: lineNo,
          rule_id: 'wp.auth.nopriv_entrypoint',
          message: msg,
          snippet: rawLines[lineNo - 1]?.trim().slice(0, 220),
          triage_status: 'New',
          checklist: { ...DEFAULT_CHECKLIST },
          notes: '',
          updated_at: now,
        });
      }
    }

    // Detect register_rest_route()
    const restRe = /register_rest_route\s*\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]/g;
    while ((m = restRe.exec(joinedClean)) !== null) {
      const ns = m[1];
      const route = m[2];
      const lineNo = joinedClean.slice(0, m.index).split('\n').length;
      const contextWindow = cleanLines.slice(lineNo - 1, lineNo + 20).join('\n');
      const hasReturnTrue = /['"]permission_callback['"]\s*=>\s*['"]__return_true['"]/.test(contextWindow);
      const hasPermCb = /['"]permission_callback['"]\s*=>\s*([^,\n\]]+)/.exec(contextWindow);
      const cbMatch = /['"]callback['"]\s*=>\s*([^,\n\]]+)/.exec(contextWindow);
      const callback = cbMatch ? extractCallbackName(cbMatch[1]) : '<rest_callback>';
      const permScope = hasPermCb ? resolveCallbackScope(extractCallbackName(hasPermCb[1]), relPath) : null;

      entryPointLabels.add(`rest:${ns}${route}`);
      const authStatus: PluginEntryPoint['authStatus'] = hasReturnTrue || !hasPermCb
        ? 'open_rest'
        : permScope?.hasCapCheck
          ? 'gated'
          : 'unknown';

      entryPoints.push({
        id: `ep-${relPath}-${lineNo}-${ns}${route}`,
        kind: 'rest_route',
        hookOrRoute: `${ns}${route}`,
        callback,
        file: relPath,
        line: lineNo,
        authStatus,
        capability: permScope?.capability,
        nonceChecked: false,
        notes: hasReturnTrue
          ? "permission_callback => '__return_true' (publicly accessible)"
          : !hasPermCb
            ? 'No permission_callback visible near registration'
            : `permission_callback: ${hasPermCb[1].trim().slice(0, 48)}`,
      });

      if (hasReturnTrue || !hasPermCb) {
        allCategories.add('ACCESS_CONTROL');
        totalScore += 20;
        const msg = hasReturnTrue
          ? `REST route ${ns}${route} uses permission_callback => '__return_true' (publicly callable). Verify endpoint only exposes intentionally public read data.`
          : `REST route ${ns}${route} appears to omit permission_callback near registration.`;
        findings.push({
          id: makeFindingId(slug, 'pyprescan', relPath, lineNo, 'wp.rest.open_permission', msg),
          slug,
          tool: 'pyprescan',
          severity: hasReturnTrue ? 'medium' : 'high',
          file_path: relPath,
          line: lineNo,
          rule_id: 'wp.rest.open_permission',
          message: msg,
          snippet: rawLines[lineNo - 1]?.trim().slice(0, 220),
          triage_status: 'New',
          checklist: { ...DEFAULT_CHECKLIST },
          notes: '',
          updated_at: now,
        });
      }
    }

    // Detect add_shortcode()
    const scRe = /add_shortcode\s*\(\s*['"]([a-zA-Z0-9_-]+)['"]\s*,\s*([^)]+)\)/g;
    while ((m = scRe.exec(joinedClean)) !== null) {
      const tag = m[1];
      const lineNo = joinedClean.slice(0, m.index).split('\n').length;
      const callback = extractCallbackName(m[2]);
      entryPointLabels.add(`shortcode:${tag}`);
      entryPoints.push({
        id: `ep-${relPath}-${lineNo}-sc-${tag}`,
        kind: 'shortcode',
        hookOrRoute: `[${tag}]`,
        callback,
        file: relPath,
        line: lineNo,
        authStatus: 'unknown',
        nonceChecked: false,
        notes: 'Contributor-level attribute XSS surface if attributes are echoed unescaped',
      });
    }

    // Flag is_admin()-only pseudo-gate functions that also read superglobals
    for (const sc of scopes) {
      if (sc.hasCapCheck) anyHighPrivGate = true;
      if (sc.isAdminOnlyWarning && sc.hasSuperglobal) {
        allCategories.add('ACCESS_CONTROL');
        totalScore += 22;
        const msg = `[Scope: ${sc.className ? `${sc.className}::` : ''}${sc.name}() L${sc.startLine}–${sc.endLine}] Uses is_admin() without current_user_can(). Note: is_admin() returns true on admin-ajax.php even for unauthenticated requests.`;
        findings.push({
          id: makeFindingId(slug, 'pyprescan', relPath, sc.startLine, 'wp.auth.is_admin_misuse', msg),
          slug,
          tool: 'pyprescan',
          severity: 'high',
          file_path: relPath,
          line: sc.startLine,
          rule_id: 'wp.auth.is_admin_misuse',
          message: msg,
          snippet: rawLines[sc.startLine - 1]?.trim().slice(0, 220),
          triage_status: 'New',
          checklist: { ...DEFAULT_CHECKLIST },
          notes: '',
          updated_at: now,
        });
      }
    }

    // Line-by-line sink scanning with enclosing-scope awareness
    cleanLines.forEach((cleanLine, idx) => {
      const lineNumber = idx + 1;
      const rawLine = rawLines[idx] ?? '';
      if (!cleanLine.trim()) return;

      const scope = findEnclosingScope(scopes, lineNumber);
      const scopeHasCap = scope ? scope.hasCapCheck : /\bcurrent_user_can\s*\(/.test(joinedClean);
      const scopeHasNonce = scope ? scope.hasNonceCheck : NONCE_CHECK_RE.test(joinedClean);
      if (scopeHasCap) anyHighPrivGate = true;

      for (const rule of PHP_SINK_RULES) {
        if (!rule.re.test(cleanLine)) continue;
        if (rule.guardCheck && rule.guardCheck(cleanLine, scope)) continue;

        allCategories.add(rule.category);
        if (rule.category === 'HIGH_THREAT' || rule.category === 'FILE_OP' || rule.category === 'ACCESS_CONTROL') {
          htSinks.add(rule.label);
        }
        if (rule.category === 'SQLI') {
          sqliSinks.add(rule.label);
        }

        if (!primaryFile || findings.length === 0) {
          primaryFile = relPath;
          primaryLine = lineNumber;
        }

        if (scopeHasCap) gatedFindingsCount++;
        else ungatedFindingsCount++;

        totalScore += rule.weight + (scopeHasCap ? 0 : 12) + (scopeHasNonce ? 0 : 6);

        const scopeLabel = scope
          ? `${scope.className ? `${scope.className}::` : ''}${scope.name}() L${scope.startLine}–${scope.endLine}`
          : 'file top-level';
        const capInfo = scopeHasCap
          ? `Cap: ${scope?.capability || 'present'}`
          : scope?.isAdminOnlyWarning
            ? 'Cap: MISSING (only is_admin()!)'
            : 'Cap: MISSING in scope';
        const nonceInfo = scopeHasNonce ? 'Nonce: present' : 'Nonce: missing';
        const inputInfo = scope?.hasSuperglobal || SUPERGLOBAL_RE.test(cleanLine) ? ' · Input: user superglobal in scope' : '';

        const enrichedMsg = `${rule.message} [Scope: ${scopeLabel} · ${capInfo} · ${nonceInfo}${inputInfo}]`;
        const adjustedSeverity: FindingSeverity =
          !scopeHasCap && rule.severity === 'medium' && (scope?.hasSuperglobal || rule.category === 'SQLI')
            ? 'high'
            : rule.severity;

        findings.push({
          id: makeFindingId(slug, 'pyprescan', relPath, lineNumber, rule.ruleId, rule.message),
          slug,
          tool: 'pyprescan',
          severity: adjustedSeverity,
          file_path: relPath,
          line: lineNumber,
          rule_id: rule.ruleId,
          message: enrichedMsg,
          snippet: rawLine.trim().slice(0, 220),
          triage_status: 'New',
          checklist: {
            authGate: false,
            capabilityCheck: false,
            nonceCheck: false,
            sanitization: false,
          },
          notes: '',
          updated_at: now,
        });
      }
    });
  }

  // Non-PHP / JS / React / Gutenberg scanning
  const nonPhpSummary = scanNonPhpFiles(slug, nonPhpFiles);
  for (const f of nonPhpSummary.findings) {
    findings.push(f);
    allCategories.add('JS_DOM');
    totalScore += f.severity === 'high' ? 12 : 6;
    ungatedFindingsCount++;
  }

  // Gutenberg block.json entry points
  for (const [relPath, content] of Object.entries(nonPhpFiles)) {
    if (VENDOR_PATH_RE.test(relPath)) continue;
    if (relPath.toLowerCase().endsWith('block.json')) {
      try {
        const parsed = JSON.parse(content);
        if (parsed?.name) {
          entryPoints.push({
            id: `ep-${relPath}-1-${parsed.name}`,
            kind: 'gutenberg_block',
            hookOrRoute: String(parsed.name),
            callback: parsed.render ? String(parsed.render) : 'client save()',
            file: relPath,
            line: 1,
            authStatus: 'unknown',
            nonceChecked: false,
            notes: `Gutenberg block apiVersion=${parsed.apiVersion || '?'}`,
          });
        }
      } catch {
        // Ignore malformed JSON
      }
    }
  }

  if (entryPoints.length > 0) {
    totalScore += Math.min(30, entryPoints.length * 4);
  }

  // Prioritize primary file by highest severity finding
  const highFinding = findings.find((f) => f.severity === 'high');
  if (highFinding) {
    primaryFile = highFinding.file_path;
    primaryLine = highFinding.line;
  } else if (!primaryFile) {
    primaryFile = Object.keys(phpFiles).find((p) => !VENDOR_PATH_RE.test(p)) || Object.keys(phpFiles)[0] || Object.keys(nonPhpFiles)[0] || `${slug}.php`;
  }

  const candidate: CandidatePlugin = {
    id: makeCandidateId('cand', `scan|${slug}`),
    slug,
    plugin_zip: pluginZipName,
    score: Math.max(0, Math.min(100, totalScore || (entryPoints.length > 0 ? 15 : 8))),
    categories: Array.from(allCategories).join(', ') || (nonPhpSummary.hasJs ? 'JS_STACK' : 'INFO'),
    high_priv_gate_present: anyHighPrivGate,
    entry_points: Array.from(entryPointLabels).slice(0, 12).join(', ') || 'none detected',
    high_threat_sinks: Array.from(htSinks).join(', ') || '-',
    sqli_sinks: Array.from(sqliSinks).join(', ') || '-',
    file: primaryFile,
    line: primaryLine,
    triage_status: 'New',
    version_audited: header.version,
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

  // Deduplicate findings on same file+line+ruleId
  const uniqueFindings: NormalizedFinding[] = [];
  const seenFindingIds = new Set<string>();
  for (const f of findings) {
    if (!seenFindingIds.has(f.id)) {
      seenFindingIds.add(f.id);
      uniqueFindings.push(f);
    }
  }

  // Build top audit leads
  const topRisks: string[] = [];
  const unauthEps = entryPoints.filter((e) => e.authStatus === 'unauthenticated' || e.authStatus === 'open_rest');
  if (unauthEps.length > 0) {
    topRisks.push(`${unauthEps.length} unauthenticated / open REST entry point(s) exposed`);
  }
  const highFindingsCount = uniqueFindings.filter((f) => f.severity === 'high').length;
  if (highFindingsCount > 0) {
    topRisks.push(`${highFindingsCount} high-severity sink(s) detected (${ungatedFindingsCount} without capability check in enclosing scope)`);
  }
  if (allFunctions.some((fn) => fn.isAdminOnlyWarning && fn.hasSuperglobal)) {
    topRisks.push('is_admin() used alongside superglobals without current_user_can()');
  }
  if (nonPhpSummary.hasReact || nonPhpSummary.hasGutenberg) {
    topRisks.push(`Modern JS/Block surface (${nonPhpSummary.jsFileCount} JS files, ${nonPhpSummary.findings.length} DOM sinks)`);
  }

  const analysis: PluginAnalysisResult = {
    slug,
    header,
    stats: {
      totalFiles: scannedPhpCount + nonPhpSummary.jsFileCount,
      phpFiles: scannedPhpCount,
      jsFiles: nonPhpSummary.jsFileCount,
      totalLines,
      functionCount: allFunctions.length,
      entryPointCount: entryPoints.length,
      unauthenticatedEntryPoints: unauthEps.length,
      gatedFindings: gatedFindingsCount,
      ungatedFindings: ungatedFindingsCount,
    },
    entryPoints: entryPoints.slice(0, 200),
    functions: allFunctions
      .map(({ bodyText: _ignored, ...rest }) => rest)
      .slice(0, 500),
    topRisks,
  };

  return { candidate, findings: uniqueFindings, analysis };
}

export function searchFilesMap(
  files: Record<string, string>,
  rawQuery: string,
  options?: { includeVendor?: boolean; caseSensitive?: boolean; maxMatches?: number }
): PluginSearchMatch[] {
  const q = rawQuery.trim();
  if (!q) return [];
  const includeVendor = Boolean(options?.includeVendor);
  const caseSensitive = Boolean(options?.caseSensitive);
  const maxMatches = options?.maxMatches ?? 150;
  const needle = caseSensitive ? q : q.toLowerCase();

  const matches: PluginSearchMatch[] = [];
  const sortedPaths = Object.keys(files).sort();

  for (const relPath of sortedPaths) {
    if (!includeVendor && VENDOR_PATH_RE.test(relPath)) continue;
    const lines = files[relPath].split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i];
      const hay = caseSensitive ? lineText : lineText.toLowerCase();
      const col = hay.indexOf(needle);
      if (col !== -1) {
        matches.push({
          file: relPath,
          line: i + 1,
          column: col + 1,
          preview: lineText.trim().slice(0, 200),
        });
        if (matches.length >= maxMatches) return matches;
      }
    }
  }
  return matches;
}
