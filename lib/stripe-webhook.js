const { stripeCredentials, createStripeClient, checkoutMarker } = require('./checkout');

const acceptedEvents = new Set([
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
]);

// Stripe signs the original bytes. Do not access req.body or parse JSON first.
async function readRawBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    if (size > 1024 * 1024) throw new Error('Payload too large');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function makeWebhookHandler(env = process.env, makeStripe = createStripeClient) {
  return async function webhook(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'Method not allowed.' });
    }
    const settings = stripeCredentials(env);
    if (!settings) return res.status(503).json({ error: 'Webhook is unavailable.' });
    const signature = req.headers['stripe-signature'];
    if (typeof signature !== 'string') {
      return res.status(400).json({ error: 'Missing Stripe signature.' });
    }

    const stripe = makeStripe(settings.key);
    let event;
    try {
      event = stripe.webhooks.constructEvent(await readRawBody(req), signature, settings.webhookSecret);
    } catch {
      return res.status(400).json({ error: 'Invalid webhook signature or payload.' });
    }

    const snapshot = event.data?.object;
    if (!acceptedEvents.has(event.type) || event.livemode !== settings.live ||
        snapshot?.metadata?.storefront !== checkoutMarker || snapshot?.object !== 'checkout.session') {
      return res.status(200).json({ received: true });
    }

    try {
      // Read the current Session to avoid acting on delayed or out-of-order events.
      const session = await stripe.checkout.sessions.retrieve(snapshot.id);
      if (session.livemode !== settings.live || session.metadata?.storefront !== checkoutMarker ||
          session.mode !== 'payment') {
        return res.status(200).json({ received: true });
      }

      // Save confirmation on Stripe itself. This survives Vercel function
      // restarts and repeated deliveries without requiring an order database.
      if (session.status === 'complete' && session.payment_status === 'paid') {
        if (session.metadata.payment_webhook !== 'confirmed') {
          await stripe.checkout.sessions.update(session.id, {
            metadata: { payment_webhook: 'confirmed' },
          }, { idempotencyKey: checkoutMarker + ':webhook-paid:' + session.id });
        }
      } else if (event.type === 'checkout.session.async_payment_failed' &&
          session.payment_status === 'unpaid' && session.metadata.payment_failed !== 'true') {
        await stripe.checkout.sessions.update(session.id, {
          metadata: { payment_failed: 'true' },
        }, { idempotencyKey: checkoutMarker + ':webhook-failed:' + session.id });
      }
      return res.status(200).json({ received: true });
    } catch {
      // A non-2xx response asks Stripe to retry instead of losing the event.
      return res.status(500).json({ error: 'Could not record payment confirmation.' });
    }
  };
}

module.exports = { makeWebhookHandler };
