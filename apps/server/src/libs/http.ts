const API_PREFIX = "/api";

/** 判断请求路径是否属于 JSON API，避免 SPA 回退吞掉 API 404。 */
export function isApiPath(pathname: string): boolean {
    return pathname === API_PREFIX || pathname.startsWith(`${API_PREFIX}/`);
}
