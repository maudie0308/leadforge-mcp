import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { actions, InputError, maxBytes, schemas, type Action } from './schemas.js';
import { execute, type ExecuteOptions } from './execute.js';

const info = { name: 'leadforge-mcp', version: '1.0.0' };

const descriptions: Record<Action, string> = {
  enrich_company_domain:
    'Fetch a public company homepage and optional /contact & /about pages with DNS-pinned SSRF protection to extract Organization JSON-LD/meta tags, public emails, company phones, social URLs, logo/favicon, and a clean summary.',
  detect_tech_stack:
    'Detect 60+ commercial web technologies (CMS, JS frameworks, analytics/ads, CRM/chat, payment gateways, CDN/hosting) from HTTP headers, meta generators, scripts, and cookies with confidence scores and evidence.',
  extract_contacts_batch:
    'Batch-extract deduplicated public business emails (classified as role-based vs named), social profiles, and contact page URLs across up to 10 public domains with bounded concurrency and SSRF protection.',
  verify_business_email_domain:
    'Validate email syntax, classify corporate vs free/disposable domains, and inspect live DNS MX/TXT (Google Workspace, Microsoft 365, Zoho, Fastmail, Proofpoint + SPF/DMARC) with zero SMTP probing.',
  audit_b2b_conversion_signals:
    'Score a B2B website commercial/sales readiness (0-100): pricing page link, booking/demo widgets (Calendly/Cal.com/Chili Piper), live chat, case studies/testimonials, hiring/ATS signals, and outbound personalization hooks.',
};

const here = dirname(fileURLToPath(import.meta.url));
let cachedOpenApi: Record<string, unknown> | undefined;

function loadOpenApi(): Record<string, unknown> {
  if (cachedOpenApi) return cachedOpenApi;
  const candidates = [
    resolve(here, '..', '.actor', 'openapi.json'),
    resolve(here, '..', '..', '.actor', 'openapi.json'),
    resolve(process.cwd(), '.actor', 'openapi.json'),
  ];
  for (const path of candidates) {
    if (existsSync(path)) {
      cachedOpenApi = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      return cachedOpenApi;
    }
  }
  throw new Error('OpenAPI schema file not found');
}

function formatError(error: unknown): string {
  if (error instanceof ZodError) {
    return error.issues
      .slice(0, 4)
      .map((i) => (i.path.length ? `${i.path.join('.')} ${i.message}` : i.message))
      .join(', ');
  }
  if (error instanceof InputError) return error.message;
  console.error('LeadForge failed', error);
  return 'Unable to complete request';
}

export function createMcpServer(execOptions: Omit<ExecuteOptions, 'batch'> = {}) {
  const server = new McpServer(info);
  for (const name of actions) {
    server.registerTool(
      name,
      { description: descriptions[name], inputSchema: schemas[name] },
      async (args: unknown) => {
        try {
          const result = await execute(name, args, { ...execOptions, batch: false });
          return {
            content: [{ type: 'text' as const, text: JSON.stringify(result) }],
            structuredContent: result,
          };
        } catch (error) {
          return {
            isError: true,
            content: [{ type: 'text' as const, text: formatError(error) }],
          };
        }
      },
    );
  }
  return server;
}

export function createApp(execOptions: Omit<ExecuteOptions, 'batch'> = {}) {
  const app = express();
  app.disable('x-powered-by');

  app.get(['/', '/health'], (_req, res) => {
    res.json({ status: 'ok', server: info.name, version: info.version, tools: actions });
  });

  app.get('/openapi.json', (_req, res) => {
    res.json(loadOpenApi());
  });

  app.use(express.json({ limit: maxBytes }));

  app.post('/api/tools/:toolName', async (req, res) => {
    const name = req.params.toolName as Action;
    if (!actions.includes(name)) {
      res.status(404).json({ error: 'Unknown tool' });
      return;
    }
    res.json(await execute(name, req.body, { ...execOptions, batch: false }));
  });

  app.all('/mcp', async (req, res) => {
    if (!['POST', 'GET', 'DELETE'].includes(req.method)) {
      res.sendStatus(405);
      return;
    }
    const server = createMcpServer(execOptions);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.once('close', () => {
      void server.close().catch(console.warn);
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  const handler: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    if (error.status === 413) {
      res.status(413).json({ error: 'Input exceeds 5 MB' });
      return;
    }
    if (error.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON' });
      return;
    }
    res
      .status(error instanceof InputError || error instanceof ZodError ? 400 : 500)
      .json({ error: formatError(error) });
  };
  app.use(handler);
  return app;
}
