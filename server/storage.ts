import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { assertSafeRunPath, redactSecrets } from './security.ts';
import { getRunRootAbs } from './settings.ts';
import type {
  ActionRecord,
  ApprovalRecord,
  BuildManifestDocument,
  CheckResult,
  DesignDocument,
  PlanDocument,
  RunDetailResponse,
  RunMetadata,
  StageStateSummary,
  TriForgeSettings,
} from './types.ts';

function compactUtcNow(): string {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function generateRunId(prefix = 'run'): string {
  const rand = crypto.randomBytes(3).toString('hex');
  return `${prefix}_${compactUtcNow()}_${rand}`;
}

export function generateActionId(): string {
  const rand = crypto.randomBytes(4).toString('hex');
  return `act_${compactUtcNow()}_${rand}`;
}

export function sha256OfJson(obj: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

export function ensureRunRoot(settings: TriForgeSettings): string {
  const root = getRunRootAbs(settings);
  fs.mkdirSync(root, { recursive: true });
  return root;
}

export function getRunDirAbs(settings: TriForgeSettings, runId: string): string {
  const root = ensureRunRoot(settings);
  if (!/^[a-zA-Z0-9_-]+$/.test(runId)) {
    throw new Error(`Invalid runId format: ${runId}`);
  }
  return path.resolve(root, runId);
}

/**
 * Write an immutable file using exclusive creation ('wx') after R2 path & extension verification.
 */
export function writeImmutableRunFile(
  settings: TriForgeSettings,
  targetAbs: string,
  content: string
): void {
  const root = ensureRunRoot(settings);
  const safePath = assertSafeRunPath(targetAbs, root, settings.allowedExtensions, {
    requireExtension: true,
  });
  fs.mkdirSync(path.dirname(safePath), { recursive: true });
  const sanitizedContent = redactSecrets(content);
  fs.writeFileSync(safePath, sanitizedContent, { encoding: 'utf-8', flag: 'wx' });
}

/**
 * R15: Record exact immutable action record AND update last_run.json pointer
 * without replacing any historical action records.
 */
export function recordActionAndLastRun(
  settings: TriForgeSettings,
  record: ActionRecord,
  options: { folderRunId?: string } = {}
): string {
  const root = ensureRunRoot(settings);
  const folderId = options.folderRunId ?? record.runId;
  const actionsDir = path.resolve(root, folderId, 'actions');
  fs.mkdirSync(actionsDir, { recursive: true });

  const actionFileAbs = path.resolve(actionsDir, `${record.actionId}.json`);
  const safeRecord: ActionRecord = {
    ...record,
    summary: redactSecrets(record.summary),
    checkResults: record.checkResults.map((c) => ({
      ...c,
      detail: redactSecrets(c.detail),
    })),
  };

  writeImmutableRunFile(settings, actionFileAbs, JSON.stringify(safeRecord, null, 2) + '\n');

  // Update last_run.json pointer (convenience pointer to latest action per R15)
  const lastRunAbs = assertSafeRunPath(
    path.resolve(root, 'last_run.json'),
    root,
    settings.allowedExtensions,
    { requireExtension: true }
  );
  const lastRunPayload = {
    pointerNote:
      'Latest-action pointer updated per R15 without modifying historical immutable action records.',
    ...safeRecord,
  };
  fs.writeFileSync(lastRunAbs, JSON.stringify(lastRunPayload, null, 2) + '\n', 'utf-8');

  return path.relative(root, actionFileAbs);
}

export function readLastRunPointer(settings: TriForgeSettings): Record<string, unknown> | null {
  const root = ensureRunRoot(settings);
  const lastRunAbs = path.resolve(root, 'last_run.json');
  if (!fs.existsSync(lastRunAbs)) return null;
  try {
    return JSON.parse(fs.readFileSync(lastRunAbs, 'utf-8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function createInitialStageState(
  status: StageStateSummary['status'],
  maxAttempts: number
): StageStateSummary {
  return {
    status,
    attemptsUsed: 0,
    maxAttempts,
    lastChecks: [],
    lastErrorCode: null,
    lastErrorDetail: null,
    approved: false,
    approvalUtc: null,
    artifactFile: null,
  };
}

export function saveRunMetadata(settings: TriForgeSettings, metadata: RunMetadata): void {
  const runDir = getRunDirAbs(settings, metadata.runId);
  fs.mkdirSync(runDir, { recursive: true });
  const metaAbs = assertSafeRunPath(
    path.resolve(runDir, 'run_meta.json'),
    ensureRunRoot(settings),
    settings.allowedExtensions,
    { requireExtension: true }
  );
  fs.writeFileSync(metaAbs, JSON.stringify(metadata, null, 2) + '\n', 'utf-8');
}

export function loadRunMetadata(settings: TriForgeSettings, runId: string): RunMetadata | null {
  const runDir = getRunDirAbs(settings, runId);
  const metaAbs = path.resolve(runDir, 'run_meta.json');
  if (!fs.existsSync(metaAbs)) return null;
  return JSON.parse(fs.readFileSync(metaAbs, 'utf-8')) as RunMetadata;
}

export function listRuns(settings: TriForgeSettings, includeVerification = false): RunMetadata[] {
  const root = ensureRunRoot(settings);
  if (!fs.existsSync(root)) return [];
  const entries = fs.readdirSync(root, { withFileTypes: true });
  const runs: RunMetadata[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('_')) continue;
    if (!includeVerification && entry.name.startsWith('verify_')) continue;
    const meta = loadRunMetadata(settings, entry.name);
    if (meta) runs.push(meta);
  }
  return runs.sort((a, b) => b.createdUtc.localeCompare(a.createdUtc));
}

export function loadRunJsonArtifact<T>(
  settings: TriForgeSettings,
  runId: string,
  fileName: string
): T | null {
  const root = ensureRunRoot(settings);
  const runDir = getRunDirAbs(settings, runId);
  const targetAbs = assertSafeRunPath(
    path.resolve(runDir, fileName),
    root,
    settings.allowedExtensions,
    { requireExtension: true }
  );
  if (!fs.existsSync(targetAbs)) return null;
  return JSON.parse(fs.readFileSync(targetAbs, 'utf-8')) as T;
}

export function readApprovalRecord(
  settings: TriForgeSettings,
  runId: string,
  stage: 'PLAN' | 'DESIGN' | 'BUILD_PLAN'
): ApprovalRecord | null {
  const fileMap = {
    PLAN: 'approval.plan.json',
    DESIGN: 'approval.design.json',
    BUILD_PLAN: 'approval.build_plan.json',
  } as const;
  return loadRunJsonArtifact<ApprovalRecord>(settings, runId, fileMap[stage]);
}

export function loadActionsForRun(settings: TriForgeSettings, runId: string): ActionRecord[] {
  const runDir = getRunDirAbs(settings, runId);
  const actionsDir = path.resolve(runDir, 'actions');
  if (!fs.existsSync(actionsDir)) return [];
  const files = fs.readdirSync(actionsDir).filter((f) => f.endsWith('.json'));
  const records: ActionRecord[] = [];
  for (const file of files) {
    try {
      const content = fs.readFileSync(path.resolve(actionsDir, file), 'utf-8');
      records.push(JSON.parse(content) as ActionRecord);
    } catch {
      // skip malformed
    }
  }
  return records.sort((a, b) => b.utcTimestamp.localeCompare(a.utcTimestamp));
}

export function loadAllActions(settings: TriForgeSettings, limit = 50): ActionRecord[] {
  const root = ensureRunRoot(settings);
  if (!fs.existsSync(root)) return [];
  const all: ActionRecord[] = [];
  const entries = fs.readdirSync(root, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('verify_')) continue;
    const actionsDir = path.resolve(root, entry.name, 'actions');
    if (!fs.existsSync(actionsDir)) continue;
    for (const file of fs.readdirSync(actionsDir)) {
      if (!file.endsWith('.json')) continue;
      try {
        all.push(JSON.parse(fs.readFileSync(path.resolve(actionsDir, file), 'utf-8')) as ActionRecord);
      } catch {
        // ignore
      }
    }
  }
  return all.sort((a, b) => b.utcTimestamp.localeCompare(a.utcTimestamp)).slice(0, limit);
}

export function loadAttemptSnapshots(
  settings: TriForgeSettings,
  runId: string
): RunDetailResponse['attemptSnapshots'] {
  const runDir = getRunDirAbs(settings, runId);
  const attemptsDir = path.resolve(runDir, 'attempts');
  if (!fs.existsSync(attemptsDir)) return [];
  const files = fs.readdirSync(attemptsDir).filter((f) => f.endsWith('.json')).sort();
  const out: RunDetailResponse['attemptSnapshots'] = [];
  for (const file of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.resolve(attemptsDir, file), 'utf-8')) as {
        stage: 'PLAN' | 'DESIGN' | 'BUILD';
        attempt: number;
        passed: boolean;
        checks: CheckResult[];
        errorCode: string | null;
      };
      out.push({
        stage: parsed.stage,
        attempt: parsed.attempt,
        fileName: `attempts/${file}`,
        passed: parsed.passed,
        checks: parsed.checks ?? [],
        errorCode: parsed.errorCode ?? null,
      });
    } catch {
      // ignore
    }
  }
  return out;
}

export function getRunDetail(settings: TriForgeSettings, runId: string): RunDetailResponse | null {
  const metadata = loadRunMetadata(settings, runId);
  if (!metadata) return null;
  const runDir = getRunDirAbs(settings, runId);
  const ideaPath = path.resolve(runDir, 'idea.txt');
  const ideaText = fs.existsSync(ideaPath) ? fs.readFileSync(ideaPath, 'utf-8') : '';

  return {
    metadata,
    ideaText,
    plan: loadRunJsonArtifact<PlanDocument>(settings, runId, 'plan.json'),
    design: loadRunJsonArtifact<DesignDocument>(settings, runId, 'design.json'),
    buildManifest: loadRunJsonArtifact<BuildManifestDocument>(settings, runId, 'build_manifest.json'),
    actions: loadActionsForRun(settings, runId),
    attemptSnapshots: loadAttemptSnapshots(settings, runId),
  };
}
