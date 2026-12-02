import React from "react";
import { Loader2 } from "lucide-react";

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "soft";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "md", loading, disabled, children, ...props }, ref) => {
    const variants: Record<NonNullable<ButtonProps["variant"]>, string> = {
      primary:
        "bg-plum text-white hover:bg-plum-dark shadow-soft border border-transparent",
      secondary:
        "bg-white text-ink border border-plum/20 hover:bg-rose-soft/40",
      soft:
        "bg-rose-soft text-plum-dark border border-plum/10 hover:bg-rose-soft/80",
      ghost:
        "bg-transparent text-ink-muted hover:text-ink hover:bg-plum/5 border border-transparent",
      danger:
        "bg-rose-600 text-white hover:bg-rose-700 border border-transparent",
    };

    const sizes: Record<NonNullable<ButtonProps["size"]>, string> = {
      sm: "h-9 px-3 text-xs rounded-xl",
      md: "h-10 px-4 text-sm rounded-xl",
      lg: "h-11 px-5 text-sm rounded-2xl",
    };

    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={cn(
          "inline-flex items-center justify-center gap-2 font-medium transition-all duration-150 active:scale-[0.98] disabled:opacity-55 disabled:pointer-events-none",
          variants[variant],
          sizes[size],
          className
        )}
        {...props}
      >
        {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {children}
      </button>
    );
  }
);
Button.displayName = "Button";

export function Card({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl bg-white border border-ink/[0.08] shadow-soft p-4 sm:p-5 transition-shadow",
        className
      )}
    >
      {children}
    </div>
  );
}

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, className, id, ...props }, ref) => {
    const inputId = id ?? props.name;
    return (
      <div className="min-w-0 space-y-1.5">
        {label && (
          <label htmlFor={inputId} className="block text-xs font-medium text-ink">
            {label}
          </label>
        )}
        <input
          id={inputId}
          ref={ref}
          className={cn(
            "w-full h-11 rounded-xl border bg-white px-3.5 text-sm text-ink placeholder:text-ink-muted/65 transition-colors",
            error ? "border-rose-500" : "border-ink/15 focus:border-lavender",
            className
          )}
          {...props}
        />
        {error && <p className="text-xs text-rose-600">{error}</p>}
      </div>
    );
  }
);
Input.displayName = "Input";

export function Badge({
  tone = "neutral",
  children,
  className,
}: {
  tone?: "neutral" | "rose" | "sage" | "plum" | "amber" | "danger";
  children: React.ReactNode;
  className?: string;
}) {
  const tones = {
    neutral: "bg-ivory text-ink-muted border-ink/[0.08]",
    rose: "bg-rose-soft text-plum-dark border-rose-muted/20",
    sage: "bg-sage/60 text-sage-dark border-sage-dark/15",
    plum: "bg-lavender/15 text-plum-dark border-lavender/30",
    amber: "bg-amber-50 text-amber-800 border-amber-200",
    danger: "bg-rose-50 text-rose-700 border-rose-200",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium",
        tones[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-xl bg-plum/10", className)} />;
}

export function Avatar({
  name,
  url,
  size = "md",
}: {
  name: string;
  url?: string | null;
  size?: "sm" | "md" | "lg";
}) {
  const dims = {
    sm: "h-7 w-7 text-xs",
    md: "h-9 w-9 text-sm",
    lg: "h-12 w-12 text-base",
  }[size];
  const initial = (name.trim()[0] ?? "T").toUpperCase();
  const [imgFailed, setImgFailed] = React.useState(false);

  React.useEffect(() => {
    setImgFailed(false);
  }, [url]);

  if (url && !imgFailed) {
    return (
      <img
        src={url}
        alt={name}
        decoding="async"
        onError={() => setImgFailed(true)}
        className={cn("rounded-full object-cover border border-plum/15 shrink-0", dims)}
      />
    );
  }

  return (
    <div
      role="img"
      aria-label={name}
      className={cn(
        "rounded-full bg-rose-soft text-plum-dark font-semibold flex items-center justify-center border border-plum/15 shrink-0",
        dims
      )}
    >
      {initial}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-plum/20 bg-white/70 p-8 text-center flex flex-col items-center justify-center gap-2.5">
      <div className="h-11 w-11 rounded-2xl bg-rose-soft text-plum flex items-center justify-center">
        {icon}
      </div>
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      <p className="text-xs text-ink-muted max-w-xs leading-relaxed">{description}</p>
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Delete",
  loading,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !loading) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, loading, onCancel]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-ink/40 backdrop-blur-[2px] flex items-center justify-center p-4 safe-pb"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      onClick={() => {
        if (!loading) onCancel();
      }}
    >
      <div
        className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-card border border-plum/10 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-1.5">
          <h3 id="confirm-title" className="text-base font-semibold text-ink">
            {title}
          </h3>
          <p className="text-sm text-ink-muted leading-relaxed">{message}</p>
        </div>
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
          <Button variant="danger" size="sm" onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
