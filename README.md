# LeadForge MCP — Website Contact, Email, Social & Tech Stack Enricher

[![Run on Apify Store](https://img.shields.io/badge/Apify%20Store-Run%20LeadForge%20MCP-00A859?style=for-the-badge&logo=apify)](https://apify.com/juicy_attic/leadforge-mcp)
[![MCP Streamable HTTP](https://img.shields.io/badge/MCP-Streamable%20HTTP-5144DC?style=for-the-badge)](https://apify.com/juicy_attic/leadforge-mcp)
[![Commercial Support](https://img.shields.io/badge/PayPal-Commercial%20License-00457C?style=for-the-badge&logo=paypal)](https://paypal.me/maxmaudie0308)

> **Hosted Cloud Endpoint (Live on Apify Store)**: [`https://apify.com/juicy_attic/leadforge-mcp`](https://apify.com/juicy_attic/leadforge-mcp) · **Studio Catalog**: [`https://maudie0308.github.io/max-ai-studio/`](https://maudie0308.github.io/max-ai-studio/)

Give AI agents (**Claude, ChatGPT, Codex, Cursor, Windsurf**) and RevOps workflows (**n8n, Make, Zapier, Clay**) fast, **strictly legal, public-website-only B2B domain enrichment** — company metadata, public business contacts & social profiles, 60+ web technology stack detection, up-to-10-domain batch contact extraction, DNS-only business email verification (**zero SMTP probing**), and B2B conversion readiness scoring with outbound personalization hooks.

Powered by pure Node.js (`dns`, `http`/`https`, WHATWG `parse5`) with **zero headless browser overhead** and **strict DNS-pinned SSRF protection**. Built as an **Apify Standby MCP Server + Batch Actor** with transparent **Pay-Per-Event (PPE)** billing. Validation errors, SSRF blocks, and failed runs are **never billed**.

---

## Why LeadForge MCP?

- **5 B2B Sales & RevOps Enrichment Tools in 1 Endpoint**: Domain enrichment (homepage + `/contact` & `/about`), 66-signature commercial tech stack fingerprinting, batch contact extraction (up to 10 domains), DNS-only business email domain verification, and B2B commercial readiness scoring (`0–100`) with tailored outbound hooks.
- **Strictly Legal & Public-Only**: Parses caller-supplied public websites and public DNS records (`MX`, `TXT` SPF/DMARC). Zero login bypasses, zero private scraping, and **zero SMTP mailbox probing**.
- **Native MCP Streamable HTTP (`/mcp`)**: Stateless JSON-RPC 2.0 transport built for Claude, Cursor, Codex, and Apify MCP.
- **Dual Standby + Batch Mode**: Sub-second API calls for interactive AI agents plus classic Apify Console / API / webhook batch runs outputting to Dataset & Key-Value Store (`OUTPUT`).
- **Enterprise DNS-Pinned SSRF Defense**: Blocks non-HTTP(S) schemes (`file://`, `ftp://`), URL credentials, `localhost`, `.local`/`.internal`, RFC1918 private IPs, loopback, link-local/cloud metadata (`169.254.169.254`, `168.63.129.16`), IPv4-mapped IPv6, and re-validates every redirect hop using DNS-pinned sockets.

---

## Included Tools & Pay-Per-Event Pricing

| Tool / Action | Billing Event | Price | What It Delivers |
| :--- | :--- | :--- | :--- |
| **`enrich_company_domain`** | `domain-enriched` | `$0.015` | Fetches homepage + optional `/contact` & `/about` (bounded size/timeouts), parses Organization JSON-LD/meta tags, public business emails, public company phone numbers, social URLs (LinkedIn/X/GitHub/YouTube/Instagram/Facebook), logo/favicon, and a clean executive summary. |
| **`detect_tech_stack`** | `tech-stack-detected` | `$0.010` | Fingerprints 66 commercial web technologies from HTTP headers, meta generators, script URLs, and cookies across CMS, JS frameworks, analytics/ads, CRM/chat, payment gateways, and CDN/hosting with confidence scores and evidence. |
| **`extract_contacts_batch`** | `contacts-extracted` | `$0.020` | Batch-extracts deduplicated public business emails (classified as `role_based` vs `named`), social profiles, and contact page URLs across up to 10 caller-supplied public domains with bounded concurrency and SSRF protection. |
| **`verify_business_email_domain`** | `email-domain-verified` | `$0.006` | Validates email syntax, classifies corporate vs free webmail vs disposable domains, resolves live DNS `MX`/`TXT` (detecting Google Workspace, Microsoft 365, Zoho, Fastmail, Proofpoint, and more) plus `SPF` & `DMARC` presence — strictly DNS-only with **no SMTP probing**. |
| **`audit_b2b_conversion_signals`** | `conversion-audited` | `$0.012` | Scores B2B commercial & sales readiness (`0–100`, Grade `A–F`): pricing page link, booking/demo widgets (Calendly, Cal.com, Chili Piper, HubSpot Meetings), live chat, case studies/testimonials/trust badges, careers/ATS growth signals, and concrete outbound personalization hooks. |

---

## Quick Connect: MCP Client Setup (Claude / Cursor / Codex)

Add LeadForge MCP as a remote Streamable HTTP MCP server using your Apify API token:

```json
{
  "mcpServers": {
    "leadforge": {
      "url": "https://juicy-attic--leadforge-mcp.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_APIFY_TOKEN>"
      }
    }
  }
}
```

### Direct REST Examples (n8n / Make / cURL)

**Verify Business Email Domain (DNS MX/SPF/DMARC, no SMTP probing):**

```bash
curl -X POST "https://juicy-attic--leadforge-mcp.apify.actor/api/tools/verify_business_email_domain" \
  -H "Authorization: Bearer <YOUR_APIFY_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{ "email": "hello@apify.com" }'
```

**Enrich Company Domain:**

```bash
curl -X POST "https://juicy-attic--leadforge-mcp.apify.actor/api/tools/enrich_company_domain" \
  -H "Authorization: Bearer <YOUR_APIFY_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{ "url": "https://apify.com", "includeSubpages": true }'
```

**Detect Tech Stack (66 Commercial Signatures):**

```bash
curl -X POST "https://juicy-attic--leadforge-mcp.apify.actor/api/tools/detect_tech_stack" \
  -H "Authorization: Bearer <YOUR_APIFY_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{ "url": "https://apify.com" }'
```

**Extract Contacts Batch (Up to 10 Public Domains):**

```bash
curl -X POST "https://juicy-attic--leadforge-mcp.apify.actor/api/tools/extract_contacts_batch" \
  -H "Authorization: Bearer <YOUR_APIFY_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{ "domains": ["apify.com", "stripe.com"], "concurrency": 2 }'
```

**Audit B2B Conversion Signals:**

```bash
curl -X POST "https://juicy-attic--leadforge-mcp.apify.actor/api/tools/audit_b2b_conversion_signals" \
  -H "Authorization: Bearer <YOUR_APIFY_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{ "url": "https://apify.com" }'
```

---

## Batch Mode Example (Apify Console / API)

Pass `action` and its matching payload object. The default prefill verifies `hello@apify.com` via live DNS for an instant, deterministic smoke test:

```json
{
  "action": "verify_business_email_domain",
  "verify_business_email_domain": {
    "email": "hello@apify.com"
  }
}
```

Results are written to the **Default Dataset** and the complete JSON payload is saved to the **Default Key-Value Store** under `OUTPUT`.

---

## Local Development & Verification

```bash
npm install
npm run typecheck
npm run build
npm test
npm run start:mcp
```

- Health check: `GET http://localhost:8080/health`
- OpenAPI schema: `GET http://localhost:8080/openapi.json`
- MCP endpoint: `POST http://localhost:8080/mcp`
- Security & Billing: Strict DNS-pinned SSRF filtering prevents access to loopback, link-local metadata, or private networks, and `Actor.charge()` executes only on Apify after an enrichment or verification tool succeeds.

---

## Commercial Support & Custom Pipelines

Need high-volume B2B domain enrichment, custom CRM/RevOps scoring rubrics, or dedicated commercial licensing?
- Direct payment / sponsorship via PayPal: https://paypal.me/maxmaudie0308
