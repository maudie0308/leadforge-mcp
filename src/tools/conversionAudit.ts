import { parseHtmlDocument, resolveHref } from '../html.js';
import {
  parseAndValidatePublicUrl,
  safeFetch,
  type SafeFetchFn,
} from '../network.js';
import { InputError, type Args } from '../schemas.js';

interface OutboundHook {
  angle: string;
  signal: string;
  hook: string;
}

interface Recommendation {
  priority: 'high' | 'medium' | 'low';
  category: string;
  title: string;
  impact: string;
}

const BOOKING_WIDGETS: Array<{ name: string; pattern: RegExp }> = [
  { name: 'Calendly', pattern: /calendly\.com/i },
  { name: 'Cal.com', pattern: /(?:app\.)?cal\.com\//i },
  { name: 'Chili Piper', pattern: /chilipiper\.com/i },
  { name: 'HubSpot Meetings', pattern: /meetings(?:-eu1)?\.hubspot\.com/i },
  { name: 'SavvyCal', pattern: /savvycal\.com/i },
  { name: 'Qualified', pattern: /qualified\.com/i },
  { name: 'RevenueHero', pattern: /revenuehero\.io/i },
  { name: 'Default', pattern: /default\.com\/embed/i },
  { name: 'Acuity Scheduling', pattern: /acuityscheduling\.com/i },
];

const LIVE_CHAT_VENDORS: Array<{ name: string; pattern: RegExp }> = [
  { name: 'Intercom', pattern: /widget\.intercom\.io|intercomcdn\.com|intercomSettings/i },
  { name: 'Drift', pattern: /js\.driftt\.com|drift\.load/i },
  { name: 'HubSpot Chat', pattern: /js\.usemessages\.com|hs-scripts\.com|HubSpotConversations/i },
  { name: 'Zendesk Chat', pattern: /zdassets\.com|zE\s*\(\s*['"]webWidget/i },
  { name: 'Crisp', pattern: /client\.crisp\.chat|CRISP_WEBSITE_ID/i },
  { name: 'Freshchat', pattern: /freshchat\.com|fcWidget\.init/i },
  { name: 'Tawk.to', pattern: /embed\.tawk\.to|Tawk_API/i },
  { name: 'LiveChat', pattern: /cdn\.livechatinc\.com/i },
  { name: 'Tidio', pattern: /code\.tidio\.co/i },
  { name: 'Olark', pattern: /static\.olark\.com/i },
];

const ATS_PLATFORMS: Array<{ name: string; pattern: RegExp }> = [
  { name: 'Greenhouse', pattern: /boards\.greenhouse\.io|job-boards\.greenhouse\.io/i },
  { name: 'Lever', pattern: /jobs\.lever\.co/i },
  { name: 'Ashby', pattern: /jobs\.ashbyhq\.com/i },
  { name: 'Workable', pattern: /apply\.workable\.com/i },
  { name: 'BambooHR', pattern: /bamboohr\.com\/careers|bamboohr\.com\/jobs/i },
  { name: 'Workday', pattern: /myworkdayjobs\.com/i },
  { name: 'SmartRecruiters', pattern: /jobs\.smartrecruiters\.com/i },
  { name: 'Rippling ATS', pattern: /ats\.rippling\.com/i },
];

function scoreToGrade(score: number): 'A' | 'B' | 'C' | 'D' | 'F' {
  if (score >= 85) return 'A';
  if (score >= 70) return 'B';
  if (score >= 55) return 'C';
  if (score >= 40) return 'D';
  return 'F';
}

export async function auditB2bConversionSignals(
  args: Args<'audit_b2b_conversion_signals'>,
  fetchFn: SafeFetchFn = safeFetch,
) {
  const isOffline = args.html !== undefined && !args.url;
  let targetUrl: URL;
  let finalUrl: string;
  let html: string;

  if (isOffline) {
    targetUrl = parseAndValidatePublicUrl(args.baseUrl ?? 'https://example.com/');
    finalUrl = targetUrl.href;
    html = args.html ?? '';
  } else {
    if (!args.url) throw new InputError('Provide either url or inline html');
    targetUrl = parseAndValidatePublicUrl(args.url);
    const res = await fetchFn(targetUrl.href, {
      timeoutMs: args.timeoutMs,
      maxBytes: 2_000_000,
    });
    finalUrl = res.finalUrl;
    html = res.body;
  }

  const parsed = parseHtmlDocument(html);
  const finalParsedUrl = parseAndValidatePublicUrl(finalUrl);
  const domain = finalParsedUrl.hostname.toLowerCase().replace(/^www\./, '');
  const companyName =
    parsed.organization.name ??
    parsed.openGraph['og:site_name'] ??
    parsed.title?.split(/\s+[|\-–—·:]\s+/)[0]?.trim() ??
    domain;

  const allUrls = [
    ...parsed.anchors.map((a) => resolveHref(a.href, finalUrl) ?? a.href),
    ...parsed.scriptSrcs,
    ...parsed.iframes,
    ...parsed.formActions,
  ];
  const combinedResourceCorpus = `${allUrls.join('\n')}\n${parsed.inlineScripts.join('\n')}`;
  const visibleLower = parsed.visibleText.toLowerCase();

  // 1. Pricing & Commercial Transparency (20 pts)
  const pricingUrls = [
    ...new Set(
      parsed.anchors
        .filter((a) => {
          const path = a.href.toLowerCase();
          const txt = `${a.text} ${a.ariaLabel}`.toLowerCase();
          return /\/(pricing|plans|packages|billing)(\/|$|\?)/.test(path) || /\b(pricing|plans & pricing|view plans)\b/.test(txt);
        })
        .map((a) => resolveHref(a.href, finalUrl))
        .filter((u): u is string => Boolean(u)),
    ),
  ];
  const hasTransparentPricingCopy = /\$\s?\d+|€\s?\d+|£\s?\d+|per\s+(?:seat|user|month)|\/mo\b|free\s+(?:tier|plan|forever)/i.test(
    parsed.visibleText,
  );
  const hasEnterpriseOffer = /\b(enterprise|custom plan|volume pricing|dedicated support)\b/i.test(visibleLower);
  let pricingPoints = 0;
  if (pricingUrls.length > 0) pricingPoints += 14;
  if (hasTransparentPricingCopy || hasEnterpriseOffer) pricingPoints += 6;

  // 2. Booking / Demo Widgets & Lead Capture (20 pts)
  const bookingWidgetsDetected = BOOKING_WIDGETS.filter((w) => w.pattern.test(combinedResourceCorpus)).map(
    (w) => w.name,
  );
  const demoCtaUrls = [
    ...new Set(
      parsed.anchors
        .filter((a) => {
          const path = a.href.toLowerCase();
          const txt = `${a.text} ${a.ariaLabel}`.toLowerCase();
          return (
            /\/(demo|book-demo|request-demo|book-a-call|contact-sales|talk-to-sales|schedule)(\/|$|\?)/.test(path) ||
            /\b(book a demo|request a demo|schedule a demo|get a demo|talk to sales|contact sales|book a call)\b/.test(txt)
          );
        })
        .map((a) => resolveHref(a.href, finalUrl))
        .filter((u): u is string => Boolean(u)),
    ),
  ];
  const hasLeadForm = parsed.formActions.length > 0 || /hbspt\.forms\.create|MktoForms2|typeform\.com/i.test(combinedResourceCorpus);
  let bookingPoints = 0;
  if (bookingWidgetsDetected.length > 0) bookingPoints += 14;
  else if (demoCtaUrls.length > 0) bookingPoints += 9;
  if (demoCtaUrls.length > 0 && bookingWidgetsDetected.length > 0) bookingPoints += 4;
  if (hasLeadForm) bookingPoints += 6;
  bookingPoints = Math.min(20, bookingPoints);

  // 3. Live Chat & Conversational Sales (15 pts)
  const liveChatVendors = LIVE_CHAT_VENDORS.filter((v) => v.pattern.test(combinedResourceCorpus)).map(
    (v) => v.name,
  );
  const chatPoints = liveChatVendors.length > 0 ? 15 : 0;

  // 4. Case Studies, Testimonials & Trust Proof (20 pts)
  const caseStudyUrls = [
    ...new Set(
      parsed.anchors
        .filter((a) => {
          const path = a.href.toLowerCase();
          const txt = `${a.text} ${a.ariaLabel}`.toLowerCase();
          return (
            /\/(customers|case-studies|case-study|stories|customer-stories|testimonials|reviews|success-stories)(\/|$|\?)/.test(
              path,
            ) || /\b(case studies|customer stories|testimonials|customers)\b/.test(txt)
          );
        })
        .map((a) => resolveHref(a.href, finalUrl))
        .filter((u): u is string => Boolean(u)),
    ),
  ];
  const trustBadges = [
    ...( /\bsoc\s*2\b/i.test(parsed.visibleText) ? ['SOC 2'] : [] ),
    ...( /\biso\s*27001\b/i.test(parsed.visibleText) ? ['ISO 27001'] : [] ),
    ...( /\bgdpr\b/i.test(parsed.visibleText) ? ['GDPR'] : [] ),
    ...( /\bhipaa\b/i.test(parsed.visibleText) ? ['HIPAA'] : [] ),
    ...( /\bg2\b|g2\.com/i.test(parsed.visibleText + combinedResourceCorpus) ? ['G2'] : [] ),
    ...( /\bcapterra\b/i.test(parsed.visibleText + combinedResourceCorpus) ? ['Capterra'] : [] ),
    ...( /\btrustpilot\b/i.test(parsed.visibleText + combinedResourceCorpus) ? ['Trustpilot'] : [] ),
  ];
  const hasSocialProofCopy = /\b(trusted by|used by|loved by|customers worldwide|customer stories|testimonial)\b/i.test(
    visibleLower,
  );
  let proofPoints = 0;
  if (caseStudyUrls.length > 0) proofPoints += 10;
  if (hasSocialProofCopy) proofPoints += 5;
  if (trustBadges.length > 0) proofPoints += 5;

  // 5. Careers & Hiring Growth Signals (15 pts)
  const careersUrls = [
    ...new Set(
      parsed.anchors
        .filter((a) => {
          const path = a.href.toLowerCase();
          const txt = `${a.text} ${a.ariaLabel}`.toLowerCase();
          return (
            /\/(careers|jobs|hiring|join-us|open-roles|work-with-us)(\/|$|\?)/.test(path) ||
            /\b(careers|we're hiring|we are hiring|join our team|open positions|open roles)\b/.test(txt)
          );
        })
        .map((a) => resolveHref(a.href, finalUrl))
        .filter((u): u is string => Boolean(u)),
    ),
  ];
  const atsPlatforms = ATS_PLATFORMS.filter((ats) => ats.pattern.test(combinedResourceCorpus)).map(
    (ats) => ats.name,
  );
  const activelyHiringCopy = /\b(we'?re hiring|we are hiring|join our team|open roles|open positions)\b/i.test(
    visibleLower,
  );
  let hiringPoints = 0;
  if (careersUrls.length > 0) hiringPoints += 8;
  if (atsPlatforms.length > 0) hiringPoints += 7;
  else if (activelyHiringCopy) hiringPoints += 4;
  hiringPoints = Math.min(15, hiringPoints);

  // 6. Self-Serve PLG & Docs Readiness (10 pts)
  const plgSignupDetected = parsed.anchors.some((a) => {
    const path = a.href.toLowerCase();
    const txt = `${a.text} ${a.ariaLabel}`.toLowerCase();
    return (
      /\/(signup|sign-up|register|get-started|start|trial)(\/|$|\?)/.test(path) ||
      /\b(start free|try free|free trial|get started|sign up free)\b/.test(txt)
    );
  });
  const docsOrApiDetected = parsed.anchors.some((a) => {
    const path = a.href.toLowerCase();
    const txt = `${a.text} ${a.ariaLabel}`.toLowerCase();
    return /\/(docs|documentation|developers|api|integrations|changelog)(\/|$|\?)/.test(path) || /\b(docs|documentation|api reference|integrations)\b/.test(txt);
  });
  const plgPoints = (plgSignupDetected ? 5 : 0) + (docsOrApiDetected ? 5 : 0);

  const score = Math.min(
    100,
    pricingPoints + bookingPoints + chatPoints + proofPoints + hiringPoints + plgPoints,
  );
  const grade = scoreToGrade(score);

  // Build concrete, signal-grounded outbound personalization hooks.
  const outboundHooks: OutboundHook[] = [];
  const recommendations: Recommendation[] = [];

  if (atsPlatforms.length > 0 || careersUrls.length > 0) {
    outboundHooks.push({
      angle: 'growth_hiring_trigger',
      signal: atsPlatforms.length > 0 ? `Hiring via ${atsPlatforms.join(', ')}` : 'Active careers page',
      hook: `Noticed ${companyName} is actively expanding (${atsPlatforms.length > 0 ? `open roles hosted on ${atsPlatforms[0]}` : 'active careers portal'}) — teams scaling headcount often streamline outbound pipeline and onboarding automation before Q+1 targets.`,
    });
  }

  if (pricingUrls.length > 0 && bookingWidgetsDetected.length === 0) {
    outboundHooks.push({
      angle: 'demo_routing_gap',
      signal: 'Pricing page live, no instant booking widget detected',
      hook: `${companyName} publishes clear pricing (${pricingUrls[0]}), yet high-intent buyers do not have an instant scheduler (Calendly/Cal.com/Chili Piper) embedded to lock in discovery calls right from the page.`,
    });
    recommendations.push({
      priority: 'high',
      category: 'booking_demo',
      title: 'Add instant demo scheduling widget (Cal.com / Calendly / Chili Piper)',
      impact: 'Reduces speed-to-lead friction for qualified enterprise visitors evaluating pricing.',
    });
  } else if (bookingWidgetsDetected.length > 0) {
    outboundHooks.push({
      angle: 'sales_velocity_optimization',
      signal: `Using ${bookingWidgetsDetected.join(', ')} for demo booking`,
      hook: `Saw ${companyName} already converts traffic with ${bookingWidgetsDetected[0]} — pre-enriching booked domains before the call helps AEs personalize decks and lift show-to-close rates.`,
    });
  }

  if (pricingUrls.length === 0) {
    outboundHooks.push({
      angle: 'pricing_friction',
      signal: 'No public pricing page link detected on homepage',
      hook: `Noticed ${companyName} keeps pricing gated off the homepage — teams using sales-led qualification often benefit from automated inbound enrichment before routing leads to AEs.`,
    });
    recommendations.push({
      priority: 'high',
      category: 'pricing',
      title: 'Add a visible Pricing or Plans navigation link',
      impact: 'Self-qualifies B2B buyers early and increases qualified demo intent.',
    });
  }

  if (liveChatVendors.length === 0) {
    outboundHooks.push({
      angle: 'speed_to_lead_chat_gap',
      signal: 'No live chat widget detected',
      hook: `Checked ${domain} and noticed there is no live chat or conversational concierge on-page — capturing high-intent visitors in real time can unlock missed enterprise demos.`,
    });
    recommendations.push({
      priority: 'medium',
      category: 'live_chat',
      title: 'Deploy lightweight B2B conversational chat on high-intent pages',
      impact: 'Captures prospects comparing vendors on pricing and feature pages.',
    });
  }

  if (caseStudyUrls.length === 0 && trustBadges.length === 0) {
    outboundHooks.push({
      angle: 'social_proof_opportunity',
      signal: 'No case studies or compliance trust badges detected',
      hook: `${companyName}'s positioning is sharp, and adding quantified customer case studies or compliance proof (SOC 2 / G2 reviews) near your primary CTA typically lifts B2B conversion materially.`,
    });
    recommendations.push({
      priority: 'high',
      category: 'social_proof',
      title: 'Publish customer case studies and compliance/review badges',
      impact: 'Builds immediate buyer credibility with security-conscious B2B stakeholders.',
    });
  } else if (trustBadges.length > 0) {
    outboundHooks.push({
      angle: 'enterprise_readiness',
      signal: `Enterprise trust signals detected: ${trustBadges.join(', ')}`,
      hook: `Your enterprise posture on ${domain} (${trustBadges.join(', ')}) shows ${companyName} sells into security-mature accounts — ideal timing for multi-threaded outbound to VP/C-level buyers.`,
    });
  }

  if (plgSignupDetected && docsOrApiDetected) {
    outboundHooks.push({
      angle: 'plg_expansion',
      signal: 'Self-serve signup + developer docs/API detected',
      hook: `With self-serve signup and public docs live on ${domain}, identifying corporate signups (vs. free webmail) and enriching their tech stack can surface expansion-ready PQLs automatically.`,
    });
  }

  if (careersUrls.length === 0 && atsPlatforms.length === 0) {
    recommendations.push({
      priority: 'low',
      category: 'growth_signals',
      title: 'Link a public Careers or About/Team page in the footer',
      impact: 'Signals company momentum and organizational credibility to enterprise evaluators.',
    });
  }

  return {
    target: domain,
    url: targetUrl.href,
    finalUrl,
    mode: isOffline ? ('offline' as const) : ('live' as const),
    score,
    grade,
    verdict: `grade_${grade}`,
    companyName,
    breakdown: {
      pricing: { score: pricingPoints, max: 20 },
      bookingDemo: { score: bookingPoints, max: 20 },
      liveChat: { score: chatPoints, max: 15 },
      socialProof: { score: proofPoints, max: 20 },
      hiringGrowth: { score: hiringPoints, max: 15 },
      plgDocs: { score: plgPoints, max: 10 },
    },
    signals: {
      pricing: {
        hasPricingLink: pricingUrls.length > 0,
        pricingUrls,
        hasTransparentPricingCopy,
        hasEnterpriseOffer,
      },
      bookingAndDemo: {
        bookingWidgets: bookingWidgetsDetected,
        demoCtaUrls,
        hasLeadForm,
      },
      liveChat: {
        present: liveChatVendors.length > 0,
        vendors: liveChatVendors,
      },
      socialProof: {
        hasCaseStudies: caseStudyUrls.length > 0,
        caseStudyUrls,
        hasSocialProofCopy,
        trustBadges,
      },
      hiringGrowth: {
        hasCareersLink: careersUrls.length > 0,
        careersUrls,
        atsPlatforms,
        activelyHiringCopy,
      },
      plgReadiness: {
        hasSelfServeSignup: plgSignupDetected,
        hasDocsOrApi: docsOrApiDetected,
      },
    },
    outboundHooks,
    recommendations,
    summary: {
      score,
      grade,
      hasPricing: pricingUrls.length > 0,
      bookingWidgets: bookingWidgetsDetected,
      liveChatVendors,
      atsPlatforms,
      trustBadges,
      hooksGenerated: outboundHooks.length,
    },
  };
}
