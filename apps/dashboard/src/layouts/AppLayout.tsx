/* oxlint-disable max-lines, import/max-dependencies -- 布局集中管理导航、顶栏与响应式骨架，拆分会重复传递健康状态与导航开关 */
import { useMediaQuery } from "@mantine/hooks";
import {
    BookOpen,
    LayoutDashboard,
    Menu,
    PawPrint,
    UserCheck,
    Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";

import { capabilitiesFor } from "@/auth/permissions";
import { useAuth } from "@/auth/useAuth";
import { ProfileMenu } from "@/components/ProfileMenu";
import { StatusChip } from "@/components/StatusChip";
import { ThemeSwitch } from "@/components/ThemeSwitch";
import { useHealth } from "@/hooks/useHealth";
import type { HealthState } from "@/hooks/useHealth";
import { formatUptimeCompact } from "@/lib/format";

export type AppOutletContext = {
    readonly healthState: HealthState;
    readonly refreshHealth: () => void;
};

type AuthedUser = NonNullable<ReturnType<typeof useAuth>["user"]>;

function pageLabel(pathname: string): string {
    if (pathname === "/") {
        return "概览";
    }
    if (pathname === "/users") {
        return "用户与角色";
    }
    if (pathname === "/furry-image") {
        return "毛毛图库";
    }
    if (pathname === "/guess-word") {
        return "猜词";
    }
    if (pathname === "/join-approval") {
        return "入群审批";
    }
    if (pathname === "/forbidden") {
        return "权限不足";
    }
    return "页面不存在";
}

function statusMain(state: HealthState): string {
    if (state.status === "online") {
        return "API 已连接";
    }
    if (state.status === "loading") {
        return "正在检测";
    }
    return "API 未连接";
}

function statusMeta(state: HealthState): string {
    if (state.status === "online") {
        return `${formatUptimeCompact(state.data.uptime)} · SQLite · ${state.data.database.latencyMs.toFixed(2)} ms`;
    }
    if (state.status === "loading") {
        return "正在读取 /api/health";
    }
    return state.message;
}

function statusDotClass(state: HealthState): string {
    if (state.status === "online") {
        return "status-dot status-dot--online";
    }
    if (state.status === "loading") {
        return "status-dot status-dot--loading";
    }
    return "status-dot status-dot--offline";
}

function Brand({ closeNav }: { readonly closeNav: () => void }) {
    return (
        <Link
            className="brand"
            to="/"
            aria-label="Nokoribi 概览"
            onClick={closeNav}
        >
            <img
                className="brand__mark"
                src="/fox-mark.svg"
                alt=""
                width="38"
                height="38"
            />
            <span>
                <span className="brand__name">Nokoribi</span>
                <span className="brand__sub">Bot Console</span>
            </span>
        </Link>
    );
}

type RailProps = {
    readonly user: AuthedUser;
    readonly state: HealthState;
    readonly closeNav: () => void;
    readonly inert: boolean;
};

function Rail({ user, state, closeNav, inert }: RailProps) {
    const online = state.status === "online" ? state.data : undefined;
    const { canManageGuessWord, canReadUsers } = capabilitiesFor(
        user,
        user.roles
    );

    return (
        <aside
            className="rail"
            aria-label="主导航"
            aria-hidden={inert ? true : undefined}
            inert={inert}
        >
            <Brand closeNav={closeNav} />

            <nav className="rail__nav">
                <NavLink className="rail__link" to="/" end onClick={closeNav}>
                    <LayoutDashboard
                        className="rail__icon"
                        size={18}
                        strokeWidth={1.8}
                    />
                    <span className="rail__label">概览</span>
                </NavLink>
                {canReadUsers ? (
                    <NavLink
                        className="rail__link"
                        to="/users"
                        onClick={closeNav}
                    >
                        <Users
                            className="rail__icon"
                            size={18}
                            strokeWidth={1.8}
                        />
                        <span className="rail__label">用户与角色</span>
                    </NavLink>
                ) : null}
                <NavLink
                    className="rail__link"
                    to="/furry-image"
                    onClick={closeNav}
                >
                    <PawPrint
                        className="rail__icon"
                        size={18}
                        strokeWidth={1.8}
                    />
                    <span className="rail__label">毛毛图库</span>
                </NavLink>
                {canManageGuessWord ? (
                    <NavLink
                        className="rail__link"
                        to="/guess-word"
                        onClick={closeNav}
                    >
                        <BookOpen
                            className="rail__icon"
                            size={18}
                            strokeWidth={1.8}
                        />
                        <span className="rail__label">猜词</span>
                    </NavLink>
                ) : null}
                <NavLink
                    className="rail__link"
                    to="/join-approval"
                    onClick={closeNav}
                >
                    <UserCheck
                        className="rail__icon"
                        size={18}
                        strokeWidth={1.8}
                    />
                    <span className="rail__label">入群审批</span>
                </NavLink>
            </nav>

            <div className="rail__footer">
                <div className="rail__status-card">
                    <div className="rail__status-top">
                        <span>系统状态</span>
                        <span>
                            {online === undefined ? "—" : `v${online.version}`}
                        </span>
                    </div>
                    <div className="rail__status-main">
                        <span
                            className={statusDotClass(state)}
                            aria-hidden="true"
                        />
                        {statusMain(state)}
                    </div>
                    <div className="rail__status-meta">{statusMeta(state)}</div>
                </div>
                <div className="rail__profile">
                    <img
                        className="avatar"
                        src="/fox-mark.svg"
                        alt=""
                        width="30"
                        height="30"
                    />
                    <div>
                        <div className="rail__profile-name">
                            {user.openidHint}
                        </div>
                        <div className="rail__profile-sub">
                            {user.superUser ? "超级用户" : "已登录"}
                        </div>
                    </div>
                    <ProfileMenu />
                </div>
            </div>
        </aside>
    );
}

type TopbarProps = {
    readonly state: HealthState;
    readonly label: string;
    readonly navOpen: boolean;
    readonly toggleNav: () => void;
};

function Topbar({ state, label, navOpen, toggleNav }: TopbarProps) {
    return (
        <header className="topbar">
            <div className="topbar__left">
                <button
                    className="burger"
                    type="button"
                    aria-label="打开导航"
                    aria-expanded={navOpen}
                    onClick={toggleNav}
                >
                    <Menu size={18} strokeWidth={1.8} />
                </button>
                <div className="breadcrumbs">
                    <span>控制台</span>
                    <span className="breadcrumbs__sep">/</span>
                    <strong>{label}</strong>
                </div>
            </div>

            <div className="topbar__right">
                <StatusChip state={state} />
                <ThemeSwitch />
            </div>
        </header>
    );
}

export function AppLayout() {
    const { user } = useAuth();
    const { state, refresh } = useHealth();
    const location = useLocation();
    const [navOpen, setNavOpen] = useState(false);
    const mobile = useMediaQuery("(max-width: 980px)");

    const closeNav = useCallback(() => {
        setNavOpen(false);
    }, []);

    const toggleNav = useCallback(() => {
        setNavOpen((open) => !open);
    }, []);

    const outletContext = useMemo<AppOutletContext>(
        () => ({ healthState: state, refreshHealth: refresh }),
        [state, refresh]
    );

    useEffect(() => {
        if (!navOpen) {
            return;
        }
        function handleKeyDown(event: KeyboardEvent) {
            if (event.key === "Escape") {
                setNavOpen(false);
            }
        }
        globalThis.addEventListener("keydown", handleKeyDown);
        return () => {
            globalThis.removeEventListener("keydown", handleKeyDown);
        };
    }, [navOpen]);

    if (user === null) {
        return null;
    }

    return (
        <div className="app" data-nav-open={navOpen ? "true" : "false"}>
            <div className="scrim" aria-hidden="true" onClick={closeNav} />

            <Rail
                user={user}
                state={state}
                closeNav={closeNav}
                inert={mobile && !navOpen}
            />

            <div className="workspace">
                <Topbar
                    state={state}
                    label={pageLabel(location.pathname)}
                    navOpen={navOpen}
                    toggleNav={toggleNav}
                />
                <main className="page">
                    <div className="page__inner">
                        <Outlet context={outletContext} />
                    </div>
                </main>
            </div>
        </div>
    );
}
