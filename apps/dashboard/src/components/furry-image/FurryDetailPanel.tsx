/* oxlint-disable max-lines -- 上传、详情头、图集与空态共享同一组图集状态，拆分文件会增加跨文件传参 */
import { ImagePlus, Images, Pencil, Tag, Terminal, Trash2 } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import type { ChangeEvent, DragEvent, KeyboardEvent } from "react";

import { FurryImageTile } from "@/components/furry-image/FurryImageTile";
import { FurryPagination } from "@/components/furry-image/FurryPagination";
import { Chip, ChipList } from "@/components/ui/Chip";
import { Gate } from "@/components/ui/Gate";
import type { FurryDetail, FurryImageSummary } from "@/lib/furry-image-api";

type DetailActions = {
    readonly busy: boolean;
    readonly aliasDraft: string;
    readonly onAliasDraftChange: (value: string) => void;
    readonly onAddAlias: () => void;
    readonly onRemoveAlias: (alias: string) => void;
    readonly onRename: () => void;
    readonly onDelete: () => void;
};

type GalleryActions = {
    readonly busy: boolean;
    readonly uploading: number;
    readonly onUpload: (files: FileList) => void;
    readonly onPreview: (image: FurryImageSummary) => void;
    readonly onDeleteImage: (image: FurryImageSummary) => void;
};

export type GalleryView = {
    readonly images: readonly FurryImageSummary[];
    readonly page: number;
    readonly pageSize: number;
    readonly total: number;
    readonly totalPages: number;
    readonly loading: boolean;
    readonly error: string | null;
    readonly onPageChange: (page: number) => void;
    readonly onRetry: () => void;
};

type FurryDetailPanelProps = {
    readonly detail: FurryDetail | null;
    readonly loading: boolean;
    readonly error: string | null;
    readonly actions: DetailActions;
    readonly gallery: GalleryActions;
    readonly galleryView: GalleryView;
    readonly onRetry: () => void;
};

type UploadButtonProps = {
    readonly busy: boolean;
    readonly uploading: number;
    readonly onUpload: (files: FileList) => void;
};

function FurryUploadButton({ busy, uploading, onUpload }: UploadButtonProps) {
    const inputRef = useRef<HTMLInputElement>(null);
    const disabled = busy || uploading > 0;

    const openPicker = useCallback(() => {
        inputRef.current?.click();
    }, []);

    const handleChange = useCallback(
        (event: ChangeEvent<HTMLInputElement>) => {
            const { files } = event.target;
            if (files !== null && files.length > 0) {
                onUpload(files);
            }
            event.target.value = "";
        },
        [onUpload]
    );

    return (
        <>
            <button
                className="btn btn--secondary fi-add-image"
                type="button"
                onClick={openPicker}
                disabled={disabled}
                aria-label="添加图片"
            >
                <ImagePlus size={13} strokeWidth={1.8} />
                <span className="fi-add-image__label">
                    {uploading > 0 ? `上传中 ${uploading}` : "添加图片"}
                </span>
            </button>
            <input
                ref={inputRef}
                className="fi-file-input"
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp,image/bmp"
                multiple
                onChange={handleChange}
                tabIndex={-1}
                aria-hidden="true"
            />
        </>
    );
}

type AliasEditorProps = {
    readonly aliases: readonly string[];
    readonly busy: boolean;
    readonly aliasDraft: string;
    readonly onAliasDraftChange: (value: string) => void;
    readonly onAddAlias: () => void;
    readonly onRemoveAlias: (alias: string) => void;
};

function FurryAliasEditor({
    aliases,
    busy,
    aliasDraft,
    onAliasDraftChange,
    onAddAlias,
    onRemoveAlias,
}: AliasEditorProps) {
    const handleAliasKeyDown = useCallback(
        (event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key === "Enter") {
                event.preventDefault();
                onAddAlias();
            }
        },
        [onAddAlias]
    );
    const handleAliasDraftChange = useCallback(
        (event: ChangeEvent<HTMLInputElement>) => {
            onAliasDraftChange(event.target.value);
        },
        [onAliasDraftChange]
    );
    const handleAddAlias = useCallback(() => {
        onAddAlias();
    }, [onAddAlias]);
    return (
        <div className="fi-alias-editor">
            <span className="fi-label">
                <Tag size={12} strokeWidth={1.8} />
                别名
            </span>
            <ChipList>
                {aliases.length === 0 ? (
                    <span className="fi-muted">还没有别名</span>
                ) : (
                    aliases.map((alias) => (
                        <Chip
                            key={alias}
                            shape="pill"
                            dataValue={alias}
                            removeLabel={`移除别名 ${alias}`}
                            onRemove={onRemoveAlias}
                            disabled={busy}
                            title={alias}
                        >
                            {alias}
                        </Chip>
                    ))
                )}
            </ChipList>
            <div className="add-row add-row--tight fi-alias-add">
                <input
                    className="input"
                    type="text"
                    value={aliasDraft}
                    onChange={handleAliasDraftChange}
                    onKeyDown={handleAliasKeyDown}
                    placeholder="添加别名"
                    aria-label="新的毛毛别名"
                    maxLength={100}
                    disabled={busy}
                />
                <button
                    className="btn btn--secondary"
                    type="button"
                    onClick={handleAddAlias}
                    disabled={busy || aliasDraft.trim() === ""}
                >
                    添加
                </button>
            </div>
        </div>
    );
}

function FurryDetailHeader({
    detail,
    actions,
}: {
    readonly detail: FurryDetail;
    readonly actions: DetailActions;
}) {
    const {
        busy,
        aliasDraft,
        onAliasDraftChange,
        onAddAlias,
        onRemoveAlias,
        onRename,
        onDelete,
    } = actions;
    const handleRename = useCallback(() => {
        onRename();
    }, [onRename]);
    const handleDelete = useCallback(() => {
        onDelete();
    }, [onDelete]);

    return (
        <header className="fi-detail__head">
            <div className="fi-detail__title-row">
                <div className="fi-detail__identity">
                    <p className="fi-eyebrow">
                        <span>SPECIMEN</span>
                        <span className="fi-eyebrow__slash">/</span>
                        <span className="mono">#{detail.id}</span>
                    </p>
                    <h2 className="fi-detail__name">{detail.name}</h2>
                </div>
                <div className="fi-detail__actions">
                    <button
                        className="btn btn--secondary"
                        type="button"
                        onClick={handleRename}
                        disabled={busy}
                    >
                        <Pencil size={14} strokeWidth={1.8} />
                        重命名
                    </button>
                    <button
                        className="btn btn--ghost fi-danger-ghost"
                        type="button"
                        onClick={handleDelete}
                        disabled={busy}
                    >
                        <Trash2 size={14} strokeWidth={1.8} />
                        删除
                    </button>
                </div>
            </div>

            <div className="fi-detail__facts">
                <span className="pill pill--primary">
                    <Images size={12} strokeWidth={1.8} />
                    {detail.imageCount} 张图片
                </span>
                <span className="pill">{detail.aliases.length} 个别名</span>
                <span className="fi-command">
                    <Terminal size={12} strokeWidth={1.8} />
                    <span className="mono">/来只毛 {detail.name}</span>
                </span>
            </div>

            <FurryAliasEditor
                aliases={detail.aliases}
                busy={busy}
                aliasDraft={aliasDraft}
                onAliasDraftChange={onAliasDraftChange}
                onAddAlias={onAddAlias}
                onRemoveAlias={onRemoveAlias}
            />
            <p className="hint">
                别名也会参与 /来只毛 的名称匹配；同一别名只能属于一只毛毛。
            </p>
        </header>
    );
}

// oxlint-disable-next-line max-lines-per-function, max-statements -- 图集头、错误条、骨架、拖放与分页共享同一组视图状态
function FurryGallery({
    view,
    actions,
}: {
    readonly view: GalleryView;
    readonly actions: GalleryActions;
}) {
    const {
        images,
        page,
        pageSize,
        total,
        totalPages,
        loading,
        error,
        onPageChange,
        onRetry,
    } = view;
    const { busy, uploading, onUpload, onPreview, onDeleteImage } = actions;
    const galleryRef = useRef<HTMLDivElement>(null);
    const [dragging, setDragging] = useState(false);
    const disabled = busy || uploading > 0;

    const handleUpload = useCallback(
        (files: FileList) => {
            onUpload(files);
        },
        [onUpload]
    );
    const handlePreview = useCallback(
        (image: FurryImageSummary) => {
            onPreview(image);
        },
        [onPreview]
    );
    const handleDeleteImage = useCallback(
        (image: FurryImageSummary) => {
            onDeleteImage(image);
        },
        [onDeleteImage]
    );
    const handlePageChange = useCallback(
        (next: number) => {
            const reduce = globalThis.matchMedia(
                "(prefers-reduced-motion: reduce)"
            ).matches;
            onPageChange(next);
            galleryRef.current?.scrollIntoView({
                block: "start",
                behavior: reduce ? "auto" : "smooth",
            });
        },
        [onPageChange]
    );
    const handleRetry = useCallback(() => {
        onRetry();
    }, [onRetry]);

    const isFileDrag = useCallback(
        (event: DragEvent<HTMLDivElement>) =>
            [...event.dataTransfer.types].includes("Files"),
        []
    );
    const handleDragEnter = useCallback(
        (event: DragEvent<HTMLDivElement>) => {
            if (!isFileDrag(event)) {
                return;
            }
            event.preventDefault();
            setDragging(true);
        },
        [isFileDrag]
    );
    const handleDragOver = useCallback(
        (event: DragEvent<HTMLDivElement>) => {
            if (!isFileDrag(event)) {
                return;
            }
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
        },
        [isFileDrag]
    );
    const handleDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
        const related = event.relatedTarget;
        if (related instanceof Node && event.currentTarget.contains(related)) {
            return;
        }
        setDragging(false);
    }, []);
    const handleDrop = useCallback(
        (event: DragEvent<HTMLDivElement>) => {
            if (!isFileDrag(event)) {
                return;
            }
            event.preventDefault();
            setDragging(false);
            if (disabled) {
                return;
            }
            const { files } = event.dataTransfer;
            if (files.length > 0) {
                onUpload(files);
            }
        },
        [disabled, isFileDrag, onUpload]
    );

    const skeletonCount = loading
        ? Math.max(0, Math.min(pageSize, total - (page - 1) * pageSize))
        : 0;

    return (
        <div
            className={
                dragging ? "fi-gallery fi-gallery--dragging" : "fi-gallery"
            }
            ref={galleryRef}
            aria-busy={loading}
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
        >
            <div className="fi-gallery__head">
                <div>
                    <p className="fi-eyebrow">GALLERY</p>
                    <h3 className="fi-gallery__title">图集</h3>
                </div>
                <div className="fi-gallery__tools">
                    <span className="fi-gallery__count mono">
                        {total} IMAGES
                    </span>
                    <FurryUploadButton
                        busy={busy}
                        uploading={uploading}
                        onUpload={handleUpload}
                    />
                </div>
            </div>

            {error === null ? null : (
                <div
                    className="notice notice--danger notice--compact fi-gallery__error"
                    role="alert"
                >
                    <span>{error}</span>
                    <div className="notice__actions">
                        <button
                            className="text-link"
                            type="button"
                            onClick={handleRetry}
                        >
                            重新同步
                        </button>
                    </div>
                </div>
            )}

            <div className="fi-grid">
                {loading
                    ? Array.from({ length: skeletonCount }, (_, index) => (
                          <span
                              className="fi-skeleton-tile"
                              key={`skeleton-${index}`}
                              aria-hidden="true"
                          />
                      ))
                    : images.map((image) => (
                          <FurryImageTile
                              key={image.id}
                              image={image}
                              busy={busy}
                              onPreview={handlePreview}
                              onDelete={handleDeleteImage}
                          />
                      ))}
            </div>

            {loading || total > 0 ? null : (
                <p className="fi-gallery__empty-note">
                    还没有图片。点右上角「添加图片」上传第一张，/来只毛
                    就能抽到它。
                </p>
            )}

            <FurryPagination
                page={page}
                pageSize={pageSize}
                total={total}
                totalPages={totalPages}
                disabled={loading}
                onChange={handlePageChange}
            />

            {dragging ? (
                <div className="fi-dropzone" aria-hidden="true">
                    <ImagePlus size={22} strokeWidth={1.7} />
                    <span>松开即可上传图片</span>
                </div>
            ) : null}
        </div>
    );
}

function FurryDetailSkeleton() {
    return (
        <section
            className="panel fi-detail fi-detail--skeleton"
            aria-busy="true"
        >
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
    );
}

function FurryDetailError({
    message,
    onRetry,
}: {
    readonly message: string;
    readonly onRetry: () => void;
}) {
    const handleRetry = useCallback(() => {
        onRetry();
    }, [onRetry]);

    return (
        <Gate
            icon={Images}
            iconSize={22}
            iconStrokeWidth={1.6}
            title="这只毛毛没有打开"
            size="tall"
            role="alert"
            className="fi-gate"
        >
            <p>{message}</p>
            <button
                className="btn btn--secondary"
                type="button"
                onClick={handleRetry}
            >
                再试一次
            </button>
        </Gate>
    );
}

export function FurryDetailPanel({
    detail,
    loading,
    error,
    actions,
    gallery,
    galleryView,
    onRetry,
}: FurryDetailPanelProps) {
    if (detail === null) {
        if (loading) {
            return <FurryDetailSkeleton />;
        }
        if (error === null) {
            return null;
        }
        return <FurryDetailError message={error} onRetry={onRetry} />;
    }

    return (
        <section className="fi-detail" aria-busy={loading}>
            <FurryDetailHeader detail={detail} actions={actions} />
            {error === null ? null : (
                <div
                    className="notice notice--danger notice--compact fi-detail__error-bar"
                    role="alert"
                >
                    <span>{error}</span>
                    <div className="notice__actions">
                        <button
                            className="text-link"
                            type="button"
                            onClick={onRetry}
                        >
                            重新同步
                        </button>
                    </div>
                </div>
            )}
            <FurryGallery view={galleryView} actions={gallery} />
        </section>
    );
}
