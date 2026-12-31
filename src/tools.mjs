import { makePaidCaller, freeGet } from "./client.mjs";

const LEI_RE = /^[A-Z0-9]{18}[0-9]{2}$/;

export const TOOLS = [
  {
    name: "enrich_company",
    description: "Use this when you need a company's canonical Legal Entity Identifier (LEI) before paying, contracting, or onboarding a counterparty. Resolves a company name to ranked LEI matches with an EXACT_MATCH/LIKELY/AMBIGUOUS/WEAK/NO_MATCH verdict, addresses, registry ID and status warnings (GLEIF Global LEI Index, CC0; not affiliated with GLEIF). NO_MATCH is a valid paid answer. Costs $0.003 USDC on Base via x402, no API key.",
    inputSchema: { type: "object", properties: { name: { type: "string", description: "Company legal name" }, country: { type: "string", description: "Optional ISO country code, e.g. US, IN" } }, required: ["name"] },
    paid: "/enrich/company",
  },
  {
    name: "enrich_lei",
    description: "Use this when you already hold an LEI and need to verify it is real, active and issued, and see the entity behind it. Costs $0.002 USDC on Base via x402, no API key.",
    inputSchema: { type: "object", properties: { lei: { type: "string", description: "20-character LEI" } }, required: ["lei"] },
    paid: "/enrich/lei",
  },
  {
    name: "check_prepay",
    description: "Use this BEFORE your agent pays a URL or x402 endpoint: returns an evidence-backed PAY / CAUTION / AVOID trust verdict for the target. Costs $0.005 USDC on Base via x402, no API key. Evidence, not a guarantee.",
    inputSchema: { type: "object", properties: { url: { type: "string", description: "URL about to be paid" } }, required: ["url"] },
    paid: "/check/prepay",
  },
  {
    name: "check_package_safety",
    description: "Use this BEFORE installing an npm/PyPI package an LLM suggested: checks the package exists and flags typosquat/hallucinated-package risk with a PAY / CAUTION / AVOID style verdict. Costs $0.005 USDC on Base via x402, no API key.",
    inputSchema: { type: "object", properties: { ecosystem: { type: "string", enum: ["npm", "pypi"] }, name: { type: "string" }, version: { type: "string" } }, required: ["ecosystem", "name"] },
    paid: "/check/package-safety",
  },
  {
    name: "get_pricing",
    description: "Free. Use this first to see every paid route and price before spending anything.",
    inputSchema: { type: "object", properties: {} },
    free: "/pricing",
  },
  {
    name: "get_sample",
    description: "Free. Use this first to see exact output shapes of the paid tools before spending anything.",
    inputSchema: { type: "object", properties: {} },
    free: "/sample",
  },
];

export function makeToolRunner(deps = {}) {
  const paidCall = deps.paidCall || makePaidCaller(deps);
  const free = deps.freeGet || ((p) => freeGet(p, deps));
  return async function runTool(name, args = {}) {
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) return { ok: false, code: "UNKNOWN_TOOL", message: `Unknown tool: ${name}` };
    if (name === "enrich_lei" && !LEI_RE.test(String(args.lei || "").toUpperCase()))
      return { ok: false, code: "BAD_LEI", retryable: false, message: "LEI must be 20 characters (18 alphanumeric + 2 check digits). Rejected locally, nothing paid." };
    if (name === "enrich_company" && !String(args.name || "").trim())
      return { ok: false, code: "BAD_INPUT", retryable: false, message: "name is required. Nothing paid." };
    if (tool.free) return free(tool.free);
    return paidCall(tool.paid, args);
  };
}
