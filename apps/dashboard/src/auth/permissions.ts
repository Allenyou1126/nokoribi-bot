import type { AuthUser } from "@/lib/api";

/** 查看用户与角色列表的权限。 */
export const AUTH_USER_READ_ROLE = "auth-user-read";
/** 查看角色目录的权限。 */
export const AUTH_ROLE_READ_ROLE = "auth-role-read";
/** 修改用户角色的权限。 */
export const AUTH_ROLE_MANAGE_ROLE = "auth-role-manage";
/** 设置/取消 super user 的权限。 */
export const AUTH_SUPERUSER_MANAGE_ROLE = "auth-superuser-manage";
/** 管理猜词词库的权限。 */
export const GUESS_WORD_ROLE = "guess-word";

/** 页面能力；SuperUser 全部为 true。 */
export type UserCapabilities = {
    readonly canReadUsers: boolean;
    readonly canManageRoles: boolean;
    readonly canManageSuperUser: boolean;
    readonly canManageGuessWord: boolean;
};

/** 由当前用户与角色计算页面能力；不包含展示用角色词典。 */
export function capabilitiesFor(
    user: AuthUser | null,
    roles: readonly string[]
): UserCapabilities {
    const superUser = user?.superUser === true;
    return {
        canReadUsers: superUser || roles.includes(AUTH_USER_READ_ROLE),
        canManageRoles: superUser || roles.includes(AUTH_ROLE_MANAGE_ROLE),
        canManageSuperUser:
            superUser || roles.includes(AUTH_SUPERUSER_MANAGE_ROLE),
        canManageGuessWord: superUser || roles.includes(GUESS_WORD_ROLE),
    };
}
