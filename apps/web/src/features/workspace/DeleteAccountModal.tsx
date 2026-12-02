import React, { useEffect, useState } from "react";
import { AlertTriangle, Trash2, X } from "lucide-react";
import { api, ApiClientError } from "../../services/api";
import { Button, Input } from "../../components/ui/Primitives";
import { useToastStore } from "../../components/ui/ToastProvider";

interface DeleteAccountModalProps {
  open: boolean;
  onClose: () => void;
  onDeleted: () => void;
}

const REQUIRED_PHRASE = "DELETE MY ACCOUNT";

export function DeleteAccountModal({ open, onClose, onDeleted }: DeleteAccountModalProps) {
  const pushToast = useToastStore((s) => s.push);
  const [confirmation, setConfirmation] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setConfirmation("");
    setPassword("");
    setErrorMsg(null);
    setSubmitting(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const phraseMatches = confirmation.trim() === REQUIRED_PHRASE;
  const canSubmit = phraseMatches && password.length > 0 && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setErrorMsg(null);
    try {
      await api.deleteAccount({
        password,
        confirmation: REQUIRED_PHRASE,
      });
      pushToast("success", "Your account has been permanently deleted.");
      onDeleted();
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? err.message
          : "Could not delete your account. Please try again.";
      setErrorMsg(msg);
      pushToast("error", msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 p-4 safe-pb backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-account-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-rose-200 bg-white p-5 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h2 id="delete-account-title" className="font-serif text-lg font-semibold text-ink">
                Delete your account?
              </h2>
              <p className="text-xs text-ink-muted">
                This action is permanent and cannot be undone.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close delete account dialog"
            className="rounded-lg p-1 text-ink-muted hover:bg-ivory hover:text-ink disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ul className="space-y-1.5 rounded-xl border border-rose-100 bg-rose-50/50 p-3 text-xs text-ink-muted list-disc pl-6">
          <li>Your profile, login credentials, and personal notifications will be deleted.</li>
          <li>
            If you are the sole member of a workspace, its memories, uploaded media, and conversations
            will be permanently deleted.
          </li>
          <li>
            In a two-member workspace, your partner keeps the shared workspace and shared content
            under workspace ownership transfer rules.
          </li>
          <li>All active sessions will be immediately invalidated.</li>
        </ul>

        <form onSubmit={handleSubmit} className="space-y-3">
          <Input
            label={`Type "${REQUIRED_PHRASE}" to confirm`}
            placeholder={REQUIRED_PHRASE}
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
            disabled={submitting}
            autoComplete="off"
            required
          />

          <Input
            label="Current password"
            type="password"
            placeholder="Enter your current password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={submitting}
            autoComplete="current-password"
            required
          />

          {errorMsg && (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {errorMsg}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-ink/10 pt-3">
            <Button type="button" variant="ghost" size="sm" disabled={submitting} onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              loading={submitting}
              disabled={!canSubmit}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Permanently delete account</span>
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
