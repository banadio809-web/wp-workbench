export interface RuleRemediationGuide {
  title: string;
  cwe: string;
  verificationSteps: string[];
  remediation: string;
}

const RULE_GUIDES: Array<{ match: (ruleId: string) => boolean; guide: RuleRemediationGuide }> = [
  {
    match: (r) => r.includes('prepare_interpolation') || r.includes('sqli'),
    guide: {
      title: 'SQL Injection via Unprepared or Interpolated Query',
      cwe: 'CWE-89',
      verificationSteps: [
        'Trace every variable inside the SQL string back to request superglobals, REST params, shortcode attrs, or DB options.',
        'Check if $wpdb->prepare() uses %s / %d / %f placeholders for all values (never interpolate $var inside double quotes).',
        'For ORDER BY / column / table identifiers, verify strict allowlist validation (in_array($col, $allowed, true)).',
      ],
      remediation:
        'Use $wpdb->prepare("SELECT * FROM {$wpdb->prefix}items WHERE id = %d AND status = %s", absint($id), sanitize_text_field($status)) with explicit placeholders.',
    },
  },
  {
    match: (r) => r.includes('unserialize'),
    guide: {
      title: 'PHP Object Injection via Untrusted Deserialization',
      cwe: 'CWE-502',
      verificationSteps: [
        'Trace the argument passed to unserialize() / maybe_unserialize() to see if user input or post/option/cookie metadata can control it.',
        'Verify whether PHP serialized format can be injected by low-privilege or unauthenticated actors.',
      ],
      remediation:
        'Replace unserialize() / maybe_unserialize() with json_decode($raw, true), or pass ["allowed_classes" => false] if legacy serialized data is unavoidable.',
    },
  },
  {
    match: (r) => r.includes('code_exec') || r.includes('command_exec'),
    guide: {
      title: 'Remote Code or OS Command Execution Sink',
      cwe: 'CWE-94 / CWE-78',
      verificationSteps: [
        'Confirm whether any part of the evaluated string or shell command originates from request input, uploaded files, or stored settings.',
        'Check if escapeshellarg() / escapeshellcmd() and strict allowlists are enforced before execution.',
      ],
      remediation:
        'Eliminate eval() / create_function() and shell commands; use native PHP APIs or strict command/argument allowlists with escapeshellarg().',
    },
  },
  {
    match: (r) => r.includes('file.arbitrary_write') || r.includes('file.dynamic_include') || r.includes('file.arbitrary_delete_read'),
    guide: {
      title: 'Arbitrary File Write, Upload, Inclusion, or Deletion',
      cwe: 'CWE-22 / CWE-434 / CWE-98',
      verificationSteps: [
        'Verify capability check (current_user_can) and CSRF nonce before any file operation.',
        'Check for directory traversal (../), realpath() prefix enforcement, and wp_check_filetype_and_ext() for uploads.',
      ],
      remediation:
        'Use wp_handle_upload() with strict MIME/extension allowlists, basename() + realpath() containment checks inside wp_upload_dir(), and manage_options capability gates.',
    },
  },
  {
    match: (r) => r.includes('is_admin_misuse'),
    guide: {
      title: 'is_admin() Used Without Capability Enforcement',
      cwe: 'CWE-862',
      verificationSteps: [
        'Remember: is_admin() returns TRUE on wp-admin/admin-ajax.php and admin-post.php even for unauthenticated requests.',
        'Confirm whether current_user_can(...) is checked before any state change or data disclosure inside this handler.',
      ],
      remediation:
        'Never rely on is_admin() for authorization. Enforce current_user_can("manage_options") (or appropriate capability) plus check_ajax_referer() / check_admin_referer().',
    },
  },
  {
    match: (r) => r.includes('rest.open_permission'),
    guide: {
      title: 'REST API Route Missing Restrictive permission_callback',
      cwe: 'CWE-862',
      verificationSteps: [
        'Inspect the REST callback to determine whether it mutates options, posts, users, files, or exposes sensitive non-public data.',
        'Check if __return_true is intentional for a strictly public read endpoint or an accidental auth bypass.',
      ],
      remediation:
        'Provide a dedicated permission_callback checking current_user_can(...) for the minimum required WordPress capability instead of __return_true.',
    },
  },
  {
    match: (r) => r.includes('nopriv') || r.includes('option_update') || r.includes('session_switch'),
    guide: {
      title: 'Privilege Escalation / Unauthenticated Action Surface',
      cwe: 'CWE-269 / CWE-306',
      verificationSteps: [
        'Verify whether wp_ajax_nopriv_* or admin_post_nopriv_* exposes privileged mutations.',
        'If update_option() accepts a dynamic option name or modifies default_role / users_can_register, confirm strict allowlisting and administrator capability checks.',
      ],
      remediation:
        'Remove wp_ajax_nopriv_ for privileged actions, restrict update_option() to an explicit allowlist of plugin option keys, and enforce current_user_can() + nonce checks.',
    },
  },
  {
    match: (r) => r.includes('ssrf'),
    guide: {
      title: 'Server-Side Request Forgery (SSRF)',
      cwe: 'CWE-918',
      verificationSteps: [
        'Trace whether the target URL can be supplied or partially controlled by user input or low-privilege settings.',
        'Check if internal/link-local IP ranges (169.254.169.254, 127.0.0.1, 10.0.0.0/8) are blocked.',
      ],
      remediation:
        'Replace wp_remote_get/post() with wp_safe_remote_get/post() and enforce an explicit https:// scheme and domain allowlist.',
    },
  },
  {
    match: (r) => r.includes('xss') || r.includes('DOM_') || r.includes('JS_DYNAMIC_EVAL'),
    guide: {
      title: 'Cross-Site Scripting (PHP Output or Client DOM Sink)',
      cwe: 'CWE-79',
      verificationSteps: [
        'Check whether user input, shortcode attributes, block attributes, or stored options reach the echo/DOM sink unescaped.',
        'For postMessage listeners, verify strict event.origin === window.location.origin checks before using event.data.',
      ],
      remediation:
        'Escape PHP output at render time using esc_html(), esc_attr(), esc_url(), or wp_kses_post(). In React/JS, avoid dangerouslySetInnerHTML/innerHTML or sanitize via DOMPurify.',
    },
  },
  {
    match: (r) => r.includes('POST_MESSAGE'),
    guide: {
      title: 'Unvalidated window.postMessage Origin',
      cwe: 'CWE-346',
      verificationSteps: [
        'Verify if the message handler checks event.origin against an exact trusted origin before processing event.data.',
        'Check what actions event.data triggers (DOM updates, API requests, redirects).',
      ],
      remediation:
        'Validate if (event.origin !== expectedOrigin) return; at the top of the message listener before inspecting event.data.',
    },
  },
  {
    match: (r) => r.includes('OPEN_REDIRECT'),
    guide: {
      title: 'Client-Side Open Redirect Sink',
      cwe: 'CWE-601',
      verificationSteps: [
        'Check whether the target URL comes from query parameters, hash fragments, or postMessage data.',
      ],
      remediation:
        'Validate that redirect URLs are same-origin relative paths or match an explicit allowlist via new URL(target, window.location.origin).',
    },
  },
];

export function getRemediationGuide(ruleId: string): RuleRemediationGuide {
  for (const entry of RULE_GUIDES) {
    if (entry.match(ruleId)) return entry.guide;
  }
  return {
    title: 'Static Security Signal Verification',
    cwe: 'CWE-20',
    verificationSteps: [
      'Confirm whether untrusted input can reach this sink across entry points.',
      'Verify authentication, capability checks (current_user_can), nonce verification, and context-appropriate escaping.',
    ],
    remediation:
      'Enforce least-privilege capability checks, CSRF nonces on state changes, and WordPress sanitization/escaping helpers.',
  };
}
