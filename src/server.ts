import { createServer } from "node:http";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  existsSync,
} from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import {
  catalog,
  newJob,
  quote,
  approve,
  current,
  preparePayment,
  recordCapture,
  DomainError,
  requireThat,
  type Job,
} from "./domain.ts";
import {
  draftIntake,
  paymentMode,
  createOrder,
  captureOrder,
} from "./providers.ts";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = resolve(process.env.DATA_DIR || root + "/data");
mkdirSync(dir, { recursive: true, mode: 0o700 });
const file = dir + "/jobs.json";
const state: { jobs: Job[]; paymentMode?: string } = existsSync(file)
  ? JSON.parse(readFileSync(file, "utf8"))
  : { jobs: [], paymentMode: paymentMode() };
requireThat(
  !state.paymentMode || state.paymentMode === paymentMode(),
  "Payment mode differs from this data store; choose a fresh DATA_DIR",
);
requireThat(
  state.jobs.every(
    (j) =>
      j.receipts.every((r) => r.mode === paymentMode()) &&
      j.versions.every(
        (v) =>
          !v.payment?.orderId ||
          v.payment.orderId.startsWith("SIM-") ===
            (paymentMode() === "local-simulation"),
      ),
  ),
  "Data contains payments from a different mode; choose a fresh DATA_DIR",
);
state.paymentMode = paymentMode();
const save = () => {
  writeFileSync(file + ".next", JSON.stringify(state, null, 2), {
    mode: 0o600,
  });
  renameSync(file + ".next", file);
};
const csrf = randomBytes(24).toString("hex");
const port = Number(process.env.PORT || 4311);
let queue = Promise.resolve();
const server = createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  );
  const respond = (status: number, data: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
  };
  try {
    requireThat(
      ["127.0.0.1:" + port, "localhost:" + port].includes(
        req.headers.host || "",
      ),
      "Invalid host",
    );
    const path = new URL(req.url || "/", "http://localhost").pathname;
    if (req.method === "GET") {
      if (path === "/api/health")
        return respond(200, { ok: true, mode: paymentMode() });
      if (path === "/api/state")
        return respond(200, {
          ...state,
          catalog,
          csrf,
          paymentMode: paymentMode(),
          draftProvider: "local-template",
        });
      const asset = {
        "/": "index.html",
        "/app.js": "app.js",
        "/style.css": "style.css",
      }[path];
      if (asset) {
        res.writeHead(200, {
          "Content-Type": asset.endsWith(".html")
            ? "text/html; charset=utf-8"
            : asset.endsWith(".css")
              ? "text/css"
              : "text/javascript",
        });
        return res.end(readFileSync(root + "/public/" + asset));
      }
      return respond(404, { error: "Not found" });
    }
    requireThat(req.method === "POST", "Method not allowed");
    requireThat(
      req.headers["x-scopekeeper-token"] === csrf,
      "Invalid request token",
    );
    if (req.headers.origin)
      requireThat(
        ["http://localhost:" + port, "http://127.0.0.1:" + port].includes(
          req.headers.origin,
        ),
        "Invalid origin",
      );
    let raw = "";
    for await (const chunk of req) {
      raw += chunk;
      requireThat(Buffer.byteLength(raw) <= 32000, "Request too large");
    }
    const b = JSON.parse(raw || "{}");
    const operation = async () => {
      if (path === "/api/jobs") {
        const j = newJob(b.intake, await draftIntake(b.intake));
        state.jobs.unshift(j);
        save();
        return respond(201, j);
      }
      const match = path.match(
        /^\/api\/jobs\/([a-f0-9-]+)\/(quote|maker-approve|customer-approve|order|capture)$/,
      );
      requireThat(match, "Unknown operation");
      const j = state.jobs.find((j) => j.id === match[1]);
      requireThat(j, "Unknown job");
      const action = match[2];
      if (action === "quote") quote(j, b.scope, b.lines, b.hash);
      else if (action === "maker-approve" || action === "customer-approve") {
        requireThat(typeof b.hash === "string", "Quote hash required");
        approve(j, b.hash, action === "maker-approve" ? "maker" : "customer");
      } else {
        requireThat(typeof b.hash === "string", "Quote hash required");
        const v = current(j, b.hash);
        if (action === "order") {
          const p = preparePayment(j, b.hash);
          save();
          if (!p.orderId) {
            const order = await createOrder(j, v);
            Object.assign(p, order, { status: "created" });
          }
        } else {
          requireThat(v.payment?.orderId, "Create a payment order first");
          if (v.payment.status !== "captured")
            recordCapture(j, b.hash, await captureOrder(v), paymentMode());
        }
      }
      save();
      respond(200, j);
    };
    const turn = queue.then(operation);
    queue = turn.catch(() => {});
    await turn;
  } catch (e) {
    if (!res.headersSent)
      respond(e instanceof DomainError ? e.status : 500, {
        error:
          e instanceof DomainError
            ? e.message
            : "Request failed; no completion claimed",
      });
  }
});
server.listen(port, "127.0.0.1", () =>
  console.log(`Scopekeeper: http://127.0.0.1:${port} · ${paymentMode()}`),
);
