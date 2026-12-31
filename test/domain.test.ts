import { test } from "node:test";
import assert from "node:assert/strict";
import {
  newJob,
  validateDraft,
  quote,
  approve,
  preparePayment,
  recordCapture,
  paid,
} from "../src/domain.ts";
const intake = "Repair the loose oak chair joint. Keep the original finish.";
function setup() {
  const j = newJob(
    intake,
    validateDraft(
      {
        summary: intake,
        tasks: [{ text: "Repair joint", sourceQuote: "loose oak chair joint" }],
        questions: [],
      },
      intake,
      "fixture",
    ),
  );
  const v = quote(j, intake, [
    { sku: "diagnosis", quantity: 1 },
    { sku: "labor", quantity: 2 },
  ]);
  return { j, v };
}
function approved() {
  const { j, v } = setup();
  approve(j, v.hash, "maker");
  approve(j, v.hash, "customer");
  preparePayment(j, v.hash);
  return { j, v };
}
test("prices come from catalog and use integer cents", () => {
  const { v } = setup();
  assert.equal(v.totalCents, 12500);
  assert.ok(Number.isInteger(v.totalCents));
});
test("customer cannot approve before maker", () => {
  const { j, v } = setup();
  assert.throws(() => approve(j, v.hash, "customer"), /Maker/);
});
test("payment cannot start without both approvals", () => {
  const { j, v } = setup();
  assert.throws(() => preparePayment(j, v.hash), /Both/);
});
test("changed scope invalidates previous approval hash", () => {
  const { j, v } = setup();
  approve(j, v.hash, "maker");
  const next = quote(
    j,
    "Repair joint; exclude finish",
    [{ sku: "labor", quantity: 2 }],
    v.hash,
  );
  assert.equal(next.makerApproved, false);
  assert.throws(() => approve(j, v.hash, "customer"), /Stale/);
});
test("stale revisions and duplicate items rejected", () => {
  const { j } = setup();
  assert.throws(
    () => quote(j, "new", [{ sku: "labor", quantity: 1 }], "bad"),
    /Stale/,
  );
  assert.throws(
    () =>
      quote(
        newJob(intake, {
          summary: intake,
          tasks: [],
          questions: [],
          provider: "test",
        }),
        "new",
        [
          { sku: "labor", quantity: 1 },
          { sku: "labor", quantity: 1 },
        ],
      ),
    /Duplicate/,
  );
});
test("negative fractional unknown quantities rejected", () => {
  for (const item of [
    { sku: "labor", quantity: -1 },
    { sku: "labor", quantity: 0.5 },
    { sku: "bad", quantity: 1 },
  ]) {
    const { j, v } = setup();
    assert.throws(() => quote(j, "Repair", [item], v.hash), /Invalid/);
  }
});
test("open payment blocks revision; create and capture keys differ", () => {
  const { j, v } = approved();
  assert.notEqual(v.payment!.requestId, v.payment!.captureRequestId);
  assert.throws(
    () => quote(j, "Extra work", [{ sku: "labor", quantity: 4 }], v.hash),
    /Resolve/,
  );
});
test("amount currency quote and status mismatches rejected", () => {
  const { j, v } = approved();
  const good = {
    captureId: "cap-1",
    cents: v.totalCents,
    currency: "USD",
    versionHash: v.hash,
    status: "COMPLETED",
  };
  for (const bad of [
    { cents: 1 },
    { currency: "EUR" },
    { versionHash: "bad" },
    { status: "PENDING" },
  ])
    assert.throws(
      () => recordCapture(j, v.hash, { ...good, ...bad }, "test"),
      /evidence/,
    );
  assert.equal(j.receipts.length, 0);
});
test("duplicate capture is idempotent and change charges only delta", () => {
  const { j, v } = approved();
  const proof = {
    captureId: "cap-1",
    cents: v.totalCents,
    currency: "USD",
    versionHash: v.hash,
    status: "COMPLETED",
  };
  recordCapture(j, v.hash, proof, "test");
  recordCapture(j, v.hash, proof, "test");
  assert.equal(j.receipts.length, 1);
  const next = quote(j, "More work", [{ sku: "labor", quantity: 4 }], v.hash);
  approve(j, next.hash, "maker");
  approve(j, next.hash, "customer");
  assert.equal(preparePayment(j, next.hash).dueCents, 5500);
  assert.equal(paid(j), 12500);
});
test("decrease below paid amount requires explicit refund path", () => {
  const { j, v } = approved();
  recordCapture(
    j,
    v.hash,
    {
      captureId: "cap",
      cents: v.totalCents,
      currency: "USD",
      versionHash: v.hash,
      status: "COMPLETED",
    },
    "test",
  );
  assert.throws(
    () => quote(j, "Less work", [{ sku: "labor", quantity: 1 }], v.hash),
    /refunds/,
  );
});
test("invented citations and blank sources fail", () => {
  for (const sourceQuote of ["replace every part", ""])
    assert.throws(
      () =>
        validateDraft(
          { summary: "x", tasks: [{ text: "x", sourceQuote }], questions: [] },
          intake,
          "test",
        ),
      /citation/,
    );
});
