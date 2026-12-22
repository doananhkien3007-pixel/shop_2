const { makeWebhookHandler } = require('../lib/stripe-webhook');

module.exports = makeWebhookHandler();
module.exports.config = { api: { bodyParser: false } };
