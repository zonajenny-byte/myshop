import { Link } from "react-router-dom";
import { usePhysicalProducts } from "../lib/products";
import { CATEGORIES } from "../data/catalog";
import ProductCard from "../components/ProductCard";

export default function Home() {
  const physical = usePhysicalProducts();

  const byCategory = (key) => physical.filter((p) => (p.category || "crystal") === key);

  return (
    <>
      <section className="hero hero-full">
        <div className="tag">AURAPLAYGROUND</div>
        <h1>
          手作的、和用得上的
          <em>水晶與能量選物，都是為了讓明天好過一點。</em>
        </h1>
        <p>
          為日常挑選一件喜歡的水晶或能量小物。
        </p>
        <div className="hero-cta">
          <Link to="/shop">看水晶</Link>
          <Link to="/selected" className="ghost">看能量選物</Link>
        </div>
      </section>

      {CATEGORIES.map((cat) => {
        const items = byCategory(cat.key).slice(0, 5);
        if (items.length === 0) return null;
        return (
          <section key={cat.key}>
            <span className="pill mint">{cat.en}</span>
            <h2 className="hover-en" data-en={cat.en}><span>{cat.name}</span></h2>
            <div className="hrow">
              {items.map((p) => <ProductCard key={p.id} p={{ ...p, kind: "physical" }} />)}
            </div>
            <p style={{ marginTop: 16 }}><Link to={cat.path}>看全部{cat.name} →</Link></p>
          </section>
        );
      })}

    </>
  );
}
