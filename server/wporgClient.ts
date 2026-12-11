import type { WpOrgMetadata } from '../src/types.ts';

const VALID_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,120}$/i;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Fetches plugin metadata from WordPress.org Plugin Info API 1.2 with polite
 * exponential backoff on 429/5xx. Never marks transient network failures as
 * permanently "not_found" so callers do not poison their cache.
 */
export async function fetchWpOrgPluginInfo(slug: string): Promise<WpOrgMetadata> {
  const cleanSlug = slug.trim().toLowerCase();
  const now = new Date().toISOString();

  if (!VALID_SLUG_RE.test(cleanSlug)) {
    return {
      slug: cleanSlug,
      status: 'not_found',
      active_installs: null,
      fetched_at: now,
      error_message: 'Invalid plugin slug format',
    };
  }

  const url = `https://api.wordpress.org/plugins/info/1.2/?action=plugin_information&request[slug]=${encodeURIComponent(cleanSlug)}`;

  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const resp = await fetch(url, {
        headers: { 'User-Agent': 'WPAuditWorkbench/2.0' },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (resp.status === 429 || resp.status >= 500) {
        if (attempt < maxAttempts) {
          await sleep(400 * Math.pow(2, attempt - 1));
          continue;
        }
        return {
          slug: cleanSlug,
          status: 'transient_error',
          active_installs: null,
          fetched_at: now,
          error_message: `HTTP ${resp.status} from WordPress.org`,
        };
      }

      const rawText = await resp.text();
      let payload: any;
      try {
        payload = JSON.parse(rawText);
      } catch {
        return {
          slug: cleanSlug,
          status: 'transient_error',
          active_installs: null,
          fetched_at: now,
          error_message: 'Invalid JSON response from WordPress.org',
        };
      }

      if (payload && typeof payload === 'object') {
        if (payload.error === 'Plugin not found.' || payload.error === 'Plugin not found') {
          return {
            slug: cleanSlug,
            status: 'not_found',
            active_installs: null,
            fetched_at: now,
            error_message: 'Plugin not found on WordPress.org',
          };
        }

        if (payload.closed || payload.error === 'closed') {
          return {
            slug: cleanSlug,
            name: payload.name ? String(payload.name) : cleanSlug,
            status: 'closed',
            active_installs:
              typeof payload.active_installs === 'number' ? payload.active_installs : null,
            version: payload.version ? String(payload.version) : undefined,
            last_updated: payload.last_updated ? String(payload.last_updated) : undefined,
            tested: payload.tested ? String(payload.tested) : undefined,
            requires_php: payload.requires_php ? String(payload.requires_php) : undefined,
            fetched_at: now,
            error_message: payload.closed_date
              ? `Closed on ${String(payload.closed_date)}`
              : 'Plugin closed on WordPress.org',
          };
        }

        if ('active_installs' in payload || 'version' in payload) {
          return {
            slug: cleanSlug,
            name: payload.name ? String(payload.name) : cleanSlug,
            status: 'active',
            active_installs:
              typeof payload.active_installs === 'number'
                ? payload.active_installs
                : Number(payload.active_installs) || 0,
            version: payload.version ? String(payload.version) : undefined,
            last_updated: payload.last_updated ? String(payload.last_updated) : undefined,
            tested: payload.tested ? String(payload.tested) : undefined,
            requires_php: payload.requires_php ? String(payload.requires_php) : undefined,
            fetched_at: now,
          };
        }
      }

      return {
        slug: cleanSlug,
        status: 'not_found',
        active_installs: null,
        fetched_at: now,
        error_message: 'Plugin metadata unavailable',
      };
    } catch (err: any) {
      clearTimeout(timer);
      if (attempt < maxAttempts) {
        await sleep(350 * Math.pow(2, attempt - 1));
        continue;
      }
      return {
        slug: cleanSlug,
        status: 'transient_error',
        active_installs: null,
        fetched_at: now,
        error_message: err?.name === 'AbortError' ? 'Request timed out' : 'Network error',
      };
    }
  }

  return {
    slug: cleanSlug,
    status: 'transient_error',
    active_installs: null,
    fetched_at: now,
    error_message: 'Retries exhausted',
  };
}

/**
 * Concurrency-limited batch lookup (max 4 workers) with polite throttling.
 */
export async function fetchWpOrgBatch(slugs: string[]): Promise<WpOrgMetadata[]> {
  const unique = Array.from(new Set(slugs.map((s) => s.trim().toLowerCase()).filter(Boolean)));
  const results: WpOrgMetadata[] = new Array(unique.length);
  let cursor = 0;
  const concurrency = Math.min(4, Math.max(1, unique.length));

  async function worker(): Promise<void> {
    while (cursor < unique.length) {
      const idx = cursor++;
      results[idx] = await fetchWpOrgPluginInfo(unique[idx]);
      await sleep(120);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return results;
}
