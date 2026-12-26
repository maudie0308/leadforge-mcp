import {
  discoverKeySubpages,
  extractPublicEmails,
  extractPublicPhones,
  extractSocialProfiles,
  mergeSocialProfiles,
  type ExtractedEmail,
  type ExtractedPhone,
} from '../extractors.js';
import { parseHtmlDocument, resolveHref, type ParsedHtml } from '../html.js';
import {
  parseAndValidatePublicUrl,
  safeFetch,
  type SafeFetchFn,
} from '../network.js';
import { InputError, type Args } from '../schemas.js';

interface FetchedPageInfo {
  url: string;
  finalUrl: string;
  statusCode: number;
  pageType: 'home' | 'contact' | 'about';
}

function pickCompanyName(parsed: ParsedHtml, domain: string): string {
  if (parsed.organization.name) return parsed.organization.name;
  if (parsed.openGraph['og:site_name']) return parsed.openGraph['og:site_name'];
  if (parsed.title) {
    const cleaned = parsed.title.split(/\s+[|\-–—·:]\s+/)[0]?.trim();
    if (cleaned && cleaned.length >= 2 && cleaned.length <= 80) return cleaned;
    return parsed.title.slice(0, 80);
  }
  const stem = domain.replace(/^www\./, '').split('.')[0] ?? domain;
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

function pickFavicon(parsed: ParsedHtml, baseUrl: string): string | null {
  const ranked = [...parsed.iconLinks].sort((a, b) => {
    const score = (rel: string) =>
      rel.includes('apple-touch-icon') ? 3 : rel === 'icon' ? 2 : rel.includes('icon') ? 1 : 0;
    return score(b.rel) - score(a.rel);
  });
  for (const icon of ranked) {
    const resolved = resolveHref(icon.href, baseUrl);
    if (resolved) return resolved;
  }
  try {
    return new URL('/favicon.ico', baseUrl).href;
  } catch {
    return null;
  }
}

function pickLogo(parsed: ParsedHtml, baseUrl: string): string | null {
  if (parsed.organization.logo) {
    const resolved = resolveHref(parsed.organization.logo, baseUrl);
    if (resolved) return resolved;
  }
  for (const img of parsed.images) {
    const hay = `${img.alt} ${img.className} ${img.id} ${img.src}`.toLowerCase();
    if (/\blogo\b/.test(hay) && !/data:image\/gif|spacer|pixel/.test(img.src.toLowerCase())) {
      const resolved = resolveHref(img.src, baseUrl);
      if (resolved) return resolved;
    }
  }
  if (parsed.openGraph['og:image']) {
    return resolveHref(parsed.openGraph['og:image'], baseUrl);
  }
  return null;
}

function buildSummary(params: {
  companyName: string;
  domain: string;
  description: string | null;
  headquarters: string | null;
  emailCount: number;
  phoneCount: number;
  socialCount: number;
  aboutSnippet: string | null;
}): string {
  const sentences: string[] = [];
  if (params.description) {
    const clean = params.description.replace(/\s+/g, ' ').trim();
    sentences.push(clean.endsWith('.') ? clean : `${clean}.`);
  } else if (params.aboutSnippet) {
    sentences.push(params.aboutSnippet);
  } else {
    sentences.push(`${params.companyName} (${params.domain}) is a public B2B organization.`);
  }
  if (params.headquarters) {
    sentences.push(`Headquarters: ${params.headquarters}.`);
  }
  sentences.push(
    `Discovered ${params.emailCount} public email(s), ${params.phoneCount} public phone(s), and ${params.socialCount} social profile(s).`,
  );
  return sentences.join(' ');
}

function dedupeEmails(list: ExtractedEmail[]): ExtractedEmail[] {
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

function dedupePhones(list: ExtractedPhone[]): ExtractedPhone[] {
  const map = new Map<string, ExtractedPhone>();
  const rank = { tel: 3, json_ld: 2, text: 1 };
  for (const item of list) {
    const prev = map.get(item.normalizedDigits);
    if (!prev || rank[item.source] > rank[prev.source]) {
      map.set(item.normalizedDigits, item);
    }
  }
  return [...map.values()];
}

export async function enrichCompanyDomain(
  args: Args<'enrich_company_domain'>,
  fetchFn: SafeFetchFn = safeFetch,
) {
  const isOffline = args.html !== undefined && !args.url;
  let targetUrl: URL;
  let finalUrl: string;
  let homeHtml: string;
  let homeStatus = 200;

  if (isOffline) {
    targetUrl = parseAndValidatePublicUrl(args.baseUrl ?? 'https://example.com/');
    finalUrl = targetUrl.href;
    homeHtml = args.html ?? '';
  } else {
    if (!args.url) throw new InputError('Provide either url or inline html');
    targetUrl = parseAndValidatePublicUrl(args.url);
    const homeRes = await fetchFn(targetUrl.href, {
      timeoutMs: args.timeoutMs,
      maxBytes: args.maxBytes,
    });
    finalUrl = homeRes.finalUrl;
    homeHtml = homeRes.body;
    homeStatus = homeRes.statusCode;
  }

  const finalParsedUrl = parseAndValidatePublicUrl(finalUrl);
  const domain = finalParsedUrl.hostname.toLowerCase().replace(/^www\./, '');
  const homeParsed = parseHtmlDocument(homeHtml);
  const pagesFetched: FetchedPageInfo[] = [
    { url: targetUrl.href, finalUrl, statusCode: homeStatus, pageType: 'home' },
  ];

  const discovered = discoverKeySubpages(homeParsed, finalUrl);
  const contactUrlCandidate = discovered.contactUrls[0] ?? new URL('/contact', finalParsedUrl.origin).href;
  const aboutUrlCandidate = discovered.aboutUrls[0] ?? new URL('/about', finalParsedUrl.origin).href;

  const subpageDocs: Array<{ pageType: 'contact' | 'about'; url: string; parsed: ParsedHtml }> = [];

  if (args.includeSubpages) {
    if (isOffline && args.subpages) {
      for (const [pathOrUrl, html] of Object.entries(args.subpages).slice(0, 2)) {
        const resolved = resolveHref(pathOrUrl, finalUrl) ?? finalUrl;
        const pageType: 'contact' | 'about' = /about|company|team/i.test(pathOrUrl) ? 'about' : 'contact';
        subpageDocs.push({ pageType, url: resolved, parsed: parseHtmlDocument(html) });
        pagesFetched.push({ url: resolved, finalUrl: resolved, statusCode: 200, pageType });
      }
    } else if (!isOffline) {
      const candidates: Array<{ pageType: 'contact' | 'about'; url: string }> = [];
      if (contactUrlCandidate !== finalUrl) {
        candidates.push({ pageType: 'contact', url: contactUrlCandidate });
      }
      if (aboutUrlCandidate !== finalUrl && aboutUrlCandidate !== contactUrlCandidate) {
        candidates.push({ pageType: 'about', url: aboutUrlCandidate });
      }

      const subTimeout = Math.max(1500, Math.min(args.timeoutMs, 6000));
      const subResults = await Promise.allSettled(
        candidates.map(async (c) => {
          const valid = parseAndValidatePublicUrl(c.url);
          if (valid.origin !== finalParsedUrl.origin) return null;
          const res = await fetchFn(valid.href, {
            timeoutMs: subTimeout,
            maxBytes: Math.min(args.maxBytes, 1_500_000),
          });
          const ct = res.headers['content-type'] ?? '';
          if (res.statusCode >= 200 && res.statusCode < 400 && (!ct || /html|xml|text/i.test(ct))) {
            return { ...c, res };
          }
          return null;
        }),
      );

      for (const outcome of subResults) {
        if (outcome.status === 'fulfilled' && outcome.value) {
          const { pageType, url, res } = outcome.value;
          pagesFetched.push({
            url,
            finalUrl: res.finalUrl,
            statusCode: res.statusCode,
            pageType,
          });
          subpageDocs.push({
            pageType,
            url: res.finalUrl,
            parsed: parseHtmlDocument(res.body),
          });
        }
      }
    }
  }

  const allDocs: Array<{ url: string; parsed: ParsedHtml }> = [
    { url: finalUrl, parsed: homeParsed },
    ...subpageDocs.map((s) => ({ url: s.url, parsed: s.parsed })),
  ];

  const emails = dedupeEmails(
    allDocs.flatMap((d) => extractPublicEmails(d.parsed, d.url, domain)),
  );
  const phones = dedupePhones(
    allDocs.flatMap((d) => extractPublicPhones(d.parsed, d.url)),
  );
  const socials = mergeSocialProfiles(
    allDocs.map((d) => extractSocialProfiles(d.parsed, d.url)),
  );

  // Merge organization JSON-LD fields across home & subpages.
  const org = { ...homeParsed.organization };
  const schemaTypesSet = new Set(homeParsed.jsonLdTypes);
  for (const sub of subpageDocs) {
    for (const t of sub.parsed.jsonLdTypes) schemaTypesSet.add(t);
    org.name ??= sub.parsed.organization.name;
    org.legalName ??= sub.parsed.organization.legalName;
    org.description ??= sub.parsed.organization.description;
    org.logo ??= sub.parsed.organization.logo;
    org.headquarters ??= sub.parsed.organization.headquarters;
    org.foundingDate ??= sub.parsed.organization.foundingDate;
    org.employeeRange ??= sub.parsed.organization.employeeRange;
  }

  const companyName = pickCompanyName({ ...homeParsed, organization: org }, domain);
  const description =
    org.description ??
    homeParsed.metaDescription ??
    homeParsed.openGraph['og:description'] ??
    homeParsed.twitter['twitter:description'] ??
    null;

  const aboutDoc = subpageDocs.find((s) => s.pageType === 'about');
  const aboutSnippet = aboutDoc?.parsed.metaDescription ?? null;
  const logoUrl = pickLogo({ ...homeParsed, organization: org }, finalUrl);
  const faviconUrl = pickFavicon(homeParsed, finalUrl);

  const summary = buildSummary({
    companyName,
    domain,
    description,
    headquarters: org.headquarters,
    emailCount: emails.length,
    phoneCount: phones.length,
    socialCount: socials.count,
    aboutSnippet,
  });

  const fetchedContact = pagesFetched.find((p) => p.pageType === 'contact');
  const fetchedAbout = pagesFetched.find((p) => p.pageType === 'about');

  return {
    target: domain,
    url: targetUrl.href,
    finalUrl,
    mode: isOffline ? ('offline' as const) : ('live' as const),
    verdict: emails.length > 0 || socials.count > 0 ? 'enriched' : 'minimal',
    company: {
      name: companyName,
      legalName: org.legalName,
      domain,
      description,
      summary,
      logoUrl,
      faviconUrl,
      headquarters: org.headquarters,
      foundingDate: org.foundingDate,
      employeeRange: org.employeeRange,
      schemaTypes: [...schemaTypesSet],
    },
    contacts: {
      emails,
      roleEmails: emails.filter((e) => e.type === 'role_based').map((e) => e.email),
      namedEmails: emails.filter((e) => e.type === 'named').map((e) => e.email),
      phones,
      contactPageUrl: discovered.contactUrls[0] ?? fetchedContact?.finalUrl ?? null,
      aboutPageUrl: discovered.aboutUrls[0] ?? fetchedAbout?.finalUrl ?? null,
    },
    socials,
    meta: {
      title: homeParsed.title,
      metaDescription: homeParsed.metaDescription,
      canonical: homeParsed.canonical ? resolveHref(homeParsed.canonical, finalUrl) : null,
      lang: homeParsed.lang,
      ogImage: homeParsed.openGraph['og:image']
        ? resolveHref(homeParsed.openGraph['og:image'], finalUrl)
        : null,
    },
    pagesFetched,
    summary: {
      companyName,
      emailsFound: emails.length,
      phonesFound: phones.length,
      socialsFound: socials.count,
      pagesScanned: pagesFetched.length,
    },
  };
}
