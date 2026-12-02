import { MEDIA_LIMITS } from "@togetherly/config";
import type { MediaKind } from "@togetherly/types";
import { ApiError } from "./http.js";

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/heic": "heic",
  "image/heif": "heif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "application/pdf": "pdf",
};

export function sanitizeFileName(raw: string): string {
  const cleaned = Array.from(raw)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join("")
    .replace(/[/\\]+/g, "_")
    .trim();
  const safe = cleaned.length > 0 ? cleaned : "upload";
  return safe.slice(0, 255);
}

export function extensionForMime(mimeType: string): string {
  return MIME_TO_EXT[mimeType] ?? "bin";
}

export function validateKindMimeAndSize(
  kind: MediaKind,
  mimeType: string,
  fileSizeBytes: number
): void {
  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
    throw new ApiError(400, "VALIDATION_ERROR", "File size must be greater than 0 bytes");
  }

  if (kind === "image") {
    if (!(MEDIA_LIMITS.ALLOWED_IMAGE_MIMES as readonly string[]).includes(mimeType)) {
      throw new ApiError(400, "UNSUPPORTED_MEDIA_TYPE", `Unsupported image MIME type: ${mimeType}`);
    }
    if (fileSizeBytes > MEDIA_LIMITS.MAX_IMAGE_BYTES) {
      throw new ApiError(400, "FILE_TOO_LARGE", "Image exceeds 10 MiB limit");
    }
    return;
  }

  if (kind === "video") {
    if (!(MEDIA_LIMITS.ALLOWED_VIDEO_MIMES as readonly string[]).includes(mimeType)) {
      throw new ApiError(400, "UNSUPPORTED_MEDIA_TYPE", `Unsupported video MIME type: ${mimeType}`);
    }
    if (fileSizeBytes > MEDIA_LIMITS.MAX_VIDEO_BYTES) {
      throw new ApiError(400, "FILE_TOO_LARGE", "Video exceeds 25 MiB limit");
    }
    return;
  }

  if (kind === "document") {
    if (!(MEDIA_LIMITS.ALLOWED_DOCUMENT_MIMES as readonly string[]).includes(mimeType)) {
      throw new ApiError(400, "UNSUPPORTED_MEDIA_TYPE", `Unsupported document MIME type: ${mimeType}`);
    }
    if (fileSizeBytes > MEDIA_LIMITS.MAX_DOCUMENT_BYTES) {
      throw new ApiError(400, "FILE_TOO_LARGE", "Document exceeds 10 MiB limit");
    }
    return;
  }

  throw new ApiError(400, "VALIDATION_ERROR", "Invalid media kind");
}

function asciiAt(bytes: Uint8Array, start: number, len: number): string {
  if (bytes.length < start + len) return "";
  let out = "";
  for (let i = 0; i < len; i++) {
    out += String.fromCharCode(bytes[start + i]!);
  }
  return out;
}

export function detectMimeFromMagicBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 4) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // GIF: GIF87a / GIF89a
  if (bytes.length >= 6 && (asciiAt(bytes, 0, 6) === "GIF87a" || asciiAt(bytes, 0, 6) === "GIF89a")) {
    return "image/gif";
  }

  // WEBP: RIFF....WEBP
  if (bytes.length >= 12 && asciiAt(bytes, 0, 4) === "RIFF" && asciiAt(bytes, 8, 4) === "WEBP") {
    return "image/webp";
  }

  // PDF: %PDF-
  if (bytes.length >= 5 && asciiAt(bytes, 0, 5) === "%PDF-") {
    return "application/pdf";
  }

  // WebM (EBML): 1A 45 DF A3
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return "video/webm";
  }

  // ISO BMFF (MP4 / QuickTime / HEIC / HEIF): ....ftyp<brand>
  if (bytes.length >= 12 && asciiAt(bytes, 4, 4) === "ftyp") {
    const brand = asciiAt(bytes, 8, 4);
    if (
      brand === "heic" ||
      brand === "heix" ||
      brand === "hevc" ||
      brand === "hevx" ||
      brand === "heim" ||
      brand === "heis" ||
      brand === "hevm" ||
      brand === "hevs"
    ) {
      return "image/heic";
    }
    if (brand === "mif1" || brand === "msf1") {
      return "image/heif";
    }
    if (brand === "qt  ") {
      return "video/quicktime";
    }
    return "video/mp4";
  }

  return null;
}

export function verifyMagicBytes(
  bytes: Uint8Array,
  expectedMime: string,
  kind: MediaKind
): { ok: true; detectedMime: string } | { ok: false; reason: string } {
  const detected = detectMimeFromMagicBytes(bytes);
  if (!detected) {
    return { ok: false, reason: "Unrecognized or malformed file signature" };
  }

  // Allow MP4/QuickTime ISO-BMFF interchangeability and HEIC/HEIF interchangeability
  const compatibleIsoBmff =
    (expectedMime === "video/quicktime" && detected === "video/mp4") ||
    (expectedMime === "video/mp4" && detected === "video/quicktime");
  const compatibleHeif =
    (expectedMime === "image/heif" && detected === "image/heic") ||
    (expectedMime === "image/heic" && detected === "image/heif");

  if (detected !== expectedMime && !compatibleIsoBmff && !compatibleHeif) {
    return {
      ok: false,
      reason: `File signature (${detected}) does not match declared MIME type (${expectedMime})`,
    };
  }

  // Ensure detected type matches requested MediaKind
  const effectiveMime = compatibleIsoBmff || compatibleHeif ? expectedMime : detected;
  if (
    (kind === "image" && !effectiveMime.startsWith("image/")) ||
    (kind === "video" && !effectiveMime.startsWith("video/")) ||
    (kind === "document" && effectiveMime !== "application/pdf")
  ) {
    return { ok: false, reason: `Detected file type (${effectiveMime}) does not match kind (${kind})` };
  }

  return { ok: true, detectedMime: effectiveMime };
}
