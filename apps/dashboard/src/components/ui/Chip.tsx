import { useCallback } from "react";
import type { ReactNode } from "react";

type ChipProps = {
    readonly children: ReactNode;
    readonly dataValue?: string;
    readonly onRemove?: (value: string) => void;
    readonly removeLabel?: string;
    readonly disabled?: boolean;
    readonly shape?: "rect" | "pill";
    readonly mono?: boolean;
    readonly title?: string;
    readonly className?: string;
};

export function Chip({
    children,
    dataValue,
    onRemove,
    removeLabel,
    disabled = false,
    shape = "rect",
    mono = false,
    title,
    className,
}: ChipProps) {
    const handleRemove = useCallback(() => {
        onRemove?.(dataValue ?? "");
    }, [dataValue, onRemove]);

    const classes = [
        "chip",
        shape === "pill" ? "chip--pill" : "",
        mono ? "chip--mono" : "",
        className ?? "",
    ]
        .filter((value) => value !== "")
        .join(" ");

    return (
        <span className={classes} title={title}>
            {children}
            {onRemove === undefined ? undefined : (
                <button
                    className="chip__remove"
                    type="button"
                    aria-label={removeLabel}
                    onClick={handleRemove}
                    disabled={disabled}
                >
                    ×
                </button>
            )}
        </span>
    );
}

type ChipListProps = {
    readonly children: ReactNode;
    readonly className?: string;
};

export function ChipList({ children, className }: ChipListProps) {
    const classes = ["chip-list", className ?? ""]
        .filter((value) => value !== "")
        .join(" ");

    return <div className={classes}>{children}</div>;
}
