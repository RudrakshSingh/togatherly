import React, { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  Home,
  CheckSquare,
  CalendarDays,
  MessageCircle,
  Images,
  Bell,
  Plus,
  Activity,
  Settings,
  WifiOff,
} from "lucide-react";
import { APP_NAME, WORKSPACE_LIMITS } from "@togetherly/config";
import { SpaceSwitcher } from "./SpaceSwitcher";
import { api } from "../../services/api";
import { useAuthStore } from "../../stores/auth-store";
import { useWorkspaceRealtime } from "../../hooks/useWorkspaceRealtime";
import { useChatRealtimeStatus } from "../../hooks/useChatRealtime";
import { Avatar, Badge, Button, Skeleton } from "../ui/Primitives";
import { cn } from "../ui/Primitives";

const NAV_ITEMS = [
  { to: "/", label: "Home", icon: Home, end: true },
  { to: "/tasks", label: "Tasks", icon: CheckSquare, end: false },
  { to: "/calendar", label: "Calendar", icon: CalendarDays, end: false },
  { to: "/chat", label: "Chat", icon: MessageCircle, end: false },
  { to: "/memories", label: "Memories", icon: Images, end: false },
  { to: "/notifications", label: "Alerts", icon: Bell, end: false },
] as const;

export function AppShell() {
  const navigate = useNavigate();
  const { workspace, members } = useAuthStore();
  useWorkspaceRealtime();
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

  const activityQuery = useQuery({
    queryKey: ["activity", workspace?.id, 1],
    queryFn: () => api.listActivity(1, 8),
    enabled: Boolean(workspace?.id),
    staleTime: 25_000,
    refetchInterval: 60_000,
  });

  const notificationsQuery = useQuery({
    queryKey: ["notifications", workspace?.id, 1],
    queryFn: () => api.listNotifications(1, 20),
    enabled: Boolean(workspace?.id),
    staleTime: 25_000,
    refetchInterval: 60_000,
  });

  const isChatListConnected = useChatRealtimeStatus((s) => s.isListConnected);

  const conversationsQuery = useQuery({
    queryKey: ["conversations", workspace?.id],
    queryFn: () => api.listConversations(),
    enabled: Boolean(workspace?.id),
    staleTime: 20_000,
    refetchInterval: isChatListConnected ? false : 30_000,
  });

  const unreadCount = (notificationsQuery.data?.data ?? []).filter((n) => !n.isRead).length;
  const chatUnreadCount = (conversationsQuery.data?.conversations ?? []).reduce(
    (sum, c) => sum + c.unreadCount,
    0
  );

  return (
    <div className="min-h-[100dvh] bg-ivory text-ink flex flex-col md:flex-row overflow-x-hidden">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 bg-white/95 backdrop-blur-md border-r border-ink/[0.08] px-4 py-6 justify-between z-20">
        <div className="space-y-6">
          <div className="px-2 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-lg font-semibold tracking-tight text-ink">{APP_NAME}</span>
              <Badge tone="rose">
                {members.length}/{WORKSPACE_LIMITS.MAX_MEMBERS}
              </Badge>
            </div>
            <SpaceSwitcher />
          </div>

          <Button className="w-full" onClick={() => navigate("/tasks?new=1")}>
            <Plus className="h-4 w-4" />
            New task
          </Button>

          <nav aria-label="Primary navigation" className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    cn(
                      "relative flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
                      isActive
                        ? "text-ink"
                        : "text-ink-muted hover:text-ink hover:bg-ivory"
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && (
                        <motion.span
                          layoutId="desktop-nav-pill"
                          transition={{ type: "spring", stiffness: 380, damping: 32 }}
                          className="absolute inset-0 rounded-xl bg-rose-soft/80 border border-rose-muted/20"
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative z-10 flex items-center gap-3">
                        <Icon className={cn("h-4 w-4", isActive && "text-plum")} />
                        {item.label}
                      </span>
                      <AnimatePresence>
                        {item.to === "/notifications" && unreadCount > 0 && (
                          <motion.span
                            key={`notif-${unreadCount}`}
                            initial={{ scale: 0.7, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.7, opacity: 0 }}
                            className="relative z-10 rounded-full bg-rose-muted text-white text-[10px] font-semibold px-1.5 py-0.5 min-w-[18px] text-center"
                          >
                            {unreadCount}
                          </motion.span>
                        )}
                        {item.to === "/chat" && chatUnreadCount > 0 && (
                          <motion.span
                            key={`chat-${chatUnreadCount}`}
                            initial={{ scale: 0.7, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.7, opacity: 0 }}
                            className="relative z-10 rounded-full bg-plum text-white text-[10px] font-semibold px-1.5 py-0.5 min-w-[18px] text-center"
                          >
                            {chatUnreadCount > 99 ? "99+" : chatUnreadCount}
                          </motion.span>
                        )}
                      </AnimatePresence>
                    </>
                  )}
                </NavLink>
              );
            })}
            <NavLink
              to="/together"
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors",
                  isActive
                    ? "bg-plum text-white"
                    : "text-ink-muted hover:bg-ivory hover:text-ink"
                )
              }
            >
              <Settings className="h-4 w-4 shrink-0" />
              <span>Settings</span>
            </NavLink>
          </nav>
        </div>

        {/* Partner avatars */}
        <div className="rounded-2xl bg-ivory p-3 border border-ink/[0.08] space-y-2.5">
          <p className="text-[11px] font-medium text-ink-muted uppercase tracking-wider">Members</p>
          <div className="space-y-2">
            {members.map((m) => (
              <div key={m.userId} className="flex items-center gap-2.5">
                <Avatar name={m.profile.displayName} url={m.profile.avatarUrl} size="sm" />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-ink truncate">{m.profile.displayName}</p>
                  <p className="text-[10px] text-ink-muted capitalize">{m.role}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 md:pl-64 xl:pr-80 pb-24 md:pb-10">
        <header className="md:hidden sticky top-0 z-20 bg-ivory/90 backdrop-blur-md border-b border-ink/[0.08] safe-pt px-4 py-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1 flex items-center gap-2">
            <span className="text-base font-semibold tracking-tight text-ink shrink-0">{APP_NAME}</span>
            <div className="min-w-0 flex-1 max-w-[11rem]">
              <SpaceSwitcher compact />
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="hidden xs:flex sm:flex -space-x-2">
              {members.slice(0, 3).map((m) => (
                <Avatar key={m.userId} name={m.profile.displayName} url={m.profile.avatarUrl} size="sm" />
              ))}
            </div>
            <NavLink
              to="/together"
              aria-label="Workspace and account settings"
              title="Settings"
              className={({ isActive }) =>
                cn(
                  "flex h-10 w-10 items-center justify-center rounded-full border border-ink/10 transition-colors",
                  isActive ? "bg-plum text-white" : "bg-white text-ink-muted hover:text-ink"
                )
              }
            >
              <Settings className="h-4 w-4" />
            </NavLink>
          </div>
        </header>

        <main className="max-w-4xl mx-auto px-3.5 sm:px-6 py-4 sm:py-7">
          {isOffline && (
            <div
              role="status"
              className="mb-4 rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2 text-xs text-amber-900 flex items-center gap-2"
            >
              <WifiOff className="h-3.5 w-3.5 shrink-0" />
              <span>You are offline. Viewing cached shell; changes require an internet connection.</span>
            </div>
          )}
          <Outlet />
        </main>
      </div>

      {/* Desktop Right-Side Activity Panel */}
      <aside className="hidden xl:flex xl:w-80 xl:flex-col xl:fixed xl:right-0 xl:inset-y-0 bg-white/90 backdrop-blur-md border-l border-ink/[0.08] px-5 py-6 overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-plum" />
            <h2 className="text-sm font-semibold text-ink">Shared Activity</h2>
          </div>
          <NavLink to="/together" className="text-xs text-plum hover:underline">
            View all
          </NavLink>
        </div>

        <div className="space-y-3">
          {activityQuery.isLoading ? (
            <>
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </>
          ) : (activityQuery.data?.data.length ?? 0) === 0 ? (
            <p className="text-xs text-ink-muted py-4">Activity appears here as you plan together.</p>
          ) : (
            activityQuery.data?.data.map((act) => (
              <div key={act.id} className="rounded-xl bg-ivory/90 border border-ink/[0.07] p-3 space-y-1">
                <p className="text-xs text-ink leading-relaxed">
                  <span className="font-semibold">{act.actorName || "Former member"}</span> · {act.summary}
                </p>
                <p className="text-[10px] text-ink-muted">
                  {new Date(act.createdAt).toLocaleString([], {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Mobile Floating Action Button (Create Task) */}
      <motion.button
        type="button"
        whileHover={{ scale: 1.04 }}
        whileTap={{ scale: 0.94 }}
        onClick={() => navigate("/tasks?new=1")}
        aria-label="Create task"
        className="md:hidden fixed right-4 bottom-20 z-30 h-14 w-14 rounded-full bg-rose-muted text-white shadow-card flex items-center justify-center"
      >
        <Plus className="h-6 w-6" />
      </motion.button>

      {/* Mobile Bottom Navigation (iPhone-first 320px–430px) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-ink/[0.08] safe-pb"
      >
        <div className="grid grid-cols-6 h-14 max-w-md mx-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    "relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors",
                    isActive ? "text-plum-dark" : "text-ink-muted"
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <motion.span
                        layoutId="mobile-nav-tab"
                        transition={{ type: "spring", stiffness: 420, damping: 32 }}
                        className="absolute top-0.5 h-0.5 w-8 rounded-full bg-rose-muted"
                        aria-hidden="true"
                      />
                    )}
                    <div className="relative">
                      <Icon className="h-5 w-5" />
                      {item.to === "/notifications" && unreadCount > 0 && (
                        <motion.span
                          initial={{ scale: 0.5 }}
                          animate={{ scale: 1 }}
                          className="absolute -top-1 -right-1.5 h-2.5 w-2.5 rounded-full bg-rose-muted ring-2 ring-white"
                        />
                      )}
                      {item.to === "/chat" && chatUnreadCount > 0 && (
                        <motion.span
                          initial={{ scale: 0.5 }}
                          animate={{ scale: 1 }}
                          className="absolute -top-1 -right-1.5 h-2.5 w-2.5 rounded-full bg-plum ring-2 ring-white"
                        />
                      )}
                    </div>
                    <span className="truncate max-w-full px-0.5">{item.label}</span>
                  </>
                )}
              </NavLink>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
