export const SHIPPING_FEE = 80;
export const FREE_SHIPPING_OVER = 2000;

export function cartPricing(items) {
  const itemsTotal = items.reduce((total, item) => total + item.price, 0);
  const shipping = items.length && itemsTotal < FREE_SHIPPING_OVER ? SHIPPING_FEE : 0;
  return { itemsTotal, shipping, total: Math.round(itemsTotal + shipping) };
}
