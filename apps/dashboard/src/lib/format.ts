export function formatUptime(totalSeconds: number): string {
    if (totalSeconds < 60) {
        return `${totalSeconds} 秒`;
    }

    const minutes = Math.floor(totalSeconds / 60);
    if (minutes < 60) {
        return `${minutes} 分钟`;
    }

    const hours = Math.floor(minutes / 60);
    const restMinutes = minutes % 60;
    return restMinutes === 0
        ? `${hours} 小时`
        : `${hours} 小时 ${restMinutes} 分`;
}

export function formatTime(isoTime: string): string {
    const date = new Date(isoTime);
    if (Number.isNaN(date.getTime())) {
        return "—";
    }
    return date.toLocaleTimeString("zh-CN", { hour12: false });
}

/** Compact runtime for the metric tile: 12h 34m, 8m, 42s. */
export function formatUptimeCompact(totalSeconds: number): string {
    if (totalSeconds < 60) {
        return `${totalSeconds}s`;
    }

    const minutes = Math.floor(totalSeconds / 60);
    if (minutes < 60) {
        return `${minutes}m`;
    }

    const hours = Math.floor(minutes / 60);
    const restMinutes = minutes % 60;
    return restMinutes === 0 ? `${hours}h` : `${hours}h ${restMinutes}m`;
}

/** Expiry date for a token; null means the token never expires. */
export function formatExpiry(isoTime: string | null): string {
    if (isoTime === null) {
        return "永久";
    }
    const date = new Date(isoTime);
    if (Number.isNaN(date.getTime())) {
        return "—";
    }
    return date.toLocaleDateString("zh-CN");
}

/** 本地日期（YYYY-MM-DD），用于加入时间与 Token 有效期。 */
export function formatDate(isoTime: string | null): string {
    if (isoTime === null) {
        return "—";
    }
    const date = new Date(isoTime);
    if (Number.isNaN(date.getTime())) {
        return "—";
    }
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${month}-${day}`;
}

const RELATIVE_TIME_UNITS = [
    { milliseconds: 86_400_000, label: "天" },
    { milliseconds: 3_600_000, label: "小时" },
    { milliseconds: 60_000, label: "分钟" },
] as const;

/** 相对时间；null 表示从未使用，超过 7 天回退到日期。 */
export function formatRelativeTime(isoTime: string | null): string {
    if (isoTime === null) {
        return "从未";
    }
    const time = Date.parse(isoTime);
    if (!Number.isFinite(time)) {
        return "—";
    }
    const diff = Date.now() - time;
    if (diff < 0 || diff >= 7 * 86_400_000) {
        return formatDate(isoTime);
    }
    const unit = RELATIVE_TIME_UNITS.find((item) => diff >= item.milliseconds);
    if (unit === undefined) {
        return "刚刚";
    }
    return `${Math.floor(diff / unit.milliseconds)} ${unit.label}前`;
}
