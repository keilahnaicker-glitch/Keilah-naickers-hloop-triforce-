import fs from 'fs';
import path from 'path';
import { assertSafeRunPath, scanForSecrets, SecurityRuleError } from './security.ts';
import type {
  BuildManifestDocument,
  CheckResult,
  DesignDocument,
  FeaturePriority,
  PlanDocument,
  TriForgeSettings,
} from './types.ts';

const VALID_PRIORITIES = new Set<FeaturePriority>(['MUST', 'SHOULD', 'COULD']);
const F_ID_REGEX = /^F[1-9]\d*$/;

export interface ValidationOutcome<T> {
  passed: boolean;
  checks: CheckResult[];
  failedCheckIds: string[];
  errorCode: string | null;
  sanitized: T | null;
}

/**
 * R1 + R13: Deterministic validation of plain-text idea input.
 */
export function validateIdeaInput(
  idea: unknown,
  settings: TriForgeSettings
): ValidationOutcome<string> {
  const checks: CheckResult[] = [];
  const text = typeof idea === 'string' ? idea : '';
  const trimmed = text.trim();

  const nonEmpty = trimmed.length > 0;
  checks.push({
    checkId: 'CHK_R1_NONEMPTY',
    passed: nonEmpty,
    detail: nonEmpty
      ? `Idea contains ${text.length} characters.`
      : 'Idea input is empty or whitespace only.',
  });

  const withinLimit = text.length <= settings.inputMaxChars;
  checks.push({
    checkId: 'CHK_R1_MAX_LENGTH',
    passed: withinLimit,
    detail: withinLimit
      ? `Input length ${text.length} <= ${settings.inputMaxChars} character limit.`
      : `Input length ${text.length} exceeds ${settings.inputMaxChars} character limit.`,
  });

  const secretFindings = scanForSecrets(text);
  const noSecrets = secretFindings.length === 0;
  checks.push({
    checkId: 'CHK_R13_NO_SECRETS_INPUT',
    passed: noSecrets,
    detail: noSecrets
      ? 'No API keys, passwords, or tokens detected in idea input.'
      : `Blocked secret pattern(s) in idea input: ${secretFindings.join(', ')}.`,
  });

  const failedCheckIds = checks.filter((c) => !c.passed).map((c) => c.checkId);
  let errorCode: string | null = null;
  if (!nonEmpty) errorCode = 'ERR_INPUT_EMPTY';
  else if (!withinLimit) errorCode = 'ERR_INPUT_TOO_LONG';
  else if (!noSecrets) errorCode = 'ERR_SECRET_IN_INPUT';

  return {
    passed: failedCheckIds.length === 0,
    checks,
    failedCheckIds,
    errorCode,
    sanitized: failedCheckIds.length === 0 ? text : null,
  };
}

/**
 * R4 + R6 + R12 + R13: Deterministic validation for Stage 1 (plan.json).
 * Ignores any self-reported status/done/approved fields from the model (R6).
 */
export function validatePlanOutput(
  rawObj: unknown,
  runId: string,
  utcTimestamp: string
): ValidationOutcome<PlanDocument> {
  const checks: CheckResult[] = [];
  const obj = rawObj && typeof rawObj === 'object' ? (rawObj as Record<string, unknown>) : null;

  const isObj = obj !== null && !Array.isArray(rawObj);
  checks.push({
    checkId: 'CHK_R4_VALID_OBJECT',
    passed: isObj,
    detail: isObj ? 'Plan output is a structured JSON object.' : 'Plan output is not a JSON object.',
  });

  const appTitle = typeof obj?.appTitle === 'string' ? obj.appTitle.trim() : '';
  const hasTitle = appTitle.length >= 2;
  checks.push({
    checkId: 'CHK_R4_TITLE',
    passed: hasTitle,
    detail: hasTitle ? `Plan title present: "${appTitle}".` : 'Plan appTitle is missing or empty.',
  });

  const rawFeatures = Array.isArray(obj?.features) ? obj.features : [];
  const hasFeatures = rawFeatures.length >= 1;
  checks.push({
    checkId: 'CHK_R4_FEATURES_NONEMPTY',
    passed: hasFeatures,
    detail: hasFeatures
      ? `Plan defines ${rawFeatures.length} feature(s).`
      : 'Plan features array is empty or missing.',
  });

  const seenIds = new Set<string>();
  let allIdsValidAndUnique = hasFeatures;
  let allPrioritiesValid = hasFeatures;
  let hasAtLeastOneMust = false;
  const badIdDetails: string[] = [];
  const badPriorityDetails: string[] = [];

  for (let idx = 0; idx < rawFeatures.length; idx++) {
    const f = rawFeatures[idx] as Record<string, unknown> | null;
    const id = typeof f?.id === 'string' ? f.id.trim() : '';
    const priority = typeof f?.priority === 'string' ? (f.priority.trim().toUpperCase() as FeaturePriority) : ('' as FeaturePriority);
    const title = typeof f?.title === 'string' ? f.title.trim() : '';
    const desc = typeof f?.description === 'string' ? f.description.trim() : '';

    if (!F_ID_REGEX.test(id) || seenIds.has(id)) {
      allIdsValidAndUnique = false;
      badIdDetails.push(`index ${idx}: "${id || '(missing)'}"`);
    } else {
      seenIds.add(id);
    }

    if (!VALID_PRIORITIES.has(priority) || !title || !desc) {
      allPrioritiesValid = false;
      badPriorityDetails.push(`${id || `index ${idx}`}: priority="${priority}"`);
    } else if (priority === 'MUST') {
      hasAtLeastOneMust = true;
    }
  }

  checks.push({
    checkId: 'CHK_R4_UNIQUE_F_IDS',
    passed: allIdsValidAndUnique,
    detail: allIdsValidAndUnique
      ? `All feature IDs match F1..Fn uniquely (${Array.from(seenIds).join(', ')}).`
      : `Invalid or duplicate feature ID(s): ${badIdDetails.join('; ') || 'missing features'}.`,
  });

  const priorityPass = allPrioritiesValid && hasAtLeastOneMust;
  checks.push({
    checkId: 'CHK_R4_PRIORITIES',
    passed: priorityPass,
    detail: priorityPass
      ? 'All features have valid MUST/SHOULD/COULD priorities and descriptions (at least one MUST).'
      : `Priority/content check failed (${badPriorityDetails.join('; ') || 'must include at least one MUST feature'}).`,
  });

  const secretFindings = scanForSecrets(rawObj);
  const noSecrets = secretFindings.length === 0;
  checks.push({
    checkId: 'CHK_R13_NO_SECRETS',
    passed: noSecrets,
    detail: noSecrets
      ? 'Zero secrets, credentials, or tokens found in plan output.'
      : `Secret pattern(s) detected: ${secretFindings.join(', ')}.`,
  });

  const failedCheckIds = checks.filter((c) => !c.passed).map((c) => c.checkId);
  const passed = failedCheckIds.length === 0;

  let sanitized: PlanDocument | null = null;
  if (passed && obj) {
    sanitized = {
      schemaVersion: '1.0',
      runId,
      createdUtc: utcTimestamp,
      appTitle,
      summary: typeof obj.summary === 'string' && obj.summary.trim() ? obj.summary.trim() : appTitle,
      targetConsultantUser:
        typeof obj.targetConsultantUser === 'string' && obj.targetConsultantUser.trim()
          ? obj.targetConsultantUser.trim()
          : 'Practice Consultant',
      practiceCaseNote: 'Fictional practice case only. No live client data.',
      features: rawFeatures.map((raw) => {
        const f = raw as Record<string, unknown>;
        return {
          id: String(f.id).trim(),
          title: String(f.title).trim(),
          description: String(f.description).trim(),
          priority: String(f.priority).trim().toUpperCase() as FeaturePriority,
          acceptanceCriteria:
            typeof f.acceptanceCriteria === 'string' && f.acceptanceCriteria.trim()
              ? f.acceptanceCriteria.trim()
              : 'Consultant can verify behavior deterministically.',
        };
      }),
    };
  }

  return {
    passed,
    checks,
    failedCheckIds,
    errorCode: passed ? null : failedCheckIds[0],
    sanitized,
  };
}

/**
 * R5 + R6 + R12 + R13: Deterministic validation for Stage 2 (design.json).
 */
export function validateDesignOutput(
  rawObj: unknown,
  plan: PlanDocument,
  runId: string,
  utcTimestamp: string
): ValidationOutcome<DesignDocument> {
  const checks: CheckResult[] = [];
  const obj = rawObj && typeof rawObj === 'object' ? (rawObj as Record<string, unknown>) : null;
  const isObj = obj !== null && !Array.isArray(rawObj);

  const archSummary = typeof obj?.architectureSummary === 'string' ? obj.architectureSummary.trim() : '';
  checks.push({
    checkId: 'CHK_R5_VALID_OBJECT',
    passed: isObj && archSummary.length >= 5,
    detail:
      isObj && archSummary.length >= 5
        ? 'Design output is a valid object with architectureSummary.'
        : 'Design output missing valid object structure or architectureSummary.',
  });

  const rawScreens = Array.isArray(obj?.screens) ? obj.screens : [];
  const rawEntities = Array.isArray(obj?.dataModel) ? obj.dataModel : [];
  const screensValid = rawScreens.length >= 1 && rawEntities.length >= 1;
  checks.push({
    checkId: 'CHK_R5_SCREENS_NONEMPTY',
    passed: screensValid,
    detail: screensValid
      ? `Design defines ${rawScreens.length} screen(s) and ${rawEntities.length} data model entity(ies).`
      : 'Design must define at least 1 screen and 1 data model entity.',
  });

  const allPlanIds = new Set(plan.features.map((f) => f.id));
  const mustIds = plan.features.filter((f) => f.priority === 'MUST').map((f) => f.id);
  const rawTrace = Array.isArray(obj?.featureTraceability) ? obj.featureTraceability : [];

  const traceSeen = new Set<string>();
  const traceDuplicates: string[] = [];
  const unknownIds = new Set<string>();

  for (const item of rawTrace) {
    const rec = item as Record<string, unknown> | null;
    const fid = typeof rec?.featureId === 'string' ? rec.featureId.trim() : '';
    if (!fid) continue;
    if (traceSeen.has(fid)) traceDuplicates.push(fid);
    traceSeen.add(fid);
    if (!allPlanIds.has(fid)) unknownIds.add(fid);
  }

  const screenMappedIds = new Set<string>();
  for (const scr of rawScreens) {
    const rec = scr as Record<string, unknown> | null;
    const mapped = Array.isArray(rec?.mappedFeatureIds) ? rec.mappedFeatureIds : [];
    for (const m of mapped) {
      const fid = typeof m === 'string' ? m.trim() : '';
      if (!fid) continue;
      screenMappedIds.add(fid);
      if (!allPlanIds.has(fid)) unknownIds.add(fid);
    }
  }

  const noDuplicates = rawTrace.length > 0 && traceDuplicates.length === 0;
  checks.push({
    checkId: 'CHK_R5_TRACEABILITY_NO_DUPLICATES',
    passed: noDuplicates,
    detail: noDuplicates
      ? 'Design featureTraceability contains unique feature IDs with no duplicates.'
      : `Duplicate or empty featureTraceability entries: ${traceDuplicates.join(', ') || 'empty traceability'}.`,
  });

  const missingFromTrace = mustIds.filter((id) => !traceSeen.has(id));
  const missingFromScreens = mustIds.filter((id) => !screenMappedIds.has(id));
  const mustPreserved = missingFromTrace.length === 0 && missingFromScreens.length === 0;
  checks.push({
    checkId: 'CHK_R5_MUST_PRESERVED',
    passed: mustPreserved,
    detail: mustPreserved
      ? `All ${mustIds.length} MUST feature ID(s) preserved across traceability and screens (${mustIds.join(', ')}).`
      : `Omitted MUST feature ID(s) — traceability missing: [${missingFromTrace.join(', ')}], screens missing: [${missingFromScreens.join(', ')}].`,
  });

  const noUnknown = unknownIds.size === 0;
  checks.push({
    checkId: 'CHK_R5_NO_UNKNOWN_IDS',
    passed: noUnknown,
    detail: noUnknown
      ? 'No hallucinated feature IDs outside approved plan.json.'
      : `Unknown feature ID(s) not in plan.json: ${Array.from(unknownIds).join(', ')}.`,
  });

  const secretFindings = scanForSecrets(rawObj);
  const noSecrets = secretFindings.length === 0;
  checks.push({
    checkId: 'CHK_R13_NO_SECRETS',
    passed: noSecrets,
    detail: noSecrets
      ? 'Zero secrets, credentials, or tokens found in design output.'
      : `Secret pattern(s) detected: ${secretFindings.join(', ')}.`,
  });

  const failedCheckIds = checks.filter((c) => !c.passed).map((c) => c.checkId);
  const passed = failedCheckIds.length === 0;

  let sanitized: DesignDocument | null = null;
  if (passed && obj) {
    const planPriorityById = new Map(plan.features.map((f) => [f.id, f.priority]));
    sanitized = {
      schemaVersion: '1.0',
      runId,
      createdUtc: utcTimestamp,
      architectureSummary: archSummary,
      screens: rawScreens.map((s, idx) => {
        const rec = s as Record<string, unknown>;
        return {
          id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `SCR_${idx + 1}`,
          name: typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : `Screen ${idx + 1}`,
          purpose: typeof rec.purpose === 'string' && rec.purpose.trim() ? rec.purpose.trim() : 'Consultant review view',
          mappedFeatureIds: Array.isArray(rec.mappedFeatureIds)
            ? rec.mappedFeatureIds.map((m) => String(m).trim()).filter(Boolean)
            : [],
          layoutNotes: typeof rec.layoutNotes === 'string' ? rec.layoutNotes.trim() : 'Single-page workbench layout',
        };
      }),
      dataModel: rawEntities.map((e, idx) => {
        const rec = e as Record<string, unknown>;
        return {
          entity: typeof rec.entity === 'string' && rec.entity.trim() ? rec.entity.trim() : `Entity_${idx + 1}`,
          fields: Array.isArray(rec.fields) ? rec.fields.map((fld) => String(fld).trim()).filter(Boolean) : ['id'],
          storageNote:
            typeof rec.storageNote === 'string' && rec.storageNote.trim()
              ? rec.storageNote.trim()
              : 'Local session / JSON state only',
        };
      }),
      featureTraceability: rawTrace.map((t) => {
        const rec = t as Record<string, unknown>;
        const fid = String(rec.featureId).trim();
        return {
          featureId: fid,
          priority: planPriorityById.get(fid) ?? 'SHOULD',
          designComponent:
            typeof rec.designComponent === 'string' && rec.designComponent.trim()
              ? rec.designComponent.trim()
              : 'Primary View',
          notes: typeof rec.notes === 'string' ? rec.notes.trim() : '',
        };
      }),
      constraintsVerification: {
        popiaPracticeOnly: true,
        localRunRootOnly: true,
        noExternalCrmOrEmail: true,
      },
    };
  }

  return {
    passed,
    checks,
    failedCheckIds,
    errorCode: passed ? null : failedCheckIds[0],
    sanitized,
  };
}

/**
 * R2 + R5 + R6 + R11 + R13: Deterministic validation for Stage 3 (build_manifest.json).
 */
export function validateBuildManifest(
  rawObj: unknown,
  plan: PlanDocument,
  runAppDirAbs: string,
  runRootAbs: string,
  settings: TriForgeSettings,
  runId: string,
  utcTimestamp: string
): ValidationOutcome<BuildManifestDocument> {
  const checks: CheckResult[] = [];
  const obj = rawObj && typeof rawObj === 'object' ? (rawObj as Record<string, unknown>) : null;
  const isObj = obj !== null && !Array.isArray(rawObj);

  const appName = typeof obj?.appName === 'string' ? obj.appName.trim() : '';
  const entryFile = typeof obj?.entryFile === 'string' ? obj.entryFile.trim() : '';
  const rawFiles = Array.isArray(obj?.proposedFiles) ? obj.proposedFiles : [];

  const validStruct = isObj && appName.length >= 2 && entryFile.length >= 3 && rawFiles.length >= 1;
  checks.push({
    checkId: 'CHK_R5_VALID_OBJECT',
    passed: validStruct,
    detail: validStruct
      ? `Build manifest defines "${appName}" with ${rawFiles.length} proposed file(s) and entry "${entryFile}".`
      : 'Build manifest missing appName, entryFile, or non-empty proposedFiles array.',
  });

  const allPlanIds = new Set(plan.features.map((f) => f.id));
  const mustIds = plan.features.filter((f) => f.priority === 'MUST').map((f) => f.id);
  const rawCoverage = Array.isArray(obj?.featureCoverage) ? obj.featureCoverage : [];

  const covSeen = new Set<string>();
  const covDuplicates: string[] = [];
  const covUnknown: string[] = [];

  for (const item of rawCoverage) {
    const rec = item as Record<string, unknown> | null;
    const fid = typeof rec?.featureId === 'string' ? rec.featureId.trim() : '';
    if (!fid) continue;
    if (covSeen.has(fid)) covDuplicates.push(fid);
    covSeen.add(fid);
    if (!allPlanIds.has(fid)) covUnknown.push(fid);
  }

  const noCovDuplicates = rawCoverage.length > 0 && covDuplicates.length === 0;
  checks.push({
    checkId: 'CHK_R5_COVERAGE_NO_DUPLICATES',
    passed: noCovDuplicates,
    detail: noCovDuplicates
      ? 'Build featureCoverage contains unique feature IDs with no duplicates.'
      : `Duplicate or missing featureCoverage entries: ${covDuplicates.join(', ') || 'empty coverage'}.`,
  });

  const missingMusts = mustIds.filter((id) => !covSeen.has(id));
  const mustPreserved = missingMusts.length === 0 && covUnknown.length === 0;
  checks.push({
    checkId: 'CHK_R5_MUST_PRESERVED',
    passed: mustPreserved,
    detail: mustPreserved
      ? `All ${mustIds.length} MUST feature ID(s) covered in build_manifest.json (${mustIds.join(', ')}).`
      : `Build coverage failed — missing MUST IDs: [${missingMusts.join(', ')}], unknown IDs: [${covUnknown.join(', ')}].`,
  });

  // R2: Check every proposed file path & extension against run root & allowlist
  let pathsSafe = rawFiles.length > 0;
  const pathErrors: string[] = [];
  const seenPaths = new Set<string>();

  for (const rawFile of rawFiles) {
    const rec = rawFile as Record<string, unknown> | null;
    const rel = typeof rec?.relativePath === 'string' ? rec.relativePath.trim() : '';
    const content = typeof rec?.content === 'string' ? rec.content : '';
    if (!rel || !content.trim()) {
      pathsSafe = false;
      pathErrors.push(`Empty relativePath or content in proposedFiles.`);
      continue;
    }
    if (path.isAbsolute(rel) || rel.includes('..')) {
      pathsSafe = false;
      pathErrors.push(`Disallowed traversal/absolute path "${rel}".`);
      continue;
    }
    const candidateFull = path.resolve(runAppDirAbs, rel);
    try {
      assertSafeRunPath(candidateFull, runRootAbs, settings.allowedExtensions, { requireExtension: true });
      if (!candidateFull.startsWith(runAppDirAbs + path.sep)) {
        pathsSafe = false;
        pathErrors.push(`Path "${rel}" escapes app directory.`);
      }
      if (seenPaths.has(rel)) {
        pathsSafe = false;
        pathErrors.push(`Duplicate proposed file path "${rel}".`);
      }
      seenPaths.add(rel);
    } catch (err) {
      pathsSafe = false;
      const msg = err instanceof SecurityRuleError ? `${err.errorCode}: ${err.message}` : String(err);
      pathErrors.push(msg);
    }
  }

  checks.push({
    checkId: 'CHK_R2_ALLOWLIST_PATHS',
    passed: pathsSafe,
    detail: pathsSafe
      ? `All ${rawFiles.length} proposed file path(s) stay inside run root and use allowlisted extensions.`
      : `Path/extension allowlist check failed: ${pathErrors.join(' | ')}`,
  });

  // R11: Verify no code files have been written prematurely before build-plan approval
  const appDirEmpty = !fs.existsSync(runAppDirAbs) || fs.readdirSync(runAppDirAbs).length === 0;
  checks.push({
    checkId: 'CHK_R11_NO_PREMATURE_CODE',
    passed: appDirEmpty,
    detail: appDirEmpty
      ? 'Verified zero code files written prior to separate build-plan approval.'
      : 'Code directory already contains files before build-plan approval!',
  });

  const entryExists = rawFiles.some((rf) => {
    const rec = rf as Record<string, unknown> | null;
    return typeof rec?.relativePath === 'string' && rec.relativePath.trim() === entryFile;
  });
  checks.push({
    checkId: 'CHK_BUILD_ENTRY_PRESENT',
    passed: entryExists,
    detail: entryExists
      ? `Entry file "${entryFile}" is present in proposedFiles.`
      : `Entry file "${entryFile}" is missing from proposedFiles.`,
  });

  const entryFileObj = rawFiles.find((rf) => {
    const rec = rf as Record<string, unknown> | null;
    return typeof rec?.relativePath === 'string' && rec.relativePath.trim() === entryFile;
  }) as Record<string, unknown> | undefined;
  const entryContent = typeof entryFileObj?.content === 'string' ? entryFileObj.content : '';
  const hasTriForgeCopy =
    entryContent.includes('H9loop TriForge') ||
    entryContent.includes('Three-Stage Pipeline') ||
    entryContent.includes('Action Ledger') ||
    entryContent.includes('Idea Intake');
  const isDistinctApp = entryExists && !hasTriForgeCopy;
  checks.push({
    checkId: 'CHK_BUILD_DISTINCT_APP',
    passed: isDistinctApp,
    detail: isDistinctApp
      ? `Generated entry "${entryFile}" renders the requested application independently without TriForge workbench navigation.`
      : `Generated entry "${entryFile}" contains TriForge workbench UI/navigation instead of the requested application.`,
  });

  const secretFindings = scanForSecrets(rawObj);
  const noSecrets = secretFindings.length === 0;
  checks.push({
    checkId: 'CHK_R13_NO_SECRETS',
    passed: noSecrets,
    detail: noSecrets
      ? 'Zero secrets, credentials, or tokens found in build manifest or proposed code.'
      : `Secret pattern(s) detected: ${secretFindings.join(', ')}.`,
  });

  const failedCheckIds = checks.filter((c) => !c.passed).map((c) => c.checkId);
  const passed = failedCheckIds.length === 0;

  let sanitized: BuildManifestDocument | null = null;
  if (passed && obj) {
    const planPriorityById = new Map(plan.features.map((f) => [f.id, f.priority]));
    sanitized = {
      schemaVersion: '1.0',
      runId,
      createdUtc: utcTimestamp,
      appName,
      runtimeStack:
        typeof obj.runtimeStack === 'string' && obj.runtimeStack.trim()
          ? obj.runtimeStack.trim()
          : 'HTML5/CSS3/Vanilla JS + Python Streamlit Export',
      entryFile,
      featureCoverage: rawCoverage.map((item) => {
        const rec = item as Record<string, unknown>;
        const fid = String(rec.featureId).trim();
        return {
          featureId: fid,
          priority: planPriorityById.get(fid) ?? 'SHOULD',
          targetFile: typeof rec.targetFile === 'string' && rec.targetFile.trim() ? rec.targetFile.trim() : entryFile,
          implementationNote: typeof rec.implementationNote === 'string' ? rec.implementationNote.trim() : '',
        };
      }),
      proposedFiles: rawFiles.map((rf) => {
        const rec = rf as Record<string, unknown>;
        const rel = String(rec.relativePath).trim();
        return {
          relativePath: rel,
          extension: path.extname(rel).toLowerCase(),
          purpose: typeof rec.purpose === 'string' && rec.purpose.trim() ? rec.purpose.trim() : 'Generated artifact',
          content: String(rec.content),
        };
      }),
    };
  }

  return {
    passed,
    checks,
    failedCheckIds,
    errorCode: passed ? null : failedCheckIds[0],
    sanitized,
  };
}
