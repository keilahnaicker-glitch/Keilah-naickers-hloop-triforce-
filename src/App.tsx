import { AlertTriangle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { AuditLedger } from './components/AuditLedger.tsx';
import { GovernancePanel } from './components/GovernancePanel.tsx';
import { IdeaIntake } from './components/IdeaIntake.tsx';
import { InspectDrawer, type InspectTarget } from './components/InspectDrawer.tsx';
import { StageCard } from './components/StageCard.tsx';
import { TopBar } from './components/TopBar.tsx';
import type {
  ActionRecord,
  ModelMode,
  RunDetailResponse,
  RunMetadata,
  TriForgeSettings,
  VerificationSuiteReport,
} from './types.ts';

interface ApiErrorPayload {
  errorCode?: string;
  message?: string;
}

export default function App() {
  const [settings, setSettings] = useState<TriForgeSettings | null>(null);
  const [geminiConfigured, setGeminiConfigured] = useState(false);

  const [ideaText, setIdeaText] = useState('');
  const [modelMode, setModelMode] = useState<ModelMode>('gemini');
  const [popiaConfirmed, setPopiaConfirmed] = useState(true);

  const [runs, setRuns] = useState<RunMetadata[]>([]);
  const [lastRunPointer, setLastRunPointer] = useState<Record<string, unknown> | null>(null);
  const [recentActions, setRecentActions] = useState<ActionRecord[]>([]);
  const [activeRun, setActiveRun] = useState<RunDetailResponse | null>(null);

  const [creatingRun, setCreatingRun] = useState(false);
  const [runningStage, setRunningStage] = useState<'PLAN' | 'DESIGN' | 'BUILD' | null>(null);
  const [approvingStage, setApprovingStage] = useState<'PLAN' | 'DESIGN' | 'BUILD_PLAN' | null>(null);
  const [materializing, setMaterializing] = useState(false);

  const [inputError, setInputError] = useState<string | null>(null);
  const [stageError, setStageError] = useState<string | null>(null);

  const [inspectOpen, setInspectOpen] = useState(false);
  const [inspectTarget, setInspectTarget] = useState<InspectTarget>('PLAN');

  const [verifying, setVerifying] = useState(false);
  const [verificationReport, setVerificationReport] = useState<VerificationSuiteReport | null>(null);

  const loadSettingsAndRuns = useCallback(async (preferredRunId?: string) => {
    const [settingsRes, runsRes] = await Promise.all([
      fetch('/api/settings'),
      fetch('/api/runs'),
    ]);
    if (settingsRes.ok) {
      const sData = (await settingsRes.json()) as {
        settings: TriForgeSettings;
        geminiConfigured: boolean;
      };
      setSettings(sData.settings);
      setGeminiConfigured(sData.geminiConfigured);
    }
    if (runsRes.ok) {
      const rData = (await runsRes.json()) as {
        runs: RunMetadata[];
        lastRun: Record<string, unknown> | null;
        recentActions: ActionRecord[];
      };
      setRuns(rData.runs);
      setLastRunPointer(rData.lastRun);
      setRecentActions(rData.recentActions);

      const targetId = preferredRunId ?? rData.runs[0]?.runId;
      if (targetId) {
        const detailRes = await fetch(`/api/runs/${encodeURIComponent(targetId)}`);
        if (detailRes.ok) {
          const detail = (await detailRes.json()) as RunDetailResponse;
          setActiveRun(detail);
        }
      }
    }
  }, []);

  useEffect(() => {
    void loadSettingsAndRuns();
  }, [loadSettingsAndRuns]);

  const selectRun = async (runId: string) => {
    setStageError(null);
    const res = await fetch(`/api/runs/${encodeURIComponent(runId)}`);
    if (res.ok) {
      const detail = (await res.json()) as RunDetailResponse;
      setActiveRun(detail);
    }
  };

  const handleNewRunFocus = () => {
    setIdeaText('');
    setInputError(null);
    setStageError(null);
    const el = document.getElementById('idea-textarea');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el?.focus();
  };

  const handleCreateRun = async () => {
    setInputError(null);
    setStageError(null);
    setCreatingRun(true);
    try {
      const res = await fetch('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ideaText,
          modelMode,
          popiaPracticeConfirmed: popiaConfirmed,
        }),
      });
      const payload = (await res.json()) as RunDetailResponse | ApiErrorPayload;
      if (!res.ok) {
        const err = payload as ApiErrorPayload;
        setInputError(`${err.errorCode ?? 'ERROR'}: ${err.message ?? 'Rejected input.'}`);
        await loadSettingsAndRuns(activeRun?.metadata.runId);
        return;
      }
      const created = payload as RunDetailResponse;
      setActiveRun(created);
      await loadSettingsAndRuns(created.metadata.runId);
    } finally {
      setCreatingRun(false);
    }
  };

  const handleRunStage = async (stage: 'PLAN' | 'DESIGN' | 'BUILD') => {
    if (!activeRun) return;
    setStageError(null);
    setRunningStage(stage);
    try {
      const endpoint = `/api/runs/${encodeURIComponent(activeRun.metadata.runId)}/${stage.toLowerCase()}`;
      const res = await fetch(endpoint, { method: 'POST' });
      const payload = (await res.json()) as RunDetailResponse | ApiErrorPayload;
      if (!res.ok) {
        const err = payload as ApiErrorPayload;
        setStageError(`${err.errorCode ?? 'ERROR'}: ${err.message ?? 'Stage failed.'}`);
        await loadSettingsAndRuns(activeRun.metadata.runId);
        return;
      }
      const updated = payload as RunDetailResponse;
      setActiveRun(updated);
      await loadSettingsAndRuns(updated.metadata.runId);
    } finally {
      setRunningStage(null);
    }
  };

  const handleApproveStage = async (stage: 'PLAN' | 'DESIGN' | 'BUILD_PLAN') => {
    if (!activeRun) return;
    setStageError(null);
    setApprovingStage(stage);
    try {
      const res = await fetch(
        `/api/runs/${encodeURIComponent(activeRun.metadata.runId)}/approve`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            stage,
            approvedBy: settings?.governance.clientOwner,
          }),
        }
      );
      const payload = (await res.json()) as RunDetailResponse | ApiErrorPayload;
      if (!res.ok) {
        const err = payload as ApiErrorPayload;
        setStageError(`${err.errorCode ?? 'ERROR'}: ${err.message ?? 'Approval failed.'}`);
        return;
      }
      const updated = payload as RunDetailResponse;
      setActiveRun(updated);
      await loadSettingsAndRuns(updated.metadata.runId);
    } finally {
      setApprovingStage(null);
    }
  };

  const handleMaterialize = async () => {
    if (!activeRun) return;
    setStageError(null);
    setMaterializing(true);
    try {
      const res = await fetch(
        `/api/runs/${encodeURIComponent(activeRun.metadata.runId)}/materialize`,
        { method: 'POST' }
      );
      const payload = (await res.json()) as RunDetailResponse | ApiErrorPayload;
      if (!res.ok) {
        const err = payload as ApiErrorPayload;
        setStageError(`${err.errorCode ?? 'ERROR'}: ${err.message ?? 'Materialization failed.'}`);
        await loadSettingsAndRuns(activeRun.metadata.runId);
        return;
      }
      const updated = payload as RunDetailResponse;
      setActiveRun(updated);
      await loadSettingsAndRuns(updated.metadata.runId);
    } finally {
      setMaterializing(false);
    }
  };

  const handleUpdateGovernance = async (patch: {
    clientOwner: string;
    supportOwner: string;
    budgetApproved: boolean;
    retentionDays: number;
  }) => {
    const res = await fetch('/api/settings/governance', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      const data = (await res.json()) as { settings: TriForgeSettings };
      setSettings(data.settings);
    }
  };

  const handleRunVerification = async () => {
    setVerifying(true);
    try {
      const res = await fetch('/api/verify-rules', { method: 'POST' });
      if (res.ok) {
        const report = (await res.json()) as VerificationSuiteReport;
        setVerificationReport(report);
        await loadSettingsAndRuns(activeRun?.metadata.runId);
      }
    } finally {
      setVerifying(false);
    }
  };

  const openInspector = (target: InspectTarget) => {
    setInspectTarget(target);
    setInspectOpen(true);
  };

  const planState = activeRun?.metadata.stages.PLAN ?? null;
  const designState = activeRun?.metadata.stages.DESIGN ?? null;
  const buildState = activeRun?.metadata.stages.BUILD ?? null;

  const needsHumanStages = (['PLAN', 'DESIGN', 'BUILD'] as const).filter(
    (s) => activeRun?.metadata.stages[s].status === 'NEEDS_HUMAN'
  );

  const displayedActions = activeRun ? activeRun.actions : recentActions;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <TopBar onNewRun={handleNewRunFocus} />

      <main className="mx-auto max-w-7xl px-6 py-8 space-y-8">
        <IdeaIntake
          ideaText={ideaText}
          onIdeaChange={setIdeaText}
          modelMode={modelMode}
          onModelModeChange={setModelMode}
          popiaConfirmed={popiaConfirmed}
          onPopiaChange={setPopiaConfirmed}
          onCreateRun={handleCreateRun}
          creating={creatingRun}
          inputError={inputError}
          settings={settings}
          geminiConfigured={geminiConfigured}
          activeRunMeta={activeRun?.metadata ?? null}
        />

        {needsHumanStages.length > 0 && activeRun && (
          <section
            role="alert"
            className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-amber-950"
          >
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1.5 text-xs">
                  <h2 className="font-display text-sm font-bold text-amber-950">
                    NEEDS HUMAN — Pipeline halted for consultant review
                  </h2>
                  {needsHumanStages.map((stg) => {
                    const info = activeRun.metadata.stages[stg];
                    return (
                      <p key={stg} className="leading-relaxed">
                        <span className="font-mono font-semibold">{stg}</span> stopped at attempt{' '}
                        <span className="font-mono tabular-nums">
                          {info.attemptsUsed}/{info.maxAttempts}
                        </span>{' '}
                        with code <span className="font-mono font-semibold">{info.lastErrorCode}</span>
                        {info.lastErrorDetail ? ` — ${info.lastErrorDetail}` : ''}
                      </p>
                    );
                  })}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIdeaText(activeRun.ideaText);
                  setInputError(null);
                  setStageError(null);
                  const el = document.getElementById('idea-textarea');
                  el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  el?.focus();
                }}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-amber-400 bg-white text-amber-950 hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Start New Run with Idea
              </button>
            </div>
          </section>
        )}

        {stageError && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-5 py-3.5 text-xs text-red-900"
          >
            <span className="font-semibold">Stage Gate Blocked: </span>
            <span>{stageError}</span>
          </div>
        )}

        <section id="pipeline-stages" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Three-Stage Pipeline (No Chat Memory · Immutable Artifacts)
            </h2>
            <p className="text-xs text-slate-500">
              Each stage reads only validated upstream JSON files and requires recorded approval before advancing.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
            <StageCard
              indexLabel="01"
              title="Plan Stage"
              subtitle="Reads plain-text idea data and writes validated feature list F1..Fn with MUST/SHOULD/COULD priorities."
              artifactName={planState?.artifactFile ?? 'plan.json'}
              stageState={planState}
              running={runningStage === 'PLAN'}
              approving={approvingStage === 'PLAN'}
              canRun={
                Boolean(activeRun) &&
                (planState?.status === 'READY' || planState?.status === 'FAILED') &&
                (planState?.attemptsUsed ?? 0) < (planState?.maxAttempts ?? 2)
              }
              runDisabledReason={
                !activeRun
                  ? 'Create a run first.'
                  : planState?.status === 'APPROVED' || planState?.status === 'DONE'
                    ? 'Plan output is immutable once DONE.'
                    : 'Stage cannot run in current state.'
              }
              canApprove={Boolean(activeRun) && planState?.status === 'DONE'}
              approveLabel="Approve Plan"
              canInspect={Boolean(activeRun) && ((planState?.attemptsUsed ?? 0) > 0 || Boolean(activeRun?.plan))}
              onRun={() => void handleRunStage('PLAN')}
              onApprove={() => void handleApproveStage('PLAN')}
              onInspect={() => openInspector('PLAN')}
            />

            <StageCard
              indexLabel="02"
              title="Design Stage"
              subtitle="Reads only approved plan.json and defines screens, data model, and full MUST feature traceability."
              artifactName={designState?.artifactFile ?? 'design.json'}
              stageState={designState}
              running={runningStage === 'DESIGN'}
              approving={approvingStage === 'DESIGN'}
              canRun={
                Boolean(activeRun) &&
                Boolean(planState?.approved) &&
                (designState?.status === 'READY' || designState?.status === 'FAILED') &&
                (designState?.attemptsUsed ?? 0) < (designState?.maxAttempts ?? 2)
              }
              runDisabledReason="Disabled until Plan approval is recorded for this run (R9)."
              canApprove={Boolean(activeRun) && designState?.status === 'DONE'}
              approveLabel="Approve Design"
              canInspect={Boolean(activeRun) && ((designState?.attemptsUsed ?? 0) > 0 || Boolean(activeRun?.design))}
              onRun={() => void handleRunStage('DESIGN')}
              onApprove={() => void handleApproveStage('DESIGN')}
              onInspect={() => openInspector('DESIGN')}
            />

            <StageCard
              indexLabel="03"
              title="Build Stage"
              subtitle="Reads approved plan.json + design.json and writes proposed build_manifest.json before any code is written."
              artifactName={buildState?.artifactFile ?? 'build_manifest.json'}
              stageState={buildState}
              running={runningStage === 'BUILD'}
              approving={approvingStage === 'BUILD_PLAN'}
              materializing={materializing}
              canRun={
                Boolean(activeRun) &&
                Boolean(designState?.approved) &&
                (buildState?.status === 'READY' || buildState?.status === 'FAILED') &&
                (buildState?.attemptsUsed ?? 0) < (buildState?.maxAttempts ?? 2)
              }
              runDisabledReason="Disabled until Design approval is recorded for this run (R10)."
              canApprove={Boolean(activeRun) && buildState?.status === 'DONE'}
              approveLabel="Approve Build Plan"
              canInspect={Boolean(activeRun) && ((buildState?.attemptsUsed ?? 0) > 0 || Boolean(activeRun?.buildManifest))}
              onRun={() => void handleRunStage('BUILD')}
              onApprove={() => void handleApproveStage('BUILD_PLAN')}
              onInspect={() => openInspector('BUILD')}
              isBuildStage
              codeMaterialized={Boolean(activeRun?.metadata.codeMaterialized)}
              materializedCount={activeRun?.metadata.materializedFiles.length ?? 0}
              onMaterialize={() => void handleMaterialize()}
              onPreviewApp={() => openInspector('PREVIEW')}
            />
          </div>
        </section>

        <AuditLedger
          runs={runs}
          activeRunId={activeRun?.metadata.runId ?? null}
          onSelectRun={(rid) => void selectRun(rid)}
          actions={displayedActions}
          lastRunPointer={lastRunPointer}
        />

        <GovernancePanel
          settings={settings}
          onUpdateGovernance={handleUpdateGovernance}
          onRunVerification={handleRunVerification}
          verifying={verifying}
          verificationReport={verificationReport}
        />
      </main>

      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="mx-auto max-w-7xl px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <span>
            H9loop TriForge · Practice-case consultant pipeline · Local run root only
          </span>
          <span>
            No external email, CRM, or live client deployment integrations
          </span>
        </div>
      </footer>

      <InspectDrawer
        open={inspectOpen}
        target={inspectTarget}
        runDetail={activeRun}
        onClose={() => setInspectOpen(false)}
        onChangeTarget={setInspectTarget}
      />
    </div>
  );
}
