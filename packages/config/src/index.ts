export const APP_NAME = "Togetherly";
export const APP_TAGLINE = "A little space to organize life together.";

export const THEME_COLORS = {
  softRose: "#F7E8EE",
  warmCream: "#FAF7F2",
  mutedPlum: "#74566D",
  sageGreen: "#DCEBE2",
  darkText: "#302831",
  mutedText: "#887C85",
  white: "#FFFFFF",
} as const;

export const SPACE_THEMES = ["blush", "sage", "lavender", "ivory", "plum"] as const;
export type SpaceTheme = (typeof SPACE_THEMES)[number];

export const WORKSPACE_LIMITS = {
  MIN_MEMBERS: 2,
  MAX_MEMBERS: 8,
  INVITE_CODE_LENGTH: 6,
  INVITE_EXPIRY_HOURS: 24,
  JOIN_RATE_LIMIT_MAX_ATTEMPTS: 5,
  JOIN_RATE_LIMIT_WINDOW_MS: 15 * 60 * 1000,
} as const;

export const EXPENSE_CATEGORIES = [
  "Food",
  "Travel",
  "Stay",
  "Shopping",
  "Transport",
  "Entertainment",
  "Utilities",
  "Other",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const TASK_CATEGORIES = [
  "Home",
  "Errands",
  "Dates & Plans",
  "Finances",
  "Health",
  "Work & Study",
  "Travel",
  "Other",
] as const;

export const PAGINATION_DEFAULTS = {
  LIMIT: 20,
  MAX_LIMIT: 100,
} as const;

export const CHAT_LIMITS = {
  MESSAGE_PAGE_SIZE: 30,
  MAX_MESSAGE_PAGE_SIZE: 100,
  MAX_MESSAGE_LENGTH: 4000,
  MAX_GROUP_NAME_LENGTH: 80,
  MAX_GROUP_MEMBERS: 50,
} as const;

export const MEDIA_LIMITS = {
  BUCKET: "togetherly-media",
  MAX_IMAGE_BYTES: 10 * 1024 * 1024, // 10 MiB
  MAX_VIDEO_BYTES: 26_214_400, // 25 MiB (matches DB CHECK constraint)
  MAX_DOCUMENT_BYTES: 10 * 1024 * 1024, // 10 MiB
  MAX_FILE_BYTES: 26_214_400,
  MAX_ATTACHMENTS_PER_MESSAGE: 5,
  MAX_MEDIA_PER_MEMORY: 10,
  SIGNED_READ_URL_TTL_SECONDS: 900, // 15 minutes
  UPLOAD_URL_TTL_SECONDS: 7200, // 2 hours (Supabase createSignedUploadUrl)
  CLEANUP_BATCH_LIMIT: 5,
  ALLOWED_IMAGE_MIMES: [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "image/heic",
    "image/heif",
  ] as const,
  ALLOWED_VIDEO_MIMES: [
    "video/mp4",
    "video/quicktime",
    "video/webm",
  ] as const,
  ALLOWED_DOCUMENT_MIMES: ["application/pdf"] as const,
} as const;
