import { getAuth, initOidcAuthMiddleware } from "@hono/oidc-auth";
import type { MiddlewareHandler } from "hono";
import { z } from "zod";

import { getConfig } from "@/libs/config";
import { getLogger } from "@/libs/logger";

export function oidc(): MiddlewareHandler {
    const config = getConfig();

    return initOidcAuthMiddleware({
        OIDC_AUTH_SECRET: config.oidc.jwtSecret,
        OIDC_ISSUER: config.oidc.issuer,
        OIDC_CLIENT_ID: config.oidc.clientId,
        OIDC_CLIENT_SECRET: config.oidc.clientSecret,
        OIDC_SCOPES: config.oidc.scopes.join(" "),
        OIDC_REDIRECT_URI: config.oidc.callbackUrl,
        OIDC_AUTH_EXPIRES: config.oidc.expireInterval.toString(),
        OIDC_AUTH_REFRESH_INTERVAL: config.oidc.refreshInterval.toString(),
    });
}

export function requireAuth(...requiredRoles: string[]): MiddlewareHandler {
    const config = getConfig();
    const authLogger = getLogger("auth");

    // oxlint-disable-next-line max-statements
    return async function requestLogger(c, next) {
        const { url } = c.req;
        const path = url.slice(url.indexOf("/", 8));
        const auth = await getAuth(c);
        if (auth === null) {
            authLogger.debug(`${path}: session unavailable.`);
            return;
        }
        const rolesParsed = z
            .array(z.string().min(1))
            .safeParse(auth[config.oidc.roleClaim]);
        if (!rolesParsed.success) {
            authLogger.debug(`${path}: roles claim unavailable.`);
            authLogger.debug(
                `${config.oidc.roleClaim}: type not match.`,
                rolesParsed.error.message
            );
            return;
        }
        const roles = rolesParsed.data;
        if (config.oidc.requiredRole !== undefined) {
            requiredRoles.push(config.oidc.requiredRole);
        }

        if (!requiredRoles.every((r) => roles.includes(r))) {
            authLogger.debug(
                `${path}: required role not match. provided: ${roles}`
            );
            return;
        }

        c.set("oidcRoles", roles);

        await next();
    };
}
