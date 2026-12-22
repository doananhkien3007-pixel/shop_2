# Élan
Independent storefront. Run npm ci and npm run build, then serve dist/ with a static HTTP server. Vercel builds the same directory. Browse the catalogue without credentials. Stripe credentials enable checkout.

Update catalog.json for products. Prices are in GBP pence. Use unique numeric IDs, sizes XS through XL and local photos in assets/. Sections and snippets use LiquidJS at build time. Browser code is in src/.

Sample catalogue only. The bag is stored in this browser. Customer reviews and newsletter delivery are not connected. Replace sample content and remove noindex before launch.

## Stripe Checkout

Vercel serves the site from `dist/` and runs `api/checkout.js`. For Preview, add
`STRIPE_SECRET_KEY` from your Stripe Sandbox to the Vercel environment and redeploy.
The key stays on the server. Checkout uses the Vercel deployment or branch URL for
redirects. Set `CHECKOUT_SITE_URL` to the storefront origin when using a custom URL
or a local Vercel development server.

The server prices each variant in GBP from `catalog.json`, collects shipping
addresses in the UK and US, and opens Stripe's hosted checkout. A sandbox test can
use the standard Stripe test card `4242 4242 4242 4242`. Test checkouts omit
shipping charges unless you set `STRIPE_SHIPPING_RATE`.

For live payments, first replace the sample catalogue and configure delivery
rates and taxes for the storefront. Set a live `STRIPE_SECRET_KEY`,
`STRIPE_MODE=live`, `CHECKOUT_SITE_URL` and the Stripe GBP shipping rate ID in
`STRIPE_SHIPPING_RATE` on the Vercel Production environment. Set
`STRIPE_AUTOMATIC_TAX=true` if Stripe Tax has been configured for the account.
Review paid Checkout Sessions in Stripe Dashboard for manual fulfillment.
Automated fulfillment, inventory reservations, and a separate order database
are outside this integration.
