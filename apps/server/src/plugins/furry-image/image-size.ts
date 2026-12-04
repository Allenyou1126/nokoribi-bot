/* oxlint-disable unicorn/number-literal-case -- 图片格式签名与掩码用十六进制字面量更直观，oxfmt 会统一转为小写 */
/** 从常见图片格式的头部读取显示尺寸。 */
export type ImageSize = {
    readonly width: number;
    readonly height: number;
};

const PNG_SIGNATURE = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const WEBP_SIGNATURE = "WEBP";
const JPEG_SOF_MARKERS = new Set([
    0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce,
    0xcf,
]);

function normalizeSize(width: number, height: number): ImageSize | undefined {
    return width > 0 && height > 0 ? { width, height } : undefined;
}

function readPngSize(buffer: Buffer): ImageSize | undefined {
    if (
        buffer.length < 24 ||
        !buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
    ) {
        return undefined;
    }
    return normalizeSize(buffer.readUInt32BE(16), buffer.readUInt32BE(20));
}

function readGifSize(buffer: Buffer): ImageSize | undefined {
    if (buffer.length < 10 || buffer.toString("ascii", 0, 3) !== "GIF") {
        return undefined;
    }
    return normalizeSize(buffer.readUInt16LE(6), buffer.readUInt16LE(8));
}

// JPEG 的尺寸位于 SOF 段，需要逐个 marker 前进；拆小函数反而会重复边界逻辑。
// oxlint-disable-next-line max-statements
function readJpegSize(buffer: Buffer): ImageSize | undefined {
    if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
        return undefined;
    }

    let offset = 2;
    while (offset + 9 < buffer.length) {
        if (buffer[offset] !== 0xff) {
            offset += 1;
            continue;
        }
        const marker = buffer[offset + 1];
        if (
            marker === 0xd8 ||
            marker === 0xd9 ||
            marker === 0x01 ||
            (marker >= 0xd0 && marker <= 0xd7)
        ) {
            offset += 2;
            continue;
        }
        if (marker === 0xda) {
            return undefined;
        }

        const length = buffer.readUInt16BE(offset + 2);
        if (length < 2) {
            return undefined;
        }
        if (JPEG_SOF_MARKERS.has(marker)) {
            return normalizeSize(
                buffer.readUInt16BE(offset + 7),
                buffer.readUInt16BE(offset + 5)
            );
        }
        offset += length + 2;
    }
    return undefined;
}

function readWebpVp8xSize(buffer: Buffer): ImageSize | undefined {
    if (buffer.length < 30) {
        return undefined;
    }
    return normalizeSize(
        1 + buffer.readUIntLE(24, 3),
        1 + buffer.readUIntLE(27, 3)
    );
}

function readWebpVp8Size(buffer: Buffer): ImageSize | undefined {
    const start = buffer.indexOf(Buffer.from([0x9d, 0x01, 0x2a]), 20);
    if (start === -1 || start + 7 >= buffer.length) {
        return undefined;
    }
    return normalizeSize(
        buffer.readUInt16LE(start + 3) & 0x3fff,
        buffer.readUInt16LE(start + 5) & 0x3fff
    );
}

function readWebpVp8lSize(buffer: Buffer): ImageSize | undefined {
    if (buffer.length < 25 || buffer[20] !== 0x2f) {
        return undefined;
    }
    const [b0, b1, b2, b3] = buffer.subarray(21, 25);
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    return normalizeSize(width, height);
}

function readWebpSize(buffer: Buffer): ImageSize | undefined {
    if (
        buffer.length < 20 ||
        buffer.toString("ascii", 0, 4) !== "RIFF" ||
        buffer.toString("ascii", 8, 12) !== WEBP_SIGNATURE
    ) {
        return undefined;
    }
    const chunk = buffer.toString("ascii", 12, 16);
    if (chunk === "VP8X") {
        return readWebpVp8xSize(buffer);
    }
    if (chunk === "VP8 ") {
        return readWebpVp8Size(buffer);
    }
    if (chunk === "VP8L") {
        return readWebpVp8lSize(buffer);
    }
    return undefined;
}

/** 读取 png / jpeg / gif / webp 的尺寸；无法识别时返回 undefined。 */
export function readImageSize(buffer: Buffer): ImageSize | undefined {
    return (
        readPngSize(buffer) ??
        readGifSize(buffer) ??
        readJpegSize(buffer) ??
        readWebpSize(buffer)
    );
}
