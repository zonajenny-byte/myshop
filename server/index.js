/**
 * myshop 後端 — 商品管理 + MPG 金流結帳
 *
 *   cp .env.example .env   # 改密碼、之後金鑰一到手也在這裡填
 *   npm install
 *   npm run dev
 */

// 這行放在所有 import 之前，只要這支檔案有被 Node 執行到就會印出來。
// 部署平台的 log 若連這行都沒有，代表跑的根本不是這支程式。
console.log("[BOOT] myshop server 檔案已載入 | node", process.version, "| PORT =", process.env.PORT ?? "(未注入)");

import express from "express";
import cors from "cors";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { issueToken, requireAdmin } from "./auth.js";
import * as store from "./store.js";
import * as orders from "./orders.js";
import { prepareCheckout } from "./checkout.js";
import * as entitlements from "./entitlements.js";
import * as subscriptions from "./subscriptions.js";
import * as discountCodes from "./discountCodes.js";
import * as announcement from "./announcement.js";
import * as articles from "./articles.js";
import * as socialLinks from "./socialLinks.js";
import { UPLOADS_DIR } from "./lib/dataDir.js";
import * as ecpay from "./lib/ecpay.js";
import * as newebpay from "./lib/newebpay.js";
import * as newebpayLogistics from "./lib/newebpayLogistics.js";
import * as line from "./lib/line.js";
import * as email from "./lib/email.js";

export const app = express();
// 商品照片用 base64 塞進 JSON body，預設 100kb 上限太小，放寬到 10mb。
// verify 這個 callback 順便把原始位元組存起來——LINE webhook 的簽章是對
// 「還沒被解析過的原始 body」算的，用 JSON.parse 之後重新字串化的版本會兜不起來。
app.use(express.json({
  limit: "10mb",
  verify: (req, res, buf) => { req.rawBody = buf; },
}));
// 金流背景通知是表單格式（application/x-www-form-urlencoded），json() 不吃這個要另外掛
app.use(express.urlencoded({ extended: true }));
// 商品照片檔案，上傳後存在 Volume（或本機開發時的 server/uploads/），這裡讓它能被公開讀取
app.use("/uploads", express.static(UPLOADS_DIR));

const origins = (process.env.CORS_ORIGIN || "http://localhost:5173").split(",");
app.use(cors({ origin: origins }));

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASSWORD || ADMIN_PASSWORD === "change-me") {
  console.warn("⚠️  ADMIN_PASSWORD 沒設定或還是範例值，正式環境務必換掉。");
}
if (!ecpay.isConfigured() && !newebpay.isConfigured()) {
  console.warn("⚠️  尚未設定可用金流，/api/checkout 會回錯誤訊息。");
}
if (!line.isConfigured()) {
  console.log("ℹ️  LINE_CHANNEL_ACCESS_TOKEN 沒設定，新訂單不會推播到 LINE（不影響其他功能）。");
}
if (!email.isConfigured()) {
  console.warn("⚠️  RESEND_API_KEY 沒設定，客人收不到訂單確認信。");
}
if (line.isConfigured() && !line.isWebhookConfigured()) {
  console.log("ℹ️  LINE_CHANNEL_SECRET 沒設定，「匯總」這類回覆指令不會運作（推播仍正常）。");
}

const BACKEND_URL = process.env.BACKEND_URL || `http://localhost:${process.env.PORT || 3000}`;
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";

function checkoutProvider() {
  const requested = (process.env.PAYMENT_PROVIDER || "ecpay").trim().toLowerCase();
  if (requested === "newebpay") return newebpay.isConfigured() ? "newebpay" : null;
  if (requested === "ecpay") return ecpay.isConfigured() ? "ecpay" : null;
  return null;
}

function providerIsSandbox(provider) {
  return provider === "newebpay" ? newebpay.isSandbox() : ecpay.isSandbox();
}

function sendPaidOrderNotices(order) {
  if (!order.sandbox) line.notify(line.formatOrderNotification({ ...order, status: "paid" }));
  const receipt = email.orderConfirmTemplate(order);
  email.send({ to: order.buyer.email, ...receipt, idempotencyKey: `order-confirmation/${order.orderNo}` });
}

function recordPaidOrder(order, tradeNo) {
  let stockIssue = null;
  let stockDeducted = false;
  try {
    const result = store.decrementStock(order.itemDetails);
    if (result.ok) stockDeducted = result.deducted;
    else stockIssue = result.message;
  } catch (error) {
    stockIssue = `庫存更新失敗：${error.message}`;
  }
  if (stockIssue) console.error("付款成功但庫存需要人工核對", order.orderNo, stockIssue);
  return orders.markPaid(order.orderNo, tradeNo, { stockIssue, stockDeducted });
}

function saveNewebpayPickup(order, data) {
  const storeId = String(data.StoreCode || data.StoreID || "").trim();
  const storeName = String(data.StoreName || "").trim();
  const storeType = String(data.ShipType || data.StoreType || "").trim();
  if (!storeId || !storeName || !data.StoreAddr || !storeType) {
    return orders.updateLogistics(order.orderNo, {
      logisticsIssue: "付款成功，但藍新回傳的超商門市資料不完整，請在藍新後台核對。",
    });
  }
  return orders.updateLogistics(order.orderNo, {
    shippingTo: {
      name: String(data.CVSCOMName || order.buyer.name).slice(0, 20),
      phone: String(data.CVSCOMPhone || order.shippingTo?.phone || "").slice(0, 10),
      storeId: storeId.slice(0, 10),
      storeName: storeName.slice(0, 20),
      storeType: storeType.slice(0, 20),
      address: String(data.StoreAddr).slice(0, 100),
    },
    logisticsIssue: null,
  });
}

async function submitNewebpayShipment(orderNo) {
  const order = orders.get(orderNo);
  if (!order || order.status !== "paid" || order.shippingMethod !== "newebpay_c2c") {
    throw new Error("只有已付款的藍新店到店訂單可以建立寄件單。");
  }
  if (order.logisticsTradeNo) return order;
  orders.updateLogistics(orderNo, { logisticsStatus: "submitting", logisticsIssue: null });
  try {
    const result = await newebpayLogistics.createShipment(orders.get(orderNo));
    return orders.updateLogistics(orderNo, {
      logisticsStatus: "created",
      logisticsTradeNo: result.TradeNo || null,
      logisticsIssue: null,
    });
  } catch (error) {
    orders.updateLogistics(orderNo, { logisticsStatus: "failed", logisticsIssue: error.message });
    throw error;
  }
}

/* ---------- 公開：給商店頁面讀 ---------- */

app.get("/api/products", (req, res) => {
  res.json(store.list());
});

/* ---------- 後台登入 ---------- */

app.post("/api/admin/login", (req, res) => {
  const { password } = req.body || {};
  if (!password || password !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: "wrong_password", message: "密碼不對。" });
  }
  res.json({ token: issueToken() });
});

/* ---------- 後台 CRUD，全部要帶 token ---------- */

app.get("/api/admin/products", requireAdmin, (req, res) => {
  res.json(store.list());
});

app.post("/api/admin/products", requireAdmin, (req, res) => {
  const { item, error } = store.create(req.body || {});
  if (error) return res.status(400).json({ error: "invalid", message: error });
  res.status(201).json(item);
});

app.put("/api/admin/products/:id", requireAdmin, (req, res) => {
  const { item, error } = store.update(req.params.id, req.body || {});
  if (error) return res.status(400).json({ error: "invalid", message: error });
  res.json(item);
});

app.delete("/api/admin/products/:id", requireAdmin, (req, res) => {
  const { ok, error } = store.remove(req.params.id);
  if (error) return res.status(404).json({ error: "not_found", message: error });
  res.json({ ok });
});

/** 輪播圖一次加一張，不是整包覆寫商品資料 */
app.post("/api/admin/products/:id/gallery", requireAdmin, (req, res) => {
  const { item, error } = store.addGalleryImage(req.params.id, req.body?.image);
  if (error) return res.status(400).json({ error: "invalid", message: error });
  res.json(item);
});

app.delete("/api/admin/products/:id/gallery/:index", requireAdmin, (req, res) => {
  const { item, error } = store.removeGalleryImage(req.params.id, Number(req.params.index));
  if (error) return res.status(404).json({ error: "not_found", message: error });
  res.json(item);
});

/* ---------- 健康檢查：確認服務真的活著用 ---------- */

app.get("/health", (req, res) => {
  res.json({ ok: true, service: "myshop-server", port: process.env.PORT || 3000, time: new Date().toISOString() });
});

/* ---------- 外部連結：LINE、IG、方格子 ---------- */

app.get("/api/social-links", (req, res) => {
  res.json(socialLinks.get());
});

app.put("/api/admin/social-links", requireAdmin, (req, res) => {
  const { item, error } = socialLinks.update(req.body || {});
  if (error) return res.status(400).json({ error: "invalid", message: error });
  res.json(item);
});

/* ---------- 文章 ---------- */

// 公開：只看得到已發布的
app.get("/api/articles", (req, res) => {
  res.json(articles.listPublished());
});

app.get("/api/articles/:id", (req, res) => {
  const a = articles.getPublished(req.params.id);
  if (!a) return res.status(404).json({ error: "not_found", message: "找不到這篇文章。" });
  res.json(a);
});

// 後台：草稿也看得到
app.get("/api/admin/articles", requireAdmin, (req, res) => {
  res.json(articles.listAll());
});

app.get("/api/admin/articles/:id", requireAdmin, (req, res) => {
  const a = articles.get(req.params.id);
  if (!a) return res.status(404).json({ error: "not_found", message: "找不到這篇文章。" });
  res.json(a);
});

app.post("/api/admin/articles", requireAdmin, (req, res) => {
  const { item, error } = articles.create(req.body || {});
  if (error) return res.status(400).json({ error: "invalid", message: error });
  res.status(201).json(item);
});

app.put("/api/admin/articles/:id", requireAdmin, (req, res) => {
  const { item, error } = articles.update(req.params.id, req.body || {});
  if (error) return res.status(400).json({ error: "invalid", message: error });
  res.json(item);
});

app.delete("/api/admin/articles/:id", requireAdmin, (req, res) => {
  const { ok, error } = articles.remove(req.params.id);
  if (error) return res.status(404).json({ error: "not_found", message: error });
  res.json({ ok });
});

/* ---------- 首頁公告：公開讀取 ---------- */

app.get("/api/announcement", (req, res) => {
  res.json(announcement.get());
});

app.put("/api/admin/announcement", requireAdmin, (req, res) => {
  const { item, error } = announcement.update(req.body || {});
  if (error) return res.status(400).json({ error: "invalid", message: error });
  res.json(item);
});

/* ---------- 訂單管理 ---------- */

app.get("/api/admin/orders", requireAdmin, (req, res) => {
  const list = [...orders.list()].reverse().map(({ receiptToken, ...order }) => order);
  res.set("Cache-Control", "no-store").json(list);
});

app.patch("/api/admin/orders/:orderNo/shipping", requireAdmin, (req, res) => {
  const order = orders.get(req.params.orderNo);
  if (!order) return res.status(404).json({ message: "找不到這筆訂單。" });
  const provider = order.paymentProvider || "ecpay";
  if (order.status !== "paid" || !order.shippingTo || (order.sandbox && !providerIsSandbox(provider))) {
    return res.status(409).json({ message: "只有已付款的實體商品訂單可以標記出貨。" });
  }
  const trackingNumber = typeof req.body?.trackingNumber === "string" ? req.body.trackingNumber.trim() : "";
  if (!trackingNumber || trackingNumber.length > 100) {
    return res.status(400).json({ message: "請輸入物流單號，最多 100 字。" });
  }
  const { receiptToken, ...updated } = orders.markShipped(order, trackingNumber);
  res.set("Cache-Control", "no-store").json(updated);
});

app.post("/api/admin/orders/:orderNo/newebpay-shipment", requireAdmin, async (req, res) => {
  try {
    const order = await submitNewebpayShipment(req.params.orderNo);
    const { receiptToken, ...safeOrder } = order;
    res.set("Cache-Control", "no-store").json(safeOrder);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
});

app.post("/api/admin/orders/:orderNo/newebpay-shipment-number", requireAdmin, async (req, res) => {
  const order = orders.get(req.params.orderNo);
  if (!order || order.status !== "paid" || order.shippingMethod !== "newebpay_c2c" || order.logisticsStatus !== "created") {
    return res.status(409).json({ message: "請先建立藍新店到店寄件單。" });
  }
  try {
    const shipment = await newebpayLogistics.getShipmentNumber(order.orderNo);
    const updated = orders.updateLogistics(order.orderNo, {
      lgsNo: shipment.LgsNo || null,
      storePrintNo: shipment.StorePrintNo || null,
      logisticsStatus: "ready_to_ship",
      logisticsIssue: null,
    });
    const { receiptToken, ...safeOrder } = updated;
    res.set("Cache-Control", "no-store").json(safeOrder);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
});

app.post("/api/checkout", (req, res) => {
  const checkout = prepareCheckout(req.body || {});
  if (checkout.message) return res.status(400).json({ error: "invalid", message: checkout.message });

  const provider = checkoutProvider();
  if (!provider) {
    return res.status(503).json({
      error: "payment_not_configured",
      message: "金流尚未設定完成，請稍後再試。",
    });
  }
  if (checkout.shippingMethod === "newebpay_c2c" && provider !== "newebpay") {
    return res.status(503).json({
      error: "newebpay_logistics_requires_newebpay",
      message: "藍新店到店需要使用藍新金流付款，請稍後再試。",
    });
  }

  const sandbox = providerIsSandbox(provider);
  const order = orders.create({ ...checkout, sandbox, paymentProvider: provider });

  try {
    const newebpayReturnUrl = new URL("/api/newebpay/return", BACKEND_URL);
    newebpayReturnUrl.searchParams.set("order", order.orderNo);
    newebpayReturnUrl.searchParams.set("receipt", order.receiptToken);
    const payment = provider === "newebpay"
      ? newebpay.buildPaymentForm({
        merchantOrderNo: order.orderNo,
        amt: order.amount,
        itemDesc: order.itemDetails.map((item) => item.name).join(", "),
        email: order.buyer.email,
        notifyUrl: `${BACKEND_URL}/api/newebpay/notify`,
        returnUrl: newebpayReturnUrl.href,
        clientBackUrl: `${FRONTEND_URL}/checkout/result?order=${encodeURIComponent(order.orderNo)}&receipt=${encodeURIComponent(order.receiptToken)}`,
        logistics: order.shippingMethod === "newebpay_c2c",
      })
      : ecpay.buildPaymentForm({
        merchantOrderNo: order.orderNo,
        amt: order.amount,
        itemDesc: "AuraPlayground Order",
        itemNames: order.items,
        notifyUrl: `${BACKEND_URL}/api/ecpay/notify`,
        clientBackUrl: FRONTEND_URL,
        orderResultUrl: `${BACKEND_URL}/api/ecpay/result`,
      });
    const { formHtml } = payment;
    res.json({ formHtml, orderNo: order.orderNo });
  } catch (e) {
    orders.markFailed(order.orderNo, "無法建立付款表單");
    res.status(500).json({ error: "payment_build_failed", message: e.message });
  }
});

/**
 * 綠界 server-to-server 付款通知（文件裡叫 ReturnURL，命名容易誤會——
 * 這支不是瀏覽器會經過的地方，是綠界的伺服器直接打過來確認付款結果）。
 * 這裡才是真正決定訂單成不成立的地方，所以一定要驗證 CheckMacValue。
 *
 * 綠界規定：不管驗證成功或失敗，HTTP 狀態都要回 200；
 * 內容驗證通過回 "1|OK"，沒過或處理失敗回 "0|FAIL"。
 * 沒收到正確格式的回應，綠界會重送通知，連續失敗會停止重試。
 */
app.post("/api/ecpay/notify", (req, res) => {
  let result;
  try {
    result = ecpay.parseCallback(req.body);
  } catch (e) {
    console.error("ecpay notify parse error:", e.message);
    return res.status(200).send("0|FAIL");
  }

  if (!result.valid) {
    console.warn("ecpay notify：CheckMacValue 驗證失敗，忽略");
    return res.status(200).send("0|FAIL");
  }

  const data = result.data;
  const orderNo = data.MerchantTradeNo;
  const order = orders.get(orderNo);

  if (!order) {
    console.warn("ecpay notify：找不到對應訂單", orderNo);
    return res.status(200).send("0|FAIL");
  }

  if (order.paymentProvider && order.paymentProvider !== "ecpay") {
    return res.status(200).send("0|FAIL");
  }

  if (String(data.SimulatePaid) === "1") return res.status(200).send("1|OK");
  if (order.sandbox !== undefined && order.sandbox !== ecpay.isSandbox()) {
    return res.status(200).send("0|FAIL");
  }

  const success = data.RtnCode === "1";
  if (success && (!data.TradeNo || !/^\d+$/.test(data.TradeAmt) ||
      Number(data.TradeAmt) !== Math.round(Number(order.amount)))) {
    console.warn("ecpay notify：交易序號或金額不符", orderNo);
    return res.status(200).send("0|FAIL");
  }

  if (order.status === "paid") {
    const sameTrade = !success || order.tradeNo === data.TradeNo;
    return res.status(200).send(sameTrade ? "1|OK" : "0|FAIL");
  }

  if (!success) {
    // 綠界的待確認結果應維持待付款，直到收到最終通知。
    if (data.RtnCode !== "10300066") orders.markFailed(orderNo, data.RtnMsg || "付款失敗");
    return res.status(200).send("1|OK");
  }

  // 舊版待付款訂單的金額由前端提供。保留資料供店家與綠界人工核對。
  if (!order.itemDetails) {
    console.warn("ecpay notify：舊版待付款訂單需要人工核對", orderNo);
    return res.status(200).send("0|FAIL");
  }

  const emailAddress = order.buyer.email;
  const digitalIds = order.itemDetails.filter((item) => item.kind === "digital").map((item) => item.id);
  const subscriptionIds = order.itemDetails.filter((item) => item.kind === "subscription").map((item) => item.id.slice(0, -4));
  try {
    if (digitalIds.length) entitlements.grant(emailAddress, digitalIds);
    for (const id of subscriptionIds) subscriptions.subscribe(emailAddress, id, 1, orderNo);
    if (order.discountCode) {
      const redemption = discountCodes.redeem(order.discountCode, emailAddress, orderNo);
      if (redemption.error) console.warn("ecpay notify：折扣碼需要人工核對", orderNo, redemption.error);
    }
    recordPaidOrder(order, data.TradeNo);
  } catch (error) {
    console.error("ecpay notify：訂單處理未完成", orderNo, error.message);
    return res.status(200).send("0|FAIL");
  }

  res.status(200).send("1|OK");
  if (!order.sandbox) line.notify(line.formatOrderNotification({ ...order, status: "paid" }));
  const receipt = email.orderConfirmTemplate(order);
  email.send({ to: emailAddress, ...receipt, idempotencyKey: `order-confirmation/${orderNo}` });

});

/**
 * OrderResultURL：使用者付款完，瀏覽器被綠界導回這裡（POST）。
 * 純粹是給人看的「謝謝購買」畫面用的資料來源，真正決定訂單有沒有成立的
 * 是上面的 /api/ecpay/notify，不是這支——瀏覽器導回這步是可能被跳過或延遲的。
 */
app.post("/api/ecpay/result", (req, res) => {
  const resultUrl = new URL("/checkout/result", FRONTEND_URL);
  try {
    const result = ecpay.parseCallback(req.body);
    if (result.valid) {
      const order = orders.get(result.data.MerchantTradeNo);
      if (order?.receiptToken && (!order.paymentProvider || order.paymentProvider === "ecpay")) {
        resultUrl.searchParams.set("order", order.orderNo);
        resultUrl.searchParams.set("receipt", order.receiptToken);
      }
    }
  } catch (e) {
    console.error("ecpay result parse error:", e.message);
  }
  res.redirect(303, resultUrl.href);
});

/** 藍新 MPG 背景付款通知。TradeSha 驗證與 TradeInfo 解密都通過後才更新訂單。 */
app.post("/api/newebpay/notify", (req, res) => {
  let callback;
  try {
    callback = newebpay.parseCallback(req.body);
  } catch (error) {
    console.error("newebpay notify parse error:", error.message);
    return res.sendStatus(400);
  }
  if (!callback.valid || callback.status !== "SUCCESS") return res.sendStatus(400);

  const data = callback.data;
  const order = orders.get(data.MerchantOrderNo);
  if (!order || order.paymentProvider !== "newebpay") return res.sendStatus(400);
  if (order.sandbox !== undefined && order.sandbox !== newebpay.isSandbox()) return res.sendStatus(400);

  if (data.Status !== "SUCCESS") {
    if (order.status !== "paid") orders.markFailed(order.orderNo, data.Message || "付款未完成");
    return res.status(200).send("SUCCESS");
  }
  if (!data.TradeNo || !/^\d+$/.test(String(data.Amt)) ||
      Number(data.Amt) !== Math.round(Number(order.amount))) {
    console.warn("newebpay notify：交易序號或金額不符", order.orderNo);
    return res.sendStatus(400);
  }
  if (order.status === "paid") {
    return res.status(order.tradeNo === data.TradeNo ? 200 : 409).send("SUCCESS");
  }
  if (!order.itemDetails) return res.sendStatus(400);

  if (order.shippingMethod === "newebpay_c2c") saveNewebpayPickup(order, data);

  const emailAddress = order.buyer.email;
  const digitalIds = order.itemDetails.filter((item) => item.kind === "digital").map((item) => item.id);
  const subscriptionIds = order.itemDetails.filter((item) => item.kind === "subscription").map((item) => item.id.slice(0, -4));
  try {
    if (digitalIds.length) entitlements.grant(emailAddress, digitalIds);
    for (const id of subscriptionIds) subscriptions.subscribe(emailAddress, id, 1, order.orderNo);
    if (order.discountCode) {
      const redemption = discountCodes.redeem(order.discountCode, emailAddress, order.orderNo);
      if (redemption.error) console.warn("newebpay notify：折扣碼需要人工核對", order.orderNo, redemption.error);
    }
    recordPaidOrder(order, data.TradeNo);
  } catch (error) {
    console.error("newebpay notify：訂單處理未完成", order.orderNo, error.message);
    return res.sendStatus(500);
  }

  res.status(200).send("SUCCESS");
  sendPaidOrderNotices(order);
  if (order.shippingMethod === "newebpay_c2c") {
    void submitNewebpayShipment(order.orderNo).catch((error) => {
      console.error("藍新店到店建立寄件單失敗", order.orderNo, error.message);
    });
  }
});

app.post("/api/newebpay/logistics/notify", (req, res) => {
  let callback;
  try {
    callback = newebpayLogistics.parseNotification(req.body);
  } catch (error) {
    console.error("newebpay logistics notify parse error:", error.message);
    return res.status(200).send("0|FAIL");
  }
  if (!callback.valid || req.body?.Status !== "SUCCESS") return res.status(200).send("0|FAIL");
  const order = orders.get(callback.data.MerchantOrderNo);
  if (!order || order.shippingMethod !== "newebpay_c2c") return res.status(200).send("0|FAIL");
  orders.updateLogistics(order.orderNo, {
    lgsNo: callback.data.LgsNo || order.lgsNo || null,
    logisticsStatusCode: callback.data.RetId || null,
    logisticsStatusName: callback.data.RetString || null,
    logisticsTime: callback.data.EventTime || null,
    logisticsIssue: null,
  });
  res.status(200).send("1|OK");
});

/** 藍新付款完成後的瀏覽器導回，只交付訂單查詢憑證，不代替背景通知判斷付款。 */
app.post("/api/newebpay/return", (req, res) => {
  const resultUrl = new URL("/checkout/result", FRONTEND_URL);
  // Keep the order receipt from the ReturnURL itself so the browser can still
  // poll the trusted order status if the gateway's browser callback is missing
  // or cannot be parsed. The receipt token is checked against the saved order.
  const returnOrderNo = typeof req.query?.order === "string" ? req.query.order : "";
  const returnReceipt = typeof req.query?.receipt === "string" ? req.query.receipt : "";
  const returnOrder = orders.get(returnOrderNo);
  if (returnOrder?.paymentProvider === "newebpay" && returnOrder.receiptToken === returnReceipt) {
    resultUrl.searchParams.set("order", returnOrder.orderNo);
    resultUrl.searchParams.set("receipt", returnOrder.receiptToken);
  }
  try {
    const callback = newebpay.parseCallback(req.body);
    if (callback.valid) {
      const order = orders.get(callback.data.MerchantOrderNo);
      if (order?.paymentProvider === "newebpay" && order.receiptToken) {
        resultUrl.searchParams.set("order", order.orderNo);
        resultUrl.searchParams.set("receipt", order.receiptToken);
      }
    }
  } catch (error) {
    console.error("newebpay return parse error:", error.message);
  }
  res.redirect(303, resultUrl.href);
});

app.get("/api/checkout/:orderNo/status", (req, res) => {
  const order = orders.get(req.params.orderNo);
  res.set("Cache-Control", "no-store");
  if (!order?.receiptToken || order.receiptToken !== req.get("X-Order-Receipt")) return res.sendStatus(404);
  res.json({
    status: order.status,
    sandbox: order.sandbox,
    paymentProvider: order.paymentProvider || "ecpay",
    shippingMethod: order.shippingMethod || "home_delivery",
    shippingTo: order.shippingTo || null,
  });
});

/**
 * LINE webhook：接收使用者傳給官方帳號的訊息（跟上面的 notify()/推播是相反方向）。
 * 目前只認一個指令：打「匯總」或「彙總」，回覆過去 2 小時的訂單數與總收入。
 *
 * 一定要驗證簽章——這支端點是公開網址，誰都打得到，沒驗證的話任何人都能
 * 假冒 LINE 傳假事件進來。驗證要用 req.rawBody（原始位元組），不能用
 * express 已經解析過的 req.body 重新字串化，兩者不會一樣。
 */
app.post("/api/line/webhook", (req, res) => {
  const signature = req.headers["x-line-signature"];
  if (!line.verifySignature(req.rawBody, signature)) {
    console.warn("[line-webhook] 簽章驗證失敗，忽略");
    return res.status(401).send("invalid signature");
  }

  const events = req.body.events || [];
  for (const event of events) {
    if (event.type !== "message" || event.message?.type !== "text") continue;
    const text = event.message.text.trim();
    if (line.SUMMARY_TRIGGERS.includes(text)) {
      const hours = 2;
      const activeProvider = checkoutProvider() || "ecpay";
      const summary = orders.summarize(hours, providerIsSandbox(activeProvider));
      line.reply(event.replyToken, line.formatSummary(summary, hours));
    }
  }

  // LINE 規定 webhook 一定要回 200，不管有沒有實際處理事件，
  // 沒回 200 的話 LINE 會覺得送達失敗，重複重送同一批事件
  res.status(200).send("OK");
});

const port = process.env.PORT || 3000;
// 一定要綁 0.0.0.0，不能用預設的 localhost——
// Railway、Render 這類平台的路由層是從容器外面連進來的，
// 只聽 localhost 的話它們找不到服務，會回「train has not arrived」之類的錯誤。
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  app.listen(port, "0.0.0.0", () => {
    console.log(`myshop server listening on 0.0.0.0:${port}`);
    const activeProvider = checkoutProvider();
    console.log(`目前金流: ${activeProvider === "newebpay" ? "藍新" : activeProvider === "ecpay" ? "綠界" : "尚未設定"}`);
    console.log(`LINE 訂單通知: ${line.isConfigured() ? "已設定" : "尚未設定（選用功能）"}`);
    console.log(`寄信服務: ${email.isConfigured() ? "已設定" : "尚未設定"}`);
  });
}
