# Changelog

## Unreleased

- Docs: payment link `redirect_url` guide: https only, allowed redirect hosts (`payment_link_redirect_hosts`), the `status`/`reference`/`attempt_id` parameters the hosted page appends, the new **Return to merchant** button on stalled or failed payments, and the rule to never trust the redirect status (confirm through the API or the webhook).

## 0.3.1

- `PaymentLinkStatus` now includes `PAUSED`, the status a payment link takes while it is paused.

## 0.3.0

- **Breaking:** `PaymentLinkCreateInput.reference` is now `merchant_reference` (mandatory). `PaymentLink.reference` is the internal `PL...` reference; your own is `PaymentLink.merchant_reference`.
- Added `paymentLinks.getOrCreate`, `paymentLinks.findByMerchantReference` and `paymentLinks.createSession` (per-payment title, description, reference and amount).
- Payment link inputs cover `amount_mode` (fixed, free, options), `min_amount`, `max_amount`, `amount_options` (with option `code`), `max_payments`, card network, provider and country restrictions and `fee_bearer`.

## 0.2.0

- Added `client.paymentLinks` (`create`, `list`, `get`, `cancel`) for the Payment Links API; requires an API key with the `PAYMENT_LINK` scope.
- Payment link calls accept `{ merchantAccount }` to send `X-Merchant-Account` and act on behalf of a seller.
- Exported the `PaymentLink*` types. `VERSION` now matches the package version.

## 0.1.3

- Security: base URI and path trimming run in linear time (CodeQL `js/polynomial-redos`).
- Security: the Express example is rate limited (`RATE_LIMIT_PER_MINUTE`, default 300).
- Security: dependency updates (vitest 4, vite, esbuild, tinypool, source-map-js).
- Workflows declare least-privilege `permissions: contents: read` (CodeQL).
- README and Express example: derive the `Idempotency-Key` from the checkout session, not the reference.

## 0.1.1

- Relicensed under the MIT License.
- Package scope is now `@mainmoneyapp` (`@mainmoneyapp/sdk`).
- First release published to npm.
