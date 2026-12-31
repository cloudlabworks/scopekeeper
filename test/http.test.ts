import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { once } from "node:events";
test("HTTP workflow, CSRF, tamper rejection, delta receipt and restart persistence", async (t) => {
  const data = mkdtempSync(tmpdir() + "/scopekeeper-test-");
  const port = 14311;
  let child;
  async function start() {
    child = spawn(process.execPath, ["src/server.ts"], {
      env: { ...process.env, PORT: String(port), DATA_DIR: data },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await Promise.race([
      once(child.stdout, "data"),
      once(child, "exit").then(() => {
        throw Error("Server exited early");
      }),
    ]);
  }
  await start();
  t.after(() => child.kill());
  const base = `http://127.0.0.1:${port}`;
  let s = await (await fetch(base + "/api/state")).json();
  async function post(path, body, token = s.csrf) {
    const r = await fetch(base + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-scopekeeper-token": token,
      },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  }
  assert.equal(
    (await post("/api/jobs", { intake: "Repair my chair" }, "bad")).status,
    409,
  );
  let r = await post("/api/jobs", {
    intake: "Repair my loose oak chair joint.",
  });
  assert.equal(r.status, 201);
  const id = r.body.id,
    url = "/api/jobs/" + id;
  r = await post(url + "/quote", {
    scope: "Repair chair joint",
    lines: [{ sku: "labor", quantity: 2, unitCents: 1 }],
    totalCents: 1,
  });
  assert.equal(r.body.versions[0].totalCents, 9000);
  let hash = r.body.versions[0].hash;
  assert.equal((await post(url + "/customer-approve", { hash })).status, 409);
  await post(url + "/maker-approve", { hash });
  await post(url + "/customer-approve", { hash });
  await post(url + "/order", { hash });
  r = await post(url + "/capture", { hash });
  assert.equal(r.body.receipts[0].cents, 9000);
  r = await post(url + "/capture", { hash });
  assert.equal(r.body.receipts.length, 1);
  r = await post(url + "/quote", {
    hash,
    scope: "Repair joint plus hardware",
    lines: [
      { sku: "labor", quantity: 2 },
      { sku: "hardware", quantity: 1 },
    ],
  });
  const next = r.body.versions.at(-1).hash;
  assert.equal((await post(url + "/maker-approve", { hash })).status, 409);
  hash = next;
  await post(url + "/maker-approve", { hash });
  await post(url + "/customer-approve", { hash });
  await post(url + "/order", { hash });
  r = await post(url + "/capture", { hash });
  assert.equal(r.body.receipts[1].cents, 1800);
  child.kill();
  await once(child, "exit");
  await start();
  s = await (await fetch(base + "/api/state")).json();
  assert.equal(s.jobs[0].receipts.length, 2);
  assert.equal(s.jobs[0].versions.length, 2);
});
