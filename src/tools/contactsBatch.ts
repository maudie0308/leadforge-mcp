import {
  discoverKeySubpages,
  extractPublicEmails,
  extractSocialProfiles,
  mergeSocialProfiles,
  type ExtractedEmail,
  type SocialProfiles,
} from '../extractors.js';
import { parseHtmlDocument } from '../html.js';
import {
  parseAndValidatePublicUrl,
  safeFetch,
  type SafeFetchFn,
} from '../network.js';
import { InputError, type Args } from '../schemas.js';

interface DomainContactResult {
  domain: string;
  url: string;
  finalUrl: string | null;
  status: 'ok' | 'error';
  statusCode: number | null;
  error: string | null;
  emails: ExtractedEmail[];
  roleEmails: string[];
  namedEmails: string[];
  socials: SocialProfiles;
  contactPageUrls: string[];
  pagesScanned: number;
}

const EMPTY_SOCIALS: SocialProfiles = {
  linkedin: [],
  x: [],
  github: [],
  youtube: [],
  instagram: [],
  facebook: [],
  count: 0,
};

function dedupeEmailList(list: ExtractedEmail[]): ExtractedEmail[] {
  const map = new Map<string, ExtractedEmail>();
  const rank = { mailto: 3, json_ld: 2, text: 1 };
  for (const item of list) {
    const prev = map.get(item.email);
    if (!prev || rank[item.source] > rank[prev.source]) {
      map.set(item.email, item);
    }
  }
  return [...map.values()].sort((a, b) => {
    if (a.isOnDomain !== b.isOnDomain) return a.isOnDomain ? -1 : 1;
    if (a.type !== b.type) return a.type === 'role_based' ? -1 : 1;
    return a.email.localeCompare(b.email);
  });
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

export async function extractContactsBatch(
  args: Args<'extract_contacts_batch'>,
  fetchFn: SafeFetchFn = safeFetch,
) {
  // Validate ALL caller-supplied domains/URLs upfront so SSRF attempts fail fast & never bill.
  const validatedTargets: Array<{ raw: string; domain: string; url: URL }> = [];
  const seenDomains = new Set<string>();

  for (const raw of args.domains) {
    const parsedUrl = parseAndValidatePublicUrl(raw);
    const domain = parsedUrl.hostname.toLowerCase().replace(/^www\./, '');
    if (seenDomains.has(domain)) continue;
    seenDomains.add(domain);
    validatedTargets.push({ raw, domain, url: parsedUrl });
  }

  const results = await runWithConcurrency(
    validatedTargets,
    args.concurrency,
    async (target): Promise<DomainContactResult> => {
      const mock =
        args.mockPages?.[target.raw] ??
        args.mockPages?.[target.domain] ??
        args.mockPages?.[target.url.href];

      if (mock) {
        if (mock.error) {
          return {
            domain: target.domain,
            url: target.url.href,
            finalUrl: null,
            status: 'error',
            statusCode: null,
            error: mock.error,
            emails: [],
            roleEmails: [],
            namedEmails: [],
            socials: EMPTY_SOCIALS,
            contactPageUrls: [],
            pagesScanned: 0,
          };
        }
        const homeParsed = parseHtmlDocument(mock.html);
        const discovered = discoverKeySubpages(homeParsed, target.url.href);
        const docs = [{ url: target.url.href, parsed: homeParsed }];
        const contactUrls = new Set(discovered.contactUrls);
        if (args.includeContactPage && mock.contactHtml) {
          const cUrl = mock.contactUrl
            ? parseAndValidatePublicUrl(mock.contactUrl).href
            : discovered.contactUrls[0] ?? new URL('/contact', target.url.origin).href;
          contactUrls.add(cUrl);
          docs.push({ url: cUrl, parsed: parseHtmlDocument(mock.contactHtml) });
        }
        const emails = dedupeEmailList(
          docs.flatMap((d) => extractPublicEmails(d.parsed, d.url, target.domain)),
        );
        const socials = mergeSocialProfiles(
          docs.map((d) => extractSocialProfiles(d.parsed, d.url)),
        );
        return {
          domain: target.domain,
          url: target.url.href,
          finalUrl: target.url.href,
          status: 'ok',
          statusCode: mock.statusCode ?? 200,
          error: null,
          emails,
          roleEmails: emails.filter((e) => e.type === 'role_based').map((e) => e.email),
          namedEmails: emails.filter((e) => e.type === 'named').map((e) => e.email),
          socials,
          contactPageUrls: [...contactUrls],
          pagesScanned: docs.length,
        };
      }

      try {
        const homeRes = await fetchFn(target.url.href, {
          timeoutMs: args.timeoutMs,
          maxBytes: 1_500_000,
        });
        const homeParsed = parseHtmlDocument(homeRes.body);
        const finalOrigin = new URL(homeRes.finalUrl).origin;
        const discovered = discoverKeySubpages(homeParsed, homeRes.finalUrl);
        const docs = [{ url: homeRes.finalUrl, parsed: homeParsed }];
        const contactUrls = new Set(discovered.contactUrls);

        if (args.includeContactPage) {
          const nextContact = discovered.contactUrls[0];
          if (nextContact) {
            try {
              const validContact = parseAndValidatePublicUrl(nextContact);
              if (validContact.origin === finalOrigin) {
                const contactRes = await fetchFn(validContact.href, {
                  timeoutMs: Math.min(args.timeoutMs, 5000),
                  maxBytes: 1_000_000,
                });
                const ct = contactRes.headers['content-type'] ?? '';
                if (
                  contactRes.statusCode >= 200 &&
                  contactRes.statusCode < 400 &&
                  (!ct || /html|xml|text/i.test(ct))
                ) {
                  contactUrls.add(contactRes.finalUrl);
                  docs.push({
                    url: contactRes.finalUrl,
                    parsed: parseHtmlDocument(contactRes.body),
                  });
                }
              }
            } catch (err) {
              if (err instanceof InputError) throw err;
              // Non-fatal subpage fetch failure; keep homepage results.
            }
          }
        }

        const emails = dedupeEmailList(
          docs.flatMap((d) => extractPublicEmails(d.parsed, d.url, target.domain)),
        );
        const socials = mergeSocialProfiles(
          docs.map((d) => extractSocialProfiles(d.parsed, d.url)),
        );

        return {
          domain: target.domain,
          url: target.url.href,
          finalUrl: homeRes.finalUrl,
          status: 'ok',
          statusCode: homeRes.statusCode,
          error: null,
          emails,
          roleEmails: emails.filter((e) => e.type === 'role_based').map((e) => e.email),
          namedEmails: emails.filter((e) => e.type === 'named').map((e) => e.email),
          socials,
          contactPageUrls: [...contactUrls],
          pagesScanned: docs.length,
        };
      } catch (err) {
        if (err instanceof InputError) throw err;
        return {
          domain: target.domain,
          url: target.url.href,
          finalUrl: null,
          status: 'error',
          statusCode: null,
          error: err instanceof Error ? err.message : 'Fetch failed',
          emails: [],
          roleEmails: [],
          namedEmails: [],
          socials: EMPTY_SOCIALS,
          contactPageUrls: [],
          pagesScanned: 0,
        };
      }
    },
  );

  // Deduplicate global emails across the entire batch.
  const globalEmailsMap = new Map<string, ExtractedEmail & { sourceDomain: string }>();
  for (const r of results) {
    for (const e of r.emails) {
      if (!globalEmailsMap.has(e.email)) {
        globalEmailsMap.set(e.email, { ...e, sourceDomain: r.domain });
      }
    }
  }
  const allEmails = [...globalEmailsMap.values()];
  const roleBasedCount = allEmails.filter((e) => e.type === 'role_based').length;
  const namedCount = allEmails.filter((e) => e.type === 'named').length;
  const totalSocialProfiles = results.reduce((sum, r) => sum + r.socials.count, 0);
  const contactPagesFound = results.reduce((sum, r) => sum + r.contactPageUrls.length, 0);
  const domainsSucceeded = results.filter((r) => r.status === 'ok').length;
  const domainsFailed = results.length - domainsSucceeded;

  return {
    target: validatedTargets.map((t) => t.domain).join(', '),
    verdict: `${domainsSucceeded}/${results.length}_ok`,
    domainsRequested: args.domains.length,
    domainsProcessed: results.length,
    domainsSucceeded,
    domainsFailed,
    emails: allEmails,
    results,
    summary: {
      domainsProcessed: results.length,
      domainsSucceeded,
      domainsFailed,
      totalUniqueEmails: allEmails.length,
      roleBasedCount,
      namedCount,
      totalSocialProfiles,
      contactPagesFound,
    },
  };
}
