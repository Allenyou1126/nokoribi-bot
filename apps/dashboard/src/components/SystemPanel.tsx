import { ArrowUpRight } from "lucide-react";

import type { HealthState } from "@/hooks/useHealth";
import { formatTime } from "@/lib/format";

export function SystemPanel({ state }: { readonly state: HealthState }) {
    const online = state.status === "online" ? state.data : undefined;

    return (
        <aside className="panel info-panel">
            <div className="panel__head">
                <h2 className="panel__title">系统</h2>
            </div>
            <div className="panel__body">
                <dl className="info-list">
                    <div className="info-row">
                        <dt>源</dt>
                        <dd>/api/health</dd>
                    </div>
                    <div className="info-row">
                        <dt>检查</dt>
                        <dd>
                            {online === undefined
                                ? "—"
                                : formatTime(online.timestamp)}
                        </dd>
                    </div>
                    <div className="info-row">
                        <dt>数据库</dt>
                        <dd>{online === undefined ? "—" : "SQLite · WAL"}</dd>
                    </div>
                </dl>
                <div className="info-panel__foot">
                    <a
                        className="text-link"
                        href="/api/health"
                        target="_blank"
                        rel="noreferrer"
                    >
                        查看 API 响应
                        <ArrowUpRight size={13} strokeWidth={1.8} />
                    </a>
                </div>
            </div>
        </aside>
    );
}
