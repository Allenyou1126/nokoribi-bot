import { NavLink, Outlet } from "react-router";

export function AppLayout() {
    return (
        <div className="shell">
            <header className="site-header">
                <NavLink to="/" className="brand">
                    <span className="brand__mark" aria-hidden="true" />
                    <span className="brand__text">
                        <span className="brand__name">Nokoribi</span>
                        <span className="brand__sub">残り火 / console</span>
                    </span>
                </NavLink>

                <nav className="site-nav" aria-label="主导航">
                    <NavLink
                        to="/"
                        end
                        className={({ isActive }) =>
                            isActive
                                ? "site-nav__link site-nav__link--active"
                                : "site-nav__link"
                        }
                    >
                        概览
                    </NavLink>
                    <span className="site-nav__soon">插件 · 规划中</span>
                    <span className="site-nav__soon">设置 · 规划中</span>
                </nav>
            </header>

            <main className="site-main">
                <Outlet />
            </main>

            <footer className="site-footer">
                <span>Nokoribi Bot</span>
                <span className="site-footer__sep" aria-hidden="true">
                    /
                </span>
                <span>Hono × Vite × React Router</span>
                <span className="site-footer__mono">placeholder build</span>
            </footer>
        </div>
    );
}
