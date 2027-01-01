/**
 * 藍新金流 MPG（幕前支付）串接。
 * MPG 表單以 AES-256-CBC 加密 TradeInfo，再用 SHA256 產生 TradeSha。
 * HashKey 與 HashIV 只從後端環境變數讀取。
 */
import crypto from "node:crypto";

const GATEWAYS = {
  sandbox: "https://ccore.newebpay.com/MPG/mpg_gateway",
  production: "https://core.newebpay.com/MPG/mpg_gateway",
};

function readEnv() {
  const merchantId = process.env.NEWEBPAY_MERCHANT_ID?.trim();
  const hashKey = process.env.NEWEBPAY_HASH_KEY?.trim();
  const hashIv = process.env.NEWEBPAY_HASH_IV?.trim();
  if (!merchantId || !hashKey || !hashIv) return null;
  if (Buffer.byteLength(hashKey, "utf8") !== 32 || Buffer.byteLength(hashIv, "utf8") !== 16) {
    throw new Error("NEWEBPAY_KEY_LENGTH_INVALID");
  }
  return { merchantId, hashKey, hashIv, sandbox: isSandbox() };
}

export function isConfigured() {
  try { return !!readEnv(); }
  catch { return false; }
}

export function isSandbox() {
  return process.env.NEWEBPAY_SANDBOX !== "false";
}

export function encryptTradeInfo(fields, hashKey, hashIv) {
  const plain = new URLSearchParams(Object.entries(fields).map(([key, value]) => [key, String(value)])).toString();
  const cipher = crypto.createCipheriv("aes-256-cbc", Buffer.from(hashKey, "utf8"), Buffer.from(hashIv, "utf8"));
  return Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]).toString("hex");
}

export function decryptTradeInfo(encrypted, hashKey, hashIv) {
  if (typeof encrypted !== "string" || !/^(?:[0-9a-f]{2})+$/i.test(encrypted)) {
    throw new Error("NEWEBPAY_TRADEINFO_INVALID");
  }
  const decipher = crypto.createDecipheriv("aes-256-cbc", Buffer.from(hashKey, "utf8"), Buffer.from(hashIv, "utf8"));
  const plain = Buffer.concat([decipher.update(Buffer.from(encrypted, "hex")), decipher.final()]).toString("utf8");
  const params = new URLSearchParams(plain);
  const fields = {};
  for (const [key, value] of params) {
    if (Object.hasOwn(fields, key)) throw new Error("NEWEBPAY_DUPLICATE_FIELD");
    fields[key] = value;
  }
  return fields;
}

export function computeTradeSha(tradeInfo, hashKey, hashIv) {
  const source = `HashKey=${hashKey}&${tradeInfo}&HashIV=${hashIv}`;
  return crypto.createHash("sha256").update(source, "utf8").digest("hex").toUpperCase();
}

function safeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = Buffer.from(left.toUpperCase(), "utf8");
  const b = Buffer.from(right.toUpperCase(), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function buildPaymentForm({ merchantOrderNo, amt, itemDesc, email, notifyUrl, returnUrl, clientBackUrl, logistics = false }) {
  const env = readEnv();
  if (!env) throw new Error("NEWEBPAY_NOT_CONFIGURED");
  const { merchantId, hashKey, hashIv, sandbox } = env;
  const fields = {
    MerchantID: merchantId,
    RespondType: "JSON",
    TimeStamp: Math.floor(Date.now() / 1000),
    Version: "2.3",
    LangType: "zh-tw",
    MerchantOrderNo: merchantOrderNo,
    Amt: Math.round(amt),
    ItemDesc: String(itemDesc || "AuraPlayground 商品").replace(/[\r\n']/g, " ").slice(0, 50),
    Email: String(email || "").slice(0, 50),
    NotifyURL: notifyUrl,
    ReturnURL: returnUrl,
    ClientBackURL: clientBackUrl,
    CREDIT: 1,
  };
  if (logistics) {
    fields.CVSCOM = 1; // 店到店取貨不付款，商品已由線上信用卡付款
    fields.LgsType = "C2C";
  }
  const tradeInfo = encryptTradeInfo(fields, hashKey, hashIv);
  const tradeSha = computeTradeSha(tradeInfo, hashKey, hashIv);
  const gateway = sandbox ? GATEWAYS.sandbox : GATEWAYS.production;
  const esc = (value) => String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const inputs = Object.entries({ MerchantID: merchantId, TradeInfo: tradeInfo, TradeSha: tradeSha, Version: "2.3" })
    .map(([key, value]) => `  <input type="hidden" name="${key}" value="${esc(value)}">`)
    .join("\n");
  return { formHtml: `<form id="checkout-form" method="post" action="${gateway}">\n${inputs}\n</form>`, gateway, merchantOrderNo, sandbox };
}

export function parseCallback(body) {
  const env = readEnv();
  if (!env) throw new Error("NEWEBPAY_NOT_CONFIGURED");
  const { MerchantID, TradeInfo, TradeSha } = body || {};
  if (MerchantID !== env.merchantId || typeof TradeInfo !== "string" ||
      !safeEqual(TradeSha, computeTradeSha(TradeInfo, env.hashKey, env.hashIv))) {
    return { valid: false, data: null, status: null };
  }
  try {
    const data = decryptTradeInfo(TradeInfo, env.hashKey, env.hashIv);
    if (data.MerchantID !== env.merchantId) return { valid: false, data: null, status: null };
    return { valid: true, data, status: typeof body.Status === "string" ? body.Status : "" };
  } catch {
    return { valid: false, data: null, status: null };
  }
}
