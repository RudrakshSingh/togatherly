import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Users, KeyRound, PlusCircle, LogOut } from "lucide-react";
import {
  createWorkspaceSchema,
  joinWorkspaceSchema,
  type CreateWorkspaceInput,
  type JoinWorkspaceInput,
} from "@togetherly/types";
import { api, ApiClientError } from "../../services/api";
import { useAuthStore } from "../../stores/auth-store";
import { Button, Card, Input } from "../../components/ui/Primitives";
import { useToastStore } from "../../components/ui/ToastProvider";
import { PageTransition } from "../../components/ui/MotionPrimitives";

export function OnboardingPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, setWorkspaceState, clearSession } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const [mode, setMode] = useState<"choose" | "create" | "join">("choose");
  const [serverError, setServerError] = useState<string | null>(null);

  const createForm = useForm<CreateWorkspaceInput>({
    resolver: zodResolver(createWorkspaceSchema),
    defaultValues: { name: "Our Space" },
  });

  const joinForm = useForm<JoinWorkspaceInput>({
    resolver: zodResolver(joinWorkspaceSchema),
  });

  const handleCreate = async (values: CreateWorkspaceInput) => {
    setServerError(null);
    try {
      const res = await api.createWorkspace(values.name);
      setWorkspaceState(res.workspace, res.members);
      pushToast("success", `Workspace "${res.workspace.name}" is ready`);
      navigate("/", { replace: true });
    } catch (err) {
      setServerError(err instanceof ApiClientError ? err.message : "Could not create workspace");
    }
  };

  const handleJoin = async (values: JoinWorkspaceInput) => {
    setServerError(null);
    try {
      const res = await api.joinWorkspace(values.code);
      setWorkspaceState(res.workspace, res.members);
      pushToast("success", `Joined "${res.workspace.name}"`);
      navigate("/", { replace: true });
    } catch (err) {
      setServerError(err instanceof ApiClientError ? err.message : "Could not join workspace");
    }
  };

  const handleLogout = async () => {
    await api.logout().catch(() => undefined);
    queryClient.clear();
    clearSession();
    navigate("/login", { replace: true });
  };

  return (
    <div className="min-h-[100dvh] bg-ivory flex flex-col items-center justify-center px-4 py-8 safe-pt safe-pb">
      <PageTransition>
        <div className="w-full max-w-md space-y-6">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-ink-muted">
            Signed in as <strong className="text-ink">{user?.displayName}</strong>
          </span>
          <Button variant="ghost" size="sm" onClick={handleLogout}>
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </Button>
        </div>

        <div className="space-y-1.5 text-center">
          <div className="mx-auto h-12 w-12 rounded-2xl bg-rose-soft text-plum flex items-center justify-center">
            <Users className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-semibold text-ink">Set up your space for two</h1>
          <p className="text-sm text-ink-muted">
            Create a new shared workspace or enter a 6-digit invite code from your partner.
          </p>
        </div>

        {mode === "choose" && (
          <div className="grid gap-3">
            <Card className="p-5 hover:border-plum/30 transition-colors">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-ink">Create a shared workspace</h2>
                  <p className="text-xs text-ink-muted leading-relaxed">
                    Start fresh and generate a single-use 6-digit invite code valid for 24 hours.
                  </p>
                </div>
                <PlusCircle className="h-5 w-5 text-plum shrink-0" />
              </div>
              <Button className="w-full mt-4" onClick={() => setMode("create")}>
                Create workspace
              </Button>
            </Card>

            <Card className="p-5 hover:border-plum/30 transition-colors">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-ink">Join with invite code</h2>
                  <p className="text-xs text-ink-muted leading-relaxed">
                    Enter the 6-digit code your partner shared with you.
                  </p>
                </div>
                <KeyRound className="h-5 w-5 text-sage-dark shrink-0" />
              </div>
              <Button variant="secondary" className="w-full mt-4" onClick={() => setMode("join")}>
                Enter 6-digit code
              </Button>
            </Card>
          </div>
        )}

        {mode === "create" && (
          <Card className="p-5 space-y-4">
            <h2 className="text-base font-semibold text-ink">Name your shared space</h2>
            {serverError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
                {serverError}
              </div>
            )}
            <form onSubmit={createForm.handleSubmit(handleCreate)} className="space-y-4">
              <Input
                label="Workspace name"
                placeholder="e.g. Sunday & Coffee, Home Base"
                error={createForm.formState.errors.name?.message}
                {...createForm.register("name")}
              />
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="flex-1"
                  onClick={() => {
                    setServerError(null);
                    setMode("choose");
                  }}
                >
                  Back
                </Button>
                <Button
                  type="submit"
                  className="flex-1"
                  loading={createForm.formState.isSubmitting}
                >
                  Create
                </Button>
              </div>
            </form>
          </Card>
        )}

        {mode === "join" && (
          <Card className="p-5 space-y-4">
            <h2 className="text-base font-semibold text-ink">Join partner workspace</h2>
            {serverError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
                {serverError}
              </div>
            )}
            <form onSubmit={joinForm.handleSubmit(handleJoin)} className="space-y-4">
              <Input
                label="6-digit invitation code"
                inputMode="numeric"
                maxLength={6}
                placeholder="123456"
                className="text-center tracking-[0.35em] font-semibold text-base"
                error={joinForm.formState.errors.code?.message}
                {...joinForm.register("code")}
              />
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="flex-1"
                  onClick={() => {
                    setServerError(null);
                    setMode("choose");
                  }}
                >
                  Back
                </Button>
                <Button
                  type="submit"
                  className="flex-1"
                  loading={joinForm.formState.isSubmitting}
                >
                  Join space
                </Button>
              </div>
            </form>
          </Card>
        )}
        </div>
      </PageTransition>
    </div>
  );
}
