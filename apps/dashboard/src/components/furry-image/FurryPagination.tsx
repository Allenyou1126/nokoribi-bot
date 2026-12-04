import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback } from "react";
import type { MouseEvent } from "react";

const GAP_START = "gap-start";
const GAP_END = "gap-end";
type PageItem = number | typeof GAP_START | typeof GAP_END;

type FurryPaginationProps = {
    readonly page: number;
    readonly pageSize: number;
    readonly total: number;
    readonly totalPages: number;
    readonly disabled: boolean;
    readonly onChange: (page: number) => void;
};

function pageItems(page: number, totalPages: number): PageItem[] {
    if (totalPages <= 7) {
        return Array.from({ length: totalPages }, (_, index) => index + 1);
    }
    const items: PageItem[] = [1];
    const start = Math.max(2, page - 1);
    const end = Math.min(totalPages - 1, page + 1);
    if (start > 2) {
        items.push(GAP_START);
    }
    for (let index = start; index <= end; index += 1) {
        items.push(index);
    }
    if (end < totalPages - 1) {
        items.push(GAP_END);
    }
    items.push(totalPages);
    return items;
}

function pageLabel(value: number): string {
    return String(value).padStart(2, "0");
}

export function FurryPagination({
    page,
    pageSize,
    total,
    totalPages,
    disabled,
    onChange,
}: FurryPaginationProps) {
    const handlePrev = useCallback(() => {
        onChange(page - 1);
    }, [onChange, page]);
    const handleNext = useCallback(() => {
        onChange(page + 1);
    }, [onChange, page]);
    const handlePageClick = useCallback(
        (event: MouseEvent<HTMLButtonElement>) => {
            const next = Number(event.currentTarget.value);
            if (next !== page) {
                onChange(next);
            }
        },
        [onChange, page]
    );

    if (totalPages <= 1) {
        return null;
    }
    const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
    const end = Math.min(page * pageSize, total);

    return (
        <nav className="fi-pager" aria-label="图集分页">
            <span className="fi-pager__range mono" aria-live="polite">
                第 {page} / {totalPages} 页 · {start}–{end} / {total}
            </span>
            <div className="fi-pager__controls">
                <button
                    className="fi-page-nav"
                    type="button"
                    aria-label="上一页"
                    disabled={disabled || page <= 1}
                    onClick={handlePrev}
                >
                    <ChevronLeft size={13} strokeWidth={1.8} />
                    <span className="fi-page-nav__label">上一页</span>
                </button>
                <div className="fi-page-list">
                    {pageItems(page, totalPages).map((item) =>
                        typeof item === "string" ? (
                            <span
                                className="fi-pager__gap"
                                key={item}
                                aria-hidden="true"
                            >
                                …
                            </span>
                        ) : (
                            <button
                                className="fi-page"
                                key={item}
                                type="button"
                                value={item}
                                aria-label={`第 ${item} 页`}
                                aria-current={
                                    item === page ? "page" : undefined
                                }
                                disabled={disabled}
                                onClick={handlePageClick}
                            >
                                {pageLabel(item)}
                            </button>
                        )
                    )}
                </div>
                <button
                    className="fi-page-nav"
                    type="button"
                    aria-label="下一页"
                    disabled={disabled || page >= totalPages}
                    onClick={handleNext}
                >
                    <span className="fi-page-nav__label">下一页</span>
                    <ChevronRight size={13} strokeWidth={1.8} />
                </button>
            </div>
        </nav>
    );
}
