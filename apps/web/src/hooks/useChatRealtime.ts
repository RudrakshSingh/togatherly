import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import type {
  ChatMessage,
  ConversationSummary,
  MessagePageResponse,
  MessageReadState,
} from "@togetherly/types";
import { isSupabaseConfigured, supabase } from "../lib/supabase";
import { useAuthStore } from "../stores/auth-store";
import {
  applySoftDeleteToMessages,
  reconcileRealtimeInsert,
} from "../features/chat/chat-cache";

interface RealtimeStatusState {
  isThreadConnected: boolean;
  isListConnected: boolean;
  setThreadConnected: (connected: boolean) => void;
  setListConnected: (connected: boolean) => void;
}

export const useChatRealtimeStatus = create<RealtimeStatusState>((set) => ({
  isThreadConnected: false,
  isListConnected: false,
  setThreadConnected: (isThreadConnected) => set({ isThreadConnected }),
  setListConnected: (isListConnected) => set({ isListConnected }),
}));

interface RawMessagePayload {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  reply_to_id: string | null;
  body: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

interface RawReadStatePayload {
  id: string;
  conversation_id: string;
  user_id: string;
  last_read_message_id: string | null;
  read_at: string;
}

function syncRealtimeAuth(accessToken: string | null) {
  if (!supabase || !accessToken) return;
  supabase.realtime.setAuth(accessToken);
}

function isPageVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState === "visible";
}

export function useChatRealtime(conversationId: string | null) {
  const queryClient = useQueryClient();
  const accessToken = useAuthStore((s) => s.accessToken);
  const currentUserId = useAuthStore((s) => s.user?.id);
  const workspaceId = useAuthStore((s) => s.activeSpaceId ?? s.workspace?.id);
  const setThreadConnected = useChatRealtimeStatus((s) => s.setThreadConnected);

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase || !conversationId || !accessToken) {
      setThreadConnected(false);
      return;
    }

    syncRealtimeAuth(accessToken);
    let wasDisconnected = false;

    const channel = supabase
      .channel(`chat-${conversationId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const row = payload.new as RawMessagePayload | undefined;
          if (!row?.id) return;

          const existingPage = queryClient.getQueryData<MessagePageResponse>([
            "messages",
            conversationId,
          ]);
          if (existingPage?.messages.some((m) => m.id === row.id)) {
            return;
          }

          const convDetail = queryClient.getQueryData<{
            conversation: ConversationSummary;
            readStates: MessageReadState[];
          }>(["conversation", conversationId]);
          const convList = workspaceId
            ? queryClient.getQueryData<{ conversations: ConversationSummary[] }>([
                "conversations",
                workspaceId,
              ])
            : undefined;
          const conv =
            convDetail?.conversation ??
            convList?.conversations.find((c) => c.id === conversationId);
          const senderMember = row.sender_id
            ? conv?.members.find((m) => m.userId === row.sender_id)
            : null;

          if (row.reply_to_id || (row.sender_id && !senderMember)) {
            queryClient.invalidateQueries({ queryKey: ["messages", conversationId] });
            if (workspaceId) {
              queryClient.invalidateQueries({ queryKey: ["conversations", workspaceId] });
            }
            return;
          }

          const hydrated: ChatMessage = {
            id: row.id,
            conversationId: row.conversation_id,
            senderId: row.sender_id,
            senderName: row.sender_id ? (senderMember?.displayName ?? "Former member") : "Former member",
            senderAvatarUrl: row.sender_id ? (senderMember?.avatarUrl ?? null) : null,
            replyToId: null,
            replyTo: null,
            body: row.deleted_at ? null : row.body,
            deletedAt: row.deleted_at,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
          };

          queryClient.setQueryData<MessagePageResponse>(["messages", conversationId], (prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              messages: reconcileRealtimeInsert(prev.messages, hydrated, currentUserId),
            };
          });

          const threadVisible = isPageVisible();
          if (workspaceId) {
            queryClient.setQueryData<{ conversations: ConversationSummary[] }>(
              ["conversations", workspaceId],
              (prev) => {
                if (!prev) return prev;
                return {
                  conversations: prev.conversations.map((c) =>
                    c.id === conversationId
                      ? {
                          ...c,
                          lastMessage: hydrated,
                          lastMessageAt: hydrated.createdAt,
                          // Do not increment unread badge when user is actively viewing this thread
                          unreadCount:
                            hydrated.senderId === currentUserId || threadVisible
                              ? 0
                              : c.unreadCount + 1,
                        }
                      : c
                  ),
                };
              }
            );
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const row = payload.new as RawMessagePayload | undefined;
          if (!row?.id) return;

          if (row.deleted_at) {
            queryClient.setQueryData<MessagePageResponse>(["messages", conversationId], (prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                messages: applySoftDeleteToMessages(
                  prev.messages,
                  row.id,
                  row.deleted_at!,
                  row.updated_at
                ),
              };
            });
          } else {
            queryClient.setQueryData<MessagePageResponse>(["messages", conversationId], (prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                messages: prev.messages.map((m) =>
                  m.id === row.id ? { ...m, body: row.body, updatedAt: row.updated_at } : m
                ),
              };
            });
          }

          if (workspaceId) {
            queryClient.setQueryData<{ conversations: ConversationSummary[] }>(
              ["conversations", workspaceId],
              (prev) => {
              if (!prev) return prev;
              return {
                conversations: prev.conversations.map((c) => {
                  if (c.id !== conversationId || !c.lastMessage) return c;
                  if (c.lastMessage.id !== row.id) return c;
                  return {
                    ...c,
                    lastMessage: {
                      ...c.lastMessage,
                      body: row.deleted_at ? null : row.body,
                      deletedAt: row.deleted_at,
                      updatedAt: row.updated_at,
                    },
                  };
                }),
              };
            }
          );
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "message_read_states",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const row = payload.new as RawReadStatePayload | undefined;
          if (!row?.id) return;

          const nextState: MessageReadState = {
            id: row.id,
            conversationId: row.conversation_id,
            userId: row.user_id,
            lastReadMessageId: row.last_read_message_id,
            readAt: row.read_at,
          };

          const upsertReadState = (list: MessageReadState[]) => {
            const idx = list.findIndex((rs) => rs.userId === nextState.userId);
            if (idx >= 0) {
              const copy = [...list];
              copy[idx] = nextState;
              return copy;
            }
            return [...list, nextState];
          };

          queryClient.setQueryData<MessagePageResponse>(["messages", conversationId], (prev) =>
            prev ? { ...prev, readStates: upsertReadState(prev.readStates) } : prev
          );
          queryClient.setQueryData<{
            conversation: ConversationSummary;
            readStates: MessageReadState[];
          }>(["conversation", conversationId], (prev) =>
            prev ? { ...prev, readStates: upsertReadState(prev.readStates) } : prev
          );
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "conversation_members",
          filter: `conversation_id=eq.${conversationId}`,
        },
        () => {
          if (workspaceId) {
            queryClient.invalidateQueries({ queryKey: ["conversations", workspaceId] });
          }
          queryClient.invalidateQueries({ queryKey: ["conversation", conversationId] });
        }
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setThreadConnected(true);
          if (wasDisconnected) {
            wasDisconnected = false;
            queryClient.invalidateQueries({ queryKey: ["messages", conversationId] });
            queryClient.invalidateQueries({ queryKey: ["conversation", conversationId] });
          }
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          wasDisconnected = true;
          setThreadConnected(false);
        }
      });

    return () => {
      setThreadConnected(false);
      supabase?.removeChannel(channel);
    };
  }, [conversationId, accessToken, currentUserId, workspaceId, queryClient, setThreadConnected]);
}

export function useConversationListRealtime(activeConversationId: string | null = null) {
  const queryClient = useQueryClient();
  const accessToken = useAuthStore((s) => s.accessToken);
  const workspaceId = useAuthStore((s) => s.workspace?.id ?? s.activeSpaceId);
  const setListConnected = useChatRealtimeStatus((s) => s.setListConnected);
  const activeConvRef = useRef(activeConversationId);
  activeConvRef.current = activeConversationId;

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase || !accessToken || !workspaceId) {
      setListConnected(false);
      return;
    }

    syncRealtimeAuth(accessToken);
    let wasDisconnected = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleListRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: ["conversations", workspaceId] });
      }, 200);
    };

    const channel = supabase
      .channel(`chat-list-${workspaceId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        (payload) => {
          const row = payload.new as { conversation_id?: string } | undefined;
          if (row?.conversation_id && row.conversation_id === activeConvRef.current && isPageVisible()) {
            return;
          }
          scheduleListRefresh();
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "conversations",
          filter: `workspace_id=eq.${workspaceId}`,
        },
        scheduleListRefresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "conversation_members" },
        scheduleListRefresh
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setListConnected(true);
          if (wasDisconnected) {
            wasDisconnected = false;
            queryClient.invalidateQueries({ queryKey: ["conversations", workspaceId] });
          }
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          wasDisconnected = true;
          setListConnected(false);
        }
      });

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      setListConnected(false);
      supabase?.removeChannel(channel);
    };
  }, [accessToken, workspaceId, queryClient, setListConnected]);
}
