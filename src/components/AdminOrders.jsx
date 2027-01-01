import { useEffect, useState } from "react";
import { adminCreateNewebpayShipment, adminGetNewebpayShipmentNumber, adminListOrders, adminShipOrder } from "../lib/adminApi";
import { money } from "../lib/cart";

const PAYMENT_LABELS = { pending: "待付款", paid: "已付款", failed: "付款失敗" };
const date = new Intl.DateTimeFormat("zh-TW", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Taipei" });

function OrderDetails({ order, onUpdate }) {
  const [trackingNumber, setTrackingNumber] = useState(order.trackingNumber || "");
  const [busy, setBusy] = useState(false);
  const [logisticsBusy, setLogisticsBusy] = useState(false);
  const [message, setMessage] = useState("");
  const address = order.shippingTo;
  const storePickup = order.shippingMethod === "newebpay_c2c";
  const providerName = order.paymentProvider === "newebpay" ? "藍新" : "綠界";

  async function ship(event) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const updated = await adminShipOrder(order.orderNo, trackingNumber);
      onUpdate(updated);
      setMessage("已儲存出貨資料。");
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function updateNewebpayShipment(getNumber = false) {
    setLogisticsBusy(true);
    setMessage("");
    try {
      const updated = getNumber
        ? await adminGetNewebpayShipmentNumber(order.orderNo)
        : await adminCreateNewebpayShipment(order.orderNo);
      onUpdate(updated);
      setMessage(getNumber ? "已取得藍新寄件代碼。" : "已建立藍新寄件單。請取得寄件代碼後至超商交寄。 ");
    } catch (error) {
      setMessage(error.message);
    } finally {
      setLogisticsBusy(false);
    }
  }

  return (
    <details style={{ marginTop: 12 }}>
      <summary>
        {order.orderNo} · {PAYMENT_LABELS[order.status] || order.status} · {money(order.amount)}
        {order.sandbox && ` · ${providerName}測試`}
        {(address || storePickup) && order.status === "paid" && (order.shippedAt ? " · 已出貨" : " · 待出貨")}
      </summary>
      <p>{order.buyer?.name} · {order.buyer?.email}</p>
      <p>下單時間 {date.format(new Date(order.createdAt))}</p>
      {order.tradeNo && <p>{providerName}交易序號 {order.tradeNo}</p>}
      {order.stockIssue && <p className="msg err" role="alert">付款已成功，但庫存需要人工核對：{order.stockIssue}</p>}
      {storePickup && <p>配送方式：藍新店到店（線上刷卡）</p>}
      {storePickup && address?.storeName && <p>取件門市：{address.storeName} · {address.storeId} · {address.address}</p>}
      {storePickup && order.logisticsStatusName && <p>物流狀態：{order.logisticsStatusName}</p>}
      {storePickup && order.lgsNo && <p>藍新物流寄件單號：{order.lgsNo}</p>}
      {storePickup && order.storePrintNo && <p>超商機台寄件代碼：{order.storePrintNo}</p>}
      {storePickup && order.logisticsIssue && <p className="msg err" role="alert">藍新物流：{order.logisticsIssue}</p>}
      <ul>
        {(order.itemDetails || (order.items || []).map((id) => ({ id, name: id }))).map((item, index) => (
          <li key={`${item.id}-${index}`}>{item.name}{item.quantity > 1 ? ` × ${item.quantity}` : ""}</li>
        ))}
      </ul>
      <p>運費 {money(order.shipping || 0)}</p>
      {address && !storePickup && <p>收件資訊 {address.county}{address.address} · {address.phone}{address.note && ` · ${address.note}`}</p>}
      {order.shippedAt && <p>出貨時間 {date.format(new Date(order.shippedAt))}</p>}
      {storePickup && order.status === "paid" && (
        <div>
          {order.logisticsStatus !== "created" && order.logisticsStatus !== "ready_to_ship" && (
            <button className="btn" type="button" disabled={logisticsBusy} onClick={() => updateNewebpayShipment(false)}>
              {logisticsBusy ? "處理中⋯⋯" : order.logisticsStatus === "failed" ? "重試建立藍新寄件單" : "建立藍新寄件單"}
            </button>
          )}
          {order.logisticsStatus === "created" && !order.storePrintNo && (
            <button className="btn" type="button" disabled={logisticsBusy} onClick={() => updateNewebpayShipment(true)}>
              {logisticsBusy ? "處理中⋯⋯" : "取得超商寄件代碼"}
            </button>
          )}
          {message && <p role="status">{message}</p>}
        </div>
      )}
      {address && !storePickup && order.status === "paid" && (
        <form onSubmit={ship}>
          <label className="flabel" htmlFor={`tracking-${order.orderNo}`}>物流單號</label>
          <input id={`tracking-${order.orderNo}`} className="field" value={trackingNumber}
            maxLength={100} required onChange={(event) => setTrackingNumber(event.target.value)} />
          <button className="btn" disabled={busy || !trackingNumber.trim()}>
            {order.shippedAt ? "更新物流單號" : "標記已出貨"}
          </button>
          {message && <p role="status">{message}</p>}
        </form>
      )}
    </details>
  );
}

export default function AdminOrders() {
  const [orders, setOrders] = useState(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    adminListOrders().then((list) => { if (active) setOrders(list); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, []);

  const query = search.trim().toLowerCase();
  const filtered = orders?.filter((order) => [order.orderNo, order.tradeNo, order.trackingNumber,
    order.buyer?.name, order.buyer?.email].some((value) => String(value ?? "").toLowerCase().includes(query)));

  return (
    <section className="card" id="admin-orders" style={{ marginBottom: 20 }}>
      <h2 style={{ fontSize: 22 }}>訂單管理</h2>
      <label className="flabel" htmlFor="order-search">搜尋訂單編號、交易序號、物流單號、姓名或 Email</label>
      <input id="order-search" className="field" type="search" value={search}
        onChange={(event) => setSearch(event.target.value)} />
      {error && <p className="msg err" role="alert">{error}</p>}
      {!orders && !error && <p role="status">載入訂單中⋯⋯</p>}
      {filtered?.length === 0 && <p>{query ? "找不到符合的訂單。" : "目前沒有訂單。"}</p>}
      {filtered?.map((order) => <OrderDetails key={order.orderNo} order={order}
        onUpdate={(updated) => setOrders((list) => list.map((entry) => entry.orderNo === updated.orderNo ? updated : entry))} />)}
    </section>
  );
}
