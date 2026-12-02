import React, { useEffect, useState } from "react";
import { Check, ChevronDown, KeyRound, Plus, Sparkles, Users, X } from "lucide-react";
import { SPACE_THEMES, WORKSPACE_LIMITS, type SpaceTheme } from "@togetherly/config";
import { api, ApiClientError } from "../../services/api";
import { useAuthStore } from "../../stores/auth-store";
import { useSwitchSpace } from "../../hooks/useSwitchSpace";
import { useToastStore } from "../ui/ToastProvider";
import { Button, Input, cn } from "../ui/Primitives";

const THEME_DOT_CLASS: Record<string, string> = {
  blush: "bg-rose-400",
  sage: "bg-emerald-500",
  lavender: "bg-violet-400",
  ivory: "bg-amber-300",
  plum: "bg-plum",
};

interface SpaceSwitcherProps {
  compact?: boolean;
}

export function SpaceSwitcher({ compact = false }: SpaceSwitcherProps) {
  const { workspace, members, spaces, setWorkspaceState } = useAuthStore();
  const { switchSpace, refreshSpaces, switching } = useSwitchSpace();
  const pushToast = useToastStore((s) => s.push);

  const [open, setOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"create" | "join" | null>(null);

  // Create form
  const [spaceName, setSpaceName] = useState("");
  const [spaceDescription, setSpaceDescription] = useState("");
  const [spaceTheme, setSpaceTheme] = useState<SpaceTheme>("blush");
  const [submitting, setSubmitting] = useState(false);

  // Join form
  const [inviteCode, setInviteCode] = useState("");

  useEffect(() => {
    if (open) {
      void refreshSpaces();
    }
  }, [open, refreshSpaces]);

  const activeTheme = workspace?.theme ?? "blush";
  const dotClass = THEME_DOT_CLASS[activeTheme] ?? THEME_DOT_CLASS.blush;

  const handleCreateSpace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!spaceName.trim() || submitting) return;
    setSubmitting(true);
    try {
      const created = await api.createWorkspace({
        name: spaceName.trim(),
        description: spaceDescription.trim() || null,
        theme: spaceTheme,
      });
      setWorkspaceState(created.workspace, created.members);
      await switchSpace(created.workspace.id);
      setSpaceName("");
      setSpaceDescription("");
      setModalMode(null);
      setOpen(false);
      pushToast("success", `Created "${created.workspace.name}".`);
    } catch (err) {
      pushToast("error", err instanceof ApiClientError ? err.message : "Could not create space");
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinSpace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(inviteCode.trim()) || submitting) return;
    setSubmitting(true);
    try {
      const joined = await api.joinWorkspace(inviteCode.trim());
      setWorkspaceState(joined.workspace, joined.members);
      await switchSpace(joined.workspace.id);
      setInviteCode("");
      setModalMode(null);
      setOpen(false);
      pushToast("success", `Joined "${joined.workspace.name}".`);
    } catch (err) {
      pushToast("error", err instanceof ApiClientError ? err.message : "Could not join space");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={switching}
        aria-expanded={open}
        aria-label="Switch space"
        className={cn(
          "flex w-full items-center justify-between gap-2 rounded-xl border border-ink/10 bg-ivory/80 text-left transition hover:border-ink/20 hover:bg-ivory",
          compact ? "px-2.5 py-1.5" : "px-3 py-2"
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", dotClass)} />
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-ink">
              {workspace?.name ?? "Select space"}
            </p>
            {!compact && (
              <p className="text-[10px] text-ink-muted">
                {members.length}/{WORKSPACE_LIMITS.MAX_MEMBERS} members
              </p>
            )}
          </div>
        </div>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform",
            open && "rotate-180"
          )}
        />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute left-0 right-0 z-40 mt-1.5 min-w-[240px] rounded-2xl border border-ink/10 bg-white p-2 shadow-xl space-y-1.5">
            <p className="px-2 pt-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Your spaces ({spaces.length})
            </p>
            <div className="max-h-56 overflow-y-auto space-y-1">
              {spaces.map((item) => {
                const isActive = item.workspace.id === workspace?.id;
                const itemDot = THEME_DOT_CLASS[item.workspace.theme ?? "blush"] ?? dotClass;
                return (
                  <button
                    key={item.workspace.id}
                    type="button"
                    disabled={switching}
                    onClick={() => {
                      setOpen(false);
                      void switchSpace(item.workspace.id);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition",
                      isActive
                        ? "bg-plum text-white"
                        : "text-ink hover:bg-ivory"
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={cn(
                          "h-2.5 w-2.5 shrink-0 rounded-full",
                          isActive ? "bg-white" : itemDot
                        )}
                      />
                      <div className="min-w-0">
                        <p className="truncate font-medium">{item.workspace.name}</p>
                        <p
                          className={cn(
                            "text-[10px] flex items-center gap-1",
                            isActive ? "text-white/80" : "text-ink-muted"
                          )}
                        >
                          <Users className="h-2.5 w-2.5" />
                          <span>
                            {item.memberCount}/{WORKSPACE_LIMITS.MAX_MEMBERS} · {item.role}
                          </span>
                        </p>
                      </div>
                    </div>
                    {isActive && <Check className="h-3.5 w-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-1.5 border-t border-ink/10 pt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setOpen(false);
                  setModalMode("create");
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New space</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setOpen(false);
                  setModalMode("join");
                }}
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>Join</span>
              </Button>
            </div>
          </div>
        </>
      )}

      {modalMode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="space-switcher-modal-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-4 safe-pb backdrop-blur-sm sm:items-center"
          onClick={() => {
            if (!submitting) setModalMode(null);
          }}
        >
          <div
            className="w-full max-w-sm max-h-[90dvh] overflow-y-auto rounded-2xl border border-ink/10 bg-white p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 id="space-switcher-modal-title" className="font-serif text-lg font-semibold text-ink">
                {modalMode === "create" ? "Create a new space" : "Join a space"}
              </h2>
              <button
                type="button"
                disabled={submitting}
                aria-label="Close space modal"
                onClick={() => setModalMode(null)}
                className="rounded-lg p-2 text-ink-muted hover:bg-ivory hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalMode === "create" ? (
              <form onSubmit={handleCreateSpace} className="space-y-3">
                <Input
                  label="Space name"
                  placeholder="Family, Roommates, Weekend Crew..."
                  value={spaceName}
                  onChange={(e) => setSpaceName(e.target.value)}
                  maxLength={60}
                  required
                />
                <Input
                  label="Description (optional)"
                  placeholder="What is this space for?"
                  value={spaceDescription}
                  onChange={(e) => setSpaceDescription(e.target.value)}
                  maxLength={500}
                />
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-ink">Theme</label>
                  <div className="flex items-center gap-2">
                    {SPACE_THEMES.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setSpaceTheme(t)}
                        className={cn(
                          "h-7 w-7 rounded-full border-2 transition",
                          THEME_DOT_CLASS[t],
                          spaceTheme === t ? "border-ink scale-110" : "border-transparent opacity-70"
                        )}
                        aria-label={`Theme ${t}`}
                      />
                    ))}
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={submitting}
                    onClick={() => setModalMode(null)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" loading={submitting} disabled={!spaceName.trim()}>
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Create space</span>
                  </Button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleJoinSpace} className="space-y-3">
                <Input
                  label="6-digit invite code"
                  placeholder="123456"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  maxLength={6}
                  required
                />
                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={submitting}
                    onClick={() => setModalMode(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    loading={submitting}
                    disabled={!/^\d{6}$/.test(inviteCode.trim())}
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    <span>Join space</span>
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
