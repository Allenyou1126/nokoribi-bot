/* oxlint-disable max-lines, max-statements, max-lines-per-function, react/set-state-in-effect, react-perf/jsx-no-new-function-as-prop, no-nested-ternary, no-negated-condition, jsx-a11y/prefer-tag-over-role, jsx-a11y/label-has-associated-control -- 词库页集中管理列表、双栏编辑器、导入与删除；条件渲染与内联处理器按页面状态集中排布 */

import { Modal } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import {
    BookOpen,
    CircleAlert,
    FileJson,
    Info,
    Pencil,
    Plus,
    RefreshCw,
    Search,
    ShieldAlert,
    Trash2,
    Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";

import { capabilitiesFor } from "@/auth/permissions";
import { useAuth } from "@/auth/useAuth";
import { Gate } from "@/components/ui/Gate";
import { Switch } from "@/components/ui/Switch";
import { ApiError } from "@/lib/api";
import {
    createGuessWordBank,
    deleteGuessWordBank,
    fetchGuessWordBank,
    fetchGuessWordBanks,
    importGuessWordBanks,
    updateGuessWordBank,
} from "@/lib/guess-word-api";
import type {
    GuessWordBankSummary,
    GuessWordImportMode,
} from "@/lib/guess-word-api";

import "@/styles/guess-word.css";

const MODAL_CLASSES = {
    content: "app-modal",
    header: "app-modal__header",
    title: "app-modal__title",
    body: "app-modal__body",
    close: "app-modal__close",
} as const;

const MAX_WORD_LENGTH = 64;

type LoadState = "loading" | "ready" | "error" | "denied";

type EditorState = {
    readonly mode: "create" | "edit";
    readonly id?: string;
    readonly name: string;
    readonly words: readonly string[];
    readonly isHintBank: boolean;
    readonly search: string;
    readonly bulkText: string;
    readonly bulkMode: "append" | "replace";
    readonly selected: ReadonlySet<string>;
    readonly loading: boolean;
    readonly busy: boolean;
    readonly error: string | null;
};

type ImportGroupPreview = {
    readonly name: string;
    readonly count: number;
};

type ImportState = {
    readonly open: boolean;
    readonly fileName: string;
    readonly data: unknown;
    readonly groups: readonly ImportGroupPreview[];
    readonly mode: GuessWordImportMode;
    readonly mergeName: string;
    readonly busy: boolean;
    readonly error: string | null;
};

const EMPTY_IMPORT: ImportState = {
    open: false,
    fileName: "",
    data: undefined,
    groups: [],
    mode: "split",
    mergeName: "导入词库",
    busy: false,
    error: null,
};

function errorText(error: unknown): string {
    return error instanceof ApiError ? error.message : "操作失败，请稍后重试。";
}

function formatUpdatedAt(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return "—";
    }
    return new Intl.DateTimeFormat("zh-CN", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    }).format(date);
}

function normalizeWords(words: readonly string[]): string[] {
    const seen = new Set<string>();
    const normalized: string[] = [];
    for (const raw of words) {
        const word = raw.trim();
        if (word === "" || word.length > MAX_WORD_LENGTH || seen.has(word)) {
            continue;
        }
        seen.add(word);
        normalized.push(word);
    }
    return normalized;
}

function parseBulkWords(text: string): {
    readonly words: readonly string[];
    readonly invalid: number;
} {
    let invalid = 0;
    const words: string[] = [];
    for (const line of text.split(/\r?\n/u)) {
        const word = line.trim();
        if (word === "") {
            continue;
        }
        if (word.length > MAX_WORD_LENGTH) {
            invalid += 1;
            continue;
        }
        words.push(word);
    }
    return { words: normalizeWords(words), invalid };
}

function previewImport(data: unknown, mergeName: string): {
    readonly groups: readonly ImportGroupPreview[];
    readonly error: string | null;
} {
    if (Array.isArray(data)) {
        if (!data.every((item) => typeof item === "string")) {
            return { groups: [], error: "JSON 数组里必须全是字符串。" };
        }
        return {
            groups: [{ name: mergeName || "导入词库", count: data.length }],
            error: null,
        };
    }
    if (data === null || typeof data !== "object") {
        return {
            groups: [],
            error: "JSON 必须是 [词...] 或 { 分类: [词...] }。",
        };
    }
    const groups: ImportGroupPreview[] = [];
    for (const [name, value] of Object.entries(data)) {
        if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
            return { groups: [], error: `分类「${name}」必须是字符串数组。` };
        }
        groups.push({ name, count: value.length });
    }
    return { groups, error: null };
}

function wordsForImport(data: unknown): string[] {
    if (Array.isArray(data)) {
        return data.filter((item): item is string => typeof item === "string");
    }
    if (data === null || typeof data !== "object") {
        return [];
    }
    return Object.values(data).flatMap((value) =>
        Array.isArray(value)
            ? value.filter((item): item is string => typeof item === "string")
            : []
    );
}

export function GuessWordPage() {
    const { refresh, roles, user } = useAuth();
    const capabilities = capabilitiesFor(user, roles);
    const canManage = capabilities.canManageGuessWord;

    const [loadState, setLoadState] = useState<LoadState>(
        canManage ? "loading" : "denied"
    );
    const [banks, setBanks] = useState<readonly GuessWordBankSummary[]>([]);
    const [loadError, setLoadError] = useState("");
    const [editor, setEditor] = useState<EditorState | null>(null);
    const [importState, setImportState] = useState<ImportState>(EMPTY_IMPORT);
    const [deleteTarget, setDeleteTarget] =
        useState<GuessWordBankSummary | null>(null);
    const [deleteBusy, setDeleteBusy] = useState(false);
    const [deleteError, setDeleteError] = useState<string | null>(null);
    const [hintBusy, setHintBusy] = useState<ReadonlySet<string>>(
        () => new Set()
    );
    const fileInputRef = useRef<HTMLInputElement>(null);

    const loadBanks = useCallback(async () => {
        if (!canManage) {
            setLoadState("denied");
            return;
        }
        setLoadState("loading");
        setLoadError("");
        try {
            const list = await fetchGuessWordBanks();
            setBanks(list);
            setLoadState("ready");
        } catch (error) {
            if (error instanceof ApiError && error.status === 403) {
                setLoadState("denied");
                return;
            }
            setLoadError(errorText(error));
            setLoadState("error");
        }
    }, [canManage]);

    useEffect(() => {
        void loadBanks();
    }, [loadBanks]);

    const openCreate = useCallback(() => {
        setEditor({
            mode: "create",
            name: "",
            words: [],
            isHintBank: false,
            search: "",
            bulkText: "",
            bulkMode: "append",
            selected: new Set(),
            loading: false,
            busy: false,
            error: null,
        });
    }, []);

    const openEdit = useCallback(async (bank: GuessWordBankSummary) => {
        setEditor({
            mode: "edit",
            id: bank.id,
            name: bank.name,
            words: [],
            isHintBank: bank.isHintBank,
            search: "",
            bulkText: "",
            bulkMode: "append",
            selected: new Set(),
            loading: true,
            busy: false,
            error: null,
        });
        try {
            const detail = await fetchGuessWordBank(bank.id);
            setEditor((current) =>
                current?.id === bank.id
                    ? {
                          ...current,
                          words: detail.words,
                          isHintBank: detail.isHintBank,
                          loading: false,
                      }
                    : current
            );
        } catch (error) {
            setEditor(null);
            notifications.show({
                color: "red",
                title: "无法打开词库",
                message: errorText(error),
            });
        }
    }, []);

    const closeEditor = useCallback(() => {
        setEditor(null);
    }, []);

    const patchEditor = useCallback(
        (patch: Partial<EditorState>) => {
            setEditor((current) =>
                current === null ? current : { ...current, ...patch }
            );
        },
        []
    );

    const applyBulk = useCallback(() => {
        setEditor((current) => {
            if (current === null) {
                return current;
            }
            const parsed = parseBulkWords(current.bulkText);
            if (parsed.invalid > 0) {
                return {
                    ...current,
                    error: `有 ${parsed.invalid} 个词超过 ${MAX_WORD_LENGTH} 字符，请先修正。`,
                };
            }
            const words =
                current.bulkMode === "append"
                    ? normalizeWords([...current.words, ...parsed.words])
                    : parsed.words;
            return {
                ...current,
                words,
                bulkText: "",
                selected: new Set(),
                error: null,
            };
        });
    }, []);

    const saveEditor = useCallback(async () => {
        if (editor === null || editor.busy) {
            return;
        }
        const name = editor.name.trim();
        if (name === "") {
            patchEditor({ error: "词库名称不能为空。" });
            return;
        }
        if (name.length > 50) {
            patchEditor({ error: "词库名称最多 50 个字符。" });
            return;
        }
        const words = normalizeWords(editor.words);
        patchEditor({ busy: true, error: null });
        try {
            if (editor.mode === "create") {
                await createGuessWordBank({
                    name,
                    words,
                    isHintBank: editor.isHintBank,
                });
            } else if (editor.id !== undefined) {
                await updateGuessWordBank(editor.id, {
                    name,
                    words,
                    isHintBank: editor.isHintBank,
                });
            }
            setEditor(null);
            await loadBanks();
            notifications.show({
                color: "teal",
                title: editor.mode === "create" ? "词库已创建" : "词库已保存",
                message: `${name} · ${words.length} 个词`,
            });
        } catch (error) {
            patchEditor({ busy: false, error: errorText(error) });
        }
    }, [editor, loadBanks, patchEditor]);

    const toggleHintBank = useCallback(
        async (bank: GuessWordBankSummary, next: boolean) => {
            const previous = bank.isHintBank;
            setHintBusy((current) => new Set(current).add(bank.id));
            setBanks((current) =>
                current.map((item) =>
                    item.id === bank.id
                        ? { ...item, isHintBank: next }
                        : item
                )
            );
            try {
                const updated = await updateGuessWordBank(bank.id, {
                    isHintBank: next,
                });
                setBanks((current) =>
                    current.map((item) =>
                        item.id === bank.id
                            ? { ...item, isHintBank: updated.isHintBank }
                            : item
                    )
                );
                notifications.show({
                    color: "teal",
                    title: updated.isHintBank
                        ? "提示词库已开启"
                        : "提示词库已关闭",
                    message: bank.name,
                });
            } catch {
                setBanks((current) =>
                    current.map((item) =>
                        item.id === bank.id
                            ? { ...item, isHintBank: previous }
                            : item
                    )
                );
                notifications.show({
                    color: "red",
                    title: "保存失败",
                    message: "提示词库开关保存失败，已恢复原状态。",
                });
            } finally {
                setHintBusy((current) => {
                    const nextSet = new Set(current);
                    nextSet.delete(bank.id);
                    return nextSet;
                });
            }
        },
        []
    );

    const toggleSelected = useCallback(
        (word: string) => {
            setEditor((current) => {
                if (current === null) {
                    return current;
                }
                const selected = new Set(current.selected);
                if (selected.has(word)) {
                    selected.delete(word);
                } else {
                    selected.add(word);
                }
                return { ...current, selected };
            });
        },
        []
    );

    const deleteSelected = useCallback(() => {
        setEditor((current) => {
            if (current === null || current.selected.size === 0) {
                return current;
            }
            return {
                ...current,
                words: current.words.filter(
                    (word) => !current.selected.has(word)
                ),
                selected: new Set(),
            };
        });
    }, []);

    const deleteWord = useCallback((word: string) => {
        setEditor((current) =>
            current === null
                ? current
                : {
                      ...current,
                      words: current.words.filter((item) => item !== word),
                      selected: new Set(
                          [...current.selected].filter((item) => item !== word)
                      ),
                  }
        );
    }, []);

    const openImport = useCallback(() => {
        setImportState({ ...EMPTY_IMPORT, open: true });
    }, []);

    const closeImport = useCallback(() => {
        setImportState(EMPTY_IMPORT);
    }, []);

    const onFileChange = useCallback(
        async (event: ChangeEvent<HTMLInputElement>) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file === undefined) {
                return;
            }
            try {
                const parsed = JSON.parse(await file.text()) as unknown;
                setImportState((current) => {
                    const preview = previewImport(
                        parsed,
                        current.mergeName
                    );
                    return {
                        ...current,
                        fileName: file.name,
                        data: parsed,
                        groups: preview.groups,
                        error: preview.error,
                    };
                });
            } catch {
                setImportState((current) => ({
                    ...current,
                    fileName: file.name,
                    data: undefined,
                    groups: [],
                    error: "文件不是有效的 JSON。",
                }));
            }
        },
        []
    );

    const confirmImport = useCallback(async () => {
        if (importState.busy || importState.data === undefined) {
            return;
        }
        setImportState((current) => ({ ...current, busy: true, error: null }));
        try {
            const result = await importGuessWordBanks({
                mode: importState.mode,
                data: importState.data,
                name:
                    importState.mode === "merge" ||
                    Array.isArray(importState.data)
                        ? importState.mergeName.trim() || undefined
                        : undefined,
            });
            setImportState(EMPTY_IMPORT);
            await loadBanks();
            notifications.show({
                color: "teal",
                title: "导入完成",
                message: `已处理 ${result.banks.length} 个词库`,
            });
        } catch (error) {
            setImportState((current) => ({
                ...current,
                busy: false,
                error: errorText(error),
            }));
        }
    }, [importState, loadBanks]);

    const confirmDelete = useCallback(async () => {
        if (deleteTarget === null || deleteBusy) {
            return;
        }
        setDeleteBusy(true);
        setDeleteError(null);
        try {
            await deleteGuessWordBank(deleteTarget.id);
            setDeleteTarget(null);
            await loadBanks();
            notifications.show({
                color: "teal",
                title: "词库已删除",
                message: deleteTarget.name,
            });
        } catch (error) {
            setDeleteError(
                error instanceof ApiError && error.status === 409
                    ? `无法删除：还有群在使用这个词库。先让相关群用 /猜词 关闭 ${deleteTarget.name} 移出，再删除。`
                    : errorText(error)
            );
        } finally {
            setDeleteBusy(false);
        }
    }, [deleteBusy, deleteTarget, loadBanks]);

    const visibleWords = useMemo(() => {
        if (editor === null) {
            return [];
        }
        const query = editor.search.trim().toLocaleLowerCase();
        if (query === "") {
            return editor.words;
        }
        return editor.words.filter((word) =>
            word.toLocaleLowerCase().includes(query)
        );
    }, [editor]);

    if (!canManage || loadState === "denied") {
        return (
            <div className="gw-page">
                <Gate
                    icon={ShieldAlert}
                    iconSize={22}
                    iconStrokeWidth={1.7}
                    title="需要 guess-word 角色"
                    tone="warn"
                    role="alert"
                >
                    <p>
                        让拥有 auth-role-manage 权限的成员为你的 Token 分配
                        guess-word 角色，或改用超级用户 Token。
                    </p>
                    <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={() => {
                            void refresh();
                        }}
                    >
                        <RefreshCw size={14} strokeWidth={1.8} />
                        重新检查权限
                    </button>
                </Gate>
            </div>
        );
    }

    return (
        <div className="gw-page">
            <header className="page-head">
                <div>
                    <div className="gw-kicker">全局词库</div>
                    <h1 className="page-title">猜词词库</h1>
                    <p className="page-lede">
                        维护全局词库；群主/管理员在群里用 <b>/猜词</b>{" "}
                        选择要用的库。提示词库会参与所有群的定时提示候选，不影响隐藏词抽取。
                    </p>
                </div>
                <div className="page-actions">
                    <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={openImport}
                    >
                        <Upload size={15} strokeWidth={1.8} />
                        导入
                    </button>
                    <button
                        className="btn btn--primary"
                        type="button"
                        onClick={openCreate}
                    >
                        <Plus size={15} strokeWidth={1.8} />
                        新建词库
                    </button>
                </div>
            </header>

            {loadState === "loading" ? (
                <section className="panel gw-loading" aria-live="polite">
                    <RefreshCw
                        className="gw-spin"
                        size={18}
                        strokeWidth={1.8}
                    />
                    正在加载词库…
                </section>
            ) : loadState === "error" ? (
                <Gate
                    icon={CircleAlert}
                    iconSize={22}
                    title="无法加载词库"
                    tone="error"
                    role="alert"
                >
                    <p>{loadError}</p>
                    <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={() => {
                            void loadBanks();
                        }}
                    >
                        <RefreshCw size={14} strokeWidth={1.8} />
                        重试
                    </button>
                </Gate>
            ) : banks.length === 0 ? (
                <Gate
                    icon={BookOpen}
                    iconSize={24}
                    title="还没有词库"
                    size="short"
                >
                    <p>
                        导入 <b>word-bank.json</b>，或先新建一个词库。玩家在群里只会看到词库名，不会看到词表。
                    </p>
                    <button
                        className="btn btn--primary"
                        type="button"
                        onClick={openImport}
                    >
                        <Upload size={14} strokeWidth={1.8} />
                        导入词库
                    </button>
                </Gate>
            ) : (
                <section className="panel gw-panel">
                    <div className="panel__head">
                        <h2 className="panel__title">全部词库</h2>
                        <span className="gw-meta">
                            共 {banks.length} 个 ·{" "}
                            {banks.reduce(
                                (total, bank) => total + bank.wordCount,
                                0
                            )}{" "}
                            个词
                        </span>
                    </div>
                    <p className="gw-hint-legend">
                        <Info size={13} strokeWidth={1.8} />
                        <span>
                            提示词库只影响定时提示候选；隐藏词仍从群已加入词库抽取。
                        </span>
                    </p>
                    <div className="gw-list" role="table">
                        <div className="gw-list__head" role="row">
                            <span>词库名</span>
                            <span>词数</span>
                            <span>使用群</span>
                            <span>提示词库</span>
                            <span>更新时间</span>
                            <span className="gw-actions-head">操作</span>
                        </div>
                        {banks.map((bank) => (
                            <div className="gw-row" role="row" key={bank.id}>
                                <div className="gw-bank">
                                    <span className="gw-bank__mark">
                                        <BookOpen
                                            size={16}
                                            strokeWidth={1.8}
                                        />
                                    </span>
                                    <span>
                                        <strong>{bank.name}</strong>
                                        <small>全局词库</small>
                                    </span>
                                </div>
                                <span className="gw-num">{bank.wordCount}</span>
                                <span
                                    className={`gw-usage ${
                                        bank.usedByGroups === 0
                                            ? "gw-usage--zero"
                                            : ""
                                    }`}
                                >
                                    {bank.usedByGroups} 个群
                                </span>
                                <div className="gw-hint-cell">
                                    <Switch
                                        size="sm"
                                        label={
                                            bank.isHintBank
                                                ? "参与提示"
                                                : "未参与"
                                        }
                                        ariaLabel={`提示词库：${bank.name}`}
                                        checked={bank.isHintBank}
                                        disabled={hintBusy.has(bank.id)}
                                        onChange={(event) => {
                                            void toggleHintBank(
                                                bank,
                                                event.target.checked
                                            );
                                        }}
                                    />
                                </div>
                                <span className="gw-updated">
                                    {formatUpdatedAt(bank.updatedAt)}
                                </span>
                                <div className="gw-actions">
                                    <button
                                        className="gw-icon-btn"
                                        type="button"
                                        aria-label={`编辑 ${bank.name}`}
                                        onClick={() => {
                                            void openEdit(bank);
                                        }}
                                    >
                                        <Pencil
                                            size={15}
                                            strokeWidth={1.8}
                                        />
                                    </button>
                                    <button
                                        className="gw-icon-btn gw-icon-btn--danger"
                                        type="button"
                                        aria-label={`删除 ${bank.name}`}
                                        onClick={() => {
                                            setDeleteError(null);
                                            setDeleteTarget(bank);
                                        }}
                                    >
                                        <Trash2
                                            size={15}
                                            strokeWidth={1.8}
                                        />
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                </section>
            )}

            <Modal
                opened={editor !== null}
                onClose={closeEditor}
                title={
                    editor?.mode === "create" ? "新建词库" : "编辑词库"
                }
                centered
                size={980}
                classNames={MODAL_CLASSES}
            >
                {editor === null ? null : editor.loading ? (
                    <div className="gw-loading gw-loading--inline">
                        <RefreshCw
                            className="gw-spin"
                            size={16}
                            strokeWidth={1.8}
                        />
                        正在加载词表…
                    </div>
                ) : (
                    <div className="gw-editor">
                        <div className="gw-editor__main">
                            <label className="gw-field">
                                <span>名称</span>
                                <input
                                    className="input"
                                    value={editor.name}
                                    maxLength={50}
                                    onChange={(event) => {
                                        patchEditor({
                                            name: event.target.value,
                                            error: null,
                                        });
                                    }}
                                />
                            </label>
                            <div className="gw-hint-setting">
                                <div>
                                    <div className="gw-hint-setting__title">
                                        作为提示词库
                                    </div>
                                    <p>
                                        该词库的词会加入所有群的定时提示候选；隐藏词仍只从群词库中抽取。
                                    </p>
                                </div>
                                <Switch
                                    label={
                                        editor.isHintBank
                                            ? "参与提示"
                                            : "未参与"
                                    }
                                    ariaLabel="作为提示词库"
                                    checked={editor.isHintBank}
                                    disabled={editor.busy}
                                    onChange={(event) => {
                                        patchEditor({
                                            isHintBank: event.target.checked,
                                            error: null,
                                        });
                                    }}
                                />
                            </div>
                            <div className="gw-word-head">
                                <span className="gw-word-count">
                                    词表{" "}
                                    <small>{editor.words.length} 个词</small>
                                </span>
                                {editor.selected.size > 0 ? (
                                    <button
                                        className="btn btn--danger btn--sm"
                                        type="button"
                                        onClick={deleteSelected}
                                    >
                                        删除选中（{editor.selected.size}）
                                    </button>
                                ) : null}
                                <label className="gw-search">
                                    <Search size={13} strokeWidth={1.8} />
                                    <input
                                        value={editor.search}
                                        placeholder="搜索词…"
                                        aria-label="搜索词"
                                        onChange={(event) => {
                                            patchEditor({
                                                search: event.target.value,
                                            });
                                        }}
                                    />
                                </label>
                            </div>
                            <div className="gw-word-scroll">
                                {visibleWords.length === 0 ? (
                                    <p className="gw-word-empty">
                                        {editor.words.length === 0
                                            ? "还没有词；在右侧批量粘贴，或保存后从词库导入。"
                                            : "没有匹配的词。"}
                                    </p>
                                ) : (
                                    visibleWords.map((word) => (
                                        <div
                                            className="gw-word-row"
                                            key={word}
                                        >
                                            <input
                                                type="checkbox"
                                                checked={editor.selected.has(
                                                    word
                                                )}
                                                aria-label={`选择 ${word}`}
                                                onChange={() => {
                                                    toggleSelected(word);
                                                }}
                                            />
                                            <span>{word}</span>
                                            <button
                                                className="gw-icon-btn gw-icon-btn--danger"
                                                type="button"
                                                aria-label={`删除 ${word}`}
                                                onClick={() => {
                                                    deleteWord(word);
                                                }}
                                            >
                                                <Trash2
                                                    size={14}
                                                    strokeWidth={1.8}
                                                />
                                            </button>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                        <aside className="gw-editor__aside">
                            <div className="gw-aside-head">
                                <span>批量粘贴</span>
                                <small>一行一个词</small>
                            </div>
                            <textarea
                                className="textarea gw-bulk"
                                value={editor.bulkText}
                                placeholder="每行一个词…"
                                aria-label="批量词表"
                                onChange={(event) => {
                                    patchEditor({
                                        bulkText: event.target.value,
                                        error: null,
                                    });
                                }}
                            />
                            <p className="gw-hint">
                                {
                                    parseBulkWords(editor.bulkText).words
                                        .length
                                }{" "}
                                个有效词
                            </p>
                            <div className="gw-choice-grid">
                                <label
                                    className={`gw-choice ${
                                        editor.bulkMode === "append"
                                            ? "gw-choice--active"
                                            : ""
                                    }`}
                                >
                                    <input
                                        type="radio"
                                        name="gw-bulk-mode"
                                        checked={
                                            editor.bulkMode === "append"
                                        }
                                        onChange={() => {
                                            patchEditor({
                                                bulkMode: "append",
                                            });
                                        }}
                                    />
                                    <span>
                                        <b>追加</b>
                                        <small>保留现有词</small>
                                    </span>
                                </label>
                                <label
                                    className={`gw-choice ${
                                        editor.bulkMode === "replace"
                                            ? "gw-choice--active"
                                            : ""
                                    }`}
                                >
                                    <input
                                        type="radio"
                                        name="gw-bulk-mode"
                                        checked={
                                            editor.bulkMode === "replace"
                                        }
                                        onChange={() => {
                                            patchEditor({
                                                bulkMode: "replace",
                                            });
                                        }}
                                    />
                                    <span>
                                        <b>替换</b>
                                        <small>覆盖整张词表</small>
                                    </span>
                                </label>
                            </div>
                            <button
                                className="btn btn--secondary"
                                type="button"
                                disabled={editor.bulkText.trim() === ""}
                                onClick={applyBulk}
                            >
                                应用到词表
                            </button>
                        </aside>
                    </div>
                )}
                {editor?.error !== null && editor?.error !== undefined ? (
                    <p className="app-modal__error" role="alert">
                        {editor.error}
                    </p>
                ) : null}
                <div className="app-modal__actions">
                    <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={closeEditor}
                        disabled={editor?.busy === true}
                    >
                        取消
                    </button>
                    <button
                        className="btn btn--primary"
                        type="button"
                        onClick={() => {
                            void saveEditor();
                        }}
                        disabled={
                            editor?.busy === true || editor?.loading === true
                        }
                    >
                        {editor?.busy === true ? "保存中…" : "保存"}
                    </button>
                </div>
            </Modal>

            <Modal
                opened={importState.open}
                onClose={closeImport}
                title="导入词库"
                centered
                size={720}
                classNames={MODAL_CLASSES}
            >
                <input
                    ref={fileInputRef}
                    className="gw-file-input"
                    type="file"
                    accept="application/json,.json"
                    onChange={(event) => {
                        void onFileChange(event);
                    }}
                />
                {importState.fileName === "" ? (
                    <button
                        className="gw-dropzone"
                        type="button"
                        onClick={() => {
                            fileInputRef.current?.click();
                        }}
                    >
                        <FileJson size={28} strokeWidth={1.6} />
                        <b>选择 word-bank.json</b>
                        <small>支持 [词...] 或 {`{ 分类: [词...] }`}</small>
                    </button>
                ) : (
                    <div className="gw-file-card">
                        <FileJson size={20} strokeWidth={1.8} />
                        <span>
                            <b>{importState.fileName}</b>
                            <small>
                                {importState.groups.length} 个分类 ·{" "}
                                {importState.groups.reduce(
                                    (total, group) => total + group.count,
                                    0
                                )}{" "}
                                个词
                            </small>
                        </span>
                        <button
                            className="btn btn--ghost btn--sm"
                            type="button"
                            onClick={() => {
                                fileInputRef.current?.click();
                            }}
                        >
                            重新选择
                        </button>
                    </div>
                )}
                {importState.data !== undefined ? (
                    <>
                        <div className="gw-choice-grid gw-choice-grid--wide">
                            <label
                                className={`gw-choice ${
                                    importState.mode === "split"
                                        ? "gw-choice--active"
                                        : ""
                                }`}
                            >
                                <input
                                    type="radio"
                                    name="gw-import-mode"
                                    checked={importState.mode === "split"}
                                    onChange={() => {
                                        setImportState((current) => ({
                                            ...current,
                                            mode: "split",
                                            error: null,
                                        }));
                                    }}
                                />
                                <span>
                                    <b>按分类拆分</b>
                                    <small>每个顶层分类建一个词库</small>
                                </span>
                            </label>
                            <label
                                className={`gw-choice ${
                                    importState.mode === "merge"
                                        ? "gw-choice--active"
                                        : ""
                                }`}
                            >
                                <input
                                    type="radio"
                                    name="gw-import-mode"
                                    checked={importState.mode === "merge"}
                                    onChange={() => {
                                        setImportState((current) => ({
                                            ...current,
                                            mode: "merge",
                                            error: null,
                                        }));
                                    }}
                                />
                                <span>
                                    <b>合并为一个词库</b>
                                    <small>
                                        全部{" "}
                                        {wordsForImport(importState.data)
                                            .length}{" "}
                                        个词进同一个库
                                    </small>
                                </span>
                            </label>
                        </div>
                        {importState.mode === "merge" ||
                        Array.isArray(importState.data) ? (
                            <label className="gw-field gw-field--compact">
                                <span>词库名</span>
                                <input
                                    className="input"
                                    value={importState.mergeName}
                                    maxLength={50}
                                    onChange={(event) => {
                                        setImportState((current) => ({
                                            ...current,
                                            mergeName: event.target.value,
                                            error: null,
                                        }));
                                    }}
                                />
                            </label>
                        ) : null}
                        <div className="gw-preview">
                            <div className="gw-preview__head">
                                {importState.mode === "merge"
                                    ? "将合并为 1 个词库"
                                    : `将创建 ${importState.groups.length} 个词库`}
                            </div>
                            {importState.mode === "merge"
                                ? [
                                      {
                                          name:
                                              importState.mergeName ||
                                              "导入词库",
                                          count: wordsForImport(
                                              importState.data
                                          ).length,
                                      },
                                  ].map((group) => (
                                      <div
                                          className="gw-preview__row"
                                          key={group.name}
                                      >
                                          <span>{group.name}</span>
                                          <span>{group.count} 个词</span>
                                      </div>
                                  ))
                                : importState.groups.map((group) => (
                                      <div
                                          className="gw-preview__row"
                                          key={group.name}
                                      >
                                          <span>{group.name}</span>
                                          <span>{group.count} 个词</span>
                                      </div>
                                  ))}
                        </div>
                        <p className="gw-note">
                            同名词库会被覆盖词表；已加入的群不受影响，下一轮使用新词表。
                        </p>
                    </>
                ) : null}
                {importState.error !== null ? (
                    <p className="app-modal__error" role="alert">
                        {importState.error}
                    </p>
                ) : null}
                <div className="app-modal__actions">
                    <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={closeImport}
                        disabled={importState.busy}
                    >
                        取消
                    </button>
                    <button
                        className="btn btn--primary"
                        type="button"
                        onClick={() => {
                            void confirmImport();
                        }}
                        disabled={
                            importState.busy ||
                            importState.data === undefined ||
                            importState.error !== null
                        }
                    >
                        {importState.data === undefined
                            ? "选择文件后导入"
                            : importState.busy
                              ? "导入中…"
                              : importState.mode === "merge"
                                ? "导入 1 个词库"
                                : `导入 ${importState.groups.length} 个词库`}
                    </button>
                </div>
            </Modal>

            <Modal
                opened={deleteTarget !== null}
                onClose={() => {
                    setDeleteTarget(null);
                    setDeleteError(null);
                }}
                title="删除词库"
                centered
                size={440}
                classNames={MODAL_CLASSES}
            >
                <p className="gw-confirm-text">
                    确定删除「{deleteTarget?.name}」？词表会一并删除，已加入的群需要先移出该词库。
                </p>
                {deleteError !== null ? (
                    <p className="app-modal__error" role="alert">
                        {deleteError}
                    </p>
                ) : null}
                <div className="app-modal__actions">
                    <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={() => {
                            setDeleteTarget(null);
                            setDeleteError(null);
                        }}
                        disabled={deleteBusy}
                    >
                        取消
                    </button>
                    <button
                        className="btn btn--danger"
                        type="button"
                        onClick={() => {
                            void confirmDelete();
                        }}
                        disabled={deleteBusy}
                    >
                        {deleteBusy ? "删除中…" : "删除"}
                    </button>
                </div>
            </Modal>
        </div>
    );
}
