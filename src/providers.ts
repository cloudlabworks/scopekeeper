import { randomUUID } from "node:crypto";
import {
  requireThat,
  validateDraft,
  type Job,
  type Version,
} from "./domain.ts";

export async function draftIntake(intake: string) {
  requireThat(
    typeof intake === "string" &&
      intake.trim().length >= 10 &&
      intake.length <= 8000,
    "Intake must contain 10–8000 characters",
  );
  return validateDraft(
    {
      summary: intake,
      tasks: [
        { text: "Review and confirm the repair request", sourceQuote: intake },
      ],
      questions: ["What would count as a completed repair?"],
    },
    intake,
    "local-template",
  );
}

export const paymentMode = () => "local-simulation";

export async function createOrder(_job: Job, _version: Version) {
  return { orderId: "SIM-" + randomUUID() };
}

export async function captureOrder(v: Version) {
  const payment = v.payment;
  requireThat(
    payment?.orderId?.startsWith("SIM-"),
    "Create a simulated order first",
  );
  return {
    captureId: "SIM-CAP-" + payment!.orderId,
    status: "COMPLETED",
    currency: v.currency,
    cents: payment!.dueCents,
    versionHash: v.hash,
  };
}
