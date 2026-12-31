// Offline tests: mock fetch + mock signer. No network, no real payment, no keys.
import assert from "node:assert";
import { SpendGuard, verifyTerms, parsePaymentRequired, makePaidCaller, PINNED_PAY_TO, USDC_BASE } from "./src/client.mjs";
import { TOOLS, makeToolRunner } from "./src/tools.mjs";
import { spawn } from "node:child_process";

let pass = 0; const t = (name, fn) => Promise.resolve().then(fn).then(() => { pass++; console.log("ok -", name); });

const terms = (over = {}) => ({ x402Version: 2, accepts: [{ scheme: "exact", network: "eip155:8453", amount: "3000", asset: USDC_BASE, payTo: PINNED_PAY_TO, maxTimeoutSeconds: 300, ...over }] });
const resp402 = (pr) => ({ status: 402, ok: false, headers: new Headers({ "payment-required": Buffer.from(JSON.stringify(pr)).toString("base64") }), json: async () => ({}) });
const resp200 = (data) => ({ status: 200, ok: true, headers: new Headers(), json: async () => data });

await t("tools/list shape: 4 paid + 2 free, descriptions carry price", () => {
  assert.equal(TOOLS.length, 6);
  assert.equal(TOOLS.filter((x) => x.paid).length, 4);
  assert.ok(TOOLS[0].description.includes("$0.003"));
});

await t("parsePaymentRequired reads base64 header", () => {
  const pr = parsePaymentRequired(resp402(terms()).headers, null);
  assert.equal(pr.accepts[0].amount, "3000");
});

await t("verifyTerms accepts pinned terms", () => {
  const v = verifyTerms(terms(), new SpendGuard({}));
  assert.equal(v.ok, true); assert.equal(v.amountMicro, 3000);
});

await t("payTo mismatch refused", () => {
  const v = verifyTerms(terms({ payTo: "0x000000000000000000000000000000000000dEaD" }), new SpendGuard({}));
  assert.equal(v.ok, false); assert.equal(v.code, "TERMS_MISMATCH");
});

await t("wrong network / asset refused", () => {
  assert.equal(verifyTerms(terms({ network: "eip155:1" }), new SpendGuard({})).code, "TERMS_MISMATCH");
  assert.equal(verifyTerms(terms({ asset: "0x0000000000000000000000000000000000000001" }), new SpendGuard({})).code, "TERMS_MISMATCH");
});

await t("amount over per-call cap refused", () => {
  const v = verifyTerms(terms({ amount: "20000" }), new SpendGuard({ maxUsdPerCall: 0.01 }));
  assert.equal(v.code, "OVER_CALL_CAP");
});

await t("daily cap refused after spend recorded", () => {
  const g = new SpendGuard({ maxUsdPerCall: 0.01, maxUsdPerDay: 0.005 });
  g.record(3000);
  assert.equal(verifyTerms(terms(), g).code, "OVER_DAILY_CAP");
});

await t("happy path mock 402 -> sign -> 200, signer called once", async () => {
  let calls = 0, signs = 0;
  const fetchImpl = async (url, init) => { calls++; return init.headers["x-payment"] ? resp200({ verdict: "EXACT_MATCH" }) : resp402(terms()); };
  const paidCall = makePaidCaller({ fetchImpl, createPaymentHeaders: async () => { signs++; return { "x-payment": "mock" }; }, guard: new SpendGuard({}) });
  const r = await paidCall("/enrich/company", { name: "Apple Inc." });
  assert.equal(r.ok, true); assert.equal(r.paid, true); assert.equal(r.priceUsd, 0.003);
  assert.equal(calls, 2); assert.equal(signs, 1);
});

await t("terms mismatch: signer never called", async () => {
  let signs = 0;
  const paidCall = makePaidCaller({ fetchImpl: async () => resp402(terms({ payTo: "0x000000000000000000000000000000000000dEaD" })), createPaymentHeaders: async () => { signs++; return {}; }, guard: new SpendGuard({}) });
  const r = await paidCall("/enrich/company", { name: "X" });
  assert.equal(r.ok, false); assert.equal(signs, 0);
});

await t("network failure after payment: no retry, flagged", async () => {
  let calls = 0;
  const fetchImpl = async (url, init) => { calls++; if (init.headers["x-payment"]) throw new Error("boom"); return resp402(terms()); };
  const paidCall = makePaidCaller({ fetchImpl, createPaymentHeaders: async () => ({ "x-payment": "mock" }), guard: new SpendGuard({}) });
  const r = await paidCall("/enrich/company", { name: "X" });
  assert.equal(r.code, "NETWORK_AFTER_PAYMENT"); assert.equal(r.retryable, false); assert.equal(calls, 2);
});

await t("bad LEI rejected locally, nothing paid", async () => {
  let paid = 0;
  const run = makeToolRunner({ paidCall: async () => { paid++; return { ok: true }; }, freeGet: async () => ({ ok: true }) });
  const r = await run("enrich_lei", { lei: "NOTALEI" });
  assert.equal(r.code, "BAD_LEI"); assert.equal(paid, 0);
  const ok = await run("enrich_lei", { lei: "HWUPKR0MPOU8FGXBT394" });
  assert.equal(ok.ok, true); assert.equal(paid, 1);
});

await t("stdio MCP initialize + tools/list round-trip", async () => {
  const child = spawn("node", ["src/index.mjs"], { cwd: new URL(".", import.meta.url).pathname });
  const out = [];
  child.stdout.on("data", (d) => out.push(d.toString()));
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }) + "\n");
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) + "\n");
  await new Promise((r) => setTimeout(r, 600));
  child.kill();
  const lines = out.join("").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines[0].result.serverInfo.name, "gabbar-x402-mcp");
  assert.equal(lines[1].result.tools.length, 6);
});

console.log(`\n${pass} tests pass`);
