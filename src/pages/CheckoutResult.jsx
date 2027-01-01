import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { API_BASE } from "../lib/api";

const headings = { pending: "等待付款確認", paid: "付款完成", failed: "付款未完成", unknown: "暫時無法確認付款" };
const messages = {
  pending: "正在等候付款通知。如果你已經付款，請稍後重新整理這個頁面。",
  paid: "謝謝你的訂購。訂單確認信會寄到你填寫的 Email。",
  failed: "這筆訂單尚未完成付款。請回商店重新結帳，或聯絡店家確認交易狀態。",
  unknown: "如果你已經付款，請保留金流交易資訊並聯絡店家確認。",
};

export default function CheckoutResult() {
  const [params] = useSearchParams();
  const orderNo = params.get("order");
  const receipt = params.get("receipt");
  const [result, setResult] = useState({ status: "pending" });
  const canCheck = !!(API_BASE && orderNo && receipt);

  useEffect(() => {
    if (!canCheck) return;
    const controller = new AbortController();
    let timer;
    let attempts = 0;

    async function check() {
      try {
        const response = await fetch(`${API_BASE}/api/checkout/${encodeURIComponent(orderNo)}/status`, {
          headers: { "X-Order-Receipt": receipt },
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("order_status_unavailable");
        const data = await response.json();
        setResult(data);
        attempts += 1;
        if (data.status === "pending" && attempts < 8) timer = setTimeout(check, 3000);
      } catch {
        if (!controller.signal.aborted) setResult({ status: "unknown" });
      }
    }

    check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [canCheck, orderNo, receipt]);

  const status = canCheck && Object.hasOwn(headings, result.status) ? result.status : "unknown";
  return (
    <section className="card" style={{ marginBlock: 40, maxWidth: 560 }}>
      <div role="status">
        <h1>{headings[status]}</h1>
        {result.sandbox && <p>{result.paymentProvider === "newebpay" ? "藍新測試交易" : "綠界測試交易"}</p>}
        {canCheck && <p>訂單編號 {orderNo}</p>}
        {result.status === "paid" && result.shippingMethod === "newebpay_c2c" && result.shippingTo?.storeName && (
          <p>取件門市：{result.shippingTo.storeName} · {result.shippingTo.address}</p>
        )}
        <p>{messages[status]}</p>
      </div>
      <Link className="btn" to="/shop">回商店</Link>
    </section>
  );
}
