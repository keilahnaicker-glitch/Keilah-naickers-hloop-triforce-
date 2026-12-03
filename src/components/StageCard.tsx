import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileCode2,
  Loader2,
  Lock,
  Play,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { StageStateSummary, StageStatus } from '../types.ts';

interface StageCardProps {
  indexLabel: string;
  title: string;
  subtitle: string;
  artifactName: string;
  stageState: StageStateSummary | null;
  running: boolean;
  approving: boolean;
  materializing?: boolean;
  canRun: boolean;
  runDisabledReason?: string;
  canApprove: boolean;
  approveLabel?: string;
  canInspect: boolean;
  onRun: () => void;
  onApprove: () => void;
  onInspect: () => void;
  // Build stage R11 code materialization controls
  isBuildStage?: boolean;
  codeMaterialized?: boolean;
  materializedCount?: number;
  onMaterialize?: () => void;
  onPreviewApp?: () => void;
}

function getStatusPresentation(status: StageStatus | 'NO_RUN') {
  switch (status) {
    case 'APPROVED':
      return {
        label: 'Approved',
        colorClass: 'text-emerald-700',
        Icon: ShieldCheck,
      };
    case 'DONE':
      return {
        label: 'Done',
        colorClass: 'text-emerald-700',
        Icon: CheckCircle2,
      };
    case 'RUNNING':
      return {
        label: 'Running',
        colorClass: 'text-blue-700',
        Icon: Loader2,
      };
    case 'READY':
      return {
        label: 'Ready',
        colorClass: 'text-blue-700',
        Icon: Play,
      };
    case 'NEEDS_HUMAN':
      return {
        label: 'Needs Human',
        colorClass: 'text-amber-700',
        Icon: AlertTriangle,
      };
    case 'FAILED':
      return {
        label: 'Failed',
        colorClass: 'text-red-700',
        Icon: XCircle,
      };
    case 'LOCKED':
    case 'NO_RUN':
    default:
      return {
        label: status === 'NO_RUN' ? 'Awaiting Run' : 'Locked',
        colorClass: 'text-slate-500',
        Icon: Lock,
      };
  }
}

export function StageCard({
  indexLabel,
  title,
  subtitle,
  artifactName,
  stageState,
  running,
  approving,
  materializing = false,
  canRun,
  runDisabledReason,
  canApprove,
  approveLabel = 'Approve',
  canInspect,
  onRun,
  onApprove,
  onInspect,
  isBuildStage = false,
  codeMaterialized = false,
  materializedCount = 0,
  onMaterialize,
  onPreviewApp,
}: StageCardProps) {
  const effectiveStatus: StageStatus | 'NO_RUN' = running
    ? 'RUNNING'
    : stageState?.status ?? 'NO_RUN';
  const { label, colorClass, Icon } = getStatusPresentation(effectiveStatus);

  const checks = stageState?.lastChecks ?? [];
  const passedChecks = checks.filter((c) => c.passed).length;
  const failedChecks = checks.filter((c) => !c.passed);

  return (
    <article className="flex flex-col justify-between bg-white border border-slate-200 rounded-xl p-6">
      <div>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold text-slate-900">
              {indexLabel}. {title}
            </h2>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              {subtitle}
            </p>
          </div>
          <div
            className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${colorClass}`}
          >
            <Icon
              className={`h-4 w-4 ${effectiveStatus === 'RUNNING' ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{label}</span>
          </div>
        </div>

        <dl className="mt-5 pt-4 border-t border-slate-100 grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
          <div>
            <dt className="text-slate-500">Output artifact</dt>
            <dd className="mt-0.5 font-mono text-slate-900 truncate" title={artifactName}>
              {artifactName}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Model attempts</dt>
            <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
              {stageState ? `${stageState.attemptsUsed} / ${stageState.maxAttempts}` : '0 / 2'}
            </dd>
          </div>
          <div className="col-span-2">
            <dt className="text-slate-500">Deterministic checks (R6)</dt>
            <dd className="mt-0.5 text-slate-800">
              {checks.length === 0 ? (
                <span className="text-slate-500">Not executed yet</span>
              ) : failedChecks.length === 0 ? (
                <span className="font-medium text-emerald-700 tabular-nums">
                  {passedChecks} / {checks.length} checks passed
                </span>
              ) : (
                <span className="font-medium text-red-700 tabular-nums">
                  {failedChecks.length} failed ({failedChecks.map((c) => c.checkId).join(', ')})
                </span>
              )}
            </dd>
          </div>
        </dl>

        {stageState?.lastErrorCode && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
            <p className="font-mono font-semibold">{stageState.lastErrorCode}</p>
            {stageState.lastErrorDetail && (
              <p className="mt-1 text-amber-900 leading-relaxed break-words">
                {stageState.lastErrorDetail}
              </p>
            )}
          </div>
        )}

        {!canRun && runDisabledReason && !stageState?.approved && effectiveStatus === 'LOCKED' && (
          <p className="mt-4 text-xs text-slate-500 leading-relaxed">
            {runDisabledReason}
          </p>
        )}
      </div>

      <div className="mt-6 pt-4 border-t border-slate-100 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRun}
            disabled={!canRun || running}
            title={!canRun ? runDisabledReason : `Run ${title}`}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
          >
            {running ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{running ? 'Running...' : 'Run'}</span>
          </button>

          <button
            type="button"
            onClick={onApprove}
            disabled={!canApprove || approving}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-emerald-700 text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {stageState?.approved
                ? 'Approved'
                : approving
                  ? 'Approving...'
                  : approveLabel}
            </span>
          </button>

          <button
            type="button"
            onClick={onInspect}
            disabled={!canInspect}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700 bg-white hover:bg-slate-50 disabled:bg-slate-50 disabled:text-slate-400 disabled:border-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed ml-auto"
          >
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Inspect</span>
          </button>
        </div>

        {isBuildStage && (
          <div className="pt-3 border-t border-slate-100 flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">Code Materialization Gate (R11)</span>
              <span className="font-mono text-slate-600 tabular-nums">
                {codeMaterialized
                  ? `${materializedCount} files written`
                  : stageState?.approved
                    ? 'Ready to write'
                    : 'Awaiting approval'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!codeMaterialized ? (
                <button
                  type="button"
                  onClick={onMaterialize}
                  disabled={!stageState?.approved || materializing}
                  title={
                    stageState?.approved
                      ? 'Write approved code files into local run folder'
                      : 'Build plan approval required before writing code files (R11)'
                  }
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:bg-slate-200 disabled:text-slate-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
                >
                  <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {materializing ? 'Writing Code Files...' : 'Write Approved Code Files'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onPreviewApp}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Preview Reviewable Web App</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
