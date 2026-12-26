import { Actor } from 'apify';
import { schemas, type Action, checkSize, InputError } from './schemas.js';
import { enrichCompanyDomain } from './tools/enrichCompany.js';
import { detectTechStack } from './tools/techStack.js';
import { extractContactsBatch } from './tools/contactsBatch.js';
import { verifyBusinessEmailDomain, type EmailDnsResolver } from './tools/verifyEmail.js';
import { auditB2bConversionSignals } from './tools/conversionAudit.js';
import { safeFetch, type SafeFetchFn } from './network.js';
import { chargeSuccess } from './billing.js';

export interface ExecuteOptions {
  batch?: boolean;
  fetchFn?: SafeFetchFn;
  dnsResolver?: EmailDnsResolver;
}

export async function execute(
  action: Action,
  input: unknown,
  options: boolean | ExecuteOptions = false,
): Promise<Record<string, unknown>> {
  const opts: ExecuteOptions = typeof options === 'boolean' ? { batch: options } : options;
  const batch = Boolean(opts.batch);
  const fetchFn = opts.fetchFn ?? safeFetch;

  checkSize(input);
  let data: Record<string, unknown>;

  switch (action) {
    case 'enrich_company_domain': {
      const args = schemas.enrich_company_domain.parse(input);
      data = await enrichCompanyDomain(args, fetchFn);
      break;
    }
    case 'detect_tech_stack': {
      const args = schemas.detect_tech_stack.parse(input);
      data = await detectTechStack(args, fetchFn);
      break;
    }
    case 'extract_contacts_batch': {
      const args = schemas.extract_contacts_batch.parse(input);
      data = await extractContactsBatch(args, fetchFn);
      break;
    }
    case 'verify_business_email_domain': {
      const args = schemas.verify_business_email_domain.parse(input);
      data = await verifyBusinessEmailDomain(args, opts.dnsResolver);
      break;
    }
    case 'audit_b2b_conversion_signals': {
      const args = schemas.audit_b2b_conversion_signals.parse(input);
      data = await auditB2bConversionSignals(args, fetchFn);
      break;
    }
    default:
      throw new InputError('Unknown action');
  }

  const result = { action, ...data };
  const payloadBytes = Buffer.byteLength(JSON.stringify(result));

  if (batch) {
    await Actor.setValue('OUTPUT', result);
    await Actor.pushData(result);
  }

  await chargeSuccess(action, payloadBytes);
  return result;
}
