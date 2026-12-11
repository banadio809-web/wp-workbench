import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { ConsoleLogEntry } from '../types.ts';

interface ConsoleViewProps {
  logs: ConsoleLogEntry[];
  onClearLogs: () => void;
}

export const ConsoleView: React.FC<ConsoleViewProps> = ({ logs, onClearLogs }) => {
  const [levelFilter, setLevelFilter] = useState<'ALL' | 'info' | 'success' | 'warn' | 'error'>('ALL');

  const visibleLogs = logs.filter((l) => levelFilter === 'ALL' || l.level === levelFilter);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-semibold">Activity &amp; Scan Event Log</h2>
          <select
            aria-label="Filter log severity"
            value={levelFilter}
            onChange={(e) => setLevelFilter(e.target.value as any)}
            className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs focus:outline-none"
          >
            <option value="ALL">All Events ({logs.length})</option>
            <option value="info">Info</option>
            <option value="success">Success</option>
            <option value="warn">Warnings</option>
            <option value="error">Errors</option>
          </select>
        </div>

        <button
          type="button"
          onClick={onClearLogs}
          disabled={logs.length === 0}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Clear Console
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-xs">
        {visibleLogs.length === 0 ? (
          <div className="px-4 py-12 text-center text-slate-500">
            No workspace events recorded yet. Upload a plugin ZIP, import a report or Tech CSV, or run a WP.org lookup.
          </div>
        ) : (
          <div className="max-h-[580px] overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800/70">
            {visibleLogs.map((entry) => (
              <div key={entry.id} className="flex flex-col sm:flex-row sm:items-baseline gap-2 px-4 py-2.5">
                <span className="shrink-0 text-slate-400 dark:text-slate-500 tabular-nums">{entry.timestamp}</span>
                <span
                  className={
                    entry.level === 'error'
                      ? 'shrink-0 font-semibold text-red-700 dark:text-red-400'
                      : entry.level === 'warn'
                        ? 'shrink-0 font-semibold text-amber-700 dark:text-amber-400'
                        : entry.level === 'success'
                          ? 'shrink-0 font-semibold text-emerald-700 dark:text-emerald-400'
                          : 'shrink-0 text-slate-600 dark:text-slate-400'
                  }
                >
                  [{entry.source}]
                </span>
                <span className="text-slate-800 dark:text-slate-200 break-words">{entry.message}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
