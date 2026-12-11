import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { createServer as createViteServer } from 'vite';
import {
  analyzePluginCodebase,
  searchFilesMap,
} from './server/analyzer.ts';
import {
  extractWpOrgSlug,
  normalizeSlug,
  parseCandidatesJson,
  parsePhpcsJson,
  parsePhpStanJson,
  parsePsalmJson,
  parseSemgrepJson,
  parseTechScanCsv,
  scanPhpFilesForCandidates,
} from './server/parsers.ts';
import { getModularPythonPackageFiles } from './server/pythonPackage.ts';
import {
  listStagedLocalPlugins,
  loadPluginSourcesMap,
  readPluginSourceFile,
  savePluginSources,
} from './server/store.ts';
import { fetchWpOrgBatch, fetchWpOrgPluginInfo } from './server/wporgClient.ts';

const PORT = 3000;

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '30mb' }));

  // 1. Upload & scan a WordPress plugin .zip archive (Stage 1 PHP + Non-PHP extraction & prescan)
  app.post('/api/plugins/scan-zip', async (req, res) => {
    try {
      const { filename, base64 } = req.body || {};
      if (typeof filename !== 'string' || typeof base64 !== 'string' || !base64.length) {
        res.status(400).json({ error: 'filename and base64 archive payload are required' });
        return;
      }

      const buffer = Buffer.from(base64, 'base64');
      if (buffer.byteLength > 25 * 1024 * 1024) {
        res.status(413).json({ error: 'Plugin ZIP exceeds 25 MB limit' });
        return;
      }

      const zip = await JSZip.loadAsync(buffer);
      const slug = extractWpOrgSlug(filename);
      const phpFiles: Record<string, string> = {};
      const nonPhpFiles: Record<string, string> = {};
      const allSavedFiles: Record<string, string> = {};

      const fileEntries = Object.values(zip.files).filter((entry) => {
        if (entry.dir) return false;
        const norm = entry.name.replace(/\\/g, '/');
        return !norm.includes('..') && !path.isAbsolute(norm);
      });

      // Detect if all entries share a single top-level root folder (e.g. plugin-slug/ or plugin-1.2.3/)
      const topSegments = new Set<string>();
      for (const entry of fileEntries) {
        const parts = entry.name.replace(/\\/g, '/').split('/').filter(Boolean);
        if (parts.length > 1) {
          topSegments.add(parts[0]);
        } else {
          topSegments.add('');
        }
      }
      const singleCommonRoot =
        topSegments.size === 1 && !topSegments.has('') ? Array.from(topSegments)[0] : null;

      let fileCount = 0;
      for (const entry of fileEntries) {
        const normalizedName = entry.name.replace(/\\/g, '/');
        const parts = normalizedName.split('/').filter(Boolean);
        const rel =
          singleCommonRoot && parts.length > 1 && parts[0] === singleCommonRoot
            ? parts.slice(1).join('/')
            : parts.join('/');
        if (!rel) continue;

        const ext = path.extname(rel).toLowerCase();
        const isPhp = ['.php', '.inc', '.phtml'].includes(ext);
        const isNonPhpScannable = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.json'].includes(ext);
        if (!isPhp && !isNonPhpScannable && !['.txt', '.md'].includes(ext)) {
          continue;
        }
        if (fileCount >= 450) break;
        const text = await entry.async('string');
        if (text.length > 512 * 1024) continue;
        allSavedFiles[rel] = text;
        if (isPhp) {
          phpFiles[rel] = text;
        } else if (isNonPhpScannable) {
          nonPhpFiles[rel] = text;
        }
        fileCount++;
      }

      if (Object.keys(phpFiles).length === 0 && Object.keys(nonPhpFiles).length === 0) {
        res.status(400).json({ error: 'No PHP or JS/JSON source files found inside uploaded ZIP archive' });
        return;
      }

      const savedPaths = await savePluginSources(slug, allSavedFiles);
      const { candidate, findings, analysis } = analyzePluginCodebase(slug, filename, phpFiles, nonPhpFiles);
      const wpMeta = await fetchWpOrgPluginInfo(slug);

      res.json({
        slug,
        filesIndexed: savedPaths.length,
        savedPaths,
        findingsCount: findings.length,
        candidate,
        findings,
        analysis,
        wporg: wpMeta,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to unpack and scan ZIP archive' });
    }
  });

  // 2. Upload individual PHP/JS files directly for quick review
  app.post('/api/plugins/upload-php', async (req, res) => {
    try {
      const { slug: rawSlug, files } = req.body || {};
      if (typeof rawSlug !== 'string' || !Array.isArray(files) || files.length === 0) {
        res.status(400).json({ error: 'slug and non-empty files array are required' });
        return;
      }
      const slug = normalizeSlug(rawSlug);
      const phpFiles: Record<string, string> = {};
      const nonPhpFiles: Record<string, string> = {};
      const allFiles: Record<string, string> = {};
      for (const item of files.slice(0, 250)) {
        if (typeof item?.path === 'string' && typeof item?.content === 'string') {
          const clean = item.path.replace(/\\/g, '/').replace(/^\/+/, '');
          if (clean && !clean.includes('..')) {
            const clipped = item.content.slice(0, 512 * 1024);
            allFiles[clean] = clipped;
            if (/\.(?:js|jsx|ts|tsx|mjs|json)$/i.test(clean)) {
              nonPhpFiles[clean] = clipped;
            } else {
              phpFiles[clean] = clipped;
            }
          }
        }
      }
      if (Object.keys(allFiles).length === 0) {
        res.status(400).json({ error: 'No valid PHP or JS source files provided' });
        return;
      }

      const savedPaths = await savePluginSources(slug, allFiles);
      const { candidate, findings, analysis } = analyzePluginCodebase(slug, `${slug}.zip`, phpFiles, nonPhpFiles);

      res.json({
        slug,
        filesIndexed: savedPaths.length,
        savedPaths,
        findingsCount: findings.length,
        candidate,
        findings,
        analysis,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to upload PHP files' });
    }
  });

  // 2b. Discover and scan plugins already staged in .workbench_data/sources/
  app.get('/api/sources/local-plugins', async (_req, res) => {
    try {
      const plugins = await listStagedLocalPlugins();
      res.json({ plugins });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to list staged plugins' });
    }
  });

  app.post('/api/plugins/scan-local', async (req, res) => {
    try {
      const { slug: rawSlug, fetchWpOrg } = req.body || {};
      if (typeof rawSlug !== 'string' || !rawSlug.trim()) {
        res.status(400).json({ error: 'slug is required' });
        return;
      }
      const loaded = await loadPluginSourcesMap(rawSlug);
      if (!loaded) {
        res.status(404).json({ error: 'Plugin source directory not found on disk' });
        return;
      }
      const { candidate, findings, analysis } = analyzePluginCodebase(
        loaded.slug,
        `${loaded.slug}.zip`,
        loaded.phpFiles,
        loaded.nonPhpFiles
      );
      const wporg = fetchWpOrg ? await fetchWpOrgPluginInfo(loaded.slug) : null;

      res.json({
        slug: loaded.slug,
        filesIndexed: loaded.savedPaths.length,
        savedPaths: loaded.savedPaths,
        findingsCount: findings.length,
        candidate,
        findings,
        analysis,
        wporg,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to scan local plugin directory' });
    }
  });

  // 2c. Deep attack-surface profiler for an indexed plugin
  app.get('/api/plugins/:slug/analyze', async (req, res) => {
    try {
      const loaded = await loadPluginSourcesMap(req.params.slug);
      if (!loaded) {
        res.status(404).json({ error: 'Plugin source files not indexed on disk' });
        return;
      }
      const { analysis } = analyzePluginCodebase(
        loaded.slug,
        `${loaded.slug}.zip`,
        loaded.phpFiles,
        loaded.nonPhpFiles
      );
      res.json({ analysis, savedPaths: loaded.savedPaths });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to analyze plugin attack surface' });
    }
  });

  // 2d. Cross-file code search for an indexed plugin
  app.get('/api/sources/:slug/search', async (req, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const includeVendor = req.query.includeVendor === 'true';
      const caseSensitive = req.query.caseSensitive === 'true';
      if (!q.trim()) {
        res.json({ slug: normalizeSlug(req.params.slug), query: q, matches: [] });
        return;
      }
      const loaded = await loadPluginSourcesMap(req.params.slug);
      if (!loaded) {
        res.status(404).json({ error: 'Plugin source files not indexed on disk' });
        return;
      }
      const matches = searchFilesMap(loaded.allFiles, q, { includeVendor, caseSensitive });
      res.json({ slug: loaded.slug, query: q, matches });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Search failed' });
    }
  });

  // 3. Parse structured JSON/CSV reports (candidates.json, plugin_tech_scan.csv, PHPStan, Psalm, PHPCS, Semgrep)
  app.post('/api/reports/import', async (req, res) => {
    try {
      const { tool, slug: rawSlug, content } = req.body || {};
      if (typeof tool !== 'string' || typeof content !== 'string') {
        res.status(400).json({ error: 'tool and JSON/CSV content are required' });
        return;
      }

      if (tool === 'candidates') {
        const parsed = parseCandidatesJson(content);
        res.json({
          tool,
          importedCandidates: parsed.candidates.length,
          importedFindings: parsed.findings.length,
          candidates: parsed.candidates,
          findings: parsed.findings,
        });
        return;
      }

      if (tool === 'tech_csv') {
        const techRows = parseTechScanCsv(content);
        res.json({
          tool,
          importedCandidates: techRows.length,
          importedFindings: 0,
          candidates: techRows,
          findings: [],
        });
        return;
      }

      const slug = normalizeSlug(typeof rawSlug === 'string' && rawSlug.trim() ? rawSlug : 'uploaded-plugin');
      let findings = [];
      if (tool === 'phpstan') {
        findings = parsePhpStanJson(slug, content);
      } else if (tool === 'psalm') {
        findings = parsePsalmJson(slug, content);
      } else if (tool === 'phpcs') {
        findings = parsePhpcsJson(slug, content);
      } else if (tool === 'semgrep') {
        findings = parseSemgrepJson(slug, content);
      } else {
        res.status(400).json({ error: `Unsupported report tool: ${tool}` });
        return;
      }

      res.json({
        slug,
        tool,
        importedCandidates: 0,
        importedFindings: findings.length,
        candidates: [],
        findings,
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to parse report payload' });
    }
  });

  // 4. Real WordPress.org Plugin API lookups (single & batch with concurrency + backoff)
  app.get('/api/wporg/:slug', async (req, res) => {
    try {
      const meta = await fetchWpOrgPluginInfo(req.params.slug);
      res.json({ meta });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'WordPress.org lookup failed' });
    }
  });

  app.post('/api/wporg/batch', async (req, res) => {
    try {
      const { slugs } = req.body || {};
      const targetSlugs: string[] = Array.isArray(slugs)
        ? slugs.filter((s): s is string => typeof s === 'string').slice(0, 60)
        : [];

      if (targetSlugs.length === 0) {
        res.json({ checked: 0, results: [] });
        return;
      }

      const results = await fetchWpOrgBatch(targetSlugs);
      res.json({
        checked: results.length,
        results,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Batch WP.org check failed' });
    }
  });

  // 5. Source file reader for Split-Pane Code Viewer
  app.get('/api/sources/:slug/file', async (req, res) => {
    try {
      const slug = req.params.slug;
      const relPath = typeof req.query.path === 'string' ? req.query.path : '';
      if (!relPath) {
        res.status(400).json({ error: 'path query parameter is required' });
        return;
      }
      const content = await readPluginSourceFile(slug, relPath);
      if (content === null) {
        res.status(404).json({ error: 'Source file not found in workspace' });
        return;
      }
      res.json({ slug: normalizeSlug(slug), path: relPath, content });
    } catch (err: any) {
      res.status(403).json({ error: err?.message || 'Access denied' });
    }
  });

  // 9. Refactored Python Desktop Package API & ZIP download
  app.get('/api/python-package/files', (_req, res) => {
    res.json({ files: getModularPythonPackageFiles() });
  });

  app.get('/api/python-package/download', async (_req, res) => {
    try {
      const zip = new JSZip();
      for (const file of getModularPythonPackageFiles()) {
        zip.file(file.path, file.content);
      }
      const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="wp_audit_workbench_v2.zip"');
      res.send(buf);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to bundle Python package' });
    }
  });

  // 10. Original uploaded script viewer (read-only reference)
  app.get('/api/legacy-script', async (_req, res) => {
    try {
      const p = path.resolve(process.cwd(), 'public', 'assets', 'aistudio', 'code__1__ab501d8b.py');
      const content = await fs.readFile(p, 'utf-8');
      res.json({ content });
    } catch {
      res.status(404).json({ error: 'Legacy script not found' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`WP Plugin Audit Workbench server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
