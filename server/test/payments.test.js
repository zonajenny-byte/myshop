import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { computeCheckMacValue } from "../lib/ecpay.js";

// 綠界全方位金流文件公布的測試特店資料與付款通知範例。
const merchantId = "3002607";
const hashKey = "pwFHCqoQZGmho4w6";
const hashIv = "EkRm7iFT261dpevs";

test("驗證官方付款通知範例，保留通知中的空值欄位", () => {
  const callback = new URLSearchParams(
    "CustomField1=&CustomField2=&CustomField3=&CustomField4=&MerchantID=3002607&MerchantTradeNo=D9RMXNrihUYM" +
    "&PaymentDate=2024/12/31 12:26:09&PaymentType=Credit_CreditCard&PaymentTypeChargeFee=10&RtnCode=1" +
    "&RtnMsg=交易成功&SimulatePaid=0&StoreID=&TradeAmt=402&TradeDate=2024/12/31 12:25:43&TradeNo=2412311225437371",
  );
  assert.equal(computeCheckMacValue(Object.fromEntries(callback), hashKey, hashIv),
    "85D927637935683EA756CDEF76498FEB9F5D098A7A1AC4F0CB3B3609A9D4116A");
});

test("實體商品結帳、歷史訂單付款、寄信和後台出貨", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "myshop-payment-test-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  Object.assign(process.env, {
    RAILWAY_VOLUME_MOUNT_PATH: dataDir,
    ADMIN_PASSWORD: "test-admin",
    TOKEN_SECRET: "test-admin-token-secret",
    ECPAY_MERCHANT_ID: merchantId,
    ECPAY_HASH_KEY: hashKey,
    ECPAY_HASH_IV: hashIv,
    ECPAY_SANDBOX: "true",
    BACKEND_URL: "https://store-api.example.invalid",
    FRONTEND_URL: "https://store.example.invalid",
    RESEND_API_KEY: "test-resend-key",
    RESEND_FROM: "Store <test@store.example.invalid>",
    LINE_CHANNEL_ACCESS_TOKEN: "",
  });

  const buyer = { name: "測試 <店家>", email: "buyer@example.invalid" };
  const legacyOrder = {
    orderNo: "APHISTORICAL01", status: "pending", sandbox: true, amount: 850,
    items: ["AP-SL-01"], itemDetails: [{ id: "AP-SL-01", kind: "digital", name: "舊數位商品", price: 850 }],
    buyer, createdAt: "2026-08-01T10:00:00.000Z",
  };
  await writeFile(path.join(dataDir, "orders.json"), JSON.stringify([legacyOrder]));

  const deliveries = [];
  const deliveryStatuses = [];
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url, options) => {
    if (url === "https://api.resend.com/emails") {
      deliveries.push({ ...JSON.parse(options.body), key: options.headers["Idempotency-Key"] });
      return Promise.resolve(new Response('{"id":"resend-test"}', { status: deliveryStatuses.shift() ?? 200 }));
    }
    return realFetch(url, options);
  });

  const { app } = await import("../index.js");
  // Dispatch through the Express route and its guards without opening a local port.
  const request = async (url, method = "GET", body, token, headers = {}) => {
    const pathname = new URL(url, "http://localhost").pathname;
    const layer = app._router.stack.find((entry) => entry.route?.methods[method.toLowerCase()] && entry.match(pathname));
    if (!layer) return new Response(null, { status: 404 });

    const requestHeaders = { ...headers, ...(token && { authorization: `Bearer ${token}` }) };
    const req = { method, params: layer.params, body: body || {}, headers: requestHeaders,
      get: (name) => requestHeaders[name.toLowerCase()] };
    return new Promise((resolve, reject) => {
      let status = 200;
      const responseHeaders = new Headers();
      const res = {
        status(code) { status = code; return this; },
        set(name, value) { responseHeaders.set(name, value); return this; },
        send(value) { resolve(new Response(value, { status, headers: responseHeaders })); return this; },
        sendStatus(code) { return this.status(code).send(null); },
        json(value) { return this.send(JSON.stringify(value)); },
        redirect(code, location) { return this.status(code).set("Location", location).send(null); },
      };
      layer.route.dispatch(req, res, (error) => reject(error || new Error("Route did not respond")));
    });
  };
  const list = async (token) => (await request("/api/admin/orders", "GET", undefined, token)).json();
  const shippingTo = { county: "台北市", address: "測試道路 123 號", phone: "0912345678" };
  const cart = { items: ["PH-01"], amount: 1360, buyer, shippingTo };

  assert.equal((await request("/api/admin/orders")).status, 401);
  const { token } = await (await request("/api/admin/login", "POST", { password: "test-admin" })).json();
  for (const badCart of [
    { ...cart, amount: 1 },
    { ...cart, shippingTo: null },
    { ...cart, items: ["AP-SL-01"], amount: 850 },
    { ...cart, items: ["PH-01", "AP-SL-22:sub"], amount: 1660 },
    { ...cart, items: ["AP-KIT-L7"], amount: 4900 },
    { ...cart, items: ["PH-01", "PH-01"], amount: 2640 },
  ]) {
    assert.equal((await request("/api/checkout", "POST", badCart)).status, 400);
  }
  assert.deepEqual((await list(token)).map((order) => order.orderNo), [legacyOrder.orderNo]);
  assert.equal((await request("/v1/auth/magic-link", "POST", { email: buyer.email })).status, 404);
  assert.equal((await request("/v1/tool/run", "POST", {})).status, 404);
  assert.equal((await request("/api/skill-overrides")).status, 404);
  assert.equal((await request("/api/discount-codes/TEST/valid")).status, 404);

  const checkout = await request("/api/checkout", "POST", { ...cart, shipping: 0, bundle: "fake" });
  assert.equal(checkout.status, 200);
  const { orderNo, formHtml } = await checkout.json();
  assert.match(formHtml, /payment-stage\.ecpay\.com\.tw/);
  assert.match(formHtml, /name="TotalAmount" value="1360"/);
  assert.match(formHtml, /name="ReturnURL" value="https:\/\/store-api\.example\.invalid\/api\/ecpay\/notify"/);
  const ship = (trackingNumber) => request(`/api/admin/orders/${orderNo}/shipping`, "PATCH", { trackingNumber }, token);
  assert.equal((await ship("TEST123")).status, 409);

  const fields = { MerchantID: merchantId, MerchantTradeNo: orderNo, TradeNo: "STAGE123",
    TradeAmt: "1360", RtnCode: "1", SimulatePaid: "0", CustomField1: "" };
  const notify = (changes = {}, { tampered = false, route = "notify" } = {}) => {
    const params = { ...fields, ...changes };
    const signature = tampered ? "INVALID" : computeCheckMacValue(params, hashKey, hashIv);
    return request(`/api/ecpay/${route}`, "POST", { ...params, CheckMacValue: signature });
  };
  assert.equal(await (await notify({}, { tampered: true })).text(), "0|FAIL");
  assert.equal(await (await notify({ TradeAmt: "1" })).text(), "0|FAIL");
  assert.equal(await (await notify({ MerchantID: "0000000" })).text(), "0|FAIL");
  assert.equal(await (await notify({ SimulatePaid: "1" })).text(), "1|OK");
  assert.equal(await (await notify({ RtnCode: "10300066" })).text(), "1|OK");
  assert.equal((await list(token))[0].status, "pending");
  assert.equal(deliveries.length, 0);

  const redirect = await notify({}, { route: "result" });
  assert.equal(redirect.status, 303);
  const resultPage = new URL(redirect.headers.get("location"));
  assert.equal(resultPage.pathname, "/checkout/result");
  const statusUrl = `/api/checkout/${orderNo}/status`;
  const status = () => request(statusUrl, "GET", undefined, undefined, { "x-order-receipt": resultPage.searchParams.get("receipt") });
  assert.equal((await request(statusUrl)).status, 404);
  assert.equal((await (await status()).json()).status, "pending");

  const duplicate = await Promise.all([notify(), notify()]);
  assert.deepEqual(await Promise.all(duplicate.map((response) => response.text())), ["1|OK", "1|OK"]);
  assert.equal(await (await notify({ RtnCode: "10100251" })).text(), "1|OK");
  assert.equal((await (await status()).json()).status, "paid");
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].key, `order-confirmation/${orderNo}`);
  assert.match(deliveries[0].html, /測試 &lt;店家&gt;/);
  assert.doesNotMatch(deliveries[0].html, /工具台|AI 工具/);

  assert.equal((await ship("")).status, 400);
  assert.equal((await (await ship("TEST123")).json()).trackingNumber, "TEST123");
  const persisted = JSON.parse(await readFile(path.join(dataDir, "orders.json"))).find((order) => order.orderNo === orderNo);
  assert.equal(persisted.status, "paid");
  assert.equal(persisted.shipping, 80);
  assert.equal(persisted.bundle, null);
  assert.ok(persisted.shippedAt);
  assert.equal((await list(token))[0].receiptToken, undefined);

  const second = await (await request("/api/checkout", "POST", cart)).json();
  assert.equal(await (await notify({ MerchantTradeNo: second.orderNo, RtnCode: "10100251" })).text(), "1|OK");
  assert.equal((await list(token))[0].status, "failed");

  deliveryStatuses.push(503, 200);
  const legacyNotice = { MerchantTradeNo: legacyOrder.orderNo, TradeAmt: "850", TradeNo: "STAGELEGACY" };
  assert.equal(await (await notify(legacyNotice)).text(), "1|OK");
  const callbackOrder = (await list(token)).find((order) => order.orderNo === legacyOrder.orderNo);
  assert.equal(callbackOrder.status, "paid");
  const entitlements = JSON.parse(await readFile(path.join(dataDir, "entitlements.json")));
  assert.deepEqual(entitlements[buyer.email].skill_ids, ["AP-SL-01"]);
  for (let i = 0; i < 30 && deliveries.length < 3; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const [firstAttempt, retry] = deliveries.slice(1);
  assert.equal(deliveries.length, 3);
  assert.equal(firstAttempt.key, `order-confirmation/${legacyOrder.orderNo}`);
  assert.deepEqual(retry, firstAttempt);
  assert.doesNotMatch(retry.html, /工具台/);
});
