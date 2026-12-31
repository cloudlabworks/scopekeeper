import { createHash, randomUUID } from "node:crypto";

export const catalog = Object.freeze([
  { sku: "diagnosis", label: "Inspection and diagnosis", cents: 3500 },
  { sku: "labor", label: "Workshop labor · 30 minutes", cents: 4500 },
  { sku: "hardware", label: "Replacement hardware kit", cents: 1800 },
  { sku: "finish", label: "Surface finishing materials", cents: 2400 },
]);
export class DomainError extends Error {
  status = 409;
}
export function requireThat(ok: unknown, message: string): asserts ok {
  if (!ok) throw new DomainError(message);
}
export type Draft = {
  summary: string;
  tasks: { text: string; sourceQuote: string }[];
  questions: string[];
  provider: string;
};
export type Version = {
  number: number;
  hash: string;
  scope: string;
  lines: { sku: string; label: string; quantity: number; unitCents: number }[];
  totalCents: number;
  currency: "USD";
  makerApproved: boolean;
  customerApproved: boolean;
  payment?: {
    requestId: string;
    captureRequestId: string;
    orderId?: string;
    approvalUrl?: string;
    dueCents: number;
    status: "creating" | "created" | "captured";
    captureId?: string;
  };
};
export type Job = {
  id: string;
  intake: string;
  draft: Draft;
  versions: Version[];
  receipts: {
    versionHash: string;
    captureId: string;
    cents: number;
    mode: string;
  }[];
  events: { at: string; kind: string; versionHash?: string }[];
};
export const event = (j: Job, kind: string, versionHash?: string) =>
  j.events.push({ at: new Date().toISOString(), kind, versionHash });
export function validateDraft(
  value: any,
  intake: string,
  provider: string,
): Draft {
  requireThat(
    value && typeof value.summary === "string" && value.summary.length <= 3000,
    "Invalid draft summary",
  );
  requireThat(
    Array.isArray(value.tasks) &&
      value.tasks.length > 0 &&
      value.tasks.length <= 20,
    "Invalid draft tasks",
  );
  for (const t of value.tasks)
    requireThat(
      typeof t.text === "string" &&
        t.text.length <= 3000 &&
        typeof t.sourceQuote === "string" &&
        t.sourceQuote.trim().length > 0 &&
        intake.includes(t.sourceQuote),
      "Draft citation is not in the intake",
    );
  requireThat(
    Array.isArray(value.questions) &&
      value.questions.length <= 20 &&
      value.questions.every(
        (q: any) => typeof q === "string" && q.length <= 1000,
      ),
    "Invalid draft questions",
  );
  return {
    summary: value.summary,
    tasks: value.tasks.map((t: any) => ({
      text: t.text,
      sourceQuote: t.sourceQuote,
    })),
    questions: value.questions,
    provider,
  };
}
export function newJob(intake: string, draft: Draft): Job {
  requireThat(
    typeof intake === "string" &&
      intake.trim().length >= 10 &&
      intake.length <= 8000,
    "Intake must contain 10–8000 characters",
  );
  const j: Job = {
    id: randomUUID(),
    intake,
    draft,
    versions: [],
    receipts: [],
    events: [],
  };
  event(j, "intake-recorded");
  return j;
}
export function paid(j: Job) {
  return j.receipts.reduce((n, r) => n + r.cents, 0);
}
export function current(j: Job, hash?: string): Version {
  const v = j.versions.at(-1);
  requireThat(v, "Create a quote first");
  if (hash !== undefined)
    requireThat(
      v.hash === hash,
      "Stale quote: reload and approve the current version",
    );
  return v;
}
export function quote(
  j: Job,
  scope: string,
  selected: { sku: string; quantity: number }[],
  expectedHash?: string,
): Version {
  if (j.versions.length) {
    requireThat(
      typeof expectedHash === "string",
      "Current quote hash is required",
    );
    const old = current(j, expectedHash);
    requireThat(
      !old.payment || old.payment.status === "captured",
      "Resolve the open payment before revising scope",
    );
  }
  requireThat(
    typeof scope === "string" &&
      scope.trim().length > 0 &&
      scope.length <= 8000,
    "Scope is required",
  );
  requireThat(
    Array.isArray(selected) &&
      selected.length > 0 &&
      selected.length <= catalog.length,
    "Select catalog items",
  );
  requireThat(
    new Set(selected.map((x) => x.sku)).size === selected.length,
    "Duplicate catalog item",
  );
  const lines = selected
    .map((x) => {
      const item = catalog.find((c) => c.sku === x.sku);
      requireThat(
        item &&
          Number.isInteger(x.quantity) &&
          x.quantity >= 1 &&
          x.quantity <= 100,
        "Invalid catalog item or quantity",
      );
      return {
        sku: item.sku,
        label: item.label,
        quantity: x.quantity,
        unitCents: item.cents,
      };
    })
    .sort((a, b) => a.sku.localeCompare(b.sku));
  const totalCents = lines.reduce((n, x) => n + x.quantity * x.unitCents, 0);
  requireThat(
    totalCents >= paid(j),
    "Quote below captured amount: refunds are outside this prototype",
  );
  const core = {
    number: j.versions.length + 1,
    scope: scope.trim(),
    lines,
    totalCents,
    currency: "USD" as const,
  };
  const v: Version = {
    ...core,
    hash: createHash("sha256").update(JSON.stringify(core)).digest("hex"),
    makerApproved: false,
    customerApproved: false,
  };
  j.versions.push(v);
  event(j, "quote-created", v.hash);
  return v;
}
export function approve(j: Job, hash: string, who: "maker" | "customer") {
  const v = current(j, hash);
  if (who === "customer") {
    requireThat(v.makerApproved, "Maker must approve first");
    v.customerApproved = true;
  } else v.makerApproved = true;
  event(j, who + "-approved", hash);
}
export function preparePayment(j: Job, hash: string) {
  const v = current(j, hash);
  requireThat(
    v.makerApproved && v.customerApproved,
    "Both approvals are required",
  );
  if (!v.payment) {
    const dueCents = v.totalCents - paid(j);
    requireThat(dueCents > 0, "No additional payment due");
    v.payment = {
      requestId: randomUUID(),
      captureRequestId: randomUUID(),
      dueCents,
      status: "creating",
    };
    event(j, "payment-started", hash);
  }
  return v.payment;
}
export function recordCapture(
  j: Job,
  hash: string,
  result: {
    captureId: string;
    cents: number;
    currency: string;
    versionHash: string;
    status: string;
  },
  mode: string,
) {
  const v = current(j, hash);
  requireThat(v.payment, "No payment exists");
  requireThat(
    result.status === "COMPLETED" &&
      result.currency === v.currency &&
      result.versionHash === hash &&
      result.cents === v.payment.dueCents &&
      !!result.captureId,
    "Payment evidence does not match the approved quote",
  );
  const duplicate = j.receipts.find((r) => r.captureId === result.captureId);
  if (duplicate) {
    requireThat(
      duplicate.versionHash === hash && duplicate.cents === result.cents,
      "Capture already belongs to another quote",
    );
    return duplicate;
  }
  requireThat(v.payment.status !== "captured", "Quote already captured");
  const receipt = {
    versionHash: hash,
    captureId: result.captureId,
    cents: result.cents,
    mode,
  };
  j.receipts.push(receipt);
  v.payment.status = "captured";
  v.payment.captureId = result.captureId;
  event(j, "payment-captured", hash);
  return receipt;
}
