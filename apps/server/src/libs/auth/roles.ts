/** 查看用户与角色列表的权限。 */
export const AUTH_USER_READ_ROLE = "auth-user-read";
/** 查看角色列表的权限。 */
export const AUTH_ROLE_READ_ROLE = "auth-role-read";
/** 修改用户角色的权限。 */
export const AUTH_ROLE_MANAGE_ROLE = "auth-role-manage";
/** 设置/取消 super user 的权限。 */
export const AUTH_SUPERUSER_MANAGE_ROLE = "auth-superuser-manage";

/** 认证管理相关的细粒度角色。 */
export const AUTH_MANAGEMENT_ROLES = [
    AUTH_USER_READ_ROLE,
    AUTH_ROLE_READ_ROLE,
    AUTH_ROLE_MANAGE_ROLE,
    AUTH_SUPERUSER_MANAGE_ROLE,
] as const;
