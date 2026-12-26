import { resolveMx, resolveTxt } from 'node:dns/promises';
import { isIP } from 'node:net';
import { classifyEmailLocalPart } from '../extractors.js';
import { BLOCKED_LOCAL_HOST_REGEX, InputError, type Args } from '../schemas.js';

export interface MxRecord {
  exchange: string;
  priority: number;
}

export interface EmailDnsResolver {
  resolveMx: (domain: string) => Promise<MxRecord[]>;
  resolveTxt: (domain: string) => Promise<string[]>;
}

const NOT_FOUND_CODES = new Set(['ENODATA', 'ENOTFOUND', 'NXDOMAIN', 'NODATA']);

const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'hotmail.co.uk',
  'live.com',
  'msn.com',
  'yahoo.com',
  'yahoo.co.uk',
  'yahoo.co.jp',
  'yahoo.fr',
  'yahoo.de',
  'ymail.com',
  'rocketmail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'zohomail.com',
  'gmx.com',
  'gmx.de',
  'gmx.net',
  'web.de',
  'mail.com',
  'yandex.com',
  'yandex.ru',
  'qq.com',
  '163.com',
  '126.com',
  'sina.com',
  'aliyun.com',
  'foxmail.com',
  'naver.com',
  'daum.net',
  'hanmail.net',
  'fastmail.com',
  'tutanota.com',
  'tuta.io',
  'hey.com',
  'inbox.com',
  'rediffmail.com',
  'mail.ru',
  'orange.fr',
  'free.fr',
  'libero.it',
  'seznam.cz',
  'wp.pl',
]);

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  'guerrillamail.org',
  'guerrillamail.net',
  'guerrillamailblock.com',
  'sharklasers.com',
  'grr.la',
  '10minutemail.com',
  '10minutemail.net',
  'temp-mail.org',
  'tempmail.com',
  'tempmail.net',
  'throwaway.email',
  'yopmail.com',
  'yopmail.fr',
  'dispostable.com',
  'maildrop.cc',
  'getnada.com',
  'nada.email',
  'trashmail.com',
  'trashmail.net',
  'fakeinbox.com',
  'mohmal.com',
  'mailnesia.com',
  'mintemail.com',
  'burnermail.io',
  'tempr.email',
  'discard.email',
  'emailondeck.com',
  'getairmail.com',
  'harakirimail.com',
  'inboxbear.com',
  'jetable.org',
  'mailcatch.com',
  'mytemp.email',
  'spamgourmet.com',
  'tempail.com',
  'tempinbox.com',
  'tmpmail.org',
  'tmpmail.net',
  'wegwerfmail.de',
  '33mail.com',
  'anonaddy.com',
  'simplelogin.co',
  'moakt.com',
  'mailpoof.com',
  'crazymailing.com',
  'byom.de',
  'dropmail.me',
  'emailfake.com',
]);

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`DNS query timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const defaultResolver: EmailDnsResolver = {
  resolveMx: async (domain) => {
    const records = await resolveMx(domain);
    return records.map((r) => ({ exchange: r.exchange, priority: r.priority }));
  },
  resolveTxt: async (domain) => {
    const chunks = await resolveTxt(domain);
    return chunks.map((parts) => parts.join(''));
  },
};

async function safeDnsQuery<T>(fn: () => Promise<T[]>, timeoutMs: number): Promise<{ records: T[]; error: string | null }> {
  try {
    const records = await withTimeout(fn(), timeoutMs);
    return { records, error: null };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code ?? '';
    if (NOT_FOUND_CODES.has(code)) return { records: [], error: null };
    return { records: [], error: err instanceof Error ? err.message : 'DNS lookup failed' };
  }
}

export function detectEmailProvider(mxRecords: MxRecord[]): string | null {
  if (!mxRecords.length) return null;
  const joined = mxRecords.map((m) => m.exchange.toLowerCase()).join(' ');
  if (/google\.com|googlemail\.com|smtp\.google\.com/.test(joined)) return 'Google Workspace';
  if (/protection\.outlook\.com|mail\.eo\.outlook\.com|outlook\.com/.test(joined)) return 'Microsoft 365';
  if (/zoho\.com|zoho\.eu|zoho\.in|zohomail\.com/.test(joined)) return 'Zoho Mail';
  if (/messagingengine\.com/.test(joined)) return 'Fastmail';
  if (/pphosted\.com|ppe-hosted\.com/.test(joined)) return 'Proofpoint';
  if (/mimecast\.com/.test(joined)) return 'Mimecast';
  if (/protonmail\.ch/.test(joined)) return 'Proton Mail';
  if (/mx\.cloudflare\.net/.test(joined)) return 'Cloudflare Email Routing';
  if (/amazonses\.com/.test(joined)) return 'Amazon SES';
  if (/mailgun\.org/.test(joined)) return 'Mailgun';
  if (/sendgrid\.net/.test(joined)) return 'SendGrid';
  if (/barracudanetworks\.com/.test(joined)) return 'Barracuda';
  if (/iphmx\.com/.test(joined)) return 'Cisco Secure Email';
  if (/yahoodns\.net/.test(joined)) return 'Yahoo Mail';
  return 'Custom / Other';
}

function validateEmailSyntax(raw: string): {
  valid: boolean;
  localPart: string | null;
  domain: string | null;
  reason: string | null;
} {
  const email = raw.trim();
  if (!email || email.length > 254) {
    return { valid: false, localPart: null, domain: null, reason: 'Email exceeds 254 characters or is empty' };
  }
  const atIndex = email.indexOf('@');
  if (atIndex <= 0 || atIndex !== email.lastIndexOf('@')) {
    return { valid: false, localPart: null, domain: null, reason: 'Email must contain exactly one @ separator' };
  }
  const localPart = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1).toLowerCase().replace(/\.+$/, '');

  if (localPart.length > 64) {
    return { valid: false, localPart, domain, reason: 'Local part exceeds 64 characters' };
  }
  if (localPart.startsWith('.') || localPart.endsWith('.') || localPart.includes('..')) {
    return { valid: false, localPart, domain, reason: 'Local part contains invalid dot placement' };
  }
  if (!/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(localPart)) {
    return { valid: false, localPart, domain, reason: 'Local part contains unsupported characters' };
  }
  if (isIP(domain.replace(/^\[|\]$/g, ''))) {
    throw new InputError(`Blocked IP literal email domain: ${domain}`);
  }
  if (BLOCKED_LOCAL_HOST_REGEX.test(domain)) {
    throw new InputError(`Blocked private or local email domain: ${domain}`);
  }
  if (
    domain.length > 253 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/i.test(domain)
  ) {
    return { valid: false, localPart, domain, reason: 'Invalid domain syntax' };
  }
  return { valid: true, localPart, domain, reason: null };
}

function parseSpf(txtRecords: string[]) {
  const spfRecords = txtRecords.filter((r) => /^v=spf1(?:\s|$)/i.test(r.trim()));
  const record = spfRecords[0]?.trim() ?? null;
  let policy: '-all' | '~all' | '?all' | '+all' | 'missing' = 'missing';
  if (record) {
    const match = record.match(/(?:^|\s)([~?+-]?all)(?:\s|$)/i);
    if (match) {
      const token = match[1].toLowerCase();
      policy = token === 'all' ? '+all' : (token as '-all' | '~all' | '?all' | '+all');
    }
  }
  return {
    present: spfRecords.length > 0,
    recordCount: spfRecords.length,
    record,
    policy,
  };
}

function parseDmarc(dmarcRecords: string[]) {
  const valid = dmarcRecords.filter((r) => /^v=dmarc1(?:\s*;|\s|$)/i.test(r.trim()));
  const record = valid[0]?.trim() ?? null;
  let policy: 'reject' | 'quarantine' | 'none' | 'missing' = 'missing';
  if (record) {
    const match = record.match(/(?:^|;\s*)p=(reject|quarantine|none)\b/i);
    if (match) policy = match[1].toLowerCase() as 'reject' | 'quarantine' | 'none';
  }
  return {
    present: valid.length > 0,
    record,
    policy,
  };
}

export async function verifyBusinessEmailDomain(
  args: Args<'verify_business_email_domain'>,
  resolver: EmailDnsResolver = defaultResolver,
) {
  const normalizedInput = args.email.trim();
  const syntax = validateEmailSyntax(normalizedInput);

  if (!syntax.valid || !syntax.localPart || !syntax.domain) {
    return {
      target: normalizedInput,
      email: normalizedInput.toLowerCase(),
      verificationMethod: 'dns_only_no_smtp' as const,
      syntaxValid: false,
      syntaxError: syntax.reason,
      localPart: syntax.localPart,
      domain: syntax.domain,
      isRoleBased: false,
      roleCategory: null,
      domainClassification: 'invalid' as const,
      isBusinessEmail: false,
      canReceiveMail: false,
      score: 0,
      verdict: 'invalid_syntax' as const,
      mailProvider: null,
      dns: {
        hasMx: false,
        isNullMx: false,
        mxRecords: [],
        spf: { present: false, recordCount: 0, record: null, policy: 'missing' as const },
        dmarc: { present: false, record: null, policy: 'missing' as const },
        errors: [],
      },
      summary: {
        verdict: 'invalid_syntax',
        isBusinessEmail: false,
        domainClassification: 'invalid',
        mailProvider: null,
        hasMx: false,
        hasSpf: false,
        hasDmarc: false,
      },
    };
  }

  const domain = syntax.domain;
  const email = `${syntax.localPart}@${domain}`.toLowerCase();
  const roleInfo = classifyEmailLocalPart(syntax.localPart);

  const domainClassification: 'corporate' | 'free' | 'disposable' = DISPOSABLE_EMAIL_DOMAINS.has(domain)
    ? 'disposable'
    : FREE_EMAIL_DOMAINS.has(domain)
      ? 'free'
      : 'corporate';

  let mxRecords: MxRecord[] = [];
  let rootTxt: string[] = [];
  let dmarcTxt: string[] = [];
  const dnsErrors: string[] = [];

  if (args.mockDns) {
    mxRecords = [...(args.mockDns.mx ?? [])];
    rootTxt = [...(args.mockDns.txt ?? [])];
    dmarcTxt = [...(args.mockDns.dmarc ?? [])];
  } else {
    const [mxRes, txtRes, dmarcRes] = await Promise.all([
      safeDnsQuery(() => resolver.resolveMx(domain), args.timeoutMs),
      safeDnsQuery(() => resolver.resolveTxt(domain), args.timeoutMs),
      safeDnsQuery(() => resolver.resolveTxt(`_dmarc.${domain}`), args.timeoutMs),
    ]);
    mxRecords = mxRes.records;
    rootTxt = txtRes.records;
    dmarcTxt = dmarcRes.records;
    if (mxRes.error) dnsErrors.push(`MX: ${mxRes.error}`);
    if (txtRes.error) dnsErrors.push(`TXT: ${txtRes.error}`);
    if (dmarcRes.error) dnsErrors.push(`DMARC: ${dmarcRes.error}`);
  }

  mxRecords.sort((a, b) => a.priority - b.priority || a.exchange.localeCompare(b.exchange));
  const isNullMx =
    mxRecords.length === 1 &&
    mxRecords[0].priority === 0 &&
    (mxRecords[0].exchange === '.' || mxRecords[0].exchange === '');
  const hasMx = mxRecords.length > 0 && !isNullMx;
  const canReceiveMail = hasMx;
  const mailProvider = hasMx ? detectEmailProvider(mxRecords) : null;
  const spf = parseSpf(rootTxt);
  const dmarc = parseDmarc(dmarcTxt);

  const isBusinessEmail = domainClassification === 'corporate' && canReceiveMail;

  let score = 0;
  if (syntax.valid) score += 20;
  if (canReceiveMail) score += 40;
  if (domainClassification === 'corporate') score += 20;
  else if (domainClassification === 'free') score += 5;
  if (spf.present) score += 10;
  if (dmarc.present) score += 10;
  if (domainClassification === 'disposable') score = Math.min(score, 15);
  if (!canReceiveMail) score = Math.min(score, 25);

  const verdict =
    domainClassification === 'disposable'
      ? ('disposable' as const)
      : !canReceiveMail
        ? ('no_mx' as const)
        : domainClassification === 'free'
          ? ('valid_free' as const)
          : ('valid_corporate' as const);

  return {
    target: email,
    email,
    verificationMethod: 'dns_only_no_smtp' as const,
    syntaxValid: true,
    syntaxError: null,
    localPart: syntax.localPart,
    domain,
    isRoleBased: roleInfo.type === 'role_based',
    roleCategory: roleInfo.roleCategory,
    domainClassification,
    isBusinessEmail,
    canReceiveMail,
    score,
    verdict,
    mailProvider,
    dns: {
      hasMx,
      isNullMx,
      mxRecords,
      spf,
      dmarc,
      errors: dnsErrors,
    },
    summary: {
      verdict,
      isBusinessEmail,
      domainClassification,
      mailProvider,
      hasMx,
      hasSpf: spf.present,
      hasDmarc: dmarc.present,
    },
  };
}
