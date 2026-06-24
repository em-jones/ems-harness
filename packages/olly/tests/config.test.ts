import { ConfigProvider, Effect } from "effect";
import { expect, test } from "vite-plus/test";
import { OllyConfig, type ResolvedOllyConfig } from "../src/config.ts";

const read = (env: Record<string, string>): ResolvedOllyConfig =>
  Effect.runSync(
    OllyConfig.pipe(
      Effect.withConfigProvider(ConfigProvider.fromMap(new Map(Object.entries(env)))),
    ),
  );

test("disabled when both keys absent — endpoint + defaults still resolve", () => {
  const cfg = read({});
  expect(cfg.enabled).toBe(false);
  expect(cfg.otlpEndpoint).toBe("https://cloud.langfuse.com/api/public/otel");
  expect(cfg.otlpHeaders.Authorization).toBeUndefined();
  expect(cfg.otlpHeaders["x-langfuse-ingestion-version"]).toBe("4");
  expect(cfg.environment).toBe("production");
});

test("partial keys (public only) stay disabled — no half-auth", () => {
  expect(read({ LANGFUSE_PUBLIC_KEY: "pk-only" }).enabled).toBe(false);
});

test("both keys → enabled, Basic auth, region-aware OTLP endpoint", () => {
  const cfg = read({
    LANGFUSE_PUBLIC_KEY: "pk-lf-1",
    LANGFUSE_SECRET_KEY: "sk-lf-2",
    LANGFUSE_BASE_URL: "https://us.cloud.langfuse.com",
    LANGFUSE_TRACING_ENVIRONMENT: "staging",
  });
  expect(cfg.enabled).toBe(true);
  expect(cfg.environment).toBe("staging");
  expect(cfg.otlpEndpoint).toBe("https://us.cloud.langfuse.com/api/public/otel");
  expect(cfg.otlpHeaders.Authorization).toBe(
    `Basic ${Buffer.from("pk-lf-1:sk-lf-2").toString("base64")}`,
  );
});
