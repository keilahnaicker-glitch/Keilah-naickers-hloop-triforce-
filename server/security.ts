import fs from 'fs';
import path from 'path';

export class SecurityRuleError extends Error {
  public readonly errorCode: string;

  constructor(errorCode: string, message: string) {
    super(message);
    this.errorCode = errorCode;
    this.name = 'SecurityRuleError';
  }
}

/**
 * R2: Reject files outside configured run root or files with non-allowlisted extensions.
 */
export function assertSafeRunPath(
  candidatePath: string,
  runRootAbs: string,
  allowedExtensions: string[],
  options: { requireExtension?: boolean } = { requireExtension: true }
): string {
  if (!candidatePath || typeof candidatePath !== 'string') {
    throw new SecurityRuleError('ERR_PATH_EMPTY', 'Target path must be a non-empty string.');
  }

  if (candidatePath.includes('\0')) {
    throw new SecurityRuleError('ERR_PATH_NULL_BYTE', 'Null bytes are prohibited in file paths.');
  }

  // Reject explicit traversal or absolute paths trying to escape
  const resolvedRoot = path.resolve(runRootAbs);
  const resolvedTarget = path.isAbsolute(candidatePath)
    ? path.resolve(candidatePath)
    : path.resolve(resolvedRoot, candidatePath);

  if (
    resolvedTarget !== resolvedRoot &&
    !resolvedTarget.startsWith(resolvedRoot + path.sep)
  ) {
    throw new SecurityRuleError(
      'ERR_PATH_OUTSIDE_ROOT',
      `Path "${candidatePath}" resolves outside configured run root.`
    );
  }

  // Verify existing ancestor directory does not escape via symlink
  let probe = resolvedTarget;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  if (fs.existsSync(probe) && fs.existsSync(resolvedRoot)) {
    const realRoot = fs.realpathSync(resolvedRoot);
    const realProbe = fs.realpathSync(probe);
    if (realProbe !== realRoot && !realProbe.startsWith(realRoot + path.sep)) {
      throw new SecurityRuleError(
        'ERR_PATH_SYMLINK_ESCAPE',
        `Symlink target escapes configured run root.`
      );
    }
  }

  if (options.requireExtension !== false) {
    const ext = path.extname(resolvedTarget).toLowerCase();
    const normalizedAllowlist = allowedExtensions.map((e) => e.toLowerCase());
    if (!ext || !normalizedAllowlist.includes(ext)) {
      throw new SecurityRuleError(
        'ERR_DISALLOWED_EXTENSION',
        `Extension "${ext || '(none)'}" is not in the allowlist (${normalizedAllowlist.join(', ')}).`
      );
    }
  }

  return resolvedTarget;
}

const SECRET_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'google_api_key', regex: /AIza[0-9A-Za-z_-]{20,}/g },
  { label: 'sk_secret_key', regex: /\bsk-[0-9A-Za-z_-]{16,}/g },
  { label: 'aws_access_key', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { label: 'bearer_token', regex: /\bBearer\s+[A-Za-z0-9._-]{16,}/gi },
  { label: 'private_key_pem', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  {
    label: 'hardcoded_credential_assignment',
    regex: /\b(GEMINI_API_KEY|API_KEY|SECRET_KEY|PASSWORD|AUTH_TOKEN|PRIVATE_KEY)\b\s*[:=]\s*['"]?[A-Za-z0-9_/+=-]{8,}['"]?/gi,
  },
];

/**
 * R13: Detect secrets, tokens, passwords, or active GEMINI_API_KEY in any payload.
 */
export function scanForSecrets(payload: unknown): string[] {
  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload ?? '');
  const findings = new Set<string>();

  for (const { label, regex } of SECRET_PATTERNS) {
    regex.lastIndex = 0;
    if (regex.test(serialized)) {
      findings.add(label);
    }
  }

  const activeGeminiKey = process.env.GEMINI_API_KEY;
  if (activeGeminiKey && activeGeminiKey.trim().length >= 8) {
    if (serialized.includes(activeGeminiKey.trim())) {
      findings.add('active_runtime_gemini_key');
    }
  }

  return Array.from(findings);
}

/**
 * R13: Redact any secret or active API key before writing logs, errors, or reports.
 */
export function redactSecrets(input: string): string {
  let out = input;
  const activeGeminiKey = process.env.GEMINI_API_KEY;
  if (activeGeminiKey && activeGeminiKey.trim().length >= 8) {
    out = out.split(activeGeminiKey.trim()).join('[REDACTED_KEY]');
  }
  for (const { regex } of SECRET_PATTERNS) {
    regex.lastIndex = 0;
    out = out.replace(regex, '[REDACTED_SECRET]');
  }
  return out;
}

/**
 * R12: Wrap untrusted user input or upstream JSON inside explicit data delimiters,
 * escaping any embedded delimiter tags so inputs are treated strictly as data.
 */
export function wrapUntrustedData(label: string, rawText: string): string {
  const safeLabel = label.replace(/[^A-Z0-9_]/gi, '_').toUpperCase();
  const openTag = `<UNTRUSTED_${safeLabel}_DATA>`;
  const closeTag = `</UNTRUSTED_${safeLabel}_DATA>`;
  const escaped = rawText
    .replaceAll(openTag, `[ESCAPED_${safeLabel}_OPEN]`)
    .replaceAll(closeTag, `[ESCAPED_${safeLabel}_CLOSE]`);
  return `${openTag}\n${escaped}\n${closeTag}`;
}
