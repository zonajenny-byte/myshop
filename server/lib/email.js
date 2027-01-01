/**
 * 寄信（Resend）。直接用 fetch，不拉 SDK——
 * 我們只需要「送一封信」這一種呼叫，為此多一個套件依賴不划算。
 *
 * 跟 line.js 同樣的原則：這是輔助功能，不是關鍵路徑。
 * 沒設定、寄失敗、Resend 掛掉，都不該讓訂單處理跟著失敗，
 * 所以這裡的函式永遠不丟例外，失敗只印 log。
 *
 * 免費方案是每月 3000 封、但每天上限 100 封。一般訂單量夠用，
 * 如果做活動一天可能超過 100 筆，要先升級方案，不然信會寄不出去。
 */
import { randomUUID } from "node:crypto";

const API_KEY = process.env.RESEND_API_KEY?.trim();
// 寄件人。網域要先在 Resend 後台驗證過才能用自己的網域，
// 還沒驗證前可以用 onboarding@resend.dev，但只能寄給你自己註冊的信箱。
const FROM = process.env.RESEND_FROM || "AuraPlayground <onboarding@resend.dev>";

export function isConfigured() {
  return !!API_KEY;
}

/** 送一封信。回傳 true/false 讓呼叫端知道結果，但不丟例外。 */
export async function send({ to, subject, html, idempotencyKey }) {
  if (!API_KEY) return false;

  const key = idempotencyKey || randomUUID();
  const body = JSON.stringify({ from: FROM, to: [to], subject, html });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${API_KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key": key,
        },
        signal: AbortSignal.timeout(6000),
        body,
      });
      if (res.ok) {
        const { id } = await res.json().catch(() => ({}));
        console.log("[email] Resend 已受理:", id || "(無信件編號)");
        return true;
      }
      console.error("[email] 寄送失敗:", res.status);
      if (res.status !== 429 && res.status < 500) return false;
    } catch (error) {
      console.error("[email] 寄送發生錯誤:", error.name);
    }
    if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}

/* ---------- 信件樣板 ---------- */

const money = (n) => "NT$" + Math.round(Number(n) || 0).toLocaleString("en-US");
const escapeHtml = (value) => String(value ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&#39;");

/** 所有信共用的外框，維持品牌一致 */
function wrap(innerHtml) {
  return `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#FDFAFB;
    font-family:'Noto Serif TC',Georgia,serif;color:#3D3444;line-height:1.85">
    <div style="max-width:520px;margin:0 auto;background:#fff;border-radius:20px;
      padding:32px 28px;box-shadow:0 4px 18px rgba(61,52,68,.07)">
      <div style="font-size:19px;letter-spacing:.14em;margin-bottom:4px">
        AURA<span style="color:#E05C87">PLAYGROUND</span></div>
      <div style="font-size:12px;color:#8B8296;letter-spacing:.16em;font-style:italic;
        margin-bottom:26px">每天進步一點，成為更好的自己</div>
      ${innerHtml}
      <div style="margin-top:30px;padding-top:18px;border-top:1px solid rgba(61,52,68,.1);
        font-size:12px;color:#8B8296;line-height:1.7">
        這封信由系統自動寄出。
      </div>
    </div></body></html>`;
}

export function orderConfirmTemplate(order) {
  const items = order.items || [];
  const digital = items.filter((id) => id.startsWith("AP-SL-") && !id.endsWith(":sub"));
  const subs = items.filter((id) => id.endsWith(":sub"));
  const physical = items.filter((id) => id.startsWith("PH-"));

  const rows = [];
  if (physical.length) rows.push(["實體商品", `${physical.length} 件，備貨後寄出`]);
  if (digital.length) rows.push(["數位商品", `${digital.length} 件`]);
  if (subs.length) rows.push(["訂閱", `${subs.length} 項`]);

  const shipInfo = order.shippingTo
    ? `<div style="background:#FFEEF3;border-radius:14px;padding:14px 16px;margin-top:18px">
         <div style="font-size:12px;color:#8B8296;letter-spacing:.1em;margin-bottom:6px">收件資訊</div>
         <div style="font-size:14px">${escapeHtml(order.shippingTo.county)}${escapeHtml(order.shippingTo.address)}</div>
       </div>`
    : "";

  return {
    subject: `訂單成立 ${order.orderNo}｜AuraPlayground`,
    html: wrap(`
      <h1 style="font-size:22px;font-weight:400;margin:0 0 14px">謝謝你的訂購</h1>
      <p style="font-size:14.5px;margin:0 0 20px">
        ${escapeHtml(order.buyer?.name)} 你好，付款已經完成，訂單成立了。
      </p>
      <div style="background:#F4F1F6;border-radius:14px;padding:16px 18px">
        <div style="font-size:12px;color:#8B8296;letter-spacing:.1em;margin-bottom:8px">訂單編號</div>
        <div style="font-family:monospace;font-size:15px;margin-bottom:14px">${order.orderNo}</div>
        ${rows.map(([k, v]) => `
          <div style="display:flex;justify-content:space-between;font-size:14px;margin-top:8px">
            <span style="color:#8B8296">${k}</span><span>${v}</span></div>`).join("")}
        <div style="display:flex;justify-content:space-between;font-size:16px;
          margin-top:14px;padding-top:12px;border-top:1px solid rgba(61,52,68,.1)">
          <span>合計</span><span>${money(order.amount)}</span></div>
      </div>
      ${shipInfo}
      ${digital.length || subs.length ? `
        <p style="font-size:14px;margin:22px 0 0">
          如需這筆數位商品訂單的協助，請聯絡店家並提供訂單編號。
        </p>` : ""}
      ${physical.length ? `
        <p style="font-size:14px;margin:18px 0 0">
          實體商品預計在 3–5 個工作天內出貨。
        </p>` : ""}
    `),
  };
}
