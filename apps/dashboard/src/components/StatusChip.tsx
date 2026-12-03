import type { HealthState } from "@/hooks/useHealth";

type StatusChipProps = {
    readonly state: HealthState;
};

export function StatusChip({ state }: StatusChipProps) {
    if (state.status === "online") {
        return (
            <span className="status-chip">
                <span
                    className="status-dot status-dot--online"
                    aria-hidden="true"
                />
                API 在线
            </span>
        );
    }

    if (state.status === "loading") {
        return (
            <span className="status-chip status-chip--loading">
                <span
                    className="status-dot status-dot--loading"
                    aria-hidden="true"
                />
                检测中
            </span>
        );
    }

    return (
        <span className="status-chip status-chip--offline">
            <span
                className="status-dot status-dot--offline"
                aria-hidden="true"
            />
            API 离线
        </span>
    );
}
