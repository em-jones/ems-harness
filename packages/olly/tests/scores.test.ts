import { expect, test } from "vite-plus/test";
import { toScoreBody } from "../src/index.ts";

test("numeric score: dataType inferred, deterministic idempotency id", () => {
  const body = toScoreBody({ name: "correctness", value: 0.8, traceId: "t1" }, "production");
  expect(body).toMatchObject({
    id: "t1-correctness",
    traceId: "t1",
    name: "correctness",
    value: 0.8,
    dataType: "NUMERIC",
    environment: "production",
  });
});

test("string value infers CATEGORICAL", () => {
  expect(toScoreBody({ name: "verdict", value: "pass", traceId: "t2" }, "staging").dataType).toBe(
    "CATEGORICAL",
  );
});

test("explicit dataType + optional comment/observation are preserved", () => {
  const body = toScoreBody(
    {
      name: "safe",
      value: 1,
      dataType: "BOOLEAN",
      comment: "looks fine",
      observationId: "o1",
      traceId: "t3",
    },
    "prod",
  );
  expect(body).toMatchObject({ dataType: "BOOLEAN", comment: "looks fine", observationId: "o1" });
});

test("omitted optionals are absent (not undefined keys) in the wire body", () => {
  const body = toScoreBody({ name: "n", value: 1, traceId: "t4" }, "prod");
  expect("comment" in body).toBe(false);
  expect("observationId" in body).toBe(false);
});
