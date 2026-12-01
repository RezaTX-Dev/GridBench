import { Router, type NextFunction, type Request, type Response } from "express";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { User } from "../../drizzle/schema";
import { createRun, createStudyConfig, deleteStudyConfig, getRun, listRuns, listStudyConfigs, updateRun, updateStudyConfig, interruptPendingRuns } from "../db";
import { requestUser, requireApprovedUser } from "../auth/session";

const router = Router();
const supportedBuses = new Set([14, 30, 57, 118, 300]);
const methodIds = ["mlp", "fno", "wno", "lno", "deeponet"] as const;
type MethodId = typeof methodIds[number];
type ModelSetting = { epochs: number; timeLimitSeconds: number; learningRate: number; hiddenWidth: number; modes?: number; layers?: number; waveletLevels?: number; poleCount?: number; sensorCount?: number; latentWidth?: number };
type StudyConfig = { busCount: number; selectedModels: MethodId[]; trainingSamples: number; seed: number; modelSettings: Record<MethodId, ModelSetting> };
const defaultSettings: Record<MethodId, ModelSetting> = {
  mlp: { epochs: 180, timeLimitSeconds: 30, learningRate: 0.008, hiddenWidth: 32 },
  fno: { epochs: 120, timeLimitSeconds: 30, learningRate: 0.003, hiddenWidth: 16, modes: 12, layers: 3 },
  wno: { epochs: 120, timeLimitSeconds: 30, learningRate: 0.003, hiddenWidth: 16, waveletLevels: 3 },
  lno: { epochs: 120, timeLimitSeconds: 30, learningRate: 0.003, hiddenWidth: 12, poleCount: 8 },
  deeponet: { epochs: 120, timeLimitSeconds: 30, learningRate: 0.003, hiddenWidth: 48, sensorCount: 64, latentWidth: 32 },
};

function requireSameOrigin(req: Request, res: Response, next: NextFunction) {
  const origin = req.get("origin");
  const host = (req.get("x-forwarded-host") ?? req.get("host") ?? "").split(",")[0].trim();
  const proto = (req.get("x-forwarded-proto") ?? (req.secure ? "https" : "http")).split(",")[0].trim();
  try {
    if (!origin || !host || new URL(origin).origin !== `${proto}://${host}`) {
      return res.status(403).json({ error: "A same-origin request is required." });
    }
    const referer = req.get("referer");
    if (referer && new URL(referer).origin !== origin) return res.status(403).json({ error: "A same-origin request is required." });
  } catch {
    return res.status(403).json({ error: "A same-origin request is required." });
  }
  next();
}

function integerIn(value: unknown, minimum: number, maximum: number, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= minimum && parsed <= maximum ? parsed : fallback;
}
function numberIn(value: unknown, minimum: number, maximum: number, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= minimum && parsed <= maximum ? parsed : fallback;
}
function sanitizeConfig(value: any, busFallback = 14, forceBusFallback = false): StudyConfig {
  const selectedModels: MethodId[] = Array.isArray(value?.selectedModels)
    ? Array.from(new Set<MethodId>((value.selectedModels as unknown[]).filter((item): item is MethodId => typeof item === "string" && methodIds.includes(item as MethodId))))
    : [...methodIds];
  if (!selectedModels.length) throw new Error("Select at least one learning method.");
  const busCount = !forceBusFallback && supportedBuses.has(Number(value?.busCount)) ? Number(value.busCount) : busFallback;
  const modelSettings = {} as Record<MethodId, ModelSetting>;
  for (const id of methodIds) {
    const raw = value?.modelSettings?.[id] ?? {};
    const base = defaultSettings[id];
    modelSettings[id] = {
      epochs: integerIn(raw.epochs, 1, 1000, base.epochs),
      timeLimitSeconds: integerIn(raw.timeLimitSeconds, 1, 120, base.timeLimitSeconds),
      learningRate: numberIn(raw.learningRate, 0.00001, 0.1, base.learningRate),
      hiddenWidth: integerIn(raw.hiddenWidth, 4, 128, base.hiddenWidth),
      ...(id === "fno" ? { modes: integerIn(raw.modes, 1, 128, base.modes ?? 12), layers: integerIn(raw.layers, 1, 6, base.layers ?? 3) } : {}),
      ...(id === "wno" ? { waveletLevels: integerIn(raw.waveletLevels, 1, 8, base.waveletLevels ?? 3) } : {}),
      ...(id === "lno" ? { poleCount: integerIn(raw.poleCount, 1, 16, base.poleCount ?? 8) } : {}),
      ...(id === "deeponet" ? { sensorCount: integerIn(raw.sensorCount, 2, Math.min(300, busCount), Math.min(base.sensorCount ?? 64, busCount)), latentWidth: integerIn(raw.latentWidth, 4, 128, base.latentWidth ?? 32) } : {}),
    };
  }
  return {
    busCount,
    selectedModels,
    trainingSamples: integerIn(value?.trainingSamples, 8, 256, 24),
    seed: integerIn(value?.seed, 1, 2147483647, 2026),
    modelSettings,
  };
}
function parseStoredConfig(json: string | null) {
  if (!json) return null;
  try { return JSON.parse(json); } catch { return null; }
}
function currentUser(req: Request) {
  return requestUser(req) as User;
}
function publicRun(run: any) {
  return {
    id: run.id,
    status: run.status,
    caseName: run.caseName,
    busCount: run.busCount,
    createdAt: run.createdAt,
    summary: parseStoredConfig(run.summaryJson),
    config: parseStoredConfig(run.configJson),
    errorMessage: run.errorMessage,
  };
}

function executePython(input: object): Promise<any> {
  return new Promise((resolve, reject) => {
    const script = path.resolve(process.cwd(), "python", "opf_engine.py");
    const child = spawn(process.env.PYTHON_BIN || "python3", [script], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    const timeout = setTimeout(() => child.kill("SIGTERM"), 9 * 60 * 1000);
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => { out += chunk; });
    child.stderr.on("data", chunk => { err += chunk; });
    child.on("error", error => { clearTimeout(timeout); reject(error); });
    child.on("close", code => {
      clearTimeout(timeout);
      if (code !== 0) return reject(new Error(err.slice(-3000) || `Python worker exited ${code}`));
      try { resolve(JSON.parse(out)); } catch { reject(new Error("Python worker returned invalid JSON")); }
    });
    child.stdin.end(JSON.stringify(input));
  });
}

let queue = Promise.resolve();
let outstandingRuns = 0;
const MAX_OUTSTANDING_RUNS = 3;
async function runBackground(id: string, busCount: number, config: StudyConfig) {
  try {
    await updateRun(id, { status: "running" });
    const result = await executePython({ busCount, seed: config.seed, config });
    const summary = { ...result.summary, provenance: result.provenance.status, branches: result.case.branchCount, generators: result.case.generatorCount };
    await updateRun(id, { status: "completed", summaryJson: JSON.stringify(summary), resultJson: JSON.stringify(result) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await updateRun(id, { status: "failed", errorMessage: message.slice(0, 4000) }).catch(console.error);
  }
}

router.use(requireApprovedUser);
router.get("/cases", (_req, res) => res.json({ cases: [...supportedBuses].map(busCount => ({ id: `synthetic-${busCount}`, name: `Synthetic ${busCount}-bus mesh`, busCount, source: "Generated demo topology", status: "demo" })) }));
router.get("/runs", async (req, res) => {
  try {
    const rows = await listRuns(currentUser(req).id);
    res.json({ runs: rows.map(publicRun) });
  } catch {
    res.status(503).json({ error: "Run history database unavailable" });
  }
});
router.get("/runs/:id", async (req, res) => {
  try {
    const row = await getRun(req.params.id, currentUser(req).id);
    if (!row) return res.status(404).json({ error: "Run not found" });
    return res.json({ ...publicRun(row), result: row.resultJson ? JSON.parse(row.resultJson) : null });
  } catch {
    return res.status(503).json({ error: "Run history database unavailable" });
  }
});
router.post("/runs", requireSameOrigin, async (req: Request, res: Response) => {
  const busCount = Number(req.body?.busCount);
  if (!supportedBuses.has(busCount)) return res.status(400).json({ error: "Choose a supported synthetic demo size: 14, 30, 57, 118, or 300 buses." });
  if (outstandingRuns >= MAX_OUTSTANDING_RUNS) return res.status(429).json({ error: "The comparison queue is full. Wait for a run to finish, then try again." });
  let config: StudyConfig;
  try { config = sanitizeConfig(req.body?.config, busCount, true); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : "Invalid training configuration." }); }
  const id = randomUUID();
  outstandingRuns += 1;
  try {
    await createRun({ id, userId: currentUser(req).id, status: "queued", caseName: `Synthetic ${busCount}-bus mesh`, busCount, configJson: JSON.stringify(config) });
    queue = queue.then(async () => {
      try { await runBackground(id, busCount, config); }
      finally { outstandingRuns = Math.max(0, outstandingRuns - 1); }
    }).catch(error => { outstandingRuns = Math.max(0, outstandingRuns - 1); console.error(error); });
    return res.status(202).json({ id, status: "queued" });
  } catch {
    outstandingRuns = Math.max(0, outstandingRuns - 1);
    return res.status(503).json({ error: "Could not save this run. Check the managed database migration and retry." });
  }
});

router.get("/configs", async (req, res) => {
  try {
    const rows = await listStudyConfigs(currentUser(req).id);
    res.json({ configs: rows.map(row => ({ id: row.id, name: row.name, config: parseStoredConfig(row.configJson), createdAt: row.createdAt, updatedAt: row.updatedAt })) });
  } catch { res.status(503).json({ error: "Saved configurations are unavailable." }); }
});
router.post("/configs", requireSameOrigin, async (req, res) => {
  const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 120) : "";
  if (!name) return res.status(400).json({ error: "Enter a name for this configuration." });
  try {
    const config = sanitizeConfig(req.body?.config);
    const id = randomUUID();
    await createStudyConfig({ id, userId: currentUser(req).id, name, configJson: JSON.stringify(config) });
    return res.status(201).json({ id, name, config });
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Could not save this configuration." });
  }
});
router.put("/configs/:id", requireSameOrigin, async (req, res) => {
  const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 120) : "";
  if (!name) return res.status(400).json({ error: "Enter a name for this configuration." });
  try {
    const config = sanitizeConfig(req.body?.config);
    const ok = await updateStudyConfig(req.params.id, currentUser(req).id, name, JSON.stringify(config));
    if (!ok) return res.status(404).json({ error: "Saved configuration not found." });
    return res.json({ id: req.params.id, name, config });
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Could not update this configuration." });
  }
});
router.delete("/configs/:id", requireSameOrigin, async (req, res) => {
  try {
    const ok = await deleteStudyConfig(req.params.id, currentUser(req).id);
    if (!ok) return res.status(404).json({ error: "Saved configuration not found." });
    return res.json({ success: true });
  } catch { return res.status(503).json({ error: "Could not delete saved configuration." }); }
});

export async function recoverInterruptedRuns() { await interruptPendingRuns(); }
export default router;
