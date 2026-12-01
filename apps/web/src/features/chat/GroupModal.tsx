import React, { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Shield, Trash2, UserPlus, Users, LogOut } from "lucide-react";
import type { ConversationRole, ConversationSummary } from "@togetherly/types";
import { CHAT_LIMITS } from "@togetherly/config";
import { api, ApiClientError } from "../../services/api";
import { useAuthStore } from "../../stores/auth-store";
import { useToastStore } from "../../components/ui/ToastProvider";
import { Avatar, Badge, Button, Input } from "../../components/ui/Primitives";
import { ResponsiveDrawer } from "../../components/ui/MotionPrimitives";

interface GroupCreateDrawerProps {
  open: boolean;
  onClose: () => void;
  onCreated: (conversation: ConversationSummary) => void;
}

export function GroupCreateDrawer({ open, onClose, onCreated }: GroupCreateDrawerProps) {
  const pushToast = useToastStore((s) => s.push);
  const queryClient = useQueryClient();
  const { user, members: workspaceMembers } = useAuthStore();
  const [name, setName] = useState("");
  const [emailsInput, setEmailsInput] = useState("");
  const [selectedPartnerIds, setSelectedPartnerIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const partnerMembers = workspaceMembers.filter((m) => m.userId !== user?.id);

  useEffect(() => {
    if (open) {
      setName("");
      setEmailsInput("");
      setSelectedPartnerIds([]);
      setError(null);
    }
  }, [open]);

  const createMutation = useMutation({
    mutationFn: () => {
      const memberEmails = emailsInput
        .split(/[\s,;]+/)
        .map((e) => e.trim())
        .filter(Boolean);
      return api.createGroupConversation({
        name: name.trim(),
        memberIds: selectedPartnerIds,
        memberEmails,
      });
    },
    onSuccess: ({ conversation }) => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      pushToast("success", `Group "${conversation.name ?? "Chat"}" created`);
      onCreated(conversation);
      onClose();
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : "Failed to create group";
      setError(msg);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Group name is required");
      return;
    }
    setError(null);
    createMutation.mutate();
  };

  const togglePartner = (id: string) => {
    setSelectedPartnerIds((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    );
  };

  return (
    <ResponsiveDrawer open={open} title="New group chat" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          label="Group name"
          placeholder="e.g. Weekend Trip, Family Dinner"
          value={name}
          maxLength={CHAT_LIMITS.MAX_GROUP_NAME_LENGTH}
          onChange={(e) => setName(e.target.value)}
          required
        />

        {partnerMembers.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-medium text-ink">Workspace partner</p>
            <div className="space-y-1.5">
              {partnerMembers.map((m) => {
                const checked = selectedPartnerIds.includes(m.userId);
                return (
                  <button
                    key={m.userId}
                    type="button"
                    onClick={() => togglePartner(m.userId)}
                    className={`w-full flex items-center justify-between rounded-xl px-3 py-2 border text-left transition-colors ${
                      checked
                        ? "bg-rose-soft/60 border-plum/30"
                        : "bg-ivory border-ink/10 hover:bg-rose-soft/20"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar name={m.profile.displayName} url={m.profile.avatarUrl} size="sm" />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-ink truncate">
                          {m.profile.displayName}
                        </p>
                        <p className="text-[11px] text-ink-muted truncate">{m.profile.email}</p>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-plum">
                      {checked ? "Added" : "Add"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <label className="block space-y-1.5">
          <span className="block text-xs font-medium text-ink">
            Invite by email <span className="text-ink-muted font-normal">(optional)</span>
          </span>
          <textarea
            rows={2}
            value={emailsInput}
            onChange={(e) => setEmailsInput(e.target.value)}
            placeholder="friend@example.com, alex@example.com"
            className="w-full rounded-xl bg-white border border-ink/15 px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted/70 focus:outline-none focus:ring-2 focus:ring-plum/25 focus:border-plum"
          />
          <span className="block text-[11px] text-ink-muted">
            Separate multiple emails with commas or spaces.
          </span>
        </label>

        {error && (
          <p role="alert" className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={createMutation.isPending}>
            <Users className="h-4 w-4" />
            Create group
          </Button>
        </div>
      </form>
    </ResponsiveDrawer>
  );
}

interface GroupManageDrawerProps {
  open: boolean;
  conversation: ConversationSummary;
  onClose: () => void;
  onLeftOrDeleted: () => void;
}

export function GroupManageDrawer({
  open,
  conversation,
  onClose,
  onLeftOrDeleted,
}: GroupManageDrawerProps) {
  const pushToast = useToastStore((s) => s.push);
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);
  const isAdmin = conversation.myRole === "admin";

  const [groupName, setGroupName] = useState(conversation.name ?? "");
  const [inviteEmail, setInviteEmail] = useState("");

  useEffect(() => {
    if (open) {
      setGroupName(conversation.name ?? "");
      setInviteEmail("");
    }
  }, [open, conversation.name]);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["conversations"] });
    queryClient.invalidateQueries({ queryKey: ["conversation", conversation.id] });
  };

  const renameMutation = useMutation({
    mutationFn: () => api.updateConversation(conversation.id, { name: groupName.trim() }),
    onSuccess: () => {
      invalidate();
      pushToast("success", "Group name updated");
    },
    onError: (err) => {
      pushToast("error", err instanceof ApiClientError ? err.message : "Failed to rename group");
    },
  });

  const addMemberMutation = useMutation({
    mutationFn: () =>
      api.addConversationMember(conversation.id, {
        email: inviteEmail.trim(),
        role: "member",
      }),
    onSuccess: () => {
      setInviteEmail("");
      invalidate();
      pushToast("success", "Member added");
    },
    onError: (err) => {
      pushToast("error", err instanceof ApiClientError ? err.message : "Failed to add member");
    },
  });

  const roleMutation = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: ConversationRole }) =>
      api.updateConversationMemberRole(conversation.id, userId, role),
    onSuccess: () => {
      invalidate();
      pushToast("success", "Member role updated");
    },
    onError: (err) => {
      pushToast("error", err instanceof ApiClientError ? err.message : "Failed to update role");
    },
  });

  const removeMutation = useMutation({
    mutationFn: (targetUserId: string) =>
      api.removeConversationMember(conversation.id, targetUserId),
    onSuccess: (res, targetUserId) => {
      invalidate();
      if (targetUserId === currentUser?.id || res.deletedConversation) {
        pushToast("success", "You left the group");
        onClose();
        onLeftOrDeleted();
      } else {
        pushToast("success", "Member removed");
      }
    },
    onError: (err) => {
      pushToast("error", err instanceof ApiClientError ? err.message : "Failed to remove member");
    },
  });

  return (
    <ResponsiveDrawer open={open} title="Group settings" onClose={onClose}>
      <div className="space-y-6">
        {isAdmin ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!groupName.trim()) return;
              renameMutation.mutate();
            }}
            className="space-y-2"
          >
            <Input
              label="Group name"
              value={groupName}
              maxLength={CHAT_LIMITS.MAX_GROUP_NAME_LENGTH}
              onChange={(e) => setGroupName(e.target.value)}
              required
            />
            <div className="flex justify-end">
              <Button
                type="submit"
                size="sm"
                variant="secondary"
                loading={renameMutation.isPending}
                disabled={!groupName.trim() || groupName.trim() === (conversation.name ?? "")}
              >
                Save name
              </Button>
            </div>
          </form>
        ) : (
          <div className="rounded-xl bg-ivory border border-ink/8 px-3.5 py-2.5">
            <p className="text-[11px] uppercase tracking-wider text-ink-muted">Group name</p>
            <p className="text-sm font-semibold text-ink">{conversation.name ?? "Group chat"}</p>
          </div>
        )}

        {isAdmin && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!inviteEmail.trim()) return;
              addMemberMutation.mutate();
            }}
            className="space-y-2"
          >
            <Input
              label="Add member by email"
              type="email"
              placeholder="name@example.com"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
            />
            <div className="flex justify-end">
              <Button
                type="submit"
                size="sm"
                loading={addMemberMutation.isPending}
                disabled={!inviteEmail.trim()}
              >
                <UserPlus className="h-3.5 w-3.5" />
                Add member
              </Button>
            </div>
          </form>
        )}

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-ink">
              Members ({conversation.members.length})
            </p>
          </div>
          <div className="space-y-2">
            {conversation.members.map((member) => {
              const isSelf = member.userId === currentUser?.id;
              return (
                <div
                  key={member.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-ivory border border-ink/8 px-3 py-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar name={member.displayName} url={member.avatarUrl} size="sm" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="text-xs font-medium text-ink truncate">
                          {member.displayName}
                          {isSelf ? " (You)" : ""}
                        </p>
                        {member.role === "admin" && <Badge tone="plum">Admin</Badge>}
                      </div>
                      <p className="text-[11px] text-ink-muted truncate">{member.email}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {isAdmin && !isSelf && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        title={member.role === "admin" ? "Demote to member" : "Make admin"}
                        loading={roleMutation.isPending}
                        onClick={() =>
                          roleMutation.mutate({
                            userId: member.userId,
                            role: member.role === "admin" ? "member" : "admin",
                          })
                        }
                      >
                        <Shield className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {isAdmin && !isSelf && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        title="Remove member"
                        loading={removeMutation.isPending}
                        onClick={() => removeMutation.mutate(member.userId)}
                        className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {currentUser && (
          <div className="pt-2 border-t border-ink/8">
            <Button
              type="button"
              variant="danger"
              size="sm"
              className="w-full"
              loading={removeMutation.isPending}
              onClick={() => removeMutation.mutate(currentUser.id)}
            >
              <LogOut className="h-4 w-4" />
              Leave group
            </Button>
          </div>
        )}
      </div>
    </ResponsiveDrawer>
  );
}
