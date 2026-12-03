import { Trash2 } from "lucide-react";
import { useCallback } from "react";

import { AuthedImage } from "@/components/AuthedImage";
import type { FurryImageSummary } from "@/lib/furry-image-api";

type FurryImageTileProps = {
    readonly image: FurryImageSummary;
    readonly busy: boolean;
    readonly onPreview: (image: FurryImageSummary) => void;
    readonly onDelete: (image: FurryImageSummary) => void;
};

function imageExtension(path: string): string {
    const dot = path.lastIndexOf(".");
    return dot === -1 ? "IMG" : path.slice(dot + 1).toUpperCase();
}

export function FurryImageTile({
    image,
    busy,
    onPreview,
    onDelete,
}: FurryImageTileProps) {
    const label = `毛毛图片 #${image.id}`;
    const handlePreview = useCallback(() => {
        onPreview(image);
    }, [image, onPreview]);
    const handleDelete = useCallback(() => {
        onDelete(image);
    }, [image, onDelete]);

    return (
        <article className="fi-tile">
            <button
                className="fi-tile__open"
                type="button"
                onClick={handlePreview}
                aria-label={`查看${label}`}
            >
                <AuthedImage
                    key={image.url}
                    className="fi-tile__image"
                    src={image.url}
                    alt={label}
                />
            </button>
            <button
                className="fi-tile__delete"
                type="button"
                onClick={handleDelete}
                disabled={busy}
                aria-label={`删除${label}`}
            >
                <Trash2 size={14} strokeWidth={1.8} />
            </button>
            <span className="fi-tile__meta">
                <span className="mono">#{image.id}</span>
                <span className="mono">{imageExtension(image.path)}</span>
            </span>
        </article>
    );
}
