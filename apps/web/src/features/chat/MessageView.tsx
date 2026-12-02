import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  CheckCheck,
  FileText,
  Film,
  RefreshCw,
  Reply,
  RotateCcw,
  Send,
  Settings,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type {
  ChatAttachment,
  ChatMessage,
  ConversationSummary,
  MediaItem,
  MessagePageResponse,
  MessageReadState,
  SignedMediaUrl,
} from "@togetherly/types";
import { CHAT_LIMITS, MEDIA_LIMITS } from "@togetherly/config";
import { api, ApiClientError } from "../../services/api";
import { useAuthStore } from "../../stores/auth-store";
import { useChatRealtimeStatus } from "../../hooks/useChatRealtime";
import { useSignedMediaUrls } from "../../hooks/useSignedMediaUrls";
import { useToastStore } from "../../components/ui/ToastProvider";
import { Avatar, Button, Skeleton, cn } from "../../components/ui/Primitives";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { MediaUploader } from "../../components/media/MediaUploader";
import { MediaViewer, type ViewerMediaTarget } from "../../components/media/MediaViewer";
import { getConversationDisplay } from "./ConversationList";
import {
  applySoftDeleteToMessages,
  markOptimisticMessageFailed,
  reconcileSentMessage,
  sortMessagesChronological,
  upsertOptimisticMessage,
  type OptimisticChatMessage,
} from "./chat-cache";

interface MessageViewProps {
  conversation: ConversationSummary | null;
  conversationId: string;
  isOffline: boolean;
  onBack: () => void;
  onOpenGroupManage: () => void;
}

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatDateHeading(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}

interface MessageBubbleProps {
  msg: OptimisticChatMessage;
  isOwn: boolean;
  isGroup: boolean;
  showDate: boolean;
  isLastOwnAndSeen: boolean;
  isOffline: boolean;
  isDeleting: boolean;
  signedUrlMap: Map<string, SignedMediaUrl>;
  onReply: (msg: ChatMessage) => void;
  onDelete: (messageId: string) => void;
  onRetry: (msg: OptimisticChatMessage) => void;
  onOpenAttachment: (att: ChatAttachment) => void;
}

const MessageBubble = memo(function MessageBubble({
  msg,
  isOwn,
  isGroup,
  showDate,
  isLastOwnAndSeen,
  isOffline,
  isDeleting,
  signedUrlMap,
  onReply,
  onDelete,
  onRetry,
  onOpenAttachment,
}: MessageBubbleProps) {
  const isSending = msg.clientStatus === "sending";
  const isFailed = msg.clientStatus === "failed";
  const isLocalOnly = isSending || isFailed || msg.id.startsWith("optimistic-");

  return (
    <>
      {showDate && (
        <div className="flex justify-center my-2">
          <span className="rounded-full bg-white/90 border border-ink/8 px-3 py-0.5 text-[10px] font-medium text-ink-muted">
            {formatDateHeading(msg.createdAt)}
          </span>
        </div>
      )}

      <div className={cn("group flex items-end gap-2", isOwn ? "justify-end" : "justify-start")}>
        {!isOwn && (
          <div className="mb-1 shrink-0">
            <Avatar name={msg.senderName} url={msg.senderAvatarUrl} size="sm" />
          </div>
        )}

        <div className="flex flex-col items-end max-w-[78%] sm:max-w-[70%]">
          <div
            className={cn(
              "w-full rounded-2xl px-3.5 py-2 shadow-xs transition-opacity",
              isOwn
                ? isFailed
                  ? "bg-rose-600 text-white rounded-br-md"
                  : "bg-plum text-white rounded-br-md"
                : "bg-white text-ink border border-ink/8 rounded-bl-md",
              isSending && "opacity-75"
            )}
          >
            {!isOwn && isGroup && (
              <p className="text-[11px] font-semibold text-plum mb-0.5">{msg.senderName}</p>
            )}

            {msg.replyTo && (
              <div
                className={cn(
                  "mb-1.5 rounded-lg px-2.5 py-1 text-[11px] border-l-2",
                  isOwn
                    ? "bg-white/15 border-white/60 text-white/90"
                    : "bg-ivory border-plum/40 text-ink-muted"
                )}
              >
                <p className="font-semibold">{msg.replyTo.senderName}</p>
                <p className="truncate">
                  {msg.replyTo.deletedAt ? "Message deleted" : msg.replyTo.body}
                </p>
              </div>
            )}

            {msg.deletedAt ? (
              <p className={cn("text-xs italic", isOwn ? "text-white/75" : "text-ink-muted")}>
                Message deleted
              </p>
            ) : (
              <>
                {msg.attachments && msg.attachments.length > 0 && (
                  <div className="mb-2 space-y-1.5">
                    {msg.attachments.map((att) => {
                      const signed = signedUrlMap.get(att.mediaId)?.signedUrl ?? att.signedUrl ?? null;
                      if (att.kind === "image" && signed) {
                        return (
                          <button
                            key={att.id}
                            type="button"
                            onClick={() => onOpenAttachment(att)}
                            className="block rounded-xl overflow-hidden border border-black/10 focus:outline-none focus:ring-2 focus:ring-plum/40"
                          >
                            <img
                              src={signed}
                              alt={att.fileName}
                              loading="lazy"
                              className="max-h-56 w-full object-cover"
                            />
                          </button>
                        );
                      }
                      return (
                        <button
                          key={att.id}
                          type="button"
                          onClick={() => onOpenAttachment(att)}
                          className={cn(
                            "w-full flex items-center gap-2 rounded-xl px-2.5 py-2 text-xs text-left transition-colors",
                            isOwn
                              ? "bg-white/15 hover:bg-white/25 text-white"
                              : "bg-ivory hover:bg-rose-soft/50 text-ink border border-ink/10"
                          )}
                        >
                          {att.kind === "video" ? (
                            <Film className="h-4 w-4 shrink-0" />
                          ) : (
                            <FileText className="h-4 w-4 shrink-0" />
                          )}
                          <span className="truncate flex-1">{att.fileName}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">{msg.body}</p>
              </>
            )}

            <div
              className={cn(
                "flex items-center justify-end gap-1.5 mt-1 text-[10px]",
                isOwn ? "text-white/75" : "text-ink-muted"
              )}
            >
              <span>{isSending ? "Sending…" : formatMessageTime(msg.createdAt)}</span>
              {isLastOwnAndSeen && !isLocalOnly && <CheckCheck className="h-3 w-3" aria-label="Seen" />}
            </div>
          </div>

          {isFailed && (
            <div className="mt-1 flex items-center gap-2 text-[11px] text-rose-600">
              <span>{msg.clientError || "Failed to send"}</span>
              <button
                type="button"
                disabled={isOffline}
                onClick={() => onRetry(msg)}
                className="inline-flex items-center gap-1 font-semibold underline hover:text-rose-700 disabled:opacity-50"
              >
                <RotateCcw className="h-3 w-3" />
                Retry
              </button>
            </div>
          )}
        </div>

        {!msg.deletedAt && !isLocalOnly && (
          <div className="opacity-80 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-0.5 mb-1">
            <button
              type="button"
              onClick={() => onReply(msg)}
              title="Reply"
              aria-label="Reply to message"
              className="h-7 w-7 rounded-full hover:bg-white flex items-center justify-center text-ink-muted hover:text-ink"
            >
              <Reply className="h-3.5 w-3.5" />
            </button>
            {isOwn && (
              <button
                type="button"
                disabled={isOffline || isDeleting}
                onClick={() => onDelete(msg.id)}
                title="Delete message"
                aria-label="Delete message"
                className="h-7 w-7 rounded-full hover:bg-rose-50 flex items-center justify-center text-ink-muted hover:text-rose-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
});

interface MessageComposerProps {
  conversationId: string;
  isOffline: boolean;
  replyTo: ChatMessage | null;
  onCancelReply: () => void;
  onSend: (body: string, replyTo: ChatMessage | null, attachments: MediaItem[]) => void;
}

const MessageComposer = memo(function MessageComposer({
  conversationId,
  isOffline,
  replyTo,
  onCancelReply,
  onSend,
}: MessageComposerProps) {
  const [draft, setDraft] = useState("");
  const [uploadedMedia, setUploadedMedia] = useState<MediaItem[]>([]);
  const [activeUploads, setActiveUploads] = useState(0);

  useEffect(() => {
    setDraft("");
    setUploadedMedia([]);
  }, [conversationId]);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || isOffline || activeUploads > 0) return;
    const atts = uploadedMedia;
    setDraft("");
    setUploadedMedia([]);
    onSend(trimmed, replyTo, atts);
  };

  return (
    <form onSubmit={handleSubmit} className="p-3 border-t border-ink/8 bg-white space-y-2">
      {replyTo && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-ivory border border-ink/8 px-3 py-1.5 text-xs">
          <div className="min-w-0">
            <span className="font-semibold text-plum">Replying to {replyTo.senderName}: </span>
            <span className="text-ink-muted truncate">{replyTo.body}</span>
          </div>
          <button
            type="button"
            onClick={onCancelReply}
            aria-label="Cancel reply"
            className="text-ink-muted hover:text-ink shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <MediaUploader
        scope="conversation"
        conversationId={conversationId}
        maxFiles={MEDIA_LIMITS.MAX_ATTACHMENTS_PER_MESSAGE}
        disabled={isOffline}
        compact
        uploadedMedia={uploadedMedia}
        onUploadedChange={setUploadedMedia}
        onActiveCountChange={setActiveUploads}
      />

      <div className="flex items-end gap-2">
        <div className="flex-1 relative">
          <textarea
            rows={1}
            value={draft}
            maxLength={CHAT_LIMITS.MAX_MESSAGE_LENGTH}
            disabled={isOffline}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            placeholder={
              isOffline
                ? "You are offline..."
                : uploadedMedia.length > 0
                ? "Add a caption/message..."
                : "Write a message..."
            }
            aria-label="Message input"
            className="w-full max-h-32 resize-none rounded-xl bg-ivory border border-ink/12 px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted/70 focus:outline-none focus:ring-2 focus:ring-plum/25 focus:border-plum disabled:opacity-60"
          />
          {draft.length > CHAT_LIMITS.MAX_MESSAGE_LENGTH - 300 && (
            <span className="block text-[10px] text-ink-muted text-right mt-0.5">
              {draft.length}/{CHAT_LIMITS.MAX_MESSAGE_LENGTH}
            </span>
          )}
        </div>
        <Button
          type="submit"
          size="md"
          disabled={isOffline || !draft.trim() || activeUploads > 0}
          aria-label="Send message"
          className="shrink-0"
        >
          <Send className="h-4 w-4" />
        </Button>
      </div>
    </form>
  );
});

export function MessageView({
  conversation,
  conversationId,
  isOffline,
  onBack,
  onOpenGroupManage,
}: MessageViewProps) {
  const currentUser = useAuthStore((s) => s.user);
  const workspaceId = useAuthStore((s) => s.activeSpaceId ?? s.workspace?.id);
  const pushToast = useToastStore((s) => s.push);
  const queryClient = useQueryClient();
  const isThreadConnected = useChatRealtimeStatus((s) => s.isThreadConnected);

  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [viewerTarget, setViewerTarget] = useState<ViewerMediaTarget | null>(null);
  const [pendingDeleteMsgId, setPendingDeleteMsgId] = useState<string | null>(null);
  const [olderMessages, setOlderMessages] = useState<OptimisticChatMessage[]>([]);
  const [olderNextBefore, setOlderNextBefore] = useState<string | null>(null);
  const [olderHasMore, setOlderHasMore] = useState<boolean | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const lastMarkedMsgRef = useRef<string | null>(null);

  useEffect(() => {
    setReplyTo(null);
    setPendingDeleteMsgId(null);
    setOlderMessages([]);
    setOlderNextBefore(null);
    setOlderHasMore(null);
    lastMarkedMsgRef.current = null;
  }, [conversationId]);

  // Refresh conversation metadata & readStates periodically + on focus so read receipts stay fresh
  // without weakening message_read_states RLS over Realtime.
  const convQuery = useQuery({
    queryKey: ["conversation", conversationId],
    queryFn: () => api.getConversation(conversationId),
    enabled: Boolean(conversationId),
    staleTime: 25_000,
    refetchInterval: isThreadConnected ? 45_000 : 20_000,
    refetchOnWindowFocus: true,
  });

  const messagesQuery = useQuery({
    queryKey: ["messages", conversationId],
    queryFn: () => api.listMessages(conversationId, { limit: CHAT_LIMITS.MESSAGE_PAGE_SIZE }),
    enabled: Boolean(conversationId),
    staleTime: 20_000,
    refetchInterval: isThreadConnected ? false : 15_000,
  });

  const activeConv = convQuery.data?.conversation ?? conversation;
  const readStates: MessageReadState[] = useMemo(
    () => convQuery.data?.readStates ?? messagesQuery.data?.readStates ?? [],
    [convQuery.data?.readStates, messagesQuery.data?.readStates]
  );

  const allMessages = useMemo(() => {
    const latest = (messagesQuery.data?.messages ?? []) as OptimisticChatMessage[];
    if (olderMessages.length === 0) {
      return sortMessagesChronological(latest);
    }
    const byId = new Map<string, OptimisticChatMessage>();
    for (const msg of olderMessages) {
      byId.set(msg.id, msg);
    }
    for (const msg of latest) {
      byId.set(msg.id, msg);
    }
    return sortMessagesChronological(Array.from(byId.values()));
  }, [olderMessages, messagesQuery.data?.messages]);

  const attachmentMediaIds = useMemo(() => {
    const ids: string[] = [];
    for (const m of allMessages) {
      if (m.deletedAt || !m.attachments) continue;
      for (const att of m.attachments) {
        ids.push(att.mediaId);
      }
    }
    return ids;
  }, [allMessages]);

  const {
    urlMap: signedUrlMap,
    isLoading: isLoadingUrls,
    isError: urlFetchError,
    refreshUrls,
  } = useSignedMediaUrls(attachmentMediaIds, !isOffline);

  const hasMore = olderHasMore ?? messagesQuery.data?.hasMore ?? false;
  const nextBefore = olderNextBefore ?? messagesQuery.data?.nextBefore ?? null;

  const latestConfirmedMessage = useMemo(() => {
    for (let i = allMessages.length - 1; i >= 0; i--) {
      const m = allMessages[i]!;
      if (!m.clientStatus && !m.id.startsWith("optimistic-")) {
        return m;
      }
    }
    return null;
  }, [allMessages]);

  const latestConfirmedId = latestConfirmedMessage?.id ?? null;
  const latestIsFromOther =
    Boolean(latestConfirmedMessage) && latestConfirmedMessage!.senderId !== currentUser?.id;
  const hasUnread = (activeConv?.unreadCount ?? 0) > 0;

  useEffect(() => {
    if (!conversationId || !latestConfirmedId || isOffline) return;
    if (!latestIsFromOther && !hasUnread) return;
    if (lastMarkedMsgRef.current === latestConfirmedId) return;
    lastMarkedMsgRef.current = latestConfirmedId;

    api
      .markConversationRead(conversationId, { lastReadMessageId: latestConfirmedId })
      .then(() => {
        if (!workspaceId) return;
        queryClient.setQueryData<{ conversations: ConversationSummary[] }>(
          ["conversations", workspaceId],
          (prev) =>
            prev
              ? {
                  conversations: prev.conversations.map((c) =>
                    c.id === conversationId ? { ...c, unreadCount: 0 } : c
                  ),
                }
              : prev
        );
      })
      .catch(() => {
        // Allow retry on transient failure
        if (lastMarkedMsgRef.current === latestConfirmedId) {
          lastMarkedMsgRef.current = null;
        }
      });
  }, [conversationId, latestConfirmedId, latestIsFromOther, hasUnread, isOffline, workspaceId, queryClient]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [allMessages.length]);

  const handleLoadOlder = async () => {
    if (!nextBefore || loadingOlder || isOffline) return;
    setLoadingOlder(true);
    try {
      const page = await api.listMessages(conversationId, {
        limit: CHAT_LIMITS.MESSAGE_PAGE_SIZE,
        before: nextBefore,
      });
      setOlderMessages((prev) => [...page.messages, ...prev]);
      setOlderHasMore(page.hasMore);
      setOlderNextBefore(page.nextBefore);
    } catch (err) {
      pushToast(
        "error",
        err instanceof ApiClientError ? err.message : "Failed to load earlier messages"
      );
    } finally {
      setLoadingOlder(false);
    }
  };

  interface SendPayload {
    body: string;
    replyToId?: string | null;
    replyPreview?: ChatMessage["replyTo"];
    attachmentMediaIds?: string[];
    attachmentsPreview?: ChatAttachment[];
    optimisticId: string;
    createdAt: string;
  }

  const sendMutation = useMutation({
    mutationFn: (payload: SendPayload) =>
      api.sendMessage(conversationId, {
        body: payload.body,
        replyToId: payload.replyToId,
        attachmentMediaIds: payload.attachmentMediaIds,
      }),
    onMutate: async (payload) => {
      const optimisticMsg: OptimisticChatMessage = {
        id: payload.optimisticId,
        clientId: payload.optimisticId,
        clientStatus: "sending",
        conversationId,
        senderId: currentUser?.id ?? null,
        senderName: currentUser?.displayName ?? "You",
        senderAvatarUrl: currentUser?.avatarUrl ?? null,
        replyToId: payload.replyToId ?? null,
        replyTo: payload.replyPreview ?? null,
        body: payload.body,
        deletedAt: null,
        ...(payload.attachmentsPreview && payload.attachmentsPreview.length > 0
          ? { attachments: payload.attachmentsPreview }
          : {}),
        createdAt: payload.createdAt,
        updatedAt: payload.createdAt,
      };

      setReplyTo(null);
      queryClient.setQueryData<MessagePageResponse>(["messages", conversationId], (prev) => {
        if (!prev) {
          return {
            messages: [optimisticMsg],
            hasMore: false,
            nextBefore: null,
            readStates: [],
          };
        }
        return {
          ...prev,
          messages: upsertOptimisticMessage(prev.messages, optimisticMsg),
        };
      });

      if (workspaceId) {
        queryClient.setQueryData<{ conversations: ConversationSummary[] }>(
          ["conversations", workspaceId],
          (prev) =>
            prev
              ? {
                  conversations: prev.conversations.map((c) =>
                    c.id === conversationId
                      ? { ...c, lastMessage: optimisticMsg, lastMessageAt: payload.createdAt, unreadCount: 0 }
                      : c
                  ),
                }
              : prev
        );
      }
    },
    onSuccess: ({ message }, payload) => {
      queryClient.setQueryData<MessagePageResponse>(["messages", conversationId], (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          messages: reconcileSentMessage(prev.messages, message, payload.optimisticId),
        };
      });
      if (workspaceId) {
        queryClient.setQueryData<{ conversations: ConversationSummary[] }>(
          ["conversations", workspaceId],
          (prev) =>
            prev
              ? {
                  conversations: prev.conversations.map((c) =>
                    c.id === conversationId
                      ? { ...c, lastMessage: message, lastMessageAt: message.createdAt }
                      : c
                  ),
                }
              : prev
        );
      }
    },
    onError: (err, payload) => {
      const errMsg = err instanceof ApiClientError ? err.message : "Failed to send";
      queryClient.setQueryData<MessagePageResponse>(["messages", conversationId], (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          messages: markOptimisticMessageFailed(prev.messages, payload.optimisticId, errMsg),
        };
      });
      pushToast("error", errMsg);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (messageId: string) => api.deleteMessage(conversationId, messageId),
    onMutate: async (messageId) => {
      const nowIso = new Date().toISOString();
      setOlderMessages((prev) => applySoftDeleteToMessages(prev, messageId, nowIso, nowIso));
      queryClient.setQueryData<MessagePageResponse>(["messages", conversationId], (prev) =>
        prev
          ? { ...prev, messages: applySoftDeleteToMessages(prev.messages, messageId, nowIso, nowIso) }
          : prev
      );
    },
    onSuccess: ({ message }) => {
      const deletedAt = message.deletedAt ?? new Date().toISOString();
      setOlderMessages((prev) =>
        applySoftDeleteToMessages(prev, message.id, deletedAt, message.updatedAt)
      );
      queryClient.setQueryData<MessagePageResponse>(["messages", conversationId], (prev) =>
        prev
          ? {
              ...prev,
              messages: applySoftDeleteToMessages(
                prev.messages,
                message.id,
                deletedAt,
                message.updatedAt
              ),
            }
          : prev
      );
      if (workspaceId) {
        queryClient.setQueryData<{ conversations: ConversationSummary[] }>(
          ["conversations", workspaceId],
          (prev) =>
            prev
              ? {
                  conversations: prev.conversations.map((c) =>
                    c.id === conversationId && c.lastMessage?.id === message.id
                      ? { ...c, lastMessage: message }
                      : c
                  ),
                }
              : prev
        );
      }
      setPendingDeleteMsgId(null);
      pushToast("success", "Message deleted.");
    },
    onError: (err) => {
      setPendingDeleteMsgId(null);
      queryClient.invalidateQueries({ queryKey: ["messages", conversationId] });
      pushToast("error", err instanceof ApiClientError ? err.message : "Failed to delete message");
    },
  });

  const handleSend = useCallback(
    (body: string, replyTarget: ChatMessage | null, attachments: MediaItem[]) => {
      const optimisticId = `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      sendMutation.mutate({
        body,
        replyToId: replyTarget?.id ?? null,
        replyPreview: replyTarget
          ? {
              id: replyTarget.id,
              senderId: replyTarget.senderId,
              senderName: replyTarget.senderName,
              body: replyTarget.body,
              deletedAt: replyTarget.deletedAt,
            }
          : null,
        attachmentMediaIds: attachments.map((a) => a.id),
        attachmentsPreview: attachments.map((a) => ({
          id: `att-${a.id}`,
          mediaId: a.id,
          kind: a.kind,
          mimeType: a.mimeType,
          fileName: a.fileName,
          fileSizeBytes: a.fileSizeBytes,
        })),
        optimisticId,
        createdAt: new Date().toISOString(),
      });
    },
    [sendMutation]
  );

  const handleRetry = useCallback(
    (failedMsg: OptimisticChatMessage) => {
      if (isOffline || !failedMsg.body) return;
      const optimisticId = failedMsg.clientId ?? failedMsg.id;
      sendMutation.mutate({
        body: failedMsg.body,
        replyToId: failedMsg.replyToId,
        replyPreview: failedMsg.replyTo,
        attachmentMediaIds: (failedMsg.attachments ?? []).map((a) => a.mediaId),
        attachmentsPreview: failedMsg.attachments,
        optimisticId,
        createdAt: failedMsg.createdAt,
      });
    },
    [isOffline, sendMutation]
  );

  const handleOpenAttachment = useCallback((att: ChatAttachment) => {
    setViewerTarget({
      mediaId: att.mediaId,
      kind: att.kind,
      fileName: att.fileName,
      mimeType: att.mimeType,
    });
  }, []);

  const handleDelete = useCallback(
    (messageId: string) => {
      if (deleteMutation.isPending) return;
      setPendingDeleteMsgId(messageId);
    },
    [deleteMutation.isPending]
  );

  const handleCancelReply = useCallback(() => setReplyTo(null), []);

  const display = activeConv
    ? getConversationDisplay(activeConv, currentUser?.id)
    : { title: "Conversation", avatarName: "Chat", avatarUrl: null };

  const lastOwnMessage = useMemo(
    () =>
      [...allMessages]
        .reverse()
        .find(
          (m) => m.senderId === currentUser?.id && !m.clientStatus && !m.id.startsWith("optimistic-")
        ),
    [allMessages, currentUser?.id]
  );

  const seenByOther = useMemo(() => {
    if (!lastOwnMessage || !currentUser) return false;
    const msgTime = new Date(lastOwnMessage.createdAt).getTime();
    return readStates.some(
      (rs) =>
        rs.userId !== currentUser.id &&
        (rs.lastReadMessageId === lastOwnMessage.id || new Date(rs.readAt).getTime() >= msgTime)
    );
  }, [lastOwnMessage, readStates, currentUser]);

  return (
    <div className="flex flex-col h-full bg-white/90 md:rounded-2xl md:border md:border-ink/10 md:shadow-soft overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-ink/8 flex items-center justify-between gap-3 bg-white">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to conversations"
            className="md:hidden h-8 w-8 rounded-full hover:bg-ivory flex items-center justify-center text-ink"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>

          {activeConv?.type === "group" ? (
            <div className="h-9 w-9 rounded-full bg-lavender-soft text-plum-dark flex items-center justify-center shrink-0">
              <Users className="h-4 w-4" />
            </div>
          ) : (
            <Avatar name={display.avatarName} url={display.avatarUrl} size="sm" />
          )}

          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-ink truncate">{display.title}</h2>
            <p className="text-[11px] text-ink-muted truncate">
              {activeConv?.type === "group"
                ? `${activeConv.members.length} members`
                : "Private chat"}
            </p>
          </div>
        </div>

        {activeConv?.type === "group" && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onOpenGroupManage}
            aria-label="Group settings"
          >
            <Settings className="h-4 w-4" />
            <span className="hidden sm:inline">Settings</span>
          </Button>
        )}
      </div>

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 bg-ivory/40">
        {messagesQuery.isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-12 w-2/3" />
            <Skeleton className="h-12 w-1/2 ml-auto" />
            <Skeleton className="h-16 w-3/4" />
          </div>
        ) : messagesQuery.isError ? (
          <div className="py-10 text-center space-y-3">
            <AlertCircle className="h-8 w-8 text-rose-500 mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-ink">Unable to load messages</p>
              <p className="text-xs text-ink-muted">
                {messagesQuery.error instanceof Error
                  ? messagesQuery.error.message
                  : "Something went wrong."}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => messagesQuery.refetch()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </Button>
          </div>
        ) : (
          <>
            {hasMore && (
              <div className="flex justify-center pb-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={isOffline}
                  loading={loadingOlder}
                  onClick={handleLoadOlder}
                >
                  Load earlier messages
                </Button>
              </div>
            )}

            {allMessages.length === 0 ? (
              <div className="py-12 text-center space-y-1">
                <p className="text-sm font-medium text-ink">Say hello!</p>
                <p className="text-xs text-ink-muted">
                  Send your first message to start the conversation.
                </p>
              </div>
            ) : (
              allMessages.map((msg, idx) => {
                const isOwn = msg.senderId === currentUser?.id;
                const prevMsg = idx > 0 ? allMessages[idx - 1] : null;
                const showDate =
                  !prevMsg ||
                  new Date(prevMsg.createdAt).toDateString() !==
                    new Date(msg.createdAt).toDateString();

                return (
                  <MessageBubble
                    key={msg.clientId ?? msg.id}
                    msg={msg}
                    isOwn={isOwn}
                    isGroup={activeConv?.type === "group"}
                    showDate={showDate}
                    isLastOwnAndSeen={isOwn && msg.id === lastOwnMessage?.id && seenByOther}
                    isOffline={isOffline}
                    isDeleting={deleteMutation.isPending}
                    signedUrlMap={signedUrlMap}
                    onReply={setReplyTo}
                    onDelete={handleDelete}
                    onRetry={handleRetry}
                    onOpenAttachment={handleOpenAttachment}
                  />
                );
              })
            )}
            <div ref={bottomRef} />
          </>
        )}
      </div>

      <MessageComposer
        conversationId={conversationId}
        isOffline={isOffline}
        replyTo={replyTo}
        onCancelReply={handleCancelReply}
        onSend={handleSend}
      />

      <MediaViewer
        open={Boolean(viewerTarget)}
        target={
          viewerTarget
            ? {
                ...viewerTarget,
                signedUrl: signedUrlMap.get(viewerTarget.mediaId)?.signedUrl ?? null,
              }
            : null
        }
        isLoadingUrl={isLoadingUrls}
        urlError={urlFetchError}
        onRefreshUrl={() => {
          void refreshUrls();
        }}
        onClose={() => setViewerTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteMsgId)}
        title="Delete message?"
        description="This removes the message and any unreferenced attachments. Shared media referenced elsewhere is preserved."
        confirmLabel="Delete message"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (pendingDeleteMsgId && !deleteMutation.isPending) {
            deleteMutation.mutate(pendingDeleteMsgId);
          }
        }}
        onCancel={() => {
          if (!deleteMutation.isPending) {
            setPendingDeleteMsgId(null);
          }
        }}
      />
    </div>
  );
}
