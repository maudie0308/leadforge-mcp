import { parse } from 'parse5';

export interface HtmlHeading {
  level: number;
  text: string;
}

export interface HtmlAnchor {
  href: string;
  text: string;
  rel: string;
  ariaLabel: string;
}

export interface HtmlIconLink {
  rel: string;
  href: string;
  sizes: string;
}

export interface HtmlImage {
  src: string;
  alt: string;
  className: string;
  id: string;
}

export interface JsonLdOrganization {
  name: string | null;
  legalName: string | null;
  description: string | null;
  url: string | null;
  logo: string | null;
  emails: string[];
  phones: string[];
  sameAs: string[];
  headquarters: string | null;
  foundingDate: string | null;
  employeeRange: string | null;
}

export interface ParsedHtml {
  lang: string | null;
  baseHref: string | null;
  title: string | null;
  metaDescription: string | null;
  metaGenerator: string[];
  canonical: string | null;
  metaTags: Record<string, string[]>;
  openGraph: Record<string, string>;
  twitter: Record<string, string>;
  iconLinks: HtmlIconLink[];
  stylesheets: string[];
  scriptSrcs: string[];
  inlineScripts: string[];
  iframes: string[];
  formActions: string[];
  images: HtmlImage[];
  anchors: HtmlAnchor[];
  headings: HtmlHeading[];
  jsonLdRaw: string[];
  jsonLdTypes: string[];
  organization: JsonLdOrganization;
  visibleText: string;
  wordCount: number;
}

interface AstAttr {
  name: string;
  value: string;
}

interface AstNode {
  nodeName: string;
  tagName?: string;
  attrs?: AstAttr[];
  value?: string;
  childNodes?: AstNode[];
}

const SKIP_TEXT_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg', 'head']);
const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const ORG_TYPES = new Set([
  'organization',
  'corporation',
  'localbusiness',
  'company',
  'fundingscheme',
  'ngo',
  'educationalorganization',
  'governmentorganization',
  'medicalorganization',
  'newsmediaorganization',
  'onlinestore',
  'onlinebusiness',
  'professionalservice',
  'financialservice',
  'softwareapplication',
]);

function getAttr(node: AstNode, attrName: string): string | undefined {
  return node.attrs?.find((a) => a.name.toLowerCase() === attrName)?.value;
}

function cleanWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function extractText(node: AstNode, skipInvisible = true): string {
  if (node.nodeName === '#text') return node.value ?? '';
  const tag = node.tagName?.toLowerCase();
  if (skipInvisible && tag && SKIP_TEXT_TAGS.has(tag)) return '';
  if (!node.childNodes?.length) return '';
  const parts: string[] = [];
  for (const child of node.childNodes) {
    const t = extractText(child, skipInvisible);
    if (t) parts.push(t);
  }
  return parts.join(' ');
}

function asString(value: unknown): string | null {
  if (typeof value === 'string') {
    const t = cleanWhitespace(value);
    return t || null;
  }
  return null;
}

function asStringArray(value: unknown): string[] {
  if (typeof value === 'string') {
    const s = asString(value);
    return s ? [s] : [];
  }
  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const item of value) {
      const s = asString(item);
      if (s) out.push(s);
    }
    return out;
  }
  return [];
}

function extractLogoUrl(logo: unknown): string | null {
  if (typeof logo === 'string') return asString(logo);
  if (logo && typeof logo === 'object') {
    const obj = logo as Record<string, unknown>;
    return asString(obj.url) ?? asString(obj.contentUrl) ?? null;
  }
  return null;
}

function extractAddress(address: unknown): string | null {
  if (typeof address === 'string') return asString(address);
  if (Array.isArray(address)) {
    for (const item of address) {
      const res = extractAddress(item);
      if (res) return res;
    }
    return null;
  }
  if (address && typeof address === 'object') {
    const obj = address as Record<string, unknown>;
    const parts = [
      asString(obj.streetAddress),
      asString(obj.addressLocality),
      asString(obj.addressRegion),
      asString(obj.postalCode),
      asString(obj.addressCountry),
    ].filter((x): x is string => Boolean(x));
    return parts.length ? parts.join(', ') : null;
  }
  return null;
}

function extractEmployeeRange(val: unknown): string | null {
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  if (typeof val === 'string') return asString(val);
  if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (obj.minValue !== undefined && obj.maxValue !== undefined) {
      return `${obj.minValue}-${obj.maxValue}`;
    }
    if (obj.value !== undefined) return String(obj.value);
  }
  return null;
}

function collectJsonLdEntities(rawBlocks: string[]): {
  types: string[];
  organization: JsonLdOrganization;
} {
  const typesSet = new Set<string>();
  const org: JsonLdOrganization = {
    name: null,
    legalName: null,
    description: null,
    url: null,
    logo: null,
    emails: [],
    phones: [],
    sameAs: [],
    headquarters: null,
    foundingDate: null,
    employeeRange: null,
  };

  const nodes: Record<string, unknown>[] = [];
  function flatten(value: unknown): void {
    if (!value) return;
    if (Array.isArray(value)) {
      for (const item of value) flatten(item);
      return;
    }
    if (typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      nodes.push(obj);
      if (Array.isArray(obj['@graph'])) flatten(obj['@graph']);
    }
  }

  for (const raw of rawBlocks) {
    try {
      flatten(JSON.parse(raw));
    } catch {
      // Ignore malformed third-party JSON-LD blocks.
    }
  }

  const emailsSet = new Set<string>();
  const phonesSet = new Set<string>();
  const sameAsSet = new Set<string>();

  for (const node of nodes) {
    const rawType = node['@type'];
    const nodeTypes = Array.isArray(rawType)
      ? rawType.filter((t): t is string => typeof t === 'string')
      : typeof rawType === 'string'
        ? [rawType]
        : [];
    for (const t of nodeTypes) typesSet.add(t);

    const isOrg = nodeTypes.some((t) => ORG_TYPES.has(t.toLowerCase()));
    const isWebSite = nodeTypes.some((t) => t.toLowerCase() === 'website');

    // Always harvest contactPoint & email/telephone from any org-like node.
    if (isOrg || isWebSite) {
      if (!org.name && isOrg) org.name = asString(node.name);
      if (!org.legalName && isOrg) org.legalName = asString(node.legalName);
      if (!org.description && isOrg) org.description = asString(node.description);
      if (!org.url && isOrg) org.url = asString(node.url);
      if (!org.logo && isOrg) org.logo = extractLogoUrl(node.logo) ?? extractLogoUrl(node.image);
      if (!org.headquarters && isOrg) {
        org.headquarters = extractAddress(node.address) ?? extractAddress(node.location);
      }
      if (!org.foundingDate && isOrg) org.foundingDate = asString(node.foundingDate);
      if (!org.employeeRange && isOrg) {
        org.employeeRange = extractEmployeeRange(node.numberOfEmployees);
      }

      for (const e of asStringArray(node.email)) emailsSet.add(e.replace(/^mailto:/i, '').trim());
      for (const p of asStringArray(node.telephone)) phonesSet.add(p.replace(/^tel:/i, '').trim());
      for (const s of asStringArray(node.sameAs)) sameAsSet.add(s);

      const contactPoints = Array.isArray(node.contactPoint)
        ? node.contactPoint
        : node.contactPoint
          ? [node.contactPoint]
          : [];
      for (const cp of contactPoints) {
        if (cp && typeof cp === 'object') {
          const cpObj = cp as Record<string, unknown>;
          for (const e of asStringArray(cpObj.email)) {
            emailsSet.add(e.replace(/^mailto:/i, '').trim());
          }
          for (const p of asStringArray(cpObj.telephone)) {
            phonesSet.add(p.replace(/^tel:/i, '').trim());
          }
        }
      }
    }
  }

  org.emails = [...emailsSet];
  org.phones = [...phonesSet];
  org.sameAs = [...sameAsSet];

  return { types: [...typesSet], organization: org };
}

export function resolveHref(href: string, baseUrl: string | null): string | null {
  const trimmed = href.trim();
  if (!trimmed) return null;
  try {
    return baseUrl ? new URL(trimmed, baseUrl).href : new URL(trimmed).href;
  } catch {
    return null;
  }
}

export function parseHtmlDocument(html: string): ParsedHtml {
  const doc = parse(html) as unknown as AstNode;

  let lang: string | null = null;
  let baseHref: string | null = null;
  let title: string | null = null;
  let metaDescription: string | null = null;
  let canonical: string | null = null;
  const metaGenerator: string[] = [];
  const metaTags: Record<string, string[]> = {};
  const openGraph: Record<string, string> = {};
  const twitter: Record<string, string> = {};
  const iconLinks: HtmlIconLink[] = [];
  const stylesheets: string[] = [];
  const scriptSrcs: string[] = [];
  const inlineScripts: string[] = [];
  const iframes: string[] = [];
  const formActions: string[] = [];
  const images: HtmlImage[] = [];
  const anchors: HtmlAnchor[] = [];
  const headings: HtmlHeading[] = [];
  const jsonLdRaw: string[] = [];
  const visibleParts: string[] = [];

  let inlineScriptChars = 0;
  const MAX_INLINE_SCRIPT_CHARS = 180_000;

  function addMeta(key: string, content: string): void {
    if (!metaTags[key]) metaTags[key] = [];
    if (!metaTags[key].includes(content)) metaTags[key].push(content);
  }

  function walk(node: AstNode, insideSkipped: boolean): void {
    if (node.nodeName === '#text') {
      if (!insideSkipped && node.value) {
        visibleParts.push(node.value);
      }
      return;
    }

    const tag = node.tagName?.toLowerCase();
    if (tag) {
      if (tag === 'html' && !lang) {
        const l = getAttr(node, 'lang')?.trim();
        if (l) lang = l;
      } else if (tag === 'base' && !baseHref) {
        const href = getAttr(node, 'href')?.trim();
        if (href) baseHref = href;
      } else if (tag === 'title' && title === null) {
        const t = cleanWhitespace(extractText(node, false));
        if (t) title = t;
      } else if (tag === 'meta') {
        const name = getAttr(node, 'name')?.trim().toLowerCase();
        const prop = getAttr(node, 'property')?.trim().toLowerCase();
        const content = getAttr(node, 'content')?.trim();
        if (content) {
          if (name) addMeta(name, content);
          if (prop) addMeta(prop, content);
          if (name === 'description' && metaDescription === null) metaDescription = content;
          if (name === 'generator') metaGenerator.push(content);
          if (prop?.startsWith('og:')) openGraph[prop] = content;
          if (name?.startsWith('og:') && !openGraph[name]) openGraph[name] = content;
          if (name?.startsWith('twitter:')) twitter[name] = content;
          if (prop?.startsWith('twitter:') && !twitter[prop]) twitter[prop] = content;
        }
      } else if (tag === 'link') {
        const rel = getAttr(node, 'rel')?.trim().toLowerCase() ?? '';
        const href = getAttr(node, 'href')?.trim();
        if (href) {
          const relTokens = rel.split(/\s+/);
          if (relTokens.includes('canonical') && !canonical) {
            canonical = href;
          }
          if (
            relTokens.includes('icon') ||
            relTokens.includes('apple-touch-icon') ||
            relTokens.includes('apple-touch-icon-precomposed') ||
            relTokens.includes('mask-icon') ||
            rel === 'shortcut icon'
          ) {
            iconLinks.push({ rel, href, sizes: getAttr(node, 'sizes')?.trim() ?? '' });
          }
          if (relTokens.includes('stylesheet')) {
            stylesheets.push(href);
          }
        }
      } else if (tag === 'script') {
        const type = getAttr(node, 'type')?.trim().toLowerCase() ?? '';
        const src = getAttr(node, 'src')?.trim();
        if (type.startsWith('application/ld+json')) {
          const raw = extractText(node, false).trim();
          if (raw) jsonLdRaw.push(raw);
        } else if (src) {
          scriptSrcs.push(src);
        } else if (inlineScriptChars < MAX_INLINE_SCRIPT_CHARS) {
          const raw = extractText(node, false).trim();
          if (raw) {
            const slice = raw.slice(0, Math.min(20_000, MAX_INLINE_SCRIPT_CHARS - inlineScriptChars));
            inlineScriptChars += slice.length;
            inlineScripts.push(slice);
          }
        }
      } else if (tag === 'iframe') {
        const src = getAttr(node, 'src')?.trim() || getAttr(node, 'data-src')?.trim();
        if (src) iframes.push(src);
      } else if (tag === 'form') {
        const action = getAttr(node, 'action')?.trim() ?? '';
        formActions.push(action);
      } else if (tag === 'img') {
        const src = getAttr(node, 'src')?.trim() || getAttr(node, 'data-src')?.trim();
        if (src && images.length < 200) {
          images.push({
            src,
            alt: getAttr(node, 'alt')?.trim() ?? '',
            className: getAttr(node, 'class')?.trim() ?? '',
            id: getAttr(node, 'id')?.trim() ?? '',
          });
        }
      } else if (tag === 'a') {
        const href = getAttr(node, 'href')?.trim();
        if (href) {
          anchors.push({
            href,
            text: cleanWhitespace(extractText(node, true)).slice(0, 180),
            rel: getAttr(node, 'rel')?.trim().toLowerCase() ?? '',
            ariaLabel: getAttr(node, 'aria-label')?.trim() ?? '',
          });
        }
      }

      if (HEADING_TAGS.has(tag)) {
        const headingText = cleanWhitespace(extractText(node, true));
        if (headingText) {
          headings.push({ level: Number(tag.slice(1)), text: headingText.slice(0, 200) });
        }
      }
    }

    const nextSkipped = insideSkipped || (tag !== undefined && SKIP_TEXT_TAGS.has(tag));
    if (node.childNodes) {
      for (const child of node.childNodes) {
        walk(child, nextSkipped);
      }
    }
  }

  walk(doc, false);

  const visibleText = cleanWhitespace(visibleParts.join(' '));
  const wordCount = visibleText ? visibleText.split(/\s+/).filter(Boolean).length : 0;
  const { types: jsonLdTypes, organization } = collectJsonLdEntities(jsonLdRaw);

  return {
    lang,
    baseHref,
    title,
    metaDescription,
    metaGenerator,
    canonical,
    metaTags,
    openGraph,
    twitter,
    iconLinks,
    stylesheets,
    scriptSrcs,
    inlineScripts,
    iframes,
    formActions,
    images,
    anchors,
    headings,
    jsonLdRaw,
    jsonLdTypes,
    organization,
    visibleText,
    wordCount,
  };
}
