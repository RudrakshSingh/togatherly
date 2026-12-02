import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { isSupabaseConfigured, supabase } from "../lib/supabase";
import { api } from "../services/api";
import { useAuthStore } from "../stores/auth-store";

export function useWorkspaceRealtime() {
  const workspaceId = useAuthStore((s) => s.activeSpaceId ?? s.workspace?.id);
  const accessToken = useAuthStore((s) => s.accessToken);
  const setWorkspaceState = useAuthStore((s) => s.setWorkspaceState);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase || !workspaceId || !accessToken) return;

    supabase.realtime.setAuth(accessToken);
    let wasDisconnected = false;

    const channel = supabase
      .channel(`ws-${workspaceId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "workspace_members",
          filter: `workspace_id=eq.${workspaceId}`,
        },
        () => {
          api
            .getCurrentWorkspace()
            .then((res) => setWorkspaceState(res.workspace, res.members))
            .catch(() => undefined);
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "tasks", filter: `workspace_id=eq.${workspaceId}` },
        () => {
          queryClient.invalidateQueries({ queryKey: ["tasks", workspaceId] });
          queryClient.invalidateQueries({ queryKey: ["analytics", workspaceId] });
          queryClient.invalidateQueries({ queryKey: ["calendar", workspaceId] });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "calendar_events",
          filter: `workspace_id=eq.${workspaceId}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: ["calendar", workspaceId] });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "memories",
          filter: `workspace_id=eq.${workspaceId}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: ["memories", workspaceId] });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "reminders",
          filter: `workspace_id=eq.${workspaceId}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: ["reminders", workspaceId] });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "activity_logs",
          filter: `workspace_id=eq.${workspaceId}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: ["activity", workspaceId] });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `workspace_id=eq.${workspaceId}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: ["notifications", workspaceId] });
        }
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          if (wasDisconnected) {
            wasDisconnected = false;
            queryClient.invalidateQueries({ queryKey: ["tasks", workspaceId] });
            queryClient.invalidateQueries({ queryKey: ["calendar", workspaceId] });
            queryClient.invalidateQueries({ queryKey: ["memories", workspaceId] });
            queryClient.invalidateQueries({ queryKey: ["reminders", workspaceId] });
            queryClient.invalidateQueries({ queryKey: ["activity", workspaceId] });
            queryClient.invalidateQueries({ queryKey: ["notifications", workspaceId] });
          }
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          wasDisconnected = true;
        }
      });

    return () => {
      supabase?.removeChannel(channel);
    };
  }, [workspaceId, accessToken, setWorkspaceState, queryClient]);
}
