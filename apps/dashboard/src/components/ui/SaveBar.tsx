import type { ReactNode } from "react";

type SaveBarProps = {
    readonly children: ReactNode;
    readonly note?: ReactNode;
    readonly className?: string;
};

export function SaveBar({ children, note, className }: SaveBarProps) {
    const classes = ["savebar", className ?? ""]
        .filter((value) => value !== "")
        .join(" ");

    return (
        <div className={classes}>
            {note === undefined ? undefined : (
                <p className="savebar__note">{note}</p>
            )}
            <div className="savebar__actions">{children}</div>
        </div>
    );
}
