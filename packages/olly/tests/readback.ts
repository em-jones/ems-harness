/**
 * Langfuse read-back helpers for the e2e tier — plain `fetch`, no Langfuse SDK.
 *
 * The control path never reads Langfuse; only this test seam does, over the
 * public REST API with Basic auth (the same keys olly's score sink writes with).
 * Ingestion is async + batched, so a trace/score is not queryable the instant it
 * is dispatched — callers poll with a deadline.
 */

export interface ReadConfig {
  readonly publicKey: string;
  readonly secretKey: string;
  readonly baseUrl: string;
}

/** Read keys + host the same way `OllyConfig` does. Null when keys are absent. */
export function readConfig(): ReadConfig | null {
  const publicKey = process.env.LANGFUSE_PUBLIC_KEY;
  const secretKey = process.env.LANGFUSE_SECRET_KEY;
  if (!publicKey || !secretKey) return null;
  const baseUrl = process.env.LANGFUSE_BASE_URL ?? "https://cloud.langfuse.com";
  return { publicKey, secretKey, baseUrl };
}

/** e2e gate: opt-in flag + a keyed (and presumably reachable) Langfuse. */
export function langfuseE2eEnabled(): boolean {
  return process.env.LANGFUSE_E2E === "1" && readConfig() !== null;
}

const authHeader = (cfg: ReadConfig): string =>
  `Basic ${Buffer.from(`${cfg.publicKey}:${cfg.secretKey}`).toString("base64")}`;

/** A single observation from the public trace-details API (loosely typed). */
export interface Observation {
  readonly id: string;
  /** Langfuse observation type — "SPAN", "GENERATION", or "EVENT". */
  readonly type: string;
  readonly name?: string | null;
  readonly parentObservationId?: string | null;
  readonly usageDetails?: Record<string, number> | null;
  readonly costDetails?: Record<string, number> | null;
}

export interface TraceDetails {
  readonly id: string;
  readonly observations: Observation[];
}

export interface TraceScore {
  readonly name: string;
  readonly value: number | string;
  readonly dataType?: string | null;
  readonly environment?: string | null;
  readonly comment?: string | null;
  readonly traceId?: string | null;
}

async function getJson(cfg: ReadConfig, path: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${cfg.baseUrl}${path}`, {
    headers: { Authorization: authHeader(cfg) },
  });
  const body = await res.json().catch(() => undefined);
  return { status: res.status, body };
}

/** Fetch a trace's observations. Null until the trace is first ingested (404). */
export async function getTrace(cfg: ReadConfig, traceId: string): Promise<TraceDetails | null> {
  const { status, body } = await getJson(cfg, `/api/public/traces/${traceId}`);
  if (status === 404) return null;
  if (status !== 200) throw new Error(`GET trace ${traceId} → HTTP ${status}`);
  return body as TraceDetails;
}

/** Fetch the scores attached to a trace. */
export async function getScores(cfg: ReadConfig, traceId: string): Promise<TraceScore[]> {
  const { status, body } = await getJson(
    cfg,
    `/api/public/scores?traceId=${encodeURIComponent(traceId)}`,
  );
  if (status !== 200) throw new Error(`GET scores for ${traceId} → HTTP ${status}`);
  return ((body as { data?: TraceScore[] }).data ?? []) as TraceScore[];
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Poll until at least `minObservations` are present, else throw on timeout. */
export async function pollTrace(
  cfg: ReadConfig,
  traceId: string,
  opts: { minObservations?: number; timeoutMs?: number; intervalMs?: number } = {},
): Promise<TraceDetails> {
  const min = opts.minObservations ?? 1;
  const deadline = Date.now() + (opts.timeoutMs ?? 30_000);
  const interval = opts.intervalMs ?? 1_500;
  let last: TraceDetails | null = null;

  while (Date.now() < deadline) {
    last = await getTrace(cfg, traceId);
    if ((last?.observations?.length ?? 0) >= min) return last as TraceDetails;
    await sleep(interval);
  }
  throw new Error(
    `pollTrace timed out for ${traceId}: got ${last?.observations?.length ?? 0}/${min} observations`,
  );
}

/** Poll until at least `minScores` scores are attached, else throw on timeout. */
export async function pollScores(
  cfg: ReadConfig,
  traceId: string,
  opts: { minScores?: number; timeoutMs?: number; intervalMs?: number } = {},
): Promise<TraceScore[]> {
  const min = opts.minScores ?? 1;
  const deadline = Date.now() + (opts.timeoutMs ?? 30_000);
  const interval = opts.intervalMs ?? 1_500;
  let last: TraceScore[] = [];

  while (Date.now() < deadline) {
    last = await getScores(cfg, traceId);
    if (last.length >= min) return last;
    await sleep(interval);
  }
  throw new Error(`pollScores timed out for ${traceId}: got ${last.length}/${min} scores`);
}

export const byName = (obs: Observation[], name: string): Observation | undefined =>
  obs.find((o) => o.name === name);

export const ofType = (obs: Observation[], type: string): Observation[] =>
  obs.filter((o) => o.type === type);
