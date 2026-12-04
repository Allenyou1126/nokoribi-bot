import { ExternalLink, RefreshCw } from "lucide-react";
import { useOutletContext } from "react-router";

import { useAuth } from "@/auth/useAuth";
import { ServicePulse } from "@/components/ServicePulse";
import { SessionPanel } from "@/components/SessionPanel";
import { SystemPanel } from "@/components/SystemPanel";
import type { AppOutletContext } from "@/layouts/AppLayout";

import "@/styles/overview.css";

type PageHeadProps = {
    readonly loading: boolean;
    readonly refresh: () => void;
};

function PageHead({ loading, refresh }: PageHeadProps) {
    return (
        <div className="page-head">
            <div>
                <h1 className="page-title">概览</h1>
                <p className="page-lede">
                    Nokoribi Bot 的服务状态、运行环境与当前会话。
                </p>
            </div>
            <div className="page-actions">
                <button
                    className="btn btn--secondary"
                    type="button"
                    onClick={refresh}
                    disabled={loading}
                    aria-busy={loading}
                >
                    <RefreshCw size={15} strokeWidth={1.8} />
                    {loading ? "检测中…" : "重新检测"}
                </button>
                <a
                    className="btn btn--ghost"
                    href="/api/health"
                    target="_blank"
                    rel="noreferrer"
                >
                    <ExternalLink size={15} strokeWidth={1.8} />
                    API 响应
                </a>
            </div>
        </div>
    );
}

export function DashboardPage() {
    const { healthState, refreshHealth } = useOutletContext<AppOutletContext>();
    const { user, token } = useAuth();
    const loading = healthState.status === "loading";

    return (
        <>
            <PageHead loading={loading} refresh={refreshHealth} />
            <div className="overview-grid">
                <ServicePulse state={healthState} refresh={refreshHealth} />
                <SystemPanel state={healthState} />
            </div>
            <SessionPanel user={user} token={token} />
        </>
    );
}
