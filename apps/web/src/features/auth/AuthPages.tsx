import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { motion } from "framer-motion";
import { Sparkles, ArrowLeft, MailCheck } from "lucide-react";
import { loginSchema, registerSchema, type LoginInput, type RegisterInput } from "@togetherly/types";
import { APP_NAME, APP_TAGLINE } from "@togetherly/config";
import { api, ApiClientError } from "../../services/api";
import { useAuthStore } from "../../stores/auth-store";
import { isSupabaseConfigured, supabase } from "../../lib/supabase";
import { Button, Card, Input } from "../../components/ui/Primitives";
import { useToastStore } from "../../components/ui/ToastProvider";

function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-[100dvh] bg-ivory flex flex-col items-center justify-center px-4 py-8 safe-pt safe-pb">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
        className="w-full max-w-md space-y-6"
      >
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full bg-rose-soft px-3.5 py-1.5 text-xs font-medium text-plum-dark">
            <Sparkles className="h-3.5 w-3.5" />
            <span>{APP_NAME}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink">{title}</h1>
          <p className="text-sm text-ink-muted">{subtitle}</p>
        </div>

        <Card className="p-5 sm:p-6 shadow-card">{children}</Card>

        <p className="text-center text-xs text-ink-muted">{APP_TAGLINE}</p>
      </motion.div>
    </div>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);
  const pushToast = useToastStore((s) => s.push);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
  });

  const onSubmit = async (values: LoginInput) => {
    setServerError(null);
    try {
      const auth = await api.login(values);
      setSession({ user: auth.user, accessToken: auth.accessToken });
      const me = await api.me();
      setSession({
        user: me.user,
        accessToken: auth.accessToken,
        workspace: me.workspace,
        members: me.members,
      });
      pushToast("success", `Welcome back, ${me.user.displayName}`);
      navigate(me.workspace ? "/" : "/onboarding", { replace: true });
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : "Could not sign in";
      setServerError(msg);
    }
  };

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to your shared space">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {serverError && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
            {serverError}
          </div>
        )}
        <Input
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          error={errors.email?.message}
          {...register("email")}
        />
        <Input
          label="Password"
          type="password"
          autoComplete="current-password"
          placeholder="Enter your password"
          error={errors.password?.message}
          {...register("password")}
        />
        <div className="flex items-center justify-end">
          <Link to="/forgot-password" className="text-xs font-medium text-plum hover:underline">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" className="w-full" size="lg" loading={isSubmitting}>
          Sign in
        </Button>
      </form>

      <div className="mt-5 pt-4 border-t border-plum/10 text-center text-xs text-ink-muted">
        New to Togetherly?{" "}
        <Link to="/register" className="font-semibold text-plum hover:underline">
          Create your account
        </Link>
      </div>
    </AuthShell>
  );
}

export function RegisterPage() {
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);
  const pushToast = useToastStore((s) => s.push);
  const [serverError, setServerError] = useState<string | null>(null);
  const [confirmationSent, setConfirmationSent] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
  });

  const onSubmit = async (values: RegisterInput) => {
    setServerError(null);
    try {
      const auth = await api.register(values);
      if (auth.confirmationRequired) {
        setConfirmationSent(true);
        return;
      }
      setSession({
        user: auth.user,
        accessToken: auth.accessToken,
        workspace: null,
        members: [],
      });
      pushToast("success", `Welcome to Togetherly, ${auth.user.displayName}`);
      navigate("/onboarding", { replace: true });
    } catch (err) {
      setServerError(err instanceof ApiClientError ? err.message : "Registration failed");
    }
  };

  if (confirmationSent) {
    return (
      <AuthShell title="Check your inbox" subtitle="Confirm your email to finish creating your account">
        <div className="text-center space-y-4 py-2">
          <div className="mx-auto h-12 w-12 rounded-2xl bg-sage text-sage-dark flex items-center justify-center">
            <MailCheck className="h-6 w-6" />
          </div>
          <p className="text-sm text-ink-muted leading-relaxed">
            We sent a confirmation link to your email address. Once verified, sign in to create or join your two-person workspace.
          </p>
          <Link to="/login" className="inline-block w-full">
            <Button className="w-full">Back to sign in</Button>
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Create your account" subtitle="Set up your profile before pairing with your partner">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {serverError && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
            {serverError}
          </div>
        )}
        <Input
          label="Display name"
          type="text"
          autoComplete="name"
          placeholder="How your partner sees you"
          error={errors.displayName?.message}
          {...register("displayName")}
        />
        <Input
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          error={errors.email?.message}
          {...register("email")}
        />
        <Input
          label="Password"
          type="password"
          autoComplete="new-password"
          placeholder="At least 8 characters"
          error={errors.password?.message}
          {...register("password")}
        />
        <Button type="submit" className="w-full" size="lg" loading={isSubmitting}>
          Create account
        </Button>
      </form>

      <div className="mt-5 pt-4 border-t border-plum/10 text-center text-xs text-ink-muted">
        Already have an account?{" "}
        <Link to="/login" className="font-semibold text-plum hover:underline">
          Sign in
        </Link>
      </div>
    </AuthShell>
  );
}

const forgotSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
});

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof forgotSchema>>({
    resolver: zodResolver(forgotSchema),
  });

  const onSubmit = async (values: z.infer<typeof forgotSchema>) => {
    setError(null);
    if (!isSupabaseConfigured || !supabase) {
      setError(
        "Password reset emails require Supabase Auth environment variables (VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY)."
      );
      return;
    }
    const { error: resetErr } = await supabase.auth.resetPasswordForEmail(values.email, {
      redirectTo: `${window.location.origin}/login`,
    });
    if (resetErr) {
      setError(resetErr.message);
      return;
    }
    setSent(true);
  };

  return (
    <AuthShell title="Reset password" subtitle="We'll send a recovery link via Supabase Auth">
      {sent ? (
        <div className="space-y-4 text-center py-2">
          <div className="mx-auto h-11 w-11 rounded-2xl bg-sage text-sage-dark flex items-center justify-center">
            <MailCheck className="h-5 w-5" />
          </div>
          <p className="text-sm text-ink-muted">
            If an account matches that email, a password reset link is on its way.
          </p>
          <Link to="/login" className="inline-block w-full">
            <Button className="w-full">Return to login</Button>
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
              {error}
            </div>
          )}
          <Input
            label="Account email"
            type="email"
            placeholder="you@example.com"
            error={errors.email?.message}
            {...register("email")}
          />
          <Button type="submit" className="w-full" size="lg" loading={isSubmitting}>
            Send reset link
          </Button>
          <Link
            to="/login"
            className="inline-flex items-center justify-center gap-1.5 w-full text-xs text-ink-muted hover:text-ink pt-1"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to sign in
          </Link>
        </form>
      )}
    </AuthShell>
  );
}
