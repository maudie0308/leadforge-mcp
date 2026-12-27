# LeadForge MCP — Website Contact, Email, Social & Tech Stack Enricher

[![License: MIT](https://img.shields.io/badge/License-MIT-00A859?style=for-the-badge)](LICENSE)
[![MCP Streamable HTTP](https://img.shields.io/badge/MCP-Streamable%20HTTP-5144DC?style=for-the-badge)](#mcp-client-connect-claude-desktop-cursor-windsurf-vs-code-n8n)
[![Docker Ready](https://img.shields.io/badge/Docker-Dockerfile.mcp-2496ED?style=for-the-badge&logo=docker&logoColor=white)](#option-1--self-hosted-docker-recommended)

> **Open-Source Self-Hosted MCP Server & Apify-Ready Actor** · **Repository**: [`github.com/maudie0308/leadforge-mcp`](https://github.com/maudie0308/leadforge-mcp) · **Studio Catalog**: [`https://maudie0308.github.io/max-ai-studio/`](https://maudie0308.github.io/max-ai-studio/)

Give AI agents (**Claude Desktop, Cursor, Windsurf, VS Code, ChatGPT, Codex**) and RevOps workflows (**n8n, Make, Zapier, Clay**) fast, **strictly legal, public-website-only B2B domain enrichment** — company metadata, public business contacts & social profiles, 66-signature commercial web technology stack detection, up-to-10-domain batch contact extraction, DNS-only business email verification (**zero SMTP probing**), and B2B conversion readiness scoring with outbound personalization hooks.

Powered by pure Node.js (`dns`, `http`/`https`, WHATWG `parse5`) with **zero headless browser overhead** and **strict DNS-pinned SSRF protection**. Run locally via **Docker (`Dockerfile.mcp`)** or **Node.js** at zero platform cost, or deploy straight to your own **Apify** account as a Standby MCP Server + Batch Actor.

---

## Included Tools & Reference Apify PPE Events

Self-hosted Docker and local Node.js runs have **no per-call fees** (`Actor.charge()` only runs when deployed on Apify). When deployed to your own Apify account, the codebase wires these Pay-Per-Event names (validation errors, SSRF blocks, and failed calls are never billed):

| Tool / Action | Apify Billing Event | Reference PPE Price | What It Delivers |
| :--- | :--- | :---: | :--- |
| **`enrich_company_domain`** | `domain-enriched` | `$0.015` | Fetches homepage + optional `/contact` & `/about` (bounded size/timeouts), parses Organization JSON-LD/meta tags, public business emails, public company phone numbers, social URLs (LinkedIn/X/GitHub/YouTube/Instagram/Facebook), logo/favicon, and a clean executive summary. |
| **`detect_tech_stack`** | `tech-stack-detected` | `$0.010` | Fingerprints 66 commercial web technologies from HTTP headers, meta generators, script URLs, and cookies across CMS, JS frameworks, analytics/ads, CRM/chat, payment gateways, and CDN/hosting with confidence scores and evidence. |
| **`extract_contacts_batch`** | `contacts-extracted` | `$0.020` | Batch-extracts deduplicated public business emails (classified as `role_based` vs `named`), social profiles, and contact page URLs across up to 10 caller-supplied public domains with bounded concurrency and SSRF protection. |
| **`verify_business_email_domain`** | `email-domain-verified` | `$0.006` | Validates email syntax, classifies corporate vs free webmail vs disposable domains, resolves live DNS `MX`/`TXT` (detecting Google Workspace, Microsoft 365, Zoho, Fastmail, Proofpoint, and more) plus `SPF` & `DMARC` presence — strictly DNS-only with **no SMTP probing**. |
| **`audit_b2b_conversion_signals`** | `conversion-audited` | `$0.012` | Scores B2B commercial & sales readiness (`0–100`, Grade `A–F`): pricing page link, booking/demo widgets (Calendly, Cal.com, Chili Piper, HubSpot Meetings), live chat, case studies/testimonials/trust badges, careers/ATS growth signals, and concrete outbound personalization hooks. |

---

## Quick Start: Self-Hosted Docker, Local Node.js, or Deploy to Apify

### Option 1 — Self-Hosted Docker (Recommended)

Build and run the standalone MCP + REST server on port `8080` using the included `Dockerfile.mcp`:

```bash
git clone https://github.com/maudie0308/leadforge-mcp.git
cd leadforge-mcp
docker build -f Dockerfile.mcp -t leadforge-mcp .
docker run --rm -p 8080:8080 leadforge-mcp
```

Verify readiness:

```bash
curl -sS http://localhost:8080/health
```

### Option 2 — Local Node.js (Node 20+)

```bash
git clone https://github.com/maudie0308/leadforge-mcp.git
cd leadforge-mcp
npm ci
npm run typecheck
npm run build
npm test
npm run start:mcp
```

### Option 3 — Deploy to Your Own Apify Account

This repository includes a complete `.actor/` bundle (`actor.json`, `input_schema.json`, `output_schema.json`, `dataset_schema.json`, `openapi.json`) and Apify `Dockerfile`:

1. **Via Apify Console:** Create a new Actor -> **Source type: Git repository** -> enter `https://github.com/maudie0308/leadforge-mcp` -> click **Build**, then enable Standby Mode.
2. **Via Apify CLI:**

```bash
npm install -g apify-cli
apify login
apify push
```

Once deployed on your Apify account, your Standby MCP URL will be `https://<your-username>--leadforge-mcp.apify.actor/mcp`.

---

## MCP Client Connect (Claude Desktop, Cursor, Windsurf, VS Code, n8n)

The examples below connect to a self-hosted instance at `http://localhost:8080`. If you deployed LeadForge MCP to your own Apify account or remote host, replace the URL and add `"headers": { "Authorization": "Bearer <YOUR_APIFY_TOKEN>" }`.

- **Cursor (`~/.cursor/mcp.json`) / Windsurf (`~/.codeium/windsurf/mcp_config.json`):**

```json
{
  "mcpServers": {
    "leadforge": {
      "url": "http://localhost:8080/mcp"
    }
  }
}
```

- **VS Code (`.vscode/mcp.json`):**

```json
{
  "servers": {
    "leadforge": {
      "type": "http",
      "url": "http://localhost:8080/mcp"
    }
  }
}
```

- **Claude Desktop (`claude_desktop_config.json` via `mcp-remote`):**

```json
{
  "mcpServers": {
    "leadforge": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:8080/mcp", "--allow-http"]
    }
  }
}
```

- **n8n (HTTP Request Node):**
  - **Method:** `POST`
  - **URL:** `http://localhost:8080/api/tools/verify_business_email_domain`
  - **Header:** `Content-Type: application/json` (plus `Authorization: Bearer {{$env.APIFY_TOKEN}}` if hosted on Apify)
  - **Body (JSON):** `{ "email": "hello@apify.com" }`

---

## Example Output

Calling `verify_business_email_domain` with `{ "email": "hello@apify.com" }` returns structured corporate classification, mail provider detection, and live DNS `MX`/`SPF`/`DMARC` records without touching SMTP:

```json
{
  "action": "verify_business_email_domain",
  "target": "hello@apify.com",
  "email": "hello@apify.com",
  "verificationMethod": "dns_only_no_smtp",
  "syntaxValid": true,
  "syntaxError": null,
  "localPart": "hello",
  "domain": "apify.com",
  "isRoleBased": true,
  "roleCategory": "general",
  "domainClassification": "corporate",
  "isBusinessEmail": true,
  "canReceiveMail": true,
  "score": 100,
  "verdict": "valid_corporate",
  "mailProvider": "Google Workspace",
  "dns": {
    "hasMx": true,
    "isNullMx": false,
    "mxRecords": [
      { "exchange": "aspmx.l.google.com", "priority": 1 },
      { "exchange": "alt1.aspmx.l.google.com", "priority": 5 }
    ],
    "spf": {
      "present": true,
      "recordCount": 1,
      "policy": "-all"
    },
    "dmarc": {
      "present": true,
      "policy": "reject"
    },
    "errors": []
  },
  "summary": {
    "verdict": "valid_corporate",
    "isBusinessEmail": true,
    "domainClassification": "corporate",
    "mailProvider": "Google Workspace",
    "hasMx": true,
    "hasSpf": true,
    "hasDmarc": true
  }
}
```

---

## Why LeadForge MCP?

- **5 B2B Sales & RevOps Enrichment Tools in 1 Endpoint**: Domain enrichment (homepage + `/contact` & `/about`), 66-signature commercial tech stack fingerprinting, batch contact extraction (up to 10 domains), DNS-only business email domain verification, and B2B commercial readiness scoring (`0–100`) with tailored outbound hooks.
- **Strictly Legal & Public-Only**: Parses caller-supplied public websites and public DNS records (`MX`, `TXT` SPF/DMARC). Zero login bypasses, zero private scraping, and **zero SMTP mailbox probing**.
- **Native MCP Streamable HTTP (`/mcp`)**: Stateless JSON-RPC 2.0 transport built for Claude Desktop, Cursor, Windsurf, VS Code, Codex, and custom agents.
- **Enterprise DNS-Pinned SSRF Defense**: Blocks non-HTTP(S) schemes (`file://`, `ftp://`), URL credentials, `localhost`, `.local`/`.internal`, RFC1918 private IPs, loopback, link-local/cloud metadata (`169.254.169.254`, `168.63.129.16`), IPv4-mapped IPv6, and re-validates every redirect hop using DNS-pinned sockets.

---

## Direct REST & Batch Examples

### Direct REST (Local / Self-Hosted cURL)

**Verify Business Email Domain (DNS MX/SPF/DMARC, no SMTP probing):**

```bash
curl -X POST "http://localhost:8080/api/tools/verify_business_email_domain" \
  -H "Content-Type: application/json" \
  -d '{ "email": "hello@apify.com" }'
```

**Enrich Company Domain:**

```bash
curl -X POST "http://localhost:8080/api/tools/enrich_company_domain" \
  -H "Content-Type: application/json" \
  -d '{ "url": "https://apify.com", "includeSubpages": true }'
```

**Detect Tech Stack (66 Commercial Signatures):**

```bash
curl -X POST "http://localhost:8080/api/tools/detect_tech_stack" \
  -H "Content-Type: application/json" \
  -d '{ "url": "https://apify.com" }'
```

**Extract Contacts Batch (Up to 10 Public Domains):**

```bash
curl -X POST "http://localhost:8080/api/tools/extract_contacts_batch" \
  -H "Content-Type: application/json" \
  -d '{ "domains": ["apify.com", "stripe.com"], "concurrency": 2 }'
```

**Audit B2B Conversion Signals:**

```bash
curl -X POST "http://localhost:8080/api/tools/audit_b2b_conversion_signals" \
  -H "Content-Type: application/json" \
  -d '{ "url": "https://apify.com" }'
```

### Batch Mode Example (Apify Console / Local `INPUT.json`)

Pass `action` and its matching payload object. The default prefill verifies `hello@apify.com` via live DNS:

```json
{
  "action": "verify_business_email_domain",
  "verify_business_email_domain": {
    "email": "hello@apify.com"
  }
}
```

When run in batch mode, results are written to the **Default Dataset** and the complete JSON payload is saved to the **Default Key-Value Store** under `OUTPUT`.

---

## FAQ

**Does `verify_business_email_domain` perform SMTP mailbox probing?**  
No — it is strictly DNS-only (`MX`, `TXT` SPF, and `_dmarc` lookups plus syntax and domain classification). It never opens SMTP connections or sends verification probes to mail servers.

**How does SSRF protection work when enriching external URLs?**  
Every outbound request blocks non-HTTP(S) schemes, URL credentials, `localhost`, `.local`/`.internal`, RFC1918 private IPs, loopback, and cloud metadata IPs (`169.254.169.254`, `168.63.129.16`), and re-validates every redirect hop over DNS-pinned sockets.

**Where are outputs stored?**  
In MCP (`/mcp`) and REST (`/api/tools/*`) modes, structured JSON is returned directly in the HTTP response. In Batch mode (`npm start` or Apify Console), outputs are pushed to the **Default Dataset** and saved to Key-Value Store `OUTPUT`.

**Does self-hosting require authentication or an Apify account?**  
No Apify account is required to run locally via Docker or Node.js (`GET /health`, `GET /openapi.json`, `POST /mcp`, `POST /api/tools/*`). Because local HTTP mode has no built-in auth middleware, keep self-hosted containers behind a private network or reverse proxy.

---

## Custom Enterprise / Self-Hosted Support

Need high-volume B2B domain enrichment, custom CRM/RevOps scoring rubrics, or dedicated commercial support for self-hosted deployments?

[![Commercial Support](https://img.shields.io/badge/PayPal-Commercial%20License-00457C?style=for-the-badge&logo=paypal)](https://paypal.me/maxmaudie0308)
