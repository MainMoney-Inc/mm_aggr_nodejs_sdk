import { describe, expect, it } from "vitest";

import { Client } from "../src/client.js";
import { ApiException, AuthenticationException } from "../src/errors.js";
import { HttpResponse } from "../src/http/http-response.js";
import { MockHttpClient } from "./mock-http-client.js";

function clientWithMock(responses: HttpResponse[]): { client: Client; mock: MockHttpClient } {
  const mock = new MockHttpClient();
  mock.enqueue(...responses);
  const client = new Client({
    clientId: "client-id",
    secret: "secret",
    baseUri: "https://example.test/api/v1/",
    httpClient: mock,
  });
  return { client, mock };
}

function tokenResponse(token = "tok_1"): HttpResponse {
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  return new HttpResponse(
    200,
    JSON.stringify({
      access_token: token,
      token_type: "Bearer",
      expires_in: 3600,
      expires_at: expiresAt,
    }),
  );
}

describe("Client", () => {
  it("exchanges a token then sends Bearer on the follow-up", async () => {
    const { client, mock } = clientWithMock([
      tokenResponse(),
      new HttpResponse(
        200,
        JSON.stringify({
          success: true,
          response_code: 202,
          response_data: { status: "PENDING", merchant_reference: "ORDER-1" },
          message: "ok",
        }),
      ),
    ]);

    const result = await client.deposits.create({
      provider_code: "VODACOM_MPESA_COD",
      reference: "ORDER-1",
      amount: "100.00",
      currency: "USD",
      customer_phone: "243820000000",
    });

    expect(result).toMatchObject({ status: "PENDING" });
    expect(mock.history).toHaveLength(2);

    const exchange = mock.history[0];
    expect(exchange.method).toBe("POST");
    expect(exchange.uri).toContain("/auth/tokens/exchange/");
    expect(exchange.options.headers?.Authorization).toBeUndefined();
    expect(exchange.options.json).toMatchObject({ client_id: "client-id", secret: "secret" });

    const deposit = mock.history[1];
    expect(deposit.options.headers?.Authorization).toBe("Bearer tok_1");
    expect(deposit.options.headers?.["X-API-KEY"]).toBeUndefined();
    expect(deposit.options.headers?.["Idempotency-Key"]).toBeUndefined();
    expect(deposit.options.json).toMatchObject({
      reference: "ORDER-1",
      amount: "100.00",
      currency: "USD",
      provider_code: "VODACOM_MPESA_COD",
      customer_phone: "243820000000",
    });
  });

  it("caches the token across calls", async () => {
    const { client, mock } = clientWithMock([
      tokenResponse(),
      new HttpResponse(200, JSON.stringify({ count: 1, next: null, previous: null, results: [] })),
      new HttpResponse(200, JSON.stringify({ count: 0, next: null, previous: null, results: [] })),
    ]);

    await client.countries.list();
    await client.wallets.list();

    expect(mock.history).toHaveLength(3);
    expect(mock.history[0].uri).toContain("/auth/tokens/exchange/");
    expect(mock.history[1].uri).toContain("/manage/general/countries/");
    expect(mock.history[2].uri).toContain("/manage/merchant-admin/wallets/");
  });

  it("retries once after unauthorized by re-exchanging the token", async () => {
    const { client, mock } = clientWithMock([
      tokenResponse("tok_old"),
      new HttpResponse(401, JSON.stringify({ detail: "Token expired" })),
      tokenResponse("tok_new"),
      new HttpResponse(
        200,
        JSON.stringify({
          success: true,
          response_data: { status: "SUCCESS" },
          message: "ok",
        }),
      ),
    ]);

    const result = await client.status.check("deposit", "ORDER-1");
    expect(result).toMatchObject({ status: "SUCCESS" });
    expect(mock.history).toHaveLength(4);
    expect(mock.history[3].options.headers?.Authorization).toBe("Bearer tok_new");
  });

  it("fails when the second unauthorized response arrives", async () => {
    const { client, mock } = clientWithMock([
      tokenResponse("tok_old"),
      new HttpResponse(401, "{}"),
      tokenResponse("tok_new"),
      new HttpResponse(401, "{}"),
    ]);

    await expect(client.countries.list()).rejects.toBeInstanceOf(AuthenticationException);
    expect(mock.history.length).toBeGreaterThan(0);
  });

  it("does not unwrap paginated lists", async () => {
    const { client } = clientWithMock([
      tokenResponse(),
      new HttpResponse(
        200,
        JSON.stringify({
          count: 1,
          next: null,
          previous: null,
          results: [{ code: "KE" }],
        }),
      ),
    ]);

    const page = await client.countries.list();
    expect(page).toMatchObject({ count: 1, results: [{ code: "KE" }] });
  });

  it("sends Idempotency-Key only when provided", async () => {
    const { client, mock } = clientWithMock([
      tokenResponse(),
      new HttpResponse(
        200,
        JSON.stringify({
          success: true,
          response_data: { status: "PENDING" },
          message: "ok",
        }),
      ),
    ]);

    await client.payouts.create(
      {
        provider_code: "MPESA_KE",
        reference: "PAY-1",
        amount: "50.00",
        currency: "KES",
        destination_account: "254700000000",
      },
      "PAY-1",
    );

    const payout = mock.history[1];
    expect(payout.options.headers?.["Idempotency-Key"]).toBe("PAY-1");
    expect(payout.options.headers?.["X-API-KEY"]).toBeUndefined();
  });

  it("surfaces envelope error messages", async () => {
    const { client } = clientWithMock([
      tokenResponse(),
      new HttpResponse(
        400,
        JSON.stringify({
          success: false,
          response_code: 400,
          response_data: { errors: { reference: ["already exists"] } },
          message: "Duplicate reference",
        }),
      ),
    ]);

    const exception = await client.deposits
      .create({
        provider_code: "MPESA_KE",
        reference: "DUP",
        amount: "1.00",
        currency: "KES",
        customer_phone: "+254700000000",
      })
      .catch((error: unknown) => error);

    expect(exception).toBeInstanceOf(ApiException);
    const apiException = exception as ApiException;
    expect(apiException.message).toBe("Duplicate reference");
    expect(apiException.statusCode).toBe(400);
    expect(apiException.errors).toEqual({ reference: ["already exists"] });
  });

  it("defaults base URI to production", () => {
    const client = new Client({
      clientId: "client-id",
      secret: "secret",
      httpClient: new MockHttpClient(),
    });
    expect(client.baseUri).toBe(Client.PRODUCTION_BASE_URI);
  });

  it("uses the test aggregator when test is true", () => {
    const client = new Client({
      clientId: "client-id",
      secret: "secret",
      test: true,
      httpClient: new MockHttpClient(),
    });
    expect(client.baseUri).toBe(Client.TEST_BASE_URI);
  });

  it("normalizes a custom host without the API prefix", () => {
    const client = new Client({
      clientId: "client-id",
      secret: "secret",
      baseUri: "https://aggregator.mainmoney.net",
      httpClient: new MockHttpClient(),
    });
    expect(client.baseUri).toBe(Client.PRODUCTION_BASE_URI);
  });

  it("loads checkout preferences from the general merchant API", async () => {
    const { client, mock } = clientWithMock([
      tokenResponse(),
      new HttpResponse(
        200,
        JSON.stringify({
          success: true,
          response_data: {
            primary_color: "#ff3366",
            secondary_color: "#5f5e5e",
            accent_color: "#b90040",
            background_color: "#f8f9fb",
            locale: "en",
            logo: null,
          },
          message: "ok",
        }),
      ),
    ]);

    const prefs = await client.checkoutPreferences.get();
    expect(prefs).toMatchObject({ primary_color: "#ff3366", locale: "en" });
    expect(mock.history[1].uri).toContain("/manage/general/checkout-preferences/");
  });
});

describe("paymentLinks", () => {
  const link = {
    id: "9f1c0a52-0000-4000-8000-000000000001",
    reference: "PL1234abcdef0123",
    merchant_reference: "INV-1",
    amount: "25.00",
    currency: "USD",
    status: "ACTIVE",
    url: "https://pay.example.test/l/abc",
    account_id: null,
  };

  it("creates a link, returns url and sends no seller header by default", async () => {
    const { client, mock } = clientWithMock([tokenResponse(), new HttpResponse(201, JSON.stringify(link))]);

    const created = await client.paymentLinks.create({
      merchant_reference: "INV-1",
      amount: "25.00",
      currency: "USD",
      single_use: true,
    });

    expect(created.url).toBe(link.url);
    const call = mock.history[1];
    expect(call.method).toBe("POST");
    expect(call.uri).toBe("https://example.test/api/v1/payment-links/");
    expect(call.options.json).toMatchObject({ merchant_reference: "INV-1", single_use: true });
    expect(call.options.headers?.["X-Merchant-Account"]).toBeUndefined();
    expect(call.options.headers?.["Idempotency-Key"]).toBeUndefined();
  });

  it("gets or creates a reusable link by merchant reference", async () => {
    const { client, mock } = clientWithMock([tokenResponse(), new HttpResponse(200, JSON.stringify(link))]);

    const found = await client.paymentLinks.getOrCreate({
      merchant_reference: "DONATE",
      amount_mode: "free",
      currency: "USD",
      single_use: false,
    });

    expect(found.reference).toBe("PL1234abcdef0123");
    expect(mock.history[1].uri).toBe("https://example.test/api/v1/payment-links/get-or-create/");
    expect(mock.history[1].options.json).toMatchObject({ merchant_reference: "DONATE", single_use: false });
  });

  it("finds a link by the reference you sent", async () => {
    const page = { count: 1, results: [link] };
    const { client, mock } = clientWithMock([
      tokenResponse(),
      new HttpResponse(200, JSON.stringify(page)),
      new HttpResponse(200, JSON.stringify({ count: 0, results: [] })),
    ]);

    expect((await client.paymentLinks.findByMerchantReference("INV-1"))?.merchant_reference).toBe("INV-1");
    expect(mock.history[1].options.query).toEqual({ merchant_reference: "INV-1" });
    expect(await client.paymentLinks.findByMerchantReference("NOPE")).toBeNull();
  });

  it("opens one payment with its own title, reference and amount", async () => {
    const session = { url: "https://pay.example.test/l/abc?s=signed", expires_at: "2026-12-06T00:00:00Z" };
    const { client, mock } = clientWithMock([tokenResponse(), new HttpResponse(201, JSON.stringify(session))]);

    const opened = await client.paymentLinks.createSession(link.id, {
      title: "Order 42",
      merchant_reference: "ORD-42",
      amount: "30.00",
    });

    expect(opened.url).toContain("?s=");
    expect(mock.history[1].uri).toBe(`https://example.test/api/v1/payment-links/${link.id}/sessions/`);
    expect(mock.history[1].options.json).toEqual({ title: "Order 42", merchant_reference: "ORD-42", amount: "30.00" });
  });

  it("sends X-Merchant-Account on behalf of a seller", async () => {
    const { client, mock } = clientWithMock([tokenResponse(), new HttpResponse(201, JSON.stringify(link))]);

    await client.paymentLinks.create(
      { merchant_reference: "INV-1", amount: "25.00", currency: "USD" },
      { merchantAccount: "acct_1" },
    );

    expect(mock.history[1].options.headers?.["X-Merchant-Account"]).toBe("acct_1");
  });

  it("lists with a status filter without unwrapping the page", async () => {
    const { client, mock } = clientWithMock([
      tokenResponse(),
      new HttpResponse(200, JSON.stringify({ count: 1, next: null, previous: null, results: [link] })),
    ]);

    const page = await client.paymentLinks.list({ status: "ACTIVE" }, { merchantAccount: "acct_1" });

    expect(page.results[0].id).toBe(link.id);
    const call = mock.history[1];
    expect(call.method).toBe("GET");
    expect(call.options.query).toEqual({ status: "ACTIVE" });
    expect(call.options.headers?.["X-Merchant-Account"]).toBe("acct_1");
  });

  it("gets and cancels by id", async () => {
    const { client, mock } = clientWithMock([
      tokenResponse(),
      new HttpResponse(200, JSON.stringify(link)),
      new HttpResponse(200, JSON.stringify({ ...link, status: "CANCELLED" })),
    ]);

    await client.paymentLinks.get(link.id);
    const cancelled = await client.paymentLinks.cancel(link.id);

    expect(mock.history[1].method).toBe("GET");
    expect(mock.history[1].uri).toBe(`https://example.test/api/v1/payment-links/${link.id}/`);
    expect(mock.history[2].method).toBe("POST");
    expect(mock.history[2].uri).toBe(`https://example.test/api/v1/payment-links/${link.id}/cancel/`);
    expect(cancelled.status).toBe("CANCELLED");
  });

  it("surfaces 409 conflicts as ApiException", async () => {
    const { client } = clientWithMock([
      tokenResponse(),
      new HttpResponse(409, JSON.stringify({ detail: "Link already paid" })),
    ]);

    await expect(client.paymentLinks.cancel(link.id)).rejects.toMatchObject({
      statusCode: 409,
      message: "Link already paid",
    });
  });

  it("surfaces 400 validation errors as ApiException", async () => {
    const { client } = clientWithMock([
      tokenResponse(),
      new HttpResponse(400, JSON.stringify({ success: false, response_code: 400, message: "Invalid amount", response_data: {} })),
    ]);

    await expect(
      client.paymentLinks.create({ reference: "X", amount: "bad", currency: "USD" }),
    ).rejects.toBeInstanceOf(ApiException);
  });
});
