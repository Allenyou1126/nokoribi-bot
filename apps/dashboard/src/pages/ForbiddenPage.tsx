import { ArrowLeft } from "lucide-react";
import { Link } from "react-router";

export function ForbiddenPage() {
    return (
        <section className="state-page">
            <div className="state-card">
                <h1>权限不足</h1>
                <p>
                    你没有访问这个页面的权限。如果你认为这是错误，请联系管理员。
                </p>
                <Link className="btn btn--primary" to="/">
                    <ArrowLeft size={15} strokeWidth={1.8} />
                    回到概览
                </Link>
            </div>
        </section>
    );
}
