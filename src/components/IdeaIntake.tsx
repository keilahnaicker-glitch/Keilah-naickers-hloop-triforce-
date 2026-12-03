import { AlertCircle, FolderPlus } from 'lucide-react';
import type { ModelMode, RunMetadata, TriForgeSettings } from '../types.ts';

interface IdeaIntakeProps {
  ideaText: string;
  onIdeaChange: (val: string) => void;
  modelMode: ModelMode;
  onModelModeChange: (mode: ModelMode) => void;
  popiaConfirmed: boolean;
  onPopiaChange: (val: boolean) => void;
  onCreateRun: () => void;
  creating: boolean;
  inputError: string | null;
  settings: TriForgeSettings | null;
  geminiConfigured: boolean;
  activeRunMeta: RunMetadata | null;
}

const PRACTICE_CASE_PRESETS: Array<{ label: string; text: string }> = [
  {
    label: 'Fridge Roulette',
    text: 'Fridge Roulette: a mobile-friendly cooking app with ingredient entry, recipe suggestions, four cooking modes and a meal roulette wheel.',
  },
  {
    label: 'Discovery Triage',
    text: 'Create a consultant discovery triage app for fictional practice engagements. Consultants log workshop notes, categorize priorities (MUST/SHOULD/COULD), filter open items by readiness, and export a structured review JSON without connecting to live client CRMs or email.',
  },
  {
    label: 'Site Inspection Log',
    text: 'Build a fictional safety inspection review log for training simulations. Inspectors record site checklist findings, flag items needing follow-up, view open vs closed summary counts, and save a local JSON audit summary.',
  },
  {
    label: 'Clinic Intake Queue',
    text: 'Design a fictional practice clinic intake queue prototype for consultant workflow training. Staff capture anonymized simulation ticket codes, assign triage priority, toggle review completion, and inspect queue totals.',
  },
];

export function IdeaIntake({
  ideaText,
  onIdeaChange,
  modelMode,
  onModelModeChange,
  popiaConfirmed,
  onPopiaChange,
  onCreateRun,
  creating,
  inputError,
  settings,
  geminiConfigured,
  activeRunMeta,
}: IdeaIntakeProps) {
  const maxChars = settings?.inputMaxChars ?? 3000;
  const charCount = ideaText.length;
  const isOverLimit = charCount > maxChars;
  const isEmpty = ideaText.trim().length === 0;

  return (
    <section
      id="idea-input"
      className="bg-white border border-slate-200 rounded-xl p-6 md:p-8"
    >
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-slate-100">
        <div className="space-y-1.5 max-w-2xl">
          <p className="text-xs font-medium text-slate-500">
            H9loop Training Workbench · Local Run Root Only · Fictional Practice Cases
          </p>
          <h1 className="font-display text-2xl md:text-3xl font-bold tracking-tight text-slate-900 text-balance">
            From one plain-text idea to a reviewable web app
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500 mr-1">Practice cases:</span>
          {PRACTICE_CASE_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => onIdeaChange(preset.text)}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-5 space-y-4">
        <div>
          <div className="flex items-center justify-between gap-4 mb-2">
            <label
              htmlFor="idea-textarea"
              className="text-sm font-semibold text-slate-900"
            >
              Plain-text application idea
            </label>
            <span
              className={`font-mono text-xs tabular-nums ${
                isOverLimit ? 'text-red-700 font-semibold' : 'text-slate-500'
              }`}
            >
              {charCount.toLocaleString()} / {maxChars.toLocaleString()} chars
            </span>
          </div>
          <textarea
            id="idea-textarea"
            rows={4}
            value={ideaText}
            onChange={(e) => onIdeaChange(e.target.value)}
            placeholder="Describe one plain-text web app idea for a consultant (e.g., fictional intake queue, discovery checklist, or review log). Inputs are treated strictly as data."
            className={`w-full rounded-lg border px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
              isOverLimit
                ? 'border-red-400 focus:ring-red-600/20 focus:border-red-600'
                : 'border-slate-300 focus:ring-blue-700/20 focus:border-blue-700'
            }`}
          />
          {isOverLimit && (
            <p className="mt-1.5 text-xs text-red-700 font-medium">
              Input exceeds the {maxChars.toLocaleString()}-character limit (R1). Shorten your brief before creating a run.
            </p>
          )}
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pt-1">
          <div className="flex flex-wrap items-center gap-5">
            <div
              role="group"
              aria-label="Model execution mode"
              className="inline-flex items-center p-1 bg-slate-100 rounded-lg"
            >
              <button
                type="button"
                onClick={() => onModelModeChange('gemini')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  modelMode === 'gemini'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Gemini ({settings?.modelId ?? 'configured model'})
              </button>
              <button
                type="button"
                onClick={() => onModelModeChange('offline-fake')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  modelMode === 'offline-fake'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Offline Test Model
              </button>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={popiaConfirmed}
                onChange={(e) => onPopiaChange(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
              />
              <span>
                Confirm fictional practice case only (POPIA compliance — no real client PII)
              </span>
            </label>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onCreateRun}
              disabled={creating}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
            >
              <FolderPlus className="h-4 w-4" aria-hidden="true" />
              <span>{creating ? 'Creating Run...' : 'Create Run'}</span>
            </button>
          </div>
        </div>

        {modelMode === 'gemini' && !geminiConfigured && (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
            <span>
              <strong className="font-semibold">Gemini key not detected in environment:</strong> Live Gemini stage calls will halt with{' '}
              <code className="font-mono">NEEDS HUMAN</code> (R8) until <code className="font-mono">GEMINI_API_KEY</code> is configured in Settings &gt; Secrets, or switch to{' '}
              <strong className="font-semibold">Offline Test Model</strong> for deterministic local practice runs.
            </span>
          </div>
        )}

        {inputError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-700" aria-hidden="true" />
            <div>
              <span className="font-semibold">Input rejected: </span>
              <span>{inputError}</span>
            </div>
          </div>
        )}

        {activeRunMeta && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-3 border-t border-slate-100 text-xs text-slate-600">
            <span className="font-semibold text-slate-900">Active Run</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-800">{activeRunMeta.runId}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{activeRunMeta.createdUtc}</span>
            <span aria-hidden="true">·</span>
            <span>
              Mode: {activeRunMeta.modelMode === 'offline-fake' ? 'Offline Test Model' : activeRunMeta.modelId}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{activeRunMeta.ideaLength} chars</span>
            {isEmpty && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-slate-500">Cleared draft ready for next run</span>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
