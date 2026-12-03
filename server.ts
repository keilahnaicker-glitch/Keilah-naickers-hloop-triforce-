import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import {
  approveStage,
  createRun,
  materializeCodeFiles,
  PipelineRuleError,
  runBuildStage,
  runDesignStage,
  runPlanStage,
} from './server/pipeline.ts';
import { assertSafeRunPath, redactSecrets, SecurityRuleError } from './server/security.ts';
import { getRunRootAbs, loadSettings, updateGovernanceSettings } from './server/settings.ts';
import {
  getRunDetail,
  getRunDirAbs,
  listRuns,
  loadAllActions,
  readLastRunPointer,
} from './server/storage.ts';
import type { ModelMode } from './server/types.ts';
import { runAllRuleVerifications } from './server/verification.ts';

const PORT = 3000;

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const settings = loadSettings();
    const hasGeminiKey = Boolean(
      process.env.GEMINI_API_KEY &&
        process.env.GEMINI_API_KEY.trim() &&
        process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
    );
    res.json({
      ok: true,
      modelId: settings.modelId,
      geminiConfigured: hasGeminiKey,
    });
  });

  // Settings & Governance (R14)
  app.get('/api/settings', (_req: Request, res: Response) => {
    const settings = loadSettings();
    const hasGeminiKey = Boolean(
      process.env.GEMINI_API_KEY &&
        process.env.GEMINI_API_KEY.trim() &&
        process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
    );
    res.json({
      settings,
      geminiConfigured: hasGeminiKey,
    });
  });

  app.patch('/api/settings/governance', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const updated = updateGovernanceSettings({
      clientOwner: typeof body.clientOwner === 'string' ? body.clientOwner : undefined,
      supportOwner: typeof body.supportOwner === 'string' ? body.supportOwner : undefined,
      budgetApproved: typeof body.budgetApproved === 'boolean' ? body.budgetApproved : undefined,
      retentionDays: typeof body.retentionDays === 'number' ? body.retentionDays : undefined,
      popiaApprovalRequired:
        typeof body.popiaApprovalRequired === 'boolean' ? body.popiaApprovalRequired : undefined,
    });
    res.json({ settings: updated });
  });

  // Runs & Actions Ledger
  app.get('/api/runs', (_req: Request, res: Response) => {
    const settings = loadSettings();
    res.json({
      runs: listRuns(settings),
      lastRun: readLastRunPointer(settings),
      recentActions: loadAllActions(settings, 40),
    });
  });

  app.get('/api/runs/:runId', (req: Request, res: Response, next: NextFunction) => {
    try {
      const settings = loadSettings();
      const runId = String(req.params.runId);
      const detail = getRunDetail(settings, runId);
      if (!detail) {
        res.status(404).json({ errorCode: 'ERR_RUN_NOT_FOUND', message: `Run ${runId} not found.` });
        return;
      }
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  // Create Run (R1, R3, R13, R15)
  app.post('/api/runs', (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as Record<string, unknown>;
      const modelMode: ModelMode =
        body.modelMode === 'offline-fake' ? 'offline-fake' : 'gemini';
      const detail = createRun({
        ideaText: body.ideaText,
        modelMode,
        popiaPracticeConfirmed: Boolean(body.popiaPracticeConfirmed),
      });
      res.status(201).json(detail);
    } catch (err) {
      next(err);
    }
  });

  // Stage 1: Plan (R4, R6, R7, R8, R12, R13)
  app.post('/api/runs/:runId/plan', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const runId = String(req.params.runId);
      const detail = await runPlanStage(runId);
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  // Stage 2: Design (R5, R6, R7, R8, R9)
  app.post('/api/runs/:runId/design', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const runId = String(req.params.runId);
      const detail = await runDesignStage(runId);
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  // Stage 3: Build (R2, R5, R6, R7, R8, R10, R11)
  app.post('/api/runs/:runId/build', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const runId = String(req.params.runId);
      const detail = await runBuildStage(runId);
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  // Record Stage Approval (R9, R10, R11, R15)
  app.post('/api/runs/:runId/approve', (req: Request, res: Response, next: NextFunction) => {
    try {
      const runId = String(req.params.runId);
      const body = req.body as Record<string, unknown>;
      const stage = body.stage;
      if (stage !== 'PLAN' && stage !== 'DESIGN' && stage !== 'BUILD_PLAN') {
        res.status(400).json({
          errorCode: 'ERR_INVALID_APPROVAL_STAGE',
          message: 'Approval stage must be PLAN, DESIGN, or BUILD_PLAN.',
        });
        return;
      }
      const detail = approveStage({
        runId,
        stage,
        approvedBy: typeof body.approvedBy === 'string' ? body.approvedBy : undefined,
      });
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  // Materialize Code Files after Build-Plan Approval (R2, R11, R13, R15)
  app.post('/api/runs/:runId/materialize', (req: Request, res: Response, next: NextFunction) => {
    try {
      const runId = String(req.params.runId);
      const detail = materializeCodeFiles(runId);
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  // Read materialized file contents safely (R2)
  app.get('/api/runs/:runId/files', (req: Request, res: Response, next: NextFunction) => {
    try {
      const settings = loadSettings();
      const runId = String(req.params.runId);
      const detail = getRunDetail(settings, runId);
      if (!detail) {
        res.status(404).json({ errorCode: 'ERR_RUN_NOT_FOUND', message: `Run ${runId} not found.` });
        return;
      }
      const runRootAbs = getRunRootAbs(settings);
      const runDirAbs = getRunDirAbs(settings, runId);
      const files: Array<{ relativePath: string; content: string }> = [];

      for (const rel of detail.metadata.materializedFiles) {
        const fullAbs = assertSafeRunPath(
          path.resolve(runDirAbs, rel),
          runRootAbs,
          settings.allowedExtensions,
          { requireExtension: true }
        );
        if (fs.existsSync(fullAbs)) {
          files.push({
            relativePath: rel,
            content: fs.readFileSync(fullAbs, 'utf-8'),
          });
        }
      }
      res.json({ files });
    } catch (err) {
      next(err);
    }
  });

  // Preview materialized web app safely inside sandboxed iframe (R2, R11)
  app.get(/^\/api\/runs\/([^/]+)\/preview(?:\/(.*))?$/, (req: Request, res: Response, next: NextFunction) => {
    try {
      const settings = loadSettings();
      const runId = decodeURIComponent(String(req.params[0] ?? ''));
      const rawRel = String(req.params[1] ?? '').trim();
      const relFile = rawRel ? decodeURIComponent(rawRel) : 'index.html';
      const runRootAbs = getRunRootAbs(settings);
      const runAppDir = path.resolve(getRunDirAbs(settings, runId), 'app');

      const targetAbs = assertSafeRunPath(
        path.resolve(runAppDir, relFile),
        runRootAbs,
        settings.allowedExtensions,
        { requireExtension: true }
      );
      if (!targetAbs.startsWith(runAppDir + path.sep) || !fs.existsSync(targetAbs)) {
        res.status(404).send('Preview file not found.');
        return;
      }
      const ext = path.extname(targetAbs).toLowerCase();
      const mimeMap: Record<string, string> = {
        '.html': 'text/html; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.md': 'text/markdown; charset=utf-8',
        '.txt': 'text/plain; charset=utf-8',
        '.py': 'text/plain; charset=utf-8',
      };
      res.setHeader('Content-Type', mimeMap[ext] ?? 'text/plain; charset=utf-8');
      res.send(fs.readFileSync(targetAbs, 'utf-8'));
    } catch (err) {
      next(err);
    }
  });

  // Automated R1-R15 Rule Verification Suite (offline-fake mode)
  app.post('/api/verify-rules', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const report = await runAllRuleVerifications();
      res.json(report);
    } catch (err) {
      next(err);
    }
  });

  // Structured API error handler (never leaks secrets per R13)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof PipelineRuleError) {
      res.status(err.statusCode).json({
        errorCode: err.errorCode,
        message: redactSecrets(err.message),
        checks: err.checks,
      });
      return;
    }
    if (err instanceof SecurityRuleError) {
      res.status(400).json({
        errorCode: err.errorCode,
        message: redactSecrets(err.message),
      });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({
      errorCode: 'ERR_INTERNAL_SERVER',
      message: redactSecrets(msg),
    });
  });

  // Mount Vite dev middleware or static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`H9loop TriForge server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start H9loop TriForge server:', err);
  process.exit(1);
});
