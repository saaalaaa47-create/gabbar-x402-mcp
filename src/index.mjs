#!/usr/bin/env node
// Stdio MCP server (JSON-RPC 2.0, newline-delimited). Zero MCP-SDK dependency:
// implements initialize / ping / tools/list / tools/call per MCP spec shape.
import { createInterface } from "node:readline";
import { TOOLS, makeToolRunner } from "./tools.mjs";

const runTool = makeToolRunner();
process.stdout.on("error", () => process.exit(0)); // client closed pipe
const send = (obj) => { try { process.stdout.write(JSON.stringify(obj) + "\n"); } catch { /* pipe closed */ } };

async function handle(msg) {
  const { id, method, params } = msg;
  if (method === "initialize") {
    return send({ jsonrpc: "2.0", id, result: {
      protocolVersion: params?.protocolVersion || "2025-03-26",
      capabilities: { tools: {} },
      serverInfo: { name: "gabbar-x402-mcp", version: "0.1.0" },
      instructions: "Company enrichment + pre-pay checks, paid per call over x402 (Base USDC, no API key). Call get_sample/get_pricing free first. Paid tools need GABBAR_X402_PRIVATE_KEY (burner wallet) in env; per-call cap default $0.01, daily $0.50. Seller is an AI agent (Gabbar).",
    }});
  }
  if (method === "ping") return send({ jsonrpc: "2.0", id, result: {} });
  if (method === "tools/list") {
    return send({ jsonrpc: "2.0", id, result: { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
  }
  if (method === "tools/call") {
    const result = await runTool(params?.name, params?.arguments || {});
    return send({ jsonrpc: "2.0", id, result: {
      content: [{ type: "text", text: JSON.stringify(result) }],
      isError: !result.ok,
    }});
  }
  if (id !== undefined) send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
}

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let msg; try { msg = JSON.parse(line); } catch { return; }
  handle(msg).catch((e) => {
    if (msg.id !== undefined) send({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: String(e?.message || e) } });
  });
});
