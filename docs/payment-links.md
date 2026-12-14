# Payment links

A payment link is a hosted page you create through the API. You send the link's
`url` to a customer (email, SMS, chat, QR code) and they pay there by card or
mobile money. The amount is fixed when you create the link unless you make it a free-amount
link (see Reusable links). The API key must have the `PAYMENT_LINK` scope.

```ts
import { Client } from "@mainmoneyapp/sdk";

const client = new Client({
  clientId: process.env.MM_CLIENT_ID ?? "",
  secret: process.env.MM_API_SECRET ?? "",
  test: true,
});
```

## Create

```ts
const link = await client.paymentLinks.create({
  merchant_reference: "INV-2026-0042", // your reference, mandatory (max 100 chars)
  amount: "25.00",                   // decimal string
  currency: "USD",
  title: "Invoice 42",               // optional, shown to the customer
  description: "Consulting, March",  // optional
  methods: ["card", "mobile_money"], // optional; omit to offer every available method
  expires_at: "2026-12-31T23:59:59Z", // optional; null or omitted = no expiry
  single_use: true,                  // optional; API default is true
  redirect_url: "https://shop.example.com/thanks", // optional
  customer_name: "Ada Lovelace",     // optional
  customer_email: "ada@example.com", // optional
  customer_phone: "243820000000",    // optional
  metadata: { invoice_id: 42 },      // optional
});

console.log(link.id, link.status); // status starts as "ACTIVE"
console.log(link.url);             // the public URL the customer pays at
```

`url` is the only thing the customer needs. Share it as is; do not rebuild it.
The create endpoint does not list an `Idempotency-Key` header in the API
contract, so the SDK does not send one. Use a unique `merchant_reference` per link: it must not already be used by one
of your payment links or deposits (409 otherwise).

- `expires_at`: the link stops accepting payments after this time and its status
  becomes `EXPIRED`.
- `single_use`: when `true` (the API default) the link closes after the first
  successful payment (status `PAID`). Set `false` for a link that can be paid
  several times.
- `redirect_url`: where the customer is sent after paying.
- `methods`: a subset of `card` and `mobile_money`. `effective_methods` on the
  response is what the customer can use right now.

## Returning the customer to your site (`redirect_url`)

Set `redirect_url` (public `https` URL, max 500 characters) and the hosted page offers a way back to your site in every outcome:

- **Paid:** the page returns the customer automatically after a few seconds.
- **Still pending after a long wait, or failed:** the page shows a **Return to merchant** button next to *Check again* / *Try again* (never automatic).

The page appends `status` (`success`, `pending` or `failed`), `reference` (the payment reference) and `attempt_id` to your URL; parameters already in it are kept.

> **Never trust the status in the redirect.** The query string is informational only: the customer controls the browser and can edit or replay it, and may come back while the payment is still pending. Never mark an order as paid, ship or grant access because of `?status=success`. Always re-fetch the status from the MainMoney API with your API key, or wait for the signed webhook, then update your order.

**Allowed redirect hosts.** The merchant can restrict the hosts a link may redirect to in the portal (*SDK preferences > Allowed redirect hosts*: `shop.example.com`, or `*.example.com`; https only; empty = any public https host). A `redirect_url` on another host is refused with HTTP 400 ("Redirect URL host is not in the merchant's allowed redirect hosts."). The current list is returned as `payment_link_redirect_hosts` by the checkout preferences call.

Confirm on your server (never from the redirect):

```ts
// On the page behind redirect_url: ignore ?status=, ask MainMoney.
const link = await client.paymentLinks.findByMerchantReference(orderReference);
if (link?.status === "PAID") {
  markOrderPaid(orderReference); // single-use link; for multi-payment links rely on the webhook
}
```

## List, get, cancel

```ts
const page = await client.paymentLinks.list({ status: "ACTIVE", page: 1 });
for (const item of page.results) {
  console.log(item.merchant_reference, item.status, item.url);
}

const one = await client.paymentLinks.get(link.id);

const cancelled = await client.paymentLinks.cancel(link.id); // status "CANCELLED"
```

`list` returns newest first as `{ count, next, previous, results }` and also
accepts `ordering`, `page`, `page_size` and `search`. Only an active link can be
cancelled; a paid link cannot.

## Statuses and after payment

`status` is one of `ACTIVE`, `PAID`, `EXPIRED`, `CANCELLED`. When the customer
pays, the link gets `paid_at` and (for single use) the status `PAID`. Payments
arrive as normal deposits and webhooks, so verify webhooks with
`client.webhooks.verify(rawBody, signature, secret)` and use `get` to read the
link's current status. Match payments to links with your `reference`.

## Acting on behalf of a seller

Platforms using MainMoney Rails pass the seller's account id as
`merchantAccount`; the SDK sends it as the `X-Merchant-Account` header. The link
is then created for, and attributed to, that seller (`account_id` on the
response). Every method accepts it as the last argument:

```ts
const link = await client.paymentLinks.create(
  { reference: "SELLER-INV-1", amount: "10.00", currency: "USD" },
  { merchantAccount: "<seller account id>" },
);
const links = await client.paymentLinks.list({}, { merchantAccount: "<seller account id>" });
await client.paymentLinks.get(link.id, { merchantAccount: "<seller account id>" });
await client.paymentLinks.cancel(link.id, { merchantAccount: "<seller account id>" });
```

The API answers 403 when the seller is unknown, is not yours or is not active.

## Errors

Failures throw `ApiException` (`statusCode` and the decoded body are available):

```ts
import { ApiException } from "@mainmoneyapp/sdk";

try {
  await client.paymentLinks.create({ reference: "INV-1", amount: "25.00", currency: "USD" });
} catch (error) {
  if (error instanceof ApiException) {
    // 400: validation (bad amount, currency, expires_at, methods ...)
    // 409: conflict, for example the reference is already used or the
    //      link is in a state that does not allow the action (such as cancelling a paid link)
    // 403: missing PAYMENT_LINK scope, or an invalid X-Merchant-Account seller
  }
  throw error;
}
```

## Two references

A link has two references. `reference` (`PL...`) is MainMoney's internal
reference and the link's identity in webhooks. `merchant_reference` is yours.
Each payment on a link has its own `merchant_reference` and a `DP...` internal
reference. For a single-use link created through the API, the payment reuses the
link's `merchant_reference`.

## Reusable links: do not create one link per request

A link for donations or a generic card payment can be reused. Create it once
(or fetch it by your reference) and cache its `url`.

```ts
// Created the first time, returned unchanged afterwards.
const donate = await client.paymentLinks.getOrCreate({
  merchant_reference: "DONATE",
  amount_mode: "free",             // the payer enters the amount
  min_amount: "1.00",
  max_amount: "1000.00",
  currency: "USD",
  single_use: false,               // reusable
  title: "Donate",
});

// Or look it up yourself.
const existing = await client.paymentLinks.findByMerchantReference("DONATE");
```

Other modes: `amount_mode: "options"` with `amount_options` offers priced choices.
Give each option a `code`; the payer's selection refers to it.

## One payment with its own title, description or amount

```ts
const session = await client.paymentLinks.createSession(donate.id, {
  title: "Order 42",              // shown to this payer only
  description: "Two shirts",
  merchant_reference: "ORD-42",   // this payment's reference (must be unused)
  amount: "30.00",                // fixes the amount for this payer (free links)
});
redirect(session.url);            // valid for 24 hours
```

The overrides are signed by MainMoney, so the payer cannot alter them, and the
link itself is not changed.

## Matching webhooks

A deposit webhook for a payment made on a link carries
`payment_link: { reference, merchant_reference }` next to the payment's own
`merchant_reference` and `internal_reference` (`DP...`). Match
`payment_link.merchant_reference` to your records to know which link was paid.
