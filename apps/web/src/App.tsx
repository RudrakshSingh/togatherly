import React, { Suspense, lazy, useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { MotionConfig } from "framer-motion";
import { useAuthStore } from "./stores/auth-store";
import { api } from "./services/api";
import { ToastContainer } from "./components/ui/ToastProvider";
import { Skeleton } from "./components/ui/Primitives";
import { AppShell } from "./components/layout/AppShell";

const LoginPage = lazy(() =>
  import("./features/auth/AuthPages").then((m) => ({ default: m.LoginPage }))
);
const RegisterPage = lazy(() =>
  import("./features/auth/AuthPages").then((m) => ({ default: m.RegisterPage }))
);
const ForgotPasswordPage = lazy(() =>
  import("./features/auth/AuthPages").then((m) => ({ default: m.ForgotPasswordPage }))
);
const OnboardingPage = lazy(() =>
  import("./features/workspace/OnboardingPage").then((m) => ({ default: m.OnboardingPage }))
);
const DashboardPage = lazy(() =>
  import("./features/dashboard/DashboardPage").then((m) => ({ default: m.DashboardPage }))
);
const TasksPage = lazy(() =>
  import("./features/tasks/TasksPage").then((m) => ({ default: m.TasksPage }))
);
const TaskDetailPage = lazy(() =>
  import("./features/tasks/TaskDetailPage").then((m) => ({ default: m.TaskDetailPage }))
);
const CalendarPage = lazy(() =>
  import("./features/calendar/CalendarPage").then((m) => ({ default: m.CalendarPage }))
);
const NotificationsPage = lazy(() =>
  import("./features/notifications/NotificationsPage").then((m) => ({
    default: m.NotificationsPage,
  }))
);
const TogetherPage = lazy(() =>
  import("./features/workspace/TogetherPage").then((m) => ({ default: m.TogetherPage }))
);
const ChatPage = lazy(() =>
  import("./features/chat/ChatPage").then((m) => ({ default: m.ChatPage }))
);
const MemoriesPage = lazy(() =>
  import("./features/memories/MemoriesPage").then((m) => ({ default: m.MemoriesPage }))
);
const MemoryDetailPage = lazy(() =>
  import("./features/memories/MemoryDetailPage").then((m) => ({ default: m.MemoryDetailPage }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      retry: 1,
    },
  },
});

function RouteFallback() {
  return (
    <div className="min-h-[40vh] flex flex-col gap-3 p-4 max-w-4xl mx-auto">
      <Skeleton className="h-8 w-44" />
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-32 w-full" />
    </div>
  );
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { accessToken, hydrated } = useAuthStore();
  if (!hydrated) return <RouteFallback />;
  if (!accessToken) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function RequireWorkspace({ children }: { children: React.ReactNode }) {
  const { workspace, hydrated } = useAuthStore();
  if (!hydrated) return <RouteFallback />;
  if (!workspace) return <Navigate to="/onboarding" replace />;
  return <>{children}</>;
}

function SessionSync() {
  const { accessToken, activeSpaceId, setSession, setActiveSpaceId, clearSession } = useAuthStore();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!accessToken) return;
    let active = true;
    api
      .me()
      .then((res) => {
        if (!active) return;
        setSession({
          user: res.user,
          accessToken,
          workspace: res.workspace,
          members: res.members,
          spaces: res.spaces ?? [],
        });
      })
      .catch((err) => {
        if (!active) return;
        if (err && typeof err === "object" && "status" in err && (err as { status: number }).status === 403 && activeSpaceId) {
          // Active space no longer accessible -> fall back to default accessible space
          setActiveSpaceId(null);
          return;
        }
        queryClient.clear();
        clearSession();
      });
    return () => {
      active = false;
    };
  }, [accessToken, activeSpaceId, setSession, setActiveSpaceId, clearSession, queryClient]);
  return null;
}

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <SessionSync />
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route
                path="/onboarding"
                element={
                  <RequireAuth>
                    <OnboardingPage />
                  </RequireAuth>
                }
              />
              <Route
                element={
                  <RequireAuth>
                    <RequireWorkspace>
                      <AppShell />
                    </RequireWorkspace>
                  </RequireAuth>
                }
              >
                <Route path="/" element={<DashboardPage />} />
                <Route path="/tasks" element={<TasksPage />} />
                <Route path="/tasks/:id" element={<TaskDetailPage />} />
                <Route path="/calendar" element={<CalendarPage />} />
                <Route path="/notifications" element={<NotificationsPage />} />
                <Route path="/together" element={<TogetherPage />} />
                <Route path="/chat" element={<ChatPage />} />
                <Route path="/chat/:conversationId" element={<ChatPage />} />
                <Route path="/memories" element={<MemoriesPage />} />
                <Route path="/memories/:memoryId" element={<MemoryDetailPage />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
          <ToastContainer />
        </BrowserRouter>
      </QueryClientProvider>
    </MotionConfig>
  );
}
export default App;
