import { ImageOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ApiError } from "@/lib/api";
import { fetchFurryImageBlob } from "@/lib/furry-image-api";

type ImageState =
    | { readonly status: "loading" }
    | { readonly status: "ready"; readonly url: string }
    | { readonly status: "error"; readonly message: string };

type AuthedImageProps = {
    readonly src: string;
    readonly alt: string;
    readonly className?: string;
};

function imageErrorMessage(error: unknown): string {
    if (error instanceof ApiError) {
        if (error.status === 401) {
            return "登录已失效";
        }
        if (error.status === 403) {
            return "无权读取图片";
        }
        if (error.status === 404) {
            return "图片文件不存在";
        }
    }
    return "图片加载失败";
}

/**
 * 通过 Bearer Token 拉取受保护图片，再以 Object URL 展示。
 *
 * `<img src>` 无法携带 Authorization 头；父组件应在图片源变化时用 key
 * 重新挂载，避免短暂显示旧图。进入视口（含 300px 余量）后才发起请求，
 * 分页下的离屏图片不会提前占用服务器与解码资源。
 */
export function AuthedImage({ src, alt, className }: AuthedImageProps) {
    const [state, setState] = useState<ImageState>({ status: "loading" });
    const [visible, setVisible] = useState(
        () => typeof IntersectionObserver === "undefined"
    );
    const skeletonRef = useRef<HTMLSpanElement>(null);

    useEffect(() => {
        if (visible) {
            return;
        }
        const node = skeletonRef.current;
        if (node === null) {
            return;
        }
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    setVisible(true);
                    observer.disconnect();
                }
            },
            { rootMargin: "300px" }
        );
        observer.observe(node);
        return () => {
            observer.disconnect();
        };
    }, [visible]);

    useEffect(() => {
        if (!visible) {
            return;
        }
        let active = true;
        let objectUrl: string | undefined;
        const controller = new AbortController();

        async function load(): Promise<void> {
            try {
                const blob = await fetchFurryImageBlob(src, controller.signal);
                if (!active) {
                    return;
                }
                objectUrl = URL.createObjectURL(blob);
                setState({ status: "ready", url: objectUrl });
            } catch (error) {
                if (!active) {
                    return;
                }
                setState({
                    status: "error",
                    message: imageErrorMessage(error),
                });
            }
        }

        void load();

        return () => {
            active = false;
            controller.abort();
            if (objectUrl !== undefined) {
                URL.revokeObjectURL(objectUrl);
            }
        };
    }, [src, visible]);

    if (state.status === "loading") {
        return (
            <span
                ref={skeletonRef}
                className="fi-image-skeleton"
                aria-label={alt}
            />
        );
    }

    if (state.status === "error") {
        return (
            <output className="fi-image-error" aria-label={alt}>
                <ImageOff size={18} strokeWidth={1.7} />
                <span>{state.message}</span>
            </output>
        );
    }

    return (
        <img
            className={className}
            src={state.url}
            alt={alt}
            draggable={false}
            decoding="async"
        />
    );
}
