import { Suspense, lazy, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Copy,
  Check,
  KeyRound,
  LogOut,
  Users,
  Activity,
  Download,
  BarChart3,
  UserCog,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { updateProfileSchema, type UpdateProfileInput } from "@togetherly/types";
import { api, ApiClientError } from "../../services/api";
import { useAuthStore } from "../../stores/auth-store";
import { usePwaInstall } from "../../hooks/usePwaInstall";
import {
  Avatar,
  Badge,
  Button,
  Card,
  Input,
  Skeleton,
} from "../../components/ui/Primitives";
import { useToastStore } from "../../components/ui/ToastProvider";
import { PageTransition } from "../../components/ui/MotionPrimitives";
import { DeleteAccountModal } from "./DeleteAccountModal";

const AnalyticsCharts = lazy(() =>
  import("../analytics/AnalyticsCharts").then((m) => ({ default: m.AnalyticsCharts }))
);

export function TogetherPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, workspace, members, setUser, clearSession } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const { canInstall, install } = usePwaInstall();

  const [inviteInfo, setInviteInfo] = useState<{ code: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false);

  const analyticsQuery = useQuery({
    queryKey: ["analytics", workspace?.id],
    queryFn: () => api.getWeeklyAnalytics(),
    enabled: Boolean(workspace?.id),
  });

  const activityQuery = useQuery({
    queryKey: ["activity", workspace?.id, "full"],
    queryFn: () => api.listActivity(1, 25),
    enabled: Boolean(workspace?.id),
  });

  const inviteMutation = useMutation({
    mutationFn: () => api.generateInviteCode(),
    onSuccess: (res) => {
      setInviteInfo(res);
      pushToast("success", "6-digit invite code generated (valid 24 hours)");
    },
    onError: (err) => {
      pushToast("error", err instanceof ApiClientError ? err.message : "Could not generate code");
    },
  });

  const profileForm = useForm<UpdateProfileInput>({
    resolver: zodResolver(updateProfileSchema),
    values: {
      displayName: user?.displayName ?? "",
      avatarUrl: user?.avatarUrl ?? "",
    },
  });

  const profileMutation = useMutation({
    mutationFn: (values: UpdateProfileInput) =>
      api.updateProfile({
        displayName: values.displayName,
        avatarUrl: values.avatarUrl?.trim() ? values.avatarUrl.trim() : null,
      }),
    onSuccess: (res) => {
      setUser(res.user);
      pushToast("success", "Profile updated");
    },
    onError: (err) => {
      pushToast("error", err instanceof ApiClientError ? err.message : "Could not update profile");
    },
  });

  const handleCopyCode = async () => {
    if (!inviteInfo) return;
    await navigator.clipboard.writeText(inviteInfo.code);
    setCopied(true);
    pushToast("success", "Invite code copied");
    setTimeout(() => setCopied(false), 2000);
  };

  const handleLogout = async () => {
    await api.logout().catch(() => undefined);
    clearSession();
    navigate("/login", { replace: true });
  };

  return (
    <PageTransition>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink">Together</h1>
            <p className="text-xs text-ink-muted">
              {workspace?.name} · Shared workspace, insights & profile settings
            </p>
          </div>
        <div className="flex items-center gap-2">
          {canInstall && (
            <Button variant="soft" size="sm" onClick={install}>
              <Download className="h-3.5 w-3.5" />
              Install App
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={handleLogout}>
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </Button>
        </div>
      </div>

      {/* Workspace Members & 6-Digit Invite Code */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-plum" />
            <h2 className="text-sm font-semibold text-ink">Workspace members ({members.length}/2)</h2>
          </div>
          <Badge tone={members.length === 2 ? "sage" : "rose"}>
            {members.length === 2 ? "Paired" : "Waiting for partner"}
          </Badge>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          {members.map((m) => (
            <div
              key={m.userId}
              className="rounded-xl bg-cream/80 border border-plum/10 p-3 flex items-center gap-3"
            >
              <Avatar name={m.profile.displayName} url={m.profile.avatarUrl} size="md" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink truncate">
                  {m.profile.displayName} {m.userId === user?.id ? "(You)" : ""}
                </p>
                <p className="text-xs text-ink-muted truncate">{m.profile.email}</p>
              </div>
            </div>
          ))}
        </div>

        {members.length < 2 && (
          <div className="rounded-2xl bg-rose-soft/55 border border-plum/15 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-ink">Invite your partner</p>
                <p className="text-xs text-ink-muted">
                  Codes are single-use, hashed in PostgreSQL, and expire after 24 hours.
                </p>
              </div>
              <Button
                size="sm"
                loading={inviteMutation.isPending}
                onClick={() => inviteMutation.mutate()}
              >
                <KeyRound className="h-3.5 w-3.5" />
                {inviteInfo ? "Regenerate code" : "Generate code"}
              </Button>
            </div>

            {inviteInfo && (
              <div className="rounded-xl bg-white border border-plum/20 p-3 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs text-ink-muted">Share this 6-digit code:</p>
                  <p className="text-2xl font-bold tracking-[0.28em] text-plum">
                    {inviteInfo.code}
                  </p>
                  <p className="text-[11px] text-ink-muted">
                    Expires {new Date(inviteInfo.expiresAt).toLocaleString()}
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={handleCopyCode}>
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Analytics Section */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-plum" />
          <h2 className="text-base font-semibold text-ink">Shared analytics</h2>
        </div>
        {analyticsQuery.isError ? (
          <Card className="p-4 text-xs text-rose-700 flex items-center justify-between">
            <span>Could not load analytics.</span>
            <Button variant="secondary" size="sm" onClick={() => analyticsQuery.refetch()}>
              Retry
            </Button>
          </Card>
        ) : (
          <Suspense fallback={<Skeleton className="h-64 w-full" />}>
            <AnalyticsCharts data={analyticsQuery.data} loading={analyticsQuery.isLoading} />
          </Suspense>
        )}
      </section>

      {/* Profile & Settings */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2">
          <UserCog className="h-4 w-4 text-plum" />
          <h2 className="text-sm font-semibold text-ink">Your profile & settings</h2>
        </div>

        <form
          onSubmit={profileForm.handleSubmit((v) => profileMutation.mutate(v))}
          className="grid sm:grid-cols-2 gap-3"
        >
          <Input
            label="Display name"
            error={profileForm.formState.errors.displayName?.message}
            {...profileForm.register("displayName")}
          />
          <Input
            label="Avatar URL (optional)"
            placeholder="https://..."
            error={profileForm.formState.errors.avatarUrl?.message}
            {...profileForm.register("avatarUrl")}
          />
          <div className="sm:col-span-2 flex justify-end">
            <Button type="submit" size="sm" loading={profileMutation.isPending}>
              Save profile
            </Button>
          </div>
        </form>
      </Card>

      {/* Activity Feed History */}
      <Card className="p-4 sm:p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-plum" />
          <h2 className="text-sm font-semibold text-ink">Activity history</h2>
        </div>
        {activityQuery.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : (activityQuery.data?.data.length ?? 0) === 0 ? (
          <p className="text-xs text-ink-muted">No recorded activity yet.</p>
        ) : (
          <div className="space-y-2">
            {activityQuery.data?.data.map((act) => (
              <div
                key={act.id}
                className="rounded-xl bg-cream/70 border border-plum/10 px-3 py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <span className="text-ink">
                  <strong>{act.actorName || "Former member"}</strong> · {act.summary}
                </span>
                <span className="text-[10px] text-ink-muted shrink-0">
                  {new Date(act.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Danger Zone / Account Deletion */}
      <Card className="p-4 sm:p-5 border-rose-200 bg-rose-50/35 space-y-3">
        <div className="flex items-center gap-2 text-rose-700">
          <ShieldAlert className="h-4 w-4" />
          <h2 className="text-sm font-semibold">Danger zone</h2>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-ink">Delete account</p>
            <p className="text-xs text-ink-muted">
              Permanently delete your account, profile, and personal data. Shared workspace data
              is preserved for your partner if they remain.
            </p>
          </div>
          <Button
            type="button"
            variant="danger"
            size="sm"
            className="shrink-0 self-start sm:self-center"
            onClick={() => setDeleteAccountOpen(true)}
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Delete account</span>
          </Button>
        </div>
      </Card>
      </div>

      <DeleteAccountModal
        open={deleteAccountOpen}
        onClose={() => setDeleteAccountOpen(false)}
        onDeleted={() => {
          setDeleteAccountOpen(false);
          queryClient.clear();
          clearSession();
          navigate("/login", { replace: true });
        }}
      />
    </PageTransition>
  );
}
