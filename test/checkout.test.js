const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const Stripe = require('stripe');
const { makeCheckoutHandler } = require('../lib/checkout');
const { makeWebhookHandler } = require('../lib/stripe-webhook');

const env = {
  STRIPE_SECRET_KEY: 'rk_test_' + 'placeholder',
  STRIPE_WEBHOOK_SECRET: 'whsec_' + 'placeholder',
  CHECKOUT_SITE_URL: 'https://shop.example.com',
};
const sessionId = 'cs_test_12345678901234567890';
const attempt = 'fb44fc9a-0544-45f8-8b99-1cb0f707598a';
const stripeSDK = new Stripe(env.STRIPE_SECRET_KEY);

function response() {
  return {
    statusCode: 200,
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function checkoutRequest(items = [{ id: 101, quantity: 2 }]) {
  return {
    method: 'POST',
    headers: { origin: env.CHECKOUT_SITE_URL, 'content-type': 'application/json' },
    body: { items, attempt },
  };
}

function fakeStripe(overrides = {}) {
  const session = {
    id: sessionId,
    object: 'checkout.session',
    mode: 'payment',
    status: 'open',
    payment_status: 'unpaid',
    livemode: false,
    currency: 'gbp',
    amount_total: 33600,
    url: 'https://checkout.stripe.com/c/pay/test',
    metadata: { storefront: 'elan-storefront' },
    ...overrides,
  };
  const calls = { updates: [] };
  const stripe = {
    webhooks: stripeSDK.webhooks,
    checkout: { sessions: {
      async create(params, options) { calls.create = { params, options }; return { id: sessionId }; },
      async retrieve() { return session; },
      async update(id, params, options) {
        calls.updates.push({ id, params, options });
        Object.assign(session.metadata, params.metadata);
        return session;
      },
    } },
  };
  return { stripe, session, calls };
}

function webhookRequest(session, eventType, changes = {}) {
  const payload = JSON.stringify({
    id: 'evt_mock',
    type: eventType,
    livemode: false,
    data: { object: session },
    ...changes,
  });
  const req = Readable.from([Buffer.from(payload)]);
  req.method = 'POST';
  req.headers = {
    'stripe-signature': stripeSDK.webhooks.generateTestHeaderString({
      payload, secret: env.STRIPE_WEBHOOK_SECRET,
    }),
  };
  return req;
}

test('checkout is unavailable without webhook secret', async () => {
  const res = response();
  await makeCheckoutHandler({ ...env, STRIPE_WEBHOOK_SECRET: '' })(checkoutRequest(), res);
  assert.equal(res.statusCode, 503);
});

test('checkout rejects missing, unavailable and invalid variants', async () => {
  const mock = fakeStripe();
  const handler = makeCheckoutHandler(env, () => mock.stripe);
  for (const items of [[], [{ id: 999, quantity: 1 }], [{ id: 104, quantity: 1 }], [{ id: 101, quantity: 21 }]]) {
    const res = response();
    await handler(checkoutRequest(items), res);
    assert.equal(res.statusCode, 400);
  }
  assert.equal(mock.calls.create, undefined);
});

test('checkout uses catalog GBP price and quantity, not browser-supplied prices', async () => {
  const mock = fakeStripe();
  const req = checkoutRequest([{ id: 101, quantity: 2, price: 1 }]);
  const res = response();
  await makeCheckoutHandler(env, () => mock.stripe)(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.url, mock.session.url);
  const { params, options } = mock.calls.create;
  assert.equal(params.line_items[0].price_data.unit_amount, 16800);
  assert.equal(params.line_items[0].price_data.currency, 'gbp');
  assert.equal(params.line_items[0].quantity, 2);
  assert.equal(params.line_items[0].price_data.product_data.metadata.sku, 'ELAN-1-S');
  assert.equal(params.payment_method_types, undefined);
  assert.equal(options.idempotencyKey, 'elan-storefront:' + attempt);
});

test('checkout rejects a foreign origin', async () => {
  const req = checkoutRequest();
  req.headers.origin = 'https://other.example.com';
  const res = response();
  await makeCheckoutHandler(env)(req, res);
  assert.equal(res.statusCode, 403);
});

test('completed sessions go to status page, not another Stripe payment', async () => {
  const mock = fakeStripe({ status: 'complete', payment_status: 'paid' });
  const res = response();
  await makeCheckoutHandler(env, () => mock.stripe)(checkoutRequest(), res);
  assert.deepEqual(res.body, { id: sessionId, completed: true });
});

test('paid status waits for signature-verified webhook confirmation', async () => {
  const mock = fakeStripe({ status: 'complete', payment_status: 'paid' });
  const checkout = makeCheckoutHandler(env, () => mock.stripe);
  const webhook = makeWebhookHandler(env, () => mock.stripe);
  const request = { method: 'GET', query: { session_id: sessionId } };
  const pending = response();
  await checkout(request, pending);
  assert.equal(pending.body.paid, false);
  assert.equal(pending.body.status, 'processing');
  const signed = response();
  await webhook(webhookRequest(mock.session, 'checkout.session.completed'), signed);
  assert.equal(signed.statusCode, 200);
  const paid = response();
  await checkout(request, paid);
  assert.equal(paid.body.paid, true);
  assert.equal(paid.body.total, 33600);
  await webhook(webhookRequest(mock.session, 'checkout.session.completed'), response());
  assert.equal(mock.calls.updates.length, 1);
});

test('webhook rejects tampered signature', async () => {
  const mock = fakeStripe({ status: 'complete', payment_status: 'paid' });
  const req = webhookRequest(mock.session, 'checkout.session.completed');
  req.headers['stripe-signature'] += 'tampered';
  const res = response();
  await makeWebhookHandler(env, () => mock.stripe)(req, res);
  assert.equal(res.statusCode, 400);
  assert.equal(mock.calls.updates.length, 0);
});

test('async payment remains pending until success and handles failed payments', async () => {
  const mock = fakeStripe({ status: 'complete' });
  const webhook = makeWebhookHandler(env, () => mock.stripe);
  await webhook(webhookRequest(mock.session, 'checkout.session.completed'), response());
  assert.equal(mock.calls.updates.length, 0);
  await webhook(webhookRequest(mock.session, 'checkout.session.async_payment_failed'), response());
  assert.equal(mock.session.metadata.payment_failed, 'true');
  const failed = response();
  await makeCheckoutHandler(env, () => mock.stripe)({ method: 'GET', query: { session_id: sessionId } }, failed);
  assert.equal(failed.body.status, 'failed');
  mock.session.payment_status = 'paid';
  await webhook(webhookRequest(mock.session, 'checkout.session.async_payment_succeeded'), response());
  assert.equal(mock.session.metadata.payment_webhook, 'confirmed');
});

test('webhook ignores different storefronts and live events in Sandbox', async () => {
  const mock = fakeStripe({ status: 'complete', payment_status: 'paid' });
  const webhook = makeWebhookHandler(env, () => mock.stripe);
  await webhook(webhookRequest(mock.session, 'checkout.session.completed', { livemode: true }), response());
  await webhook(webhookRequest({ ...mock.session, metadata: { storefront: 'other' } }, 'checkout.session.completed'), response());
  assert.equal(mock.calls.updates.length, 0);
});

test('webhook asks Stripe to retry if recording confirmation fails', async () => {
  const mock = fakeStripe({ status: 'complete', payment_status: 'paid' });
  mock.stripe.checkout.sessions.update = async () => { throw Error('Unavailable'); };
  const res = response();
  await makeWebhookHandler(env, () => mock.stripe)(webhookRequest(mock.session, 'checkout.session.completed'), res);
  assert.equal(res.statusCode, 500);
});
