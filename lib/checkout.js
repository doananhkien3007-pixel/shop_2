const Stripe = require('stripe');
const { catalogue, productVariants } = require('./catalog');

const productsByVariant = new Map(catalogue.flatMap(product =>
  productVariants(product).map(variant => [variant.id, { product, variant }])
));

const checkoutMarker = 'elan-storefront';
const integrationIdentifier = 'elan-checkout-mvtrqkps';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const displayedMethods = [
  ['card', 'Cards'], ['apple_pay', 'Apple Pay'], ['google_pay', 'Google Pay'],
  ['link', 'Link'], ['klarna', 'Klarna'], ['paypal', 'PayPal'],
  ['afterpay_clearpay', 'Clearpay'], ['affirm', 'Affirm'],
  ['amazon_pay', 'Amazon Pay'], ['revolut_pay', 'Revolut Pay'],
  ['pay_by_bank', 'Pay by bank'],
];

async function enabledPaymentMethods(stripe, live) {
  const configurations = await stripe.paymentMethodConfigurations.list({ active: true, limit: 100 });
  const config = configurations.data.find(item =>
    item.active && item.is_default && item.livemode === live &&
    item.application == null && item.parent == null
  );
  if (!config) return [];
  return displayedMethods.filter(([key]) =>
    config[key]?.available === true && config[key]?.display_preference?.value === 'on'
  ).map(([key, label]) => ({ key, label }));
}

function stripeCredentials(env) {
  const key = env.STRIPE_SECRET_KEY?.trim();
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET?.trim();
  const live = /^(sk|rk)_live_/.test(key);
  if ((!live && !/^(sk|rk)_test_/.test(key)) || !/^whsec_/.test(webhookSecret)) return null;
  if (live && (env.VERCEL_ENV !== 'production' || env.STRIPE_MODE !== 'live')) return null;
  return { key, live, webhookSecret };
}

function createStripeClient(key) {
  return new Stripe(key, { timeout: 8000, maxNetworkRetries: 1 });
}

function checkoutSettings(env) {
  const credentials = stripeCredentials(env);
  if (!credentials) return null;
  const { live } = credentials;
  const production = env.VERCEL_ENV === 'production';
  const shippingRate = env.STRIPE_SHIPPING_RATE;
  if (live && (!production || env.STRIPE_MODE !== 'live' || !env.CHECKOUT_SITE_URL || !/^shr_[a-zA-Z0-9]+$/.test(shippingRate))) {
    return null;
  }
  const allowedOrigins = [
    env.CHECKOUT_SITE_URL,
    env.VERCEL_URL && 'https://' + env.VERCEL_URL,
    env.VERCEL_BRANCH_URL && 'https://' + env.VERCEL_BRANCH_URL,
    production && env.VERCEL_PROJECT_PRODUCTION_URL && 'https://' + env.VERCEL_PROJECT_PRODUCTION_URL,
  ].filter(Boolean).map(value => {
    try {
      const url = new URL(value);
      const local = !live && ['localhost', '127.0.0.1'].includes(url.hostname);
      return url.protocol === 'https:' || (local && url.protocol === 'http:') ? url.origin : null;
    } catch {
      return null;
    }
  }).filter(Boolean);
  if (allowedOrigins.length === 0) return null;
  return { ...credentials, allowedOrigins, shippingRate, automaticTax: env.STRIPE_AUTOMATIC_TAX === 'true' };
}

function checkoutItems(items) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 50) return null;
  const seen = new Set();
  const lineItems = [];
  for (const item of items) {
    const entry = productsByVariant.get(item?.id);
    if (!Number.isSafeInteger(item?.id) || seen.has(item.id) ||
        !entry?.variant.available || !Number.isSafeInteger(item.quantity) ||
        item.quantity < 1 || item.quantity > 20) {
      return null;
    }
    seen.add(item.id);
    const { product, variant } = entry;
    lineItems.push({
      quantity: item.quantity,
      price_data: {
        currency: 'gbp',
        unit_amount: variant.price,
        product_data: {
          name: product.title,
          description: variant.title,
          metadata: { sku: variant.sku, variant_id: String(variant.id) },
        },
      },
    });
  }
  return lineItems;
}

function makeCheckoutHandler(env = process.env, makeStripe = createStripeClient) {
  let methodsCache;
  return async function checkout(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.method !== 'POST' && req.method !== 'GET') {
      res.setHeader('Allow', 'GET, POST');
      return res.status(405).json({ error: 'Method not allowed.' });
    }

    const settings = checkoutSettings(env);
    const sessionId = req.query?.session_id;
    if (req.method === 'GET' && sessionId === undefined) {
      const mode = !settings ? 'unavailable' : settings.live ? 'live' : 'test';
      if (req.query?.payment_methods !== '1' || !settings) {
        return res.status(200).json({ mode });
      }
      // Only public method labels are exposed. Checkout still determines
      // eligibility for the customer's country, amount and device.
      try {
        if (!methodsCache || methodsCache.expiresAt <= Date.now()) {
          const methods = await enabledPaymentMethods(makeStripe(settings.key), settings.live);
          methodsCache = { methods, expiresAt: Date.now() + 60_000 };
        }
        return res.status(200).json({ mode, methods: methodsCache.methods });
      } catch {
        // A restricted key without configuration-read permission must not
        // prevent purchases or cause unverified payment badges to appear.
        return res.status(200).json({ mode, methods: [] });
      }
    }
    if (!settings) {
      return res.status(503).json({ error: 'Checkout is unavailable. Your bag has been saved.' });
    }

    if (req.method === 'POST') {
      const origin = req.headers.origin;
      if (!settings.allowedOrigins.includes(origin)) {
        return res.status(403).json({ error: 'Open checkout from the storefront.' });
      }
      if (!req.headers['content-type']?.startsWith('application/json')) {
        return res.status(415).json({ error: 'Expected a JSON request.' });
      }
      let body;
      try {
        body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      } catch {
        return res.status(400).json({ error: 'Invalid checkout request.' });
      }
      const lineItems = checkoutItems(body?.items);
      if (!lineItems || typeof body?.attempt !== 'string' || !uuidPattern.test(body.attempt)) {
        return res.status(400).json({ error: 'Check the sizes and quantities in your bag. Checkout supports up to 20 of each size.' });
      }
      const direct = body.source === 'buy_now';
      if ((body.source !== undefined && !['bag', 'buy_now'].includes(body.source)) ||
          (direct && body.items.length !== 1)) {
        return res.status(400).json({ error: 'Invalid checkout selection.' });
      }
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 480) : '';
      const metadata = { storefront: checkoutMarker };
      if (direct) metadata.checkout_source = 'buy_now';
      if (note) metadata.order_note = note;
      const cancelPath = direct
        ? '/product.html?' + new URLSearchParams({
          piece: productsByVariant.get(body.items[0].id).product.handle,
          variant: String(body.items[0].id),
          checkout: 'cancelled',
        })
        : '/bag.html?checkout=cancelled';
      const parameters = {
        mode: 'payment',
        integration_identifier: integrationIdentifier,
        line_items: lineItems,
        client_reference_id: body.attempt,
        metadata,
        payment_intent_data: { metadata },
        shipping_address_collection: { allowed_countries: ['GB', 'US'] },
        success_url: origin + '/bag.html?session_id={CHECKOUT_SESSION_ID}',
        cancel_url: origin + cancelPath,
      };
      if (settings.shippingRate) parameters.shipping_options = [{ shipping_rate: settings.shippingRate }];
      if (settings.automaticTax) parameters.automatic_tax = { enabled: true };

      try {
        const stripe = makeStripe(settings.key);
        const created = await stripe.checkout.sessions.create(parameters, {
          idempotencyKey: checkoutMarker + ':' + body.attempt,
        });
        // An idempotent retry can return the original creation response even
        // after payment. Retrieve the current state before redirecting.
        const session = await stripe.checkout.sessions.retrieve(created.id);
        if (session.livemode !== settings.live) {
          return res.status(502).json({ error: 'Could not open Stripe Checkout.' });
        }
        if (session.status === 'complete') {
          const retryable = session.payment_status === 'unpaid' && session.metadata?.payment_failed === 'true';
          if (retryable) {
            return res.status(409).json({ error: 'The previous payment failed. Please try again.', restart: true });
          }
          return res.status(200).json({ id: session.id, completed: true });
        }
        if (session.status !== 'open' || !session.url) {
          return res.status(409).json({ error: 'This checkout session has closed. Please try again.', restart: true });
        }
        return res.status(200).json({ id: session.id, url: session.url });
      } catch (error) {
        console.warn('Stripe Checkout create failed', error.type || error.name, error.code || '');
        const idempotencyConflict = error.type === 'StripeIdempotencyError';
        return res.status(idempotencyConflict ? 409 : 502).json({
          error: 'Could not open Stripe Checkout. Please try again.',
          restart: idempotencyConflict,
        });
      }
    }

    if (typeof sessionId !== 'string' || !/^cs_(test|live)_[A-Za-z0-9]{12,160}$/.test(sessionId)) {
      return res.status(400).json({ error: 'Invalid checkout reference.' });
    }
    try {
      const session = await makeStripe(settings.key).checkout.sessions.retrieve(sessionId);
      if (session.metadata?.storefront !== checkoutMarker || settings.live !== session.livemode) {
        return res.status(404).json({ error: 'Checkout session not found.' });
      }
      const paid = session.status === 'complete' && session.payment_status === 'paid' &&
        session.metadata?.payment_webhook === 'confirmed';
      const failed = session.status === 'expired' ||
        (session.payment_status === 'unpaid' && session.metadata?.payment_failed === 'true');
      const processing = !paid && !failed && session.status === 'complete';
      return res.status(200).json({
        paid,
        status: paid ? 'paid' : failed ? 'failed' : processing ? 'processing' : 'open',
        mode: session.livemode ? 'live' : 'test',
        ...(paid ? { total: session.amount_total, currency: session.currency } : {}),
      });
    } catch (error) {
      console.warn('Stripe Checkout lookup failed', error.type || error.name, error.code || '');
      if (error.code === 'resource_missing') {
        return res.status(404).json({ error: 'Checkout session not found.' });
      }
      return res.status(502).json({ error: 'Could not verify your payment. Please reload this page.' });
    }
  };
}

module.exports = { makeCheckoutHandler, stripeCredentials, createStripeClient, checkoutMarker };
