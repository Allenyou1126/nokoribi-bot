import type { ChangeEvent } from "react";

type SwitchProps = {
    readonly label: string;
    readonly checked: boolean;
    readonly onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
    readonly disabled?: boolean;
    readonly size?: "sm";
    readonly className?: string;
};

export function Switch({
    label,
    checked,
    onChange,
    disabled = false,
    size,
    className,
}: SwitchProps) {
    const classes = [
        "switch",
        size === "sm" ? "switch--sm" : "",
        disabled ? "switch--disabled" : "",
        className ?? "",
    ]
        .filter((value) => value !== "")
        .join(" ");

    return (
        <label className={classes}>
            <span>{label}</span>
            <input
                className="switch__input"
                type="checkbox"
                checked={checked}
                onChange={onChange}
                disabled={disabled}
            />
            <span className="switch__track" aria-hidden="true" />
        </label>
    );
}
