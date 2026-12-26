import { parseHtmlDocument } from '../html.js';
import {
  parseAndValidatePublicUrl,
  safeFetch,
  type SafeFetchFn,
} from '../network.js';
import { InputError, type Args } from '../schemas.js';

export type TechCategory =
  | 'cms'
  | 'js_framework'
  | 'analytics_ads'
  | 'crm_chat'
  | 'payments'
  | 'cdn_hosting';

export interface TechEvidence {
  source: 'header' | 'meta' | 'script' | 'cookie' | 'html';
  detail: string;
}

export interface DetectedTechnology {
  name: string;
  category: TechCategory;
  confidence: 'high' | 'medium' | 'low';
  confidenceScore: number;
  version: string | null;
  evidence: TechEvidence[];
}

interface TechRule {
  name: string;
  category: TechCategory;
  headers?: Array<{ name: string; pattern: RegExp; weight?: number }>;
  metaGenerator?: Array<{ pattern: RegExp; weight?: number }>;
  metaTag?: Array<{ name: string; pattern: RegExp; weight?: number }>;
  scripts?: Array<{ pattern: RegExp; weight?: number }>;
  cookies?: Array<{ pattern: RegExp; weight?: number }>;
  html?: Array<{ pattern: RegExp; weight?: number }>;
}

/**
 * 66 commercial web technology signatures spanning CMS, JS Frameworks,
 * Analytics & Ads, CRM & Chat, Payment Gateways, and CDN/Hosting.
 */
export const TECH_CATALOG: TechRule[] = [
  // ===== 1. CMS (12) =====
  {
    name: 'WordPress',
    category: 'cms',
    headers: [{ name: 'x-powered-by', pattern: /wordpress/i, weight: 85 }],
    metaGenerator: [{ pattern: /wordpress(?:\s+([\d.]+))?/i, weight: 95 }],
    scripts: [{ pattern: /\/wp-(?:content|includes)\//i, weight: 90 }],
    cookies: [{ pattern: /^(?:wordpress_|wp-settings-)/i, weight: 85 }],
    html: [{ pattern: /\/wp-(?:content|includes)\/|wp-json/i, weight: 80 }],
  },
  {
    name: 'Shopify',
    category: 'cms',
    headers: [
      { name: 'x-shopify-stage', pattern: /.+/, weight: 95 },
      { name: 'x-sorting-hat-shopid', pattern: /.+/, weight: 95 },
      { name: 'powered-by', pattern: /shopify/i, weight: 90 },
    ],
    metaTag: [{ name: 'shopify-checkout-api-token', pattern: /.+/, weight: 95 }],
    scripts: [{ pattern: /cdn\.shopify\.com|shopify\.com\/s\/files/i, weight: 95 }],
    cookies: [{ pattern: /^(?:_shopify_s|_shopify_y|cart_sig|secure_customer_sig)/i, weight: 90 }],
    html: [{ pattern: /Shopify\.theme|cdn\.shopify\.com/i, weight: 85 }],
  },
  {
    name: 'Webflow',
    category: 'cms',
    metaGenerator: [{ pattern: /webflow/i, weight: 95 }],
    scripts: [{ pattern: /website-files\.com|webflow(?:\.min)?\.js/i, weight: 90 }],
    html: [{ pattern: /data-wf-site=|data-wf-page=/i, weight: 95 }],
  },
  {
    name: 'Wix',
    category: 'cms',
    headers: [{ name: 'x-wix-request-id', pattern: /.+/, weight: 95 }],
    metaGenerator: [{ pattern: /wix\.com/i, weight: 95 }],
    scripts: [{ pattern: /static\.parastorage\.com|static\.wixstatic\.com/i, weight: 95 }],
    cookies: [{ pattern: /^(?:XSRF-TOKEN|hs|svSession)$/i, weight: 30 }],
    html: [{ pattern: /wix-warmup-data|wixstatic\.com/i, weight: 90 }],
  },
  {
    name: 'Squarespace',
    category: 'cms',
    headers: [{ name: 'server', pattern: /squarespace/i, weight: 95 }],
    scripts: [{ pattern: /static\d*\.squarespace\.com|assets\.squarespace\.com/i, weight: 95 }],
    cookies: [{ pattern: /^ss_cvr|^crumb$/i, weight: 80 }],
    html: [{ pattern: /<!-- This is Squarespace|squarespace\.com/i, weight: 85 }],
  },
  {
    name: 'Drupal',
    category: 'cms',
    headers: [
      { name: 'x-generator', pattern: /drupal(?:\s+([\d.]+))?/i, weight: 95 },
      { name: 'x-drupal-cache', pattern: /.+/, weight: 95 },
    ],
    metaGenerator: [{ pattern: /drupal(?:\s+([\d.]+))?/i, weight: 95 }],
    scripts: [{ pattern: /\/sites\/(?:default|all)\/(?:modules|themes)\/|drupal\.js/i, weight: 85 }],
    html: [{ pattern: /data-drupal-selector=|Drupal\.settings/i, weight: 90 }],
  },
  {
    name: 'Ghost',
    category: 'cms',
    headers: [{ name: 'x-ghost-cache-status', pattern: /.+/, weight: 95 }],
    metaGenerator: [{ pattern: /ghost(?:\s+([\d.]+))?/i, weight: 95 }],
    scripts: [{ pattern: /\/ghost\/portal|ghost\.org\/portal/i, weight: 85 }],
    html: [{ pattern: /data-ghost-search|ghost-portal/i, weight: 85 }],
  },
  {
    name: 'HubSpot CMS',
    category: 'cms',
    headers: [{ name: 'x-hs-content-group-id', pattern: /.+/, weight: 95 }],
    metaGenerator: [{ pattern: /hubspot/i, weight: 95 }],
    scripts: [{ pattern: /hs-sites\.com|hubspotusercontent/i, weight: 85 }],
    html: [{ pattern: /hs_cos_wrapper|hubspot-cms/i, weight: 90 }],
  },
  {
    name: 'Contentful',
    category: 'cms',
    scripts: [{ pattern: /images\.ctfassets\.net|cdn\.contentful\.com/i, weight: 90 }],
    html: [{ pattern: /images\.ctfassets\.net|assets\.ctfassets\.net/i, weight: 90 }],
  },
  {
    name: 'Sanity',
    category: 'cms',
    scripts: [{ pattern: /cdn\.sanity\.io/i, weight: 90 }],
    html: [{ pattern: /cdn\.sanity\.io\/images\//i, weight: 90 }],
  },
  {
    name: 'Framer',
    category: 'cms',
    metaGenerator: [{ pattern: /framer(?:\s+([\d.]+))?/i, weight: 95 }],
    scripts: [{ pattern: /framerusercontent\.com|events\.framer\.com/i, weight: 95 }],
    html: [{ pattern: /data-framer-name=|framerusercontent\.com/i, weight: 90 }],
  },
  {
    name: 'Joomla',
    category: 'cms',
    metaGenerator: [{ pattern: /joomla!?(?:\s+([\d.]+))?/i, weight: 95 }],
    scripts: [{ pattern: /\/media\/jui\/|\/media\/system\/js\/core\.js/i, weight: 85 }],
  },

  // ===== 2. JS FRAMEWORKS & FRONTEND (12) =====
  {
    name: 'Next.js',
    category: 'js_framework',
    headers: [
      { name: 'x-powered-by', pattern: /next\.js/i, weight: 95 },
      { name: 'x-nextjs-cache', pattern: /.+/, weight: 95 },
    ],
    metaGenerator: [{ pattern: /next\.js(?:\s+([\d.]+))?/i, weight: 95 }],
    scripts: [{ pattern: /\/_next\/static\//i, weight: 95 }],
    html: [{ pattern: /id=["']__NEXT_DATA__["']|id=["']__next["']/i, weight: 90 }],
  },
  {
    name: 'Nuxt',
    category: 'js_framework',
    metaGenerator: [{ pattern: /nuxt(?:\s+([\d.]+))?/i, weight: 95 }],
    scripts: [{ pattern: /\/_nuxt\//i, weight: 95 }],
    html: [{ pattern: /window\.__NUXT__|id=["']__nuxt["']/i, weight: 90 }],
  },
  {
    name: 'React',
    category: 'js_framework',
    scripts: [{ pattern: /react(?:-dom)?(?:\.production|\.development|\.min)?(?:@|-)?([\d.]+)?\.js/i, weight: 90 }],
    html: [{ pattern: /data-reactroot|data-reactid|__REACT_DEVTOOLS_GLOBAL_HOOK__/i, weight: 85 }],
  },
  {
    name: 'Vue.js',
    category: 'js_framework',
    scripts: [{ pattern: /vue(?:\.runtime)?(?:\.global|\.esm|\.min)?(?:@|-)?([\d.]+)?\.js/i, weight: 90 }],
    html: [{ pattern: /data-v-[0-9a-f]{6,}|__VUE__/i, weight: 85 }],
  },
  {
    name: 'Angular',
    category: 'js_framework',
    scripts: [{ pattern: /angular(?:\.min)?\.js|@angular\/core/i, weight: 90 }],
    html: [{ pattern: /ng-version=["']([\d.]+)["']|_ngcontent-|<app-root\b/i, weight: 95 }],
  },
  {
    name: 'Svelte / SvelteKit',
    category: 'js_framework',
    scripts: [{ pattern: /\/_app\/immutable\/|sveltekit/i, weight: 90 }],
    html: [{ pattern: /data-sveltekit-|svelte-[a-z0-9]{5,}/i, weight: 85 }],
  },
  {
    name: 'Astro',
    category: 'js_framework',
    metaGenerator: [{ pattern: /astro(?:\s+v?([\d.]+))?/i, weight: 95 }],
    html: [{ pattern: /<astro-island\b|data-astro-cid-/i, weight: 95 }],
  },
  {
    name: 'Gatsby',
    category: 'js_framework',
    metaGenerator: [{ pattern: /gatsby(?:\s+([\d.]+))?/i, weight: 95 }],
    html: [{ pattern: /id=["']___gatsby["']|gatsby-focus-wrapper/i, weight: 95 }],
  },
  {
    name: 'Remix',
    category: 'js_framework',
    html: [{ pattern: /window\.__remixContext|__remixManifest/i, weight: 95 }],
  },
  {
    name: 'Tailwind CSS',
    category: 'js_framework',
    scripts: [{ pattern: /cdn\.tailwindcss\.com|tailwindcss/i, weight: 90 }],
    html: [{ pattern: /--tw-ring-inset|--tw-translate-x|tailwind(?:\.min)?\.css/i, weight: 85 }],
  },
  {
    name: 'Bootstrap',
    category: 'js_framework',
    scripts: [{ pattern: /bootstrap(?:\.bundle)?(?:\.min)?\.js/i, weight: 90 }],
    html: [{ pattern: /bootstrap(?:\.min)?\.css|data-bs-toggle=/i, weight: 85 }],
  },
  {
    name: 'jQuery',
    category: 'js_framework',
    scripts: [{ pattern: /jquery(?:[-.]([\d.]+))?(?:\.slim)?(?:\.min)?\.js/i, weight: 95 }],
  },

  // ===== 3. ANALYTICS & ADS (12) =====
  {
    name: 'Google Analytics 4',
    category: 'analytics_ads',
    scripts: [{ pattern: /googletagmanager\.com\/gtag\/js\?id=G-/i, weight: 95 }],
    cookies: [{ pattern: /^_ga(?:_[A-Z0-9]+)?$/i, weight: 85 }],
    html: [{ pattern: /gtag\s*\(\s*['"]config['"]\s*,\s*['"]G-[A-Z0-9]+['"]/i, weight: 95 }],
  },
  {
    name: 'Google Tag Manager',
    category: 'analytics_ads',
    scripts: [{ pattern: /googletagmanager\.com\/gtm\.js\?id=GTM-/i, weight: 95 }],
    html: [{ pattern: /googletagmanager\.com\/ns\.html\?id=GTM-|GTM-[A-Z0-9]{5,}/i, weight: 90 }],
  },
  {
    name: 'Segment',
    category: 'analytics_ads',
    scripts: [{ pattern: /cdn\.segment\.com\/analytics\.js/i, weight: 95 }],
    cookies: [{ pattern: /^ajs_(?:anonymous|user)_id$/i, weight: 90 }],
    html: [{ pattern: /analytics\.load\s*\(\s*['"][A-Za-z0-9]{16,}['"]\s*\)/i, weight: 85 }],
  },
  {
    name: 'Mixpanel',
    category: 'analytics_ads',
    scripts: [{ pattern: /cdn\.mxpnl\.com|mixpanel(?:\.min)?\.js/i, weight: 95 }],
    cookies: [{ pattern: /^mp_.*_mixpanel$/i, weight: 90 }],
    html: [{ pattern: /mixpanel\.init\s*\(/i, weight: 90 }],
  },
  {
    name: 'PostHog',
    category: 'analytics_ads',
    scripts: [{ pattern: /(?:app|us|eu)\.posthog\.com|us-assets\.i\.posthog\.com|eu-assets\.i\.posthog\.com/i, weight: 95 }],
    cookies: [{ pattern: /^ph_.*_posthog$/i, weight: 95 }],
    html: [{ pattern: /posthog\.init\s*\(/i, weight: 90 }],
  },
  {
    name: 'Amplitude',
    category: 'analytics_ads',
    scripts: [{ pattern: /cdn\.amplitude\.com/i, weight: 95 }],
    cookies: [{ pattern: /^AMP_[a-f0-9]+/i, weight: 85 }],
    html: [{ pattern: /amplitude\.getInstance|amplitude\.init\s*\(/i, weight: 85 }],
  },
  {
    name: 'Hotjar',
    category: 'analytics_ads',
    scripts: [{ pattern: /static\.hotjar\.com/i, weight: 95 }],
    cookies: [{ pattern: /^_hjSession|^_hjid$/i, weight: 90 }],
    html: [{ pattern: /window\._hjSettings|hjid\s*:/i, weight: 90 }],
  },
  {
    name: 'Microsoft Clarity',
    category: 'analytics_ads',
    scripts: [{ pattern: /clarity\.ms\/tag\//i, weight: 95 }],
    cookies: [{ pattern: /^_clck$|^_clsk$/i, weight: 90 }],
    html: [{ pattern: /clarity\.ms\/tag\//i, weight: 90 }],
  },
  {
    name: 'Plausible Analytics',
    category: 'analytics_ads',
    scripts: [{ pattern: /plausible\.io\/js\/script/i, weight: 95 }],
  },
  {
    name: 'Meta Pixel',
    category: 'analytics_ads',
    scripts: [{ pattern: /connect\.facebook\.net\/.*\/fbevents\.js/i, weight: 95 }],
    cookies: [{ pattern: /^_fbp$|^_fbc$/i, weight: 85 }],
    html: [{ pattern: /fbq\s*\(\s*['"]init['"]/i, weight: 90 }],
  },
  {
    name: 'LinkedIn Insight Tag',
    category: 'analytics_ads',
    scripts: [{ pattern: /snap\.licdn\.com\/li\.lms-analytics\/insight(?:\.min)?\.js/i, weight: 95 }],
    cookies: [{ pattern: /^li_sugr$|^bcookie$/i, weight: 75 }],
    html: [{ pattern: /_linkedin_partner_id\s*=/i, weight: 90 }],
  },
  {
    name: 'Google Ads',
    category: 'analytics_ads',
    scripts: [{ pattern: /googleadservices\.com\/pagead\/conversion|googletagmanager\.com\/gtag\/js\?id=AW-/i, weight: 95 }],
    cookies: [{ pattern: /^_gcl_au$|^_gcl_aw$/i, weight: 85 }],
    html: [{ pattern: /gtag\s*\(\s*['"]config['"]\s*,\s*['"]AW-[0-9]+['"]/i, weight: 95 }],
  },

  // ===== 4. CRM, CHAT & MARKETING AUTOMATION (12) =====
  {
    name: 'HubSpot',
    category: 'crm_chat',
    scripts: [{ pattern: /js\.hs-scripts\.com|js\.hsforms\.net|js\.usemessages\.com|js-eu1\.hs-scripts\.com/i, weight: 95 }],
    cookies: [{ pattern: /^(?:hubspotutk|__hssc|__hssrc|__hstc)$/i, weight: 95 }],
    html: [{ pattern: /hbspt\.forms\.create|hs-script-loader/i, weight: 90 }],
  },
  {
    name: 'Salesforce / Pardot',
    category: 'crm_chat',
    scripts: [{ pattern: /pi\.pardot\.com|cdn\.salesforce\.com|force\.com\/embeddedservice/i, weight: 95 }],
    cookies: [{ pattern: /^visitor_id\d+$|^lpv\d+$/i, weight: 75 }],
    html: [{ pattern: /piAId\s*=|piCId\s*=|embedded_svc\.init/i, weight: 90 }],
  },
  {
    name: 'Intercom',
    category: 'crm_chat',
    scripts: [{ pattern: /widget\.intercom\.io|js\.intercomcdn\.com/i, weight: 95 }],
    cookies: [{ pattern: /^intercom-(?:id|session)-/i, weight: 95 }],
    html: [{ pattern: /window\.intercomSettings|Intercom\s*\(\s*['"]boot['"]/i, weight: 90 }],
  },
  {
    name: 'Drift',
    category: 'crm_chat',
    scripts: [{ pattern: /js\.driftt\.com/i, weight: 95 }],
    cookies: [{ pattern: /^driftt_aid$|^drift_campaign_refresh$/i, weight: 90 }],
    html: [{ pattern: /drift\.load\s*\(/i, weight: 90 }],
  },
  {
    name: 'Zendesk',
    category: 'crm_chat',
    scripts: [{ pattern: /static\.zdassets\.com|ekr\.zdassets\.com|assets\.zendesk\.com/i, weight: 95 }],
    cookies: [{ pattern: /^__zlcmid$|^_zendesk_/i, weight: 90 }],
    html: [{ pattern: /ze-snippet|zE\s*\(\s*['"]webWidget/i, weight: 90 }],
  },
  {
    name: 'Crisp Chat',
    category: 'crm_chat',
    scripts: [{ pattern: /client\.crisp\.chat/i, weight: 95 }],
    cookies: [{ pattern: /^crisp-client/i, weight: 95 }],
    html: [{ pattern: /\$crisp|CRISP_WEBSITE_ID/i, weight: 90 }],
  },
  {
    name: 'Freshchat / Freshdesk',
    category: 'crm_chat',
    scripts: [{ pattern: /wchat\.freshchat\.com|widget\.freshworks\.com/i, weight: 95 }],
    html: [{ pattern: /fcWidget\.init|FreshworksWidget/i, weight: 90 }],
  },
  {
    name: 'Marketo',
    category: 'crm_chat',
    scripts: [{ pattern: /munchkin\.marketo\.net|app-[a-z0-9]+\.marketo\.com/i, weight: 95 }],
    cookies: [{ pattern: /^_mkto_trk$/i, weight: 95 }],
    html: [{ pattern: /Munchkin\.init\s*\(|MktoForms2/i, weight: 90 }],
  },
  {
    name: 'Klaviyo',
    category: 'crm_chat',
    scripts: [{ pattern: /static\.klaviyo\.com/i, weight: 95 }],
    cookies: [{ pattern: /^__kla_id$/i, weight: 95 }],
    html: [{ pattern: /_learnq|klaviyo\.js/i, weight: 85 }],
  },
  {
    name: 'Mailchimp',
    category: 'crm_chat',
    scripts: [{ pattern: /chimpstatic\.com|list-manage\.com/i, weight: 95 }],
    html: [{ pattern: /list-manage\.com\/subscribe|mc-embedded-subscribe/i, weight: 90 }],
  },
  {
    name: 'ActiveCampaign',
    category: 'crm_chat',
    scripts: [{ pattern: /diffuser-cdn\.app-us1\.com|trackcmp\.net/i, weight: 95 }],
    html: [{ pattern: /vgo\s*\(\s*['"]setAccount['"]/i, weight: 85 }],
  },
  {
    name: 'Tawk.to',
    category: 'crm_chat',
    scripts: [{ pattern: /embed\.tawk\.to/i, weight: 95 }],
    html: [{ pattern: /Tawk_API/i, weight: 90 }],
  },

  // ===== 5. PAYMENT GATEWAYS & BILLING (8) =====
  {
    name: 'Stripe',
    category: 'payments',
    scripts: [{ pattern: /js\.stripe\.com\/v\d|checkout\.stripe\.com/i, weight: 95 }],
    cookies: [{ pattern: /^__stripe_(?:mid|sid)$/i, weight: 95 }],
    html: [{ pattern: /Stripe\s*\(\s*['"]pk_(?:live|test)_|stripe-pricing-table/i, weight: 95 }],
  },
  {
    name: 'PayPal',
    category: 'payments',
    scripts: [{ pattern: /paypal\.com\/sdk\/js|paypalobjects\.com/i, weight: 95 }],
    html: [{ pattern: /paypal\.Buttons\s*\(|paypal\.com\/checkoutnow/i, weight: 90 }],
  },
  {
    name: 'Braintree',
    category: 'payments',
    scripts: [{ pattern: /js\.braintreegateway\.com/i, weight: 95 }],
  },
  {
    name: 'Adyen',
    category: 'payments',
    scripts: [{ pattern: /checkoutshopper-(?:live|test)\.adyen\.com/i, weight: 95 }],
  },
  {
    name: 'Paddle',
    category: 'payments',
    scripts: [{ pattern: /cdn\.paddle\.com\/paddle\//i, weight: 95 }],
    html: [{ pattern: /Paddle\.Setup\s*\(|Paddle\.Initialize\s*\(/i, weight: 90 }],
  },
  {
    name: 'Chargebee',
    category: 'payments',
    scripts: [{ pattern: /js\.chargebee\.com\/v2\/chargebee\.js/i, weight: 95 }],
    html: [{ pattern: /Chargebee\.init\s*\(/i, weight: 90 }],
  },
  {
    name: 'Lemon Squeezy',
    category: 'payments',
    scripts: [{ pattern: /assets\.lemonsqueezy\.com\/lemon\.js/i, weight: 95 }],
    html: [{ pattern: /lemonsqueezy\.com\/checkout|lemonsqueezy-button/i, weight: 90 }],
  },
  {
    name: 'Square',
    category: 'payments',
    scripts: [{ pattern: /(?:sandbox\.)?web\.squarecdn\.com\/v1\/square\.js|js\.squareup\.com/i, weight: 95 }],
  },

  // ===== 6. CDN, HOSTING & INFRASTRUCTURE (10) =====
  {
    name: 'Cloudflare',
    category: 'cdn_hosting',
    headers: [
      { name: 'cf-ray', pattern: /.+/, weight: 95 },
      { name: 'server', pattern: /^cloudflare/i, weight: 95 },
      { name: 'cf-cache-status', pattern: /.+/, weight: 90 },
    ],
    cookies: [{ pattern: /^(?:__cf_bm|cf_clearance|__cflb)$/i, weight: 95 }],
    scripts: [{ pattern: /static\.cloudflareinsights\.com\/beacon/i, weight: 85 }],
  },
  {
    name: 'Vercel',
    category: 'cdn_hosting',
    headers: [
      { name: 'x-vercel-id', pattern: /.+/, weight: 95 },
      { name: 'server', pattern: /^vercel/i, weight: 95 },
      { name: 'x-vercel-cache', pattern: /.+/, weight: 90 },
    ],
    scripts: [{ pattern: /_vercel\/insights\/script\.js/i, weight: 90 }],
  },
  {
    name: 'Netlify',
    category: 'cdn_hosting',
    headers: [
      { name: 'x-nf-request-id', pattern: /.+/, weight: 95 },
      { name: 'server', pattern: /^netlify/i, weight: 95 },
    ],
  },
  {
    name: 'AWS CloudFront',
    category: 'cdn_hosting',
    headers: [
      { name: 'x-amz-cf-id', pattern: /.+/, weight: 95 },
      { name: 'x-amz-cf-pop', pattern: /.+/, weight: 95 },
      { name: 'via', pattern: /cloudfront/i, weight: 90 },
    ],
  },
  {
    name: 'Fastly',
    category: 'cdn_hosting',
    headers: [
      { name: 'x-fastly-request-id', pattern: /.+/, weight: 95 },
      { name: 'x-served-by', pattern: /^cache-/i, weight: 85 },
      { name: 'via', pattern: /varnish/i, weight: 40 },
    ],
  },
  {
    name: 'Akamai',
    category: 'cdn_hosting',
    headers: [
      { name: 'x-akamai-transformed', pattern: /.+/, weight: 95 },
      { name: 'server', pattern: /akamaighost/i, weight: 95 },
      { name: 'x-akamai-request-id', pattern: /.+/, weight: 95 },
    ],
    cookies: [{ pattern: /^ak_bmsc$|^bm_sz$/i, weight: 90 }],
  },
  {
    name: 'Render',
    category: 'cdn_hosting',
    headers: [{ name: 'x-render-origin-server', pattern: /.+/, weight: 95 }],
  },
  {
    name: 'Fly.io',
    category: 'cdn_hosting',
    headers: [
      { name: 'fly-request-id', pattern: /.+/, weight: 95 },
      { name: 'server', pattern: /^fly\//i, weight: 95 },
    ],
  },
  {
    name: 'GitHub Pages',
    category: 'cdn_hosting',
    headers: [
      { name: 'x-github-request-id', pattern: /.+/, weight: 95 },
      { name: 'server', pattern: /^github\.com$/i, weight: 95 },
    ],
  },
  {
    name: 'Nginx',
    category: 'cdn_hosting',
    headers: [{ name: 'server', pattern: /nginx(?:\/([\d.]+))?/i, weight: 90 }],
  },
];

function extractCookieNames(cookies: string[]): string[] {
  const names: string[] = [];
  for (const raw of cookies) {
    const first = raw.split(';')[0]?.trim();
    const eq = first?.indexOf('=');
    const name = eq && eq > 0 ? first.slice(0, eq).trim() : first;
    if (name) names.push(name);
  }
  return names;
}

export async function detectTechStack(
  args: Args<'detect_tech_stack'>,
  fetchFn: SafeFetchFn = safeFetch,
) {
  const isOffline = !args.url;
  let targetUrl: URL;
  let finalUrl: string;
  let statusCode = 200;
  let html = args.html ?? '';
  const headers: Record<string, string> = {};
  let cookies: string[] = args.cookies ? [...args.cookies] : [];

  if (isOffline) {
    targetUrl = parseAndValidatePublicUrl(args.baseUrl ?? 'https://example.com/');
    finalUrl = targetUrl.href;
    for (const [k, v] of Object.entries(args.headers ?? {})) {
      headers[k.toLowerCase()] = v;
      if (k.toLowerCase() === 'set-cookie') cookies.push(v);
    }
  } else {
    if (!args.url) throw new InputError('Provide url, inline html, or headers');
    targetUrl = parseAndValidatePublicUrl(args.url);
    const res = await fetchFn(targetUrl.href, {
      timeoutMs: args.timeoutMs,
      maxBytes: 2_000_000,
    });
    finalUrl = res.finalUrl;
    statusCode = res.statusCode;
    html = res.body;
    Object.assign(headers, res.headers);
    cookies = [...res.setCookies, ...cookies];
  }

  const parsed = parseHtmlDocument(html);
  const cookieNames = extractCookieNames(cookies);
  const scriptAndStyleUrls = [...parsed.scriptSrcs, ...parsed.stylesheets, ...parsed.iframes];
  const htmlSearchCorpus = `${html.slice(0, 350_000)}\n${parsed.inlineScripts.join('\n')}`;

  const detected: DetectedTechnology[] = [];

  for (const rule of TECH_CATALOG) {
    const evidence: TechEvidence[] = [];
    let maxWeight = 0;
    let totalBonus = 0;
    let version: string | null = null;

    const record = (source: TechEvidence['source'], detail: string, weight: number, match?: RegExpMatchArray) => {
      evidence.push({ source, detail: detail.slice(0, 180) });
      if (weight > maxWeight) maxWeight = weight;
      else totalBonus += Math.min(10, Math.round(weight * 0.15));
      if (!version && match?.[1]) version = match[1];
    };

    for (const hRule of rule.headers ?? []) {
      const val = headers[hRule.name.toLowerCase()];
      if (val) {
        const m = val.match(hRule.pattern);
        if (m) record('header', `${hRule.name}: ${val}`, hRule.weight ?? 85, m);
      }
    }

    for (const gRule of rule.metaGenerator ?? []) {
      for (const gen of parsed.metaGenerator) {
        const m = gen.match(gRule.pattern);
        if (m) record('meta', `meta[name=generator]: ${gen}`, gRule.weight ?? 95, m);
      }
    }

    for (const mRule of rule.metaTag ?? []) {
      const vals = parsed.metaTags[mRule.name.toLowerCase()] ?? [];
      for (const val of vals) {
        const m = val.match(mRule.pattern);
        if (m) record('meta', `meta[${mRule.name}]: ${val}`, mRule.weight ?? 90, m);
      }
    }

    for (const sRule of rule.scripts ?? []) {
      const matchedUrl = scriptAndStyleUrls.find((u) => sRule.pattern.test(u));
      if (matchedUrl) {
        const m = matchedUrl.match(sRule.pattern) ?? undefined;
        record('script', matchedUrl, sRule.weight ?? 90, m);
      }
    }

    for (const cRule of rule.cookies ?? []) {
      const matchedCookie = cookieNames.find((c) => cRule.pattern.test(c));
      if (matchedCookie) {
        record('cookie', `Set-Cookie: ${matchedCookie}`, cRule.weight ?? 85);
      }
    }

    for (const htmlRule of rule.html ?? []) {
      const m = htmlSearchCorpus.match(htmlRule.pattern);
      if (m) {
        record('html', `Pattern matched: ${m[0]}`, htmlRule.weight ?? 85, m);
      }
    }

    if (evidence.length > 0) {
      const confidenceScore = Math.min(100, maxWeight + totalBonus);
      const confidence: DetectedTechnology['confidence'] =
        confidenceScore >= 85 ? 'high' : confidenceScore >= 60 ? 'medium' : 'low';
      detected.push({
        name: rule.name,
        category: rule.category,
        confidence,
        confidenceScore,
        version,
        evidence: evidence.slice(0, 5),
      });
    }
  }

  detected.sort((a, b) => b.confidenceScore - a.confidenceScore || a.name.localeCompare(b.name));

  const byCategory: Record<TechCategory, string[]> = {
    cms: [],
    js_framework: [],
    analytics_ads: [],
    crm_chat: [],
    payments: [],
    cdn_hosting: [],
  };
  for (const tech of detected) {
    byCategory[tech.category].push(tech.name);
  }

  const finalParsedUrl = parseAndValidatePublicUrl(finalUrl);
  const domain = finalParsedUrl.hostname.toLowerCase().replace(/^www\./, '');

  return {
    target: domain,
    url: targetUrl.href,
    finalUrl,
    statusCode,
    mode: isOffline ? ('offline' as const) : ('live' as const),
    verdict: detected.length > 0 ? `${detected.length}_detected` : 'none_detected',
    totalDetected: detected.length,
    catalogSize: TECH_CATALOG.length,
    categories: byCategory,
    technologies: detected,
    summary: {
      totalDetected: detected.length,
      cms: byCategory.cms,
      jsFrameworks: byCategory.js_framework,
      analyticsAds: byCategory.analytics_ads,
      crmChat: byCategory.crm_chat,
      payments: byCategory.payments,
      cdnHosting: byCategory.cdn_hosting,
    },
  };
}
