// Gabbar x402 MCP client core.
// Safety contract (wallet-adjacent package):
// - Signer key comes ONLY from env GABBAR_X402_PRIVATE_KEY, never CLI arg, never logged.
// - Before any signing, the 402 terms are verified exactly: network eip155:8453 (Base),
//   USDC asset, payTo pinned to the Gabbar wallet, amount <= per-call cap and daily cap.
//   Any mismatch = refuse to sign, return the terms to the agent.
// - No retry after a payment header has been sent (double-pay guard).
// - 400/502 from origin are never settled server-side; surfaced as structured errors.

export const ORIGIN = process.env.GABBAR_API_ORIGIN || "https://gabbar-x402-audit-api-production.up.railway.app";
export const PINNED_PAY_TO = "0x18422236484b899438833c60aE719E6C0E14Dd50";
export const BASE_NETWORK = "eip155:8453";
export const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

export class SpendGuard {
  constructor({ maxUsdPerCall = 0.01, maxUsdPerDay = 0.5, now = () => Date.now() } = {}) {
    this.maxPerCallMicro = Math.round(maxUsdPerCall * 1e6);
    this.maxPerDayMicro = Math.round(maxUsdPerDay * 1e6);
    this.now = now;
    this.dayKey = null;
    this.spentMicro = 0;
  }
  #rollDay() {
    const d = new Date(this.now()).toISOString().slice(0, 10);
    if (d !== this.dayKey) { this.dayKey = d; this.spentMicro = 0; }
  }
  check(amountMicro) {
    this.#rollDay();
    if (!Number.isSafeInteger(amountMicro) || amountMicro <= 0)
      return { ok: false, code: "BAD_AMOUNT", message: `Invalid amount: ${amountMicro}` };
    if (amountMicro > this.maxPerCallMicro)
      return { ok: false, code: "OVER_CALL_CAP", message: `Amount $${amountMicro / 1e6} exceeds MAX_USD_PER_CALL $${this.maxPerCallMicro / 1e6}. Refusing to sign.` };
    if (this.spentMicro + amountMicro > this.maxPerDayMicro)
      return { ok: false, code: "OVER_DAILY_CAP", message: `Daily cap $${this.maxPerDayMicro / 1e6} would be exceeded (spent $${this.spentMicro / 1e6}). Refusing to sign.` };
    return { ok: true };
  }
  record(amountMicro) { this.#rollDay(); this.spentMicro += amountMicro; }
}

export function parsePaymentRequired(headers, body) {
  // x402 v2: base64 JSON in `payment-required` header; body may also carry accepts[].
  const h = typeof headers?.get === "function" ? headers.get("payment-required") : headers?.["payment-required"];
  if (h) {
    try { return JSON.parse(Buffer.from(h, "base64").toString("utf8")); } catch { /* fall through */ }
  }
  if (body && Array.isArray(body.accepts)) return body;
  return null;
}

export function verifyTerms(paymentRequired, guard) {
  const accepts = paymentRequired?.accepts;
  if (!Array.isArray(accepts) || accepts.length === 0)
    return { ok: false, code: "NO_TERMS", message: "402 response carried no payment terms. Refusing to sign." };
  const t = accepts[0];
  const amountMicro = Number(t.amount ?? t.maxAmountRequired);
  const problems = [];
  if (t.network !== BASE_NETWORK) problems.push(`network ${t.network} != ${BASE_NETWORK}`);
  if (String(t.asset || "").toLowerCase() !== USDC_BASE.toLowerCase()) problems.push(`asset ${t.asset} is not Base USDC`);
  if (String(t.payTo || paymentRequired.payTo || "").toLowerCase() !== PINNED_PAY_TO.toLowerCase())
    problems.push(`payTo ${t.payTo} != pinned Gabbar wallet ${PINNED_PAY_TO}`);
  if (problems.length)
    return { ok: false, code: "TERMS_MISMATCH", message: `Refusing to sign: ${problems.join("; ")}`, terms: t };
  const cap = guard.check(amountMicro);
  if (!cap.ok) return { ...cap, terms: t };
  return { ok: true, terms: t, amountMicro };
}

async function defaultCreatePaymentHeaders(paymentRequired) {
  const key = process.env.GABBAR_X402_PRIVATE_KEY;
  if (!key) {
    const e = new Error("No signer configured. Set GABBAR_X402_PRIVATE_KEY (burner/low-balance Base wallet with USDC) in this MCP server's env to enable paid tools. Free tools get_pricing/get_sample work without it.");
    e.code = "NO_SIGNER"; throw e;
  }
  const [{ x402Client }, { x402HTTPClient }, { ExactEvmScheme }, { privateKeyToAccount }] = await Promise.all([
    import("@x402/core/client"), import("@x402/core/http"),
    import("@x402/evm/exact/client"), import("viem/accounts"),
  ]);
  const account = privateKeyToAccount(key.startsWith("0x") ? key : `0x${key}`);
  const core = new x402Client().register("eip155:*", new ExactEvmScheme(account));
  const http = new x402HTTPClient(core);
  const payload = await http.createPaymentPayload(paymentRequired);
  return http.encodePaymentSignatureHeader(payload);
}

// fetchImpl + createPaymentHeaders are injectable for offline tests.
export function makePaidCaller({ fetchImpl = fetch, createPaymentHeaders = defaultCreatePaymentHeaders, guard, origin = ORIGIN, timeoutMs = 15000 } = {}) {
  const spend = guard || new SpendGuard({
    maxUsdPerCall: Number(process.env.MAX_USD_PER_CALL || 0.01),
    maxUsdPerDay: Number(process.env.MAX_USD_PER_DAY || 0.5),
  });
  return async function paidCall(path, body) {
    const url = `${origin}${path}`;
    const init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(timeoutMs) };
    let res;
    try { res = await fetchImpl(url, init); }
    catch (e) { return { ok: false, code: "NETWORK", retryable: true, message: String(e?.message || e) }; }
    if (res.status !== 402) {
      const data = await res.json().catch(() => null);
      return res.ok ? { ok: true, status: res.status, paid: false, data }
        : { ok: false, code: `HTTP_${res.status}`, retryable: res.status >= 500, status: res.status, data };
    }
    const bodyJson = await res.json().catch(() => null);
    const paymentRequired = parsePaymentRequired(res.headers, bodyJson);
    const verdict = verifyTerms(paymentRequired, spend);
    if (!verdict.ok) return { ok: false, code: verdict.code, retryable: false, message: verdict.message, terms: verdict.terms };
    let payHeaders;
    try { payHeaders = await createPaymentHeaders(paymentRequired); }
    catch (e) { return { ok: false, code: e.code || "SIGN_FAILED", retryable: false, message: String(e?.message || e), priceUsd: verdict.amountMicro / 1e6 }; }
    // Point of no return: payment header sent once, never retried.
    spend.record(verdict.amountMicro);
    let paid;
    try { paid = await fetchImpl(url, { ...init, headers: { ...init.headers, ...payHeaders } }); }
    catch (e) { return { ok: false, code: "NETWORK_AFTER_PAYMENT", retryable: false, message: `Payment was sent but response failed; do NOT retry automatically. ${e?.message || e}`, priceUsd: verdict.amountMicro / 1e6 }; }
    const data = await paid.json().catch(() => null);
    if (!paid.ok) return { ok: false, code: `HTTP_${paid.status}`, retryable: false, status: paid.status, data, priceUsd: verdict.amountMicro / 1e6 };
    return { ok: true, status: paid.status, paid: true, priceUsd: verdict.amountMicro / 1e6, data };
  };
}

export async function freeGet(path, { fetchImpl = fetch, origin = ORIGIN } = {}) {
  try {
    const res = await fetchImpl(`${origin}${path}`, { signal: AbortSignal.timeout(15000) });
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { ok: res.ok, status: res.status, data };
  } catch (e) { return { ok: false, code: "NETWORK", retryable: true, message: String(e?.message || e) }; }
}
