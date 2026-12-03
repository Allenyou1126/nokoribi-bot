import { useMantineColorScheme } from "@mantine/core";
import { Monitor, Moon, Sun } from "lucide-react";
import { useCallback } from "react";
import type { MouseEvent } from "react";

const options = [
    { value: "auto", label: "跟随系统", Icon: Monitor },
    { value: "light", label: "浅色", Icon: Sun },
    { value: "dark", label: "深色", Icon: Moon },
] as const;

type Scheme = (typeof options)[number]["value"];

function isScheme(value: string | undefined): value is Scheme {
    return value === "auto" || value === "light" || value === "dark";
}

export function ThemeSwitch() {
    const { colorScheme, setColorScheme } = useMantineColorScheme();

    const handleClick = useCallback(
        (event: MouseEvent<HTMLButtonElement>) => {
            const next = event.currentTarget.dataset.scheme;
            if (isScheme(next)) {
                setColorScheme(next);
            }
        },
        [setColorScheme]
    );

    return (
        <fieldset className="theme-switch" aria-label="外观">
            {options.map(({ value, label, Icon }) => (
                <button
                    key={value}
                    className="theme-switch__btn"
                    type="button"
                    data-scheme={value}
                    aria-label={label}
                    aria-pressed={colorScheme === value}
                    title={label}
                    onClick={handleClick}
                >
                    <Icon size={15} strokeWidth={1.8} />
                </button>
            ))}
        </fieldset>
    );
}
