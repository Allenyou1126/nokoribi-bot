import { Loader } from "@mantine/core";

type AuthLoadingProps = {
    readonly text?: string;
};

export function AuthLoading({ text = "正在恢复会话…" }: AuthLoadingProps) {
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
                <p className="auth-loading__text">{text}</p>
            </div>
        </div>
    );
}
