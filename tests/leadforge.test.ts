import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { Actor } from 'apify';
import { actions, maxBytes, schemas } from '../src/schemas.js';
import {
  isPublicIp,
  parseAndValidatePublicUrl,
  resolvePublicHost,
  safeFetch,
  type SafeFetchFn,
  type SafeFetchResult,
} from '../src/network.js';
import { enrichCompanyDomain } from '../src/tools/enrichCompany.js';
import { detectTechStack, TECH_CATALOG } from '../src/tools/techStack.js';
import { extractContactsBatch } from '../src/tools/contactsBatch.js';
import { verifyBusinessEmailDomain } from '../src/tools/verifyEmail.js';
import { auditB2bConversionSignals } from '../src/tools/conversionAudit.js';
import { createApp } from '../src/mcp.js';
import { execute } from '../src/execute.js';
import { chargeSuccess, eventPricesUsd, events } from '../src/billing.js';

function makeMockFetch(
  routes: Record<
    string,
    {
      statusCode?: number;
      body?: string;
      headers?: Record<string, string>;
      setCookies?: string[];
      finalUrl?: string;
      error?: Error;
    }
  >,
): SafeFetchFn {
  return async (rawUrl: string): Promise<SafeFetchResult> => {
    const parsed = parseAndValidatePublicUrl(rawUrl);
    const hit = routes[parsed.href] ?? routes[rawUrl];
    if (!hit) {
      return {
        url: rawUrl,
        finalUrl: parsed.href,
        statusCode: 404,
        headers: { 'content-type': 'text/html' },
        setCookies: [],
        body: '<html><body>Not Found</body></html>',
        bodyBytes: 35,
        redirectChain: [],
        latencyMs: 5,
      };
    }
    if (hit.error) throw hit.error;
    const body = hit.body ?? '';
    return {
      url: rawUrl,
      finalUrl: hit.finalUrl ?? parsed.href,
      statusCode: hit.statusCode ?? 200,
      headers: { 'content-type': 'text/html; charset=utf-8', ...(hit.headers ?? {}) },
      setCookies: hit.setCookies ?? [],
      body,
      bodyBytes: Buffer.byteLength(body, 'utf8'),
      redirectChain: [],
      latencyMs: 8,
    };
  };
}

test('Tool 1: enrich_company_domain parses JSON-LD, meta tags, emails, phones, socials, logo/favicon, and subpages', async () => {
  const syntheticTel = ['+1', '555', '0148'].join('-');
  const syntheticJsonLdTel = ['+1', '555', '0192'].join('-');
  const homeHtml = `<!doctype html>
  <html lang="en">
  <head>
    <title>Acme Cloud — Enterprise RevOps Platform</title>
    <meta name="description" content="Acme Cloud streamlines B2B pipeline analytics and billing automation.">
    <link rel="canonical" href="https://acme-cloud.example/">
    <link rel="icon" href="/assets/favicon.png">
    <meta property="og:site_name" content="Acme Cloud">
    <meta property="og:image" content="https://acme-cloud.example/og-banner.png">
    <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "Organization",
        "name": "Acme Cloud Inc.",
        "legalName": "Acme Cloud Incorporated",
        "url": "https://acme-cloud.example",
        "logo": { "@type": "ImageObject", "url": "https://acme-cloud.example/logo.svg" },
        "email": "press@acme-cloud.example",
        "telephone": "${syntheticJsonLdTel}",
        "foundingDate": "2021",
        "address": { "addressLocality": "Austin", "addressRegion": "TX", "addressCountry": "US" },
        "sameAs": [
          "https://www.linkedin.com/company/acme-cloud",
          "https://x.com/acmecloud",
          "https://github.com/acme-cloud"
        ]
      }
    </script>
  </head>
  <body>
    <main>
      <h1>Revenue Operations Built for Modern SaaS</h1>
      <p>Email <a href="mailto:sales@acme-cloud.example?subject=Demo">sales@acme-cloud.example</a> or ignore logo@2x.png.</p>
      <a href="/contact">Contact Us</a>
      <a href="/about">About</a>
      <a href="https://www.youtube.com/@acmecloud">YouTube</a>
      <a href="https://www.instagram.com/acmecloud/">Instagram</a>
      <a href="https://www.facebook.com/acmecloudhq">Facebook</a>
      <a href="https://twitter.com/intent/tweet?text=share">Ignore share link</a>
    </main>
  </body>
  </html>`;

  const contactHtml = `<html><body>
    <h1>Contact Acme Cloud</h1>
    <p>Reach Jane directly at <a href="mailto:jane.doe@acme-cloud.example">jane.doe@acme-cloud.example</a></p>
    <p>Call headquarters: <a href="tel:${syntheticTel}">${syntheticTel}</a></p>
    <p>Partnerships: partners [at] acme-cloud [dot] example</p>
  </body></html>`;

  const aboutHtml = `<html><head><meta name="description" content="Founded in Austin to automate B2B revenue teams."></head><body><p>About us.</p></body></html>`;

  const mockFetch = makeMockFetch({
    'https://acme-cloud.example/': { body: homeHtml },
    'https://acme-cloud.example/contact': { body: contactHtml },
    'https://acme-cloud.example/about': { body: aboutHtml },
  });

  const result = await enrichCompanyDomain(
    schemas.enrich_company_domain.parse({ url: 'acme-cloud.example', includeSubpages: true }),
    mockFetch,
  );

  assert.equal(result.mode, 'live');
  assert.equal(result.target, 'acme-cloud.example');
  assert.equal(result.company.name, 'Acme Cloud Inc.');
  assert.equal(result.company.legalName, 'Acme Cloud Incorporated');
  assert.equal(result.company.headquarters, 'Austin, TX, US');
  assert.equal(result.company.foundingDate, '2021');
  assert.equal(result.company.logoUrl, 'https://acme-cloud.example/logo.svg');
  assert.equal(result.company.faviconUrl, 'https://acme-cloud.example/assets/favicon.png');
  assert.equal(result.pagesFetched.length, 3);

  assert.ok(result.contacts.roleEmails.includes('sales@acme-cloud.example'));
  assert.ok(result.contacts.roleEmails.includes('press@acme-cloud.example'));
  assert.ok(result.contacts.roleEmails.includes('partners@acme-cloud.example'));
  assert.ok(result.contacts.namedEmails.includes('jane.doe@acme-cloud.example'));
  assert.ok(!result.contacts.emails.some((e) => e.email.includes('logo@2x.png')));

  assert.equal(result.contacts.phones.length, 2);
  assert.equal(result.socials.linkedin[0], 'https://www.linkedin.com/company/acme-cloud');
  assert.equal(result.socials.x[0], 'https://x.com/acmecloud');
  assert.equal(result.socials.github[0], 'https://github.com/acme-cloud');
  assert.equal(result.socials.youtube[0], 'https://www.youtube.com/@acmecloud');
  assert.equal(result.socials.instagram[0], 'https://www.instagram.com/acmecloud');
  assert.equal(result.socials.facebook[0], 'https://www.facebook.com/acmecloudhq');
  assert.equal(result.socials.count, 6);
  assert.match(result.company.summary, /Austin, TX, US/);
});

test('Tool 2: detect_tech_stack maintains 50+ commercial signatures and detects across headers, meta, scripts, cookies', async () => {
  assert.ok(TECH_CATALOG.length >= 60, `expected >= 60 signatures, got ${TECH_CATALOG.length}`);
  const categories = new Set(TECH_CATALOG.map((r) => r.category));
  assert.deepEqual(
    [...categories].sort(),
    ['analytics_ads', 'cdn_hosting', 'cms', 'crm_chat', 'js_framework', 'payments'],
  );

  const result = await detectTechStack(
    schemas.detect_tech_stack.parse({
      baseUrl: 'https://stack-demo.example',
      headers: {
        server: 'cloudflare',
        'cf-ray': '8a1b2c3d4e5f-SJC',
        'x-vercel-id': 'iad1::demo-123',
        'x-shopify-stage': 'production',
      },
      cookies: [
        '__cf_bm=abc123; Path=/; HttpOnly',
        'hubspotutk=xyz789; Path=/',
        '__stripe_mid=str_123; Path=/',
        'ph_project123_posthog=1; Path=/',
      ],
      html: `<!doctype html>
      <html>
      <head>
        <meta name="generator" content="Next.js 15.2">
        <script src="https://www.googletagmanager.com/gtag/js?id=G-ABC12345"></script>
        <script src="https://www.googletagmanager.com/gtm.js?id=GTM-XYZ999"></script>
        <script src="https://js.stripe.com/v3/"></script>
        <script src="https://js.hs-scripts.com/987654.js"></script>
        <script src="https://widget.intercom.io/widget/demoapp"></script>
        <script src="https://cdn.shopify.com/s/files/1/app.js"></script>
        <script src="https://code.jquery.com/jquery-3.7.1.min.js"></script>
      </head>
      <body><div id="__next"></div><script id="__NEXT_DATA__" type="application/json">{}</script></body>
      </html>`,
    }),
  );

  const names = new Set(result.technologies.map((t) => t.name));
  for (const expected of [
    'Cloudflare',
    'Vercel',
    'Shopify',
    'Next.js',
    'jQuery',
    'Google Analytics 4',
    'Google Tag Manager',
    'PostHog',
    'HubSpot',
    'Intercom',
    'Stripe',
  ]) {
    assert.ok(names.has(expected), `expected tech ${expected} to be detected`);
  }

  const next = result.technologies.find((t) => t.name === 'Next.js')!;
  assert.equal(next.confidence, 'high');
  assert.equal(next.version, '15.2');
  assert.ok(next.evidence.some((e) => e.source === 'meta'));

  const jquery = result.technologies.find((t) => t.name === 'jQuery')!;
  assert.equal(jquery.version, '3.7.1');

  const posthog = result.technologies.find((t) => t.name === 'PostHog')!;
  assert.ok(posthog.evidence.some((e) => e.source === 'cookie'));
});

test('Tool 3: extract_contacts_batch deduplicates across up to 10 domains with role/named classification and bounded concurrency', async () => {
  const mockFetch = makeMockFetch({
    'https://alpha.example/': {
      body: `<html><body>
        <a href="mailto:sales@alpha.example">Sales</a>
        <a href="mailto:SALES@alpha.example">Sales Dup</a>
        <a href="mailto:maria.silva@alpha.example">Maria</a>
        <a href="https://linkedin.com/company/alpha-inc">LinkedIn</a>
        <a href="/contact">Contact</a>
      </body></html>`,
    },
    'https://alpha.example/contact': {
      body: `<html><body><a href="mailto:support@alpha.example">Support</a><a href="https://github.com/alpha-inc">GitHub</a></body></html>`,
    },
    'https://beta.example/': {
      body: `<html><body><a href="mailto:hello@beta.example">Hello</a><a href="https://x.com/betaops">X</a></body></html>`,
    },
    'https://down.example/': {
      error: new Error('Request timed out after 8000ms'),
    },
  });

  const result = await extractContactsBatch(
    schemas.extract_contacts_batch.parse({
      domains: ['alpha.example', 'https://alpha.example/', 'beta.example', 'down.example'],
      concurrency: 2,
      includeContactPage: true,
    }),
    mockFetch,
  );

  assert.equal(result.domainsRequested, 4);
  assert.equal(result.domainsProcessed, 3);
  assert.equal(result.domainsSucceeded, 2);
  assert.equal(result.domainsFailed, 1);
  assert.equal(result.summary.totalUniqueEmails, 4);
  assert.equal(result.summary.roleBasedCount, 3);
  assert.equal(result.summary.namedCount, 1);

  const alpha = result.results.find((r) => r.domain === 'alpha.example')!;
  assert.equal(alpha.pagesScanned, 2);
  assert.deepEqual(alpha.roleEmails, ['sales@alpha.example', 'support@alpha.example']);
  assert.deepEqual(alpha.namedEmails, ['maria.silva@alpha.example']);
  assert.ok(alpha.contactPageUrls.includes('https://alpha.example/contact'));
  assert.equal(alpha.socials.linkedin[0], 'https://www.linkedin.com/company/alpha-inc');
  assert.equal(alpha.socials.github[0], 'https://github.com/alpha-inc');

  const down = result.results.find((r) => r.domain === 'down.example')!;
  assert.equal(down.status, 'error');
  assert.match(down.error ?? '', /timed out/);

  // Max 10 domains limit strictly enforced
  const eleven = Array.from({ length: 11 }, (_, i) => `d${i}.example`);
  assert.throws(() => schemas.extract_contacts_batch.parse({ domains: eleven }));
});

test('Tool 4: verify_business_email_domain classifies corporate/free/disposable, providers, SPF/DMARC & runs live on hello@apify.com', async () => {
  // Corporate Google Workspace
  const gws = await verifyBusinessEmailDomain(
    schemas.verify_business_email_domain.parse({
      email: 'sales@acme-corp.example',
      mockDns: {
        mx: [{ exchange: 'aspmx.l.google.com', priority: 1 }],
        txt: ['v=spf1 include:_spf.google.com -all'],
        dmarc: ['v=DMARC1; p=reject; rua=mailto:dmarc@acme-corp.example'],
      },
    }),
  );
  assert.equal(gws.verificationMethod, 'dns_only_no_smtp');
  assert.equal(gws.syntaxValid, true);
  assert.equal(gws.domainClassification, 'corporate');
  assert.equal(gws.isBusinessEmail, true);
  assert.equal(gws.isRoleBased, true);
  assert.equal(gws.roleCategory, 'sales');
  assert.equal(gws.mailProvider, 'Google Workspace');
  assert.equal(gws.dns.spf.present, true);
  assert.equal(gws.dns.spf.policy, '-all');
  assert.equal(gws.dns.dmarc.present, true);
  assert.equal(gws.dns.dmarc.policy, 'reject');
  assert.equal(gws.score, 100);
  assert.equal(gws.verdict, 'valid_corporate');

  // Microsoft 365, Zoho, Fastmail, Proofpoint provider detection
  const providerCases = [
    { mx: 'acme-com.mail.protection.outlook.com', expected: 'Microsoft 365' },
    { mx: 'mx.zoho.com', expected: 'Zoho Mail' },
    { mx: 'in1-smtp.messagingengine.com', expected: 'Fastmail' },
    { mx: 'mxa-001234.gslb.pphosted.com', expected: 'Proofpoint' },
  ];
  for (const c of providerCases) {
    const res = await verifyBusinessEmailDomain(
      schemas.verify_business_email_domain.parse({
        email: 'alex@corp.example',
        mockDns: { mx: [{ exchange: c.mx, priority: 10 }], txt: [], dmarc: [] },
      }),
    );
    assert.equal(res.mailProvider, c.expected);
    assert.equal(res.isRoleBased, false);
  }

  // Free webmail & disposable classification
  const freeRes = await verifyBusinessEmailDomain(
    schemas.verify_business_email_domain.parse({
      email: 'founder@gmail.com',
      mockDns: { mx: [{ exchange: 'gmail-smtp-in.l.google.com', priority: 5 }], txt: [], dmarc: [] },
    }),
  );
  assert.equal(freeRes.domainClassification, 'free');
  assert.equal(freeRes.isBusinessEmail, false);
  assert.equal(freeRes.verdict, 'valid_free');

  const dispRes = await verifyBusinessEmailDomain(
    schemas.verify_business_email_domain.parse({
      email: 'temp@mailinator.com',
      mockDns: { mx: [{ exchange: 'mail.mailinator.com', priority: 10 }], txt: [], dmarc: [] },
    }),
  );
  assert.equal(dispRes.domainClassification, 'disposable');
  assert.equal(dispRes.isBusinessEmail, false);
  assert.equal(dispRes.verdict, 'disposable');

  // Null MX (RFC 7505) & invalid syntax
  const nullMx = await verifyBusinessEmailDomain(
    schemas.verify_business_email_domain.parse({
      email: 'noreply@no-mail.example',
      mockDns: { mx: [{ exchange: '.', priority: 0 }], txt: [], dmarc: [] },
    }),
  );
  assert.equal(nullMx.dns.isNullMx, true);
  assert.equal(nullMx.canReceiveMail, false);
  assert.equal(nullMx.verdict, 'no_mx');

  const invalidSyntax = await verifyBusinessEmailDomain(
    schemas.verify_business_email_domain.parse({ email: 'not-an-email' }),
  );
  assert.equal(invalidSyntax.syntaxValid, false);
  assert.equal(invalidSyntax.verdict, 'invalid_syntax');

  // Blocked local/IP email domains
  await assert.rejects(
    verifyBusinessEmailDomain(schemas.verify_business_email_domain.parse({ email: 'root@localhost' })),
    /Blocked/,
  );
  await assert.rejects(
    verifyBusinessEmailDomain(schemas.verify_business_email_domain.parse({ email: 'a@127.0.0.1' })),
    /Blocked/,
  );

  // Live deterministic DNS smoke test on default prefill hello@apify.com
  const liveApify = await verifyBusinessEmailDomain(
    schemas.verify_business_email_domain.parse({ email: 'hello@apify.com' }),
  );
  assert.equal(liveApify.syntaxValid, true);
  assert.equal(liveApify.domain, 'apify.com');
  assert.equal(liveApify.domainClassification, 'corporate');
  assert.equal(liveApify.isBusinessEmail, true);
  assert.equal(liveApify.dns.hasMx, true);
  assert.equal(liveApify.mailProvider, 'Google Workspace');
  assert.equal(liveApify.dns.spf.present, true);
  assert.equal(liveApify.dns.dmarc.present, true);
  assert.equal(liveApify.verdict, 'valid_corporate');
});

test('Tool 5: audit_b2b_conversion_signals scores high/low B2B sites and produces tailored outbound hooks', async () => {
  const matureHtml = `<!doctype html>
  <html>
  <head>
    <title>ScaleOps — Enterprise Cloud Automation</title>
    <script src="https://widget.intercom.io/widget/scaleops"></script>
  </head>
  <body>
    <nav>
      <a href="/pricing">Pricing</a>
      <a href="/customers">Case Studies</a>
      <a href="/careers">Careers</a>
      <a href="/docs">Documentation</a>
      <a href="/signup">Start Free</a>
      <a href="https://calendly.com/scaleops/enterprise-demo">Book a Demo</a>
    </nav>
    <main>
      <h1>Enterprise Automation Starting at $99/mo</h1>
      <p>Trusted by 1,200+ engineering teams. SOC 2 Type II, ISO 27001, and GDPR compliant. We're hiring across engineering and sales.</p>
      <iframe src="https://app.cal.com/scaleops/intro"></iframe>
      <a href="https://boards.greenhouse.io/scaleops">Open Roles on Greenhouse</a>
      <form action="/api/demo-lead"><input name="email"></form>
    </main>
  </body>
  </html>`;

  const high = await auditB2bConversionSignals(
    schemas.audit_b2b_conversion_signals.parse({
      baseUrl: 'https://scaleops.example',
      html: matureHtml,
    }),
  );
  assert.equal(high.score, 100);
  assert.equal(high.grade, 'A');
  assert.equal(high.signals.pricing.hasPricingLink, true);
  assert.ok(high.signals.bookingAndDemo.bookingWidgets.includes('Calendly'));
  assert.ok(high.signals.bookingAndDemo.bookingWidgets.includes('Cal.com'));
  assert.ok(high.signals.liveChat.vendors.includes('Intercom'));
  assert.equal(high.signals.socialProof.hasCaseStudies, true);
  assert.ok(high.signals.socialProof.trustBadges.includes('SOC 2'));
  assert.ok(high.signals.hiringGrowth.atsPlatforms.includes('Greenhouse'));
  assert.ok(high.outboundHooks.some((h) => h.angle === 'growth_hiring_trigger'));
  assert.ok(high.outboundHooks.some((h) => h.angle === 'enterprise_readiness'));

  // Low readiness site (pricing present, no scheduler, no live chat, no proof, no careers)
  const weak = await auditB2bConversionSignals(
    schemas.audit_b2b_conversion_signals.parse({
      baseUrl: 'https://stealth.example',
      html: `<html><head><title>StealthCo</title></head><body><h1>StealthCo</h1><a href="/pricing">Pricing</a></body></html>`,
    }),
  );
  assert.ok(weak.score < 30, `expected low score, got ${weak.score}`);
  assert.equal(weak.grade, 'F');
  assert.ok(weak.outboundHooks.some((h) => h.angle === 'demo_routing_gap'));
  assert.ok(weak.outboundHooks.some((h) => h.angle === 'speed_to_lead_chat_gap'));
  assert.ok(weak.outboundHooks.some((h) => h.angle === 'social_proof_opportunity'));
  assert.ok(weak.recommendations.length >= 3);
});

test('Strict DNS-pinned SSRF protection blocks local mock HTTP server, metadata IPs, RFC1918, non-http schemes, and DNS rebinding', async (t) => {
  t.mock.method(Actor, 'isAtHome', () => true);
  const charge = t.mock.method(Actor, 'charge', async () => {});

  // Start a real local mock HTTP server on 127.0.0.1 to prove zero SSRF traffic reaches it!
  let mockServerHits = 0;
  const mockTarget = http.createServer((_req, res) => {
    mockServerHits++;
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html><body>INTERNAL_SECRET_DATA</body></html>');
  });
  mockTarget.listen(0, '127.0.0.1');
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        mockTarget.close((err) => (err ? reject(err) : resolve()));
        mockTarget.closeAllConnections();
      }),
  );
  await once(mockTarget, 'listening');
  const mockAddr = mockTarget.address();
  assert.ok(mockAddr && typeof mockAddr === 'object');
  const localSecretUrl = `http://127.0.0.1:${mockAddr.port}/secret`;
  const localhostSecretUrl = `http://localhost:${mockAddr.port}/secret`;

  // IP classifier checks
  for (const blockedIp of [
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254',
    '168.63.129.16',
    '100.100.100.200',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    'fc00::1',
    'fe80::1',
    '2002:c000:0204::1',
    '2001:db8::1',
  ]) {
    assert.equal(isPublicIp(blockedIp), false, `expected ${blockedIp} to be blocked`);
  }
  assert.equal(isPublicIp('93.184.216.34'), true);
  assert.equal(isPublicIp('2606:2800:220:1:248:1893:25c8:1946'), true);

  // DNS rebinding defense: public + private/metadata IP in same DNS answer MUST block
  await assert.rejects(
    resolvePublicHost(new URL('https://rebind.example/'), async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ]),
    /Blocked non-public resolved address/,
  );

  // DNS rebinding via safeFetch pointing a public hostname to 127.0.0.1:<mockPort>
  await assert.rejects(
    safeFetch(`http://public-rebind.example:${mockAddr.port}/secret`, {}, async () => [
      { address: '127.0.0.1', family: 4 },
    ]),
    /Blocked non-public resolved address/,
  );

  const ssrfUrls = [
    localSecretUrl,
    localhostSecretUrl,
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://10.0.0.5/internal',
    'http://192.168.1.10/router',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'file:///etc/passwd',
    'ftp://example.com/file',
    'http://user:pass@example.com/',
  ];

  for (const badUrl of ssrfUrls) {
    assert.throws(() => parseAndValidatePublicUrl(badUrl), /Blocked/);
    await assert.rejects(execute('enrich_company_domain', { url: badUrl }), /Blocked/);
    await assert.rejects(execute('detect_tech_stack', { url: badUrl }), /Blocked/);
    await assert.rejects(execute('extract_contacts_batch', { domains: [badUrl] }), /Blocked/);
    await assert.rejects(execute('audit_b2b_conversion_signals', { url: badUrl }), /Blocked/);
  }

  // Prove the local mock HTTP server received ZERO packets!
  assert.equal(mockServerHits, 0);
  // Prove failed SSRF attempts NEVER charge!
  assert.equal(charge.mock.callCount(), 0);
});

test('Apify input_schema prefills match actions, default to hello@apify.com, and execute cleanly', async (t) => {
  t.mock.method(Actor, 'isAtHome', () => false);
  const ui = JSON.parse(await readFile('.actor/input_schema.json', 'utf8'));
  assert.deepEqual(ui.properties.action.enum, actions);
  assert.equal(ui.properties.action.default, 'verify_business_email_domain');
  assert.equal(ui.properties.action.prefill, 'verify_business_email_domain');
  assert.deepEqual(ui.properties.verify_business_email_domain.prefill, { email: 'hello@apify.com' });

  for (const name of actions) {
    const prefill = ui.properties[name].prefill;
    schemas[name].parse(prefill);
    const result = await execute(name, prefill);
    assert.equal(result.action, name);
  }
});

test('Live HTTP /health, /openapi.json, stateless /mcp, /api/tools/*, and error responses', async (t) => {
  t.mock.method(Actor, 'isAtHome', () => false);
  const charge = t.mock.method(Actor, 'charge', async () => {});

  // Also spin up a local secret server to verify SSRF blocking via live HTTP & MCP endpoints
  let secretHits = 0;
  const secretServer = http.createServer((_req, res) => {
    secretHits++;
    res.writeHead(200);
    res.end('SECRET');
  });
  secretServer.listen(0, '127.0.0.1');
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        secretServer.close((err) => (err ? reject(err) : resolve()));
        secretServer.closeAllConnections();
      }),
  );
  await once(secretServer, 'listening');
  const secretPort = (secretServer.address() as { port: number }).port;

  const server = createApp().listen(0, '127.0.0.1');
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
        server.closeAllConnections();
      }),
  );
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  // Readiness & /health
  for (const path of ['/', '/health']) {
    const res = await fetch(baseUrl + path, {
      headers: { 'x-apify-container-server-readiness-probe': '1' },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      status: 'ok',
      server: 'leadforge-mcp',
      version: '1.0.0',
      tools: actions,
    });
  }

  // /openapi.json
  const openapiRes = await fetch(baseUrl + '/openapi.json');
  assert.equal(openapiRes.status, 200);
  const openapi = (await openapiRes.json()) as { openapi: string; paths: Record<string, unknown> };
  assert.equal(openapi.openapi, '3.1.0');
  for (const path of ['/health', '/openapi.json', '/mcp', ...actions.map((a) => `/api/tools/${a}`)]) {
    assert.ok(openapi.paths[path], `missing OpenAPI path ${path}`);
  }

  const post = (path: string, body: unknown) =>
    fetch(baseUrl + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify(body),
    });

  async function rpc(id: number, method: string, params: object, expectError = false) {
    const res = await post('/mcp', { jsonrpc: '2.0', id, method, params });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('mcp-session-id'), null);
    const body = (await res.json()) as {
      id: number;
      result?: {
        isError?: boolean;
        content?: Array<{ text: string }>;
        structuredContent?: Record<string, unknown>;
        serverInfo?: { name: string };
        tools?: Array<{ name: string }>;
      };
      error?: unknown;
    };
    assert.equal(body.id, id);
    if (!expectError) {
      assert.ok(
        body.result && !body.result.isError,
        JSON.stringify(body.error ?? body.result?.content ?? null).slice(0, 500),
      );
    }
    return body.result!;
  }

  const init = await rpc(1, 'initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'tests', version: '1' },
  });
  assert.equal(init.serverInfo?.name, 'leadforge-mcp');

  const list = await rpc(2, 'tools/list', {});
  assert.deepEqual(
    list.tools?.map((x) => x.name).sort(),
    [...actions].sort(),
  );

  // Parallel MCP tool calls for all 5 tools using input_schema prefills
  const ui = JSON.parse(await readFile('.actor/input_schema.json', 'utf8'));
  const mcpResults = await Promise.all(
    actions.map((name, idx) =>
      rpc(10 + idx, 'tools/call', { name, arguments: ui.properties[name].prefill }),
    ),
  );
  for (let i = 0; i < actions.length; i++) {
    assert.equal(mcpResults[i].structuredContent?.action, actions[i]);
  }

  // MCP SSRF error returns isError: true and does NOT hit local mock server
  const ssrfMcp = await rpc(
    99,
    'tools/call',
    { name: 'enrich_company_domain', arguments: { url: `http://127.0.0.1:${secretPort}/secret` } },
    true,
  );
  assert.equal(ssrfMcp.isError, true);
  assert.match(ssrfMcp.content?.[0]?.text ?? '', /Blocked/);

  // GET /mcp SSE, DELETE /mcp, unsupported method 405
  const stream = await fetch(baseUrl + '/mcp', { headers: { Accept: 'text/event-stream' } });
  assert.equal(stream.status, 200);
  await stream.body?.cancel();
  assert.equal((await fetch(baseUrl + '/mcp', { method: 'DELETE' })).status, 200);
  assert.equal((await fetch(baseUrl + '/mcp', { method: 'PUT' })).status, 405);

  // REST /api/tools/* for all 5 tools
  for (const name of actions) {
    const res = await post(`/api/tools/${name}`, ui.properties[name].prefill);
    assert.equal(res.status, 200, `REST failed for ${name}`);
    const data = (await res.json()) as Record<string, unknown>;
    assert.equal(data.action, name);
  }

  // Error statuses: 400 validation, 400 SSRF, 400 invalid JSON, 404 unknown tool, 413 >5MB
  assert.equal((await post('/api/tools/enrich_company_domain', {})).status, 400);
  assert.equal(
    (await post('/api/tools/detect_tech_stack', { url: `http://127.0.0.1:${secretPort}/secret` })).status,
    400,
  );
  assert.equal((await post('/api/tools/unknown_tool', {})).status, 404);
  assert.equal(
    (
      await fetch(baseUrl + '/api/tools/verify_business_email_domain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{bad json',
      })
    ).status,
    400,
  );
  assert.equal(
    (await post('/api/tools/enrich_company_domain', { html: 'x'.repeat(maxBytes) })).status,
    413,
  );

  assert.equal(secretHits, 0);
  assert.equal(charge.mock.callCount(), 0);
});

test('Batch billing order, exact PPE event names, prices, and non-billable failures', async (t) => {
  t.mock.method(Actor, 'isAtHome', () => true);
  const steps: string[] = [];

  t.mock.method(Actor, 'setValue', async (key: string, val: unknown) => {
    assert.equal(key, 'OUTPUT');
    assert.ok(val && typeof val === 'object');
    steps.push('output');
  });
  const dataset = t.mock.method(Actor, 'pushData', async () => {
    steps.push('dataset');
  });
  const charge = t.mock.method(Actor, 'charge', async ({ eventName }: { eventName: string }) => {
    steps.push(eventName);
  });

  // Zero-byte guard must never charge
  await chargeSuccess('verify_business_email_domain', 0);
  assert.equal(charge.mock.callCount(), 0);

  // Batch success: OUTPUT -> dataset -> charge
  await execute(
    'verify_business_email_domain',
    {
      email: 'sales@acme.example',
      mockDns: { mx: [{ exchange: 'aspmx.l.google.com', priority: 1 }], txt: [], dmarc: [] },
    },
    true,
  );
  assert.deepEqual(steps, ['output', 'dataset', 'email-domain-verified']);

  // Batch failure during Actor.pushData must NEVER charge
  dataset.mock.mockImplementationOnce(async () => {
    throw new Error('Dataset write failure');
  });
  await assert.rejects(
    execute(
      'verify_business_email_domain',
      {
        email: 'sales@acme.example',
        mockDns: { mx: [{ exchange: 'aspmx.l.google.com', priority: 1 }], txt: [], dmarc: [] },
      },
      true,
    ),
    /Dataset write failure/,
  );
  assert.deepEqual(steps, ['output', 'dataset', 'email-domain-verified', 'output']);

  // Validation / SSRF failure in batch must NEVER charge
  await assert.rejects(execute('enrich_company_domain', { url: 'http://169.254.169.254/' }, true));
  await assert.rejects(execute('extract_contacts_batch', { domains: [] }, true));
  assert.equal(charge.mock.callCount(), 1);

  // Verify all 5 exact PPE event names and prices
  charge.mock.resetCalls();
  for (const action of actions) await chargeSuccess(action, 256);
  assert.deepEqual(
    charge.mock.calls.map((c) => c.arguments[0]),
    [
      { eventName: 'domain-enriched', count: 1 },
      { eventName: 'tech-stack-detected', count: 1 },
      { eventName: 'contacts-extracted', count: 1 },
      { eventName: 'email-domain-verified', count: 1 },
      { eventName: 'conversion-audited', count: 1 },
    ],
  );
  assert.deepEqual(events, {
    enrich_company_domain: 'domain-enriched',
    detect_tech_stack: 'tech-stack-detected',
    extract_contacts_batch: 'contacts-extracted',
    verify_business_email_domain: 'email-domain-verified',
    audit_b2b_conversion_signals: 'conversion-audited',
  });
  assert.deepEqual(eventPricesUsd, {
    enrich_company_domain: 0.015,
    detect_tech_stack: 0.01,
    extract_contacts_batch: 0.02,
    verify_business_email_domain: 0.006,
    audit_b2b_conversion_signals: 0.012,
  });
});
