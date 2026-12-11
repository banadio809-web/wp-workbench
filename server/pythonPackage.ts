export interface PythonPackageFile {
  path: string;
  content: string;
}

export function getModularPythonPackageFiles(): PythonPackageFile[] {
  return [
    {
      path: 'pyproject.toml',
      content: `[build-system]
requires = ["setuptools>=68.0"]
build-backend = "setuptools.build_meta"

[project]
name = "wp-audit-workbench"
version = "2.0.0"
description = "Modular WordPress plugin static analysis & triage workbench"
readme = "README.md"
requires-python = ">=3.10"
dependencies = []

[project.optional-dependencies]
modern-ui = ["sv-ttk>=2.6.0"]
packaging = ["pyinstaller>=6.0"]

[project.scripts]
wp-audit-workbench = "wp_audit_workbench.main:main"
`,
    },
    {
      path: 'README.md',
      content: `# WP Audit Workbench (Modular Desktop Package)

Refactored modular desktop package evolving the single-file launcher into a structured auditing workbench.

## Included Upgrades & Bug Fixes
1. **Direct Subprocess Execution (No PowerShell Wrappers)**: Executes \`phpstan.bat\` and \`psalm.bat\` directly via \`subprocess.Popen\` with stdout written safely to JSON report files, avoiding single-quote path breakage.
2. **Windows Process-Tree Termination**: Uses \`taskkill /F /T /PID\` on Windows so child \`php.exe\` workers never linger as zombie processes.
3. **Resilient WP.org Cache**: Transient \`TimeoutError\` / \`URLError\` / HTTP 429/5xx failures are never cached as \`None\`. Stores \`version\`, \`last_updated\`, \`tested\`, \`requires_php\`, and \`closed\` / \`delisted\` status.
4. **Thread-Safe UI Queue**: Background workers push events through \`queue.Queue\` drained via \`root.after(...)\` on the main Tkinter thread.
5. **SQLite Workspace (\`workspace.db\`) & Persistent \`settings.json\`**: Tracks plugins, normalized JSON findings (PHPStan, Psalm + \`--taint-analysis\`, PHPCS, Semgrep), triage statuses, checklists, and researcher notes.
6. **Split-Pane Audit Workbench**: Click any finding to open the flagged \`.php\` file directly at the highlighted line with triage notes.

## Running Locally
\`\`\`bash
python -m wp_audit_workbench.main
\`\`\`

## Building Standalone Windows Executable
\`\`\`bash
pip install pyinstaller
pyinstaller --noconsole --name WPAuditWorkbench -m wp_audit_workbench/main.py
\`\`\`
`,
    },
    {
      path: 'wp_audit_workbench/__init__.py',
      content: `"""Modular WordPress Plugin Audit Workbench."""

__version__ = "2.0.0"
`,
    },
    {
      path: 'wp_audit_workbench/main.py',
      content: `#!/usr/bin/env python3
"""Entry point & logging setup for WP Audit Workbench."""

import logging
import sys
from pathlib import Path

from wp_audit_workbench.config import ConfigManager
from wp_audit_workbench.storage.db import WorkspaceDB
from wp_audit_workbench.ui.app import WPAuditWorkbenchApp


def configure_logging(log_dir: Path) -> None:
    log_dir.mkdir(parents=True, exist_ok=True)
    log_file = log_dir / "workbench.log"
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        handlers=[
            logging.FileHandler(log_file, encoding="utf-8"),
            logging.StreamHandler(sys.stdout),
        ],
    )


def main() -> None:
    config_mgr = ConfigManager()
    settings = config_mgr.load()
    out_dir = Path(settings.out_dir)
    configure_logging(out_dir / "logs")

    db_path = out_dir / "workspace.db"
    db = WorkspaceDB(db_path)
    db.init_schema()

    app = WPAuditWorkbenchApp(config_mgr=config_mgr, db=db)
    app.mainloop()


if __name__ == "__main__":
    main()
`,
    },
    {
      path: 'wp_audit_workbench/config.py',
      content: `"""Persistent configuration loader/saver (settings.json)."""

import json
import os
from dataclasses import asdict, dataclass
from pathlib import Path


def default_config_path() -> Path:
    appdata = os.environ.get("APPDATA")
    if appdata:
        return Path(appdata) / "WPAuditWorkbench" / "settings.json"
    return Path.home() / ".config" / "wp_audit_workbench" / "settings.json"


@dataclass
class WorkbenchConfig:
    tools_dir: str = r"C:\\Users\\ACER\\Desktop\\phptools"
    prescan_script: str = r"C:\\Users\\ACER\\Desktop\\phptools\\pyprescan.py"
    tech_csv_path: str = r"C:\\Users\\ACER\\Desktop\\phptools\\plugin_tech_scan.csv"
    zip_dir: str = r"C:\\Users\\ACER\\Downloads\\plugins"
    out_dir: str = r"C:\\Users\\ACER\\Desktop\\wp_scan_out"
    target_plugin: str = r"C:\\Users\\ACER\\Desktop\\wp_scan_out\\extracted"
    skip_excluded: bool = True
    prefer_no_admin: bool = True
    top_n: int = 15
    phpstan_level: str = "5"
    phpcs_standard: str = "WordPress-Extra"
    psalm_taint_analysis: bool = True
    semgrep_rules: str = ""
    window_geometry: str = "1360x880"


class ConfigManager:
    def __init__(self, path: Path | None = None) -> None:
        self.path = path or default_config_path()

    def load(self) -> WorkbenchConfig:
        if not self.path.is_file():
            return WorkbenchConfig()
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            defaults = asdict(WorkbenchConfig())
            merged = {k: raw.get(k, v) for k, v in defaults.items()}
            return WorkbenchConfig(**merged)
        except Exception:
            return WorkbenchConfig()

    def save(self, config: WorkbenchConfig) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(asdict(config), indent=2), encoding="utf-8")
`,
    },
    {
      path: 'wp_audit_workbench/storage/__init__.py',
      content: `"""SQLite storage layer."""
`,
    },
    {
      path: 'wp_audit_workbench/storage/db.py',
      content: `"""SQLite workspace storage (plugins, scan_hits, findings, triage_notes)."""

import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class WorkspaceDB:
    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        return conn

    def init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS plugins (
                    slug TEXT PRIMARY KEY,
                    plugin_zip TEXT,
                    wporg_status TEXT,
                    active_installs INTEGER,
                    version TEXT,
                    last_updated TEXT,
                    tested TEXT,
                    requires_php TEXT,
                    last_audited_version TEXT,
                    wporg_checked_at TEXT,
                    has_js INTEGER DEFAULT 0,
                    has_react INTEGER DEFAULT 0,
                    has_gutenberg INTEGER DEFAULT 0,
                    js_file_count INTEGER DEFAULT 0,
                    js_sink_count INTEGER DEFAULT 0,
                    tech_evidence TEXT DEFAULT ''
                );

                CREATE TABLE IF NOT EXISTS scan_hits (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    slug TEXT NOT NULL,
                    plugin_zip TEXT,
                    score INTEGER DEFAULT 0,
                    categories TEXT DEFAULT '',
                    high_priv_gate_present INTEGER DEFAULT 0,
                    entry_points TEXT DEFAULT '',
                    high_threat_sinks TEXT DEFAULT '',
                    sqli_sinks TEXT DEFAULT '',
                    file_path TEXT DEFAULT '',
                    line_num INTEGER DEFAULT 1,
                    triage_status TEXT DEFAULT 'New',
                    UNIQUE(slug, file_path, line_num, categories)
                );

                CREATE TABLE IF NOT EXISTS findings (
                    id TEXT PRIMARY KEY,
                    slug TEXT NOT NULL,
                    tool TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    file_path TEXT NOT NULL,
                    line INTEGER NOT NULL,
                    rule_id TEXT NOT NULL,
                    message TEXT NOT NULL,
                    snippet TEXT DEFAULT '',
                    triage_status TEXT DEFAULT 'New',
                    auth_gate_checked INTEGER DEFAULT 0,
                    capability_checked INTEGER DEFAULT 0,
                    nonce_checked INTEGER DEFAULT 0,
                    sanitization_checked INTEGER DEFAULT 0,
                    notes TEXT DEFAULT '',
                    updated_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_findings_slug ON findings(slug);
                CREATE INDEX IF NOT EXISTS idx_findings_tool ON findings(tool);
                CREATE INDEX IF NOT EXISTS idx_hits_slug ON scan_hits(slug);
                """
            )

    def upsert_wporg_metadata(self, meta: dict[str, Any]) -> None:
        if meta.get("status") == "transient_error":
            return  # Never poison cache on transient network errors
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO plugins (slug, wporg_status, active_installs, version, last_updated, tested, requires_php, wporg_checked_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(slug) DO UPDATE SET
                    wporg_status = excluded.wporg_status,
                    active_installs = excluded.active_installs,
                    version = excluded.version,
                    last_updated = excluded.last_updated,
                    tested = excluded.tested,
                    requires_php = excluded.requires_php,
                    wporg_checked_at = excluded.wporg_checked_at
                """,
                (
                    meta["slug"],
                    meta.get("status", "not_found"),
                    meta.get("active_installs"),
                    meta.get("version"),
                    meta.get("last_updated"),
                    meta.get("tested"),
                    meta.get("requires_php"),
                    meta.get("fetched_at") or _utc_now(),
                ),
            )

    def get_wporg_cache(self) -> dict[str, dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM plugins WHERE wporg_status IS NOT NULL").fetchall()
            return {row["slug"]: dict(row) for row in rows}

    def upsert_scan_hits(self, rows: list[dict[str, Any]]) -> None:
        with self._connect() as conn:
            for r in rows:
                zname = str(r.get("plugin_zip", ""))
                slug = Path(zname).stem.lower() if zname else str(r.get("slug", "")).lower()
                if not slug:
                    continue
                conn.execute(
                    "INSERT OR IGNORE INTO plugins (slug, plugin_zip) VALUES (?, ?)",
                    (slug, zname),
                )
                conn.execute(
                    """
                    INSERT INTO scan_hits (
                        slug, plugin_zip, score, categories, high_priv_gate_present,
                        entry_points, high_threat_sinks, sqli_sinks, file_path, line_num
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(slug, file_path, line_num, categories) DO UPDATE SET
                        score = excluded.score,
                        high_priv_gate_present = excluded.high_priv_gate_present,
                        entry_points = excluded.entry_points,
                        high_threat_sinks = excluded.high_threat_sinks,
                        sqli_sinks = excluded.sqli_sinks
                    """,
                    (
                        slug,
                        zname,
                        int(r.get("score", 0)),
                        str(r.get("categories", "")),
                        1 if r.get("high_priv_gate_present") else 0,
                        str(r.get("entry_points", "")),
                        str(r.get("high_threat_sinks", "")),
                        str(r.get("sqli_sinks", "")),
                        str(r.get("file", "")),
                        int(r.get("line", 1) or 1),
                    ),
                )

    def upsert_tech_metadata(self, rows: list[dict[str, Any]]) -> None:
        with self._connect() as conn:
            for r in rows:
                conn.execute(
                    """
                    INSERT INTO plugins (
                        slug, plugin_zip, has_js, has_react, has_gutenberg,
                        js_file_count, js_sink_count, tech_evidence
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(slug) DO UPDATE SET
                        plugin_zip = COALESCE(excluded.plugin_zip, plugins.plugin_zip),
                        has_js = excluded.has_js,
                        has_react = excluded.has_react,
                        has_gutenberg = excluded.has_gutenberg,
                        js_file_count = excluded.js_file_count,
                        js_sink_count = MAX(plugins.js_sink_count, excluded.js_sink_count),
                        tech_evidence = excluded.tech_evidence
                    """,
                    (
                        r["slug"],
                        r.get("plugin_zip", ""),
                        1 if r.get("has_js") else 0,
                        1 if r.get("has_react") else 0,
                        1 if r.get("has_gutenberg") else 0,
                        int(r.get("js_file_count") or 0),
                        int(r.get("js_sink_count") or 0),
                        str(r.get("tech_evidence") or ""),
                    ),
                )

    def list_candidates(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT h.*, p.wporg_status, p.active_installs, p.version, p.last_updated,
                       p.has_js, p.has_react, p.has_gutenberg, p.js_file_count, p.js_sink_count, p.tech_evidence,
                       (SELECT COUNT(*) FROM findings f WHERE f.slug = h.slug AND f.tool = 'phpstan') AS phpstan_count,
                       (SELECT COUNT(*) FROM findings f WHERE f.slug = h.slug AND f.tool = 'psalm') AS psalm_count,
                       (SELECT COUNT(*) FROM findings f WHERE f.slug = h.slug AND f.tool = 'phpcs') AS phpcs_count,
                       (SELECT COUNT(*) FROM findings f WHERE f.slug = h.slug AND f.tool = 'semgrep') AS semgrep_count,
                       (SELECT COUNT(*) FROM findings f WHERE f.slug = h.slug AND f.tool = 'js_prescan') AS js_finding_count
                FROM scan_hits h
                LEFT JOIN plugins p ON p.slug = h.slug
                ORDER BY h.score DESC
                """
            ).fetchall()
            return [dict(r) for r in rows]

    def upsert_findings(self, findings: list[dict[str, Any]]) -> None:
        now = _utc_now()
        with self._connect() as conn:
            for f in findings:
                conn.execute(
                    """
                    INSERT INTO findings (
                        id, slug, tool, severity, file_path, line, rule_id, message, snippet, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        severity = excluded.severity,
                        message = excluded.message,
                        snippet = excluded.snippet
                    """,
                    (
                        f["id"],
                        f["slug"],
                        f["tool"],
                        f["severity"],
                        f["file_path"],
                        int(f["line"]),
                        f["rule_id"],
                        f["message"],
                        f.get("snippet", ""),
                        now,
                    ),
                )

    def list_findings(self, slug: str | None = None, tool: str | None = None) -> list[dict[str, Any]]:
        query = "SELECT * FROM findings WHERE 1=1"
        params: list[Any] = []
        if slug:
            query += " AND slug = ?"
            params.append(slug.lower())
        if tool and tool != "ALL":
            query += " AND tool = ?"
            params.append(tool.lower())
        query += " ORDER BY CASE severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 WHEN 'low' THEN 2 ELSE 3 END, line ASC"
        with self._connect() as conn:
            return [dict(r) for r in conn.execute(query, params).fetchall()]

    def update_finding_triage(
        self,
        finding_id: str,
        triage_status: str,
        auth_gate_checked: bool,
        capability_checked: bool,
        nonce_checked: bool,
        sanitization_checked: bool,
        notes: str,
    ) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                UPDATE findings
                SET triage_status = ?,
                    auth_gate_checked = ?,
                    capability_checked = ?,
                    nonce_checked = ?,
                    sanitization_checked = ?,
                    notes = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (
                    triage_status,
                    int(auth_gate_checked),
                    int(capability_checked),
                    int(nonce_checked),
                    int(sanitization_checked),
                    notes,
                    _utc_now(),
                    finding_id,
                ),
            )

    def get_plugin_tech(self, slug: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT slug, plugin_zip, has_js, has_react, has_gutenberg, js_file_count, js_sink_count, tech_evidence FROM plugins WHERE slug = ?",
                (slug.lower(),),
            ).fetchone()
            return dict(row) if row else None

    def get_plugin_record(self, slug: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM plugins WHERE slug = ?", (slug.lower(),)).fetchone()
            return dict(row) if row else None

    def get_candidate_hits(self, slug: str) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM scan_hits WHERE slug = ? ORDER BY score DESC, line_num ASC",
                (slug.lower(),),
            ).fetchall()
            return [dict(r) for r in rows]
`,
    },
    {
      path: 'wp_audit_workbench/services/__init__.py',
      content: `"""Background services: WP.org API, subprocess runner, JSON report parsers."""
`,
    },
    {
      path: 'wp_audit_workbench/services/wporg_api.py',
      content: `"""Concurrent WordPress.org API client with rate-limiting & closed detection."""

import json
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from typing import Any, Callable


def fetch_plugin_metadata(slug: str, max_retries: int = 3) -> dict[str, Any]:
    clean_slug = slug.strip().lower()
    now = datetime.now(timezone.utc).isoformat()
    url = f"https://api.wordpress.org/plugins/info/1.2/?action=plugin_information&request[slug]={clean_slug}"

    for attempt in range(1, max_retries + 1):
        req = urllib.request.Request(url, headers={"User-Agent": "WPAuditWorkbench/2.0"})
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                payload = json.loads(resp.read().decode("utf-8", errors="ignore"))
                if isinstance(payload, dict):
                    if payload.get("error") in ("Plugin not found.", "Plugin not found"):
                        return {
                            "slug": clean_slug,
                            "status": "not_found",
                            "active_installs": None,
                            "fetched_at": now,
                        }
                    if payload.get("closed") or payload.get("error") == "closed":
                        return {
                            "slug": clean_slug,
                            "status": "closed",
                            "active_installs": payload.get("active_installs"),
                            "version": payload.get("version"),
                            "last_updated": payload.get("last_updated"),
                            "tested": payload.get("tested"),
                            "requires_php": payload.get("requires_php"),
                            "fetched_at": now,
                        }
                    if "active_installs" in payload or "version" in payload:
                        return {
                            "slug": clean_slug,
                            "status": "active",
                            "active_installs": int(payload.get("active_installs", 0)),
                            "version": payload.get("version"),
                            "last_updated": payload.get("last_updated"),
                            "tested": payload.get("tested"),
                            "requires_php": payload.get("requires_php"),
                            "fetched_at": now,
                        }
                return {"slug": clean_slug, "status": "not_found", "active_installs": None, "fetched_at": now}
        except urllib.error.HTTPError as exc:
            if exc.code in (429, 500, 502, 503, 504) and attempt < max_retries:
                time.sleep(0.5 * (2 ** (attempt - 1)))
                continue
            if exc.code == 404:
                return {"slug": clean_slug, "status": "not_found", "active_installs": None, "fetched_at": now}
            return {"slug": clean_slug, "status": "transient_error", "active_installs": None, "fetched_at": now}
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, ValueError):
            if attempt < max_retries:
                time.sleep(0.4 * (2 ** (attempt - 1)))
                continue
            return {"slug": clean_slug, "status": "transient_error", "active_installs": None, "fetched_at": now}

    return {"slug": clean_slug, "status": "transient_error", "active_installs": None, "fetched_at": now}


def fetch_batch_concurrent(
    slugs: list[str],
    stop_flag: Callable[[], bool],
    on_result: Callable[[dict[str, Any], int, int], None],
    max_workers: int = 4,
) -> None:
    total = len(slugs)
    completed = 0
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futures = {pool.submit(fetch_plugin_metadata, slug): slug for slug in slugs}
        for future in as_completed(futures):
            if stop_flag():
                break
            completed += 1
            res = future.result()
            on_result(res, completed, total)
            time.sleep(0.05)
`,
    },
    {
      path: 'wp_audit_workbench/services/parsers.py',
      content: `"""Structured JSON parsers for PHPStan, Psalm, PHPCS, and Semgrep."""

import hashlib
import json
from pathlib import Path
from typing import Any


def _finding_id(slug: str, tool: str, file_path: str, line: int, rule_id: str, msg: str) -> str:
    digest = hashlib.sha1(f"{slug}|{tool}|{file_path}|{line}|{rule_id}|{msg}".encode("utf-8")).hexdigest()[:12]
    return f"{tool}-{digest}"


def _rel_path(raw: str, slug: str) -> str:
    norm = raw.replace("\\\\", "/").lstrip("/")
    marker = f"/extracted/{slug}/"
    idx = norm.lower().find(marker.lower())
    if idx != -1:
        return norm[idx + len(marker):]
    return norm


def parse_phpstan_json(slug: str, json_path: Path) -> list[dict[str, Any]]:
    if not json_path.is_file():
        return []
    data = json.loads(json_path.read_text(encoding="utf-8", errors="ignore"))
    out: list[dict[str, Any]] = []
    for fpath, entry in (data.get("files") or {}).items():
        rel = _rel_path(fpath, slug)
        for msg in entry.get("messages") or []:
            line = int(msg.get("line") or 1)
            rule_id = str(msg.get("identifier") or "phpstan.error")
            text = str(msg.get("message") or "")
            out.append({
                "id": _finding_id(slug, "phpstan", rel, line, rule_id, text),
                "slug": slug,
                "tool": "phpstan",
                "severity": "high" if msg.get("ignorable") is False else "medium",
                "file_path": rel,
                "line": line,
                "rule_id": rule_id,
                "message": text,
                "snippet": "",
            })
    return out


def parse_psalm_json(slug: str, json_path: Path) -> list[dict[str, Any]]:
    if not json_path.is_file():
        return []
    data = json.loads(json_path.read_text(encoding="utf-8", errors="ignore"))
    if not isinstance(data, list):
        return []
    out: list[dict[str, Any]] = []
    for item in data:
        rel = _rel_path(str(item.get("file_path") or item.get("file_name") or ""), slug)
        line = int(item.get("line_from") or item.get("line") or 1)
        rule_id = str(item.get("type") or "psalm.issue")
        text = str(item.get("message") or "")
        sev = "high" if "taint" in rule_id.lower() or item.get("severity") == "error" else "medium"
        out.append({
            "id": _finding_id(slug, "psalm", rel, line, rule_id, text),
            "slug": slug,
            "tool": "psalm",
            "severity": sev,
            "file_path": rel,
            "line": line,
            "rule_id": rule_id,
            "message": text,
            "snippet": str(item.get("snippet") or ""),
        })
    return out


def parse_phpcs_json(slug: str, json_path: Path) -> list[dict[str, Any]]:
    if not json_path.is_file():
        return []
    data = json.loads(json_path.read_text(encoding="utf-8", errors="ignore"))
    out: list[dict[str, Any]] = []
    for fpath, entry in (data.get("files") or {}).items():
        rel = _rel_path(fpath, slug)
        for msg in entry.get("messages") or []:
            line = int(msg.get("line") or 1)
            rule_id = str(msg.get("source") or "WordPress.Code")
            text = str(msg.get("message") or "")
            sev = "high" if "Security" in rule_id or "PreparedSQL" in rule_id else ("medium" if msg.get("type") == "ERROR" else "low")
            out.append({
                "id": _finding_id(slug, "phpcs", rel, line, rule_id, text),
                "slug": slug,
                "tool": "phpcs",
                "severity": sev,
                "file_path": rel,
                "line": line,
                "rule_id": rule_id,
                "message": text,
                "snippet": "",
            })
    return out


def parse_semgrep_json(slug: str, json_path: Path) -> list[dict[str, Any]]:
    if not json_path.is_file():
        return []
    data = json.loads(json_path.read_text(encoding="utf-8", errors="ignore"))
    out: list[dict[str, Any]] = []
    for res in data.get("results") or []:
        rel = _rel_path(str(res.get("path") or ""), slug)
        line = int((res.get("start") or {}).get("line") or 1)
        rule_id = str(res.get("check_id") or "semgrep.wp")
        extra = res.get("extra") or {}
        text = str(extra.get("message") or "")
        raw_sev = str(extra.get("severity") or "").upper()
        sev = "high" if raw_sev == "ERROR" else ("medium" if raw_sev == "WARNING" else "low")
        out.append({
            "id": _finding_id(slug, "semgrep", rel, line, rule_id, text),
            "slug": slug,
            "tool": "semgrep",
            "severity": sev,
            "file_path": rel,
            "line": line,
            "rule_id": rule_id,
            "message": text,
            "snippet": str(extra.get("lines") or ""),
        })
    return out
`,
    },
    {
      path: 'wp_audit_workbench/services/runner.py',
      content: `"""Direct subprocess runner with Windows process-tree kill (no PowerShell wrappers)."""

import os
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Callable


@dataclass
class ScanJob:
    title: str
    cmd: list[str]
    cwd: str
    stdout_file: Path | None = None


class ProcessRunner:
    def __init__(self) -> None:
        self.proc: subprocess.Popen | None = None
        self.stop_requested = False

    def is_running(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def stop(self) -> None:
        self.stop_requested = True
        if not self.proc or self.proc.poll() is not None:
            return
        if sys.platform.startswith("win"):
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(self.proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=False,
            )
        else:
            self.proc.terminate()

    def run_jobs(
        self,
        jobs: list[ScanJob],
        on_log: Callable[[str], None],
        on_status: Callable[[str], None],
        on_complete: Callable[[], None],
    ) -> None:
        self.stop_requested = False
        try:
            for job in jobs:
                if self.stop_requested:
                    on_log("[!] Scan sequence stopped by user.\\n")
                    break
                on_status(f"Running: {job.title}")
                on_log(f"\\n=== {job.title} ===\\nCMD: {' '.join(job.cmd)}\\nCWD: {job.cwd}\\n")

                if job.stdout_file:
                    job.stdout_file.parent.mkdir(parents=True, exist_ok=True)
                    with open(job.stdout_file, "w", encoding="utf-8", errors="replace") as out_f:
                        self.proc = subprocess.Popen(
                            job.cmd,
                            cwd=job.cwd,
                            stdout=out_f,
                            stderr=subprocess.PIPE,
                            text=True,
                            encoding="utf-8",
                            errors="replace",
                        )
                        if self.proc.stderr:
                            for line in self.proc.stderr:
                                on_log(line)
                        rc = self.proc.wait()
                    on_log(f"[{job.title} finished with exit code {rc} -> {job.stdout_file}]\\n")
                else:
                    self.proc = subprocess.Popen(
                        job.cmd,
                        cwd=job.cwd,
                        stdout=subprocess.PIPE,
                        stderr=subprocess.STDOUT,
                        text=True,
                        encoding="utf-8",
                        errors="replace",
                    )
                    if self.proc.stdout:
                        for line in self.proc.stdout:
                            on_log(line)
                    rc = self.proc.wait()
                    on_log(f"[{job.title} finished with exit code {rc}]\\n")
        except Exception as exc:
            on_log(f"[Runner error: {exc}]\\n")
        finally:
            self.proc = None
            on_status("Ready")
            on_complete()


def build_static_jobs(
    targets: list[tuple[str, str]],
    tools_dir: str,
    reports_root: str,
    phpstan_level: str,
    psalm_taint: bool,
    semgrep_rules: str,
) -> list[ScanJob]:
    phpstan_bin = os.path.join(tools_dir, "vendor", "bin", "phpstan.bat" if sys.platform.startswith("win") else "phpstan")
    psalm_bin = os.path.join(tools_dir, "vendor", "bin", "psalm.bat" if sys.platform.startswith("win") else "psalm")
    jobs: list[ScanJob] = []

    for slug, plugin_dir in targets:
        rep_dir = Path(reports_root) / slug
        rep_dir.mkdir(parents=True, exist_ok=True)

        if os.path.isfile(phpstan_bin):
            jobs.append(
                ScanJob(
                    title=f"PHPStan ({slug})",
                    cmd=[phpstan_bin, "analyse", f"--level={phpstan_level}", "--no-progress", "--error-format=json", plugin_dir],
                    cwd=tools_dir,
                    stdout_file=rep_dir / "phpstan.json",
                )
            )
        if os.path.isfile(psalm_bin):
            psalm_cmd = [psalm_bin, "--no-cache", "--output-format=json"]
            if psalm_taint:
                psalm_cmd.append("--taint-analysis")
            psalm_cmd.append(plugin_dir)
            jobs.append(
                ScanJob(
                    title=f"Psalm ({slug})",
                    cmd=psalm_cmd,
                    cwd=tools_dir,
                    stdout_file=rep_dir / "psalm.json",
                )
            )
        if semgrep_rules.strip():
            jobs.append(
                ScanJob(
                    title=f"Semgrep ({slug})",
                    cmd=["semgrep", "--config", semgrep_rules.strip(), "--json", plugin_dir],
                    cwd=plugin_dir,
                    stdout_file=rep_dir / "semgrep.json",
                )
            )
    return jobs
`,
    },
    {
      path: 'wp_audit_workbench/services/non_php_scanner.py',
      content: `"""Non-PHP (JS / JSX / TS / TSX / React / Gutenberg) scanner & tech-stack CSV loader."""

import csv
import hashlib
import re
from pathlib import Path
from typing import Any

SKIP_DIRS = {"node_modules", "vendor", "vendors", ".git", "bower_components"}
MINIFIED_SUFFIXES = (".min.js", ".bundle.js", ".chunk.js", "-min.js")

JS_PATTERNS: dict[str, tuple[re.Pattern[str], str, str]] = {
    "DOM_DANGEROUS_SET_HTML": (
        re.compile(r"\\bdangerouslySetInnerHTML\\b"),
        "high",
        "React dangerouslySetInnerHTML usage detected. Verify sanitization.",
    ),
    "DOM_INNER_HTML": (
        re.compile(r"\\b(?:innerHTML|outerHTML|insertAdjacentHTML)\\s*="),
        "high",
        "Direct DOM HTML injection sink detected.",
    ),
    "DOM_DOCUMENT_WRITE": (
        re.compile(r"\\bdocument\\.write\\s*\\("),
        "high",
        "document.write() DOM sink detected.",
    ),
    "POST_MESSAGE_LISTENER": (
        re.compile(r"addEventListener\\s*\\(\\s*['\\\"]message['\\\"]"),
        "medium",
        "window.addEventListener('message') handler detected. Verify origin check.",
    ),
    "OPEN_REDIRECT_SINK": (
        re.compile(r"\\b(?:window\\.location|location)\\s*(?:\\.\\s*href\\s*=|\\.assign\\s*\\(|\\.replace\\s*\\()"),
        "medium",
        "Client-side redirect sink detected. Verify URL allowlist.",
    ),
    "LOCAL_STORAGE_SECRET": (
        re.compile(r"\\b(?:localStorage|sessionStorage)\\.(?:setItem|getItem)\\s*\\("),
        "low",
        "Browser storage read/write detected.",
    ),
}


def canonical_slug_from_zip(plugin_zip: str) -> str:
    stem = Path(plugin_zip.strip()).stem
    stripped = re.sub(r"\\.(?:v?\\d+(?:\\.\\d+)*(?:-[a-z0-9._-]+)?)$", "", stem, flags=re.IGNORECASE)
    return (stripped or stem).lower()


def stack_bucket(row: dict[str, Any] | None) -> str:
    if not row:
        return "NO_JS_PHP_ONLY"
    has_react = bool(row.get("has_react"))
    has_guten = bool(row.get("has_gutenberg"))
    has_js = bool(row.get("has_js"))
    if has_react and has_guten:
        return "REACT_GUTENBERG"
    if has_react:
        return "REACT_ONLY"
    if has_guten:
        return "GUTENBERG_ONLY"
    if has_js:
        return "CLASSIC_JS"
    return "NO_JS_PHP_ONLY"


def stack_label(row: dict[str, Any] | None) -> str:
    bucket = stack_bucket(row)
    return {
        "REACT_GUTENBERG": "REACT+GUTEN",
        "REACT_ONLY": "REACT",
        "GUTENBERG_ONLY": "GUTENBERG",
        "CLASSIC_JS": "JS",
        "NO_JS_PHP_ONLY": "PHP_ONLY",
    }[bucket]


def matches_tech_filter(row: dict[str, Any], mode: str) -> bool:
    mode = (mode or "ALL").strip().upper()
    if mode == "ALL":
        return True
    has_js = bool(row.get("has_js"))
    has_react = bool(row.get("has_react"))
    has_guten = bool(row.get("has_gutenberg"))
    if mode == "HAS_REACT":
        return has_react
    if mode == "HAS_GUTENBERG":
        return has_guten
    if mode == "REACT_GUTENBERG":
        return has_react and has_guten
    if mode == "CLASSIC_JS":
        return has_js and not has_react and not has_guten
    if mode == "NO_JS":
        return not has_js and not has_react and not has_guten
    return True


def stage3_review_guidance(row: dict[str, Any] | None) -> str:
    bucket = stack_bucket(row)
    if bucket in ("REACT_GUTENBERG", "GUTENBERG_ONLY"):
        return "Stage 3 (Gutenberg): Inspect block.json metadata, edit/save attribute handling, and PHP render_callback escaping/capability checks (+ phpcs)."
    if bucket in ("REACT_ONLY", "CLASSIC_JS"):
        return "Stage 3 (React/JS): Audit DOM/HTML sinks, postMessage origin validation, client route/nonce usage, and matching REST/AJAX handlers (+ phpcs)."
    return "Stage 3 (PHP Only): Focus on PHP entry points, SQL/file/option/object sinks, and auth/capability boundaries (+ phpcs)."


def load_tech_map(csv_path: Path) -> dict[str, dict[str, Any]]:
    tech_by_slug: dict[str, dict[str, Any]] = {}
    if not csv_path.is_file():
        return tech_by_slug
    with csv_path.open("r", encoding="utf-8", errors="ignore", newline="") as f:
        for row in csv.DictReader(f):
            zname = (row.get("plugin_zip") or "").strip()
            if not zname:
                continue
            slug = canonical_slug_from_zip(zname)
            try:
                js_cnt = int(float(row.get("js_file_count") or 0))
            except ValueError:
                js_cnt = 0
            tech_by_slug[slug] = {
                "slug": slug,
                "plugin_zip": zname,
                "has_js": str(row.get("has_js", "")).lower() == "true",
                "has_react": str(row.get("has_react", "")).lower() == "true",
                "has_gutenberg": str(row.get("has_gutenberg", "")).lower() == "true",
                "js_file_count": js_cnt,
                "js_sink_count": 0,
                "tech_evidence": (row.get("evidence") or "").strip(),
            }
    return tech_by_slug


def scan_non_php_directory(slug: str, plugin_dir: Path) -> dict[str, Any]:
    findings: list[dict[str, Any]] = []
    evidence: set[str] = set()
    js_file_count = 0
    has_react = False
    has_gutenberg = False
    if not plugin_dir.is_dir():
        return {
            "has_js": False,
            "has_react": False,
            "has_gutenberg": False,
            "js_file_count": 0,
            "findings": findings,
            "evidence": "",
        }

    for item in plugin_dir.rglob("*"):
        if not item.is_file():
            continue
        if any(part.lower() in SKIP_DIRS for part in item.parts):
            continue
        lower_name = item.name.lower()
        rel = str(item.relative_to(plugin_dir)).replace("\\\\", "/")
        lower_rel = rel.lower()

        if lower_name == "block.json":
            has_gutenberg = True
            evidence.add("block.json")
        if "gutenberg" in lower_rel or "/blocks/" in lower_rel:
            has_gutenberg = True
            evidence.add("gutenberg/blocks")
        if lower_name == "package.json":
            try:
                pkg = item.read_text(encoding="utf-8", errors="ignore")
                if "@wordpress/blocks" in pkg:
                    has_gutenberg = True
                    evidence.add("package.json:blocks")
                if "react" in pkg or "@wordpress/element" in pkg:
                    has_react = True
                    evidence.add("package.json:react/@wordpress")
            except OSError:
                pass

        if item.suffix.lower() not in (".js", ".jsx", ".ts", ".tsx", ".mjs"):
            continue
        js_file_count += 1
        try:
            text = item.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue

        if "registerBlockType" in text:
            has_gutenberg = True
            evidence.add("gutenberg/blocks")
        if "wp.element" in text or "React.createElement" in text or "dangerouslySetInnerHTML" in text:
            has_react = True
            evidence.add("react/wp-element")

        if lower_name.endswith(MINIFIED_SUFFIXES):
            continue

        for idx, line in enumerate(text.splitlines(), start=1):
            for rule_id, (pat, sev, msg) in JS_PATTERNS.items():
                if pat.search(line):
                    fid = hashlib.sha1(f"{slug}|js_prescan|{rel}|{idx}|{rule_id}".encode("utf-8")).hexdigest()[:12]
                    findings.append({
                        "id": f"js_prescan-{fid}",
                        "slug": slug,
                        "tool": "js_prescan",
                        "severity": sev,
                        "file_path": rel,
                        "line": idx,
                        "rule_id": rule_id,
                        "message": msg,
                        "snippet": line.strip()[:180],
                    })

    return {
        "has_js": js_file_count > 0,
        "has_react": has_react,
        "has_gutenberg": has_gutenberg,
        "js_file_count": js_file_count,
        "findings": findings,
        "evidence": "; ".join(sorted(evidence)),
    }


def scan_plugin_non_php(slug: str, plugin_dir: Path) -> list[dict[str, Any]]:
    return scan_non_php_directory(slug, plugin_dir)["findings"]


def run_non_php_workspace_scan(
    candidates: list[dict[str, Any]],
    extracted_dir: Path,
    tech_csv_path: Path,
    out_csv_path: Path,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    tech_map = load_tech_map(tech_csv_path)
    all_findings: list[dict[str, Any]] = []
    tech_updates: list[dict[str, Any]] = list(tech_map.values())
    leads_out: list[dict[str, Any]] = []

    seen_slugs: set[str] = set()
    for item in candidates:
        slug = str(item.get("slug") or "").lower()
        if not slug or slug in seen_slugs:
            continue
        seen_slugs.add(slug)
        plugin_dir = extracted_dir / slug
        scan_res = scan_non_php_directory(slug, plugin_dir)
        js_hits = scan_res["findings"]
        all_findings.extend(js_hits)

        trow = tech_map.get(
            slug,
            {
                "slug": slug,
                "plugin_zip": item.get("plugin_zip", ""),
                "has_js": scan_res["has_js"],
                "has_react": scan_res["has_react"],
                "has_gutenberg": scan_res["has_gutenberg"],
                "js_file_count": scan_res["js_file_count"],
                "tech_evidence": scan_res["evidence"],
            },
        )
        trow["js_sink_count"] = len(js_hits)
        if slug not in tech_map and (scan_res["has_js"] or js_hits):
            tech_updates.append(trow)

        if js_hits or trow.get("has_react") or trow.get("has_gutenberg") or trow.get("has_js"):
            leads_out.append({
                "plugin_zip": item.get("plugin_zip", f"{slug}.zip"),
                "php_score": item.get("score", 0),
                "categories": item.get("categories", ""),
                "stack": stack_bucket(trow),
                "has_js": trow.get("has_js", False),
                "has_react": trow.get("has_react", False),
                "has_gutenberg": trow.get("has_gutenberg", False),
                "js_file_count": trow.get("js_file_count", 0),
                "js_sink_count": len(js_hits),
                "js_sinks_sample": "; ".join(f"{h['rule_id']} ({h['file_path']}:{h['line']})" for h in js_hits[:8]),
            })

    out_csv_path.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = ["plugin_zip", "php_score", "categories", "stack", "has_js", "has_react", "has_gutenberg", "js_file_count", "js_sink_count", "js_sinks_sample"]
    with out_csv_path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(leads_out)

    return tech_updates, all_findings
`,
    },
    {
      path: 'wp_audit_workbench/ui/__init__.py',
      content: `"""Tkinter UI modules."""
`,
    },
    {
      path: 'wp_audit_workbench/ui/app.py',
      content: `"""Main Tkinter application window with thread-safe queue dispatcher."""

import json
import os
import queue
import re
import shutil
import threading
import tkinter as tk
import zipfile
from pathlib import Path
from tkinter import filedialog, messagebox, ttk

from wp_audit_workbench.config import ConfigManager, WorkbenchConfig
from wp_audit_workbench.services.non_php_scanner import load_tech_map, run_non_php_workspace_scan, scan_non_php_directory
from wp_audit_workbench.services.parsers import (
    parse_phpcs_json,
    parse_phpstan_json,
    parse_psalm_json,
    parse_semgrep_json,
)
from wp_audit_workbench.services.runner import ProcessRunner, ScanJob, build_static_jobs
from wp_audit_workbench.services.wporg_api import fetch_batch_concurrent
from wp_audit_workbench.storage.db import WorkspaceDB
from wp_audit_workbench.ui.candidates_tab import CandidatesTab
from wp_audit_workbench.ui.console_tab import ConsoleTab
from wp_audit_workbench.ui.folder_queue_tab import FolderQueueTab, FolderPluginEntry
from wp_audit_workbench.ui.workbench_tab import WorkbenchTab


class WPAuditWorkbenchApp(tk.Tk):
    def __init__(self, config_mgr: ConfigManager, db: WorkspaceDB) -> None:
        super().__init__()
        self.config_mgr = config_mgr
        self.cfg = config_mgr.load()
        self.db = db
        self.runner = ProcessRunner()
        self.ui_queue: queue.Queue = queue.Queue()
        self.wporg_stop_flag = False

        self.title("WP Plugin Audit Workbench")
        self.geometry(self.cfg.window_geometry or "1360x880")
        self.minsize(1100, 720)

        self.tools_dir_var = tk.StringVar(value=self.cfg.tools_dir)
        self.prescan_script_var = tk.StringVar(value=self.cfg.prescan_script)
        self.tech_csv_var = tk.StringVar(value=self.cfg.tech_csv_path)
        self.zip_dir_var = tk.StringVar(value=self.cfg.zip_dir)
        self.out_dir_var = tk.StringVar(value=self.cfg.out_dir)
        self.target_plugin_var = tk.StringVar(value=self.cfg.target_plugin)

        self.skip_excluded_var = tk.BooleanVar(value=self.cfg.skip_excluded)
        self.prefer_no_admin_var = tk.BooleanVar(value=self.cfg.prefer_no_admin)
        self.top_n_var = tk.StringVar(value=str(self.cfg.top_n))
        self.phpstan_level_var = tk.StringVar(value=self.cfg.phpstan_level)
        self.phpcs_standard_var = tk.StringVar(value=self.cfg.phpcs_standard)
        self.psalm_taint_var = tk.BooleanVar(value=self.cfg.psalm_taint_analysis)
        self.semgrep_rules_var = tk.StringVar(value=self.cfg.semgrep_rules)
        self.status_var = tk.StringVar(value="Ready")

        self._build_ui()
        self.protocol("WM_DELETE_WINDOW", self._on_close)
        self.after(60, self._drain_queue)
        self.reload_workspace()

    def _build_ui(self) -> None:
        root_pad = ttk.Frame(self, padding=10)
        root_pad.pack(fill=tk.BOTH, expand=True)

        paths_box = ttk.LabelFrame(root_pad, text="Paths & Tool Locations", padding=6)
        paths_box.pack(fill=tk.X, pady=(0, 6))
        paths_box.columnconfigure(1, weight=1)
        paths_box.columnconfigure(4, weight=1)
        self._add_path_cell(paths_box, 0, 0, "Plugin Zips:", self.zip_dir_var, True)
        self._add_path_cell(paths_box, 0, 3, "Scan Output:", self.out_dir_var, True)
        self._add_path_cell(paths_box, 1, 0, "PHP Tools:", self.tools_dir_var, True)
        self._add_path_cell(paths_box, 1, 3, "pyprescan.py:", self.prescan_script_var, False)
        self._add_path_cell(paths_box, 2, 0, "Tech CSV:", self.tech_csv_var, False)
        self._add_path_cell(paths_box, 2, 3, "Target Folder:", self.target_plugin_var, True)

        actions_box = ttk.LabelFrame(root_pad, text="Scan Orchestrator", padding=8)
        actions_box.pack(fill=tk.X, pady=(0, 8))

        row1 = ttk.Frame(actions_box)
        row1.pack(fill=tk.X, pady=(0, 6))
        ttk.Button(row1, text="1. Run pyprescan.py", command=self.run_prescan).pack(side=tk.LEFT, padx=(0, 6))
        ttk.Button(row1, text="2. Run PHPStan + Psalm (JSON)", command=self.run_static_top_n).pack(side=tk.LEFT, padx=(0, 6))
        ttk.Button(row1, text="3. Run phpcs (JSON)", command=self.run_phpcs_target).pack(side=tk.LEFT, padx=(0, 6))
        ttk.Button(row1, text="4. Scan Non-PHP (JS/React)", command=self.run_non_php_scan).pack(side=tk.LEFT, padx=(0, 6))
        ttk.Button(row1, text="Stop Process", command=self.stop_all).pack(side=tk.RIGHT)

        row2 = ttk.Frame(actions_box)
        row2.pack(fill=tk.X)
        ttk.Checkbutton(row2, text="Skip excluded vendors", variable=self.skip_excluded_var).pack(side=tk.LEFT, padx=(0, 8))
        ttk.Checkbutton(row2, text="Prefer no admin gate", variable=self.prefer_no_admin_var, command=lambda: self.candidates_tab.refresh()).pack(side=tk.LEFT, padx=(0, 8))
        ttk.Checkbutton(row2, text="Psalm taint analysis", variable=self.psalm_taint_var).pack(side=tk.LEFT, padx=(0, 10))
        ttk.Label(row2, text="Top N:").pack(side=tk.LEFT)
        ttk.Entry(row2, textvariable=self.top_n_var, width=5).pack(side=tk.LEFT, padx=(2, 8))
        ttk.Label(row2, text="PHPStan Level:").pack(side=tk.LEFT)
        ttk.Combobox(row2, textvariable=self.phpstan_level_var, values=["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "max"], width=5, state="readonly").pack(side=tk.LEFT, padx=(2, 8))
        ttk.Label(row2, text="phpcs Standard:").pack(side=tk.LEFT)
        ttk.Combobox(row2, textvariable=self.phpcs_standard_var, values=["WordPress", "WordPress-Core", "WordPress-Extra", "WordPress-Docs"], width=15).pack(side=tk.LEFT, padx=(2, 0))

        self.notebook = ttk.Notebook(root_pad)
        self.notebook.pack(fill=tk.BOTH, expand=True)

        self.folder_queue_tab = FolderQueueTab(
            self.notebook,
            initial_dir_var=self.zip_dir_var,
            on_prescan_selected=self.run_selected_prescan,
            on_static_selected=self.run_selected_static,
            on_non_php_selected=self.run_selected_non_php,
        )
        self.notebook.add(self.folder_queue_tab, text="Folder Scanner")

        self.candidates_tab = CandidatesTab(
            self.notebook,
            db=self.db,
            out_dir_var=self.out_dir_var,
            prefer_no_admin_var=self.prefer_no_admin_var,
            on_reload=self.reload_workspace,
            on_check_wporg=self.check_wporg_batch,
            on_inspect_slug=self.open_in_workbench,
        )
        self.notebook.add(self.candidates_tab, text="Candidates")

        self.workbench_tab = WorkbenchTab(
            self.notebook,
            db=self.db,
            out_dir_var=self.out_dir_var,
        )
        self.notebook.add(self.workbench_tab, text="Audit Workbench")

        self.console_tab = ConsoleTab(self.notebook, status_var=self.status_var, out_dir_var=self.out_dir_var)
        self.notebook.add(self.console_tab, text="Live Console")

    def _add_path_cell(self, parent: ttk.Frame, row: int, col: int, label: str, var: tk.StringVar, is_dir: bool) -> None:
        ttk.Label(parent, text=label, width=13).grid(row=row, column=col, sticky=tk.W, pady=2, padx=(4 if col > 0 else 0, 2))
        ttk.Entry(parent, textvariable=var).grid(row=row, column=col + 1, sticky=tk.EW, padx=2, pady=2)

        def browse() -> None:
            chosen = filedialog.askdirectory(initialdir=var.get() or "C:\\\\") if is_dir else filedialog.askopenfilename(initialdir=os.path.dirname(var.get()) or "C:\\\\")
            if chosen:
                formatted = chosen.replace("/", "\\\\") if os.name == "nt" else chosen
                var.set(formatted)
                if var is self.zip_dir_var:
                    self.folder_queue_tab.set_folder_and_scan(formatted)

        ttk.Button(parent, text="...", width=3, command=browse).grid(row=row, column=col + 2, pady=2, padx=(0, 4))

    def _drain_queue(self) -> None:
        while True:
            try:
                kind, payload = self.ui_queue.get_nowait()
            except queue.Empty:
                break
            if kind == "log":
                self.console_tab.append_log(payload)
            elif kind == "status":
                self.status_var.set(payload)
            elif kind == "wporg_result":
                self.db.upsert_wporg_metadata(payload)
            elif kind == "wporg_batch_tick":
                done, total = payload
                self.status_var.set(f"WP.org checked {done}/{total}")
                if done % 20 == 0 or done == total:
                    self.candidates_tab.refresh()
            elif kind == "non_php_done":
                tech_updates, js_findings = payload
                if tech_updates:
                    self.db.upsert_tech_metadata(tech_updates)
                if js_findings:
                    self.db.upsert_findings(js_findings)
                self.candidates_tab.refresh()
                self.workbench_tab.refresh_findings()
            elif kind == "reload":
                self.reload_workspace()
        self.after(60, self._drain_queue)

    def reload_workspace(self) -> None:
        out_dir = Path(self.out_dir_var.get().strip())
        cand_json = out_dir / "candidates.json"
        if cand_json.is_file():
            try:
                rows = json.loads(cand_json.read_text(encoding="utf-8"))
                if isinstance(rows, list):
                    self.db.upsert_scan_hits(rows)
            except Exception as exc:
                self.console_tab.append_log(f"[!] Failed loading candidates.json: {exc}\\n")

        tech_csv = Path(self.tech_csv_var.get().strip())
        if tech_csv.is_file():
            try:
                self.db.upsert_tech_metadata(list(load_tech_map(tech_csv).values()))
            except Exception as exc:
                self.console_tab.append_log(f"[!] Failed loading tech CSV: {exc}\\n")

        reports_root = out_dir / "static_reports"
        if reports_root.is_dir():
            for sub in reports_root.iterdir():
                if not sub.is_dir():
                    continue
                slug = sub.name.lower()
                findings = []
                findings.extend(parse_phpstan_json(slug, sub / "phpstan.json"))
                findings.extend(parse_psalm_json(slug, sub / "psalm.json"))
                findings.extend(parse_phpcs_json(slug, sub / "phpcs.json"))
                findings.extend(parse_semgrep_json(slug, sub / "semgrep.json"))
                if findings:
                    self.db.upsert_findings(findings)

        self.candidates_tab.refresh()
        self.workbench_tab.refresh_findings()

    def run_non_php_scan(self) -> None:
        out_dir = Path(self.out_dir_var.get().strip())
        tech_csv = Path(self.tech_csv_var.get().strip())
        candidates = self.db.list_candidates()
        if not candidates:
            messagebox.showinfo("No Candidates", "Load candidates.json first.")
            return
        self.status_var.set("Scanning JS/React/Gutenberg files...")

        def worker() -> None:
            tech_updates, js_findings = run_non_php_workspace_scan(
                candidates=candidates,
                extracted_dir=out_dir / "extracted",
                tech_csv_path=tech_csv,
                out_csv_path=out_dir / "non_php_leads.csv",
            )
            self.ui_queue.put(("log", f"[+] Non-PHP scan complete: {len(js_findings)} JS DOM/storage findings across {len(tech_updates)} tech entries.\\n"))
            self.ui_queue.put(("non_php_done", (tech_updates, js_findings)))
            self.ui_queue.put(("status", "Ready"))

        threading.Thread(target=worker, daemon=True).start()

    def open_in_workbench(self, slug: str) -> None:
        pdir = Path(self.out_dir_var.get().strip()) / "extracted" / slug
        if pdir.is_dir():
            self.target_plugin_var.set(str(pdir))
        self.workbench_tab.set_slug_filter(slug)
        self.notebook.select(self.workbench_tab)

    def run_prescan(self) -> None:
        if self.runner.is_running():
            messagebox.showinfo("Busy", "A scan process is already running.")
            return
        script = self.prescan_script_var.get().strip()
        zips = self.zip_dir_var.get().strip()
        out_dir = self.out_dir_var.get().strip()
        cmd = ["python", script, zips, "--out", out_dir]
        if self.skip_excluded_var.get():
            cmd.append("--skip-excluded-vendors")
        self._start_jobs([ScanJob("Stage 1: pyprescan.py", cmd, os.path.dirname(script) or ".")])

    def _slug_from_item(self, entry: FolderPluginEntry) -> str:
        name = Path(entry.path).stem if entry.kind == "zip" else Path(entry.path).name
        cleaned = re.sub(r"(\\.[0-9]+)+$", "", name.strip().lower())
        return cleaned or name.lower()

    def _ensure_extracted(self, entry: FolderPluginEntry, out_dir: Path) -> Path | None:
        if entry.kind == "dir":
            return Path(entry.path)
        slug = self._slug_from_item(entry)
        dest = out_dir / "extracted" / slug
        if dest.is_dir() and any(dest.iterdir()):
            return dest
        src = Path(entry.path)
        if not src.is_file():
            return None
        dest.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(src, "r") as zf:
            for member in zf.infolist():
                if member.is_dir():
                    continue
                rel = member.filename.replace("\\\\", "/").lstrip("/")
                parts = [p for p in rel.split("/") if p]
                if len(parts) > 1 and parts[0].lower() == slug:
                    rel = "/".join(parts[1:])
                if not rel or ".." in Path(rel).parts:
                    continue
                target = (dest / rel).resolve()
                if not str(target).startswith(str(dest.resolve())):
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(member) as src_f, target.open("wb") as dst_f:
                    shutil.copyfileobj(src_f, dst_f)
        return dest

    def run_selected_prescan(self, items: list[FolderPluginEntry]) -> None:
        if self.runner.is_running():
            messagebox.showinfo("Busy", "A scan process is already running.")
            return
        if not items:
            messagebox.showinfo("Nothing Selected", "Check one or more plugins in the list first.")
            return
        script = self.prescan_script_var.get().strip()
        out_dir = Path(self.out_dir_var.get().strip())
        zips = [it for it in items if it.kind == "zip"]
        if not zips:
            messagebox.showinfo("Folders Selected", "Checked items are extracted folders. Use Static Scan or Non-PHP Scan, or check .zip archives for pyprescan.py.")
            return
        staging = out_dir / "_selected_staging"
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)
        staging.mkdir(parents=True, exist_ok=True)
        for it in zips:
            src = Path(it.path)
            dst = staging / src.name
            try:
                os.link(src, dst)
            except OSError:
                shutil.copy2(src, dst)
        cmd = ["python", script, str(staging), "--out", str(out_dir)]
        if self.skip_excluded_var.get():
            cmd.append("--skip-excluded-vendors")
        self.notebook.select(self.console_tab)
        self._start_jobs([ScanJob(f"Stage 1: pyprescan.py ({len(zips)} selected)", cmd, os.path.dirname(script) or ".")])

    def run_selected_static(self, items: list[FolderPluginEntry]) -> None:
        if self.runner.is_running():
            messagebox.showinfo("Busy", "A scan process is already running.")
            return
        if not items:
            messagebox.showinfo("Nothing Selected", "Check one or more plugins in the list first.")
            return
        out_dir = Path(self.out_dir_var.get().strip())
        targets: list[tuple[str, str]] = []
        for it in items:
            pdir = self._ensure_extracted(it, out_dir)
            if pdir and pdir.is_dir():
                targets.append((self._slug_from_item(it), str(pdir)))
        if not targets:
            messagebox.showwarning("No Targets", "No valid plugin directories could be resolved.")
            return
        jobs = build_static_jobs(
            targets=targets,
            tools_dir=self.tools_dir_var.get().strip(),
            reports_root=str(out_dir / "static_reports"),
            phpstan_level=self.phpstan_level_var.get().strip() or "5",
            psalm_taint=self.psalm_taint_var.get(),
            semgrep_rules=self.semgrep_rules_var.get(),
        )
        self.notebook.select(self.console_tab)
        self._start_jobs(jobs)
        self._queue_non_php_for_targets(targets)

    def _queue_non_php_for_targets(self, targets: list[tuple[str, str]]) -> None:
        if not targets:
            return
        def worker() -> None:
            tech_updates = []
            js_findings = []
            for slug, pdir_str in targets:
                scan_res = scan_non_php_directory(slug, Path(pdir_str))
                if scan_res["has_js"] or scan_res["js_file_count"] > 0:
                    hits = scan_res["findings"]
                    js_findings.extend(hits)
                    tech_updates.append({
                        "slug": slug,
                        "plugin_zip": f"{slug}.zip",
                        "has_js": scan_res["has_js"],
                        "has_react": scan_res["has_react"],
                        "has_gutenberg": scan_res["has_gutenberg"],
                        "js_file_count": scan_res["js_file_count"],
                        "js_sink_count": len(hits),
                        "tech_evidence": scan_res["evidence"] or "stage2_auto_non_php",
                    })
            if tech_updates or js_findings:
                self.ui_queue.put(("log", f"[+] Stage 2 Non-PHP queued check: {len(js_findings)} JS DOM/storage findings across {len(tech_updates)} plugins.\\n"))
                self.ui_queue.put(("non_php_done", (tech_updates, js_findings)))

        threading.Thread(target=worker, daemon=True).start()

    def run_selected_non_php(self, items: list[FolderPluginEntry]) -> None:
        if not items:
            messagebox.showinfo("Nothing Selected", "Check one or more plugins in the list first.")
            return
        out_dir = Path(self.out_dir_var.get().strip())
        self.status_var.set(f"Scanning Non-PHP files in {len(items)} selected plugins...")

        def worker() -> None:
            tech_updates = []
            js_findings = []
            for idx, it in enumerate(items, start=1):
                slug = self._slug_from_item(it)
                pdir = self._ensure_extracted(it, out_dir)
                if pdir and pdir.is_dir():
                    scan_res = scan_non_php_directory(slug, pdir)
                    hits = scan_res["findings"]
                    js_findings.extend(hits)
                    tech_updates.append({
                        "slug": slug,
                        "plugin_zip": Path(it.path).name,
                        "has_js": scan_res["has_js"],
                        "has_react": scan_res["has_react"],
                        "has_gutenberg": scan_res["has_gutenberg"],
                        "js_file_count": scan_res["js_file_count"],
                        "js_sink_count": len(hits),
                        "tech_evidence": scan_res["evidence"] or "folder_queue_scan",
                    })
                self.ui_queue.put(("status", f"Non-PHP scanned {idx}/{len(items)}: {slug}"))
            self.ui_queue.put(("log", f"[+] Non-PHP scan finished for {len(items)} checked plugins: {len(js_findings)} DOM/storage findings.\\n"))
            self.ui_queue.put(("non_php_done", (tech_updates, js_findings)))
            self.ui_queue.put(("status", "Ready"))

        threading.Thread(target=worker, daemon=True).start()

    def run_static_top_n(self) -> None:
        if self.runner.is_running():
            messagebox.showinfo("Busy", "A scan process is already running.")
            return
        out_dir = self.out_dir_var.get().strip()
        try:
            top_n = max(1, int(self.top_n_var.get().strip()))
        except ValueError:
            top_n = 15

        rows = self.db.list_candidates()
        seen: set[str] = set()
        targets: list[tuple[str, str]] = []
        non_php_targets: list[tuple[str, str]] = []
        for r in rows:
            slug = r["slug"]
            if slug in seen:
                continue
            pdir = os.path.join(out_dir, "extracted", slug)
            if os.path.isdir(pdir):
                seen.add(slug)
                targets.append((slug, pdir))
                if bool(r.get("has_js")) or int(r.get("js_file_count") or 0) >= 10:
                    non_php_targets.append((slug, pdir))
            if len(targets) >= top_n:
                break

        if not targets:
            messagebox.showwarning("No Targets", "No extracted plugin directories matched candidates.")
            return

        jobs = build_static_jobs(
            targets=targets,
            tools_dir=self.tools_dir_var.get().strip(),
            reports_root=os.path.join(out_dir, "static_reports"),
            phpstan_level=self.phpstan_level_var.get().strip() or "5",
            psalm_taint=self.psalm_taint_var.get(),
            semgrep_rules=self.semgrep_rules_var.get(),
        )
        self._start_jobs(jobs)
        if non_php_targets:
            self._queue_non_php_for_targets(non_php_targets)

    def run_phpcs_target(self) -> None:
        if self.runner.is_running():
            messagebox.showinfo("Busy", "A scan process is already running.")
            return
        target = self.target_plugin_var.get().strip()
        if not os.path.isdir(target):
            messagebox.showerror("Missing Target", f"Folder not found: {target}")
            return
        slug = Path(target).name.lower()
        rep = Path(self.out_dir_var.get().strip()) / "static_reports" / slug / "phpcs.json"
        standard = self.phpcs_standard_var.get().strip() or "WordPress-Extra"
        self._start_jobs([
            ScanJob(f"Stage 3: phpcs ({slug})", ["phpcs", f"--standard={standard}", "--report=json", "--extensions=php", target], target, stdout_file=rep)
        ])

    def _start_jobs(self, jobs: list[ScanJob]) -> None:
        threading.Thread(
            target=self.runner.run_jobs,
            args=(
                jobs,
                lambda msg: self.ui_queue.put(("log", msg)),
                lambda st: self.ui_queue.put(("status", st)),
                lambda: self.ui_queue.put(("reload", None)),
            ),
            daemon=True,
        ).start()

    def check_wporg_batch(self) -> None:
        rows = self.db.list_candidates()
        cached = self.db.get_wporg_cache()
        pending = sorted({r["slug"] for r in rows if r["slug"] not in cached})
        if not pending:
            messagebox.showinfo("Cache Up To Date", "All candidate slugs are already cached.")
            return
        self.wporg_stop_flag = False
        self.status_var.set(f"Checking {len(pending)} slugs on WP.org...")

        def worker() -> None:
            fetch_batch_concurrent(
                slugs=pending,
                stop_flag=lambda: self.wporg_stop_flag,
                on_result=lambda res, done, total: (
                    self.ui_queue.put(("wporg_result", res)),
                    self.ui_queue.put(("wporg_batch_tick", (done, total))),
                ),
                max_workers=4,
            )
            self.ui_queue.put(("status", "Ready"))

        threading.Thread(target=worker, daemon=True).start()

    def stop_all(self) -> None:
        self.wporg_stop_flag = True
        self.runner.stop()
        self.console_tab.append_log("[!] Stop requested.\\n")

    def _on_close(self) -> None:
        try:
            top_n = int(self.top_n_var.get().strip())
        except ValueError:
            top_n = 15
        new_cfg = WorkbenchConfig(
            tools_dir=self.tools_dir_var.get().strip(),
            prescan_script=self.prescan_script_var.get().strip(),
            tech_csv_path=self.tech_csv_var.get().strip(),
            zip_dir=self.zip_dir_var.get().strip(),
            out_dir=self.out_dir_var.get().strip(),
            target_plugin=self.target_plugin_var.get().strip(),
            skip_excluded=self.skip_excluded_var.get(),
            prefer_no_admin=self.prefer_no_admin_var.get(),
            top_n=top_n,
            phpstan_level=self.phpstan_level_var.get().strip(),
            phpcs_standard=self.phpcs_standard_var.get().strip(),
            psalm_taint_analysis=self.psalm_taint_var.get(),
            semgrep_rules=self.semgrep_rules_var.get(),
            window_geometry=self.geometry(),
        )
        self.config_mgr.save(new_cfg)
        self.destroy()
`,
    },
    {
      path: 'wp_audit_workbench/ui/candidates_tab.py',
      content: `"""Filterable, sortable, paginated plugin candidate table."""

import csv
import tkinter as tk
from pathlib import Path
from tkinter import filedialog, messagebox, ttk
from typing import Any, Callable

from wp_audit_workbench.services.non_php_scanner import (
    matches_tech_filter,
    stack_bucket,
    stack_label,
)
from wp_audit_workbench.storage.db import WorkspaceDB


class CandidatesTab(ttk.Frame):
    PAGE_SIZE = 150

    def __init__(
        self,
        parent: tk.Misc,
        db: WorkspaceDB,
        out_dir_var: tk.StringVar,
        prefer_no_admin_var: tk.BooleanVar,
        on_reload: Callable[[], None],
        on_check_wporg: Callable[[], None],
        on_inspect_slug: Callable[[str], None],
    ) -> None:
        super().__init__(parent, padding=6)
        self.db = db
        self.out_dir_var = out_dir_var
        self.prefer_no_admin_var = prefer_no_admin_var
        self.on_reload = on_reload
        self.on_check_wporg = on_check_wporg
        self.on_inspect_slug = on_inspect_slug

        self.search_var = tk.StringVar()
        self.cat_var = tk.StringVar(value="ALL")
        self.tech_filter_var = tk.StringVar(value="ALL")
        self.install_var = tk.StringVar(value="ALL")
        self.summary_var = tk.StringVar(value="No candidates loaded.")
        self.page_var = tk.StringVar(value="Page 1 / 1")

        self.sort_col = "score"
        self.sort_desc = True
        self.current_page = 0
        self.filtered_rows: list[dict[str, Any]] = []

        self._build_ui()

    def _build_ui(self) -> None:
        ttk.Label(self, textvariable=self.summary_var, font=("Segoe UI", 9, "bold")).pack(anchor=tk.W, pady=(0, 6))

        bar = ttk.Frame(self)
        bar.pack(fill=tk.X, pady=(0, 6))
        ttk.Button(bar, text="Reload & Parse", command=self.on_reload).pack(side=tk.LEFT, padx=(0, 4))
        ttk.Button(bar, text="Check Batch WP.org", command=self.on_check_wporg).pack(side=tk.LEFT, padx=(0, 8))

        ttk.Label(bar, text="Category:").pack(side=tk.LEFT)
        cat_cb = ttk.Combobox(
            bar,
            textvariable=self.cat_var,
            values=["ALL", "HIGH_THREAT", "SQLI", "STORED_XSS", "NO_ADMIN_GATE", "REACT", "GUTENBERG", "JS_DOM"],
            width=14,
            state="readonly",
        )
        cat_cb.pack(side=tk.LEFT, padx=(2, 8))
        cat_cb.bind("<<ComboboxSelected>>", lambda _e: self._reset_and_render())

        ttk.Label(bar, text="Tech Stack:").pack(side=tk.LEFT)
        tech_cb = ttk.Combobox(
            bar,
            textvariable=self.tech_filter_var,
            values=["ALL", "HAS_REACT", "HAS_GUTENBERG", "REACT_GUTENBERG", "CLASSIC_JS", "NO_JS"],
            width=16,
            state="readonly",
        )
        tech_cb.pack(side=tk.LEFT, padx=(2, 8))
        tech_cb.bind("<<ComboboxSelected>>", lambda _e: self._reset_and_render())

        ttk.Label(bar, text="WF Installs:").pack(side=tk.LEFT)
        inst_cb = ttk.Combobox(bar, textvariable=self.install_var, values=["ALL", "STD_SCOPE_MATCH", "25+", "500+", "50000+"], width=14, state="readonly")
        inst_cb.pack(side=tk.LEFT, padx=(2, 8))
        inst_cb.bind("<<ComboboxSelected>>", lambda _e: self._reset_and_render())

        ttk.Label(bar, text="Search:").pack(side=tk.LEFT)
        ent = ttk.Entry(bar, textvariable=self.search_var, width=18)
        ent.pack(side=tk.LEFT, padx=(2, 6))
        ent.bind("<KeyRelease>", lambda _e: self._reset_and_render())

        ttk.Button(bar, text="Export CSV", command=self.export_csv).pack(side=tk.RIGHT, padx=(4, 0))
        ttk.Button(bar, text="Inspect in Workbench", command=self._inspect_selected).pack(side=tk.RIGHT)

        cols = ("score", "active_installs", "wporg_status", "slug", "categories", "stack", "js_files", "no_admin", "phpstan", "psalm", "js_sinks", "file_path")
        tree_wrap = ttk.Frame(self)
        tree_wrap.pack(fill=tk.BOTH, expand=True)
        tree_wrap.rowconfigure(0, weight=1)
        tree_wrap.columnconfigure(0, weight=1)
        self.tree = ttk.Treeview(tree_wrap, columns=cols, show="headings", height=18)
        ysb = ttk.Scrollbar(tree_wrap, orient=tk.VERTICAL, command=self.tree.yview)
        xsb = ttk.Scrollbar(tree_wrap, orient=tk.HORIZONTAL, command=self.tree.xview)
        self.tree.configure(yscrollcommand=ysb.set, xscrollcommand=xsb.set)
        widths = {"score": 55, "active_installs": 100, "wporg_status": 80, "slug": 155, "categories": 130, "stack": 110, "js_files": 65, "no_admin": 70, "phpstan": 65, "psalm": 60, "js_sinks": 65, "file_path": 280}
        for c in cols:
            self.tree.heading(c, text=c, command=lambda col=c: self._sort_by(col))
            self.tree.column(c, width=widths[c], anchor=tk.W)
        self.tree.bind("<Double-1>", lambda _e: self._inspect_selected())
        self.tree.grid(row=0, column=0, sticky=tk.NSEW)
        ysb.grid(row=0, column=1, sticky=tk.NS)
        xsb.grid(row=1, column=0, sticky=tk.EW)

        pager = ttk.Frame(self)
        pager.pack(fill=tk.X, pady=(6, 0))
        ttk.Button(pager, text="Prev", command=lambda: self._turn_page(-1)).pack(side=tk.LEFT)
        ttk.Button(pager, text="Next", command=lambda: self._turn_page(1)).pack(side=tk.LEFT, padx=4)
        ttk.Label(pager, textvariable=self.page_var).pack(side=tk.LEFT, padx=8)

    def _sort_by(self, col: str) -> None:
        if self.sort_col == col:
            self.sort_desc = not self.sort_desc
        else:
            self.sort_col = col
            self.sort_desc = True
        self._render_table()

    def _reset_and_render(self) -> None:
        self.current_page = 0
        self.refresh()

    def _turn_page(self, delta: int) -> None:
        total_pages = max(1, (len(self.filtered_rows) + self.PAGE_SIZE - 1) // self.PAGE_SIZE)
        self.current_page = max(0, min(total_pages - 1, self.current_page + delta))
        self._render_table()

    def refresh(self) -> None:
        all_rows = self.db.list_candidates()
        cat = self.cat_var.get().upper()
        tech_mode = self.tech_filter_var.get().strip()
        inst_mode = self.install_var.get()
        q = self.search_var.get().strip().lower()

        out = []
        for r in all_rows:
            cats = str(r.get("categories", ""))
            no_admin = not bool(r.get("high_priv_gate_present"))
            installs = r.get("active_installs")
            js_sinks = int(r.get("js_sink_count") or r.get("js_finding_count") or 0)

            if cat == "NO_ADMIN_GATE" and not no_admin:
                continue
            elif cat == "REACT" and not bool(r.get("has_react")):
                continue
            elif cat == "GUTENBERG" and not bool(r.get("has_gutenberg")):
                continue
            elif cat == "JS_DOM" and js_sinks <= 0:
                continue
            elif cat not in ("ALL", "NO_ADMIN_GATE", "REACT", "GUTENBERG", "JS_DOM") and cat not in cats.upper():
                continue

            if not matches_tech_filter(r, tech_mode):
                continue

            if inst_mode != "ALL":
                if not isinstance(installs, int):
                    continue
                if inst_mode == "25+" and installs < 25:
                    continue
                if inst_mode == "500+" and installs < 500:
                    continue
                if inst_mode == "50000+" and installs < 50000:
                    continue
                if inst_mode == "STD_SCOPE_MATCH":
                    req = 25 if "HIGH_THREAT" in cats.upper() else (500 if ("SQLI" in cats.upper() or "STORED_XSS" in cats.upper()) else 50000)
                    if installs < req:
                        continue

            if q:
                hay = f"{r.get('slug', '')} {cats} {stack_bucket(r)} {r.get('file_path', '')} {r.get('entry_points', '')} {r.get('tech_evidence', '')}".lower()
                if q not in hay:
                    continue
            out.append(r)

        self.filtered_rows = out
        self.summary_var.set(f"Total hits: {len(all_rows)} | Matching filters: {len(out)}")
        self._render_table()

    def _render_table(self) -> None:
        for item in self.tree.get_children():
            self.tree.delete(item)

        def sort_key(row: dict[str, Any]) -> Any:
            val = row.get(self.sort_col)
            if self.sort_col == "no_admin":
                return 0 if row.get("high_priv_gate_present") else 1
            if self.sort_col == "phpstan":
                return row.get("phpstan_count") or 0
            if self.sort_col == "psalm":
                return row.get("psalm_count") or 0
            if self.sort_col == "js_sinks":
                return int(row.get("js_sink_count") or row.get("js_finding_count") or 0)
            if self.sort_col == "js_files":
                return int(row.get("js_file_count") or 0)
            if self.sort_col == "stack":
                return stack_label(row)
            if val is None:
                return -1 if isinstance(row.get("score"), int) else ""
            return val

        ordered = sorted(self.filtered_rows, key=sort_key, reverse=self.sort_desc)
        total_pages = max(1, (len(ordered) + self.PAGE_SIZE - 1) // self.PAGE_SIZE)
        self.current_page = min(self.current_page, total_pages - 1)
        start = self.current_page * self.PAGE_SIZE
        page_rows = ordered[start:start + self.PAGE_SIZE]
        self.page_var.set(f"Page {self.current_page + 1} / {total_pages} ({len(ordered)} rows)")

        for r in page_rows:
            installs = r.get("active_installs")
            inst_str = f"{installs:,}" if isinstance(installs, int) else "-"
            js_sinks = int(r.get("js_sink_count") or r.get("js_finding_count") or 0)
            js_files = int(r.get("js_file_count") or 0)
            self.tree.insert(
                "",
                tk.END,
                values=(
                    r.get("score", 0),
                    inst_str,
                    r.get("wporg_status") or "-",
                    r.get("slug", ""),
                    r.get("categories", ""),
                    stack_label(r),
                    js_files,
                    "YES" if not r.get("high_priv_gate_present") else "no",
                    r.get("phpstan_count", 0),
                    r.get("psalm_count", 0),
                    js_sinks,
                    r.get("file_path", ""),
                ),
            )

    def _inspect_selected(self) -> None:
        sel = self.tree.selection()
        if not sel:
            return
        vals = self.tree.item(sel[0], "values")
        if len(vals) >= 4:
            self.on_inspect_slug(str(vals[3]))

    def export_csv(self) -> None:
        if not self.filtered_rows:
            messagebox.showinfo("Empty", "No rows to export.")
            return
        dest = filedialog.asksaveasfilename(defaultextension=".csv", initialfile="shortlist_candidates.csv")
        if not dest:
            return
        enriched = []
        for r in self.filtered_rows:
            row_copy = dict(r)
            row_copy["stack"] = stack_bucket(r)
            row_copy["js_files"] = int(r.get("js_file_count") or 0)
            enriched.append(row_copy)
        with open(dest, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=list(enriched[0].keys()))
            writer.writeheader()
            writer.writerows(enriched)
`,
    },
    {
      path: 'wp_audit_workbench/ui/workbench_tab.py',
      content: `"""Split-pane Audit Workbench: structured findings, PHP/JS source viewer, triage notes, and evidence export."""

import json
import tkinter as tk
from datetime import datetime, timezone
from pathlib import Path
from tkinter import filedialog, messagebox, scrolledtext, ttk
from typing import Any

from wp_audit_workbench.services.non_php_scanner import stack_bucket, stage3_review_guidance
from wp_audit_workbench.storage.db import WorkspaceDB

TRIAGE_STATUSES = ["New", "Reviewing", "False Positive", "Needs Deeper Trace", "Confirmed", "Reported"]


def _extract_context(source: str | None, target_line: int, radius: int = 25) -> str:
    if not source:
        return ""
    lines = source.splitlines()
    safe_line = max(1, min(len(lines), target_line or 1))
    start = max(1, safe_line - radius)
    end = min(len(lines), safe_line + radius)
    out = []
    for ln in range(start, end + 1):
        marker = ">>>" if ln == safe_line else "   "
        out.append(f"{marker} {ln:5d} | {lines[ln - 1]}")
    return "\\n".join(out)


class WorkbenchTab(ttk.Frame):
    def __init__(self, parent: tk.Misc, db: WorkspaceDB, out_dir_var: tk.StringVar) -> None:
        super().__init__(parent, padding=6)
        self.db = db
        self.out_dir_var = out_dir_var
        self.slug_var = tk.StringVar()
        self.tool_var = tk.StringVar(value="ALL")
        self.guidance_var = tk.StringVar(value="Select a plugin or finding to see Stage 3 stack-targeted guidance.")
        self.triggers_var = tk.StringVar(value="Candidate Ping Triggers: select a plugin slug to view prescan signals.")
        self.triage_status_var = tk.StringVar(value="New")
        self.auth_var = tk.BooleanVar()
        self.cap_var = tk.BooleanVar()
        self.nonce_var = tk.BooleanVar()
        self.sanit_var = tk.BooleanVar()
        self.current_finding_id: str | None = None
        self.findings_map: dict[str, dict[str, Any]] = {}
        self._build_ui()

    def _build_ui(self) -> None:
        top = ttk.Frame(self)
        top.pack(fill=tk.X, pady=(0, 4))
        ttk.Label(top, text="Plugin Slug:").pack(side=tk.LEFT)
        slug_ent = ttk.Entry(top, textvariable=self.slug_var, width=24)
        slug_ent.pack(side=tk.LEFT, padx=(4, 8))
        slug_ent.bind("<Return>", lambda _e: self.refresh_findings())
        ttk.Label(top, text="Tool:").pack(side=tk.LEFT)
        tool_cb = ttk.Combobox(top, textvariable=self.tool_var, values=["ALL", "js_prescan", "phpstan", "psalm", "phpcs", "semgrep"], width=12, state="readonly")
        tool_cb.pack(side=tk.LEFT, padx=(4, 8))
        tool_cb.bind("<<ComboboxSelected>>", lambda _e: self.refresh_findings())
        ttk.Button(top, text="Refresh Findings", command=self.refresh_findings).pack(side=tk.LEFT)

        ttk.Button(top, text="Export All Evidence (.json)", command=lambda: self._export_evidence("candidate_plugin", "json")).pack(side=tk.RIGHT, padx=(4, 0))
        ttk.Button(top, text="Export All Evidence (.md)", command=lambda: self._export_evidence("candidate_plugin", "md")).pack(side=tk.RIGHT, padx=(4, 0))
        ttk.Button(top, text="Export Ping (.md)", command=lambda: self._export_evidence("single_finding", "md")).pack(side=tk.RIGHT, padx=(4, 0))

        ttk.Label(self, textvariable=self.triggers_var, font=("Consolas", 8)).pack(anchor=tk.W, pady=(0, 2))
        ttk.Label(self, textvariable=self.guidance_var, font=("Segoe UI", 8, "italic")).pack(anchor=tk.W, pady=(0, 6))

        paned = ttk.PanedWindow(self, orient=tk.HORIZONTAL)
        paned.pack(fill=tk.BOTH, expand=True)

        left = ttk.Frame(paned)
        paned.add(left, weight=2)
        left.rowconfigure(0, weight=1)
        left.columnconfigure(0, weight=1)
        cols = ("severity", "tool", "triage", "line", "file_path", "rule_id")
        self.tree = ttk.Treeview(left, columns=cols, show="headings")
        ysb = ttk.Scrollbar(left, orient=tk.VERTICAL, command=self.tree.yview)
        xsb = ttk.Scrollbar(left, orient=tk.HORIZONTAL, command=self.tree.xview)
        self.tree.configure(yscrollcommand=ysb.set, xscrollcommand=xsb.set)
        for c, w in [("severity", 65), ("tool", 75), ("triage", 110), ("line", 55), ("file_path", 190), ("rule_id", 150)]:
            self.tree.heading(c, text=c)
            self.tree.column(c, width=w, anchor=tk.W)
        self.tree.bind("<<TreeviewSelect>>", lambda _e: self._on_select_finding())
        self.tree.grid(row=0, column=0, sticky=tk.NSEW)
        ysb.grid(row=0, column=1, sticky=tk.NS)
        xsb.grid(row=1, column=0, sticky=tk.EW)

        right = ttk.Frame(paned)
        paned.add(right, weight=3)
        self.finding_msg_var = tk.StringVar(value="Select a finding to inspect source context.")
        ttk.Label(right, textvariable=self.finding_msg_var, wraplength=620, font=("Segoe UI", 9, "bold")).pack(anchor=tk.W, pady=(0, 4))
        self.code_view = scrolledtext.ScrolledText(right, wrap=tk.NONE, font=("Consolas", 10), height=18)
        self.code_view.tag_configure("highlight", background="#FEF08A")
        self.code_view.pack(fill=tk.BOTH, expand=True, pady=(0, 6))

        triage_box = ttk.LabelFrame(right, text="Triage & Verification Notes", padding=8)
        triage_box.pack(fill=tk.X)

        r1 = ttk.Frame(triage_box)
        r1.pack(fill=tk.X, pady=(0, 6))
        ttk.Label(r1, text="Status:").pack(side=tk.LEFT)
        ttk.Combobox(r1, textvariable=self.triage_status_var, values=TRIAGE_STATUSES, width=18, state="readonly").pack(side=tk.LEFT, padx=(4, 10))
        ttk.Checkbutton(r1, text="Auth gate", variable=self.auth_var).pack(side=tk.LEFT, padx=3)
        ttk.Checkbutton(r1, text="Cap check", variable=self.cap_var).pack(side=tk.LEFT, padx=3)
        ttk.Checkbutton(r1, text="Nonce", variable=self.nonce_var).pack(side=tk.LEFT, padx=3)
        ttk.Checkbutton(r1, text="Sanitized", variable=self.sanit_var).pack(side=tk.LEFT, padx=3)
        ttk.Button(r1, text="Save & Next", command=lambda: self._save_triage(advance=True)).pack(side=tk.RIGHT, padx=(4, 0))
        ttk.Button(r1, text="Save", command=lambda: self._save_triage(advance=False)).pack(side=tk.RIGHT)
        ttk.Button(r1, text="Next", command=lambda: self._step_finding(1)).pack(side=tk.RIGHT, padx=(0, 6))
        ttk.Button(r1, text="Prev", command=lambda: self._step_finding(-1)).pack(side=tk.RIGHT, padx=(0, 2))

        self.notes_text = tk.Text(triage_box, height=4, font=("Segoe UI", 9))
        self.notes_text.pack(fill=tk.X)

    def set_slug_filter(self, slug: str) -> None:
        self.slug_var.set(slug)
        self.refresh_findings()

    def refresh_findings(self) -> None:
        prev_id = self.current_finding_id
        for item in self.tree.get_children():
            self.tree.delete(item)
        self.findings_map.clear()
        slug = self.slug_var.get().strip().lower() or None
        if slug:
            tech_row = self.db.get_plugin_tech(slug)
            self.guidance_var.set(stage3_review_guidance(tech_row))
            hits = self.db.get_candidate_hits(slug)
            if hits:
                max_score = max(int(h.get("score") or 0) for h in hits)
                cats = ", ".join(sorted({str(h.get("categories") or "") for h in hits if h.get("categories")})) or "-"
                entries = ", ".join(sorted({str(h.get("entry_points") or "") for h in hits if h.get("entry_points")})) or "-"
                ht = ", ".join(sorted({str(h.get("high_threat_sinks") or "") for h in hits if h.get("high_threat_sinks") and h.get("high_threat_sinks") != "-"})) or "-"
                sqli = ", ".join(sorted({str(h.get("sqli_sinks") or "") for h in hits if h.get("sqli_sinks") and h.get("sqli_sinks") != "-"})) or "-"
                self.triggers_var.set(f"Ping Triggers ({slug}) | Score={max_score} | Cats={cats} | Entry={entries} | HT={ht} | SQLi={sqli}")
            else:
                self.triggers_var.set(f"Candidate Ping Triggers ({slug}): none recorded in scan_hits.")
        else:
            self.triggers_var.set("Candidate Ping Triggers: enter or select a plugin slug to inspect prescan triggers.")
        rows = self.db.list_findings(slug=slug, tool=self.tool_var.get())
        for f in rows[:500]:
            iid = f["id"]
            self.findings_map[iid] = f
            self.tree.insert("", tk.END, iid=iid, values=(f["severity"], f["tool"], f["triage_status"], f["line"], f["file_path"], f["rule_id"]))
        if prev_id and self.tree.exists(prev_id):
            self.tree.selection_set(prev_id)
            self.tree.see(prev_id)

    def _on_select_finding(self) -> None:
        sel = self.tree.selection()
        if not sel:
            return
        f = self.findings_map.get(sel[0])
        if not f:
            return
        self.current_finding_id = f["id"]
        self.finding_msg_var.set(f"[{f['tool']} / {f['rule_id']}] {f.get('file_path')}:{f.get('line')} — {f.get('message')}")
        self.triage_status_var.set(f.get("triage_status") or "New")
        self.auth_var.set(bool(f.get("auth_gate_checked")))
        self.cap_var.set(bool(f.get("capability_checked")))
        self.nonce_var.set(bool(f.get("nonce_checked")))
        self.sanit_var.set(bool(f.get("sanitization_checked")))
        self.notes_text.delete("1.0", tk.END)
        self.notes_text.insert("1.0", f.get("notes") or "")

        file_path = Path(self.out_dir_var.get().strip()) / "extracted" / f["slug"] / f["file_path"]
        self.code_view.configure(state=tk.NORMAL)
        self.code_view.delete("1.0", tk.END)
        if file_path.is_file():
            lines = file_path.read_text(encoding="utf-8", errors="replace").splitlines()
            for idx, line in enumerate(lines, start=1):
                self.code_view.insert(tk.END, f"{idx:5d} | {line}\\n")
            target_line = max(1, int(f.get("line") or 1))
            self.code_view.tag_add("highlight", f"{target_line}.0", f"{target_line}.end")
            self.code_view.see(f"{max(1, target_line - 6)}.0")
        else:
            self.code_view.insert("1.0", f"Source file not found on disk:\\n{file_path}\\n\\nFinding message:\\n{f.get('message')}")
        self.code_view.configure(state=tk.DISABLED)

    def _step_finding(self, delta: int) -> None:
        children = self.tree.get_children()
        if not children:
            return
        sel = self.tree.selection()
        idx = children.index(sel[0]) if sel and sel[0] in children else -1
        nxt = max(0, min(len(children) - 1, idx + delta))
        target_iid = children[nxt]
        self.tree.selection_set(target_iid)
        self.tree.see(target_iid)
        self._on_select_finding()

    def _save_triage(self, advance: bool = False) -> None:
        if not self.current_finding_id:
            return
        cur_id = self.current_finding_id
        self.db.update_finding_triage(
            cur_id,
            self.triage_status_var.get(),
            self.auth_var.get(),
            self.cap_var.get(),
            self.nonce_var.get(),
            self.sanit_var.get(),
            self.notes_text.get("1.0", tk.END).strip(),
        )
        self.refresh_findings()
        if advance:
            self._step_finding(1)

    def _export_evidence(self, scope: str, fmt: str) -> None:
        selected = self.findings_map.get(self.current_finding_id) if self.current_finding_id else None
        slug = (selected["slug"] if selected else self.slug_var.get().strip().lower())
        if not slug:
            messagebox.showinfo("No Candidate Selected", "Select a candidate slug or finding first.")
            return

        plugin_rec = self.db.get_plugin_record(slug) or {"slug": slug}
        hits = self.db.get_candidate_hits(slug)
        all_plugin_findings = self.db.list_findings(slug=slug, tool=None)
        if scope == "single_finding" and selected:
            target_findings = [selected] + [
                f for f in all_plugin_findings if f["id"] != selected["id"] and f["file_path"] == selected["file_path"]
            ]
        else:
            target_findings = all_plugin_findings

        extracted_root = Path(self.out_dir_var.get().strip()) / "extracted" / slug
        src_cache: dict[str, str | None] = {}
        for f in target_findings:
            rel = str(f.get("file_path") or "")
            if rel and rel not in src_cache:
                p = extracted_root / rel
                src_cache[rel] = p.read_text(encoding="utf-8", errors="replace") if p.is_file() else None
        for h in hits:
            rel = str(h.get("file_path") or "")
            if rel and not rel.endswith(".zip") and rel not in src_cache:
                p = extracted_root / rel
                src_cache[rel] = p.read_text(encoding="utf-8", errors="replace") if p.is_file() else None

        enriched_findings = []
        for f in target_findings:
            src = src_cache.get(str(f.get("file_path") or ""))
            item = dict(f)
            item["context_excerpt"] = _extract_context(src, int(f.get("line") or 1), 25) or f.get("snippet", "")
            item["full_source"] = src
            enriched_findings.append(item)

        bundle = {
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "scope": scope,
            "plugin": {
                "slug": slug,
                "tech_stack": stack_bucket(plugin_rec),
                "has_js": bool(plugin_rec.get("has_js")),
                "has_react": bool(plugin_rec.get("has_react")),
                "has_gutenberg": bool(plugin_rec.get("has_gutenberg")),
                "js_file_count": int(plugin_rec.get("js_file_count") or 0),
                "js_sink_count": int(plugin_rec.get("js_sink_count") or 0),
                "tech_evidence": plugin_rec.get("tech_evidence") or "",
                "wporg_status": plugin_rec.get("wporg_status"),
                "active_installs": plugin_rec.get("active_installs"),
                "version": plugin_rec.get("version"),
                "stage3_guidance": stage3_review_guidance(plugin_rec),
            },
            "candidate_triggers": hits,
            "findings": enriched_findings,
        }

        suffix = f"finding-L{selected.get('line', 1)}" if scope == "single_finding" and selected else "candidate-evidence"
        ext = ".json" if fmt == "json" else ".md"
        dest = filedialog.asksaveasfilename(defaultextension=ext, initialfile=f"{slug}-{suffix}{ext}")
        if not dest:
            return

        if fmt == "json":
            Path(dest).write_text(json.dumps(bundle, indent=2), encoding="utf-8")
            return

        md = [
            f"# Audit Evidence Bundle: {slug}",
            f"- **Exported:** {bundle['exported_at']}",
            f"- **Scope:** {scope}",
            f"- **Tech Stack:** {bundle['plugin']['tech_stack']} (JS files: {bundle['plugin']['js_file_count']}, JS sinks: {bundle['plugin']['js_sink_count']})",
            f"- **Stage 3 Guidance:** {bundle['plugin']['stage3_guidance']}",
            "",
            f"## Candidate Prescan Triggers ({len(hits)})",
        ]
        for h in hits:
            md.extend([
                f"### {h.get('plugin_zip') or slug} — Score {h.get('score', 0)}",
                f"- **Categories:** {h.get('categories') or '-'}",
                f"- **Admin Gate Present:** {'Yes' if h.get('high_priv_gate_present') else 'No'}",
                f"- **Entry Points:** {h.get('entry_points') or '-'}",
                f"- **High Threat Sinks:** {h.get('high_threat_sinks') or '-'}",
                f"- **SQLi Sinks:** {h.get('sqli_sinks') or '-'}",
                f"- **Location:** \`{h.get('file_path', '')}:{h.get('line_num', 1)}\`",
                "",
            ])
        md.append(f"## Triggered Findings ({len(enriched_findings)})")
        for idx, f in enumerate(enriched_findings, start=1):
            md.extend([
                f"### {idx}. [{str(f['severity']).upper()}] {f['tool']} — \`{f['rule_id']}\`",
                f"- **Location:** \`{f['file_path']}:{f['line']}\`",
                f"- **Message:** {f['message']}",
                f"- **Triage:** {f['triage_status']}",
            ])
            if f.get("notes"):
                md.append(f"- **Notes:** {f['notes']}")
            if f.get("context_excerpt"):
                md.extend(["", "\`\`\`php", str(f["context_excerpt"]), "\`\`\`", ""])
        attached = {fp: content for fp, content in src_cache.items() if content is not None}
        if attached:
            md.append(f"## Full Triggered Source Files ({len(attached)})")
            for fp, content in attached.items():
                md.extend([f"### \`{fp}\`", "\`\`\`php", content, "\`\`\`", ""])
        Path(dest).write_text("\\n".join(md), encoding="utf-8")
`,
    },
    {
      path: 'wp_audit_workbench/ui/console_tab.py',
      content: `"""Live process output console tab."""

import os
import tkinter as tk
from tkinter import messagebox, scrolledtext, ttk


class ConsoleTab(ttk.Frame):
    def __init__(self, parent: tk.Misc, status_var: tk.StringVar, out_dir_var: tk.StringVar) -> None:
        super().__init__(parent, padding=6)
        self.status_var = status_var
        self.out_dir_var = out_dir_var

        top = ttk.Frame(self)
        top.pack(fill=tk.X, pady=(0, 4))
        ttk.Label(top, textvariable=self.status_var).pack(side=tk.LEFT)
        ttk.Button(top, text="Clear Console", command=self.clear).pack(side=tk.RIGHT)
        ttk.Button(top, text="Open Output Folder", command=self.open_out).pack(side=tk.RIGHT, padx=(0, 6))

        self.log = scrolledtext.ScrolledText(self, wrap=tk.WORD, font=("Consolas", 9))
        self.log.pack(fill=tk.BOTH, expand=True)

    def append_log(self, text: str) -> None:
        self.log.insert(tk.END, text)
        self.log.see(tk.END)

    def clear(self) -> None:
        self.log.delete("1.0", tk.END)

    def open_out(self) -> None:
        out_dir = self.out_dir_var.get().strip()
        if os.path.isdir(out_dir) and hasattr(os, "startfile"):
            os.startfile(out_dir)  # type: ignore[attr-defined]
        else:
            messagebox.showinfo("Output Folder", f"Output folder: {out_dir}")
`,
    },
    {
      path: 'wp_audit_workbench/ui/folder_queue_tab.py',
      content: `"""Directory browser & checkbox queue to pick individual plugins or first N."""

import tkinter as tk
from dataclasses import dataclass
from pathlib import Path
from tkinter import filedialog, ttk
from typing import Callable


@dataclass
class FolderPluginEntry:
    kind: str  # 'zip' or 'dir'
    name: str
    path: str
    size_label: str
    checked: bool = False


class FolderQueueTab(ttk.Frame):
    def __init__(
        self,
        parent: tk.Misc,
        initial_dir_var: tk.StringVar,
        on_prescan_selected: Callable[[list[FolderPluginEntry]], None],
        on_static_selected: Callable[[list[FolderPluginEntry]], None],
        on_non_php_selected: Callable[[list[FolderPluginEntry]], None],
    ) -> None:
        super().__init__(parent, padding=6)
        self.folder_var = tk.StringVar(value=initial_dir_var.get())
        self.search_var = tk.StringVar()
        self.summary_var = tk.StringVar(value="Choose a folder to list plugin .zip files or folders.")
        self.on_prescan_selected = on_prescan_selected
        self.on_static_selected = on_static_selected
        self.on_non_php_selected = on_non_php_selected

        self.entries: list[FolderPluginEntry] = []
        self.visible_indices: list[int] = []
        self._build_ui()
        if Path(self.folder_var.get().strip()).is_dir():
            self.scan_folder()

    def _build_ui(self) -> None:
        top = ttk.Frame(self)
        top.pack(fill=tk.X, pady=(0, 6))
        ttk.Label(top, text="Folder Path:").pack(side=tk.LEFT)
        ttk.Entry(top, textvariable=self.folder_var).pack(side=tk.LEFT, fill=tk.X, expand=True, padx=6)
        ttk.Button(top, text="Choose Folder & List...", command=self._choose_folder).pack(side=tk.LEFT, padx=(0, 4))
        ttk.Button(top, text="Refresh List", command=self.scan_folder).pack(side=tk.LEFT)

        sel_bar = ttk.Frame(self)
        sel_bar.pack(fill=tk.X, pady=(0, 6))
        ttk.Button(sel_bar, text="Select All", command=self.select_all).pack(side=tk.LEFT, padx=(0, 4))
        ttk.Button(sel_bar, text="Clear All", command=self.clear_all).pack(side=tk.LEFT, padx=(0, 4))
        ttk.Button(sel_bar, text="First 10", command=lambda: self.select_first_n(10)).pack(side=tk.LEFT, padx=(0, 4))
        ttk.Button(sel_bar, text="First 25", command=lambda: self.select_first_n(25)).pack(side=tk.LEFT, padx=(0, 4))
        ttk.Button(sel_bar, text="Next 10", command=lambda: self.select_next_n(10)).pack(side=tk.LEFT, padx=(0, 10))

        ttk.Label(sel_bar, text="Filter:").pack(side=tk.LEFT)
        flt = ttk.Entry(sel_bar, textvariable=self.search_var, width=22)
        flt.pack(side=tk.LEFT, padx=(4, 8))
        flt.bind("<KeyRelease>", lambda _e: self._render_rows())

        ttk.Label(sel_bar, textvariable=self.summary_var, font=("Segoe UI", 9, "bold")).pack(side=tk.RIGHT)

        cols = ("checked", "idx", "kind", "name", "size", "path")
        tree_wrap = ttk.Frame(self)
        tree_wrap.pack(fill=tk.BOTH, expand=True)
        tree_wrap.rowconfigure(0, weight=1)
        tree_wrap.columnconfigure(0, weight=1)
        self.tree = ttk.Treeview(tree_wrap, columns=cols, show="headings", height=16)
        ysb = ttk.Scrollbar(tree_wrap, orient=tk.VERTICAL, command=self.tree.yview)
        xsb = ttk.Scrollbar(tree_wrap, orient=tk.HORIZONTAL, command=self.tree.xview)
        self.tree.configure(yscrollcommand=ysb.set, xscrollcommand=xsb.set)
        widths = {"checked": 70, "idx": 50, "kind": 70, "name": 260, "size": 110, "path": 480}
        titles = {"checked": "Pick", "idx": "#", "kind": "Type", "name": "Plugin File / Folder", "size": "Size / Items", "path": "Full Path"}
        for c in cols:
            self.tree.heading(c, text=titles[c])
            self.tree.column(c, width=widths[c], anchor=tk.W)
        self.tree.bind("<ButtonRelease-1>", self._on_click)
        self.tree.bind("<space>", self._on_space)
        self.tree.grid(row=0, column=0, sticky=tk.NSEW)
        ysb.grid(row=0, column=1, sticky=tk.NS)
        xsb.grid(row=1, column=0, sticky=tk.EW)

        actions = ttk.Frame(self)
        actions.pack(fill=tk.X, pady=(6, 0))
        ttk.Button(actions, text="Stage 1: pyprescan.py Checked", command=lambda: self.on_prescan_selected(self.get_checked())).pack(side=tk.LEFT, padx=(0, 6))
        ttk.Button(actions, text="Stage 2: PHPStan + Psalm Checked (JSON)", command=lambda: self.on_static_selected(self.get_checked())).pack(side=tk.LEFT, padx=(0, 6))
        ttk.Button(actions, text="Non-PHP (JS/React) Checked", command=lambda: self.on_non_php_selected(self.get_checked())).pack(side=tk.LEFT)

    def set_folder_and_scan(self, folder: str) -> None:
        self.folder_var.set(folder)
        self.scan_folder()

    def _choose_folder(self) -> None:
        chosen = filedialog.askdirectory(initialdir=self.folder_var.get().strip() or "C:\\\\")
        if chosen:
            self.folder_var.set(chosen)
            self.scan_folder()

    def scan_folder(self) -> None:
        root = Path(self.folder_var.get().strip())
        self.entries.clear()
        if root.is_dir():
            items = sorted(root.iterdir(), key=lambda p: (0 if p.suffix.lower() == ".zip" else 1, p.name.lower()))
            for p in items:
                if p.is_file() and p.suffix.lower() == ".zip":
                    kb = max(1, p.stat().st_size // 1024)
                    size_label = f"{kb / 1024:.1f} MB" if kb >= 1024 else f"{kb} KB"
                    self.entries.append(FolderPluginEntry(kind="zip", name=p.name, path=str(p), size_label=size_label))
                elif p.is_dir() and not p.name.startswith(".") and p.name != "_selected_staging":
                    self.entries.append(FolderPluginEntry(kind="dir", name=p.name, path=str(p), size_label="Folder"))
        self._render_rows()

    def _render_rows(self) -> None:
        for item in self.tree.get_children():
            self.tree.delete(item)
        q = self.search_var.get().strip().lower()
        self.visible_indices = [
            i for i, e in enumerate(self.entries) if not q or q in e.name.lower() or q in e.path.lower()
        ]
        for row_num, idx in enumerate(self.visible_indices, start=1):
            e = self.entries[idx]
            mark = "[x]" if e.checked else "[ ]"
            self.tree.insert("", tk.END, iid=str(idx), values=(mark, row_num, e.kind.upper(), e.name, e.size_label, e.path))
        checked_count = sum(1 for e in self.entries if e.checked)
        self.summary_var.set(f"Listed: {len(self.visible_indices)} / {len(self.entries)} | Checked: {checked_count}")

    def _on_click(self, event: tk.Event) -> None:
        iid = self.tree.identify_row(event.y)
        if not iid:
            return
        idx = int(iid)
        self.entries[idx].checked = not self.entries[idx].checked
        self._render_rows()
        if self.tree.exists(iid):
            self.tree.selection_set(iid)

    def _on_space(self, _event: tk.Event) -> None:
        for iid in self.tree.selection():
            idx = int(iid)
            self.entries[idx].checked = not self.entries[idx].checked
        self._render_rows()

    def select_all(self) -> None:
        for idx in self.visible_indices:
            self.entries[idx].checked = True
        self._render_rows()

    def clear_all(self) -> None:
        for e in self.entries:
            e.checked = False
        self._render_rows()

    def select_first_n(self, n: int) -> None:
        self.clear_all()
        for idx in self.visible_indices[:n]:
            self.entries[idx].checked = True
        self._render_rows()

    def select_next_n(self, n: int) -> None:
        last_checked_pos = -1
        for pos, idx in enumerate(self.visible_indices):
            if self.entries[idx].checked:
                last_checked_pos = pos
        self.clear_all()
        start = last_checked_pos + 1
        for idx in self.visible_indices[start:start + n]:
            self.entries[idx].checked = True
        self._render_rows()

    def get_checked(self) -> list[FolderPluginEntry]:
        return [e for e in self.entries if e.checked]
`,
    },
  ];
}
