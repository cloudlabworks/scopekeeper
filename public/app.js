const $ = (s) => document.querySelector(s);
let state, selected;
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const money = (c) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    c / 100,
  );
async function refresh() {
  const r = await fetch("/api/state");
  state = await r.json();
  selected ??= state.jobs[0]?.id;
  render();
}
async function post(path, body) {
  $("#notice").textContent = "Working…";
  const r = await fetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Scopekeeper-Token": state.csrf,
    },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error);
  $("#notice").textContent = "";
  return data;
}
function fail(e) {
  $("#notice").textContent = e.message;
}
function render() {
  $("#mode").textContent =
    "LOCAL DEMO  /  FICTIONAL REQUESTS ONLY  /  SIMULATED PAYMENTS";
  $("#jobs").innerHTML = state.jobs
    .map(
      (j) =>
        `<button class="job ${j.id === selected ? "active" : ""}" data-job="${j.id}">${esc(j.intake.slice(0, 70))}<br><small>V${j.versions.length} · ${j.receipts.length} receipt(s)</small></button>`,
    )
    .join("");
  const j = state.jobs.find((j) => j.id === selected);
  if (!j) return;
  const v = j.versions.at(-1),
    prior = j.versions.at(-2),
    paid = j.receipts.reduce((n, r) => n + r.cents, 0);
  $("#work").innerHTML =
    `<div class="row"><h2>02 / Work order</h2><span class="badge">${v ? "VERSION " + v.number : "DRAFT"}</span></div>
 <section class="card"><h3>The intake, kept intact.</h3><p>${esc(j.draft.summary)}</p><p class="small">Draft provider: ${esc(j.draft.provider)}. Review every claim before quoting.</p>${j.draft.tasks.map((t) => `<p>${esc(t.text)}</p><blockquote>${esc(t.sourceQuote)}</blockquote>`).join("")}<details><summary>Questions to resolve (${j.draft.questions.length})</summary>${j.draft.questions.map((q) => `<p class="question">${esc(q)}</p>`).join("")}</details></section>
 <section class="card"><h3>${v ? "Revise the agreed work." : "Build the quote."}</h3><form id="quote-form"><label for="scope">Scope and exclusions</label><textarea id="scope" rows="3" required>${esc(v?.scope || j.intake)}</textarea><table class="catalog"><thead><tr><th>Catalog item</th><th>Unit price</th><th>Quantity</th></tr></thead><tbody>${state.catalog.map((c) => `<tr><td>${esc(c.label)}</td><td>${money(c.cents)}</td><td><input aria-label="${esc(c.label)} quantity" type="number" min="0" max="100" step="1" data-sku="${c.sku}" value="${v?.lines.find((l) => l.sku === c.sku)?.quantity ?? (c.sku === "diagnosis" ? 1 : 0)}"></td></tr>`).join("")}</tbody></table><button ${v?.payment && v.payment.status !== "captured" ? "disabled" : ""}>${v ? "Save new version · approvals reset" : "Create quote"}</button></form></section>
 ${v ? `<section class="card"><div class="row"><h3>Version ${v.number}</h3><span class="total">${money(v.totalCents)}</span></div><p>${esc(v.scope)}</p><p class="small">${prior ? "Change from version " + prior.number + ": " + money(v.totalCents - prior.totalCents) + " · " + (v.scope === prior.scope ? "scope unchanged" : "scope changed") : "Initial quote"} · Captured: ${money(paid)} · Remaining: ${money(v.totalCents - paid)}</p>${prior ? `<details><summary>Compare previous scope</summary><blockquote>${esc(prior.scope)}</blockquote></details>` : ""}<p class="hash">SHA-256 / ${v.hash}</p><div class="actions"><button data-action="maker-approve" ${v.makerApproved ? "disabled" : ""}>${v.makerApproved ? "Maker approved" : "Approve as maker"}</button><button data-action="customer-approve" ${!v.makerApproved || v.customerApproved ? "disabled" : ""}>${v.customerApproved ? "Customer approved" : "Approve as customer"}</button><button class="secondary" data-action="order" ${!v.customerApproved || v.payment?.orderId || v.totalCents === paid ? "disabled" : ""}>Create simulated order</button><button data-action="capture" ${!v.payment?.orderId || v.payment.status === "captured" ? "disabled" : ""}>Simulate payment</button></div>${j.receipts.map((r) => `<div class="receipt"><strong>${money(r.cents)} · ${esc(r.mode)}</strong><br><span class="hash">${esc(r.captureId)}<br>Quote ${esc(r.versionHash)}</span></div>`).join("")}</section>` : ""}
 <details><summary>Audit trail · ${j.events.length} events</summary><ul class="events">${j.events.map((e) => `<li>${esc(e.at)} / ${esc(e.kind)}</li>`).join("")}</ul></details>`;
  $("#quote-form").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await post(`/api/jobs/${j.id}/quote`, {
        scope: $("#scope").value,
        hash: v?.hash,
        lines: [...document.querySelectorAll("[data-sku]")]
          .map((x) => ({ sku: x.dataset.sku, quantity: Number(x.value) }))
          .filter((x) => x.quantity > 0),
      });
      await refresh();
    } catch (e) {
      fail(e);
    }
  };
  document.querySelectorAll("[data-action]").forEach(
    (b) =>
      (b.onclick = async () => {
        b.disabled = true;
        try {
          await post(`/api/jobs/${j.id}/${b.dataset.action}`, { hash: v.hash });
          await refresh();
        } catch (e) {
          fail(e);
          b.disabled = false;
        }
      }),
  );
  document.querySelectorAll("[data-job]").forEach(
    (b) =>
      (b.onclick = () => {
        selected = b.dataset.job;
        render();
      }),
  );
}
$("#intake-form").onsubmit = async (e) => {
  e.preventDefault();
  const button = e.target.querySelector("button");
  button.disabled = true;
  try {
    const j = await post("/api/jobs", { intake: $("#intake").value });
    selected = j.id;
    await refresh();
  } catch (e) {
    fail(e);
  } finally {
    button.disabled = false;
  }
};
refresh().catch(fail);
