import fs from 'fs';
import path from 'path';
import type { GovernanceConfig, TriForgeSettings } from './types.ts';

const SETTINGS_PATH = path.resolve(process.cwd(), 'settings.json');

const DEFAULT_SETTINGS: TriForgeSettings = {
  modelId: 'gemini-3.1-flash-lite',
  maxAttempts: 2,
  inputMaxChars: 3000,
  runRoot: 'runs',
  allowedExtensions: ['.json', '.md', '.txt', '.py', '.html', '.css', '.js', '.ts', '.tsx'],
  governance: {
    clientOwner: 'Assigned Consultant Lead (Practice Case)',
    supportOwner: 'H9loop Training Support Desk',
    budgetApproved: false,
    retentionDays: 30,
    popiaApprovalRequired: true,
    practiceCasesOnly: true,
  },
};

export function loadSettings(): TriForgeSettings {
  if (!fs.existsSync(SETTINGS_PATH)) {
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(DEFAULT_SETTINGS, null, 2) + '\n', 'utf-8');
    return structuredClone(DEFAULT_SETTINGS);
  }
  const raw = fs.readFileSync(SETTINGS_PATH, 'utf-8');
  const parsed = JSON.parse(raw) as Partial<TriForgeSettings>;
  return {
    modelId: typeof parsed.modelId === 'string' && parsed.modelId.trim() ? parsed.modelId.trim() : DEFAULT_SETTINGS.modelId,
    maxAttempts: typeof parsed.maxAttempts === 'number' && parsed.maxAttempts >= 1 ? Math.min(parsed.maxAttempts, 2) : DEFAULT_SETTINGS.maxAttempts,
    inputMaxChars: typeof parsed.inputMaxChars === 'number' && parsed.inputMaxChars > 0 ? parsed.inputMaxChars : DEFAULT_SETTINGS.inputMaxChars,
    runRoot: typeof parsed.runRoot === 'string' && parsed.runRoot.trim() ? parsed.runRoot.trim() : DEFAULT_SETTINGS.runRoot,
    allowedExtensions: Array.isArray(parsed.allowedExtensions) && parsed.allowedExtensions.length > 0
      ? parsed.allowedExtensions.map((ext) => ext.toLowerCase())
      : DEFAULT_SETTINGS.allowedExtensions,
    governance: {
      clientOwner: parsed.governance?.clientOwner ?? DEFAULT_SETTINGS.governance.clientOwner,
      supportOwner: parsed.governance?.supportOwner ?? DEFAULT_SETTINGS.governance.supportOwner,
      budgetApproved: Boolean(parsed.governance?.budgetApproved ?? DEFAULT_SETTINGS.governance.budgetApproved),
      retentionDays: typeof parsed.governance?.retentionDays === 'number' ? parsed.governance.retentionDays : DEFAULT_SETTINGS.governance.retentionDays,
      popiaApprovalRequired: Boolean(parsed.governance?.popiaApprovalRequired ?? DEFAULT_SETTINGS.governance.popiaApprovalRequired),
      practiceCasesOnly: Boolean(parsed.governance?.practiceCasesOnly ?? DEFAULT_SETTINGS.governance.practiceCasesOnly),
    },
  };
}

export function updateGovernanceSettings(patch: Partial<GovernanceConfig>): TriForgeSettings {
  const current = loadSettings();
  const next: TriForgeSettings = {
    ...current,
    governance: {
      clientOwner: typeof patch.clientOwner === 'string' && patch.clientOwner.trim()
        ? patch.clientOwner.trim().slice(0, 120)
        : current.governance.clientOwner,
      supportOwner: typeof patch.supportOwner === 'string' && patch.supportOwner.trim()
        ? patch.supportOwner.trim().slice(0, 120)
        : current.governance.supportOwner,
      budgetApproved: typeof patch.budgetApproved === 'boolean'
        ? patch.budgetApproved
        : current.governance.budgetApproved,
      retentionDays: typeof patch.retentionDays === 'number' && patch.retentionDays >= 1 && patch.retentionDays <= 3650
        ? Math.floor(patch.retentionDays)
        : current.governance.retentionDays,
      popiaApprovalRequired: typeof patch.popiaApprovalRequired === 'boolean'
        ? patch.popiaApprovalRequired
        : current.governance.popiaApprovalRequired,
      practiceCasesOnly: true,
    },
  };
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(next, null, 2) + '\n', 'utf-8');
  return next;
}

export function getRunRootAbs(settings: TriForgeSettings): string {
  return path.resolve(process.cwd(), settings.runRoot);
}
