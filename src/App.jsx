import { useEffect, useState } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { CartProvider, useCart } from "./lib/cart";
import { fetchPhysical } from "./lib/products";
import { fetchSocialLinks } from "./lib/socialLinks";
import CartDrawer from "./components/CartDrawer";
import AnnouncementModal from "./components/AnnouncementModal";
import Home from "./pages/Home";
import Shop from "./pages/Shop";
import Admin from "./pages/Admin";
import CheckoutResult from "./pages/CheckoutResult";
import ProductDetail from "./pages/ProductDetail";
import Articles from "./pages/Articles";
import ArticleDetail from "./pages/ArticleDetail";

const TAGLINE = "每天進步一點，成為更好的自己";
const NAV = [
  ["/", "首頁", "Home", true],
  ["/shop", "水晶", "Crystal", false],
  ["/selected", "能量選物", "Selected", false],
  ["/articles", "文章", "Journal", false],
];

function Header({ onMenu }) {
  return (
    <header className="site-head">
      <div className="wrap head-in">
        {/* 手機版才顯示的漢堡按鈕，桌機用下面的橫向 nav */}
        <button className="hamburger" onClick={onMenu} aria-label="開啟選單">
          <span /><span /><span />
        </button>

        <Link to="/" className="brandbox" style={{ textDecoration: "none", color: "inherit" }}>
          <div className="brand">AURA<b>PLAYGROUND</b></div>
          <div className="tagline">{TAGLINE}</div>
        </Link>

        <nav className="nav-desktop">
          {NAV.map(([to, label, en, end]) => (
            <NavLink key={to} to={to} end={end}
              className={({ isActive }) => (isActive ? "on" : "")}>
              <span className="nav-en" data-en={en}><span>{label}</span></span>
            </NavLink>
          ))}
        </nav>
      </div>
    </header>
  );
}

/** 手機版側邊選單，從左邊滑出（參考一般購物網站的做法） */
function MobileMenu({ open, onClose }) {
  const { count, setOpen: setCartOpen } = useCart();
  if (!open) return null;

  return (
    <div className="menu-scrim" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <nav className="menu-panel">
        <div className="menu-head">
          <span className="brand" style={{ fontSize: 18 }}>AURA<b>PLAYGROUND</b></span>
          <button className="x" onClick={onClose} aria-label="關閉選單">✕</button>
        </div>

        <div className="menu-sect">選單</div>
        {NAV.map(([to, label, en, end]) => (
          <NavLink key={to} to={to} end={end} onClick={onClose}
            className={({ isActive }) => "menu-item" + (isActive ? " on" : "")}>
            {label}
          </NavLink>
        ))}

        <div className="menu-sect">我的</div>
        <button className="menu-item" onClick={() => { onClose(); setCartOpen(true); }}>
          購物袋{count > 0 ? `（${count}）` : ""}
        </button>
      </nav>
    </div>
  );
}

/** 全站統一：不管在哪一頁，購物袋都固定在右下角 */
function CartFab() {
  const { count, setOpen } = useCart();
  return (
    <button className="fab-cart" onClick={() => setOpen(true)} aria-label="購物袋">
      <span className="fab-ic">🛍</span>
      {count > 0 && <span className="fab-count">{count}</span>}
    </button>
  );
}

/**
 * LINE、IG 的官方連結，堆疊在購物袋按鈕上方。
 * 後台沒填連結的就不顯示——不會有一顆按鈕點下去哪裡都去不了。
 */
function SocialFabs() {
  const [links, setLinks] = useState(null);
  useEffect(() => { fetchSocialLinks().then(setLinks); }, []);
  if (!links) return null;

  const items = [
    links.lineUrl && { key: "line", url: links.lineUrl, label: "官方 LINE", icon: "💬" },
    links.igUrl && { key: "ig", url: links.igUrl, label: "官方 Instagram", icon: "📷" },
  ].filter(Boolean);

  if (items.length === 0) return null;

  return (
    <div className="fab-social-stack">
      {items.map((it) => (
        <a key={it.key} className="fab-social" href={it.url} target="_blank"
          rel="noopener noreferrer" aria-label={it.label} title={it.label}>
          {it.icon}
        </a>
      ))}
    </div>
  );
}

function Footer() {
  const [links, setLinks] = useState(null);
  useEffect(() => { fetchSocialLinks().then(setLinks); }, []);

  const contactLinks = [
    links?.lineUrl && { label: "官方 LINE", url: links.lineUrl },
    links?.igUrl && { label: "Instagram", url: links.igUrl },
  ].filter(Boolean);

  return (
    <footer>
      <div className="wrap footer-content">
        <div className="fbrand">{TAGLINE}</div>
        <div className="footer-columns">
          <section className="footer-block" aria-labelledby="footer-contact-title">
            <h2 id="footer-contact-title">客服聯絡</h2>
            {contactLinks.length ? (
              <div className="footer-contact-links">
                {contactLinks.map((item) => (
                  <a key={item.label} href={item.url} target="_blank" rel="noopener noreferrer">
                    {item.label} <span aria-hidden="true">↗</span>
                  </a>
                ))}
              </div>
            ) : (
              <p>聯絡客服時，請附上訂單編號以便查詢。</p>
            )}
            <p>商品瑕疵、寄錯或訂單問題，請聯絡客服並提供訂單編號。</p>
          </section>

          <section className="footer-block" aria-labelledby="footer-refund-title">
            <h2 id="footer-refund-title">退貨與退款</h2>
            <p>網路購買的實體商品，收受商品後七日內可依規定通知解除契約，無須說明理由或負擔費用。依消費者要求製作的客製商品等法定例外，會於購買前另行清楚告知。</p>
            <p>退款將於收到退回商品或取回商品次日起十五日內辦理。需要協助時，請透過客服連結聯絡並提供訂單編號。</p>
            <div className="footer-law-links">
              <a href="https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=J0170001" target="_blank" rel="noopener noreferrer">消費者保護法第 19 條與第 19-2 條</a>
              <a href="https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=J0170012" target="_blank" rel="noopener noreferrer">通訊交易解除權例外規定</a>
            </div>
          </section>
        </div>
        <div className="footer-bottom">AuraPlayground × SuperStar．價格為新台幣含稅。</div>
      </div>
    </footer>
  );
}

/** 公告只在首頁跳，其他頁面不打擾 */
function HomeAnnouncement() {
  const { pathname } = useLocation();
  if (pathname !== "/") return null;
  return <AnnouncementModal />;
}

export default function App() {
  const [menuOpen, setMenuOpen] = useState(false);

  // 一開始就把能量小物清單拉進來，購物袋才能正確解析商品 ID，
  // 不用等到 Home 或 Shop 頁面先渲染過一次。
  useEffect(() => { fetchPhysical(); }, []);

  return (
    <CartProvider>
      <Header onMenu={() => setMenuOpen(true)} />
      <MobileMenu open={menuOpen} onClose={() => setMenuOpen(false)} />
      <main className="wrap">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/shop" element={<Shop categoryKey="crystal" />} />
          <Route path="/selected" element={<Shop categoryKey="selected" />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="/checkout/result" element={<CheckoutResult />} />
          <Route path="/product/:id" element={<ProductDetail />} />
          <Route path="/articles" element={<Articles />} />
          <Route path="/article/:id" element={<ArticleDetail />} />
          {["/skills/*", "/skill/*", "/tools/*"].map((path) => (
            <Route key={path} path={path} element={<Navigate to="/shop" replace />} />
          ))}
          <Route path="*" element={<Home />} />
        </Routes>
      </main>
      <Footer />
      <SocialFabs />
      <CartFab />
      <CartDrawer />
      <HomeAnnouncement />
    </CartProvider>
  );
}
