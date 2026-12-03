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
