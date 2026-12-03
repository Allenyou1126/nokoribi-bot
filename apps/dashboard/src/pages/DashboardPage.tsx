import { useHealth } from "@/hooks/useHealth";
import type { HealthResponse } from "@/lib/api";
import { formatTime, formatUptime } from "@/lib/format";

const plannedModules = [
    {
        index: "01",
        title: "插件管理",
        description: "查看运行中的插件与命令，并按群启用或停用。",
    },
    {
        index: "02",
        title: "配置与日志",
        description: "在线编辑配置、检索运行日志，了解机器人的实时状态。",
    },
    {
        index: "03",
        title: "用户与角色",
        description: "通过管理 API 分配角色，管理控制台与 API 的访问权限。",
    },
] as const;

function formatDatabase(health: HealthResponse | undefined): string {
    return health === undefined
        ? "—"
        : `SQLite · ${health.database.latencyMs} ms`;
}

export function DashboardPage() {
    const { state, refresh } = useHealth();
    const health = state.status === "online" ? state.data : undefined;

    return (
        <>
            <section className="hero">
                <div className="hero__copy">
                    <p className="eyebrow">
                        <span>01</span>
                        Control plane / placeholder
                    </p>
                    <h1>
                        灰烬还温，
                        <br />
                        <em>界面正在生长。</em>
                    </h1>
                    <p className="lede">
                        这里是 Nokoribi Bot 的 Dashboard 占位页面。React Router
                        路由、Vite 构建与 Hono API 已经在这条流水线上汇合。
                    </p>
                    <div className="hero__actions">
                        <button
                            type="button"
                            className="button button--primary"
                            onClick={refresh}
                        >
                            重新检测 API
                        </button>
                        <a
                            className="button button--ghost"
                            href="/api/health"
                            target="_blank"
                            rel="noreferrer"
                        >
                            查看 API 响应
                        </a>
                    </div>
                </div>

                <aside className="hero__aside" aria-label="服务状态">
                    <span className="vertical-mark" aria-hidden="true">
                        残り火
                    </span>
                    <div className="pulse-card">
                        <div className="pulse-card__head">
                            <p className="card-label">Service pulse</p>
                            <span
                                className={`status-dot status-dot--${state.status}`}
                                aria-hidden="true"
                            />
                        </div>
                        <output className="pulse-card__status">
                            {state.status === "loading" && "正在连接 API"}
                            {state.status === "online" && "API 已连接"}
                            {state.status === "offline" && "API 未连接"}
                        </output>
                        <p className="pulse-card__hint">
                            {state.status === "loading" &&
                                "正在等待 Hono 服务响应…"}
                            {state.status === "online" &&
                                `Nokoribi Bot v${state.data.version} · 已运行 ${formatUptime(state.data.uptime)}`}
                            {state.status === "offline" && state.message}
                        </p>
                        <dl className="pulse-card__metrics">
                            <div>
                                <dt>源</dt>
                                <dd>/api/health</dd>
                            </div>
                            <div>
                                <dt>检查</dt>
                                <dd>
                                    {health === undefined
                                        ? "—"
                                        : formatTime(health.timestamp)}
                                </dd>
                            </div>
                            <div>
                                <dt>数据库</dt>
                                <dd>{formatDatabase(health)}</dd>
                            </div>
                        </dl>
                        <button
                            type="button"
                            className="text-button"
                            onClick={refresh}
                        >
                            重新检测
                        </button>
                    </div>
                </aside>
            </section>

            <section className="modules" aria-labelledby="modules-title">
                <div className="modules__intro">
                    <p className="eyebrow eyebrow--muted">
                        <span>02</span>
                        Roadmap
                    </p>
                    <h2 id="modules-title">下一批模块</h2>
                    <p>占位页之后，控制台会从这些入口开始生长。</p>
                </div>

                <ol className="module-list">
                    {plannedModules.map((module) => (
                        <li key={module.index} className="module-row">
                            <span className="module-row__index">
                                {module.index}
                            </span>
                            <div className="module-row__body">
                                <h3>{module.title}</h3>
                                <p>{module.description}</p>
                            </div>
                            <span className="module-row__badge">规划中</span>
                        </li>
                    ))}
                </ol>
            </section>
        </>
    );
}
