#!/usr/bin/env python3
"""
Desktop GUI launcher & workflow guide for WordPress plugin auditing:
Stage 1: pyprescan.py (extract zips + filter unauth/low-priv High Threat / SQLi / Stored XSS)
Stage 2: PHPStan & Psalm (from C:\\Users\\ACER\\Desktop\\phptools on top candidate plugins)
Stage 3: phpcs + WPCS (global coding/style check on shortlisted plugin folders)
Includes: Batch WP.org active-install lookup across all slugs, Wordfence threshold filters,
PHPStan/Psalm report count parser, report folder launcher, CSV export, bonus reminders,
and Desktop .lnk creator.
"""

import csv
import json
import os
import re
import shutil
import subprocess
import threading
import time
import tkinter as tk
import urllib.error
import urllib.request
from pathlib import Path
from tkinter import filedialog, messagebox, scrolledtext, ttk


STAGE_GUIDE_TEXT = """RECOMMENDED EXECUTION ORDER (WORDPRESS STANDARD TIER FUNNEL)

1. STAGE 1 — pyprescan.py (Fast Bulk Triage on 3,000+ Zips)
   • Why first: Extracts plugin zips safely and filters for unauthenticated or low-privilege
     entry points paired with High Threat, SQLi, or Stored XSS signals before running heavy
     PHP static analyzers across thousands of archives.
   • Output: candidates.csv & candidates.json + extracted/<slug> folders.

2. STAGE 2 — PHPStan & Psalm (Targeted Type & Flow Inspection)
   • Why second: Runs on top-scoring candidate plugins from candidates.json (not all 3,298)
     using your local setup in C:\\Users\\ACER\\Desktop\\phptools to inspect types, calls,
     and potential data flows around flagged sinks.
   • Output: phpstan.txt & psalm.txt per target plugin in <OutDir>\\static_reports\\<slug>.

3. STAGE 3 — phpcs + WPCS (Coding Standards & WP Rule Check)
   • Why third: Uses your globally installed phpcs with WordPress rulesets (WordPress-Core,
     WordPress-Extra) on a selected plugin folder to spot WordPress-specific patterns.

4. MANUAL VERIFICATION (Required Before Any Submission)
   • Static hits are candidates, not confirmed bugs. Always verify active installs, scope
     eligibility, privilege level (unauth / low-priv vs excluded mid/high roles), and a
     reproducible Proof of Concept manually.
"""

BONUS_REMINDERS_TEXT = """WORDFENCE BONUS & PROMOTION REMINDERS

1. PER-SUBMISSION MULTIPLIERS (When Criteria Are Met)
   • Chaining Master! (+15%): Chain multiple weaknesses within the SAME piece of software
     to reach higher impact (such as privilege escalation to Administrator).
   • Proof of Active Exploitation on 0-Day (+15%): Provide corroborable evidence of active
     exploitation prior to a patch.
   • Creative Vulnerability Finder (+10%): Novel techniques or underrepresented bug classes.
   • Meaningful Researcher (+10%): Thorough write-up with clear, easy-to-run PoC.
   • Affects Multiple Functions: +20% for each of the first 5 functions/widgets affected,
     +10% per 5 from 6-20, +5% per 5 from 21-50 (capped at 50) when fully documented.
   • Affects Multiple Assets: +10% per 10 affected software items (up to 100) sharing the
     same code/flaw when all affected software & versions are documented.

2. MONTHLY STREAK BONUSES (Paid 1st & 15th; Must Be In-Scope)
   • Apprentice (1-10/mo): $35 at 5 valid | $75 at 10 valid.
   • Trainee (11-30/mo): $200 at 20 valid | $300 at 30 valid.
   • Professional (31+/mo): $600 (40 valid, >=30 in-scope, >=10 High Threat),
     $1,000 (50 valid, >=30 in-scope, >=20 High Threat), $1,200 (60 valid, >=30 High Threat).
   • Diversity Cap Reminder: Max 5 submissions per calendar year count toward streak
     progression for any unique (CWE + Required Auth Level) pair.

3. PROMOTIONS & SCOPE CHECKS
   • Check Wordfence's Bug Bounty page / monthly reports before hunting to see if any
     temporary install-floor reductions or bonus promotions are active.
   • Watch out for false-positive / AI-hallucination cooldowns and bans: verify every PoC
     and privilege level (unauth or low-priv only; avoid Contributor/Author/Admin-only paths).
"""


def parse_phpstan_count(report_path: Path) -> int | None:
    if not report_path.is_file():
        return None
    text = report_path.read_text(encoding="utf-8", errors="ignore")
    if "[OK] No errors" in text:
        return 0
    line_hits = re.findall(r"^\s*\d+\s+\S", text, flags=re.MULTILINE)
    if line_hits:
        return len(line_hits)
    err_hits = re.findall(r"\bERROR\b", text)
    return len(err_hits) if err_hits else 0


def parse_psalm_count(report_path: Path) -> int | None:
    if not report_path.is_file():
        return None
    text = report_path.read_text(encoding="utf-8", errors="ignore")
    if "No errors found!" in text:
        return 0
    issue_lines = re.findall(r"^(?:ERROR|WARNING|INFO):\s+\S+", text, flags=re.MULTILINE)
    if issue_lines:
        return len(issue_lines)
    loc_lines = re.findall(r"^[^\r\n]+\.php:\d+:\d+:", text, flags=re.MULTILINE)
    return len(loc_lines) if loc_lines else 0


class WPAuditGUI(tk.Tk):
    def __init__(self) -> None:
        super().__init__()
        self.title("WP Plugin Audit Workbench — Wordfence Standard Funnel")
        self.geometry("1260x840")
        self.minsize(1040, 680)

        self.proc: subprocess.Popen | None = None
        self.stop_requested = False
        self.all_rows: list[dict] = []
        self.installs_cache: dict[str, int | None] = {}
        self.static_counts_cache: dict[str, tuple[int | None, int | None]] = {}

        # Default paths tailored to your setup
        self.tools_dir_var = tk.StringVar(value=r"C:\Users\ACER\Desktop\phptools")
        self.prescan_script_var = tk.StringVar(value=r"C:\Users\ACER\Desktop\phptools\pyprescan.py")
        self.zip_dir_var = tk.StringVar(value=r"C:\Users\ACER\Downloads\plugins")
        self.out_dir_var = tk.StringVar(value=r"C:\Users\ACER\Desktop\wp_scan_out")
        self.target_plugin_var = tk.StringVar(value=r"C:\Users\ACER\Desktop\wp_scan_out\extracted")

        self.skip_excluded_var = tk.BooleanVar(value=True)
        self.prefer_no_admin_var = tk.BooleanVar(value=True)
        self.top_n_var = tk.StringVar(value="15")
        self.phpstan_level_var = tk.StringVar(value="5")
        self.phpcs_standard_var = tk.StringVar(value="WordPress-Extra")

        self.search_var = tk.StringVar(value="")
        self.category_filter_var = tk.StringVar(value="ALL")
        self.install_filter_var = tk.StringVar(value="ALL")
        self.summary_var = tk.StringVar(value="Summary: No candidates loaded yet.")

        self._build_ui()
        self._load_installs_cache()
        self.refresh_static_counts()
        self.load_candidates()

    def _build_ui(self) -> None:
        root_pad = ttk.Frame(self, padding=10)
        root_pad.pack(fill=tk.BOTH, expand=True)

        # --- Paths Card ---
        paths_box = ttk.LabelFrame(root_pad, text="1. Paths & Tool Locations", padding=8)
        paths_box.pack(fill=tk.X, pady=(0, 8))
        paths_box.columnconfigure(1, weight=1)

        self._add_path_row(paths_box, 0, "Plugin Zips Folder:", self.zip_dir_var, is_dir=True)
        self._add_path_row(paths_box, 1, "Scan Output Folder:", self.out_dir_var, is_dir=True)
        self._add_path_row(paths_box, 2, "PHP Tools Folder:", self.tools_dir_var, is_dir=True)
        self._add_path_row(paths_box, 3, "pyprescan.py Path:", self.prescan_script_var, is_dir=False)
        self._add_path_row(paths_box, 4, "Single Target Folder:", self.target_plugin_var, is_dir=True)

        # --- Quick Action Buttons Bar ---
        actions_box = ttk.LabelFrame(root_pad, text="2. Quick Scan Actions (Run in Order 1 -> 2 -> 3)", padding=8)
        actions_box.pack(fill=tk.X, pady=(0, 8))

        row1 = ttk.Frame(actions_box)
        row1.pack(fill=tk.X, pady=(0, 6))

        ttk.Button(row1, text="1. Run pyprescan.py", command=self.run_prescan).pack(side=tk.LEFT, padx=(0, 6))
        ttk.Button(row1, text="2. Run PHPStan + Psalm (Top N)", command=self.run_static_top_n).pack(side=tk.LEFT, padx=(0, 6))
        ttk.Button(row1, text="3. Run phpcs on Target", command=self.run_phpcs_target).pack(side=tk.LEFT, padx=(0, 6))
        ttk.Button(row1, text="Create Desktop Shortcut", command=self.create_desktop_shortcut).pack(side=tk.LEFT, padx=(0, 6))
        ttk.Button(row1, text="Stop Running Process", command=self.stop_process).pack(side=tk.RIGHT)

        row2 = ttk.Frame(actions_box)
        row2.pack(fill=tk.X)

        ttk.Checkbutton(row2, text="Skip excluded vendor slugs", variable=self.skip_excluded_var).pack(side=tk.LEFT, padx=(0, 10))
        ttk.Checkbutton(row2, text="Prefer no admin gate", variable=self.prefer_no_admin_var, command=self.refresh_candidate_table).pack(side=tk.LEFT, padx=(0, 10))

        ttk.Label(row2, text="Top N:").pack(side=tk.LEFT)
        ttk.Entry(row2, textvariable=self.top_n_var, width=5).pack(side=tk.LEFT, padx=(2, 10))

        ttk.Label(row2, text="PHPStan Level:").pack(side=tk.LEFT)
        ttk.Combobox(
            row2,
            textvariable=self.phpstan_level_var,
            values=["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "max"],
            width=5,
            state="readonly",
        ).pack(side=tk.LEFT, padx=(2, 10))

        ttk.Label(row2, text="phpcs Standard:").pack(side=tk.LEFT)
        ttk.Combobox(
            row2,
            textvariable=self.phpcs_standard_var,
            values=["WordPress", "WordPress-Core", "WordPress-Extra", "WordPress-Docs"],
            width=15,
        ).pack(side=tk.LEFT, padx=(2, 0))

        # --- Notebook ---
        notebook = ttk.Notebook(root_pad)
        notebook.pack(fill=tk.BOTH, expand=True)

        # Tab 1: Candidate Viewer
        cand_tab = ttk.Frame(notebook, padding=6)
        notebook.add(cand_tab, text="Candidates & Summary")

        summary_bar = ttk.Frame(cand_tab)
        summary_bar.pack(fill=tk.X, pady=(0, 6))
        ttk.Label(summary_bar, textvariable=self.summary_var, font=("Segoe UI", 9, "bold")).pack(side=tk.LEFT)

        filter_bar = ttk.Frame(cand_tab)
        filter_bar.pack(fill=tk.X, pady=(0, 6))

        ttk.Button(filter_bar, text="Reload & Parse", command=self.reload_all).pack(side=tk.LEFT, padx=(0, 4))
        ttk.Button(filter_bar, text="Check Batch WP.org", command=self.check_wporg_installs_batch_async).pack(side=tk.LEFT, padx=(0, 8))

        ttk.Label(filter_bar, text="Category:").pack(side=tk.LEFT)
        cat_combo = ttk.Combobox(
            filter_bar,
            textvariable=self.category_filter_var,
            values=["ALL", "HIGH_THREAT", "SQLI", "STORED_XSS", "NO_ADMIN_GATE"],
            width=14,
            state="readonly",
        )
        cat_combo.pack(side=tk.LEFT, padx=(2, 8))
        cat_combo.bind("<<ComboboxSelected>>", lambda _e: self.refresh_candidate_table())

        ttk.Label(filter_bar, text="WF Installs:").pack(side=tk.LEFT)
        inst_combo = ttk.Combobox(
            filter_bar,
            textvariable=self.install_filter_var,
            values=["ALL", "STD_SCOPE_MATCH", "25+", "500+", "50000+"],
            width=15,
            state="readonly",
        )
        inst_combo.pack(side=tk.LEFT, padx=(2, 8))
        inst_combo.bind("<<ComboboxSelected>>", lambda _e: self.refresh_candidate_table())

        ttk.Label(filter_bar, text="Search:").pack(side=tk.LEFT)
        search_entry = ttk.Entry(filter_bar, textvariable=self.search_var, width=18)
        search_entry.pack(side=tk.LEFT, padx=(2, 6))
        search_entry.bind("<KeyRelease>", lambda _e: self.refresh_candidate_table())

        ttk.Button(filter_bar, text="Clear", command=self.clear_filters).pack(side=tk.LEFT, padx=(0, 4))
        ttk.Button(filter_bar, text="Export CSV", command=self.export_shortlist_csv).pack(side=tk.LEFT, padx=(0, 4))
        ttk.Button(filter_bar, text="Open Report Folder", command=self.open_selected_report_folder).pack(side=tk.LEFT, padx=(0, 4))
        ttk.Button(filter_bar, text="Use as Target", command=self.use_selected_candidate).pack(side=tk.RIGHT)

        cols = ("score", "active_installs", "plugin_zip", "categories", "no_admin_gate", "phpstan", "psalm", "file")
        self.tree = ttk.Treeview(cand_tab, columns=cols, show="headings", height=16)
        col_widths = {
            "score": 60,
            "active_installs": 110,
            "plugin_zip": 195,
            "categories": 155,
            "no_admin_gate": 95,
            "phpstan": 75,
            "psalm": 75,
            "file": 410,
        }
        for col in cols:
            self.tree.heading(col, text=col)
            self.tree.column(col, width=col_widths[col], anchor=tk.W)
        self.tree.pack(fill=tk.BOTH, expand=True)

        # Tab 2: Live Console
        console_tab = ttk.Frame(notebook, padding=6)
        notebook.add(console_tab, text="Live Output Console")

        top_bar = ttk.Frame(console_tab)
        top_bar.pack(fill=tk.X, pady=(0, 4))
        self.status_var = tk.StringVar(value="Ready")
        ttk.Label(top_bar, textvariable=self.status_var).pack(side=tk.LEFT)
        ttk.Button(top_bar, text="Clear Console", command=self.clear_console).pack(side=tk.RIGHT)
        ttk.Button(top_bar, text="Open Output Folder", command=self.open_out_folder).pack(side=tk.RIGHT, padx=(0, 6))

        self.log_area = scrolledtext.ScrolledText(console_tab, wrap=tk.WORD, font=("Consolas", 9))
        self.log_area.pack(fill=tk.BOTH, expand=True)

        # Tab 3: Stage Order & How-To Guide
        guide_tab = ttk.Frame(notebook, padding=6)
        notebook.add(guide_tab, text="Which Tool First & How-To")

        guide_text = scrolledtext.ScrolledText(guide_tab, wrap=tk.WORD, font=("Segoe UI", 10))
        guide_text.pack(fill=tk.BOTH, expand=True)
        guide_text.insert(tk.END, STAGE_GUIDE_TEXT.strip())
        guide_text.configure(state=tk.DISABLED)

        # Tab 4: Wordfence Bonus & Promotion Reminders
        bonus_tab = ttk.Frame(notebook, padding=6)
        notebook.add(bonus_tab, text="WF Bonuses & Reminders")

        bonus_text = scrolledtext.ScrolledText(bonus_tab, wrap=tk.WORD, font=("Segoe UI", 10))
        bonus_text.pack(fill=tk.BOTH, expand=True)
        bonus_text.insert(tk.END, BONUS_REMINDERS_TEXT.strip())
        bonus_text.configure(state=tk.DISABLED)

    def _add_path_row(self, parent: ttk.Frame, row: int, label: str, var: tk.StringVar, is_dir: bool) -> None:
        ttk.Label(parent, text=label, width=20).grid(row=row, column=0, sticky=tk.W, pady=2)
        ttk.Entry(parent, textvariable=var).grid(row=row, column=1, sticky=tk.EW, padx=4, pady=2)

        def browse() -> None:
            if is_dir:
                chosen = filedialog.askdirectory(initialdir=var.get() or "C:\\")
            else:
                chosen = filedialog.askopenfilename(
                    initialdir=os.path.dirname(var.get()) or "C:\\",
                    filetypes=[("Python files", "*.py"), ("All files", "*.*")],
                )
            if chosen:
                var.set(chosen.replace("/", "\\"))

        ttk.Button(parent, text="Browse...", command=browse).grid(row=row, column=2, pady=2)

    def _cache_file_path(self) -> Path:
        return Path(self.out_dir_var.get().strip()) / "wporg_installs_cache.json"

    def _load_installs_cache(self) -> None:
        cfile = self._cache_file_path()
        if cfile.is_file():
            try:
                data = json.loads(cfile.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    self.installs_cache = data
            except Exception:
                pass

    def _save_installs_cache(self) -> None:
        cfile = self._cache_file_path()
        cfile.parent.mkdir(parents=True, exist_ok=True)
        cfile.write_text(json.dumps(self.installs_cache, indent=2), encoding="utf-8")

    def refresh_static_counts(self) -> None:
        self.static_counts_cache.clear()
        reports_root = Path(self.out_dir_var.get().strip()) / "static_reports"
        if not reports_root.is_dir():
            return
        for sub in reports_root.iterdir():
            if not sub.is_dir():
                continue
            slug = sub.name.lower()
            p_cnt = parse_phpstan_count(sub / "phpstan.txt")
            s_cnt = parse_psalm_count(sub / "psalm.txt")
            self.static_counts_cache[slug] = (p_cnt, s_cnt)

    def reload_all(self) -> None:
        self.refresh_static_counts()
        self.load_candidates()

    def append_log(self, text: str) -> None:
        def _write() -> None:
            self.log_area.insert(tk.END, text)
            self.log_area.see(tk.END)

        self.after(0, _write)

    def clear_console(self) -> None:
        self.log_area.delete("1.0", tk.END)

    def clear_filters(self) -> None:
        self.search_var.set("")
        self.category_filter_var.set("ALL")
        self.install_filter_var.set("ALL")
        self.refresh_candidate_table()

    def open_out_folder(self) -> None:
        out_dir = self.out_dir_var.get().strip()
        if os.path.isdir(out_dir):
            os.startfile(out_dir)  # type: ignore[attr-defined]
        else:
            messagebox.showwarning("Folder Missing", f"Output folder does not exist yet:\n{out_dir}")

    def open_selected_report_folder(self) -> None:
        out_dir = self.out_dir_var.get().strip()
        reports_root = Path(out_dir) / "static_reports"
        sel = self.tree.selection()
        if sel:
            vals = self.tree.item(sel[0], "values")
            if len(vals) >= 3:
                slug = Path(str(vals[2])).stem
                plugin_rep = reports_root / slug
                if plugin_rep.is_dir():
                    os.startfile(str(plugin_rep))  # type: ignore[attr-defined]
                    return
                # Open any matching case-insensitive subfolder if present
                if reports_root.is_dir():
                    for sub in reports_root.iterdir():
                        if sub.is_dir() and sub.name.lower() == slug.lower():
                            os.startfile(str(sub))  # type: ignore[attr-defined]
                            return

        if reports_root.is_dir():
            os.startfile(str(reports_root))  # type: ignore[attr-defined]
        elif os.path.isdir(out_dir):
            os.startfile(out_dir)  # type: ignore[attr-defined]
        else:
            messagebox.showinfo("No Report Folder", "No static_reports folder found yet for this plugin.")

    def stop_process(self) -> None:
        self.stop_requested = True
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            self.append_log("\n[!] Termination requested for running process.\n")

    def create_desktop_shortcut(self) -> None:
        script_path = Path(__file__).resolve()
        desktop_dir = Path(os.path.join(os.environ.get("USERPROFILE", r"C:\Users\ACER"), "Desktop"))
        lnk_path = desktop_dir / "WP Audit Workbench.lnk"

        pythonw = shutil.which("pythonw") or shutil.which("python") or "python.exe"
        py_dir = Path(python).parent if (python := shutil.which("python")) else None
        if py_dir and (py_dir / "pythonw.exe").is_file():
            pythonw = str(py_dir / "pythonw.exe")

        ps_script = (
            "$ws = New-Object -ComObject WScript.Shell; "
            f"$sc = $ws.CreateShortcut('{lnk_path}'); "
            f"$sc.TargetPath = '{pythonw}'; "
            f"$sc.Arguments = '\"{script_path}\"'; "
            f"$sc.WorkingDirectory = '{script_path.parent}'; "
            "$sc.Description = 'WordPress Plugin Audit Workbench'; "
            "$sc.Save()"
        )

        try:
            subprocess.run(["powershell", "-NoProfile", "-Command", ps_script], check=True)
            self.append_log(f"[+] Desktop shortcut created: {lnk_path}\n")
            messagebox.showinfo("Shortcut Created", f"Created desktop shortcut:\n{lnk_path}")
        except Exception as exc:
            messagebox.showerror("Shortcut Error", f"Failed to create shortcut:\n{exc}")

    def _run_commands_async(self, jobs: list[tuple[str, list[str], str]]) -> None:
        if self.proc and self.proc.poll() is None:
            messagebox.showinfo("Busy", "A scan command is already running.")
            return

        self.stop_requested = False

        def worker() -> None:
            for title, cmd, cwd in jobs:
                if self.stop_requested:
                    break
                self.after(0, lambda t=title: self.status_var.set(f"Running: {t}"))
                self.append_log(f"\n=== {title} ===\nCMD: {' '.join(cmd)}\nCWD: {cwd}\n")
                try:
                    self.proc = subprocess.Popen(
                        cmd,
                        cwd=cwd,
                        stdout=subprocess.PIPE,
                        stderr=subprocess.STDOUT,
                        text=True,
                        encoding="utf-8",
                        errors="replace",
                    )
                    assert self.proc.stdout is not None
                    for line in self.proc.stdout:
                        self.append_log(line)
                    rc = self.proc.wait()
                    self.append_log(f"[{title} finished with exit code {rc}]\n")
                except Exception as exc:
                    self.append_log(f"[Error running {title}: {exc}]\n")

            self.proc = None
            self.after(0, lambda: self.status_var.set("Ready"))
            self.after(0, self.reload_all)

        threading.Thread(target=worker, daemon=True).start()

    def run_prescan(self) -> None:
        script = self.prescan_script_var.get().strip()
        zips = self.zip_dir_var.get().strip()
        out_dir = self.out_dir_var.get().strip()

        if not os.path.isfile(script):
            messagebox.showerror("Missing Script", f"pyprescan.py not found:\n{script}")
            return
        if not os.path.isdir(zips):
            messagebox.showerror("Missing Zip Folder", f"Zip folder not found:\n{zips}")
            return

        cmd = ["python", script, zips, "--out", out_dir]
        if self.skip_excluded_var.get():
            cmd.append("--skip-excluded-vendors")

        self._run_commands_async([("Stage 1: pyprescan.py", cmd, os.path.dirname(script) or ".")])

    def run_static_top_n(self) -> None:
        tools_dir = self.tools_dir_var.get().strip()
        out_dir = self.out_dir_var.get().strip()
        cand_json = os.path.join(out_dir, "candidates.json")
        extracted_root = os.path.join(out_dir, "extracted")
        reports_root = os.path.join(out_dir, "static_reports")

        phpstan_bat = os.path.join(tools_dir, r"vendor\bin\phpstan.bat")
        psalm_bat = os.path.join(tools_dir, r"vendor\bin\psalm.bat")

        if not os.path.isfile(cand_json):
            messagebox.showerror("Missing candidates.json", f"Run Stage 1 first so this file exists:\n{cand_json}")
            return
        if not os.path.isfile(phpstan_bat) or not os.path.isfile(psalm_bat):
            messagebox.showerror("Missing PHPStan/Psalm", f"Check phpstan.bat and psalm.bat in:\n{tools_dir}")
            return

        try:
            top_n = max(1, int(self.top_n_var.get().strip()))
        except ValueError:
            top_n = 15

        rows = json.loads(Path(cand_json).read_text(encoding="utf-8"))
        prefer_no_admin = self.prefer_no_admin_var.get()

        ranked = sorted(
            rows,
            key=lambda r: (
                (1 if r.get("high_priv_gate_present") else 0) if prefer_no_admin else 0,
                -(int(r.get("score", 0))),
            ),
        )

        seen: set[str] = set()
        targets: list[tuple[str, str]] = []
        for r in ranked:
            zname = str(r.get("plugin_zip", ""))
            if not zname or zname in seen:
                continue
            slug = Path(zname).stem
            pdir = os.path.join(extracted_root, slug)
            if os.path.isdir(pdir):
                seen.add(zname)
                targets.append((slug, pdir))
            if len(targets) >= top_n:
                break

        if not targets:
            messagebox.showwarning("No Targets", "No matching extracted plugin directories found for candidates.")
            return

        level = self.phpstan_level_var.get().strip() or "5"
        jobs: list[tuple[str, list[str], str]] = []

        for slug, pdir in targets:
            rep_dir = os.path.join(reports_root, slug)
            os.makedirs(rep_dir, exist_ok=True)
            ps_cmd = (
                f"$p1 = Join-Path '{rep_dir}' 'phpstan.txt'; "
                f"$p2 = Join-Path '{rep_dir}' 'psalm.txt'; "
                f"& '{phpstan_bat}' analyse --level={level} --no-progress --error-format=table '{pdir}' 2>&1 | Out-File -FilePath $p1 -Encoding utf8; "
                f"& '{psalm_bat}' --no-cache --output-format=text '{pdir}' 2>&1 | Out-File -FilePath $p2 -Encoding utf8; "
                f"Write-Host 'Saved reports to ' '{rep_dir}'"
            )
            jobs.append((f"Static Analysis: {slug}", ["powershell", "-NoProfile", "-Command", ps_cmd], tools_dir))

        self._run_commands_async(jobs)

    def run_phpcs_target(self) -> None:
        target = self.target_plugin_var.get().strip()
        standard = self.phpcs_standard_var.get().strip() or "WordPress-Extra"
        if not os.path.isdir(target):
            messagebox.showerror("Missing Target Folder", f"Target folder not found:\n{target}")
            return

        cmd = ["phpcs", f"--standard={standard}", "--extensions=php", target]
        self._run_commands_async([(f"Stage 3: phpcs ({standard})", cmd, target)])

    def _fetch_wporg_installs(self, slug: str) -> int | None:
        clean_slug = slug.strip().lower()
        if clean_slug in self.installs_cache:
            return self.installs_cache[clean_slug]

        url = f"https://api.wordpress.org/plugins/info/1.2/?action=plugin_information&request[slug]={clean_slug}"
        req = urllib.request.Request(url, headers={"User-Agent": "WPAuditWorkbench/1.0"})
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                payload = json.loads(resp.read().decode("utf-8", errors="ignore"))
                if isinstance(payload, dict) and "active_installs" in payload:
                    val = int(payload["active_installs"])
                    self.installs_cache[clean_slug] = val
                    return val
        except (urllib.error.URLError, ValueError, TimeoutError, json.JSONDecodeError):
            pass

        self.installs_cache[clean_slug] = None
        return None

    def check_wporg_installs_batch_async(self) -> None:
        if not self.all_rows:
            messagebox.showinfo("No Candidates", "Load candidates.json first.")
            return

        all_slugs: list[str] = []
        seen: set[str] = set()
        for r in self.all_rows:
            slug = Path(str(r.get("plugin_zip", ""))).stem.lower()
            if slug and slug not in seen:
                seen.add(slug)
                all_slugs.append(slug)

        pending_slugs = [s for s in all_slugs if s not in self.installs_cache]
        if not pending_slugs:
            messagebox.showinfo("Already Cached", f"All {len(all_slugs)} unique candidate slugs are already in cache.")
            self.refresh_candidate_table()
            return

        self.stop_requested = False
        batch_size = 25

        def worker() -> None:
            total_pending = len(pending_slugs)
            self.after(0, lambda: self.status_var.set(f"Batch WP.org check ({total_pending} slugs)..."))
            self.append_log(f"[*] Batch-checking {total_pending} uncached plugin slugs via WordPress.org API...\n")

            for idx, slug in enumerate(pending_slugs, start=1):
                if self.stop_requested:
                    self.append_log("[!] Batch WP.org check stopped by user.\n")
                    break
                self._fetch_wporg_installs(slug)
                if idx % batch_size == 0 or idx == total_pending:
                    self._save_installs_cache()
                    self.append_log(f"    Batch progress: {idx}/{total_pending} checked & saved to cache.\n")
                    self.after(0, lambda i=idx, t=total_pending: self.status_var.set(f"WP.org checked {i}/{t}"))
                    self.after(0, self.refresh_candidate_table)
                    time.sleep(0.25)

            self._save_installs_cache()
            self.after(0, self.refresh_candidate_table)
            self.after(0, lambda: self.status_var.set("Ready"))

        threading.Thread(target=worker, daemon=True).start()

    def _matches_install_filter(self, installs: int | None, categories: str) -> bool:
        mode = self.install_filter_var.get().strip()
        if mode == "ALL":
            return True
        if not isinstance(installs, int):
            return False
        if mode == "25+":
            return installs >= 25
        if mode == "500+":
            return installs >= 500
        if mode == "50000+":
            return installs >= 50000
        if mode == "STD_SCOPE_MATCH":
            cats_upper = categories.upper()
            if "HIGH_THREAT" in cats_upper:
                return installs >= 25
            if "SQLI" in cats_upper or "STORED_XSS" in cats_upper:
                return installs >= 500
            return installs >= 50000
        return True

    def _filtered_rows(self) -> list[dict]:
        prefer_no_admin = self.prefer_no_admin_var.get()
        cat_filter = self.category_filter_var.get().strip().upper()
        query = self.search_var.get().strip().lower()

        ranked = sorted(
            self.all_rows,
            key=lambda r: (
                (1 if r.get("high_priv_gate_present") else 0) if prefer_no_admin else 0,
                -(int(r.get("score", 0))),
            ),
        )

        out: list[dict] = []
        for r in ranked:
            cats = str(r.get("categories", ""))
            no_admin = not bool(r.get("high_priv_gate_present"))
            slug = Path(str(r.get("plugin_zip", ""))).stem.lower()
            installs = self.installs_cache.get(slug)

            if cat_filter == "NO_ADMIN_GATE" and not no_admin:
                continue
            elif cat_filter not in ("ALL", "NO_ADMIN_GATE") and cat_filter not in cats.upper():
                continue

            if not self._matches_install_filter(installs, cats):
                continue

            if query:
                haystack = (
                    f"{r.get('plugin_zip', '')} {cats} {r.get('file', '')} "
                    f"{r.get('entry_points', '')} {r.get('high_threat_sinks', '')} {r.get('sqli_sinks', '')}"
                ).lower()
                if query not in haystack:
                    continue

            out.append(r)
        return out

    def _update_summary(self, shown_rows: list[dict]) -> None:
        total = len(self.all_rows)
        unique_zips = len({str(r.get("plugin_zip", "")) for r in self.all_rows if r.get("plugin_zip")})
        ht_count = sum(1 for r in self.all_rows if "HIGH_THREAT" in str(r.get("categories", "")))
        sqli_count = sum(1 for r in self.all_rows if "SQLI" in str(r.get("categories", "")))
        xss_count = sum(1 for r in self.all_rows if "STORED_XSS" in str(r.get("categories", "")))
        no_admin_count = sum(1 for r in self.all_rows if not r.get("high_priv_gate_present"))

        total_phpstan = sum(c[0] for c in self.static_counts_cache.values() if isinstance(c[0], int))
        total_psalm = sum(c[1] for c in self.static_counts_cache.values() if isinstance(c[1], int))
        analyzed_plugins = len(self.static_counts_cache)

        self.summary_var.set(
            f"Summary: {total} hits / {unique_zips} zips (Shown: {len(shown_rows)}) | "
            f"No-Admin: {no_admin_count} | HT: {ht_count} | SQLi: {sqli_count} | XSS: {xss_count} | "
            f"Static ({analyzed_plugins} plugins): PHPStan={total_phpstan}, Psalm={total_psalm}"
        )

    def load_candidates(self) -> None:
        self._load_installs_cache()
        self.refresh_static_counts()
        cand_json = os.path.join(self.out_dir_var.get().strip(), "candidates.json")
        if not os.path.isfile(cand_json):
            self.summary_var.set("Summary: candidates.json not found yet — run Stage 1 (pyprescan.py).")
            return

        try:
            data = json.loads(Path(cand_json).read_text(encoding="utf-8"))
            self.all_rows = data if isinstance(data, list) else []
        except Exception:
            self.all_rows = []

        self.refresh_candidate_table()

    def refresh_candidate_table(self) -> None:
        for item in self.tree.get_children():
            self.tree.delete(item)

        filtered = self._filtered_rows()
        self._update_summary(filtered)

        for r in filtered[:300]:
            zname = str(r.get("plugin_zip", ""))
            slug = Path(zname).stem.lower()
            installs = self.installs_cache.get(slug)
            installs_str = f"{installs:,}" if isinstance(installs, int) else ("N/A" if slug in self.installs_cache else "-")
            no_admin = "YES" if not r.get("high_priv_gate_present") else "no"
            p_cnt, s_cnt = self.static_counts_cache.get(slug, (None, None))
            p_str = str(p_cnt) if isinstance(p_cnt, int) else "-"
            s_str = str(s_cnt) if isinstance(s_cnt, int) else "-"

            self.tree.insert(
                "",
                tk.END,
                values=(r.get("score", 0), installs_str, zname, r.get("categories", ""), no_admin, p_str, s_str, r.get("file", "")),
            )

    def export_shortlist_csv(self) -> None:
        filtered = self._filtered_rows()
        if not filtered:
            messagebox.showinfo("Nothing to Export", "No candidates match the current filters.")
            return

        default_path = os.path.join(self.out_dir_var.get().strip(), "shortlist_candidates.csv")
        dest = filedialog.asksaveasfilename(
            initialdir=os.path.dirname(default_path),
            initialfile="shortlist_candidates.csv",
            defaultextension=".csv",
            filetypes=[("CSV files", "*.csv"), ("All files", "*.*")],
        )
        if not dest:
            return

        fieldnames = [
            "score",
            "active_installs",
            "plugin_zip",
            "categories",
            "no_admin_gate",
            "phpstan_issues",
            "psalm_issues",
            "entry_points",
            "high_threat_sinks",
            "sqli_sinks",
            "file",
        ]

        try:
            with open(dest, "w", newline="", encoding="utf-8") as f:
                writer = csv.DictWriter(f, fieldnames=fieldnames)
                writer.writeheader()
                for r in filtered:
                    slug = Path(str(r.get("plugin_zip", ""))).stem.lower()
                    installs = self.installs_cache.get(slug)
                    p_cnt, s_cnt = self.static_counts_cache.get(slug, (None, None))
                    writer.writerow(
                        {
                            "score": r.get("score", 0),
                            "active_installs": installs if isinstance(installs, int) else "",
                            "plugin_zip": r.get("plugin_zip", ""),
                            "categories": r.get("categories", ""),
                            "no_admin_gate": "YES" if not r.get("high_priv_gate_present") else "no",
                            "phpstan_issues": p_cnt if isinstance(p_cnt, int) else "",
                            "psalm_issues": s_cnt if isinstance(s_cnt, int) else "",
                            "entry_points": r.get("entry_points", ""),
                            "high_threat_sinks": r.get("high_threat_sinks", ""),
                            "sqli_sinks": r.get("sqli_sinks", ""),
                            "file": r.get("file", ""),
                        }
                    )
            self.append_log(f"[+] Exported {len(filtered)} shortlisted rows to: {dest}\n")
            messagebox.showinfo("Export Complete", f"Exported {len(filtered)} rows to:\n{dest}")
        except Exception as exc:
            messagebox.showerror("Export Error", f"Failed to write CSV:\n{exc}")

    def use_selected_candidate(self) -> None:
        sel = self.tree.selection()
        if not sel:
            return
        vals = self.tree.item(sel[0], "values")
        if len(vals) >= 3:
            slug = Path(str(vals[2])).stem
            pdir = os.path.join(self.out_dir_var.get().strip(), "extracted", slug)
            if os.path.isdir(pdir):
                self.target_plugin_var.set(pdir)
                self.append_log(f"[*] Selected target folder: {pdir}\n")


if __name__ == "__main__":
    app = WPAuditGUI()
    app.mainloop()
