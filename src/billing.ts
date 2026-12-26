import { Actor } from 'apify';
import type { Action } from './schemas.js';

export const events = {
  enrich_company_domain: 'domain-enriched',
  detect_tech_stack: 'tech-stack-detected',
  extract_contacts_batch: 'contacts-extracted',
  verify_business_email_domain: 'email-domain-verified',
  audit_b2b_conversion_signals: 'conversion-audited',
} as const satisfies Record<Action, string>;

export const eventPricesUsd = {
  enrich_company_domain: 0.015,
  detect_tech_stack: 0.01,
  extract_contacts_batch: 0.02,
  verify_business_email_domain: 0.006,
  audit_b2b_conversion_signals: 0.012,
} as const satisfies Record<Action, number>;

export async function chargeSuccess(action: Action, payloadBytes: number): Promise<void> {
  if (!(payloadBytes > 0) || !Actor.isAtHome()) return;
  const eventName = events[action];
  try {
    await Actor.charge({ eventName, count: 1 });
  } catch (error) {
    console.warn(
      'Apify billing unavailable for ' + eventName,
      error instanceof Error ? error.message : 'Charge failed',
    );
  }
}
