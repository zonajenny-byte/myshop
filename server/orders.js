/**
 * 訂單持久化。JSON 檔案存法，跟 store.js 同一套模式。
 * 正式量大之後建議換真資料庫，介面（create/get/markPaid/markFailed）保持一樣就好。
 */
import fs from "node:fs";
import crypto from "node:crypto";
import { dataFile, writeJson } from "./lib/dataDir.js";

const FILE = dataFile("orders.json");

function load() {
  if (!fs.existsSync(FILE)) return [];
  try { return JSON.parse(fs.readFileSync(FILE, "utf8")); }
  catch { return []; }
}
function save(list) {
  writeJson(FILE, list);
}

let orders = load();

/** 商店訂單編號：綠界限制英數字、最多 20 碼，這裡用時間戳＋亂碼湊在限制內 */
function genOrderNo() {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `AP${ts}${rand}`;
}

export function create({ items, itemDetails, bundle, amount, shipping, shippingMethod = "home_delivery", buyer, shippingTo, discountCode, sandbox, paymentProvider = "ecpay" }) {
  const order = {
    orderNo: genOrderNo(),
    receiptToken: crypto.randomBytes(24).toString("base64url"),
    items, itemDetails, bundle, amount, shipping, shippingMethod, sandbox, paymentProvider,
    buyer, shippingTo,
    discountCode: discountCode || null, // 有帶折扣碼的話存這裡，付款確認成功才會去標記用掉
    status: "pending", // pending → paid | failed
    createdAt: new Date().toISOString(),
    paidAt: null,
    tradeNo: null, // 金流平台交易序號，付款成功才會有
  };
  const next = [...orders, order];
  save(next);
  orders = next;
  return order;
}

export function get(orderNo) {
  return orders.find((o) => o.orderNo === orderNo);
}

export function markPaid(orderNo, tradeNo, { stockIssue = null, stockDeducted = false } = {}) {
  const idx = orders.findIndex((o) => o.orderNo === orderNo);
  if (idx === -1) return null;
  const updated = {
    ...orders[idx], status: "paid", paidAt: new Date().toISOString(), tradeNo,
    stockDeductedAt: stockDeducted && !stockIssue ? new Date().toISOString() : null,
    stockIssue,
  };
  delete updated.failReason;
  return replace(idx, updated);
}

export function markFailed(orderNo, reason) {
  const idx = orders.findIndex((o) => o.orderNo === orderNo);
  if (idx === -1) return null;
  if (orders[idx].status === "paid") return orders[idx];
  return replace(idx, { ...orders[idx], status: "failed", failReason: reason });
}

export function updateLogistics(orderNo, patch) {
  const idx = orders.findIndex((o) => o.orderNo === orderNo);
  if (idx === -1) return null;
  return replace(idx, { ...orders[idx], ...patch });
}

function replace(index, updated) {
  const next = orders.slice();
  next[index] = updated;
  save(next);
  orders = next;
  return updated;
}

export function list() {
  return orders;
}

export function markShipped(order, trackingNumber) {
  const updated = { ...order, trackingNumber, shippedAt: order.shippedAt || new Date().toISOString() };
  const next = orders.map((entry) => entry.orderNo === order.orderNo ? updated : entry);
  save(next);
  orders = next;
  return updated;
}

/**
 * 過去 hours 小時內已付款訂單的彙總。給 LINE「匯總」回覆用。
 * 只算 status==="paid" 的，pending/failed 不計入營收。
 */
export function summarize(hours, sandbox) {
  const since = Date.now() - hours * 60 * 60 * 1000;
  const recent = orders.filter((o) => o.status === "paid" && o.paidAt &&
    (sandbox === undefined || o.sandbox === undefined || o.sandbox === sandbox) &&
    new Date(o.paidAt).getTime() >= since);
  const total = recent.reduce((a, o) => a + (Number(o.amount) || 0), 0);
  return { count: recent.length, total, orders: recent };
}
