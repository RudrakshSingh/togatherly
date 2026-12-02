import React, { useEffect, useState } from "react";
import { AlertCircle, ExternalLink, FileText, RefreshCw, X } from "lucide-react";
import type { MediaKind } from "@togetherly/types";
import { Button, Skeleton } from "../ui/Primitives";

export interface ViewerMediaTarget {
  mediaId: string;
  kind: MediaKind;
  fileName: string;
  mimeType: string;
  signedUrl?: string | null;
}

interface MediaViewerProps {
  open: boolean;
  target: ViewerMediaTarget | null;
  isLoadingUrl?: boolean;
  urlError?: boolean;
  onRefreshUrl: () => void;
  onClose: () => void;
}

export function MediaViewer({
  open,
  target,
  isLoadingUrl = false,
  urlError = false,
  onRefreshUrl,
  onClose,
}: MediaViewerProps) {
  const [renderError, setRenderError] = useState(false);

  useEffect(() => {
    setRenderError(false);
  }, [target?.mediaId, target?.signedUrl]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !target) return null;

  const hasValidUrl = Boolean(target.signedUrl);
  const showError = urlError || renderError || (!isLoadingUrl && !hasValidUrl);

  return (
    <div
      className="fixed inset-0 z-50 bg-ink/80 backdrop-blur-sm flex flex-col safe-pt safe-pb"
      role="dialog"
      aria-modal="true"
      aria-label={`Viewing ${target.fileName}`}
    >
      <div className="flex items-center justify-between px-4 py-3 text-white border-b border-white/10">
        <p className="text-sm font-medium truncate pr-4">{target.fileName}</p>
        <div className="flex items-center gap-2 shrink-0">
          {hasValidUrl && (
            <a
              href={target.signedUrl!}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-xl bg-white/10 hover:bg-white/20 px-3 py-2 text-xs font-medium text-white"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close media viewer"
            className="h-11 w-11 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center p-4 overflow-auto">
        {isLoadingUrl ? (
          <Skeleton className="h-72 w-full max-w-lg bg-white/15" />
        ) : showError ? (
          <div className="rounded-2xl bg-white p-6 max-w-sm w-full text-center space-y-3">
            <AlertCircle className="h-8 w-8 text-rose-500 mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-ink">Unable to load media</p>
              <p className="text-xs text-ink-muted">
                This private link may have expired or the file may have been removed.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                setRenderError(false);
                onRefreshUrl();
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh link
            </Button>
          </div>
        ) : target.kind === "image" ? (
          <img
            src={target.signedUrl!}
            alt={target.fileName}
            onError={() => setRenderError(true)}
            className="max-h-[85dvh] max-w-full rounded-xl object-contain shadow-float"
          />
        ) : target.kind === "video" ? (
          <video
            src={target.signedUrl!}
            controls
            preload="metadata"
            onError={() => setRenderError(true)}
            className="max-h-[85dvh] max-w-full rounded-xl bg-black shadow-float"
          />
        ) : (
          <div className="w-full max-w-3xl h-[82dvh] bg-white rounded-2xl overflow-hidden flex flex-col shadow-float">
            <div className="px-4 py-2 bg-ivory border-b border-ink/10 flex items-center gap-2 text-xs text-ink">
              <FileText className="h-4 w-4 text-plum" />
              <span className="truncate">{target.fileName}</span>
            </div>
            <iframe
              title={target.fileName}
              src={target.signedUrl!}
              className="flex-1 w-full border-0"
            />
          </div>
        )}
      </div>
    </div>
  );
}
