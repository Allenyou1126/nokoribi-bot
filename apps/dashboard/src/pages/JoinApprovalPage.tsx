/* oxlint-disable max-lines, react/set-state-in-effect, react/exhaustive-effect-dependencies -- 页面集中管理群组/配置加载与表单，拆分会重复传递大量状态 */
import { notifications } from "@mantine/notifications";
import {
    CircleAlert,
    Info,
    MessageSquareText,
    RefreshCw,
    Save,
    ShieldAlert,
    ShieldCheck,
    TrendingUp,
    Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ChangeEvent, KeyboardEvent, MouseEvent, ReactNode } from "react";

import {
    ApiError,
    fetchJoinApprovalConfig,
    fetchJoinApprovalGroups,
    saveJoinApprovalConfig,
} from "@/lib/api";
import type {
    JoinApprovalConfig,
    JoinApprovalConfigInput,
    JoinApprovalGroup,
} from "@/lib/api";

const MAX_KEYWORDS = 200;
const MAX_KEYWORD_LENGTH = 100;

type JoinApprovalForm = {
    keywordsEnabled: boolean;
    keywords: string[];
};

type ConfigState =
    | "idle"
    | "loading"
    | "unconfigured"
    | "disabled"
    | "enabled"
    | "denied"
    | "error";

const DEFAULT_FORM: JoinApprovalForm = {
    keywordsEnabled: true,
    keywords: [],
};

const GATE_ICONS = {
    empty: Users,
    denied: ShieldAlert,
    error: CircleAlert,
} as const;

function toForm(config: JoinApprovalConfig): JoinApprovalForm {
    return {
        keywordsEnabled: config.keywordsEnabled,
        keywords: [...config.keywords],
    };
}

function hasActiveCondition(form: JoinApprovalForm): boolean {
    return form.keywordsEnabled && form.keywords.length > 0;
}

function statusStateOf(
    configState: ConfigState
): "on" | "off" | "unconfigured" | "loading" {
    if (configState === "enabled") {
        return "on";
    }
    if (configState === "disabled") {
        return "off";
    }
    if (configState === "unconfigured") {
        return "unconfigured";
    }
    return "loading";
}

function statusLabelOf(configState: ConfigState): string {
    if (configState === "enabled") {
        return "已开启";
    }
    if (configState === "disabled") {
        return "已关闭";
    }
    if (configState === "unconfigured") {
        return "未配置";
    }
    return "读取中…";
}

function PageGate({
    icon,
    title,
    children,
}: {
    readonly icon: "empty" | "denied" | "error";
    readonly title: string;
    readonly children: ReactNode;
}) {
    const Icon = GATE_ICONS[icon];
    return (
        <section className="panel ja-gate">
            <div className="ja-gate__inner">
                <span
                    className={`ja-gate__icon${
                        icon === "denied" ? " ja-gate__icon--warn" : ""
                    }`}
                >
                    <Icon size={20} strokeWidth={1.8} />
                </span>
                <h2>{title}</h2>
                <div className="ja-gate__text">{children}</div>
            </div>
        </section>
    );
}

function KeywordChip({
    keyword,
    disabled,
    onRemove,
}: {
    readonly keyword: string;
    readonly disabled: boolean;
    readonly onRemove: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
    return (
        <span className="ja-chip">
            {keyword}
            <button
                type="button"
                data-keyword={keyword}
                aria-label={`移除关键词 ${keyword}`}
                onClick={onRemove}
                disabled={disabled}
            >
                ×
            </button>
        </span>
    );
}

// oxlint-disable-next-line max-lines-per-function, max-statements -- 页面集中管理群组、配置、开关和表单状态
export function JoinApprovalPage() {
    const [groups, setGroups] = useState<JoinApprovalGroup[]>([]);
    const [groupsState, setGroupsState] = useState<
        "loading" | "ready" | "error"
    >("loading");
    const [groupsError, setGroupsError] = useState<string | null>(null);
    const [permissionErrors, setPermissionErrors] = useState(0);
    const [selectedGroupId, setSelectedGroupId] = useState("");
    const [configState, setConfigState] = useState<ConfigState>("idle");
    const [configError, setConfigError] = useState<string | null>(null);
    const [configUpdatedAt, setConfigUpdatedAt] = useState<string | null>(null);
    const [form, setForm] = useState<JoinApprovalForm>(DEFAULT_FORM);
    const [keywordInput, setKeywordInput] = useState("");
    const [busy, setBusy] = useState(false);
    const [configRetry, setConfigRetry] = useState(0);

    const selectedGroup = useMemo(
        () => groups.find((group) => group.groupId === selectedGroupId),
        [groups, selectedGroupId]
    );

    const activeConditions = form.keywordsEnabled ? 1 : 0;
    const activeForm = hasActiveCondition(form);
    const configReady =
        configState === "unconfigured" ||
        configState === "disabled" ||
        configState === "enabled";
    const showControls = configState !== "denied" && configState !== "error";
    const statusState = statusStateOf(configState);
    const statusLabel = statusLabelOf(configState);
    const saveDisabled = busy || (configState === "enabled" && !activeForm);

    const loadGroups = useCallback(async () => {
        setGroupsState("loading");
        setGroupsError(null);
        setPermissionErrors(0);
        try {
            const data = await fetchJoinApprovalGroups();
            setGroups(data.groups);
            setPermissionErrors(data.permissionErrors);
            setGroupsState("ready");
            setSelectedGroupId((current) =>
                current !== "" &&
                data.groups.some((group) => group.groupId === current)
                    ? current
                    : (data.groups[0]?.groupId ?? "")
            );
        } catch (error) {
            setGroupsState("error");
            setGroupsError(
                error instanceof ApiError ? error.message : "无法加载群组"
            );
        }
    }, []);

    useEffect(() => {
        void loadGroups();
    }, [loadGroups]);

    useEffect(() => {
        if (selectedGroupId === "") {
            setConfigState("idle");
            return;
        }

        let active = true;
        setConfigState("loading");
        setConfigError(null);
        setConfigUpdatedAt(null);
        fetchJoinApprovalConfig(selectedGroupId)
            .then((config) => {
                if (!active) {
                    return null;
                }
                if (config === null) {
                    setForm(DEFAULT_FORM);
                    setConfigUpdatedAt(null);
                    setConfigState("unconfigured");
                    return null;
                }
                setForm(toForm(config));
                setConfigUpdatedAt(config.updatedAt);
                setConfigState(config.enabled ? "enabled" : "disabled");
                return null;
            })
            .catch((error: unknown) => {
                if (!active) {
                    return;
                }
                if (error instanceof ApiError && error.status === 403) {
                    setConfigState("denied");
                    return;
                }
                setConfigError(
                    error instanceof ApiError ? error.message : "无法读取配置"
                );
                setConfigState("error");
            });

        return () => {
            active = false;
        };
    }, [selectedGroupId, configRetry]);

    const handleGroupChange = useCallback(
        (event: ChangeEvent<HTMLSelectElement>) => {
            setSelectedGroupId(event.target.value);
        },
        []
    );

    const handleRefresh = useCallback(() => {
        if (!busy) {
            void loadGroups();
        }
    }, [busy, loadGroups]);

    const handleConfigRetry = useCallback(() => {
        setConfigRetry((current) => current + 1);
    }, []);

    const handleKeywordInput = useCallback(
        (event: ChangeEvent<HTMLInputElement>) => {
            setKeywordInput(event.target.value);
        },
        []
    );

    const addKeyword = useCallback(() => {
        const value = keywordInput.trim();
        if (value === "") {
            return;
        }
        if (value.length > MAX_KEYWORD_LENGTH) {
            notifications.show({
                title: "关键词太长",
                message: `单个关键词最多 ${MAX_KEYWORD_LENGTH} 个字符`,
                color: "red",
            });
            return;
        }
        if (
            form.keywords.some(
                (keyword) => keyword.toLowerCase() === value.toLowerCase()
            )
        ) {
            notifications.show({
                title: "已存在",
                message: value,
                color: "yellow",
            });
            return;
        }
        if (form.keywords.length >= MAX_KEYWORDS) {
            notifications.show({
                title: `最多 ${MAX_KEYWORDS} 个关键词`,
                message: "请先移除一些关键词",
                color: "red",
            });
            return;
        }
        setForm((current) => ({
            ...current,
            keywords: [...current.keywords, value],
        }));
        setKeywordInput("");
    }, [form.keywords, keywordInput]);

    const handleAddKeyword = useCallback(() => {
        addKeyword();
    }, [addKeyword]);

    const handleKeywordKeyDown = useCallback(
        (event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key === "Enter") {
                event.preventDefault();
                addKeyword();
            }
        },
        [addKeyword]
    );

    const handleRemoveKeyword = useCallback(
        (event: MouseEvent<HTMLButtonElement>) => {
            const { keyword } = event.currentTarget.dataset;
            if (keyword === undefined) {
                return;
            }
            setForm((current) => ({
                ...current,
                keywords: current.keywords.filter((item) => item !== keyword),
            }));
        },
        []
    );

    const handleKeywordsEnabled = useCallback(
        (event: ChangeEvent<HTMLInputElement>) => {
            setForm((current) => ({
                ...current,
                keywordsEnabled: event.target.checked,
            }));
        },
        []
    );

    const putConfig = useCallback(
        // oxlint-disable-next-line eslint/max-statements -- 保存集中处理成功、403、409 与普通错误
        async (
            input: JoinApprovalConfigInput,
            successTitle: string,
            successMessage: string
        ) => {
            if (selectedGroupId === "" || busy) {
                return;
            }
            setBusy(true);
            try {
                const saved = await saveJoinApprovalConfig(selectedGroupId, {
                    ...input,
                    expectedUpdatedAt: configUpdatedAt ?? undefined,
                });
                setForm(toForm(saved));
                setConfigUpdatedAt(saved.updatedAt);
                setConfigState(saved.enabled ? "enabled" : "disabled");
                notifications.show({
                    title: successTitle,
                    message: successMessage,
                    color: "teal",
                });
            } catch (error) {
                if (error instanceof ApiError && error.status === 403) {
                    setConfigState("denied");
                    notifications.show({
                        title: "没有访问权限",
                        message: "只有群主或管理员可以修改这个群的自动审批。",
                        color: "red",
                    });
                    return;
                }
                if (error instanceof ApiError && error.status === 409) {
                    notifications.show({
                        title: "配置已被其他管理员修改",
                        message: "正在重新读取最新配置，请确认后再保存。",
                        color: "yellow",
                    });
                    setConfigRetry((current) => current + 1);
                    return;
                }
                notifications.show({
                    title: "保存失败",
                    message:
                        error instanceof ApiError
                            ? error.message
                            : "无法连接服务器",
                    color: "red",
                });
            } finally {
                setBusy(false);
            }
        },
        [busy, configUpdatedAt, selectedGroupId]
    );

    const handleToggle = useCallback(() => {
        if (
            busy ||
            configState === "idle" ||
            configState === "loading" ||
            configState === "denied" ||
            configState === "error"
        ) {
            return;
        }
        if (configState === "enabled") {
            void putConfig(
                { enabled: false },
                "自动审批已关闭",
                "条件已保留，开启后生效。"
            );
            return;
        }
        if (!activeForm) {
            notifications.show({
                title: "还不能开启",
                message: "请先启用关键词条件并至少添加一个关键词。",
                color: "yellow",
            });
            return;
        }
        void putConfig(
            { enabled: true },
            "自动审批已开启",
            "满足关键词条件的申请会自动通过。"
        );
    }, [activeForm, busy, configState, putConfig]);

    const handleSave = useCallback(() => {
        if (busy) {
            return;
        }
        if (configState === "enabled" && !activeForm) {
            notifications.show({
                title: "无法保存",
                message: "开启状态下至少需要启用关键词条件并有一个关键词。",
                color: "red",
            });
            return;
        }
        void putConfig(
            {
                keywordsEnabled: form.keywordsEnabled,
                keywords: form.keywords,
            },
            "设置已保存",
            "新的审批条件已经生效。"
        );
    }, [activeForm, busy, configState, form, putConfig]);

    return (
        <>
            <div className="page-head ja-page-head">
                <div>
                    <h1 className="page-title">入群自动审批</h1>
                    <p className="page-lede">
                        符合条件的加群申请自动通过，其余保持待处理。
                    </p>
                </div>
                <div className="page-actions">
                    <button
                        className="btn btn--ghost"
                        type="button"
                        onClick={handleRefresh}
                        disabled={groupsState === "loading" || busy}
                    >
                        <RefreshCw size={15} strokeWidth={1.8} />
                        刷新群组
                    </button>
                </div>
            </div>

            {groupsState === "ready" && permissionErrors > 0 ? (
                <div className="ja-top-warning">
                    <div className="ja-banner ja-banner--warn">
                        <CircleAlert size={15} strokeWidth={1.8} />
                        <span>
                            {permissionErrors}
                            个群的权限读取失败，列表可能不完整；请刷新重试。
                        </span>
                    </div>
                </div>
            ) : null}

            {groupsState === "loading" ? (
                <output className="ja-status-text">正在加载可管理的群…</output>
            ) : null}

            {groupsState === "error" ? (
                <PageGate icon="error" title="无法加载群组">
                    <p>{groupsError ?? "请稍后重试。"}</p>
                    <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={handleRefresh}
                    >
                        重试
                    </button>
                </PageGate>
            ) : null}

            {groupsState === "ready" && groups.length === 0 ? (
                <PageGate icon="empty" title="还没有可管理的群">
                    <p>
                        机器人加入群、收到群消息或入群申请后，群会出现在这里。
                    </p>
                    <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={handleRefresh}
                    >
                        <RefreshCw size={14} strokeWidth={1.8} />
                        刷新群组
                    </button>
                </PageGate>
            ) : null}

            {groupsState === "ready" && groups.length > 0 ? (
                <div className="ja-workspace-content">
                    {configState === "disabled" ? (
                        <div className="ja-banner ja-banner--off">
                            <Info size={15} strokeWidth={1.8} />
                            <span>
                                自动审批已关闭。条件会保留，开启后生效。
                            </span>
                        </div>
                    ) : null}

                    {configState === "unconfigured" ? (
                        <div className="ja-banner ja-banner--unconfigured">
                            <CircleAlert size={15} strokeWidth={1.8} />
                            <span>
                                这个群还没有配置。设置条件并保存后，即可打开自动审批。
                            </span>
                        </div>
                    ) : null}

                    {configState === "enabled" && !activeForm ? (
                        <div className="ja-banner ja-banner--warn">
                            <CircleAlert size={15} strokeWidth={1.8} />
                            <span>
                                开启自动审批前，请先启用关键词条件并至少添加一个关键词。
                            </span>
                        </div>
                    ) : null}

                    <div className="ja-context">
                        <span className="ja-context__label">当前群组</span>
                        <div className="ja-group-field">
                            <select
                                className="ja-select"
                                value={selectedGroupId}
                                onChange={handleGroupChange}
                                disabled={busy}
                                aria-label="选择群组"
                            >
                                {groups.map((group) => (
                                    <option
                                        key={group.groupId}
                                        value={group.groupId}
                                    >
                                        {group.name}
                                    </option>
                                ))}
                            </select>
                            <span className="ja-mono">
                                {selectedGroup?.groupId ?? ""}
                            </span>
                        </div>
                        {showControls ? (
                            <>
                                <span
                                    className="ja-context__status"
                                    data-state={statusState}
                                >
                                    <span
                                        className="ja-status-dot"
                                        aria-hidden="true"
                                    />
                                    <span>{statusLabel}</span>
                                </span>
                                <label className="ja-switch">
                                    <span>自动审批</span>
                                    <input
                                        className="ja-switch__input"
                                        type="checkbox"
                                        checked={configState === "enabled"}
                                        onChange={handleToggle}
                                        disabled={
                                            busy || configState === "loading"
                                        }
                                    />
                                    <span
                                        className="ja-switch__track"
                                        aria-hidden="true"
                                    />
                                </label>
                            </>
                        ) : null}
                    </div>

                    {configState === "loading" ? (
                        <output className="ja-status-text">
                            正在读取群配置…
                        </output>
                    ) : null}

                    {configState === "denied" ? (
                        <PageGate
                            icon="denied"
                            title="无法查看这个群的自动审批"
                        >
                            <p>
                                只有群主或管理员可以查看和修改入群自动审批。换一个你管理的群后再试。
                            </p>
                        </PageGate>
                    ) : null}

                    {configState === "error" ? (
                        <PageGate icon="error" title="无法读取配置">
                            <p>{configError ?? "请稍后重试。"}</p>
                            <button
                                className="btn btn--secondary"
                                type="button"
                                onClick={handleConfigRetry}
                            >
                                重试
                            </button>
                        </PageGate>
                    ) : null}

                    {configReady ? (
                        <section className="panel ja-panel">
                            <div className="panel__head">
                                <div className="ja-panel__title-wrap">
                                    <h2 className="panel__title">审批条件</h2>
                                    <span className="ja-panel__badge">
                                        {activeConditions} 个条件启用
                                    </span>
                                </div>
                                <span className="ja-panel__meta">
                                    仅群主 / 管理员可修改
                                </span>
                            </div>
                            <div className="panel__body">
                                <div className="ja-summary">
                                    <Info size={14} strokeWidth={1.8} />
                                    <span>
                                        满足全部已开启条件时自动通过；未命中的申请不会自动拒绝。
                                    </span>
                                </div>

                                <div className="ja-conditions">
                                    <article className="ja-condition ja-condition--active">
                                        <header className="ja-condition__head">
                                            <span className="ja-condition__icon">
                                                <MessageSquareText
                                                    size={18}
                                                    strokeWidth={1.8}
                                                />
                                            </span>
                                            <div className="ja-condition__heading">
                                                <h3>加群备注关键词</h3>
                                                <p>命中任意一个即通过</p>
                                            </div>
                                            <label className="ja-switch ja-switch--sm">
                                                <span>启用</span>
                                                <input
                                                    className="ja-switch__input"
                                                    type="checkbox"
                                                    checked={
                                                        form.keywordsEnabled
                                                    }
                                                    onChange={
                                                        handleKeywordsEnabled
                                                    }
                                                    disabled={busy}
                                                />
                                                <span
                                                    className="ja-switch__track"
                                                    aria-hidden="true"
                                                />
                                            </label>
                                        </header>
                                        <div className="ja-condition__body">
                                            <div className="ja-label-row">
                                                <span className="ja-label">
                                                    关键词
                                                </span>
                                                {form.keywords.length > 0 ? (
                                                    <span className="ja-sublabel">
                                                        {form.keywords.length} /{" "}
                                                        {MAX_KEYWORDS}
                                                    </span>
                                                ) : null}
                                            </div>
                                            {form.keywords.length > 0 ? (
                                                <div className="ja-chips">
                                                    {form.keywords.map(
                                                        (keyword) => (
                                                            <KeywordChip
                                                                key={keyword}
                                                                keyword={
                                                                    keyword
                                                                }
                                                                disabled={
                                                                    !form.keywordsEnabled ||
                                                                    busy
                                                                }
                                                                onRemove={
                                                                    handleRemoveKeyword
                                                                }
                                                            />
                                                        )
                                                    )}
                                                </div>
                                            ) : (
                                                <p className="ja-empty-chips">
                                                    还没有关键词。添加一个后，保存即可创建这个群的配置。
                                                </p>
                                            )}
                                            <div className="ja-input-row">
                                                <input
                                                    className="input"
                                                    type="text"
                                                    value={keywordInput}
                                                    onChange={
                                                        handleKeywordInput
                                                    }
                                                    onKeyDown={
                                                        handleKeywordKeyDown
                                                    }
                                                    placeholder="输入关键词后回车"
                                                    aria-label="添加关键词"
                                                    maxLength={
                                                        MAX_KEYWORD_LENGTH
                                                    }
                                                    disabled={
                                                        !form.keywordsEnabled ||
                                                        busy
                                                    }
                                                />
                                                <button
                                                    className="btn btn--secondary"
                                                    type="button"
                                                    onClick={handleAddKeyword}
                                                    disabled={
                                                        !form.keywordsEnabled ||
                                                        busy
                                                    }
                                                >
                                                    添加
                                                </button>
                                            </div>
                                            <p className="ja-hint">
                                                验证消息或入群问答答案中包含任意一个关键词（不区分大小写）即通过。
                                            </p>
                                        </div>
                                    </article>

                                    <article className="ja-condition ja-condition--disabled">
                                        <header className="ja-condition__head">
                                            <span className="ja-condition__icon">
                                                <TrendingUp
                                                    size={18}
                                                    strokeWidth={1.8}
                                                />
                                            </span>
                                            <div className="ja-condition__heading">
                                                <h3>QQ 等级下限</h3>
                                                <p>按申请人 QQ 等级筛选</p>
                                            </div>
                                            <label className="ja-switch ja-switch--sm ja-switch--disabled">
                                                <span>启用</span>
                                                <input
                                                    className="ja-switch__input"
                                                    type="checkbox"
                                                    disabled
                                                />
                                                <span
                                                    className="ja-switch__track"
                                                    aria-hidden="true"
                                                />
                                            </label>
                                        </header>
                                        <div className="ja-condition__body">
                                            <div className="ja-label-row">
                                                <span className="ja-badge ja-badge--warn">
                                                    暂不可用
                                                </span>
                                            </div>
                                            <input
                                                className="input"
                                                type="text"
                                                placeholder="接入等级数据后开放"
                                                aria-label="QQ 等级阈值（暂不可用）"
                                                disabled
                                            />
                                            <p className="ja-hint">
                                                官方 Bot 接口暂不提供申请人 QQ
                                                等级，此条件暂不可用。接入等级数据后再开放。
                                            </p>
                                        </div>
                                    </article>
                                </div>

                                <div className="ja-savebar">
                                    <p className="ja-savebar__note">
                                        <ShieldCheck
                                            size={13}
                                            strokeWidth={1.8}
                                        />
                                        保存后立即生效；关闭总开关不会删除条件。
                                    </p>
                                    <button
                                        className="btn btn--primary"
                                        type="button"
                                        onClick={handleSave}
                                        disabled={saveDisabled}
                                    >
                                        <Save size={14} strokeWidth={1.8} />
                                        保存条件
                                    </button>
                                </div>
                            </div>
                        </section>
                    ) : null}
                </div>
            ) : null}
        </>
    );
}
