import { CircleAlert, Lock, Plus, X } from "lucide-react";
import { useCallback, useState } from "react";
import type { ChangeEvent, KeyboardEvent } from "react";

const ROLE_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/u;
const MAX_ROLES = 32;

type RoleEditorProps = {
    readonly roles: readonly string[];
    readonly catalog: readonly string[];
    readonly editable: boolean;
    readonly disabled: boolean;
    readonly isSelf: boolean;
    readonly onChange: (roles: string[]) => void;
};

function validateRole(role: string, roles: readonly string[]): string | null {
    if (role === "") {
        return "请输入角色名。";
    }
    if (!ROLE_PATTERN.test(role)) {
        return "角色名只能包含小写字母、数字、下划线和连字符，并以字母开头。";
    }
    if (roles.includes(role)) {
        return "这个角色已经选中。";
    }
    if (roles.length >= MAX_ROLES) {
        return `最多 ${MAX_ROLES} 个角色。`;
    }
    return null;
}

function RoleChip({
    role,
    editable,
    disabled,
    onRemove,
}: {
    readonly role: string;
    readonly editable: boolean;
    readonly disabled: boolean;
    readonly onRemove: (role: string) => void;
}) {
    const handleRemove = useCallback(() => {
        onRemove(role);
    }, [onRemove, role]);

    return (
        <span className="um-role-chip" title={role}>
            {role}
            {editable ? (
                <button
                    type="button"
                    aria-label={`移除角色 ${role}`}
                    onClick={handleRemove}
                    disabled={disabled}
                >
                    <X size={12} strokeWidth={1.8} />
                </button>
            ) : null}
        </span>
    );
}

function SuggestionChip({
    role,
    disabled,
    onAdd,
}: {
    readonly role: string;
    readonly disabled: boolean;
    readonly onAdd: (role: string) => void;
}) {
    const handleAdd = useCallback(() => {
        onAdd(role);
    }, [onAdd, role]);

    return (
        <button
            className="um-suggestion"
            type="button"
            onClick={handleAdd}
            disabled={disabled}
            title={role}
        >
            {role}
        </button>
    );
}

// oxlint-disable-next-line max-lines-per-function -- 角色编辑集中管理草稿、校验、建议与只读状态
export function RoleEditor({
    roles,
    catalog,
    editable,
    disabled,
    isSelf,
    onChange,
}: RoleEditorProps) {
    const [input, setInput] = useState("");
    const [inputError, setInputError] = useState<string | null>(null);

    const addRole = useCallback(
        (value: string) => {
            const role = value.trim().toLowerCase();
            const error = validateRole(role, roles);
            if (error !== null) {
                setInputError(error);
                return;
            }
            onChange([...roles, role]);
            setInput("");
            setInputError(null);
        },
        [onChange, roles]
    );

    const removeRole = useCallback(
        (role: string) => {
            onChange(roles.filter((item) => item !== role));
            setInputError(null);
        },
        [onChange, roles]
    );

    const handleInputChange = useCallback(
        (event: ChangeEvent<HTMLInputElement>) => {
            setInput(event.target.value);
            if (inputError !== null) {
                setInputError(null);
            }
        },
        [inputError]
    );

    const handleAdd = useCallback(() => {
        addRole(input);
    }, [addRole, input]);

    const handleKeyDown = useCallback(
        (event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key === "Enter") {
                event.preventDefault();
                addRole(input);
            }
        },
        [addRole, input]
    );

    const suggestions = catalog.filter((role) => !roles.includes(role));

    return (
        <section className="um-section">
            <div className="um-section__head">
                <h3 className="um-section__title">角色</h3>
                <span className="um-section__hint mono">
                    {roles.length} / {MAX_ROLES}
                </span>
            </div>

            <div className="um-role-chips">
                {roles.length === 0 ? (
                    <span className="um-role-empty">无角色</span>
                ) : (
                    roles.map((role) => (
                        <RoleChip
                            key={role}
                            role={role}
                            editable={editable}
                            disabled={disabled}
                            onRemove={removeRole}
                        />
                    ))
                )}
            </div>

            {editable ? (
                <>
                    <div className="um-role-form">
                        <input
                            className="input"
                            type="text"
                            value={input}
                            onChange={handleInputChange}
                            onKeyDown={handleKeyDown}
                            placeholder="输入角色名，例如 furry-image"
                            aria-label="添加角色"
                            maxLength={64}
                            disabled={disabled}
                        />
                        <button
                            className="btn btn--secondary"
                            type="button"
                            onClick={handleAdd}
                            disabled={disabled}
                        >
                            <Plus size={13} strokeWidth={1.8} />
                            添加
                        </button>
                    </div>

                    {suggestions.length > 0 ? (
                        <div className="um-role-suggestions">
                            <span className="um-role-suggestions__label">
                                已有角色
                            </span>
                            {suggestions.map((role) => (
                                <SuggestionChip
                                    key={role}
                                    role={role}
                                    disabled={disabled}
                                    onAdd={addRole}
                                />
                            ))}
                        </div>
                    ) : null}

                    {inputError === null ? null : (
                        <p className="um-inline-error" role="alert">
                            {inputError}
                        </p>
                    )}

                    <p className="um-hint">
                        角色名会转为小写；最多 {MAX_ROLES} 个。
                    </p>

                    {isSelf ? (
                        <p className="um-note um-note--warn">
                            <CircleAlert size={12} strokeWidth={1.8} />
                            这是你自己的账号；保存后当前会话权限会立即更新。
                        </p>
                    ) : null}
                </>
            ) : (
                <p className="um-readonly-note">
                    <Lock size={12} strokeWidth={1.8} />
                    只读；需要角色管理权限才能修改角色。
                </p>
            )}
        </section>
    );
}
