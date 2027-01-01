/** NewebPay NDNS store-to-store logistics API (C2C). */
import crypto from "node:crypto";
import { isSandbox } from "./newebpay.js";

const API_BASE = {
  sandbox: "https://ccore.newebpay.com/API/Logistic",
  production: "https://core.newebpay.com/API/Logistic",
};

function credentials() {
  const merchantId = process.env.NEWEBPAY_MERCHANT_ID?.trim();
  const hashKey = process.env.NEWEBPAY_HASH_KEY?.trim();
  const hashIv = process.env.NEWEBPAY_HASH_IV?.trim();
  if (!merchantId || !hashKey || !hashIv) throw new Error("NEWEBPAY_NOT_CONFIGURED");
  if (Buffer.byteLength(hashKey, "utf8") !== 32 || Buffer.byteLength(hashIv, "utf8") !== 16) {
    throw new Error("NEWEBPAY_KEY_LENGTH_INVALID");
  }
  return { merchantId, hashKey, hashIv };
}

function encryptJson(value, hashKey, hashIv) {
  const cipher = crypto.createCipheriv("aes-256-cbc", Buffer.from(hashKey, "utf8"), Buffer.from(hashIv, "utf8"));
  return Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]).toString("hex");
}

function decryptJson(encrypted, hashKey, hashIv) {
  if (typeof encrypted !== "string" || !/^(?:[0-9a-f]{2})+$/i.test(encrypted)) {
    throw new Error("NEWEBPAY_LOGISTICS_ENCRYPTED_DATA_INVALID");
  }
  const decipher = crypto.createDecipheriv("aes-256-cbc", Buffer.from(hashKey, "utf8"), Buffer.from(hashIv, "utf8"));
  const plain = Buffer.concat([decipher.update(Buffer.from(encrypted, "hex")), decipher.final()]).toString("utf8");
  return JSON.parse(plain);
}

function hashData(encrypted, hashKey, hashIv) {
  return crypto.createHash("sha256")
    .update(`HashKey=${hashKey}&${encrypted}&HashIV=${hashIv}`, "utf8")
    .digest("hex").toUpperCase();
}

function safeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = Buffer.from(left.toUpperCase(), "utf8");
  const b = Buffer.from(right.toUpperCase(), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function callApi(path, data) {
  const { merchantId, hashKey, hashIv } = credentials();
  const encrypted = encryptJson(data, hashKey, hashIv);
  const payload = new URLSearchParams({
    UID_: merchantId,
    EncryptData_: encrypted,
    HashData_: hashData(encrypted, hashKey, hashIv),
    Version_: "1.0",
    RespondType_: "JSON",
  });
  const base = isSandbox() ? API_BASE.sandbox : API_BASE.production;
  const response = await fetch(`${base}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: payload,
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.Status !== "SUCCESS") {
    throw new Error(`藍新物流 API 失敗：${String(result.Message || result.Status || response.status).slice(0, 120)}`);
  }
  if ((result.UID || result.UID_) && (result.UID || result.UID_) !== merchantId) {
    throw new Error("藍新物流回傳商店代號不符");
  }
  if (!safeEqual(result.HashData, hashData(result.EncryptData, hashKey, hashIv))) {
    throw new Error("藍新物流回傳簽章驗證失敗");
  }
  return decryptJson(result.EncryptData, hashKey, hashIv);
}

function shipType(value) {
  const raw = String(value || "").trim().toUpperCase();
  if (["1", "2", "3", "4"].includes(raw)) return raw;
  if (raw.includes("7-ELEVEN") || raw === "SEVEN" || raw === "統一超商") return "1";
  if (raw.includes("FAMILY") || raw.includes("全家")) return "2";
  if (raw.includes("HI-LIFE") || raw.includes("HILIFE") || raw.includes("萊爾富")) return "3";
  if (raw.includes("OK")) return "4";
  throw new Error("藍新回傳的超商類型無法辨識");
}

export async function createShipment(order) {
  if (order.shippingMethod !== "newebpay_c2c") throw new Error("訂單不是藍新店到店配送");
  const recipient = order.shippingTo || {};
  if (!recipient.storeId || !recipient.storeType || !recipient.phone) {
    throw new Error("訂單缺少取件門市或手機資料");
  }
  const result = await callApi("createShipment", {
    MerchantOrderNo: order.orderNo,
    TradeType: 3,
    UserName: String(recipient.name || order.buyer?.name || "").slice(0, 20),
    UserTel: String(recipient.phone).slice(0, 10),
    UserEmail: String(order.buyer?.email || "").slice(0, 50),
    StoreID: String(recipient.storeId).slice(0, 10),
    Amt: Math.round(Number(order.amount)),
    NotifyURL: `${process.env.BACKEND_URL}/api/newebpay/logistics/notify`,
    ItemDesc: (order.itemDetails || []).map((item) => item.name).join(", ").slice(0, 100),
    LgsType: "C2C",
    ShipType: shipType(recipient.storeType),
    TimeStamp: Math.floor(Date.now() / 1000),
  });
  if (result.MerchantOrderNo && result.MerchantOrderNo !== order.orderNo) {
    throw new Error("藍新物流回傳的訂單編號不符");
  }
  return result;
}

export async function getShipmentNumber(orderNo) {
  const result = await callApi("getShipmentNo", {
    MerchantOrderNo: [orderNo],
    TimeStamp: Math.floor(Date.now() / 1000),
  });
  const success = Array.isArray(result.SUCCESS) ? result.SUCCESS : [];
  const error = Array.isArray(result.ERROR) ? result.ERROR : [];
  const shipment = success.find((item) => item.MerchantOrderNo === orderNo);
  if (!shipment) throw new Error(String(error.find((item) => item.MerchantOrderNo === orderNo)?.ErrorMessage || "藍新尚未提供寄件代碼，請稍後再試。"));
  return shipment;
}

export function parseNotification(body) {
  const { merchantId, hashKey, hashIv } = credentials();
  if (body?.UID_ !== merchantId || typeof body?.EncryptData_ !== "string" ||
      !safeEqual(body?.HashData_, hashData(body.EncryptData_, hashKey, hashIv))) {
    return { valid: false, data: null };
  }
  try {
    const data = decryptJson(body.EncryptData_, hashKey, hashIv);
    return { valid: data.MerchantOrderNo && data.LgsType === "C2C", data };
  } catch {
    return { valid: false, data: null };
  }
}
