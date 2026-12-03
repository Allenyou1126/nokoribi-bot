import { ArrowLeft } from "lucide-react";
import { Link } from "react-router";

export function NotFoundPage() {
    return (
        <section className="state-page">
            <div className="state-card">
                <h1>页面不存在</h1>
                <p>你访问的页面不存在，或已经移动。</p>
                <Link className="btn btn--primary" to="/">
                    <ArrowLeft size={15} strokeWidth={1.8} />
                    回到概览
                </Link>
            </div>
        </section>
    );
}
