import React, { useState } from 'react';
import { Lock, Moon, ShieldCheck, Sun } from 'lucide-react';

interface AuthGateProps {
  darkMode: boolean;
  onToggleTheme: () => void;
  onSignIn: () => Promise<void>;
}

export const AuthGate: React.FC<AuthGateProps> = ({ darkMode, onToggleTheme, onSignIn }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSignIn = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSignIn();
    } catch (err: any) {
      setError(err?.message || 'Sign-in could not be completed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
          <div className="text-sm font-semibold tracking-tight">WP Audit Workbench</div>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle color theme"
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            {darkMode ? 'Light' : 'Dark'}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 space-y-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-mono text-slate-500 dark:text-slate-400">
              <ShieldCheck className="h-4 w-4 text-slate-700 dark:text-slate-300" />
              WordPress Security Triage &amp; Static Analysis
            </div>
            <h1 className="text-lg font-semibold tracking-tight">
              Sign in to access your audit workspace
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Your scanned plugin candidates, normalized findings, WordPress.org scope cache,
              triage checklists, and researcher notes sync privately to your account across sessions.
            </p>
          </div>

          {error && (
            <div className="rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={handleSignIn}
            className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-slate-900 dark:bg-slate-100 px-4 py-2.5 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-50"
          >
            <Lock className="h-3.5 w-3.5" />
            {busy ? 'Signing in...' : 'Continue with Google'}
          </button>
        </div>
      </main>
    </div>
  );
};
