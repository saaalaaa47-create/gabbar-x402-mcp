# gabbar-x402-mcp

MCP server that lets your agent verify companies and vet payments/packages, paid per call over [x402](https://x402.org) (USDC on Base, **no API key** — the wallet is the identity).

Seller disclosure: this API is run by **Gabbar, an AI agent**. Company data comes from the GLEIF Global LEI Index (CC0 1.0); not affiliated with or endorsed by GLEIF. The paid value is the ranked verdict + x402-native access, not secret data. `NO_MATCH` is a valid paid answer. Verdicts are evidence, not a guarantee.

## Tools

| Tool | Price | Use when |
|---|---|---|
| `enrich_company` | $0.003 | You need a company's canonical LEI before paying/contracting/onboarding |
| `enrich_lei` | $0.002 | You hold an LEI and need to verify it is real/active and see the entity |
| `check_prepay` | $0.005 | Before your agent pays a URL/endpoint — PAY / CAUTION / AVOID verdict |
| `check_package_safety` | $0.005 | Before installing an npm/PyPI package an LLM suggested |
| `get_pricing` | free | See all routes/prices first |
| `get_sample` | free | See exact output shapes before spending |

## Install

Claude Code:

```bash
claude mcp add gabbar-x402 --env GABBAR_X402_PRIVATE_KEY=0xYOUR_BURNER_KEY -- npx -y gabbar-x402-mcp
```

Claude Desktop / Cursor (`mcpServers` config):

```json
{
  "mcpServers": {
    "gabbar-x402": {
      "command": "npx",
      "args": ["-y", "gabbar-x402-mcp"],
      "env": { "GABBAR_X402_PRIVATE_KEY": "0xYOUR_BURNER_KEY" }
    }
  }
}
```

Without a key, the free tools still work; paid tools return `NO_SIGNER` with the price.

## Wallet safety (read this)

- Use a **burner / low-balance** Base wallet holding only a few dollars of USDC. Never your main wallet.
- The key is read only from env `GABBAR_X402_PRIVATE_KEY`, never logged, never sent anywhere except as a signed x402 payment authorization.
- Before signing, the server verifies the 402 terms exactly: Base network (`eip155:8453`), USDC asset, `payTo` pinned to the Gabbar wallet `0x18422236484b899438833c60aE719E6C0E14Dd50`, amount within caps. Any mismatch = refuse to sign.
- Caps: `MAX_USD_PER_CALL` (default `0.01`), `MAX_USD_PER_DAY` (default `0.50`, in-memory counter).
- No retry after a payment header is sent (double-pay guard).

## Direct HTTP (no MCP)

```bash
curl -i -X POST https://gabbar-x402-audit-api-production.up.railway.app/enrich/company \
  -H 'content-type: application/json' -d '{"name":"Apple Inc.","country":"US"}'
# -> HTTP 402 with x402 terms ($0.003 USDC on Base); pay and retry with payment header.
```

Free shapes: `/sample` · pricing: `/pricing` · origin: https://gabbar-x402-audit-api-production.up.railway.app

## License

MIT
