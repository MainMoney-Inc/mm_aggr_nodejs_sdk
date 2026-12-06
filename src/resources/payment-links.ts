/** Payment link operations (API key scope PAYMENT_LINK). */

import { Resource } from "./resource.js";

export type PaymentLinkStatus = "ACTIVE" | "PAUSED" | "PAID" | "EXPIRED" | "CANCELLED";
export type PaymentLinkMethod = "card" | "mobile_money";

export type PaymentLinkAmountMode = "fixed" | "free" | "options";
export type PaymentLinkFeeBearer = "" | "merchant" | "customer";

/** A priced choice offered on an `options` link. `code` is the stable id the payer's selection refers to. */
export interface PaymentLinkAmountOption {
  /** Letters, digits, "-" and "_" (max 24 chars); generated when omitted. */
  code?: string;
  title: string;
  description?: string;
  icon?: string;
  /** Decimal string. An option with sub-`options` has no amount of its own. */
  amount?: string;
  options?: PaymentLinkAmountOption[];
}

export interface PaymentLinkAmountOptions {
  options: PaymentLinkAmountOption[];
  other?: { title?: string; min_amount?: string; max_amount?: string } | null;
  allow_multiple?: boolean;
}

/** Body of POST /payment-links/ (PaymentLinkCreate). */
export interface PaymentLinkCreateInput {
  /**
   * Your own reference for this link (mandatory, max 100 chars). It must not already be used by one of your
   * payment links or deposits. Not the same as the link's internal `reference` (PL...).
   */
  merchant_reference: string;
  /** `fixed` (default): `amount` is charged; `free`: the payer enters an amount within min/max; `options`. */
  amount_mode?: PaymentLinkAmountMode;
  /** Decimal string, for example "25.00". Required for fixed links. */
  amount?: string | null;
  min_amount?: string | null;
  max_amount?: string | null;
  amount_options?: PaymentLinkAmountOptions;
  /** Three-letter currency code. */
  currency: string;
  title?: string;
  description?: string;
  /** Subset of card, mobile_money. Empty or omitted offers every available method. */
  methods?: PaymentLinkMethod[];
  /** ISO 8601 date-time, or null for no expiry. */
  expires_at?: string | null;
  /** Defaults to true on the API: the link closes after the first successful payment. Use false for reusable links. */
  single_use?: boolean;
  /** Successful payments a reusable link accepts; null = unlimited. */
  max_payments?: number | null;
  redirect_url?: string;
  customer_name?: string;
  customer_email?: string;
  customer_phone?: string;
  metadata?: Record<string, unknown>;
  allowed_card_networks?: string[];
  allowed_providers?: string[];
  allowed_countries?: string[];
  fee_bearer?: PaymentLinkFeeBearer;
}

/** Merchant view of a payment link (PaymentLink). */
export interface PaymentLink {
  id: string;
  /** Internal reference (PL...): the link's identity on MainMoney and in webhooks. */
  reference: string;
  /** The reference you sent. */
  merchant_reference: string;
  amount_mode: PaymentLinkAmountMode;
  amount: string | null;
  min_amount: string | null;
  max_amount: string | null;
  amount_options: unknown;
  currency: string;
  title: string;
  description: string;
  status: PaymentLinkStatus;
  methods: unknown;
  effective_methods: string[];
  expires_at: string | null;
  single_use: boolean;
  max_payments: number | null;
  redirect_url: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  metadata: unknown;
  allowed_card_networks: string[];
  allowed_providers: string[];
  allowed_countries: string[];
  fee_bearer: PaymentLinkFeeBearer;
  paid_at: string | null;
  /** Public payment URL the customer pays at. */
  url: string;
  /** Seller the link was created for (X-Merchant-Account); null for your own links. */
  account_id: string | null;
  created_at: string;
}

/**
 * Overrides for one payment on a reusable link. They apply to that payer's page and payment only; the link itself
 * is never changed.
 */
export interface PaymentSessionInput {
  /** Shown instead of the link's title to this payer. */
  title?: string;
  /** Shown instead of the link's description to this payer. */
  description?: string;
  /** This payment's own reference (webhooks, your records). Must not be used by any link or deposit. */
  merchant_reference?: string;
  /** Fixes the amount for this payer (free-amount links only). */
  amount?: string;
}

/** URL to pay once with the overrides; expires after 24 hours. */
export interface PaymentSession {
  url: string;
  expires_at: string;
}

/** Paginated list (PaginatedPaymentLinkList). */
export interface PaymentLinkPage {
  count: number;
  next?: string | null;
  previous?: string | null;
  results: PaymentLink[];
}

export interface PaymentLinkListQuery {
  status?: PaymentLinkStatus;
  /** Exact match on the reference you sent. */
  merchant_reference?: string;
  ordering?: string;
  page?: number;
  page_size?: number;
  search?: string;
}

export interface PaymentLinkRequestOptions {
  /** Seller account id sent as X-Merchant-Account (MainMoney Rails only). */
  merchantAccount?: string | null;
}

export class PaymentLinks extends Resource {
  create(payload: PaymentLinkCreateInput, options: PaymentLinkRequestOptions = {}): Promise<PaymentLink> {
    return this.transport.post(
      "payment-links/",
      { ...payload },
      this.merchantHeaders(options.merchantAccount),
    ) as unknown as Promise<PaymentLink>;
  }

  list(query: PaymentLinkListQuery = {}, options: PaymentLinkRequestOptions = {}): Promise<PaymentLinkPage> {
    return this.transport.get(
      "payment-links/",
      { ...query },
      this.merchantHeaders(options.merchantAccount),
    ) as unknown as Promise<PaymentLinkPage>;
  }

  /**
   * Returns the link with this `merchant_reference`, or creates it. An existing link is returned unchanged, so a
   * reusable link (donations, a generic card link) is never created twice.
   */
  async getOrCreate(
    payload: PaymentLinkCreateInput,
    options: PaymentLinkRequestOptions = {},
  ): Promise<PaymentLink> {
    return this.transport.post(
      "payment-links/get-or-create/",
      { ...payload },
      this.merchantHeaders(options.merchantAccount),
    ) as unknown as Promise<PaymentLink>;
  }

  /** The link carrying your `merchant_reference`, or null. */
  async findByMerchantReference(
    merchantReference: string,
    options: PaymentLinkRequestOptions = {},
  ): Promise<PaymentLink | null> {
    const page = await this.list({ merchant_reference: merchantReference }, options);
    return page.results[0] ?? null;
  }

  /**
   * A URL to pay a reusable link once, with its own title, description, reference or amount. The overrides are
   * signed by MainMoney, so the payer cannot alter them.
   */
  createSession(
    id: string,
    overrides: PaymentSessionInput = {},
    options: PaymentLinkRequestOptions = {},
  ): Promise<PaymentSession> {
    return this.transport.post(
      `payment-links/${encodeURIComponent(id)}/sessions/`,
      { ...overrides },
      this.merchantHeaders(options.merchantAccount),
    ) as unknown as Promise<PaymentSession>;
  }

  get(id: string, options: PaymentLinkRequestOptions = {}): Promise<PaymentLink> {
    return this.transport.get(
      `payment-links/${encodeURIComponent(id)}/`,
      {},
      this.merchantHeaders(options.merchantAccount),
    ) as unknown as Promise<PaymentLink>;
  }

  cancel(id: string, options: PaymentLinkRequestOptions = {}): Promise<PaymentLink> {
    return this.transport.post(
      `payment-links/${encodeURIComponent(id)}/cancel/`,
      {},
      this.merchantHeaders(options.merchantAccount),
    ) as unknown as Promise<PaymentLink>;
  }

  private merchantHeaders(merchantAccount?: string | null): Record<string, string> {
    if (merchantAccount === undefined || merchantAccount === null || merchantAccount === "") {
      return {};
    }
    return { "X-Merchant-Account": merchantAccount };
  }
}
