import React, { memo, useEffect, useMemo, useState } from "react";
import { MessageCircle, Plus, Search, Users, AlertCircle, RefreshCw } from "lucide-react";
import type { ConversationSummary } from "@togetherly/types";
import { useAuthStore } from "../../stores/auth-store";
import { Avatar, Badge, Button, Skeleton, cn } from "../../components/ui/Primitives";

interface ConversationListProps {
  conversations: ConversationSummary[];
  isLoading: boolean;
  isError: boolean;
  errorMessage?: string;
  activeId: string | null;
  isOffline: boolean;
  startingDirect: boolean;
  onRetry: () => void;
  onSelect: (conversationId: string) => void;
  onStartDirect: () => void;
  onOpenCreateGroup: () => void;
}

export function getConversationDisplay(
  conv: ConversationSummary,
  currentUserId: string | undefined
): { title: string; avatarName: string; avatarUrl: string | null } {
  if (conv.type === "group") {
    return {
      title: conv.name || "Group chat",
      avatarName: conv.name || "Group",
      avatarUrl: null,
    };
  }
  const other = conv.members.find((m) => m.userId !== currentUserId) ?? conv.members[0];
  return {
    title: other?.displayName || "Partner",
    avatarName: other?.displayName || "Partner",
    avatarUrl: other?.avatarUrl ?? null,
  };
}

function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return "now";
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export const ConversationList = memo(function ConversationList({
  conversations,
  isLoading,
  isError,
  errorMessage,
  activeId,
  isOffline,
  startingDirect,
  onRetry,
  onSelect,
  onStartDirect,
  onOpenCreateGroup,
}: ConversationListProps) {
  const currentUser = useAuthStore((s) => s.user);
  const members = useAuthStore((s) => s.members);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 150);
    return () => clearTimeout(timer);
  }, [search]);

  const hasPartner = members.length >= 2;

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    const sorted = [...conversations].sort(
      (a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime()
    );
    if (!q) return sorted;
    return sorted.filter((c) => {
      const display = getConversationDisplay(c, currentUser?.id);
      const preview = c.lastMessage?.body ?? "";
      return (
        display.title.toLowerCase().includes(q) ||
        preview.toLowerCase().includes(q)
      );
    });
  }, [conversations, debouncedSearch, currentUser?.id]);

  return (
    <div className="flex flex-col h-full bg-white/90 md:rounded-2xl md:border md:border-ink/10 md:shadow-soft overflow-hidden">
      <div className="p-4 border-b border-ink/8 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold text-ink">Chat</h1>
            <p className="text-xs text-ink-muted">Direct &amp; group conversations</p>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="soft"
              disabled={isOffline || !hasPartner}
              loading={startingDirect}
              onClick={onStartDirect}
              title={hasPartner ? "Message your partner" : "Invite your partner first"}
            >
              <MessageCircle className="h-3.5 w-3.5" />
              Partner
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={isOffline}
              onClick={onOpenCreateGroup}
              aria-label="New group"
            >
              <Plus className="h-3.5 w-3.5" />
              Group
            </Button>
          </div>
        </div>

        <div className="relative">
          <Search className="h-3.5 w-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search conversations..."
            aria-label="Search conversations"
            className="w-full h-9 rounded-xl bg-ivory border border-ink/10 pl-8 pr-3 text-xs text-ink placeholder:text-ink-muted/70 focus:outline-none focus:ring-2 focus:ring-plum/20 focus:border-plum"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {isLoading ? (
          <div className="space-y-2 p-2">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : isError ? (
          <div className="p-6 text-center space-y-3">
            <AlertCircle className="h-8 w-8 text-rose-500 mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-ink">Couldn&apos;t load conversations</p>
              <p className="text-xs text-ink-muted">{errorMessage || "Please try again."}</p>
            </div>
            <Button type="button" size="sm" variant="secondary" onClick={onRetry}>
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-6 text-center space-y-3">
            <div className="h-11 w-11 rounded-2xl bg-rose-soft/70 text-plum mx-auto flex items-center justify-center">
              <MessageCircle className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium text-ink">
                {search ? "No matching chats" : "No conversations yet"}
              </p>
              <p className="text-xs text-ink-muted">
                {search
                  ? "Try a different search term."
                  : hasPartner
                  ? "Start a private chat with your partner or create a group."
                  : "Invite your partner in Together or start a group chat."}
              </p>
            </div>
            {!search && (
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                {hasPartner && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={isOffline}
                    loading={startingDirect}
                    onClick={onStartDirect}
                  >
                    Start chatting
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="soft"
                  disabled={isOffline}
                  onClick={onOpenCreateGroup}
                >
                  <Users className="h-3.5 w-3.5" />
                  New group
                </Button>
              </div>
            )}
          </div>
        ) : (
          filtered.map((conv) => {
            const display = getConversationDisplay(conv, currentUser?.id);
            const isActive = conv.id === activeId;
            const lastMsg = conv.lastMessage;
            const previewText = !lastMsg
              ? "No messages yet"
              : lastMsg.deletedAt
              ? "Message deleted"
              : `${lastMsg.senderId === currentUser?.id ? "You" : lastMsg.senderName}: ${lastMsg.body ?? ""}`;

            return (
              <button
                key={conv.id}
                type="button"
                onClick={() => onSelect(conv.id)}
                className={cn(
                  "w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors",
                  isActive
                    ? "bg-rose-soft/80 border border-rose-muted/25"
                    : "hover:bg-ivory border border-transparent"
                )}
              >
                {conv.type === "group" ? (
                  <div className="h-10 w-10 rounded-full bg-lavender-soft text-plum-dark flex items-center justify-center shrink-0">
                    <Users className="h-4 w-4" />
                  </div>
                ) : (
                  <Avatar name={display.avatarName} url={display.avatarUrl} size="md" />
                )}

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-ink truncate">
                      {display.title}
                    </span>
                    <span className="text-[11px] text-ink-muted shrink-0">
                      {formatRelativeTime(conv.lastMessageAt)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    <p
                      className={cn(
                        "text-xs truncate",
                        conv.unreadCount > 0 ? "text-ink font-medium" : "text-ink-muted",
                        lastMsg?.deletedAt && "italic"
                      )}
                    >
                      {previewText}
                    </p>
                    {conv.unreadCount > 0 && (
                      <Badge tone="rose" className="shrink-0">
                        {conv.unreadCount > 99 ? "99+" : conv.unreadCount}
                      </Badge>
                    )}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
});
