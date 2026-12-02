import { useCallback, useEffect, useState } from "react";

import { fetchHealth, type HealthResponse } from "@/lib/api";

type HealthState =
    | { status: "loading" }
    | { status: "online"; data: HealthResponse }
    | { status: "offline"; message: string };

interface UseHealthResult {
    state: HealthState;
    refresh: () => void;
}

export function useHealth(): UseHealthResult {
    const [state, setState] = useState<HealthState>({ status: "loading" });
    const [requestId, setRequestId] = useState(0);

    const refresh = useCallback(() => {
        setRequestId((value) => value + 1);
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        setState({ status: "loading" });

        fetchHealth(controller.signal)
            .then((data) => {
                setState({ status: "online", data });
            })
            .catch((error: unknown) => {
                if (controller.signal.aborted) {
                    return;
                }
                setState({
                    status: "offline",
                    message:
                        error instanceof Error ? error.message : "未知错误",
                });
            });

        return () => controller.abort();
    }, [requestId]);

    return { state, refresh };
}
