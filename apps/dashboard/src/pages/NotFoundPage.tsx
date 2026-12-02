import { Link } from "react-router";

export function NotFoundPage() {
    return (
        <section className="not-found">
            <p className="eyebrow">
                <span>404</span>
                Route not found
            </p>
            <h1>这条路还没有铺好。</h1>
            <p className="lede">
                你访问的页面不属于当前的
                Dashboard。等下一批模块上线，也许它就会出现。
            </p>
            <Link to="/" className="button button--primary">
                回到概览
            </Link>
        </section>
    );
}
