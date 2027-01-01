import { createContext, useContext, useMemo, useState, useCallback } from "react";
import { cartPricing } from "../../server/lib/pricing.js";
import { byId } from "./products";

const CartCtx = createContext(null);

export function CartProvider({ children }) {
  const [ids, setIds] = useState(() => new Set());
  const [open, setOpen] = useState(false);

  const toggle = useCallback((id) => {
    setIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (byId(id)) next.add(id);
      return next;
    });
  }, []);

  const remove = useCallback((id) => {
    setIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const value = useMemo(() => {
    const items = [...ids].map(byId).filter(Boolean);
    return {
      items, ...cartPricing(items), count: items.length,
      has: (id) => ids.has(id), toggle, remove, open, setOpen,
    };
  }, [ids, open, toggle, remove]);

  return <CartCtx.Provider value={value}>{children}</CartCtx.Provider>;
}

export const useCart = () => {
  const ctx = useContext(CartCtx);
  if (!ctx) throw new Error("useCart 必須包在 CartProvider 裡");
  return ctx;
};

export const money = (n) => "NT$" + Math.round(n).toLocaleString("en-US");
