/* oxlint-disable max-lines, react/set-state-in-effect, react/exhaustive-effect-dependencies -- 页面集中管理异步群组/配置加载与确认弹窗，拆分会重复传递大量表单状态 */
import { Modal } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { Bomb, RefreshCw, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ChangeEvent, KeyboardEvent, MouseEvent, ReactNode } from "react";

import {
    ApiError,
    deleteKeywordBombConfig,
    fetchKeywordBombConfig,
    fetchKeywordBombGroups,
    saveKeywordBombConfig,
} from "@/lib/api";
import type {
    KeywordBombConfigInput,
    KeywordBombGroup,
} from "@/lib/api";

const MUTE_PRESETS = [
    { minutes: 10, label: "10 分钟" },
    { minutes: 60, label: "1 小时" },
    { minutes: 1440, label: "1 天" },
] as const;

const DEFAULT_FORM: KeywordBombConfigInput = {
    keywords: [],
    delayMinSeconds: 5,
    delayMaxSeconds: 15,
    muteSeconds: 600,
};

type ConfigState = "idle" | "loading" | "on" | "off" | "denied" | "error";

function toForm(config: {
    keywords: string[];
    delayMinSeconds: number;
    delayMaxSeconds: number;
    muteSeconds: number;
}): KeywordBombConfigInput {
    return {
        keywords: [...config.keywords],
        delayMinSeconds: config.delayMinSeconds,
        delayMaxSeconds: config.delayMaxSeconds,
        muteSeconds: config.muteSeconds,
    };
}

function validate(form: KeywordBombConfigInput): string | null {
    if (form.keywords.length === 0) {
        return "至少添加一个炸弹词";
    }
    if (
        !Number.isInteger(form.delayMinSeconds) ||
        !Number.isInteger(form.delayMaxSeconds) ||
        form.delayMinSeconds < 0 ||
        form.delayMaxSeconds > 3600 ||
        form.delayMinSeconds > form.delayMaxSeconds
    ) {
        return "引信时间需满足 0–3600 秒且最短不超过最长";
    }
    if (
        !Number.isInteger(form.muteSeconds) ||
        form.muteSeconds < 1 ||
        form.muteSeconds > 2_592_000
    ) {
        return "中招禁言需在 1 秒到 30 天之间";
    }
    return null;
}

function GroupState({
    icon,
    title,
    children,
}: {
    readonly icon: "empty" | "denied" | "error";
    readonly title: string;
    readonly children: ReactNode;
}) {
    const Icon = icon === "empty" ? Bomb : ShieldAlert;
    return (
        <section className="panel kb-gate">
            <div className="kb-gate__inner">
                <span className="kb-gate__icon" aria-hidden="true">
                    <Icon size={20} strokeWidth={1.8} />
                </span>
                <h2>{title}</h2>
                <div className="kb-gate__text">{children}</div>
            </div>
        </section>
    );
}

// oxlint-disable-next-line max-lines-per-function, max-statements -- 页面集中管理群组、配置、开关和确认弹窗状态
export function KeywordBombPage() {
    const [groups, setGroups] = useState<KeywordBombGroup[]>([]);
    const [groupsState, setGroupsState] = useState<"loading" | "ready" | "error">(
        "loading"
    );
    const [groupsError, setGroupsError] = useState<string | null>(null);
    const [selectedGroupId, setSelectedGroupId] = useState("");
    const [configState, setConfigState] = useState<ConfigState>("idle");
    const [configError, setConfigError] = useState<string | null>(null);
    const [form, setForm] = useState<KeywordBombConfigInput>(DEFAULT_FORM);
    const [keywordInput, setKeywordInput] = useState("");
    const [busy, setBusy] = useState(false);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [configRetry, setConfigRetry] = useState(0);

    const selectedGroup = useMemo(
        () => groups.find((group) => group.groupId === selectedGroupId),
        [groups, selectedGroupId]
    );

    const loadGroups = useCallback(async () => {
        setGroupsState("loading");
        setGroupsError(null);
        try {
            const list = await fetchKeywordBombGroups();
            setGroups(list);
            setGroupsState("ready");
            setSelectedGroupId((current) =>
                current !== "" && list.some((group) => group.groupId === current)
                    ? current
                    : (list[0]?.groupId ?? "")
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
        fetchKeywordBombConfig(selectedGroupId)
            .then((config) => {
                if (!active) {
                    return;
                }
                if (config === null) {
                    setForm(DEFAULT_FORM);
                    setConfigState("off");
                    return;
                }
                setForm(toForm(config));
                setConfigState("on");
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
        if (form.keywords.some((item) => item.toLowerCase() === value.toLowerCase())) {
            notifications.show({ title: "已存在", message: value, color: "yellow" });
            return;
        }
        if (value.length > 100) {
            notifications.show({
                title: "炸弹词太长",
                message: "单个炸弹词最多 100 个字符",
                color: "red",
            });
            return;
        }
        if (form.keywords.length >= 200) {
            notifications.show({ title: "最多 200 个炸弹词", message: "请先移除一些炸弹词", color: "red" });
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

    const handleDelayMin = useCallback((event: ChangeEvent<HTMLInputElement>) => {
        setForm((current) => ({
            ...current,
            delayMinSeconds: Number(event.target.value),
        }));
    }, []);

    const handleDelayMax = useCallback((event: ChangeEvent<HTMLInputElement>) => {
        setForm((current) => ({
            ...current,
            delayMaxSeconds: Number(event.target.value),
        }));
    }, []);

    const handleMuteMinutes = useCallback(
        (event: ChangeEvent<HTMLInputElement>) => {
            setForm((current) => ({
                ...current,
                muteSeconds: Math.round(Number(event.target.value) * 60),
            }));
        },
        []
    );

    const handlePreset = useCallback((event: MouseEvent<HTMLButtonElement>) => {
        const minutes = Number(event.currentTarget.dataset.minutes);
        if (Number.isFinite(minutes)) {
            setForm((current) => ({
                ...current,
                muteSeconds: minutes * 60,
            }));
        }
    }, []);

    // oxlint-disable-next-line max-statements -- 保存操作集中处理校验、请求、403 门槛与通知
    const saveForm = useCallback(async () => {
        if (selectedGroupId === "" || busy) {
            return;
        }
        const error = validate(form);
        if (error !== null) {
            notifications.show({ title: "无法保存", message: error, color: "red" });
            return;
        }
        setBusy(true);
        try {
            const saved = await saveKeywordBombConfig(selectedGroupId, form);
            setForm(toForm(saved));
            setConfigState("on");
            notifications.show({ title: "游戏设置已保存", message: "新的规则已经生效", color: "teal" });
        } catch (saveError) {
            if (saveError instanceof ApiError && saveError.status === 403) {
                setConfigState("denied");
            }
            notifications.show({
                title: "保存失败",
                message:
                    saveError instanceof ApiError
                        ? saveError.message
                        : "无法连接服务器",
                color: "red",
            });
        } finally {
            setBusy(false);
        }
    }, [busy, form, selectedGroupId]);

    const handleSave = useCallback(() => {
        void saveForm();
    }, [saveForm]);

    const enableGame = useCallback(async () => {
        if (selectedGroupId === "" || busy) {
            return;
        }
        setBusy(true);
        try {
            const saved = await saveKeywordBombConfig(selectedGroupId, form);
            setForm(toForm(saved));
            setConfigState("on");
            notifications.show({ title: "游戏已开启", message: "炸弹词已经埋好", color: "teal" });
        } catch (enableError) {
            if (enableError instanceof ApiError && enableError.status === 403) {
                setConfigState("denied");
            }
            notifications.show({
                title: "无法开启游戏",
                message:
                    enableError instanceof ApiError
                        ? enableError.message
                        : "无法连接服务器",
                color: "red",
            });
        } finally {
            setBusy(false);
        }
    }, [busy, form, selectedGroupId]);

    const handleToggle = useCallback(() => {
        if (configState === "on") {
            setConfirmOpen(true);
            return;
        }
        if (configState === "off") {
            void enableGame();
        }
    }, [configState, enableGame]);

    const disableGame = useCallback(async () => {
        if (selectedGroupId === "" || busy) {
            return;
        }
        setBusy(true);
        try {
            await deleteKeywordBombConfig(selectedGroupId);
            setForm(DEFAULT_FORM);
            setConfigState("off");
            setConfirmOpen(false);
            notifications.show({ title: "游戏已关闭", message: "等待中的中招已取消", color: "teal" });
        } catch (deleteError) {
            if (deleteError instanceof ApiError && deleteError.status === 403) {
                setConfigState("denied");
                setConfirmOpen(false);
            }
            notifications.show({
                title: "关闭失败",
                message:
                    deleteError instanceof ApiError
                        ? deleteError.message
                        : "无法连接服务器",
                color: "red",
            });
        } finally {
            setBusy(false);
        }
    }, [busy, selectedGroupId]);

    const handleConfirmDisable = useCallback(() => {
        void disableGame();
    }, [disableGame]);

    const handleCloseConfirm = useCallback(() => {
        if (!busy) {
            setConfirmOpen(false);
        }
    }, [busy]);

    const formDisabled = configState !== "on" || busy;
    const canShowForm = configState === "on" || configState === "off";

    return (
        <>
            <div className="page-head">
                <div>
                    <h1 className="page-title">猜词炸弹</h1>
                    <p className="page-lede">
                        给群里埋一个炸弹词，谁先说出来谁中招。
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

            {groupsState === "loading" ? (
                <output className="kb-status-text">正在加载可管理的群…</output>
            ) : null}

            {groupsState === "error" ? (
                <GroupState icon="error" title="无法加载群组">
                    {groupsError ?? "请稍后重试。"}
                </GroupState>
            ) : null}

            {groupsState === "ready" && groups.length === 0 ? (
                <GroupState icon="empty" title="还没有可管理的群">
                    机器人在目标群收到一条普通消息后，群会出现在这里。点“刷新群组”再试。
                </GroupState>
            ) : null}

            {groups.length > 0 ? (
                <div className="kb-page">
                    <div className="kb-context">
                        <span className="kb-context__label">当前群组</span>
                        <div className="kb-group-field">
                            <select
                                className="kb-select"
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
                            <span className="mono">
                                {selectedGroup?.groupId ?? ""}
                            </span>
                        </div>
                        {configState === "denied" || configState === "error" ? null : (
                            <label className="kb-switch">
                                <span>游戏开启</span>
                                <input
                                    className="kb-switch__input"
                                    type="checkbox"
                                    checked={configState === "on"}
                                    onChange={handleToggle}
                                    disabled={
                                        busy ||
                                        configState === "loading"
                                    }
                                />
                                <span
                                    className="kb-switch__track"
                                    aria-hidden="true"
                                />
                            </label>
                        )}
                    </div>

                    {configState === "loading" ? (
                        <output className="kb-status-text">正在读取群配置…</output>
                    ) : null}

                    {configState === "error" ? (
                        <GroupState icon="error" title="无法读取配置">
                            {configError ?? "请稍后重试。"}
                            <button
                                className="btn btn--secondary"
                                type="button"
                                onClick={handleConfigRetry}
                            >
                                重试
                            </button>
                        </GroupState>
                    ) : null}

                    {configState === "denied" ? (
                        <GroupState icon="denied" title="无法查看这个群的游戏">
                            只有群主或管理员可以查看和修改猜词炸弹。换一个你管理的群后再试。
                        </GroupState>
                    ) : null}

                    {canShowForm ? (
                        <section className="panel kb-panel">
                            <div className="panel__head">
                                <h2 className="panel__title">游戏规则</h2>
                            </div>
                            <div className="panel__body">
                                {configState === "off" ? (
                                    <p className="kb-note kb-note--off">
                                        游戏已关闭；打开开关后可修改规则。
                                    </p>
                                ) : null}

                                <div className="kb-field">
                                    <div className="kb-field__head">
                                        <span className="kb-label">炸弹词</span>
                                        <span className="kb-count">
                                            {form.keywords.length} / 200
                                        </span>
                                    </div>
                                    <div className="kb-chips">
                                        {form.keywords.map((keyword) => (
                                            <span className="kb-chip" key={keyword}>
                                                {keyword}
                                                <button
                                                    type="button"
                                                    data-keyword={keyword}
                                                    aria-label={`移除炸弹词 ${keyword}`}
                                                    onClick={handleRemoveKeyword}
                                                    disabled={formDisabled}
                                                >
                                                    ×
                                                </button>
                                            </span>
                                        ))}
                                    </div>
                                    <div className="kb-input-row">
                                        <input
                                            className="input"
                                            type="text"
                                            value={keywordInput}
                                            onChange={handleKeywordInput}
                                            onKeyDown={handleKeywordKeyDown}
                                            placeholder="输入炸弹词后回车"
                                            aria-label="添加炸弹词"
                                            maxLength={100}
                                            disabled={formDisabled}
                                        />
                                        <button
                                            className="btn btn--secondary"
                                            type="button"
                                            onClick={handleAddKeyword}
                                            disabled={formDisabled}
                                        >
                                            添加
                                        </button>
                                    </div>
                                    <p className="kb-hint">
                                        谁在群里说出这些词，谁就中招；大小写不敏感。
                                    </p>
                                </div>

                                <div className="kb-two-col">
                                    <div className="kb-field">
                                        <span className="kb-label">引信时间</span>
                                        <div className="kb-timing">
                                            <input
                                                className="input"
                                                type="number"
                                                value={form.delayMinSeconds}
                                                min={0}
                                                max={3600}
                                                onChange={handleDelayMin}
                                                aria-label="最短引信秒数"
                                                disabled={formDisabled}
                                            />
                                            <span className="kb-unit">—</span>
                                            <input
                                                className="input"
                                                type="number"
                                                value={form.delayMaxSeconds}
                                                min={0}
                                                max={3600}
                                                onChange={handleDelayMax}
                                                aria-label="最长引信秒数"
                                                disabled={formDisabled}
                                            />
                                            <span className="kb-unit">秒</span>
                                        </div>
                                        <p className="kb-hint">
                                            随机等待，再执行中招禁言。
                                        </p>
                                    </div>

                                    <div className="kb-field">
                                        <span className="kb-label">中招禁言</span>
                                        <div className="kb-input-row">
                                            <input
                                                className="input"
                                                type="number"
                                                value={Math.round(
                                                    form.muteSeconds / 60
                                                )}
                                                min={1}
                                                max={43_200}
                                                onChange={handleMuteMinutes}
                                                aria-label="禁言分钟数"
                                                disabled={formDisabled}
                                            />
                                            <span className="kb-unit">分钟</span>
                                        </div>
                                        <div className="kb-presets">
                                            {MUTE_PRESETS.map((preset) => (
                                                <button
                                                    className="kb-preset"
                                                    type="button"
                                                    key={preset.minutes}
                                                    data-minutes={preset.minutes}
                                                    onClick={handlePreset}
                                                    disabled={formDisabled}
                                                >
                                                    {preset.label}
                                                </button>
                                            ))}
                                        </div>
                                        <p className="kb-hint">
                                            群主与管理员不会被禁言。
                                        </p>
                                    </div>
                                </div>

                                <p className="kb-note">
                                    <ShieldAlert size={13} strokeWidth={1.8} />
                                    只有群主或管理员可以修改；保存会取消该群等待中的中招。
                                </p>

                                {configState === "on" ? (
                                    <div className="kb-savebar">
                                        <button
                                            className="btn btn--primary"
                                            type="button"
                                            onClick={handleSave}
                                            disabled={busy}
                                        >
                                            保存游戏设置
                                        </button>
                                    </div>
                                ) : null}
                            </div>
                        </section>
                    ) : null}
                </div>
            ) : null}

            <Modal
                opened={confirmOpen}
                onClose={handleCloseConfirm}
                title="关闭猜词炸弹？"
                centered
                closeOnClickOutside={!busy}
                closeOnEscape={!busy}
                withCloseButton={!busy}
            >
                <p className="kb-modal__text">
                    关闭会删除这个群的游戏设置，并取消等待中的中招。之后可以重新开启。
                </p>
                <div className="kb-savebar kb-modal__actions">
                    <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={handleCloseConfirm}
                        disabled={busy}
                    >
                        取消
                    </button>
                    <button
                        className="btn btn--danger"
                        type="button"
                        onClick={handleConfirmDisable}
                        disabled={busy}
                    >
                        {busy ? "关闭中…" : "确认关闭"}
                    </button>
                </div>
            </Modal>
        </>
    );
}
