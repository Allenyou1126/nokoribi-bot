/* oxlint-disable max-lines, react/set-state-in-effect, import/max-dependencies -- 图库页集中管理目录、详情、上传与多个确认/表单弹窗状态 */
import { Modal } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import {
    PawPrint,
    Plus,
    RefreshCw,
    ShieldAlert,
    ShieldCheck,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";

import { useAuth } from "@/auth/useAuth";
import { AuthedImage } from "@/components/AuthedImage";
import { FurryDetailPanel } from "@/components/furry-image/FurryDetailPanel";
import type { GalleryView } from "@/components/furry-image/FurryDetailPanel";
import { FurryDirectory } from "@/components/furry-image/FurryDirectory";
import { Gate } from "@/components/ui/Gate";
import { ApiError } from "@/lib/api";
import {
    createFurry,
    deleteFurry,
    deleteFurryImage,
    fetchFurryDetail,
    fetchFurryImages,
    fetchFurrySummaries,
    IMAGE_PAGE_SIZE,
    removeFurryAlias,
    renameFurry,
    setFurryAlias,
    uploadFurryImage,
} from "@/lib/furry-image-api";
import type {
    FurryDetail,
    FurryImagePage as FurryImagePageData,
    FurryImageSummary,
    FurrySummary,
} from "@/lib/furry-image-api";

import "@/styles/furry-image.css";

const FURRY_ROLE = "furry-image";
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_NAME_LENGTH = 100;
const ALLOWED_IMAGE_TYPES = new Set([
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/gif",
    "image/webp",
    "image/bmp",
]);

const MODAL_CLASSES = {
    content: "app-modal",
    header: "app-modal__header",
    title: "app-modal__title",
    body: "app-modal__body",
    close: "app-modal__close",
} as const;

type ListState = "loading" | "ready" | "error";
type DetailState = "idle" | "loading" | "ready" | "error";
type GalleryState = "idle" | "loading" | "ready" | "error";
type NameModalMode = "create" | "rename";

type DeleteTarget =
    | {
          readonly kind: "furry";
          readonly id: number;
          readonly name: string;
      }
    | {
          readonly kind: "image";
          readonly imageId: number;
          readonly label: string;
      };

function actionErrorMessage(error: unknown, fallback: string): string {
    if (error instanceof ApiError) {
        if (error.status === 403) {
            return "没有 furry-image 角色权限";
        }
        if (error.status === 404) {
            return "数据已经不存在，刷新后再试";
        }
        if (error.status === 409) {
            return "名称或别名已经存在";
        }
        if (error.status === 413) {
            return "图片超过 10MB";
        }
        if (error.status === 400) {
            return "名称或别名格式不正确";
        }
    }
    return fallback;
}

function collectionTotals(furries: readonly FurrySummary[]): {
    furries: number;
    images: number;
    aliases: number;
} {
    let images = 0;
    let aliases = 0;
    for (const furry of furries) {
        images += furry.imageCount;
        aliases += furry.aliases.length;
    }
    return { furries: furries.length, images, aliases };
}

function validateUploadFiles(files: FileList): {
    valid: File[];
    invalid: number;
} {
    const valid: File[] = [];
    let invalid = 0;
    for (const file of files) {
        if (
            file.size === 0 ||
            file.size > MAX_IMAGE_BYTES ||
            !ALLOWED_IMAGE_TYPES.has(file.type)
        ) {
            invalid += 1;
            continue;
        }
        valid.push(file);
    }
    return { valid, invalid };
}

function nameSubmitLabel(mode: NameModalMode | null, busy: boolean): string {
    if (busy) {
        return "保存中…";
    }
    return mode === "create" ? "创建" : "保存";
}

function CollectionLedger({
    totals,
    superUser,
}: {
    readonly totals: ReturnType<typeof collectionTotals>;
    readonly superUser: boolean;
}) {
    return (
        <div className="fi-ledger" aria-label="图库统计">
            <div className="fi-ledger__item">
                <span className="fi-ledger__value mono">{totals.furries}</span>
                <span className="fi-ledger__label">只毛毛</span>
            </div>
            <div className="fi-ledger__item">
                <span className="fi-ledger__value mono">{totals.images}</span>
                <span className="fi-ledger__label">张图片</span>
            </div>
            <div className="fi-ledger__item">
                <span className="fi-ledger__value mono">{totals.aliases}</span>
                <span className="fi-ledger__label">个别名</span>
            </div>
            <span
                className={
                    superUser
                        ? "pill pill--accent fi-role"
                        : "pill pill--primary fi-role"
                }
            >
                <ShieldCheck size={12} strokeWidth={1.8} />
                {superUser ? "SUPER USER" : "FURRY-IMAGE"}
            </span>
        </div>
    );
}

function FurryGate({
    forbidden,
    onRetry,
}: {
    readonly forbidden: boolean;
    readonly onRetry: () => void;
}) {
    return (
        <Gate
            icon={ShieldAlert}
            iconSize={22}
            iconStrokeWidth={1.7}
            title={forbidden ? "接口拒绝了这次访问" : "需要 furry-image 角色"}
            tone="warn"
            role="alert"
            className="fi-gate"
        >
            <p>
                {forbidden
                    ? "Token 有效，但服务端没有放行。角色可能刚刚被移除；重新检查一次权限。"
                    : "让拥有 auth-role-manage 权限的成员为你的 Token 分配 furry-image 角色，或改用超级用户 Token。"}
            </p>
            <button
                className="btn btn--secondary"
                type="button"
                onClick={onRetry}
            >
                <RefreshCw size={14} strokeWidth={1.8} />
                重新检查权限
            </button>
        </Gate>
    );
}

function FurryEmptyState({ onCreate }: { readonly onCreate: () => void }) {
    return (
        <Gate
            icon={PawPrint}
            iconSize={24}
            iconStrokeWidth={1.6}
            title="图库还是空的"
            className="fi-gate"
        >
            <p>
                新建第一只毛毛，再上传它的第一张图。之后
                <code> /来只毛 </code>就会从图库里抽取。
            </p>
            <button
                className="btn btn--primary"
                type="button"
                onClick={onCreate}
            >
                <Plus size={14} strokeWidth={1.8} />
                新建第一只毛毛
            </button>
        </Gate>
    );
}

function FurryListError({
    message,
    onRetry,
}: {
    readonly message: string;
    readonly onRetry: () => void;
}) {
    return (
        <Gate
            icon={RefreshCw}
            iconSize={22}
            iconStrokeWidth={1.7}
            title="目录没有加载出来"
            tone="warn"
            role="alert"
            className="fi-gate"
        >
            <p>{message}</p>
            <button
                className="btn btn--secondary"
                type="button"
                onClick={onRetry}
            >
                再试一次
            </button>
        </Gate>
    );
}

function FurryNoSelection() {
    return (
        <Gate
            icon={PawPrint}
            iconSize={22}
            iconStrokeWidth={1.6}
            title="选一只毛毛"
            size="tall"
            className="fi-gate"
        >
            <p>从左侧目录里挑一只，查看别名与图集。</p>
        </Gate>
    );
}

function FurryLoadingLayout() {
    return (
        <div className="fi-layout" aria-busy="true">
            <section className="panel fi-directory fi-skeleton">
                <span className="fi-skeleton-bar fi-skeleton-bar--short" />
                <span className="fi-skeleton-bar fi-skeleton-bar--title" />
                {[0, 1, 2, 3].map((index) => (
                    <span className="fi-skeleton-bar" key={index} />
                ))}
            </section>
            <section className="panel fi-detail fi-detail--skeleton">
                <div className="fi-skeleton-head">
                    <span className="fi-skeleton-bar fi-skeleton-bar--short" />
                    <span className="fi-skeleton-bar fi-skeleton-bar--title" />
                    <span className="fi-skeleton-bar fi-skeleton-bar--medium" />
                </div>
                <div className="fi-skeleton-grid">
                    {[0, 1, 2, 3].map((index) => (
                        <span className="fi-skeleton-tile" key={index} />
                    ))}
                </div>
            </section>
        </div>
    );
}

function ModalHint({ children }: { readonly children: ReactNode }) {
    return <p className="fi-modal-hint">{children}</p>;
}

// oxlint-disable-next-line max-lines-per-function, max-statements -- 页面集中管理列表、详情、上传与多个弹窗状态
export function FurryImagePage() {
    const { user, roles, refresh } = useAuth();
    const [summaries, setSummaries] = useState<FurrySummary[]>([]);
    const [listState, setListState] = useState<ListState>("loading");
    const [listError, setListError] = useState<string | null>(null);
    const [selectedId, setSelectedId] = useState<number | null>(null);
    const [detail, setDetail] = useState<FurryDetail | null>(null);
    const [detailState, setDetailState] = useState<DetailState>("idle");
    const [detailError, setDetailError] = useState<string | null>(null);
    const [galleryPage, setGalleryPage] = useState(1);
    const [gallery, setGallery] = useState<FurryImagePageData | null>(null);
    const [galleryState, setGalleryState] = useState<GalleryState>("idle");
    const [galleryError, setGalleryError] = useState<string | null>(null);
    const [galleryVersion, setGalleryVersion] = useState(0);
    const lastSelectedRef = useRef<number | null>(null);
    const [query, setQuery] = useState("");
    const [busy, setBusy] = useState(false);
    const [uploading, setUploading] = useState(0);
    const [forbidden, setForbidden] = useState(false);
    const [aliasDraft, setAliasDraft] = useState("");
    const [nameModal, setNameModal] = useState<NameModalMode | null>(null);
    const [nameDraft, setNameDraft] = useState("");
    const [nameError, setNameError] = useState<string | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
    const [preview, setPreview] = useState<FurryImageSummary | null>(null);

    const canManage =
        user !== null && (user.superUser || roles.includes(FURRY_ROLE));
    const superUser = user?.superUser === true;
    const showGate = !canManage || forbidden;

    const totals = useMemo(() => collectionTotals(summaries), [summaries]);
    const filteredFurries = useMemo(() => {
        const needle = query.trim().toLowerCase();
        if (needle === "") {
            return summaries;
        }
        return summaries.filter(
            (furry) =>
                furry.name.toLowerCase().includes(needle) ||
                furry.aliases.some((alias) =>
                    alias.toLowerCase().includes(needle)
                )
        );
    }, [query, summaries]);

    const loadList = useCallback(async (silent = false) => {
        if (!silent) {
            setListState("loading");
        }
        setListError(null);
        try {
            const next = await fetchFurrySummaries();
            setSummaries(next);
            setListState("ready");
            setSelectedId((current) =>
                current !== null && next.some((furry) => furry.id === current)
                    ? current
                    : (next[0]?.id ?? null)
            );
        } catch (error) {
            if (error instanceof ApiError && error.status === 403) {
                setForbidden(true);
                return;
            }
            setListState("error");
            setListError(actionErrorMessage(error, "无法加载毛毛目录"));
        }
    }, []);

    const loadDetail = useCallback(async (id: number, silent = false) => {
        if (!silent) {
            setDetailState("loading");
            setDetail((current) => (current?.id === id ? current : null));
        }
        setDetailError(null);
        try {
            const next = await fetchFurryDetail(id);
            setDetail(next);
            setDetailState("ready");
        } catch (error) {
            if (error instanceof ApiError && error.status === 403) {
                setForbidden(true);
                return;
            }
            setDetailError(actionErrorMessage(error, "无法读取这只毛毛"));
            setDetailState("error");
        }
    }, []);

    const handleNameDraftChange = useCallback(
        (event: ChangeEvent<HTMLInputElement>) => {
            setNameDraft(event.target.value);
        },
        []
    );
    const closePreview = useCallback(() => {
        setPreview(null);
    }, []);

    useEffect(() => {
        if (!canManage) {
            return;
        }
        void loadList();
    }, [canManage, loadList]);

    useEffect(() => {
        if (!canManage || selectedId === null) {
            setDetail(null);
            setDetailState("idle");
            return;
        }
        void loadDetail(selectedId);
    }, [canManage, loadDetail, selectedId]);

    useEffect(() => {
        if (lastSelectedRef.current === selectedId) {
            return;
        }
        lastSelectedRef.current = selectedId;
        setGalleryPage(1);
        setGallery(null);
        setGalleryState("idle");
        setGalleryError(null);
    }, [selectedId]);

    useEffect(() => {
        if (!canManage || selectedId === null) {
            setGallery(null);
            setGalleryState("idle");
            setGalleryError(null);
            return;
        }
        const controller = new AbortController();
        setGalleryState("loading");
        setGalleryError(null);
        const load = async (): Promise<void> => {
            try {
                const next = await fetchFurryImages(selectedId, {
                    page: galleryPage,
                    signal: controller.signal,
                });
                if (controller.signal.aborted) {
                    return;
                }
                setGallery(next);
                setGalleryState("ready");
                if (next.page !== galleryPage) {
                    setGalleryPage(next.page);
                }
            } catch (error) {
                if (controller.signal.aborted) {
                    return;
                }
                if (error instanceof ApiError && error.status === 403) {
                    setForbidden(true);
                    return;
                }
                setGalleryError(
                    actionErrorMessage(error, "无法加载这一页图片")
                );
                setGalleryState("error");
            }
        };
        void load();
        return () => {
            controller.abort();
        };
        // oxlint-disable-next-line react/exhaustive-effect-dependencies -- galleryVersion 只作为手动刷新触发
    }, [canManage, galleryPage, galleryVersion, selectedId]);

    useEffect(() => {
        if (filteredFurries.length === 0) {
            return;
        }
        if (
            selectedId !== null &&
            filteredFurries.some((furry) => furry.id === selectedId)
        ) {
            return;
        }
        setSelectedId(filteredFurries[0]?.id ?? null);
    }, [filteredFurries, selectedId]);

    const openCreate = useCallback(() => {
        setNameDraft("");
        setNameError(null);
        setNameModal("create");
    }, []);

    const openRename = useCallback(() => {
        if (detail === null) {
            return;
        }
        setNameDraft(detail.name);
        setNameError(null);
        setNameModal("rename");
    }, [detail]);

    const closeNameModal = useCallback(() => {
        if (!busy) {
            setNameModal(null);
            setNameError(null);
        }
    }, [busy]);

    const handleNameSubmit = useCallback(
        // oxlint-disable-next-line max-statements -- 名称创建/重命名集中处理校验、请求与通知
        async (event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            const name = nameDraft.trim();
            if (name === "") {
                setNameError("名称不能为空");
                return;
            }
            if (name.length > MAX_NAME_LENGTH) {
                setNameError(`名称最多 ${MAX_NAME_LENGTH} 个字符`);
                return;
            }
            if (nameModal === null || busy) {
                return;
            }

            setBusy(true);
            setNameError(null);
            try {
                if (nameModal === "create") {
                    const created = await createFurry(name);
                    setNameModal(null);
                    setQuery("");
                    await loadList(true);
                    setSelectedId(created.id);
                    notifications.show({
                        title: "毛毛已创建",
                        message: created.name,
                        color: "teal",
                    });
                } else if (detail !== null) {
                    const updated = await renameFurry(detail.id, name);
                    setDetail(updated);
                    setNameModal(null);
                    await loadList(true);
                    notifications.show({
                        title: "名称已更新",
                        message: name,
                        color: "teal",
                    });
                }
            } catch (error) {
                setNameError(actionErrorMessage(error, "保存失败，请稍后重试"));
            } finally {
                setBusy(false);
            }
        },
        [busy, detail, loadList, nameDraft, nameModal]
    );

    // oxlint-disable-next-line max-statements -- 删除毛毛/图片集中处理请求、刷新与通知
    const handleDelete = useCallback(async () => {
        if (deleteTarget === null || busy) {
            return;
        }
        setBusy(true);
        try {
            if (deleteTarget.kind === "furry") {
                await deleteFurry(deleteTarget.id);
                setDeleteTarget(null);
                setSelectedId(null);
                setDetail(null);
                await loadList(true);
                notifications.show({
                    title: "毛毛已删除",
                    message: deleteTarget.name,
                    color: "teal",
                });
            } else {
                const goesBack =
                    galleryPage > 1 &&
                    gallery !== null &&
                    gallery.images.length === 1;
                await deleteFurryImage(deleteTarget.imageId);
                setDeleteTarget(null);
                if (selectedId !== null) {
                    await loadDetail(selectedId, true);
                }
                await loadList(true);
                if (goesBack) {
                    setGalleryPage(galleryPage - 1);
                } else {
                    setGalleryVersion((version) => version + 1);
                }
                notifications.show({
                    title: "图片已删除",
                    message: deleteTarget.label,
                    color: "teal",
                });
            }
        } catch (error) {
            notifications.show({
                title: "删除失败",
                message: actionErrorMessage(error, "请稍后重试"),
                color: "red",
            });
        } finally {
            setBusy(false);
        }
    }, [
        busy,
        deleteTarget,
        gallery,
        galleryPage,
        loadDetail,
        loadList,
        selectedId,
    ]);

    // oxlint-disable-next-line max-statements -- 添加别名集中处理校验、请求、刷新与通知
    const handleAddAlias = useCallback(async () => {
        if (detail === null || busy) {
            return;
        }
        const alias = aliasDraft.trim();
        if (alias === "") {
            return;
        }
        if (alias.length > MAX_NAME_LENGTH) {
            notifications.show({
                title: "别名太长",
                message: `别名最多 ${MAX_NAME_LENGTH} 个字符`,
                color: "red",
            });
            return;
        }
        if (detail.aliases.includes(alias)) {
            notifications.show({
                title: "别名已存在",
                message: alias,
                color: "yellow",
            });
            return;
        }

        setBusy(true);
        try {
            await setFurryAlias(detail.id, alias);
            setAliasDraft("");
            await loadDetail(detail.id, true);
            await loadList(true);
            notifications.show({
                title: "别名已添加",
                message: alias,
                color: "teal",
            });
        } catch (error) {
            notifications.show({
                title: "添加别名失败",
                message: actionErrorMessage(error, "请稍后重试"),
                color: "red",
            });
        } finally {
            setBusy(false);
        }
    }, [aliasDraft, busy, detail, loadDetail, loadList]);

    const handleRemoveAlias = useCallback(
        async (alias: string) => {
            if (detail === null || busy) {
                return;
            }
            setBusy(true);
            try {
                await removeFurryAlias(detail.id, alias);
                await loadDetail(detail.id, true);
                await loadList(true);
                notifications.show({
                    title: "别名已移除",
                    message: alias,
                    color: "teal",
                });
            } catch (error) {
                notifications.show({
                    title: "移除别名失败",
                    message: actionErrorMessage(error, "请稍后重试"),
                    color: "red",
                });
            } finally {
                setBusy(false);
            }
        },
        [busy, detail, loadDetail, loadList]
    );

    const handleUpload = useCallback(
        // oxlint-disable-next-line max-statements -- 批量上传集中处理文件校验、并发请求与结果提示
        async (files: FileList) => {
            if (detail === null || selectedId === null || busy) {
                return;
            }
            const { valid, invalid } = validateUploadFiles(files);
            if (invalid > 0) {
                notifications.show({
                    title: "有文件没有上传",
                    message: `${invalid} 个文件格式不支持或超过 10MB`,
                    color: "yellow",
                });
            }
            if (valid.length === 0) {
                return;
            }

            setUploading(valid.length);
            try {
                const results = await Promise.allSettled(
                    valid.map((file) => uploadFurryImage(detail.id, file))
                );
                const failed = results.filter(
                    (result) => result.status === "rejected"
                ).length;
                const succeeded = valid.length - failed;
                await loadDetail(detail.id, true);
                await loadList(true);
                if (succeeded > 0) {
                    const nextTotal = detail.imageCount + succeeded;
                    const lastPage = Math.max(
                        1,
                        Math.ceil(nextTotal / IMAGE_PAGE_SIZE)
                    );
                    if (lastPage === galleryPage) {
                        setGalleryVersion((version) => version + 1);
                    } else {
                        setGalleryPage(lastPage);
                    }
                }
                if (failed === 0) {
                    notifications.show({
                        title: "图片已上传",
                        message: `${valid.length} 张图片已经进入图集`,
                        color: "teal",
                    });
                } else {
                    notifications.show({
                        title: "部分图片没有上传",
                        message: `${failed} / ${valid.length} 张失败`,
                        color: "red",
                    });
                }
            } catch (error) {
                notifications.show({
                    title: "上传失败",
                    message: actionErrorMessage(error, "请稍后重试"),
                    color: "red",
                });
            } finally {
                setUploading(0);
            }
        },
        [busy, detail, galleryPage, loadDetail, loadList, selectedId]
    );

    const handleRefresh = useCallback(() => {
        setForbidden(false);
        void loadList();
        if (selectedId !== null) {
            void loadDetail(selectedId);
            setGalleryVersion((version) => version + 1);
        }
    }, [loadDetail, loadList, selectedId]);

    const handleCheckRole = useCallback(() => {
        setForbidden(false);
        void refresh();
    }, [refresh]);

    const handleDetailRetry = useCallback(() => {
        if (selectedId !== null) {
            void loadDetail(selectedId);
        }
    }, [loadDetail, selectedId]);

    const handleGalleryRetry = useCallback(() => {
        setGalleryVersion((version) => version + 1);
    }, []);

    const handleGalleryPageChange = useCallback((next: number) => {
        setGalleryPage(next);
    }, []);

    const openDeleteFurry = useCallback(() => {
        if (detail !== null) {
            setDeleteTarget({
                kind: "furry",
                id: detail.id,
                name: detail.name,
            });
        }
    }, [detail]);

    const openDeleteImage = useCallback((image: FurryImageSummary) => {
        setDeleteTarget({
            kind: "image",
            imageId: image.id,
            label: `图片 #${image.id}`,
        });
    }, []);

    const closeDeleteModal = useCallback(() => {
        if (!busy) {
            setDeleteTarget(null);
        }
    }, [busy]);

    const deletingFurry = deleteTarget?.kind === "furry";
    const detailActions = useMemo(
        () => ({
            busy,
            aliasDraft,
            onAliasDraftChange: setAliasDraft,
            onAddAlias: handleAddAlias,
            onRemoveAlias: handleRemoveAlias,
            onRename: openRename,
            onDelete: openDeleteFurry,
        }),
        [
            aliasDraft,
            busy,
            handleAddAlias,
            handleRemoveAlias,
            openDeleteFurry,
            openRename,
        ]
    );
    const galleryActions = useMemo(
        () => ({
            busy: busy || uploading > 0,
            uploading,
            onUpload: handleUpload,
            onPreview: setPreview,
            onDeleteImage: openDeleteImage,
        }),
        [busy, handleUpload, openDeleteImage, uploading]
    );
    const galleryView = useMemo<GalleryView>(() => {
        const loading = galleryState === "loading";
        const page = loading ? galleryPage : (gallery?.page ?? galleryPage);
        return {
            images: loading ? [] : (gallery?.images ?? []),
            page,
            pageSize: gallery?.pageSize ?? IMAGE_PAGE_SIZE,
            total: gallery?.total ?? detail?.imageCount ?? 0,
            totalPages: gallery?.totalPages ?? 0,
            loading,
            error: galleryError,
            onPageChange: handleGalleryPageChange,
            onRetry: handleGalleryRetry,
        };
    }, [
        detail,
        gallery,
        galleryError,
        galleryPage,
        galleryState,
        handleGalleryPageChange,
        handleGalleryRetry,
    ]);

    return (
        <>
            <div className="page-head">
                <div>
                    <p className="eyebrow">
                        <span className="eyebrow__index">COLLECTION</span>
                        <span className="eyebrow__slash">/</span>
                        <span>FURRY</span>
                    </p>
                    <h1 className="page-title">毛毛图库</h1>
                    <p className="page-lede">
                        把名字、别名和图集整理在一处；改动会立即作用于 /来只毛。
                    </p>
                </div>
                <div className="page-actions">
                    <button
                        className="btn btn--ghost"
                        type="button"
                        onClick={handleRefresh}
                        disabled={showGate || listState === "loading"}
                    >
                        <RefreshCw size={14} strokeWidth={1.8} />
                        刷新
                    </button>
                    <button
                        className="btn btn--primary"
                        type="button"
                        onClick={openCreate}
                        disabled={showGate || busy}
                    >
                        <Plus size={14} strokeWidth={1.8} />
                        新建毛毛
                    </button>
                </div>
            </div>

            {showGate ? (
                <FurryGate
                    forbidden={forbidden && canManage}
                    onRetry={handleCheckRole}
                />
            ) : (
                <>
                    <CollectionLedger totals={totals} superUser={superUser} />

                    {listState === "loading" && summaries.length === 0 ? (
                        <FurryLoadingLayout />
                    ) : null}

                    {listState === "error" && summaries.length === 0 ? (
                        <FurryListError
                            message={listError ?? "请稍后重试。"}
                            onRetry={handleRefresh}
                        />
                    ) : null}

                    {listState === "ready" && summaries.length === 0 ? (
                        <FurryEmptyState onCreate={openCreate} />
                    ) : null}

                    {summaries.length > 0 ? (
                        <div className="fi-layout">
                            <FurryDirectory
                                furries={filteredFurries}
                                totalCount={summaries.length}
                                selectedId={selectedId}
                                query={query}
                                loading={listState === "loading"}
                                error={listError}
                                onQueryChange={setQuery}
                                onSelect={setSelectedId}
                                onCreate={openCreate}
                                onRetry={handleRefresh}
                            />
                            {selectedId === null ? (
                                <FurryNoSelection />
                            ) : (
                                <FurryDetailPanel
                                    detail={detail}
                                    loading={detailState === "loading"}
                                    error={detailError}
                                    onRetry={handleDetailRetry}
                                    actions={detailActions}
                                    gallery={galleryActions}
                                    galleryView={galleryView}
                                />
                            )}
                        </div>
                    ) : null}
                </>
            )}

            <Modal
                opened={nameModal !== null}
                onClose={closeNameModal}
                title={nameModal === "create" ? "新建毛毛" : "重命名毛毛"}
                centered
                classNames={MODAL_CLASSES}
                closeOnClickOutside={!busy}
                closeOnEscape={!busy}
                withCloseButton={!busy}
            >
                <form onSubmit={handleNameSubmit}>
                    <label className="fi-modal-label" htmlFor="furry-name">
                        名称
                    </label>
                    <input
                        id="furry-name"
                        className="input fi-modal-input"
                        type="text"
                        value={nameDraft}
                        onChange={handleNameDraftChange}
                        maxLength={MAX_NAME_LENGTH}
                        disabled={busy}
                        placeholder="例如：俊杰"
                    />
                    <ModalHint>
                        名称会用于 /来只毛 &lt;名称&gt;；最多 {MAX_NAME_LENGTH}{" "}
                        个字符。
                    </ModalHint>
                    {nameError === null ? null : (
                        <p className="app-modal__error" role="alert">
                            {nameError}
                        </p>
                    )}
                    <div className="app-modal__actions">
                        <button
                            className="btn btn--secondary"
                            type="button"
                            onClick={closeNameModal}
                            disabled={busy}
                        >
                            取消
                        </button>
                        <button
                            className="btn btn--primary"
                            type="submit"
                            disabled={busy || nameDraft.trim() === ""}
                        >
                            {nameSubmitLabel(nameModal, busy)}
                        </button>
                    </div>
                </form>
            </Modal>

            <Modal
                opened={deleteTarget !== null}
                onClose={closeDeleteModal}
                title={deletingFurry ? "删除这只毛毛？" : "删除这张图片？"}
                centered
                classNames={MODAL_CLASSES}
                closeOnClickOutside={!busy}
                closeOnEscape={!busy}
                withCloseButton={!busy}
            >
                <p className="app-modal__text">
                    {deletingFurry
                        ? `「${deleteTarget?.kind === "furry" ? deleteTarget.name : ""}」的别名、图片记录和图片文件都会被删除，无法撤销。`
                        : `${deleteTarget?.kind === "image" ? deleteTarget.label : "这张图片"} 的文件会一并删除，无法撤销。`}
                </p>
                <div className="app-modal__actions">
                    <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={closeDeleteModal}
                        disabled={busy}
                    >
                        取消
                    </button>
                    <button
                        className="btn btn--danger"
                        type="button"
                        onClick={handleDelete}
                        disabled={busy}
                    >
                        {busy ? "删除中…" : "确认删除"}
                    </button>
                </div>
            </Modal>

            <Modal
                opened={preview !== null}
                onClose={closePreview}
                title={preview === null ? "图片" : `图片 #${preview.id}`}
                centered
                size="xl"
                classNames={MODAL_CLASSES}
            >
                {preview === null ? null : (
                    <div className="fi-preview">
                        <div className="fi-preview__frame">
                            <AuthedImage
                                key={preview.url}
                                className="fi-preview__image"
                                src={preview.url}
                                alt={`毛毛图片 #${preview.id}`}
                            />
                        </div>
                        <div className="fi-preview__meta">
                            <span className="mono">#{preview.id}</span>
                            <span className="mono">{preview.path}</span>
                        </div>
                    </div>
                )}
            </Modal>
        </>
    );
}
