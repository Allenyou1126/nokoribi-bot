export type DatabaseHealth = {
    driver: "sqlite";
    status: "ok";
    latencyMs: number;
};

export type HealthResponse = {
    status: "ok";
    service: string;
    version: string;
    uptime: number;
    timestamp: string;
    database: DatabaseHealth;
};

export async function fetchHealth(
    signal?: AbortSignal
): Promise<HealthResponse> {
    const response = await fetch("/api/health", {
        signal,
        headers: { Accept: "application/json" },
    });

    if (!response.ok) {
        throw new Error(`API 返回 HTTP ${response.status}`);
    }

    return (await response.json()) as HealthResponse;
}
