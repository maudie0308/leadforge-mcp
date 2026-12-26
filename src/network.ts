import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import tls from 'node:tls';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import ipaddr from 'ipaddr.js';
import { BLOCKED_LOCAL_HOST_REGEX, coerceHttpUrl, InputError } from './schemas.js';

const USER_AGENT = 'LeadForge-MCP/1.0 (+https://apify.com/juicy_attic/leadforge-mcp)';
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export interface RedirectHop {
  url: string;
  status: number;
  location: string;
}

export interface SafeFetchOptions {
  method?: 'GET' | 'HEAD';
  timeoutMs?: number;
  maxRedirects?: number;
  maxBytes?: number;
  readBody?: boolean;
  headers?: Record<string, string>;
}

export interface SafeFetchResult {
  url: string;
  finalUrl: string;
  statusCode: number;
  headers: Record<string, string>;
  setCookies: string[];
  body: string;
  bodyBytes: number;
  redirectChain: RedirectHop[];
  latencyMs: number;
}

export type DnsLookupFn = (
  hostname: string,
) => Promise<Array<{ address: string; family: number }>>;

export type SafeFetchFn = (
  rawUrl: string,
  options?: SafeFetchOptions,
) => Promise<SafeFetchResult>;

const defaultDnsLookup: DnsLookupFn = async (hostname) => {
  const results = await lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
};

/**
 * Returns true ONLY for globally routable public unicast IPv4/IPv6 addresses.
 * Blocks loopback (127.0.0.0/8, ::1), RFC1918 private ranges, CGNAT (100.64.0.0/10, incl. 100.100.100.200),
 * link-local & cloud metadata (169.254.0.0/16, fe80::/10, 168.63.129.16), ULA (fc00::/7),
 * unspecified/broadcast/multicast/reserved, IPv4-mapped IPv6 private addresses, 6to4, Teredo, and documentation ranges.
 */
export function isPublicIp(address: string): boolean {
  try {
    const cleaned = address.replace(/^\[|\]$/g, '').split('%')[0];
    const ip = ipaddr.process(cleaned);
    if (ip.range() !== 'unicast') return false;
    if (ip.kind() === 'ipv6') {
      const [first, second] = (ip as ipaddr.IPv6).parts;
      // Allow global unicast 2000::/3, excluding 6to4 (2002::/16), IETF protocol assignments (2001:0000::/23),
      // and documentation range (2001:0db8::/32).
      if ((first & 0xe000) !== 0x2000) return false;
      if (first === 0x2002) return false;
      if (first === 0x2001 && second < 0x0200) return false;
      if (first === 0x2001 && second === 0x0db8) return false;
      return true;
    }
    const ipv4 = ip.toString();
    // Block Azure Wireserver / IMDS endpoint & cloud metadata shortcuts.
    if (ipv4 === '168.63.129.16') return false;
    return true;
  } catch {
    return false;
  }
}

export function parseAndValidatePublicUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(coerceHttpUrl(rawUrl));
  } catch {
    throw new InputError(`Invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new InputError(`Blocked URL protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new InputError('Blocked URL containing embedded credentials');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const normalizedHost = host.replace(/\.+$/, '');
  if (!normalizedHost) {
    throw new InputError('Blocked empty hostname');
  }
  if (
    BLOCKED_LOCAL_HOST_REGEX.test(normalizedHost) ||
    normalizedHost === 'metadata' ||
    normalizedHost === 'metadata.google.internal' ||
    normalizedHost === 'instance-data'
  ) {
    throw new InputError(`Blocked private or local hostname: ${host}`);
  }
  if (isIP(normalizedHost) && !isPublicIp(normalizedHost)) {
    throw new InputError(`Blocked non-public IP address: ${host}`);
  }
  return parsed;
}

export async function resolvePublicHost(
  url: URL,
  dnsLookup: DnsLookupFn = defaultDnsLookup,
): Promise<{ host: string; address: string; family: number }> {
  parseAndValidatePublicUrl(url.href);
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.+$/, '');
  const ipFamily = isIP(host);
  if (ipFamily) {
    if (!isPublicIp(host)) {
      throw new InputError(`Blocked non-public IP address: ${host}`);
    }
    return { host, address: host, family: ipFamily };
  }
  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await dnsLookup(host);
  } catch {
    throw new Error(`DNS lookup failed for ${host}`);
  }
  if (!addresses.length) {
    throw new Error(`DNS returned no addresses for ${host}`);
  }
  for (const entry of addresses) {
    if (!isPublicIp(entry.address)) {
      throw new InputError(`Blocked non-public resolved address for ${host}`);
    }
  }
  return { host, address: addresses[0].address, family: addresses[0].family };
}

function normalizeHeaders(raw: http.IncomingHttpHeaders): {
  headers: Record<string, string>;
  setCookies: string[];
} {
  const headers: Record<string, string> = {};
  const setCookies: string[] = [];
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) continue;
    const lower = k.toLowerCase();
    if (lower === 'set-cookie') {
      const list = Array.isArray(v) ? v : [v];
      setCookies.push(...list);
      headers[lower] = list.join('; ');
    } else {
      headers[lower] = Array.isArray(v) ? v.join(', ') : v;
    }
  }
  return { headers, setCookies };
}

async function readStreamCapped(
  res: http.IncomingMessage,
  maxBytes: number,
  signal: AbortSignal,
): Promise<{ text: string; bytes: number }> {
  const contentLength = Number(res.headers['content-length']);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    res.destroy();
    throw new InputError(`Response exceeds ${Math.max(1, Math.round(maxBytes / (1024 * 1024)))} MB limit`);
  }

  const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase().trim();
  let stream: NodeJS.ReadableStream = res;
  if (encoding === 'gzip') {
    stream = res.pipe(createGunzip());
  } else if (encoding === 'deflate') {
    stream = res.pipe(createInflate());
  } else if (encoding === 'br') {
    stream = res.pipe(createBrotliDecompress());
  }

  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of stream) {
      signal.throwIfAborted();
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        res.destroy();
        throw new InputError(`Response exceeds ${Math.max(1, Math.round(maxBytes / (1024 * 1024)))} MB limit`);
      }
      chunks.push(buf);
    }
  } finally {
    if (!res.destroyed) res.destroy();
  }
  const combined = Buffer.concat(chunks, total);
  return { text: combined.toString('utf8'), bytes: combined.length };
}

export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions = {},
  dnsLookup: DnsLookupFn = defaultDnsLookup,
): Promise<SafeFetchResult> {
  const method = options.method ?? 'GET';
  const timeoutMs = options.timeoutMs ?? 10000;
  const maxRedirects = options.maxRedirects ?? 5;
  const maxBodyBytes = options.maxBytes ?? 2 * 1024 * 1024;
  const shouldReadBody = options.readBody ?? method !== 'HEAD';

  let currentUrl = parseAndValidatePublicUrl(rawUrl);
  const startMs = Date.now();
  const redirectChain: RedirectHop[] = [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('TIMEOUT')), timeoutMs);

  try {
    for (let hops = 0; hops <= maxRedirects; hops++) {
      controller.signal.throwIfAborted();
      const resolved = await resolvePublicHost(currentUrl, dnsLookup);
      const secure = currentUrl.protocol === 'https:';

      const response = await new Promise<http.IncomingMessage>((resolveReq, rejectReq) => {
        const reqHeaders: Record<string, string> = {
          Host: currentUrl.host,
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,text/plain,application/json,*/*;q=0.8',
          'Accept-Encoding': 'gzip, deflate, br',
          Connection: 'close',
          ...options.headers,
        };
        const reqOptions: https.RequestOptions = {
          hostname: resolved.address,
          family: resolved.family,
          port: currentUrl.port ? Number(currentUrl.port) : undefined,
          path: currentUrl.pathname + currentUrl.search,
          method,
          headers: reqHeaders,
          agent: false,
          signal: controller.signal,
          ...(secure && !isIP(resolved.host)
            ? {
                servername: resolved.host,
                checkServerIdentity: (_host: string, cert: tls.PeerCertificate) =>
                  tls.checkServerIdentity(resolved.host, cert),
              }
            : {}),
        };

        const req = (secure ? https : http).request(reqOptions, resolveReq);
        req.on('error', rejectReq);
        req.end();
      });

      const statusCode = response.statusCode ?? 0;
      const { headers, setCookies } = normalizeHeaders(response.headers);

      if (REDIRECT_STATUSES.has(statusCode) && headers.location && hops < maxRedirects) {
        response.resume();
        response.destroy();
        let nextUrl: URL;
        try {
          nextUrl = parseAndValidatePublicUrl(new URL(headers.location, currentUrl).href);
        } catch (err) {
          throw err instanceof InputError ? err : new InputError('Blocked redirect target');
        }
        redirectChain.push({
          url: currentUrl.href,
          status: statusCode,
          location: nextUrl.href,
        });
        currentUrl = nextUrl;
        continue;
      }

      let body = '';
      let bodyBytes = 0;
      if (shouldReadBody && method !== 'HEAD') {
        const result = await readStreamCapped(response, maxBodyBytes, controller.signal);
        body = result.text;
        bodyBytes = result.bytes;
      } else {
        response.resume();
        response.destroy();
      }

      return {
        url: rawUrl,
        finalUrl: currentUrl.href,
        statusCode,
        headers,
        setCookies,
        body,
        bodyBytes,
        redirectChain,
        latencyMs: Date.now() - startMs,
      };
    }

    throw new Error('Maximum redirects exceeded');
  } catch (error) {
    if (error instanceof InputError) throw error;
    if (controller.signal.aborted) {
      throw new Error(`Request timed out after ${timeoutMs}ms`);
    }
    throw error instanceof Error ? error : new Error('Network request failed');
  } finally {
    clearTimeout(timer);
  }
}
