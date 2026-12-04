import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

type GateProps = {
    readonly icon: LucideIcon;
    readonly iconSize?: number;
    readonly iconStrokeWidth?: number;
    readonly title: string;
    readonly children: ReactNode;
    readonly tone?: "default" | "warn" | "error";
    readonly size?: "default" | "compact" | "short" | "tall";
    readonly role?: "alert" | "status";
    readonly className?: string;
};

export function Gate({
    icon: Icon,
    iconSize = 20,
    iconStrokeWidth = 1.8,
    title,
    children,
    tone = "default",
    size = "default",
    role,
    className,
}: GateProps) {
    const classes = [
        "panel",
        "gate",
        size === "default" ? "" : `gate--${size}`,
        tone === "default" ? "" : `gate--${tone}`,
        className ?? "",
    ]
        .filter((value) => value !== "")
        .join(" ");

    return (
        <section className={classes} role={role}>
            <div className="gate__inner">
                <span className="gate__icon" aria-hidden="true">
                    <Icon size={iconSize} strokeWidth={iconStrokeWidth} />
                </span>
                <h2>{title}</h2>
                <div className="gate__text">{children}</div>
            </div>
        </section>
    );
}
