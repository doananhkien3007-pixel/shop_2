# Élan
Independent storefront. Run npm ci and npm run build, then serve dist/ with a static HTTP server. Vercel builds the same directory. Browse the catalogue without credentials. Stripe credentials enable checkout.

Update catalog.json for products. Prices are in GBP pence. Use unique numeric IDs, sizes XS through XL and local photos in assets/. Sections and snippets use LiquidJS at build time. Browser code is in src/.

Sample catalogue only. The bag is stored in this browser. Customer reviews and newsletter delivery are not connected. Replace sample content and remove noindex before launch.

## Stripe Checkout

Vercel serves the site from `dist/` and runs `api/checkout.js` and
`api/stripe-webhook.js`. Checkout is enabled only when the API key and webhook
signing secret are configured.

### Sandbox setup

1. Select the **tulip-treasures.store Sandbox** in Stripe Dashboard.
2. Create a restricted test API key with Checkout Sessions read/write access
   and Payment Method Configurations read access for the product page's
   payment options.
   Add it as the sensitive, server-only Vercel variable `STRIPE_SECRET_KEY`.
3. Deploy the site and create a **snapshot** webhook endpoint in Stripe
   Workbench pointing to `https://YOUR-STOREFRONT-DOMAIN/api/stripe-webhook`.
   The endpoint must be publicly reachable by Stripe (not behind Vercel
   deployment protection). Select these events:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
4. Add the endpoint's signing secret as the sensitive Vercel variable
   `STRIPE_WEBHOOK_SECRET` and redeploy. Set `STRIPE_MODE=test` to document
   the intended mode. Do not use a live API key for Sandbox.
5. Set `CHECKOUT_SITE_URL` to the exact storefront origin (no path). Vercel
   deployment and branch URLs are also accepted as checkout redirect origins.
   Never put secrets in source code, generated storefront files or Git.

The server prices each variant in GBP from `catalog.json`, collects shipping
addresses in the UK and US, and opens Stripe's hosted checkout. A sandbox test can
use the standard Stripe test card `4242 4242 4242 4242`, a future expiry
and any three-digit CVC. Test checkouts omit shipping charges unless you set
`STRIPE_SHIPPING_RATE`. The payment is confirmed on the bag page only after a
signature-verified webhook records confirmation on the paid Checkout Session's
metadata. Checkout Sessions in Stripe Dashboard are the durable payment records.
Replayed webhooks do not create duplicate orders.

The product page and quick view include **Buy now**, which checks out the
selected size and quantity without changing the shopping bag. Payment labels
below this button reflect the enabled methods in the direct account's default
Stripe configuration. Stripe decides actual availability for each customer's
country, currency, order amount and device. If the configuration cannot be read,
checkout still works without advertising unverified payment options.

Run `npm test` for checkout and webhook tests and `npm run build` to build
the storefront. The tests use mocked Stripe API calls and real Stripe webhook
signature verification, not real transactions. Use Vercel dev rather than a
static server to test API routes locally.

For live payments, first replace the sample catalogue and configure delivery
rates and taxes for the storefront. Set a live `STRIPE_SECRET_KEY`,
`STRIPE_MODE=live`, a separate live `STRIPE_WEBHOOK_SECRET`,
`CHECKOUT_SITE_URL` and the Stripe GBP shipping rate ID in
`STRIPE_SHIPPING_RATE` on the Vercel Production environment. Set
`STRIPE_AUTOMATIC_TAX=true` only after configuring Stripe Tax and activating
the applicable tax registrations.
Review paid Checkout Sessions in Stripe Dashboard for manual fulfillment.
Automated fulfillment, inventory reservations, and a separate order database
are outside this integration.
