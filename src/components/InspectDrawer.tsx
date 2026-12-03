import { CheckCircle2, ExternalLink, X, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RunDetailResponse } from '../types.ts';

export type InspectTarget = 'PLAN' | 'DESIGN' | 'BUILD' | 'PREVIEW';

interface InspectDrawerProps {
  open: boolean;
  target: InspectTarget;
  runDetail: RunDetailResponse | null;
  onClose: () => void;
  onChangeTarget: (target: InspectTarget) => void;
}

type DrawerTab = 'summary' | 'checks' | 'json' | 'files' | 'preview';

export function InspectDrawer({
  open,
  target,
  runDetail,
  onClose,
  onChangeTarget,
}: InspectDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>('summary');
  const [filesData, setFilesData] = useState<Array<{ relativePath: string; content: string }>>([]);
  const [selectedFileIdx, setSelectedFileIdx] = useState(0);
  const [loadingFiles, setLoadingFiles] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (target === 'PREVIEW') {
      setTab('preview');
    } else {
      setTab('summary');
    }
  }, [open, target]);

  useEffect(() => {
    if (!open || !runDetail?.metadata.codeMaterialized) {
      setFilesData([]);
      return;
    }
    if (tab === 'files') {
      setLoadingFiles(true);
      fetch(`/api/runs/${encodeURIComponent(runDetail.metadata.runId)}/files`)
        .then((r) => r.json())
        .then((data: { files?: Array<{ relativePath: string; content: string }> }) => {
          setFilesData(data.files ?? []);
          setSelectedFileIdx(0);
        })
        .catch(() => setFilesData([]))
        .finally(() => setLoadingFiles(false));
    }
  }, [open, tab, runDetail?.metadata.runId, runDetail?.metadata.codeMaterialized]);

  if (!open || !runDetail) return null;

  const activeStageKey: 'PLAN' | 'DESIGN' | 'BUILD' =
    target === 'PREVIEW' ? 'BUILD' : target;
  const stageState = runDetail.metadata.stages[activeStageKey];
  const stageSnapshots = runDetail.attemptSnapshots.filter((s) => s.stage === activeStageKey);

  const rawJsonPayload =
    activeStageKey === 'PLAN'
      ? runDetail.plan
      : activeStageKey === 'DESIGN'
        ? runDetail.design
        : runDetail.buildManifest;

  const previewEntry = runDetail.buildManifest?.entryFile ?? 'index.html';
  const encodedEntry = previewEntry
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const previewUrl = `/api/runs/${encodeURIComponent(runDetail.metadata.runId)}/preview/${encodedEntry || 'index.html'}`;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/35"
      role="dialog"
      aria-modal="true"
      aria-label="Artifact Inspector"
    >
      <div className="flex h-full w-full max-w-4xl flex-col bg-white border-l border-slate-200 shadow-xl">
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div className="min-w-0">
            <p className="text-xs font-mono text-slate-500 truncate">
              {runDetail.metadata.runId} · {activeStageKey} Inspector
            </p>
            <h2 className="font-display text-lg font-semibold text-slate-900 truncate">
              {activeStageKey === 'PLAN'
                ? '01. Plan Specification (plan.json)'
                : activeStageKey === 'DESIGN'
                  ? '02. System Design (design.json)'
                  : '03. Build Manifest & Prototype'}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-6 py-2.5">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            {(['PLAN', 'DESIGN', 'BUILD'] as const).map((stg) => (
              <button
                key={stg}
                type="button"
                onClick={() => onChangeTarget(stg)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeStageKey === stg
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {stg}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('summary')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'summary' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Summary
            </button>
            <button
              type="button"
              onClick={() => setTab('checks')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'checks' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Checks & Attempts
            </button>
            <button
              type="button"
              onClick={() => setTab('json')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'json' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Raw JSON
            </button>
            {activeStageKey === 'BUILD' && runDetail.metadata.codeMaterialized && (
              <>
                <button
                  type="button"
                  onClick={() => setTab('files')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    tab === 'files' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Code Files
                </button>
                <button
                  type="button"
                  onClick={() => setTab('preview')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    tab === 'preview' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Live Preview
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {tab === 'summary' && (
            <div className="space-y-6">
              {activeStageKey === 'PLAN' && (
                runDetail.plan ? (
                  <>
                    <div>
                      <h3 className="font-display text-base font-semibold text-slate-900">
                        {runDetail.plan.appTitle}
                      </h3>
                      <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                        {runDetail.plan.summary}
                      </p>
                      <p className="mt-2 text-xs text-slate-500">
                        Target user: {runDetail.plan.targetConsultantUser} · {runDetail.plan.practiceCaseNote}
                      </p>
                    </div>
                    <div className="overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="px-3.5 py-2.5 font-semibold">ID</th>
                            <th className="px-3.5 py-2.5 font-semibold">Priority</th>
                            <th className="px-3.5 py-2.5 font-semibold">Feature</th>
                            <th className="px-3.5 py-2.5 font-semibold">Acceptance Criteria</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {runDetail.plan.features.map((f) => (
                            <tr key={f.id}>
                              <td className="px-3.5 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                {f.id}
                              </td>
                              <td className="px-3.5 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                                {f.priority}
                              </td>
                              <td className="px-3.5 py-2.5">
                                <div className="font-semibold text-slate-900">{f.title}</div>
                                <div className="text-slate-600 mt-0.5">{f.description}</div>
                              </td>
                              <td className="px-3.5 py-2.5 text-slate-600">
                                {f.acceptanceCriteria}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-slate-500">
                    No validated <code className="font-mono">plan.json</code> written yet. Inspect Checks & Attempts for failure details.
                  </p>
                )
              )}

              {activeStageKey === 'DESIGN' && (
                runDetail.design ? (
                  <>
                    <div>
                      <h3 className="font-display text-base font-semibold text-slate-900">
                        Architecture Summary
                      </h3>
                      <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                        {runDetail.design.architectureSummary}
                      </p>
                    </div>
                    <div>
                      <h4 className="text-xs font-semibold text-slate-700 mb-2">
                        Screens ({runDetail.design.screens.length})
                      </h4>
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                            <tr>
                              <th className="px-3.5 py-2.5 font-semibold">Screen</th>
                              <th className="px-3.5 py-2.5 font-semibold">Mapped Features</th>
                              <th className="px-3.5 py-2.5 font-semibold">Purpose</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {runDetail.design.screens.map((s) => (
                              <tr key={s.id}>
                                <td className="px-3.5 py-2.5 font-semibold text-slate-900">
                                  {s.name}
                                  <div className="font-mono text-slate-500 font-normal">{s.id}</div>
                                </td>
                                <td className="px-3.5 py-2.5 font-mono text-slate-800">
                                  {s.mappedFeatureIds.join(', ')}
                                </td>
                                <td className="px-3.5 py-2.5 text-slate-600">{s.purpose}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                    <div>
                      <h4 className="text-xs font-semibold text-slate-700 mb-2">
                        Feature Traceability (R5)
                      </h4>
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                            <tr>
                              <th className="px-3.5 py-2.5 font-semibold">Feature</th>
                              <th className="px-3.5 py-2.5 font-semibold">Priority</th>
                              <th className="px-3.5 py-2.5 font-semibold">Component</th>
                              <th className="px-3.5 py-2.5 font-semibold">Notes</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {runDetail.design.featureTraceability.map((t) => (
                              <tr key={t.featureId}>
                                <td className="px-3.5 py-2.5 font-mono font-semibold text-slate-900">
                                  {t.featureId}
                                </td>
                                <td className="px-3.5 py-2.5 font-mono text-slate-700">
                                  {t.priority}
                                </td>
                                <td className="px-3.5 py-2.5 font-medium text-slate-900">
                                  {t.designComponent}
                                </td>
                                <td className="px-3.5 py-2.5 text-slate-600">{t.notes}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-slate-500">
                    No validated <code className="font-mono">design.json</code> written yet.
                  </p>
                )
              )}

              {activeStageKey === 'BUILD' && (
                runDetail.buildManifest ? (
                  <>
                    <div>
                      <h3 className="font-display text-base font-semibold text-slate-900">
                        {runDetail.buildManifest.appName}
                      </h3>
                      <p className="mt-1 text-xs text-slate-600">
                        Runtime stack: {runDetail.buildManifest.runtimeStack} · Entry:{' '}
                        <code className="font-mono">{runDetail.buildManifest.entryFile}</code> · Code
                        written:{' '}
                        <span className="font-semibold">
                          {runDetail.metadata.codeMaterialized ? 'Yes (approved)' : 'No (awaiting R11 approval)'}
                        </span>
                      </p>
                    </div>
                    <div>
                      <h4 className="text-xs font-semibold text-slate-700 mb-2">
                        Proposed Files ({runDetail.buildManifest.proposedFiles.length})
                      </h4>
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                            <tr>
                              <th className="px-3.5 py-2.5 font-semibold">Relative Path</th>
                              <th className="px-3.5 py-2.5 font-semibold">Ext</th>
                              <th className="px-3.5 py-2.5 font-semibold">Purpose</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {runDetail.buildManifest.proposedFiles.map((f) => (
                              <tr key={f.relativePath}>
                                <td className="px-3.5 py-2.5 font-mono text-slate-900">
                                  {f.relativePath}
                                </td>
                                <td className="px-3.5 py-2.5 font-mono text-slate-600">
                                  {f.extension}
                                </td>
                                <td className="px-3.5 py-2.5 text-slate-600">{f.purpose}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                    <div>
                      <h4 className="text-xs font-semibold text-slate-700 mb-2">
                        Feature Coverage (R5)
                      </h4>
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                            <tr>
                              <th className="px-3.5 py-2.5 font-semibold">Feature</th>
                              <th className="px-3.5 py-2.5 font-semibold">Priority</th>
                              <th className="px-3.5 py-2.5 font-semibold">Target File</th>
                              <th className="px-3.5 py-2.5 font-semibold">Notes</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {runDetail.buildManifest.featureCoverage.map((c) => (
                              <tr key={c.featureId}>
                                <td className="px-3.5 py-2.5 font-mono font-semibold text-slate-900">
                                  {c.featureId}
                                </td>
                                <td className="px-3.5 py-2.5 font-mono text-slate-700">
                                  {c.priority}
                                </td>
                                <td className="px-3.5 py-2.5 font-mono text-slate-700">
                                  {c.targetFile}
                                </td>
                                <td className="px-3.5 py-2.5 text-slate-600">
                                  {c.implementationNote}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-slate-500">
                    No validated <code className="font-mono">build_manifest.json</code> written yet.
                  </p>
                )
              )}
            </div>
          )}

          {tab === 'checks' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-3">
                  Latest Deterministic Check Results ({stageState.status})
                </h3>
                {stageState.lastChecks.length === 0 ? (
                  <p className="text-xs text-slate-500">No checks recorded for this stage yet.</p>
                ) : (
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                    {stageState.lastChecks.map((chk) => (
                      <div key={chk.checkId} className="flex items-start gap-3 px-4 py-3 text-xs">
                        {chk.passed ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="h-4 w-4 text-red-700 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <span className="font-mono font-semibold text-slate-900">
                            {chk.checkId}
                          </span>
                          <p className="mt-0.5 text-slate-600">{chk.detail}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-3">
                  Immutable Attempt Snapshots ({stageSnapshots.length})
                </h3>
                {stageSnapshots.length === 0 ? (
                  <p className="text-xs text-slate-500">No attempt files recorded yet.</p>
                ) : (
                  <div className="space-y-3">
                    {stageSnapshots.map((snap) => (
                      <div
                        key={snap.fileName}
                        className="border border-slate-200 rounded-lg px-4 py-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            Attempt {snap.attempt} · {snap.fileName}
                          </span>
                          <span
                            className={`font-semibold ${
                              snap.passed ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {snap.passed ? 'PASSED' : `FAILED (${snap.errorCode ?? 'CHECKS'})`}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'json' && (
            <pre className="rounded-lg border border-slate-200 bg-slate-950 p-4 text-xs font-mono text-slate-100 overflow-x-auto leading-relaxed">
              {rawJsonPayload
                ? JSON.stringify(rawJsonPayload, null, 2)
                : '// Artifact not generated for this stage yet.'}
            </pre>
          )}

          {tab === 'files' && (
            <div className="space-y-4">
              {loadingFiles ? (
                <p className="text-xs text-slate-500">Loading materialized files from run root...</p>
              ) : filesData.length === 0 ? (
                <p className="text-xs text-slate-500">No materialized files available.</p>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {filesData.map((f, idx) => (
                      <button
                        key={f.relativePath}
                        type="button"
                        onClick={() => setSelectedFileIdx(idx)}
                        className={`px-3 py-1.5 text-xs font-mono rounded-md border transition-colors cursor-pointer ${
                          selectedFileIdx === idx
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {f.relativePath}
                      </button>
                    ))}
                  </div>
                  <pre className="rounded-lg border border-slate-200 bg-slate-950 p-4 text-xs font-mono text-slate-100 overflow-x-auto leading-relaxed">
                    {filesData[selectedFileIdx]?.content ?? ''}
                  </pre>
                </>
              )}
            </div>
          )}

          {tab === 'preview' && (
            <div className="flex flex-col h-full min-h-[540px] space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>
                  Sandboxed local preview served from <code className="font-mono">runs/{runDetail.metadata.runId}/app/</code>
                </span>
                <a
                  href={previewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline"
                >
                  <span>Open standalone</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
              <iframe
                title="Generated Consultant Prototype Preview"
                src={previewUrl}
                sandbox="allow-scripts allow-forms allow-same-origin"
                className="w-full flex-1 min-h-[520px] rounded-lg border border-slate-200 bg-white"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
