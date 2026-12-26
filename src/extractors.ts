import { resolveHref, type ParsedHtml } from './html.js';

export type EmailRoleCategory =
  | 'general'
  | 'sales'
  | 'support'
  | 'press'
  | 'careers'
  | 'legal_security'
  | 'finance'
  | 'partnerships'
  | 'technical'
  | 'noreply';

export interface ExtractedEmail {
  email: string;
  localPart: string;
  domain: string;
  type: 'role_based' | 'named';
  roleCategory: EmailRoleCategory | null;
  source: 'mailto' | 'json_ld' | 'text';
  isOnDomain: boolean;
  foundOnUrl: string;
}

export interface ExtractedPhone {
  phone: string;
  normalizedDigits: string;
  source: 'tel' | 'json_ld' | 'text';
  foundOnUrl: string;
}

export type SocialPlatform = 'linkedin' | 'x' | 'github' | 'youtube' | 'instagram' | 'facebook';

export interface SocialProfiles {
  linkedin: string[];
  x: string[];
  github: string[];
  youtube: string[];
  instagram: string[];
  facebook: string[];
  count: number;
}

const ROLE_CATEGORY_MAP: Record<string, EmailRoleCategory> = {
  // General / Company
  info: 'general',
  hello: 'general',
  hi: 'general',
  hey: 'general',
  contact: 'general',
  contactus: 'general',
  office: 'general',
  team: 'general',
  general: 'general',
  enquiries: 'general',
  inquiries: 'general',
  inquiry: 'general',
  enquiry: 'general',
  mail: 'general',
  admin: 'general',
  administration: 'general',
  feedback: 'general',
  community: 'general',
  events: 'general',
  newsletter: 'general',
  founders: 'general',
  founder: 'general',
  // Sales / Revenue
  sales: 'sales',
  enterprise: 'sales',
  demo: 'sales',
  demos: 'sales',
  bookings: 'sales',
  booking: 'sales',
  business: 'sales',
  growth: 'sales',
  marketing: 'sales',
  revenue: 'sales',
  solutions: 'sales',
  commercial: 'sales',
  quotes: 'sales',
  orders: 'sales',
  // Support / Customer Success
  support: 'support',
  help: 'support',
  helpdesk: 'support',
  service: 'support',
  services: 'support',
  customerservice: 'support',
  customercare: 'support',
  care: 'support',
  cs: 'support',
  success: 'support',
  customersuccess: 'support',
  onboarding: 'support',
  concierge: 'support',
  // Press / Media / IR
  press: 'press',
  media: 'press',
  pr: 'press',
  comms: 'press',
  communications: 'press',
  news: 'press',
  investors: 'press',
  investor: 'press',
  ir: 'press',
  // Careers / HR
  careers: 'careers',
  career: 'careers',
  jobs: 'careers',
  hiring: 'careers',
  hr: 'careers',
  people: 'careers',
  talent: 'careers',
  recruiting: 'careers',
  recruitment: 'careers',
  // Legal / Privacy / Security
  legal: 'legal_security',
  privacy: 'legal_security',
  security: 'legal_security',
  infosec: 'legal_security',
  abuse: 'legal_security',
  compliance: 'legal_security',
  dpo: 'legal_security',
  gdpr: 'legal_security',
  trust: 'legal_security',
  dmca: 'legal_security',
  copyright: 'legal_security',
  // Finance / Billing
  billing: 'finance',
  accounts: 'finance',
  accounting: 'finance',
  finance: 'finance',
  invoices: 'finance',
  invoicing: 'finance',
  ap: 'finance',
  ar: 'finance',
  payments: 'finance',
  // Partnerships / BD
  partners: 'partnerships',
  partner: 'partnerships',
  partnerships: 'partnerships',
  bizdev: 'partnerships',
  bd: 'partnerships',
  alliances: 'partnerships',
  affiliates: 'partnerships',
  channel: 'partnerships',
  // Technical / Dev
  api: 'technical',
  dev: 'technical',
  devs: 'technical',
  developers: 'technical',
  engineering: 'technical',
  ops: 'technical',
  devops: 'technical',
  it: 'technical',
  tech: 'technical',
  webmaster: 'technical',
  postmaster: 'technical',
  hostmaster: 'technical',
  sysadmin: 'technical',
  // No-reply
  noreply: 'noreply',
  donotreply: 'noreply',
  notifications: 'noreply',
  alerts: 'noreply',
  mailer: 'noreply',
};

const ASSET_EXTENSION_REGEX = /\.(png|jpe?g|gif|svg|webp|ico|avif|bmp|css|js|mjs|cjs|woff2?|ttf|eot|mp4|webm|pdf|zip)$/i;
const PLACEHOLDER_EMAILS = new Set([
  'example@example.com',
  'user@example.com',
  'name@example.com',
  'email@example.com',
  'test@test.com',
  'your@email.com',
  'you@example.com',
  'yourname@example.com',
  'name@domain.com',
  'email@domain.com',
  'name@company.com',
  'john@doe.com',
  'jane@doe.com',
]);

const EMAIL_TEXT_REGEX = /\b[a-zA-Z0-9._%+-]{1,64}@[a-zA-Z0-9.-]{1,253}\.[a-zA-Z]{2,24}\b/g;
const OBFUSCATED_EMAIL_REGEX =
  /\b([a-zA-Z0-9._%+-]{1,40})\s*(?:\[at\]|\(at\))\s*([a-zA-Z0-9.-]{1,100})\s*(?:\[dot\]|\(dot\))\s*([a-zA-Z]{2,15})\b/gi;

export function classifyEmailLocalPart(localPart: string): {
  type: 'role_based' | 'named';
  roleCategory: EmailRoleCategory | null;
} {
  const normalized = localPart.toLowerCase().split('+')[0];
  const compact = normalized.replace(/[._-]/g, '');
  if (ROLE_CATEGORY_MAP[normalized]) {
    return { type: 'role_based', roleCategory: ROLE_CATEGORY_MAP[normalized] };
  }
  if (ROLE_CATEGORY_MAP[compact]) {
    return { type: 'role_based', roleCategory: ROLE_CATEGORY_MAP[compact] };
  }
  // Common prefix patterns like sales-us@, support-eu@, no-reply-billing@
  const firstSegment = normalized.split(/[._-]/)[0];
  if (
    firstSegment &&
    ROLE_CATEGORY_MAP[firstSegment] &&
    ['sales', 'support', 'billing', 'press', 'careers', 'jobs', 'security', 'privacy', 'legal', 'partners', 'noreply'].includes(
      firstSegment,
    )
  ) {
    return { type: 'role_based', roleCategory: ROLE_CATEGORY_MAP[firstSegment] };
  }
  return { type: 'named', roleCategory: null };
}

export function getRegistrableDomain(hostname: string): string {
  const host = hostname.toLowerCase().replace(/^www\./, '').replace(/\.+$/, '');
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return host;
  const twoPartTlds = new Set(['co.uk', 'org.uk', 'ac.uk', 'com.au', 'net.au', 'co.jp', 'co.nz', 'com.br', 'com.sg', 'co.in']);
  const lastTwo = parts.slice(-2).join('.');
  if (twoPartTlds.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

function isValidExtractedEmail(email: string): boolean {
  if (!email || email.length > 254) return false;
  if (PLACEHOLDER_EMAILS.has(email)) return false;
  if (ASSET_EXTENSION_REGEX.test(email)) return false;
  const parts = email.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || local.length > 64 || !domain || domain.length > 253) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) return false;
  // Filter Sentry / Wix / tracking hashes (32+ hex chars local part on sentry/wix domains).
  if (/^[0-9a-f]{24,}$/i.test(local) && /(sentry|wixpress|ingest)/i.test(domain)) return false;
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(domain);
}

export function extractPublicEmails(
  parsed: ParsedHtml,
  pageUrl: string,
  targetHost: string,
): ExtractedEmail[] {
  const byEmail = new Map<string, ExtractedEmail>();
  const targetRoot = getRegistrableDomain(targetHost);
  const priority: Record<ExtractedEmail['source'], number> = { mailto: 3, json_ld: 2, text: 1 };

  function add(raw: string, source: ExtractedEmail['source']): void {
    let cleaned = raw.trim().replace(/^mailto:/i, '').split('?')[0].trim();
    try {
      cleaned = decodeURIComponent(cleaned);
    } catch {
      // Keep original if malformed percent-encoding.
    }
    cleaned = cleaned.replace(/^[\s<("'`]+|[\s>)"'`,.;:!?]+$/g, '').toLowerCase();
    if (!isValidExtractedEmail(cleaned)) return;

    const existing = byEmail.get(cleaned);
    if (existing && priority[existing.source] >= priority[source]) return;

    const [localPart, domain] = cleaned.split('@');
    const classification = classifyEmailLocalPart(localPart);
    const emailRoot = getRegistrableDomain(domain);

    byEmail.set(cleaned, {
      email: cleaned,
      localPart,
      domain,
      type: classification.type,
      roleCategory: classification.roleCategory,
      source,
      isOnDomain: emailRoot === targetRoot,
      foundOnUrl: pageUrl,
    });
  }

  for (const anchor of parsed.anchors) {
    if (anchor.href.toLowerCase().startsWith('mailto:')) {
      for (const piece of anchor.href.slice(7).split('?')[0].split(',')) {
        add(piece, 'mailto');
      }
    }
  }

  for (const e of parsed.organization.emails) {
    add(e, 'json_ld');
  }

  const textMatches = parsed.visibleText.match(EMAIL_TEXT_REGEX) ?? [];
  for (const m of textMatches) add(m, 'text');

  for (const match of parsed.visibleText.matchAll(OBFUSCATED_EMAIL_REGEX)) {
    add(`${match[1]}@${match[2]}.${match[3]}`, 'text');
  }

  return [...byEmail.values()].sort((a, b) => {
    if (a.isOnDomain !== b.isOnDomain) return a.isOnDomain ? -1 : 1;
    if (a.type !== b.type) return a.type === 'role_based' ? -1 : 1;
    return a.email.localeCompare(b.email);
  });
}

const TEXT_PHONE_REGEX =
  /(?:\+\d{1,3}[\s.-]?(?:\(\d{1,4}\)[\s.-]?)?\d{2,4}[\s.-]?\d{2,4}[\s.-]?\d{2,5}|\(\d{3}\)[\s.-]?\d{3}[\s.-]?\d{4})/g;

function normalizePhoneCandidate(raw: string): { display: string; digits: string } | null {
  const display = raw.replace(/^tel:/i, '').split(/[;?]/)[0].trim();
  const digits = display.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  // Reject obvious dates like 2024-01-15 or 2025-2026 or repeated single digits.
  if (/^(?:19|20)\d{2}[-./]\d{2}[-./]\d{2}$/.test(display)) return null;
  if (/^(\d)\1{6,}$/.test(digits)) return null;
  return { display, digits };
}

export function extractPublicPhones(parsed: ParsedHtml, pageUrl: string): ExtractedPhone[] {
  const byDigits = new Map<string, ExtractedPhone>();
  const priority: Record<ExtractedPhone['source'], number> = { tel: 3, json_ld: 2, text: 1 };

  function add(raw: string, source: ExtractedPhone['source']): void {
    const normalized = normalizePhoneCandidate(raw);
    if (!normalized) return;
    const existing = byDigits.get(normalized.digits);
    if (existing && priority[existing.source] >= priority[source]) return;
    byDigits.set(normalized.digits, {
      phone: normalized.display,
      normalizedDigits: normalized.digits,
      source,
      foundOnUrl: pageUrl,
    });
  }

  for (const anchor of parsed.anchors) {
    if (anchor.href.toLowerCase().startsWith('tel:')) {
      add(anchor.href, 'tel');
    }
  }
  for (const p of parsed.organization.phones) {
    add(p, 'json_ld');
  }
  const matches = parsed.visibleText.match(TEXT_PHONE_REGEX) ?? [];
  for (const m of matches) add(m, 'text');

  return [...byDigits.values()];
}

function classifySocialUrl(rawHref: string, baseUrl: string | null): {
  platform: SocialPlatform;
  normalizedUrl: string;
} | null {
  const resolved = resolveHref(rawHref, baseUrl);
  if (!resolved) return null;
  let u: URL;
  try {
    u = new URL(resolved);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;

  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  const path = u.pathname.replace(/\/+$/, '');
  const segments = path.split('/').filter(Boolean);
  if (!segments.length) return null;
  const first = segments[0].toLowerCase();

  if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) {
    if (['company', 'in', 'school', 'showcase'].includes(first) && segments[1]) {
      return {
        platform: 'linkedin',
        normalizedUrl: `https://www.linkedin.com/${first}/${segments[1]}`,
      };
    }
    return null;
  }

  if (host === 'x.com' || host === 'twitter.com') {
    const ignored = new Set(['intent', 'share', 'home', 'search', 'hashtag', 'i', 'explore', 'login', 'signup', 'tos', 'privacy', 'status']);
    if (ignored.has(first) || segments.includes('status')) return null;
    if (/^[a-zA-Z0-9_]{1,30}$/.test(segments[0])) {
      return {
        platform: 'x',
        normalizedUrl: `https://x.com/${segments[0]}`,
      };
    }
    return null;
  }

  if (host === 'github.com') {
    const ignored = new Set([
      'features',
      'pricing',
      'login',
      'signup',
      'join',
      'sponsors',
      'marketplace',
      'topics',
      'explore',
      'about',
      'security',
      'enterprise',
      'site',
      'orgs',
      'apps',
    ]);
    if (ignored.has(first)) return null;
    const handle = segments[0];
    if (/^[a-zA-Z0-9-]{1,39}$/.test(handle)) {
      return {
        platform: 'github',
        normalizedUrl: `https://github.com/${handle}`,
      };
    }
    return null;
  }

  if (host === 'youtube.com' || host === 'youtu.be') {
    if (host === 'youtu.be') return null;
    if (first.startsWith('@') && first.length > 1) {
      return { platform: 'youtube', normalizedUrl: `https://www.youtube.com/${segments[0]}` };
    }
    if (['channel', 'c', 'user'].includes(first) && segments[1]) {
      return {
        platform: 'youtube',
        normalizedUrl: `https://www.youtube.com/${first}/${segments[1]}`,
      };
    }
    return null;
  }

  if (host === 'instagram.com') {
    const ignored = new Set(['p', 'reel', 'reels', 'explore', 'accounts', 'stories', 'tv', 'direct', 'about']);
    if (ignored.has(first)) return null;
    if (/^[a-zA-Z0-9._]{1,30}$/.test(segments[0])) {
      return {
        platform: 'instagram',
        normalizedUrl: `https://www.instagram.com/${segments[0]}`,
      };
    }
    return null;
  }

  if (host === 'facebook.com' || host === 'fb.com') {
    const ignored = new Set([
      'sharer',
      'sharer.php',
      'share.php',
      'dialog',
      'tr',
      'plugins',
      'login',
      'privacy',
      'policies',
      'help',
      'watch',
      'reel',
      'events',
    ]);
    if (ignored.has(first)) return null;
    if (first === 'pages' && segments[1]) {
      return {
        platform: 'facebook',
        normalizedUrl: `https://www.facebook.com/pages/${segments[1]}`,
      };
    }
    if (/^[a-zA-Z0-9.-]{2,64}$/.test(segments[0])) {
      return {
        platform: 'facebook',
        normalizedUrl: `https://www.facebook.com/${segments[0]}`,
      };
    }
    return null;
  }

  return null;
}

export function extractSocialProfiles(parsed: ParsedHtml, baseUrl: string | null): SocialProfiles {
  const buckets: Record<SocialPlatform, Map<string, string>> = {
    linkedin: new Map(),
    x: new Map(),
    github: new Map(),
    youtube: new Map(),
    instagram: new Map(),
    facebook: new Map(),
  };

  function addHref(href: string): void {
    const hit = classifySocialUrl(href, baseUrl);
    if (!hit) return;
    const key = hit.normalizedUrl.toLowerCase();
    if (!buckets[hit.platform].has(key)) {
      buckets[hit.platform].set(key, hit.normalizedUrl);
    }
  }

  for (const s of parsed.organization.sameAs) addHref(s);
  for (const a of parsed.anchors) addHref(a.href);

  // Also check twitter:site meta tag (e.g. "@acmecloud") if no X URL found yet.
  const twitterSite = parsed.twitter['twitter:site']?.trim();
  if (twitterSite && /^@[a-zA-Z0-9_]{1,30}$/.test(twitterSite) && buckets.x.size === 0) {
    addHref(`https://x.com/${twitterSite.slice(1)}`);
  }

  const linkedin = [...buckets.linkedin.values()];
  const x = [...buckets.x.values()];
  const github = [...buckets.github.values()];
  const youtube = [...buckets.youtube.values()];
  const instagram = [...buckets.instagram.values()];
  const facebook = [...buckets.facebook.values()];

  return {
    linkedin,
    x,
    github,
    youtube,
    instagram,
    facebook,
    count: linkedin.length + x.length + github.length + youtube.length + instagram.length + facebook.length,
  };
}

export function mergeSocialProfiles(lists: SocialProfiles[]): SocialProfiles {
  const platforms: SocialPlatform[] = ['linkedin', 'x', 'github', 'youtube', 'instagram', 'facebook'];
  const merged = {
    linkedin: [] as string[],
    x: [] as string[],
    github: [] as string[],
    youtube: [] as string[],
    instagram: [] as string[],
    facebook: [] as string[],
    count: 0,
  };
  for (const p of platforms) {
    const seen = new Map<string, string>();
    for (const item of lists) {
      for (const url of item[p]) {
        const key = url.toLowerCase();
        if (!seen.has(key)) seen.set(key, url);
      }
    }
    merged[p] = [...seen.values()];
    merged.count += merged[p].length;
  }
  return merged;
}

export function discoverKeySubpages(
  parsed: ParsedHtml,
  baseUrl: string,
): { contactUrls: string[]; aboutUrls: string[] } {
  let originUrl: URL;
  try {
    originUrl = new URL(baseUrl);
  } catch {
    return { contactUrls: [], aboutUrls: [] };
  }

  const contactSet = new Set<string>();
  const aboutSet = new Set<string>();
  const currentNorm = `${originUrl.origin}${originUrl.pathname.replace(/\/+$/, '') || '/'}`;

  for (const anchor of parsed.anchors) {
    const abs = resolveHref(anchor.href, baseUrl);
    if (!abs) continue;
    let u: URL;
    try {
      u = new URL(abs);
    } catch {
      continue;
    }
    if (u.origin !== originUrl.origin) continue;
    u.hash = '';
    const norm = `${u.origin}${u.pathname.replace(/\/+$/, '') || '/'}`;
    if (norm === currentNorm) continue;

    const pathLower = u.pathname.toLowerCase();
    const textLower = `${anchor.text} ${anchor.ariaLabel}`.toLowerCase();

    if (
      /\/(contact|contact-us|contactus|get-in-touch|reach-us|sales|talk-to-sales)(\/|$)/.test(pathLower) ||
      /\b(contact us|contact sales|get in touch|contact)\b/.test(textLower)
    ) {
      contactSet.add(u.href);
    } else if (
      /\/(about|about-us|aboutus|company|who-we-are|our-story|team)(\/|$)/.test(pathLower) ||
      /\b(about us|about company|our company|about)\b/.test(textLower)
    ) {
      aboutSet.add(u.href);
    }
  }

  return {
    contactUrls: [...contactSet],
    aboutUrls: [...aboutSet],
  };
}
