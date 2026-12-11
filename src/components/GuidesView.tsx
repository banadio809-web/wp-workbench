import React from 'react';

const STAGES = [
  {
    stage: 'Stage 1 — pyprescan.py + plugin_tech_scan.csv Join',
    tool: 'pyprescan.py + plugin_tech_scan.csv',
    summary:
      'Tag each candidates.json hit with has_js, has_react, has_gutenberg, js_file_count, and evidence, then classify every plugin into a primary stack bucket (REACT_GUTENBERG, REACT_ONLY, GUTENBERG_ONLY, CLASSIC_JS, or NO_JS_PHP_ONLY).',
    command: 'python pyprescan.py <zip_dir> --out <out_dir> --skip-excluded-vendors',
  },
  {
    stage: 'Stage 2 — PHP Static Inspection + Non-PHP Sinks',
    tool: 'PHPStan + Psalm Taint Analysis + Non-PHP Scanner',
    summary:
      'Run PHPStan (--error-format=json) and Psalm (--taint-analysis --output-format=json) on top candidates, while queuing non-PHP sink checks (scan_non_php_sinks) whenever has_js is True or js_file_count is elevated.',
    command: 'psalm.bat --taint-analysis --output-format=json (stdout -> psalm.json)',
  },
  {
    stage: 'Stage 3 — Stack-Targeted Review + PHPCS',
    tool: 'PHPCS (WordPress-Extra) + Manual Trace',
    summary:
      'Adapt manual verification to the plugin stack bucket: inspect Gutenberg block.json & render_callback, React/JS DOM & REST handlers, or pure PHP auth/capability & sink boundaries.',
    command: 'phpcs --standard=WordPress-Extra --report=json --extensions=php <plugin_dir>',
  },
];

const STACK_ROUTING = [
  {
    bucket: 'REACT_GUTENBERG / GUTENBERG_ONLY',
    filterMatch: 'HAS_GUTENBERG / REACT_GUTENBERG',
    focus:
      'Inspect block.json metadata, block edit/save attribute handling, dangerouslySetInnerHTML in JSX, and PHP render_callback escaping and capability checks.',
  },
  {
    bucket: 'REACT_ONLY / CLASSIC_JS',
    filterMatch: 'HAS_REACT / CLASSIC_JS',
    focus:
      'Audit DOM/HTML sinks (.innerHTML, document.write, dangerouslySetInnerHTML), postMessage origin checks, client-side route/nonce usage, and backing WordPress REST/AJAX handlers.',
  },
  {
    bucket: 'NO_JS_PHP_ONLY',
    filterMatch: 'NO_JS',
    focus:
      'Keep focus on PHP entry points (wp_ajax_nopriv, register_rest_route, admin_post, shortcodes), SQL/file/option/object sinks, and auth/capability boundaries.',
  },
];

const WORDFENCE_SCOPE = [
  {
    tier: 'High Threat Vulnerabilities',
    installs: '25+ Active Installs',
    examples: 'Unauthenticated RCE, Arbitrary File Upload, Arbitrary File Read/Delete, Unauthenticated Option Update / Privilege Escalation',
  },
  {
    tier: 'SQL Injection & Stored XSS',
    installs: '500+ Active Installs',
    examples: 'Authenticated/Unauthenticated SQLi, Stored XSS via Gutenberg block attributes, AJAX handlers, or shortcode attributes',
  },
  {
    tier: 'Standard Vulnerability Scope',
    installs: '50,000+ Active Installs',
    examples: 'Reflected XSS, CSRF on state-changing actions, IDOR, Open Redirect, Limited Arbitrary Read',
  },
];

const NON_PHP_GUARDRAILS = [
  {
    title: 'Exclude Bundled, Vendored, and Minified Noise',
    detail:
      'High js_file_count plugins often bundle node_modules, vendor assets, or .min.js / .bundle.js build outputs. Exclude vendored/compiled noise first so you audit real plugin source and exposed endpoints.',
  },
  {
    title: 'Verify Reachability & Privilege Boundary',
    detail:
      'A DOM sink or REST route in a client bundle is only actionable if an attacker can reach it at the allowed privilege level (unauthenticated or low-privilege per Wordfence Standard rules) and trigger a real impact.',
  },
  {
    title: 'Key Non-PHP Sink Rules (js_prescan)',
    detail:
      'DOM_DANGEROUS_SET_HTML, DOM_INNER_HTML, DOM_DOCUMENT_WRITE, POST_MESSAGE_LISTENER (missing event.origin validation), OPEN_REDIRECT_SINK, and LOCAL_STORAGE_SECRET.',
  },
];

export const GuidesView: React.FC = () => {
  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <div>
          <h2 className="text-base font-semibold">3-Stage Audit Pipeline &amp; Tech-Stack Workflow</h2>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Join <code className="font-mono">plugin_tech_scan.csv</code> right after <code className="font-mono">pyprescan.py</code> so secondary checks cover both PHP and Non-PHP layers.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {STAGES.map((s) => (
            <div
              key={s.stage}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3"
            >
              <div>
                <div className="text-xs font-mono text-slate-500 dark:text-slate-400">{s.tool}</div>
                <h3 className="mt-1 text-sm font-semibold">{s.stage}</h3>
                <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{s.summary}</p>
              </div>
              <div className="rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-700 dark:text-slate-300 break-all">
                {s.command}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="border-b border-slate-200 dark:border-slate-800 px-4 py-3">
          <h3 className="text-sm font-semibold">Stage 3 Stack-Targeted Review Playbooks</h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Filter candidates by Tech Stack in the Candidates tab to focus manual review and <code className="font-mono">phpcs</code> checks on the right attack surface.
          </p>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {STACK_ROUTING.map((row) => (
            <div key={row.bucket} className="px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                <span className="font-semibold text-blue-700 dark:text-blue-400">{row.bucket}</span>
                <span className="text-slate-500 dark:text-slate-400">Filter: {row.filterMatch}</span>
              </div>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{row.focus}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="border-b border-slate-200 dark:border-slate-800 px-4 py-3">
            <h3 className="text-sm font-semibold">Wordfence Active Install Scope &amp; Eligibility</h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Confirm active status and install thresholds via WordPress.org Plugin API 1.2 before deep tracing.
            </p>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {WORDFENCE_SCOPE.map((row) => (
              <div key={row.tier} className="px-4 py-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">{row.tier}</span>
                  <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{row.installs}</span>
                </div>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{row.examples}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="border-b border-slate-200 dark:border-slate-800 px-4 py-3">
            <h3 className="text-sm font-semibold">Practical Guardrails for Non-PHP Auditing</h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Keep signal-to-noise high across large JavaScript/React plugins.
            </p>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {NON_PHP_GUARDRAILS.map((g) => (
              <div key={g.title} className="px-4 py-3">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{g.title}</div>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{g.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};
