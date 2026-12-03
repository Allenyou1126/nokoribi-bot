import { Loader } from "@mantine/core";

export function AuthLoading() {
    return (
        <div className="auth-loading">
            <div className="auth-loading__card">
                <img
                    className="auth-loading__mark"
                    src="/fox-mark.svg"
                    alt=""
                    width="64"
                    height="64"
                />
                <Loader size={18} type="dots" color="ice" />
                <p className="auth-loading__text">正在恢复会话…</p>
            </div>
        </div>
    );
}
