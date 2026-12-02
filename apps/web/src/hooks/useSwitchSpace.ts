import { useCallback, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError } from "../services/api";
import { useAuthStore } from "../stores/auth-store";
import { useToastStore } from "../components/ui/ToastProvider";

const SPACE_SCOPED_QUERY_PREFIXES = [
  "conversations",
  "conversation",
  "messages",
  "memories",
  "memory",
  "signed-media-urls",
  "tasks",
  "task",
  "calendar",
  "notifications",
  "activity",
  "analytics",
  "reminders",
] as const;

export function clearSpaceScopedCaches(queryClient: ReturnType<typeof useQueryClient>) {
  for (const key of SPACE_SCOPED_QUERY_PREFIXES) {
    queryClient.removeQueries({ queryKey: [key] });
  }
}

export function useSwitchSpace() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const pushToast = useToastStore((s) => s.push);
  const { activeSpaceId, setActiveSpaceId, setWorkspaceState, setSpaces } = useAuthStore();
  const [switching, setSwitching] = useState(false);

  const switchSpace = useCallback(
    async (targetSpaceId: string) => {
      if (switching || targetSpaceId === activeSpaceId) return;
      setSwitching(true);

      try {
        await queryClient.cancelQueries();
        clearSpaceScopedCaches(queryClient);
        setActiveSpaceId(targetSpaceId);

        const [currentRes, spacesRes] = await Promise.all([
          api.getCurrentWorkspace(),
          api.listSpaces(),
        ]);
        setWorkspaceState(currentRes.workspace, currentRes.members, spacesRes.spaces);

        if (
          location.pathname.startsWith("/chat/") ||
          location.pathname.startsWith("/memories/") ||
          location.pathname.startsWith("/tasks/")
        ) {
          const baseRoute = "/" + location.pathname.split("/")[1];
          navigate(baseRoute, { replace: true });
        }
      } catch (err) {
        // If space was deleted or user was removed, fall back gracefully to another space
        try {
          setActiveSpaceId(null);
          const spacesRes = await api.listSpaces();
          setSpaces(spacesRes.spaces);
          const next = spacesRes.spaces[0];
          if (next) {
            setActiveSpaceId(next.workspace.id);
            const fallback = await api.getCurrentWorkspace();
            setWorkspaceState(fallback.workspace, fallback.members, spacesRes.spaces);
            pushToast("error", "That space is no longer available. Switched to another space.");
            navigate("/", { replace: true });
          } else {
            setWorkspaceState(null, [], []);
            navigate("/onboarding", { replace: true });
          }
        } catch {
          const msg = err instanceof ApiClientError ? err.message : "Could not switch space";
          pushToast("error", msg);
        }
      } finally {
        setSwitching(false);
      }
    },
    [
      switching,
      activeSpaceId,
      queryClient,
      setActiveSpaceId,
      setWorkspaceState,
      setSpaces,
      location.pathname,
      navigate,
      pushToast,
    ]
  );

  const refreshSpaces = useCallback(async () => {
    try {
      const [currentRes, spacesRes] = await Promise.all([
        api.getCurrentWorkspace(),
        api.listSpaces(),
      ]);
      setWorkspaceState(currentRes.workspace, currentRes.members, spacesRes.spaces);
    } catch {
      // ignore background refresh error
    }
  }, [setWorkspaceState]);

  return { switchSpace, refreshSpaces, switching };
}
