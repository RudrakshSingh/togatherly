import React, { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle } from "lucide-react";
import { api, ApiClientError } from "../../services/api";
import {
  useChatRealtime,
  useChatRealtimeStatus,
  useConversationListRealtime,
} from "../../hooks/useChatRealtime";
import { useAuthStore } from "../../stores/auth-store";
import { useToastStore } from "../../components/ui/ToastProvider";
import { PageTransition } from "../../components/ui/MotionPrimitives";
import { ConversationList } from "./ConversationList";
import { MessageView } from "./MessageView";
import { GroupCreateDrawer, GroupManageDrawer } from "./GroupModal";

export function ChatPage() {
  const { conversationId } = useParams<{ conversationId?: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [manageGroupOpen, setManageGroupOpen] = useState(false);
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== "undefined" ? !navigator.onLine : false
  );

  useEffect(() => {
    const goOffline = () => setIsOffline(true);
    const goOnline = () => setIsOffline(false);
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, []);

  const { workspace } = useAuthStore();
  const spaceId = workspace?.id ?? null;

  useConversationListRealtime(conversationId ?? null);
  useChatRealtime(conversationId ?? null);
  const isListConnected = useChatRealtimeStatus((s) => s.isListConnected);

  const conversationsQuery = useQuery({
    queryKey: ["conversations", spaceId],
    queryFn: () => api.listConversations(),
    enabled: Boolean(spaceId),
    staleTime: 20_000,
    refetchInterval: isListConnected ? false : 20_000,
  });

  const conversations = conversationsQuery.data?.conversations ?? [];
  const activeConversation = conversations.find((c) => c.id === conversationId) ?? null;

  const directMutation = useMutation({
    mutationFn: () => api.getOrCreateDirectConversation(),
    onSuccess: ({ conversation }) => {
      queryClient.invalidateQueries({ queryKey: ["conversations", spaceId] });
      navigate(`/chat/${conversation.id}`);
    },
    onError: (err) => {
      pushToast(
        "error",
        err instanceof ApiClientError ? err.message : "Could not open partner chat"
      );
    },
  });

  return (
    <PageTransition>
      <div className="h-[calc(100dvh-10rem)] md:h-[calc(100dvh-4.5rem)] grid grid-cols-1 md:grid-cols-[300px_1fr] gap-4">
        {/* Conversation List: always visible on desktop; visible on mobile when no conversation is selected */}
        <div className={conversationId ? "hidden md:block h-full min-h-0" : "h-full min-h-0"}>
          <ConversationList
            conversations={conversations}
            isLoading={conversationsQuery.isLoading}
            isError={conversationsQuery.isError}
            errorMessage={
              conversationsQuery.error instanceof Error
                ? conversationsQuery.error.message
                : undefined
            }
            activeId={conversationId ?? null}
            isOffline={isOffline}
            startingDirect={directMutation.isPending}
            onRetry={() => conversationsQuery.refetch()}
            onSelect={(id) => navigate(`/chat/${id}`)}
            onStartDirect={() => directMutation.mutate()}
            onOpenCreateGroup={() => setCreateGroupOpen(true)}
          />
        </div>

        {/* Message View: visible on mobile when conversationId is set; always visible on desktop */}
        <div className={conversationId ? "h-full min-h-0" : "hidden md:flex h-full min-h-0"}>
          {conversationId ? (
            <MessageView
              conversation={activeConversation}
              conversationId={conversationId}
              isOffline={isOffline}
              onBack={() => navigate("/chat")}
              onOpenGroupManage={() => setManageGroupOpen(true)}
            />
          ) : (
            <div className="w-full h-full bg-white/75 rounded-2xl border border-ink/8 flex flex-col items-center justify-center p-8 text-center space-y-2">
              <div className="h-12 w-12 rounded-2xl bg-rose-soft text-plum flex items-center justify-center">
                <MessageCircle className="h-6 w-6" />
              </div>
              <h2 className="text-base font-semibold text-ink">Select a conversation</h2>
              <p className="text-xs text-ink-muted max-w-xs">
                Pick a thread on the left, message your partner, or start a new group chat.
              </p>
            </div>
          )}
        </div>
      </div>

      <GroupCreateDrawer
        open={createGroupOpen}
        onClose={() => setCreateGroupOpen(false)}
        onCreated={(conv) => navigate(`/chat/${conv.id}`)}
      />

      {activeConversation && activeConversation.type === "group" && (
        <GroupManageDrawer
          open={manageGroupOpen}
          conversation={activeConversation}
          onClose={() => setManageGroupOpen(false)}
          onLeftOrDeleted={() => navigate("/chat")}
        />
      )}
    </PageTransition>
  );
}
