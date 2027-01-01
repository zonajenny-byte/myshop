import { cartPricing } from "./lib/pricing.js";
import * as products from "./store.js";

function getItem(id) {
  const product = products.get(id);
  if (!product || product.soldOut || product.stock === 0) return null;
  return { id, kind: "physical", name: product.name, price: product.price };
}

const trim = (value) => typeof value === "string" ? value.trim() : "";

export function prepareCheckout(body = {}) {
  const { items, amount, buyer, shippingTo } = body;
  const shippingMethod = body.shippingMethod || "home_delivery";
  if (!["home_delivery", "newebpay_c2c"].includes(shippingMethod)) {
    return { message: "請選擇有效的配送方式。" };
  }
  if (!Array.isArray(items) || !items.length || items.length > 100 ||
      items.some((id) => typeof id !== "string") || new Set(items).size !== items.length) {
    return { message: "購物袋的品項有誤，請重新選擇商品。" };
  }

  const name = trim(buyer?.name);
  const email = trim(buyer?.email);
  if (!name || name.length > 100 || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) {
    return { message: "請填寫姓名和有效的 Email。" };
  }

  const itemDetails = items.map(getItem);
  if (itemDetails.some((item) => !item || !Number.isFinite(item.price) || item.price <= 0)) {
    return { message: "購物袋內有商品已售完、下架或變更，請重新整理購物袋。" };
  }

  const pricing = cartPricing(itemDetails);
  if (!Number.isSafeInteger(pricing.total) || pricing.total <= 0 || amount !== pricing.total) {
    return { message: "結帳金額已變更，請重新整理商店並確認金額後再付款。" };
  }
  if (shippingMethod === "newebpay_c2c" && pricing.total > 20000) {
    return { message: "藍新超商店到店訂單金額上限為 NT$20,000，請改選宅配。" };
  }

  const phone = trim(shippingTo?.phone);
  const county = trim(shippingTo?.county);
  const street = trim(shippingTo?.address);
  if (!/^09\d{8}$/.test(phone)) {
    return { message: "請填寫有效的 09 開頭手機號碼。" };
  }
  if (shippingMethod === "home_delivery" && (!county || county.length > 20 || street.length < 6 || street.length > 250)) {
    return { message: "請填寫有效的宅配地址。" };
  }

  return {
    items, itemDetails,
    bundle: null,
    amount: pricing.total,
    shipping: pricing.shipping,
    shippingMethod,
    buyer: { name, email, taxId: trim(buyer?.taxId).slice(0, 20) || null },
    shippingTo: shippingMethod === "home_delivery"
      ? { phone, county, address: street, note: trim(shippingTo?.note).slice(0, 500) }
      : { phone },
  };
}
