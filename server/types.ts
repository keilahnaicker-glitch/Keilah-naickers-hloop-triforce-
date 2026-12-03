export type StageName = 'INPUT' | 'PLAN' | 'DESIGN' | 'BUILD' | 'CODE_WRITE';

export type StageStatus =
  | 'LOCKED'
  | 'READY'
  | 'RUNNING'
  | 'DONE'
  | 'APPROVED'
  | 'FAILED'
  | 'NEEDS_HUMAN';

export type ApprovalDecision =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'NOT_APPLICABLE';

export type ActionType =
  | 'CREATE_RUN'
  | 'RUN_STAGE'
  | 'APPROVE_STAGE'
  | 'REJECT_INPUT'
  | 'MATERIALIZE_CODE'
  | 'SECURITY_REJECT';

export type ModelMode = 'gemini' | 'offline-fake';

export type FeaturePriority = 'MUST' | 'SHOULD' | 'COULD';

export interface GovernanceConfig {
  clientOwner: string;
  supportOwner: string;
  budgetApproved: boolean;
  retentionDays: number;
  popiaApprovalRequired: boolean;
  practiceCasesOnly: boolean;
}

export interface TriForgeSettings {
  modelId: string;
  maxAttempts: number;
  inputMaxChars: number;
  runRoot: string;
  allowedExtensions: string[];
  governance: GovernanceConfig;
}

export interface PlanFeature {
  id: string;
  title: string;
  description: string;
  priority: FeaturePriority;
  acceptanceCriteria: string;
}

export interface PlanDocument {
  schemaVersion: '1.0';
  runId: string;
  createdUtc: string;
  appTitle: string;
  summary: string;
  targetConsultantUser: string;
  practiceCaseNote: string;
  features: PlanFeature[];
}

export interface DesignScreen {
  id: string;
  name: string;
  purpose: string;
  mappedFeatureIds: string[];
  layoutNotes: string;
}

export interface DesignEntity {
  entity: string;
  fields: string[];
  storageNote: string;
}

export interface DesignTraceabilityItem {
  featureId: string;
  priority: FeaturePriority;
  designComponent: string;
  notes: string;
}

export interface DesignDocument {
  schemaVersion: '1.0';
  runId: string;
  createdUtc: string;
  architectureSummary: string;
  screens: DesignScreen[];
  dataModel: DesignEntity[];
  featureTraceability: DesignTraceabilityItem[];
  constraintsVerification: {
    popiaPracticeOnly: boolean;
    localRunRootOnly: boolean;
    noExternalCrmOrEmail: boolean;
  };
}

export interface ProposedFile {
  relativePath: string;
  extension: string;
  purpose: string;
  content: string;
}

export interface BuildFeatureCoverageItem {
  featureId: string;
  priority: FeaturePriority;
  targetFile: string;
  implementationNote: string;
}

export interface BuildManifestDocument {
  schemaVersion: '1.0';
  runId: string;
  createdUtc: string;
  appName: string;
  runtimeStack: string;
  entryFile: string;
  featureCoverage: BuildFeatureCoverageItem[];
  proposedFiles: ProposedFile[];
}

export interface CheckResult {
  checkId: string;
  passed: boolean;
  detail: string;
}

export interface ActionRecord {
  actionId: string;
  utcTimestamp: string;
  runId: string;
  stage: StageName;
  actionType: ActionType;
  attempt: number;
  checkResults: CheckResult[];
  approvalDecision: ApprovalDecision;
  errorCode: string | null;
  status: StageStatus;
  modelMode: ModelMode;
  modelId: string;
  summary: string;
  artifactPath: string | null;
}

export interface ApprovalRecord {
  stage: 'PLAN' | 'DESIGN' | 'BUILD_PLAN';
  decision: 'APPROVED';
  approvedBy: string;
  utcTimestamp: string;
  actionId: string;
  artifactSha256: string;
}

export interface StageStateSummary {
  status: StageStatus;
  attemptsUsed: number;
  maxAttempts: number;
  lastChecks: CheckResult[];
  lastErrorCode: string | null;
  lastErrorDetail: string | null;
  approved: boolean;
  approvalUtc: string | null;
  artifactFile: string | null;
}

export interface RunMetadata {
  runId: string;
  createdUtc: string;
  modelMode: ModelMode;
  modelId: string;
  ideaLength: number;
  ideaPreview: string;
  popiaPracticeConfirmed: boolean;
  codeMaterialized: boolean;
  materializedFiles: string[];
  stages: {
    PLAN: StageStateSummary;
    DESIGN: StageStateSummary;
    BUILD: StageStateSummary;
  };
}

export interface RunDetailResponse {
  metadata: RunMetadata;
  ideaText: string;
  plan: PlanDocument | null;
  design: DesignDocument | null;
  buildManifest: BuildManifestDocument | null;
  actions: ActionRecord[];
  attemptSnapshots: {
    stage: 'PLAN' | 'DESIGN' | 'BUILD';
    attempt: number;
    fileName: string;
    passed: boolean;
    checks: CheckResult[];
    errorCode: string | null;
  }[];
}
