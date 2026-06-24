import { Config, Option, Redacted } from "effect";

/**
 * Resolved olly configuration. The langfuse half is just two facts olly owns —
 * the OTLP endpoint and the Basic-auth header — that the *application* plugs
 * into its OpenTelemetry exporter. olly never instantiates the SDK itself (a
 * library uses the `@opentelemetry/api` facade; the app owns the one global
 * provider), so this config object is the entire langfuse-tracing contract.
 */
export interface ResolvedOllyConfig {
  /** True only when both Langfuse keys are present. Absent keys → observability
   *  disabled; the harness runs exactly as before, with zero trace overhead. */
  readonly enabled: boolean;
  readonly baseUrl: string;
  /** Langfuse "environment" dimension stamped on every score. */
  readonly environment: string;
  /** `Basic <base64(pk:sk)>` — undefined when disabled. */
  readonly basicAuth: Option.Option<string>;
  /** OTLP trace endpoint the app's exporter should target. */
  readonly otlpEndpoint: string;
  /** Headers the app's OTLP exporter must send (auth + ingestion version). */
  readonly otlpHeaders: Record<string, string>;
}

const basicAuthOf = (publicKey: string, secretKey: string): string =>
  Buffer.from(`${publicKey}:${secretKey}`).toString("base64");

/**
 * Read olly config from the environment via Effect `Config`:
 *   - `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` — enable tracing + scores.
 *   - `LANGFUSE_BASE_URL` — region host (default EU cloud).
 *   - `LANGFUSE_TRACING_ENVIRONMENT` — score environment label (default "production").
 *
 * Keys are optional: when either is missing, {@link ResolvedOllyConfig.enabled}
 * is false and the live layer collapses to the no-op tracer.
 */
export const OllyConfig: Config.Config<ResolvedOllyConfig> = Config.map(
  Config.all({
    publicKey: Config.option(Config.string("LANGFUSE_PUBLIC_KEY")),
    secretKey: Config.option(Config.redacted("LANGFUSE_SECRET_KEY")),
    baseUrl: Config.string("LANGFUSE_BASE_URL").pipe(
      Config.withDefault("https://cloud.langfuse.com"),
    ),
    environment: Config.string("LANGFUSE_TRACING_ENVIRONMENT").pipe(
      Config.withDefault("production"),
    ),
  }),
  ({ publicKey, secretKey, baseUrl, environment }): ResolvedOllyConfig => {
    const auth = Option.zipWith(publicKey, secretKey, (pk, sk) =>
      basicAuthOf(pk, Redacted.value(sk)),
    );
    const headers: Record<string, string> = {
      "x-langfuse-ingestion-version": "4",
      ...Option.match(auth, {
        onNone: () => ({}),
        onSome: (a) => ({ Authorization: `Basic ${a}` }),
      }),
    };
    return {
      enabled: Option.isSome(auth),
      baseUrl,
      environment,
      basicAuth: auth,
      otlpEndpoint: `${baseUrl}/api/public/otel`,
      otlpHeaders: headers,
    };
  },
);
