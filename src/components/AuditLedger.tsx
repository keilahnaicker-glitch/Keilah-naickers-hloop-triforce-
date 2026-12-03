import { useState } from 'react';
import type { ActionRecord, RunMetadata } from '../types.ts';

interface AuditLedgerProps {
  runs: RunMetadata[];
  activeRunId: string | null;
  onSelectRun: (runId: string) => void;
  actions: ActionRecord[];
  lastRunPointer: Record<string, unknown> | null;
}

export function AuditLedger({
  runs,
  activeRunId,
  onSelectRun,
  actions,
  lastRunPointer,
}: AuditLedgerProps) {
  const [viewMode, setViewMode] = useState<'actions' | 'last_run'>('actions');
  const [stageFilter, setStageFilter] = useState<string>('ALL');

  const filteredActions =
    stageFilter === 'ALL'
      ? actions
      : actions.filter((a) => a.stage === stageFilter);

  return (
    <section
      id="audit-ledger"
      className="bg-white border border-slate-200 rounded-xl p-6 md:p-8"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-100">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Immutable Action Ledger &amp; Run History
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            Every action writes an append-only record (R15) and updates{' '}
            <code className="font-mono">last_run.json</code> without overwriting prior run outputs (R3).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {runs.length > 0 && (
            <label className="flex items-center gap-2 text-xs text-slate-600">
              <span>Run:</span>
              <select
                value={activeRunId ?? ''}
                onChange={(e) => onSelectRun(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20"
              >
                {runs.map((r) => (
                  <option key={r.runId} value={r.runId}>
                    {r.runId} · Plan:{r.stages.PLAN.status} / Design:{r.stages.DESIGN.status} / Build:{r.stages.BUILD.status}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('actions')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'actions'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Action Records ({actions.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('last_run')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'last_run'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              last_run.json
            </button>
          </div>
        </div>
      </div>

      {viewMode === 'actions' ? (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
            {(['ALL', 'INPUT', 'PLAN', 'DESIGN', 'BUILD', 'CODE_WRITE'] as const).map((stg) => (
              <button
                key={stg}
                type="button"
                onClick={() => setStageFilter(stg)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  stageFilter === stg
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {stg}
              </button>
            ))}
          </div>

          {filteredActions.length === 0 ? (
            <p className="py-6 text-xs text-slate-500">
              No action records recorded for this filter yet. Create a run above to generate immutable audit records.
            </p>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">UTC Timestamp</th>
                    <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Action ID</th>
                    <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Run ID</th>
                    <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Stage</th>
                    <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap text-right">Attempt</th>
                    <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Checks</th>
                    <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Approval</th>
                    <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Error Code</th>
                    <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredActions.map((act) => {
                    const passed = act.checkResults.filter((c) => c.passed).length;
                    const total = act.checkResults.length;
                    return (
                      <tr key={act.actionId} className="hover:bg-slate-50/70">
                        <td className="px-3.5 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {act.utcTimestamp}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-slate-800 whitespace-nowrap">
                          {act.actionId}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                          {act.runId}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono font-medium text-slate-900 whitespace-nowrap">
                          {act.stage}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono tabular-nums text-slate-700 text-right whitespace-nowrap">
                          {act.attempt}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {passed}/{total}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                          {act.approvalDecision}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                          {act.errorCode ?? '—'}
                        </td>
                        <td
                          className={`px-3.5 py-2.5 font-semibold whitespace-nowrap ${
                            act.status === 'DONE' || act.status === 'APPROVED'
                              ? 'text-emerald-700'
                              : act.status === 'NEEDS_HUMAN'
                                ? 'text-amber-700'
                                : act.status === 'FAILED'
                                  ? 'text-red-700'
                                  : 'text-slate-700'
                          }`}
                        >
                          {act.status}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-4">
          <pre className="rounded-lg border border-slate-200 bg-slate-950 p-4 text-xs font-mono text-slate-100 overflow-x-auto leading-relaxed">
            {lastRunPointer
              ? JSON.stringify(lastRunPointer, null, 2)
              : '// runs/last_run.json will be created after the first action.'}
          </pre>
        </div>
      )}
    </section>
  );
}
