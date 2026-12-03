import type { LucideIcon } from "lucide-react";
import { ArrowUpRight, Box, Database, RefreshCw, Timer } from "lucide-react";

import type { HealthState } from "@/hooks/useHealth";
import { formatUptime, formatUptimeCompact } from "@/lib/format";

function statusLabel(state: HealthState): string {
    if (state.status === "online") {
        return "API 已连接";
    }
    if (state.status === "loading") {
        return "正在检测";
    }
    return "API 未连接";
}

function statusShort(state: HealthState): string {
    if (state.status === "online") {
        return "在线";
    }
    if (state.status === "loading") {
        return "检测中";
    }
    return "离线";
}

function statusPillClass(state: HealthState): string {
    if (state.status === "online") {
        return "pill pill--success";
    }
    if (state.status === "loading") {
        return "pill pill--primary";
    }
    return "pill pill--danger";
}

function statusDotClass(state: HealthState): string {
    if (state.status === "online") {
        return "status-dot status-dot--online status-dot--sm";
    }
    if (state.status === "loading") {
        return "status-dot status-dot--loading status-dot--sm";
    }
    return "status-dot status-dot--offline status-dot--sm";
}

function signalClass(state: HealthState): string {
    if (state.status === "online") {
        return "signal";
    }
    if (state.status === "loading") {
        return "signal signal--loading";
    }
    return "signal signal--offline";
}

type MetricTileProps = {
    readonly Icon: LucideIcon;
    readonly label: string;
    readonly value: string;
    readonly suffix?: string;
};

function MetricTile({ Icon, label, value, suffix }: MetricTileProps) {
    return (
        <div className="metric-tile">
            <p className="metric-tile__label">
                <Icon size={11} strokeWidth={1.8} />
                {label}
            </p>
            <p className="metric-tile__value">
                {value}
                {suffix === undefined ? undefined : <small>{suffix}</small>}
            </p>
        </div>
    );
}

function ServiceMeta({ state }: { readonly state: HealthState }) {
    if (state.status === "online") {
        return (
            <>
                Nokoribi Bot <span className="mono">v{state.data.version}</span>{" "}
                · 已运行 {formatUptime(state.data.uptime)}
            </>
        );
    }
    if (state.status === "loading") {
        return "正在读取 /api/health";
    }
    return state.message;
}

type ServicePulseProps = {
    readonly state: HealthState;
    readonly refresh: () => void;
};

export function ServicePulse({ state, refresh }: ServicePulseProps) {
    const online = state.status === "online" ? state.data : undefined;
    const loading = state.status === "loading";

    return (
        <section className="pulse-card">
            <div className="pulse-card__top">
                <p className="panel-label">服务状态</p>
                <span className={statusPillClass(state)}>
                    <span
                        className={statusDotClass(state)}
                        aria-hidden="true"
                    />
                    {statusShort(state)}
                </span>
            </div>

            <div className="pulse-card__main">
                <div>
                    <h2 className="pulse-card__status">{statusLabel(state)}</h2>
                    <p className="pulse-card__meta">
                        <ServiceMeta state={state} />
                    </p>
                </div>
                <div className={signalClass(state)} aria-hidden="true">
                    <span className="signal__dot" />
                </div>
            </div>

            <div className="metric-row">
                <MetricTile
                    Icon={Box}
                    label="版本"
                    value={online?.version ?? "—"}
                />
                <MetricTile
                    Icon={Timer}
                    label="运行时长"
                    value={
                        online === undefined
                            ? "—"
                            : formatUptimeCompact(online.uptime)
                    }
                />
                <MetricTile
                    Icon={Database}
                    label="数据库延迟"
                    value={
                        online === undefined
                            ? "—"
                            : online.database.latencyMs.toFixed(2)
                    }
                    suffix={online === undefined ? undefined : "ms"}
                />
            </div>

            <div className="pulse-card__actions">
                <button
                    className="btn btn--primary"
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
                    查看原始响应
                    <ArrowUpRight size={14} strokeWidth={1.8} />
                </a>
            </div>
        </section>
    );
}
