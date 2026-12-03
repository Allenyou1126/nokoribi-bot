import { useCallback, useEffect, useRef, useState } from "react";

import { fetchHealth } from "@/lib/api";
import type { HealthResponse } from "@/lib/api";

export type HealthState =
    | { status: "loading" }
    | { status: "online"; data: HealthResponse }
    | { status: "offline"; message: string };

export type UseHealthResult = {
    state: HealthState;
    refresh: () => void;
};

export function useHealth(): UseHealthResult {
    const [state, setState] = useState<HealthState>({ status: "loading" });
    const controllerRef = useRef<AbortController | null>(null);

    const load = useCallback(async (signal: AbortSignal) => {
        try {
            const data = await fetchHealth(signal);
            if (!signal.aborted) {
                setState({ status: "online", data });
            }
        } catch (error: unknown) {
            if (!signal.aborted) {
                const message =
                    error instanceof Error &&
                    error.message.startsWith("API 返回")
                        ? error.message
                        : "无法连接到 API";
                setState({
                    status: "offline",
                    message,
                });
            }
        }
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        controllerRef.current = controller;
        // oxlint-disable-next-line react/set-state-in-effect -- 首屏请求必须在 effect 中发起，状态更新发生在 await 之后
        void load(controller.signal);

        return () => {
            controllerRef.current?.abort();
        };
    }, [load]);

    const refresh = useCallback(() => {
        controllerRef.current?.abort();

        const controller = new AbortController();
        controllerRef.current = controller;
        setState({ status: "loading" });
        void load(controller.signal);
    }, [load]);

    return { state, refresh };
}
