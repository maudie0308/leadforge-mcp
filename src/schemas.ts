import { z } from 'zod';

export const maxBytes = 5 * 1024 * 1024;
export class InputError extends Error {}

export function checkSize(data: unknown): void {
  if (Buffer.byteLength(JSON.stringify(data) ?? '') > maxBytes) {
    throw new InputError('Input exceeds 5 MB');
  }
}

const DOMAIN_REGEX =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/i;

export const BLOCKED_LOCAL_HOST_REGEX =
  /(^|\.)(localhost|local|internal|arpa|localdomain|home\.arpa)$/i;

export function normalizeDomain(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\.+$/, '');
  if (!DOMAIN_REGEX.test(cleaned)) {
    throw new InputError('Invalid domain name (provide a valid public domain like apify.com)');
  }
  if (BLOCKED_LOCAL_HOST_REGEX.test(cleaned)) {
    throw new InputError(`Blocked local or internal domain: ${cleaned}`);
  }
  return cleaned;
}

/**
 * Accepts either a full http(s) URL or a bare public domain/host (e.g. "apify.com")
 * and returns an https:// URL string for non-schemed domain inputs.
 * Any explicit scheme (file://, ftp://, javascript:, etc.) is preserved so SSRF validation rejects it.
 */
export function coerceHttpUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new InputError('URL or domain cannot be empty');
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }
  return `https://${trimmed}`;
}

const urlOrDomainString = z.string().trim().min(1).max(2048);
const timeoutSchema = (def: number, max = 20000) =>
  z.number().int().min(1000).max(max).default(def);

const mockPageSchema = z.object({
  html: z.string().max(2_000_000),
  statusCode: z.number().int().min(100).max(599).default(200),
  headers: z.record(z.string().max(256), z.string().max(8192)).optional(),
  cookies: z.array(z.string().max(4096)).max(100).optional(),
  contactHtml: z.string().max(2_000_000).optional(),
  contactUrl: urlOrDomainString.optional(),
  aboutHtml: z.string().max(2_000_000).optional(),
  aboutUrl: urlOrDomainString.optional(),
  error: z.string().max(500).optional(),
});

const mockDnsSchema = z
  .object({
    mx: z
      .array(
        z.object({
          exchange: z.string().max(255),
          priority: z.number().int().min(0).max(65535),
        }),
      )
      .max(50)
      .optional(),
    txt: z.array(z.string().max(4096)).max(100).optional(),
    dmarc: z.array(z.string().max(4096)).max(20).optional(),
  })
  .optional();

export const schemas = {
  enrich_company_domain: z
    .object({
      url: urlOrDomainString.optional(),
      includeSubpages: z.boolean().default(true),
      timeoutMs: timeoutSchema(10000, 20000),
      maxBytes: z.number().int().min(10_000).max(3_000_000).default(2_000_000),
      html: z.string().max(2_000_000).optional(),
      baseUrl: urlOrDomainString.optional(),
      subpages: z.record(z.string().max(512), z.string().max(2_000_000)).optional(),
    })
    .refine((d) => Boolean(d.url) || d.html !== undefined, {
      message: 'Provide either url or inline html',
    }),

  detect_tech_stack: z
    .object({
      url: urlOrDomainString.optional(),
      timeoutMs: timeoutSchema(10000, 20000),
      html: z.string().max(2_000_000).optional(),
      headers: z.record(z.string().max(256), z.string().max(8192)).optional(),
      cookies: z.array(z.string().max(4096)).max(100).optional(),
      baseUrl: urlOrDomainString.optional(),
    })
    .refine((d) => Boolean(d.url) || d.html !== undefined || d.headers !== undefined, {
      message: 'Provide url, inline html, or headers',
    }),

  extract_contacts_batch: z.object({
    domains: z.array(urlOrDomainString).min(1).max(10),
    includeContactPage: z.boolean().default(true),
    concurrency: z.number().int().min(1).max(5).default(3),
    timeoutMs: timeoutSchema(8000, 15000),
    mockPages: z.record(z.string().max(2048), mockPageSchema).optional(),
  }),

  verify_business_email_domain: z.object({
    email: z.string().trim().min(1).max(320),
    timeoutMs: timeoutSchema(6000, 15000),
    mockDns: mockDnsSchema,
  }),

  audit_b2b_conversion_signals: z
    .object({
      url: urlOrDomainString.optional(),
      timeoutMs: timeoutSchema(10000, 20000),
      html: z.string().max(2_000_000).optional(),
      baseUrl: urlOrDomainString.optional(),
      headers: z.record(z.string().max(256), z.string().max(8192)).optional(),
    })
    .refine((d) => Boolean(d.url) || d.html !== undefined, {
      message: 'Provide either url or inline html',
    }),
};

export type Action = keyof typeof schemas;
export type Args<K extends Action> = z.output<(typeof schemas)[K]>;
export const actions = Object.keys(schemas) as Action[];
