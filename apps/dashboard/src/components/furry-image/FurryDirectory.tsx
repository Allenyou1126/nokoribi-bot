import { PawPrint, RefreshCw, Search } from "lucide-react";
import { useCallback } from "react";
import type { ChangeEvent } from "react";

import type { FurrySummary } from "@/lib/furry-image-api";

type FurryDirectoryProps = {
    readonly furries: readonly FurrySummary[];
    readonly totalCount: number;
    readonly selectedId: number | null;
    readonly query: string;
    readonly loading: boolean;
    readonly error: string | null;
    readonly onQueryChange: (value: string) => void;
    readonly onSelect: (id: number) => void;
    readonly onCreate: () => void;
    readonly onRetry: () => void;
};

function DirectoryEmpty({
    hasQuery,
    onCreate,
    onClearQuery,
}: {
    readonly hasQuery: boolean;
    readonly onCreate: () => void;
    readonly onClearQuery: () => void;
}) {
    return (
        <div className="fi-directory__empty">
            <span className="fi-directory__empty-mark" aria-hidden="true">
                <PawPrint size={18} strokeWidth={1.6} />
            </span>
            <p>{hasQuery ? "没有匹配的毛毛" : "图鉴还是空的"}</p>
            <span>
                {hasQuery
                    ? "换一个名称或别名试试。"
                    : "新建一只毛毛，开始整理它的图集。"}
            </span>
            <button
                className="btn btn--secondary"
                type="button"
                onClick={hasQuery ? onClearQuery : onCreate}
            >
                {hasQuery ? "清除搜索" : "新建毛毛"}
            </button>
        </div>
    );
}

function DirectoryEntry({
    furry,
    selected,
    onSelect,
}: {
    readonly furry: FurrySummary;
    readonly selected: boolean;
    readonly onSelect: (id: number) => void;
}) {
    const handleSelect = useCallback(() => {
        onSelect(furry.id);
    }, [furry.id, onSelect]);

    return (
        <button
            className="fi-entry"
            type="button"
            aria-current={selected ? "true" : undefined}
            onClick={handleSelect}
        >
            <span className="fi-entry__index mono">#{furry.id}</span>
            <span className="fi-entry__body">
                <span className="fi-entry__name">{furry.name}</span>
                <span className="fi-entry__meta">
                    {furry.aliases.length} 别名 · {furry.imageCount} 张图
                </span>
            </span>
            <span className="fi-entry__count mono">{furry.imageCount}</span>
        </button>
    );
}

export function FurryDirectory({
    furries,
    totalCount,
    selectedId,
    query,
    loading,
    error,
    onQueryChange,
    onSelect,
    onCreate,
    onRetry,
}: FurryDirectoryProps) {
    const hasQuery = query.trim() !== "";

    const handleChange = useCallback(
        (event: ChangeEvent<HTMLInputElement>) => {
            onQueryChange(event.target.value);
        },
        [onQueryChange]
    );
    const handleClearQuery = useCallback(() => {
        onQueryChange("");
    }, [onQueryChange]);

    return (
        <section className="fi-directory" aria-label="毛毛目录">
            <div className="fi-directory__head">
                <div className="fi-directory__title-row">
                    <div>
                        <p className="fi-directory__eyebrow">COLLECTION</p>
                        <h2 className="fi-directory__title">图鉴索引</h2>
                    </div>
                    <span className="fi-directory__count mono">
                        {hasQuery
                            ? `${furries.length} / ${totalCount}`
                            : `${totalCount} 只`}
                    </span>
                </div>
                <label className="search fi-search">
                    <Search
                        className="search__icon"
                        size={14}
                        strokeWidth={1.8}
                    />
                    <input
                        className="input"
                        type="search"
                        value={query}
                        onChange={handleChange}
                        placeholder="搜索名称或别名"
                        aria-label="搜索毛毛"
                    />
                </label>
            </div>

            {error !== null && furries.length > 0 ? (
                <div
                    className="notice notice--danger notice--compact fi-directory__error-bar"
                    role="alert"
                >
                    <span>{error}</span>
                    <div className="notice__actions">
                        <button
                            className="text-link"
                            type="button"
                            onClick={onRetry}
                        >
                            <RefreshCw size={12} strokeWidth={1.8} />
                            重试
                        </button>
                    </div>
                </div>
            ) : null}

            <div className="fi-directory__list">
                {loading && furries.length === 0 ? (
                    <div className="fi-directory__skeleton" aria-busy="true">
                        {[0, 1, 2].map((index) => (
                            <span className="fi-skeleton-bar" key={index} />
                        ))}
                    </div>
                ) : null}

                {!loading && error !== null && furries.length === 0 ? (
                    <div className="fi-directory__empty" role="alert">
                        <span
                            className="fi-directory__empty-mark"
                            aria-hidden="true"
                        >
                            <RefreshCw size={18} strokeWidth={1.6} />
                        </span>
                        <p>目录没有加载出来</p>
                        <span>{error}</span>
                        <button
                            className="btn btn--secondary"
                            type="button"
                            onClick={onRetry}
                        >
                            再试一次
                        </button>
                    </div>
                ) : null}

                {!loading &&
                error === null &&
                furries.length === 0 &&
                (hasQuery || totalCount === 0) ? (
                    <DirectoryEmpty
                        hasQuery={hasQuery}
                        onCreate={onCreate}
                        onClearQuery={handleClearQuery}
                    />
                ) : null}

                {furries.map((furry) => (
                    <DirectoryEntry
                        key={furry.id}
                        furry={furry}
                        selected={selectedId === furry.id}
                        onSelect={onSelect}
                    />
                ))}
            </div>
        </section>
    );
}
