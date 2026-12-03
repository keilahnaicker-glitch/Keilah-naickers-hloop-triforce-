import fs from 'fs';
import path from 'path';
import {
  invokeBuildModel,
  invokeDesignModel,
  invokePlanModel,
  ModelExecutionError,
  type TestFaultOptions,
} from './modelAdapter.ts';
import { assertSafeRunPath, redactSecrets, scanForSecrets, SecurityRuleError } from './security.ts';
import { getRunRootAbs, loadSettings } from './settings.ts';
import {
  createInitialStageState,
  ensureRunRoot,
  generateActionId,
  generateRunId,
  getRunDetail,
  getRunDirAbs,
  loadRunJsonArtifact,
  loadRunMetadata,
  readApprovalRecord,
  recordActionAndLastRun,
  saveRunMetadata,
  sha256OfJson,
  writeImmutableRunFile,
} from './storage.ts';
import type {
  ApprovalRecord,
  BuildManifestDocument,
  CheckResult,
  DesignDocument,
  ModelMode,
  PlanDocument,
  RunDetailResponse,
  RunMetadata,
} from './types.ts';
import {
  validateBuildManifest,
  validateDesignOutput,
  validateIdeaInput,
  validatePlanOutput,
} from './validator.ts';

export class PipelineRuleError extends Error {
  public readonly statusCode: number;
  public readonly errorCode: string;
  public readonly checks: CheckResult[];

  constructor(
    statusCode: number,
    errorCode: string,
    message: string,
    checks: CheckResult[] = []
  ) {
    super(redactSecrets(message));
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.checks = checks;
    this.name = 'PipelineRuleError';
  }
}

export function createRun(params: {
  ideaText: unknown;
  modelMode?: ModelMode;
  popiaPracticeConfirmed?: boolean;
  runPrefix?: string;
}): RunDetailResponse {
  const settings = loadSettings();
  const mode: ModelMode = params.modelMode === 'offline-fake' ? 'offline-fake' : 'gemini';
  const utcTimestamp = new Date().toISOString();
  const validation = validateIdeaInput(params.ideaText, settings);

  if (!validation.passed || validation.sanitized === null) {
    const actionId = generateActionId();
    recordActionAndLastRun(
      settings,
      {
        actionId,
        utcTimestamp,
        runId: 'unassigned',
        stage: 'INPUT',
        actionType: 'REJECT_INPUT',
        attempt: 0,
        checkResults: validation.checks,
        approvalDecision: 'REJECTED',
        errorCode: validation.errorCode ?? 'ERR_INPUT_INVALID',
        status: 'FAILED',
        modelMode: mode,
        modelId: settings.modelId,
        summary: `Rejected idea input (${validation.errorCode}).`,
        artifactPath: null,
      },
      { folderRunId: '_rejected_inputs' }
    );
    throw new PipelineRuleError(
      400,
      validation.errorCode ?? 'ERR_INPUT_INVALID',
      validation.checks.find((c) => !c.passed)?.detail ?? 'Invalid idea input.',
      validation.checks
    );
  }

  if (settings.governance.popiaApprovalRequired && !params.popiaPracticeConfirmed) {
    const actionId = generateActionId();
    const popiaCheck: CheckResult = {
      checkId: 'CHK_POPIA_PRACTICE_ONLY',
      passed: false,
      detail: 'POPIA confirmation required: confirm fictional practice data only before creating a run.',
    };
    recordActionAndLastRun(
      settings,
      {
        actionId,
        utcTimestamp,
        runId: 'unassigned',
        stage: 'INPUT',
        actionType: 'REJECT_INPUT',
        attempt: 0,
        checkResults: [...validation.checks, popiaCheck],
        approvalDecision: 'REJECTED',
        errorCode: 'ERR_POPIA_CONFIRM_REQUIRED',
        status: 'FAILED',
        modelMode: mode,
        modelId: settings.modelId,
        summary: 'Rejected run creation: POPIA fictional practice confirmation not checked.',
        artifactPath: null,
      },
      { folderRunId: '_rejected_inputs' }
    );
    throw new PipelineRuleError(
      400,
      'ERR_POPIA_CONFIRM_REQUIRED',
      popiaCheck.detail,
      [...validation.checks, popiaCheck]
    );
  }

  const runId = generateRunId(params.runPrefix ?? 'run');
  const runDir = getRunDirAbs(settings, runId);
  fs.mkdirSync(runDir, { recursive: true });

  const ideaAbs = path.resolve(runDir, 'idea.txt');
  writeImmutableRunFile(settings, ideaAbs, validation.sanitized);

  const metadata: RunMetadata = {
    runId,
    createdUtc: utcTimestamp,
    modelMode: mode,
    modelId: settings.modelId,
    ideaLength: validation.sanitized.length,
    ideaPreview: validation.sanitized.replace(/\s+/g, ' ').trim().slice(0, 140),
    popiaPracticeConfirmed: true,
    codeMaterialized: false,
    materializedFiles: [],
    stages: {
      PLAN: createInitialStageState('READY', settings.maxAttempts),
      DESIGN: createInitialStageState('LOCKED', settings.maxAttempts),
      BUILD: createInitialStageState('LOCKED', settings.maxAttempts),
    },
  };
  saveRunMetadata(settings, metadata);

  const actionId = generateActionId();
  recordActionAndLastRun(settings, {
    actionId,
    utcTimestamp,
    runId,
    stage: 'INPUT',
    actionType: 'CREATE_RUN',
    attempt: 0,
    checkResults: [
      ...validation.checks,
      {
        checkId: 'CHK_POPIA_PRACTICE_ONLY',
        passed: true,
        detail: 'Confirmed fictional practice case only (POPIA compliant).',
      },
    ],
    approvalDecision: 'NOT_APPLICABLE',
    errorCode: null,
    status: 'DONE',
    modelMode: mode,
    modelId: settings.modelId,
    summary: `Created immutable run ${runId} (${validation.sanitized.length} chars).`,
    artifactPath: `${runId}/idea.txt`,
  });

  const detail = getRunDetail(settings, runId);
  if (!detail) throw new PipelineRuleError(500, 'ERR_RUN_LOAD', 'Failed to load created run.');
  return detail;
}

export async function runPlanStage(
  runId: string,
  fault?: TestFaultOptions
): Promise<RunDetailResponse> {
  const settings = loadSettings();
  const meta = loadRunMetadata(settings, runId);
  if (!meta) {
    throw new PipelineRuleError(404, 'ERR_RUN_NOT_FOUND', `Run ${runId} not found.`);
  }

  if (meta.stages.PLAN.status === 'DONE' || meta.stages.PLAN.status === 'APPROVED') {
    throw new PipelineRuleError(
      409,
      'ERR_STAGE_IMMUTABLE',
      'Plan stage is already DONE/APPROVED. Prior outputs remain immutable; create a new run to re-plan.'
    );
  }

  if (meta.stages.PLAN.attemptsUsed >= settings.maxAttempts) {
    throw new PipelineRuleError(
      409,
      'ERR_MAX_ATTEMPTS_EXHAUSTED',
      `Plan stage already exhausted ${settings.maxAttempts} attempts and requires human review (NEEDS_HUMAN).`
    );
  }

  const runDir = getRunDirAbs(settings, runId);
  const ideaText = fs.readFileSync(path.resolve(runDir, 'idea.txt'), 'utf-8');
  let failedCheckIds: string[] = [];

  while (meta.stages.PLAN.attemptsUsed < settings.maxAttempts) {
    const attempt = meta.stages.PLAN.attemptsUsed + 1;
    meta.stages.PLAN.attemptsUsed = attempt;
    const utcTimestamp = new Date().toISOString();
    const actionId = generateActionId();

    try {
      const rawOutput = await invokePlanModel({
        mode: meta.modelMode,
        settings,
        ideaText,
        attempt,
        failedCheckIds,
        fault,
      });

      const validation = validatePlanOutput(rawOutput, runId, utcTimestamp);
      const snapshotAbs = path.resolve(runDir, 'attempts', `plan.attempt_${attempt}.json`);
      writeImmutableRunFile(
        settings,
        snapshotAbs,
        JSON.stringify(
          {
            stage: 'PLAN',
            attempt,
            utcTimestamp,
            passed: validation.passed,
            checks: validation.checks,
            errorCode: validation.errorCode,
            rawOutput,
          },
          null,
          2
        ) + '\n'
      );

      meta.stages.PLAN.lastChecks = validation.checks;
      meta.stages.PLAN.lastErrorCode = validation.errorCode;

      if (validation.passed && validation.sanitized) {
        const planAbs = path.resolve(runDir, 'plan.json');
        writeImmutableRunFile(
          settings,
          planAbs,
          JSON.stringify(validation.sanitized, null, 2) + '\n'
        );
        meta.stages.PLAN.status = 'DONE';
        meta.stages.PLAN.lastErrorDetail = null;
        meta.stages.PLAN.artifactFile = `${runId}/plan.json`;
        saveRunMetadata(settings, meta);

        recordActionAndLastRun(settings, {
          actionId,
          utcTimestamp,
          runId,
          stage: 'PLAN',
          actionType: 'RUN_STAGE',
          attempt,
          checkResults: validation.checks,
          approvalDecision: 'PENDING',
          errorCode: null,
          status: 'DONE',
          modelMode: meta.modelMode,
          modelId: meta.modelId,
          summary: `Plan attempt ${attempt} passed all deterministic checks; wrote plan.json.`,
          artifactPath: `${runId}/plan.json`,
        });
        break;
      }

      // Deterministic check failed
      failedCheckIds = validation.failedCheckIds;
      const isFinalAttempt = attempt >= settings.maxAttempts;
      const statusAfterAttempt = isFinalAttempt ? 'NEEDS_HUMAN' : 'FAILED';
      meta.stages.PLAN.status = statusAfterAttempt;
      meta.stages.PLAN.lastErrorDetail = `Failed check(s): ${failedCheckIds.join(', ')}`;
      saveRunMetadata(settings, meta);

      recordActionAndLastRun(settings, {
        actionId,
        utcTimestamp,
        runId,
        stage: 'PLAN',
        actionType: 'RUN_STAGE',
        attempt,
        checkResults: validation.checks,
        approvalDecision: 'PENDING',
        errorCode: validation.errorCode ?? 'ERR_PLAN_CHECKS_FAILED',
        status: statusAfterAttempt,
        modelMode: meta.modelMode,
        modelId: meta.modelId,
        summary: isFinalAttempt
          ? `Plan attempt ${attempt}/${settings.maxAttempts} failed checks [${failedCheckIds.join(', ')}]. Halted as NEEDS_HUMAN.`
          : `Plan attempt ${attempt}/${settings.maxAttempts} failed checks [${failedCheckIds.join(', ')}]. Retrying with failed check IDs.`,
        artifactPath: `${runId}/attempts/plan.attempt_${attempt}.json`,
      });
    } catch (err) {
      const modelErr =
        err instanceof ModelExecutionError
          ? err
          : new ModelExecutionError('ERR_STAGE_EXECUTION', String(err), false);

      // R8: Non-retryable model/tool errors stop immediately and display NEEDS HUMAN
      if (!modelErr.retryable || attempt >= settings.maxAttempts) {
        meta.stages.PLAN.status = 'NEEDS_HUMAN';
        meta.stages.PLAN.lastErrorCode = modelErr.errorCode;
        meta.stages.PLAN.lastErrorDetail = modelErr.message;
        saveRunMetadata(settings, meta);

        recordActionAndLastRun(settings, {
          actionId,
          utcTimestamp,
          runId,
          stage: 'PLAN',
          actionType: 'RUN_STAGE',
          attempt,
          checkResults: [
            {
              checkId: 'CHK_MODEL_ENDPOINT',
              passed: false,
              detail: `${modelErr.errorCode}: ${modelErr.message}`,
            },
          ],
          approvalDecision: 'PENDING',
          errorCode: modelErr.errorCode,
          status: 'NEEDS_HUMAN',
          modelMode: meta.modelMode,
          modelId: meta.modelId,
          summary: `Plan halted immediately with NEEDS_HUMAN due to non-retryable error ${modelErr.errorCode}.`,
          artifactPath: null,
        });
        break;
      }

      failedCheckIds = [modelErr.errorCode];
      meta.stages.PLAN.status = 'FAILED';
      meta.stages.PLAN.lastErrorCode = modelErr.errorCode;
      meta.stages.PLAN.lastErrorDetail = modelErr.message;
      saveRunMetadata(settings, meta);

      recordActionAndLastRun(settings, {
        actionId,
        utcTimestamp,
        runId,
        stage: 'PLAN',
        actionType: 'RUN_STAGE',
        attempt,
        checkResults: [
          {
            checkId: 'CHK_MODEL_JSON_PARSE',
            passed: false,
            detail: modelErr.message,
          },
        ],
        approvalDecision: 'PENDING',
        errorCode: modelErr.errorCode,
        status: 'FAILED',
        modelMode: meta.modelMode,
        modelId: meta.modelId,
        summary: `Plan attempt ${attempt} parse error (${modelErr.errorCode}); retrying.`,
        artifactPath: null,
      });
    }
  }

  const detail = getRunDetail(settings, runId);
  if (!detail) throw new PipelineRuleError(500, 'ERR_RUN_LOAD', 'Failed to load run.');
  return detail;
}

export async function runDesignStage(
  runId: string,
  fault?: TestFaultOptions
): Promise<RunDetailResponse> {
  const settings = loadSettings();
  const meta = loadRunMetadata(settings, runId);
  if (!meta) {
    throw new PipelineRuleError(404, 'ERR_RUN_NOT_FOUND', `Run ${runId} not found.`);
  }

  // R9: Design Run is disabled until Plan approval is recorded for that run.
  const planApproval = readApprovalRecord(settings, runId, 'PLAN');
  const planDoc = loadRunJsonArtifact<PlanDocument>(settings, runId, 'plan.json');
  if (!meta.stages.PLAN.approved || !planApproval || !planDoc) {
    const utcTimestamp = new Date().toISOString();
    recordActionAndLastRun(settings, {
      actionId: generateActionId(),
      utcTimestamp,
      runId,
      stage: 'DESIGN',
      actionType: 'RUN_STAGE',
      attempt: 0,
      checkResults: [
        {
          checkId: 'CHK_R9_PLAN_APPROVED',
          passed: false,
          detail: 'Design stage requires recorded Plan approval for this run.',
        },
      ],
      approvalDecision: 'PENDING',
      errorCode: 'ERR_PLAN_NOT_APPROVED',
      status: 'LOCKED',
      modelMode: meta.modelMode,
      modelId: meta.modelId,
      summary: 'Blocked Design Run: Plan approval has not been recorded.',
      artifactPath: null,
    });
    throw new PipelineRuleError(
      409,
      'ERR_PLAN_NOT_APPROVED',
      'Design Run is disabled until Plan approval is recorded for this run.'
    );
  }

  if (meta.stages.DESIGN.status === 'DONE' || meta.stages.DESIGN.status === 'APPROVED') {
    throw new PipelineRuleError(
      409,
      'ERR_STAGE_IMMUTABLE',
      'Design stage is already DONE/APPROVED. Prior outputs remain immutable.'
    );
  }

  if (meta.stages.DESIGN.attemptsUsed >= settings.maxAttempts) {
    throw new PipelineRuleError(
      409,
      'ERR_MAX_ATTEMPTS_EXHAUSTED',
      `Design stage exhausted ${settings.maxAttempts} attempts (NEEDS_HUMAN).`
    );
  }

  const runDir = getRunDirAbs(settings, runId);
  let failedCheckIds: string[] = [];

  while (meta.stages.DESIGN.attemptsUsed < settings.maxAttempts) {
    const attempt = meta.stages.DESIGN.attemptsUsed + 1;
    meta.stages.DESIGN.attemptsUsed = attempt;
    const utcTimestamp = new Date().toISOString();
    const actionId = generateActionId();

    try {
      const rawOutput = await invokeDesignModel({
        mode: meta.modelMode,
        settings,
        plan: planDoc,
        attempt,
        failedCheckIds,
        fault,
      });

      const validation = validateDesignOutput(rawOutput, planDoc, runId, utcTimestamp);
      const snapshotAbs = path.resolve(runDir, 'attempts', `design.attempt_${attempt}.json`);
      writeImmutableRunFile(
        settings,
        snapshotAbs,
        JSON.stringify(
          {
            stage: 'DESIGN',
            attempt,
            utcTimestamp,
            passed: validation.passed,
            checks: validation.checks,
            errorCode: validation.errorCode,
            rawOutput,
          },
          null,
          2
        ) + '\n'
      );

      meta.stages.DESIGN.lastChecks = validation.checks;
      meta.stages.DESIGN.lastErrorCode = validation.errorCode;

      if (validation.passed && validation.sanitized) {
        const designAbs = path.resolve(runDir, 'design.json');
        writeImmutableRunFile(
          settings,
          designAbs,
          JSON.stringify(validation.sanitized, null, 2) + '\n'
        );
        meta.stages.DESIGN.status = 'DONE';
        meta.stages.DESIGN.lastErrorDetail = null;
        meta.stages.DESIGN.artifactFile = `${runId}/design.json`;
        saveRunMetadata(settings, meta);

        recordActionAndLastRun(settings, {
          actionId,
          utcTimestamp,
          runId,
          stage: 'DESIGN',
          actionType: 'RUN_STAGE',
          attempt,
          checkResults: validation.checks,
          approvalDecision: 'PENDING',
          errorCode: null,
          status: 'DONE',
          modelMode: meta.modelMode,
          modelId: meta.modelId,
          summary: `Design attempt ${attempt} passed all deterministic checks; wrote design.json.`,
          artifactPath: `${runId}/design.json`,
        });
        break;
      }

      failedCheckIds = validation.failedCheckIds;
      const isFinalAttempt = attempt >= settings.maxAttempts;
      const statusAfterAttempt = isFinalAttempt ? 'NEEDS_HUMAN' : 'FAILED';
      meta.stages.DESIGN.status = statusAfterAttempt;
      meta.stages.DESIGN.lastErrorDetail = `Failed check(s): ${failedCheckIds.join(', ')}`;
      saveRunMetadata(settings, meta);

      recordActionAndLastRun(settings, {
        actionId,
        utcTimestamp,
        runId,
        stage: 'DESIGN',
        actionType: 'RUN_STAGE',
        attempt,
        checkResults: validation.checks,
        approvalDecision: 'PENDING',
        errorCode: validation.errorCode ?? 'ERR_DESIGN_CHECKS_FAILED',
        status: statusAfterAttempt,
        modelMode: meta.modelMode,
        modelId: meta.modelId,
        summary: isFinalAttempt
          ? `Design attempt ${attempt}/${settings.maxAttempts} failed checks [${failedCheckIds.join(', ')}]. Halted as NEEDS_HUMAN.`
          : `Design attempt ${attempt}/${settings.maxAttempts} failed checks [${failedCheckIds.join(', ')}]. Retrying with failed check IDs.`,
        artifactPath: `${runId}/attempts/design.attempt_${attempt}.json`,
      });
    } catch (err) {
      const modelErr =
        err instanceof ModelExecutionError
          ? err
          : new ModelExecutionError('ERR_STAGE_EXECUTION', String(err), false);

      if (!modelErr.retryable || attempt >= settings.maxAttempts) {
        meta.stages.DESIGN.status = 'NEEDS_HUMAN';
        meta.stages.DESIGN.lastErrorCode = modelErr.errorCode;
        meta.stages.DESIGN.lastErrorDetail = modelErr.message;
        saveRunMetadata(settings, meta);

        recordActionAndLastRun(settings, {
          actionId,
          utcTimestamp,
          runId,
          stage: 'DESIGN',
          actionType: 'RUN_STAGE',
          attempt,
          checkResults: [
            {
              checkId: 'CHK_MODEL_ENDPOINT',
              passed: false,
              detail: `${modelErr.errorCode}: ${modelErr.message}`,
            },
          ],
          approvalDecision: 'PENDING',
          errorCode: modelErr.errorCode,
          status: 'NEEDS_HUMAN',
          modelMode: meta.modelMode,
          modelId: meta.modelId,
          summary: `Design halted immediately with NEEDS_HUMAN due to ${modelErr.errorCode}.`,
          artifactPath: null,
        });
        break;
      }

      failedCheckIds = [modelErr.errorCode];
    }
  }

  const detail = getRunDetail(settings, runId);
  if (!detail) throw new PipelineRuleError(500, 'ERR_RUN_LOAD', 'Failed to load run.');
  return detail;
}

export async function runBuildStage(
  runId: string,
  fault?: TestFaultOptions
): Promise<RunDetailResponse> {
  const settings = loadSettings();
  const meta = loadRunMetadata(settings, runId);
  if (!meta) {
    throw new PipelineRuleError(404, 'ERR_RUN_NOT_FOUND', `Run ${runId} not found.`);
  }

  // R10: Build Run is disabled until Design approval is recorded for that run.
  const planDoc = loadRunJsonArtifact<PlanDocument>(settings, runId, 'plan.json');
  const designDoc = loadRunJsonArtifact<DesignDocument>(settings, runId, 'design.json');
  const designApproval = readApprovalRecord(settings, runId, 'DESIGN');

  if (!meta.stages.DESIGN.approved || !designApproval || !planDoc || !designDoc) {
    const utcTimestamp = new Date().toISOString();
    recordActionAndLastRun(settings, {
      actionId: generateActionId(),
      utcTimestamp,
      runId,
      stage: 'BUILD',
      actionType: 'RUN_STAGE',
      attempt: 0,
      checkResults: [
        {
          checkId: 'CHK_R10_DESIGN_APPROVED',
          passed: false,
          detail: 'Build stage requires recorded Design approval for this run.',
        },
      ],
      approvalDecision: 'PENDING',
      errorCode: 'ERR_DESIGN_NOT_APPROVED',
      status: 'LOCKED',
      modelMode: meta.modelMode,
      modelId: meta.modelId,
      summary: 'Blocked Build Run: Design approval has not been recorded.',
      artifactPath: null,
    });
    throw new PipelineRuleError(
      409,
      'ERR_DESIGN_NOT_APPROVED',
      'Build Run is disabled until Design approval is recorded for this run.'
    );
  }

  if (meta.stages.BUILD.status === 'DONE' || meta.stages.BUILD.status === 'APPROVED') {
    throw new PipelineRuleError(
      409,
      'ERR_STAGE_IMMUTABLE',
      'Build manifest is already DONE/APPROVED. Prior outputs remain immutable.'
    );
  }

  if (meta.stages.BUILD.attemptsUsed >= settings.maxAttempts) {
    throw new PipelineRuleError(
      409,
      'ERR_MAX_ATTEMPTS_EXHAUSTED',
      `Build stage exhausted ${settings.maxAttempts} attempts (NEEDS_HUMAN).`
    );
  }

  const runDir = getRunDirAbs(settings, runId);
  const runAppDirAbs = path.resolve(runDir, 'app');
  const runRootAbs = ensureRunRoot(settings);
  let failedCheckIds: string[] = [];

  while (meta.stages.BUILD.attemptsUsed < settings.maxAttempts) {
    const attempt = meta.stages.BUILD.attemptsUsed + 1;
    meta.stages.BUILD.attemptsUsed = attempt;
    const utcTimestamp = new Date().toISOString();
    const actionId = generateActionId();

    try {
      const rawOutput = await invokeBuildModel({
        mode: meta.modelMode,
        settings,
        plan: planDoc,
        design: designDoc,
        attempt,
        failedCheckIds,
        fault,
      });

      const validation = validateBuildManifest(
        rawOutput,
        planDoc,
        runAppDirAbs,
        runRootAbs,
        settings,
        runId,
        utcTimestamp
      );

      const snapshotAbs = path.resolve(runDir, 'attempts', `build.attempt_${attempt}.json`);
      writeImmutableRunFile(
        settings,
        snapshotAbs,
        JSON.stringify(
          {
            stage: 'BUILD',
            attempt,
            utcTimestamp,
            passed: validation.passed,
            checks: validation.checks,
            errorCode: validation.errorCode,
            rawOutput,
          },
          null,
          2
        ) + '\n'
      );

      meta.stages.BUILD.lastChecks = validation.checks;
      meta.stages.BUILD.lastErrorCode = validation.errorCode;

      if (validation.passed && validation.sanitized) {
        const manifestAbs = path.resolve(runDir, 'build_manifest.json');
        writeImmutableRunFile(
          settings,
          manifestAbs,
          JSON.stringify(validation.sanitized, null, 2) + '\n'
        );
        meta.stages.BUILD.status = 'DONE';
        meta.stages.BUILD.lastErrorDetail = null;
        meta.stages.BUILD.artifactFile = `${runId}/build_manifest.json`;
        saveRunMetadata(settings, meta);

        recordActionAndLastRun(settings, {
          actionId,
          utcTimestamp,
          runId,
          stage: 'BUILD',
          actionType: 'RUN_STAGE',
          attempt,
          checkResults: validation.checks,
          approvalDecision: 'PENDING',
          errorCode: null,
          status: 'DONE',
          modelMode: meta.modelMode,
          modelId: meta.modelId,
          summary: `Build attempt ${attempt} passed deterministic checks; wrote build_manifest.json (no code files written yet per R11).`,
          artifactPath: `${runId}/build_manifest.json`,
        });
        break;
      }

      failedCheckIds = validation.failedCheckIds;
      const isFinalAttempt = attempt >= settings.maxAttempts;
      const statusAfterAttempt = isFinalAttempt ? 'NEEDS_HUMAN' : 'FAILED';
      meta.stages.BUILD.status = statusAfterAttempt;
      meta.stages.BUILD.lastErrorDetail = `Failed check(s): ${failedCheckIds.join(', ')}`;
      saveRunMetadata(settings, meta);

      recordActionAndLastRun(settings, {
        actionId,
        utcTimestamp,
        runId,
        stage: 'BUILD',
        actionType: 'RUN_STAGE',
        attempt,
        checkResults: validation.checks,
        approvalDecision: 'PENDING',
        errorCode: validation.errorCode ?? 'ERR_BUILD_CHECKS_FAILED',
        status: statusAfterAttempt,
        modelMode: meta.modelMode,
        modelId: meta.modelId,
        summary: isFinalAttempt
          ? `Build attempt ${attempt}/${settings.maxAttempts} failed checks [${failedCheckIds.join(', ')}]. Halted as NEEDS_HUMAN.`
          : `Build attempt ${attempt}/${settings.maxAttempts} failed checks [${failedCheckIds.join(', ')}]. Retrying with failed check IDs.`,
        artifactPath: `${runId}/attempts/build.attempt_${attempt}.json`,
      });
    } catch (err) {
      const modelErr =
        err instanceof ModelExecutionError
          ? err
          : new ModelExecutionError('ERR_STAGE_EXECUTION', String(err), false);

      if (!modelErr.retryable || attempt >= settings.maxAttempts) {
        meta.stages.BUILD.status = 'NEEDS_HUMAN';
        meta.stages.BUILD.lastErrorCode = modelErr.errorCode;
        meta.stages.BUILD.lastErrorDetail = modelErr.message;
        saveRunMetadata(settings, meta);

        recordActionAndLastRun(settings, {
          actionId,
          utcTimestamp,
          runId,
          stage: 'BUILD',
          actionType: 'RUN_STAGE',
          attempt,
          checkResults: [
            {
              checkId: 'CHK_MODEL_ENDPOINT',
              passed: false,
              detail: `${modelErr.errorCode}: ${modelErr.message}`,
            },
          ],
          approvalDecision: 'PENDING',
          errorCode: modelErr.errorCode,
          status: 'NEEDS_HUMAN',
          modelMode: meta.modelMode,
          modelId: meta.modelId,
          summary: `Build halted immediately with NEEDS_HUMAN due to ${modelErr.errorCode}.`,
          artifactPath: null,
        });
        break;
      }

      failedCheckIds = [modelErr.errorCode];
    }
  }

  const detail = getRunDetail(settings, runId);
  if (!detail) throw new PipelineRuleError(500, 'ERR_RUN_LOAD', 'Failed to load run.');
  return detail;
}

export function approveStage(params: {
  runId: string;
  stage: 'PLAN' | 'DESIGN' | 'BUILD_PLAN';
  approvedBy?: string;
}): RunDetailResponse {
  const settings = loadSettings();
  const meta = loadRunMetadata(settings, params.runId);
  if (!meta) {
    throw new PipelineRuleError(404, 'ERR_RUN_NOT_FOUND', `Run ${params.runId} not found.`);
  }

  const utcTimestamp = new Date().toISOString();
  const actionId = generateActionId();
  const approver =
    params.approvedBy && params.approvedBy.trim()
      ? params.approvedBy.trim().slice(0, 80)
      : settings.governance.clientOwner;

  const runDir = getRunDirAbs(settings, params.runId);

  if (params.stage === 'PLAN') {
    if (meta.stages.PLAN.status !== 'DONE') {
      throw new PipelineRuleError(
        409,
        'ERR_STAGE_NOT_DONE',
        'Plan can only be approved after deterministic checks set status to DONE.'
      );
    }
    const planDoc = loadRunJsonArtifact<PlanDocument>(settings, params.runId, 'plan.json');
    if (!planDoc) {
      throw new PipelineRuleError(404, 'ERR_ARTIFACT_MISSING', 'plan.json not found.');
    }

    const approvalRec: ApprovalRecord = {
      stage: 'PLAN',
      decision: 'APPROVED',
      approvedBy: approver,
      utcTimestamp,
      actionId,
      artifactSha256: sha256OfJson(planDoc),
    };
    writeImmutableRunFile(
      settings,
      path.resolve(runDir, 'approval.plan.json'),
      JSON.stringify(approvalRec, null, 2) + '\n'
    );

    meta.stages.PLAN.approved = true;
    meta.stages.PLAN.approvalUtc = utcTimestamp;
    meta.stages.PLAN.status = 'APPROVED';
    if (meta.stages.DESIGN.status === 'LOCKED') {
      meta.stages.DESIGN.status = 'READY';
    }
    saveRunMetadata(settings, meta);

    recordActionAndLastRun(settings, {
      actionId,
      utcTimestamp,
      runId: params.runId,
      stage: 'PLAN',
      actionType: 'APPROVE_STAGE',
      attempt: meta.stages.PLAN.attemptsUsed,
      checkResults: meta.stages.PLAN.lastChecks,
      approvalDecision: 'APPROVED',
      errorCode: null,
      status: 'APPROVED',
      modelMode: meta.modelMode,
      modelId: meta.modelId,
      summary: `Plan approved; Design stage unlocked.`,
      artifactPath: `${params.runId}/approval.plan.json`,
    });
  } else if (params.stage === 'DESIGN') {
    if (meta.stages.DESIGN.status !== 'DONE') {
      throw new PipelineRuleError(
        409,
        'ERR_STAGE_NOT_DONE',
        'Design can only be approved after deterministic checks set status to DONE.'
      );
    }
    const designDoc = loadRunJsonArtifact<DesignDocument>(settings, params.runId, 'design.json');
    if (!designDoc) {
      throw new PipelineRuleError(404, 'ERR_ARTIFACT_MISSING', 'design.json not found.');
    }

    const approvalRec: ApprovalRecord = {
      stage: 'DESIGN',
      decision: 'APPROVED',
      approvedBy: approver,
      utcTimestamp,
      actionId,
      artifactSha256: sha256OfJson(designDoc),
    };
    writeImmutableRunFile(
      settings,
      path.resolve(runDir, 'approval.design.json'),
      JSON.stringify(approvalRec, null, 2) + '\n'
    );

    meta.stages.DESIGN.approved = true;
    meta.stages.DESIGN.approvalUtc = utcTimestamp;
    meta.stages.DESIGN.status = 'APPROVED';
    if (meta.stages.BUILD.status === 'LOCKED') {
      meta.stages.BUILD.status = 'READY';
    }
    saveRunMetadata(settings, meta);

    recordActionAndLastRun(settings, {
      actionId,
      utcTimestamp,
      runId: params.runId,
      stage: 'DESIGN',
      actionType: 'APPROVE_STAGE',
      attempt: meta.stages.DESIGN.attemptsUsed,
      checkResults: meta.stages.DESIGN.lastChecks,
      approvalDecision: 'APPROVED',
      errorCode: null,
      status: 'APPROVED',
      modelMode: meta.modelMode,
      modelId: meta.modelId,
      summary: `Design approved; Build stage unlocked.`,
      artifactPath: `${params.runId}/approval.design.json`,
    });
  } else {
    // BUILD_PLAN separate approval (R11)
    if (meta.stages.BUILD.status !== 'DONE') {
      throw new PipelineRuleError(
        409,
        'ERR_STAGE_NOT_DONE',
        'Build plan can only be approved after deterministic checks set Build status to DONE.'
      );
    }
    const manifestDoc = loadRunJsonArtifact<BuildManifestDocument>(
      settings,
      params.runId,
      'build_manifest.json'
    );
    if (!manifestDoc) {
      throw new PipelineRuleError(404, 'ERR_ARTIFACT_MISSING', 'build_manifest.json not found.');
    }

    const approvalRec: ApprovalRecord = {
      stage: 'BUILD_PLAN',
      decision: 'APPROVED',
      approvedBy: approver,
      utcTimestamp,
      actionId,
      artifactSha256: sha256OfJson(manifestDoc),
    };
    writeImmutableRunFile(
      settings,
      path.resolve(runDir, 'approval.build_plan.json'),
      JSON.stringify(approvalRec, null, 2) + '\n'
    );

    meta.stages.BUILD.approved = true;
    meta.stages.BUILD.approvalUtc = utcTimestamp;
    meta.stages.BUILD.status = 'APPROVED';
    saveRunMetadata(settings, meta);

    recordActionAndLastRun(settings, {
      actionId,
      utcTimestamp,
      runId: params.runId,
      stage: 'BUILD',
      actionType: 'APPROVE_STAGE',
      attempt: meta.stages.BUILD.attemptsUsed,
      checkResults: meta.stages.BUILD.lastChecks,
      approvalDecision: 'APPROVED',
      errorCode: null,
      status: 'APPROVED',
      modelMode: meta.modelMode,
      modelId: meta.modelId,
      summary: `Build plan approved (R11); code file materialization unlocked.`,
      artifactPath: `${params.runId}/approval.build_plan.json`,
    });
  }

  const detail = getRunDetail(settings, params.runId);
  if (!detail) throw new PipelineRuleError(500, 'ERR_RUN_LOAD', 'Failed to load run.');
  return detail;
}

export function materializeCodeFiles(runId: string): RunDetailResponse {
  const settings = loadSettings();
  const meta = loadRunMetadata(settings, runId);
  if (!meta) {
    throw new PipelineRuleError(404, 'ERR_RUN_NOT_FOUND', `Run ${runId} not found.`);
  }

  const utcTimestamp = new Date().toISOString();
  const actionId = generateActionId();

  // R11: No code file is written until the build plan receives recorded approval.
  const buildApproval = readApprovalRecord(settings, runId, 'BUILD_PLAN');
  const manifest = loadRunJsonArtifact<BuildManifestDocument>(
    settings,
    runId,
    'build_manifest.json'
  );

  if (!meta.stages.BUILD.approved || !buildApproval || !manifest) {
    recordActionAndLastRun(settings, {
      actionId,
      utcTimestamp,
      runId,
      stage: 'CODE_WRITE',
      actionType: 'MATERIALIZE_CODE',
      attempt: 0,
      checkResults: [
        {
          checkId: 'CHK_R11_BUILD_PLAN_APPROVED',
          passed: false,
          detail: 'Code write blocked: build plan has not received recorded approval.',
        },
      ],
      approvalDecision: 'PENDING',
      errorCode: 'ERR_BUILD_PLAN_NOT_APPROVED',
      status: 'LOCKED',
      modelMode: meta.modelMode,
      modelId: meta.modelId,
      summary: 'Blocked code file write per R11: build plan approval not recorded.',
      artifactPath: null,
    });
    throw new PipelineRuleError(
      409,
      'ERR_BUILD_PLAN_NOT_APPROVED',
      'No code file may be written until the build plan receives recorded approval (R11).'
    );
  }

  if (meta.codeMaterialized) {
    throw new PipelineRuleError(
      409,
      'ERR_CODE_ALREADY_WRITTEN',
      'Approved code files were already materialized for this run and remain immutable.'
    );
  }

  const runRootAbs = getRunRootAbs(settings);
  const runDir = getRunDirAbs(settings, runId);
  const runAppDirAbs = path.resolve(runDir, 'app');
  fs.mkdirSync(runAppDirAbs, { recursive: true });

  const writtenRelativePaths: string[] = [];

  try {
    for (const file of manifest.proposedFiles) {
      const targetAbs = path.resolve(runAppDirAbs, file.relativePath);
      assertSafeRunPath(targetAbs, runRootAbs, settings.allowedExtensions, {
        requireExtension: true,
      });
      if (!targetAbs.startsWith(runAppDirAbs + path.sep)) {
        throw new SecurityRuleError(
          'ERR_PATH_OUTSIDE_APP_DIR',
          `File "${file.relativePath}" escapes run app directory.`
        );
      }
      const secrets = scanForSecrets(file.content);
      if (secrets.length > 0) {
        throw new SecurityRuleError(
          'ERR_SECRET_IN_CODE',
          `Blocked code write containing secret pattern: ${secrets.join(', ')}.`
        );
      }
      writeImmutableRunFile(settings, targetAbs, file.content);
      writtenRelativePaths.push(`app/${file.relativePath}`);
    }
  } catch (err) {
    const errCode =
      err instanceof SecurityRuleError ? err.errorCode : 'ERR_CODE_MATERIALIZATION_FAILED';
    const errMsg = err instanceof Error ? err.message : String(err);
    recordActionAndLastRun(settings, {
      actionId,
      utcTimestamp,
      runId,
      stage: 'CODE_WRITE',
      actionType: 'SECURITY_REJECT',
      attempt: 1,
      checkResults: [
        {
          checkId: 'CHK_R2_R13_CODE_WRITE',
          passed: false,
          detail: errMsg,
        },
      ],
      approvalDecision: 'APPROVED',
      errorCode: errCode,
      status: 'NEEDS_HUMAN',
      modelMode: meta.modelMode,
      modelId: meta.modelId,
      summary: `Code materialization rejected (${errCode}).`,
      artifactPath: null,
    });
    throw new PipelineRuleError(400, errCode, errMsg);
  }

  meta.codeMaterialized = true;
  meta.materializedFiles = writtenRelativePaths;
  saveRunMetadata(settings, meta);

  recordActionAndLastRun(settings, {
    actionId,
    utcTimestamp,
    runId,
    stage: 'CODE_WRITE',
    actionType: 'MATERIALIZE_CODE',
    attempt: 1,
    checkResults: [
      {
        checkId: 'CHK_R11_BUILD_PLAN_APPROVED',
        passed: true,
        detail: `Build plan approval verified (${buildApproval.actionId}).`,
      },
      {
        checkId: 'CHK_R2_ALLOWLIST_PATHS',
        passed: true,
        detail: `Wrote ${writtenRelativePaths.length} allowlisted code file(s) inside ${runId}/app/.`,
      },
      {
        checkId: 'CHK_R13_NO_SECRETS',
        passed: true,
        detail: 'Verified zero secrets/tokens in written code files.',
      },
    ],
    approvalDecision: 'APPROVED',
    errorCode: null,
    status: 'DONE',
    modelMode: meta.modelMode,
    modelId: meta.modelId,
    summary: `Materialized ${writtenRelativePaths.length} approved code file(s) into ${runId}/app/.`,
    artifactPath: `${runId}/app/${manifest.entryFile}`,
  });

  const detail = getRunDetail(settings, runId);
  if (!detail) throw new PipelineRuleError(500, 'ERR_RUN_LOAD', 'Failed to load run.');
  return detail;
}
