import { CheckCircle2, Play, Save, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { TriForgeSettings, VerificationSuiteReport } from '../types.ts';

interface GovernancePanelProps {
  settings: TriForgeSettings | null;
  onUpdateGovernance: (patch: {
    clientOwner: string;
    supportOwner: string;
    budgetApproved: boolean;
    retentionDays: number;
  }) => Promise<void>;
  onRunVerification: () => Promise<void>;
  verifying: boolean;
  verificationReport: VerificationSuiteReport | null;
}

export function GovernancePanel({
  settings,
  onUpdateGovernance,
  onRunVerification,
  verifying,
  verificationReport,
}: GovernancePanelProps) {
  const [clientOwner, setClientOwner] = useState('');
  const [supportOwner, setSupportOwner] = useState('');
  const [budgetApproved, setBudgetApproved] = useState(false);
  const [retentionDays, setRetentionDays] = useState(30);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setClientOwner(settings.governance.clientOwner);
    setSupportOwner(settings.governance.supportOwner);
    setBudgetApproved(settings.governance.budgetApproved);
    setRetentionDays(settings.governance.retentionDays);
  }, [settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    try {
      await onUpdateGovernance({
        clientOwner,
        supportOwner,
        budgetApproved,
        retentionDays,
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      id="governance-rules"
      className="bg-white border border-slate-200 rounded-xl p-6 md:p-8 space-y-8"
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Configuration &amp; Settings File (R14)
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            Single authoritative configuration loaded from <code className="font-mono">settings.json</code>.
            API keys remain in environment secrets and are ignored by Git.
          </p>

          {settings && (
            <dl className="mt-4 border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
              <div className="flex items-center justify-between px-4 py-2.5">
                <dt className="text-slate-500">Configured Model ID</dt>
                <dd className="font-mono font-medium text-slate-900">{settings.modelId}</dd>
              </div>
              <div className="flex items-center justify-between px-4 py-2.5">
                <dt className="text-slate-500">Max Model Attempts per Stage (R7)</dt>
                <dd className="font-mono tabular-nums font-medium text-slate-900">
                  {settings.maxAttempts}
                </dd>
              </div>
              <div className="flex items-center justify-between px-4 py-2.5">
                <dt className="text-slate-500">Idea Input Character Limit (R1)</dt>
                <dd className="font-mono tabular-nums font-medium text-slate-900">
                  {settings.inputMaxChars.toLocaleString()}
                </dd>
              </div>
              <div className="flex items-center justify-between px-4 py-2.5">
                <dt className="text-slate-500">Local Run Root (R2)</dt>
                <dd className="font-mono font-medium text-slate-900">{settings.runRoot}/</dd>
              </div>
              <div className="flex items-start justify-between gap-4 px-4 py-2.5">
                <dt className="text-slate-500 shrink-0">Allowlisted Extensions (R2)</dt>
                <dd className="font-mono text-right text-slate-800">
                  {settings.allowedExtensions.join(', ')}
                </dd>
              </div>
            </dl>
          )}
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Operating Governance &amp; POPIA Controls
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            Client owner, H9loop support owner, budget approval, and retention schedule.
            POPIA approval is required before any non-fictional client data.
          </p>

          <form onSubmit={handleSave} className="mt-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-xs font-medium text-slate-700">
                Client Owner
                <input
                  type="text"
                  value={clientOwner}
                  onChange={(e) => setClientOwner(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20"
                />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                H9loop Support Owner
                <input
                  type="text"
                  value={supportOwner}
                  onChange={(e) => setSupportOwner(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <label className="block text-xs font-medium text-slate-700">
                Retention Policy (Days)
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(Number(e.target.value) || 30)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700/20"
                />
              </label>

              <label className="inline-flex items-center gap-2 py-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={budgetApproved}
                  onChange={(e) => setBudgetApproved(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                />
                <span>Budget &amp; retention schedule approved</span>
              </label>
            </div>

            <div className="flex items-center gap-3 pt-1">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-900 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{saving ? 'Saving...' : 'Save Governance'}</span>
              </button>
              {savedNotice && (
                <span className="text-xs font-medium text-emerald-700">
                  Updated settings.json
                </span>
              )}
            </div>
          </form>
        </div>
      </div>

      <div className="pt-6 border-t border-slate-100">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Acceptance Criteria Verification (R1–R15)
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Executes deterministic backend tests against the pipeline engine using the offline fake test model.
            </p>
          </div>
          <button
            type="button"
            onClick={onRunVerification}
            disabled={verifying}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:bg-slate-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{verifying ? 'Running R1–R15 Checks...' : 'Run R1–R15 Verification Suite'}</span>
          </button>
        </div>

        {verificationReport && (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span
                className={`font-semibold ${
                  verificationReport.allPassed ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {verificationReport.passedCount} / {verificationReport.totalCount} rules passed
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-500">
                Executed {verificationReport.executedUtc}
              </span>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Rule</th>
                    <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Result</th>
                    <th className="px-3.5 py-2.5 font-semibold">Acceptance Criterion</th>
                    <th className="px-3.5 py-2.5 font-semibold">Measured Evidence</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {verificationReport.results.map((r) => (
                    <tr key={r.ruleId}>
                      <td className="px-3.5 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {r.ruleId}
                      </td>
                      <td className="px-3.5 py-2.5 whitespace-nowrap">
                        {r.passed ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Pass</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Fail</span>
                          </span>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 text-slate-800">{r.criterion}</td>
                      <td className="px-3.5 py-2.5 font-mono text-slate-600">{r.evidence}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
