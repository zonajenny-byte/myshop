/**
 * 後端 API
 *
 * 本機開發：VITE_API_BASE=http://localhost:3000
 * 正式環境：VITE_API_BASE=https://api.auraplayground.com
 *
 * 沒設定時走 DEMO 模式，用假資料跑完整流程，方便先看畫面。
 */

export const API_BASE = import.meta.env.VITE_API_BASE || "";
export const DEMO = !API_BASE;

async function request(path, { method = "POST", body } = {}) {
  const headers = { "Content-Type": "application/json" };
  const res = await fetch(API_BASE + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `請求失敗（${res.status}）`);
  return data;
}

/** 建立訂單，回傳金流平台所需的自動送出表單 */
export async function createOrder(order) {
  if (DEMO) {
    await sleep(700);
    return { demo: true, orderNo: "DEMO" + Date.now() };
  }
  return request("/api/checkout", { body: order });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 圖片壓到視覺處理的建議邊長再上傳。
 * 這一步直接決定每次判讀的 token 成本，不要省略。
 */
export function imageToBase64(file, maxSide = 1568) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const img = new Image();
    reader.onload = () => { img.src = reader.result; };
    reader.onerror = reject;
    img.onload = () => {
      const side = Math.max(img.width, img.height);
      const scale = side > maxSide ? maxSide / side : 1;
      const cv = document.createElement("canvas");
      cv.width = img.width * scale;
      cv.height = img.height * scale;
      cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
      resolve(cv.toDataURL("image/jpeg", 0.75).split(",")[1]);
    };
    img.onerror = reject;
    reader.readAsDataURL(file);
  });
}
