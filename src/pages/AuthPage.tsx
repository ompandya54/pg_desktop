import { useEffect, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { ArrowLeft, CloudOff, Lock, Mail, Printer, RefreshCw, ShieldCheck, Smartphone, User, Zap } from "lucide-react";
import logo from "../assets/printigo-logo.png";
import googleLogo from "../assets/google-logo.png";
import { Button, Field, Input } from "../components/ui";
import { OTP_RESEND_SECONDS, useAuthStore } from "../stores/useAuthStore";
import { useNetStore } from "../stores/useNetStore";
import { notify } from "../stores/useToastStore";

type Mode = "signin" | "signup" | "forgot" | "reset";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const FEATURES: { icon: typeof Zap; title: string; text: string }[] = [
  { icon: Zap, title: "Fast Billing", text: "Quick codes, barcode scan, split & due payments" },
  { icon: Printer, title: "Fast Printing", text: "USB, LAN and Bluetooth thermal printers" },
  { icon: CloudOff, title: "Works Offline", text: "Bill without internet, syncs when you're back" },
  { icon: Smartphone, title: "Mobile + Desktop", text: "One account, the same shop on every device" },
  { icon: ShieldCheck, title: "Private Data", text: "Your shop data stays in your own account" },
];

function useCountdown(until: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (until <= Date.now()) return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [until]);
  return Math.max(0, Math.ceil((until - now) / 1000));
}

function IconInput({ icon: Icon, ...rest }: { icon: typeof Mail } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="relative">
      <Icon size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" />
      <Input {...rest} className="h-11 pl-9" />
    </div>
  );
}

function OtpInput({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <Input
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      autoFocus={autoFocus}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
      placeholder="••••••"
      className="num h-12 text-center text-2xl font-semibold tracking-[0.6em]"
    />
  );
}

function Shell({ title, subtitle, children, onBack }: { title: string; subtitle?: ReactNode; children: ReactNode; onBack?: () => void }) {
  return (
    <div className="w-full max-w-[400px]">
      {onBack && (
        <button type="button" onClick={onBack} className="mb-4 inline-flex items-center gap-1 text-xs font-medium text-ink-2 hover:text-ink">
          <ArrowLeft size={14} /> Back
        </button>
      )}
      <h2 className="text-2xl font-bold tracking-tight text-ink">{title}</h2>
      {subtitle && <p className="mt-1.5 text-sm text-ink-2">{subtitle}</p>}
      <div className="mt-6">{children}</div>
    </div>
  );
}

function VerifyEmail() {
  const { pendingVerification, otpResendAt, verifyOtp, resendOtp, cancelVerification, busy, error } = useAuthStore();
  const [otp, setOtp] = useState("");
  const wait = useCountdown(otpResendAt);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (otp.length !== 6) return;
    await verifyOtp(otp).catch(() => {});
  };

  return (
    <Shell
      title="Verify Your Email"
      subtitle={
        <>
          We sent a 6-digit code to <b className="text-ink">{pendingVerification}</b>. Check your inbox and spam folder.
        </>
      }
      onBack={cancelVerification}
    >
      <form onSubmit={submit} className="space-y-4">
        <OtpInput value={otp} onChange={setOtp} autoFocus />
        {error && <p className="text-xs font-medium text-danger">{error}</p>}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} disabled={otp.length !== 6}>
          Verify & Continue
        </Button>
        <Button
          variant="ghost"
          className="w-full"
          icon={RefreshCw}
          disabled={wait > 0 || busy}
          onClick={() => resendOtp().then(() => notify.success("A new code was sent")).catch(() => {})}
        >
          {wait > 0 ? `Resend code in ${wait}s` : "Resend code"}
        </Button>
        <button type="button" onClick={cancelVerification} className="w-full text-center text-xs text-ink-3 hover:text-ink">
          Use another account
        </button>
      </form>
    </Shell>
  );
}

export function AuthPage() {
  const { signInEmail, signUpEmail, signInGoogle, requestPasswordReset, resetPassword, pendingVerification, busy, error, clearError } = useAuthStore();
  const online = useNetStore((s) => s.online);
  const [mode, setMode] = useState<Mode>("signin");
  const [name, setName] = useState("");
  const [shopName, setShopName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [resetSentAt, setResetSentAt] = useState(0);
  const resetWait = useCountdown(resetSentAt ? resetSentAt + OTP_RESEND_SECONDS * 1000 : 0);

  const go = (m: Mode) => {
    clearError();
    setLocalError(null);
    setPassword("");
    setOtp("");
    setMode(m);
  };

  const fail = (msg: string) => {
    setLocalError(msg);
    return false;
  };
  const check = (): boolean => {
    if (!EMAIL_RE.test(email.trim())) return fail("Please enter a valid email address.");
    if (mode === "signup" && !name.trim()) return fail("Please enter your name.");
    if (mode !== "forgot" && password.length < 6) return fail("Password must be at least 6 characters.");
    if (mode === "reset" && otp.length !== 6) return fail("Enter the 6-digit code from your email.");
    setLocalError(null);
    return true;
  };

  const sendReset = async (mail: string) => {
    await requestPasswordReset(mail);
    setResetSentAt(Date.now());
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !check()) return;
    const mail = email.trim().toLowerCase();
    try {
      if (mode === "signin") await signInEmail(mail, password);
      else if (mode === "signup") await signUpEmail(name.trim(), mail, password, shopName.trim() || undefined);
      else if (mode === "forgot") {
        await sendReset(mail);
        notify.success("Reset code sent", `Check ${mail} (and spam).`);
        go("reset");
      } else {
        await resetPassword(mail, otp, password);
        notify.success("Password updated", "Sign in with your new password.");
        go("signin");
      }
    } catch {
      // the store shows the message
    }
  };

  const message = localError ?? error;

  let panel: ReactNode;
  if (pendingVerification) {
    panel = <VerifyEmail />;
  } else if (mode === "forgot" || mode === "reset") {
    panel = (
      <Shell
        title="Reset Password"
        subtitle={mode === "forgot" ? "Enter your registered email and we'll send you a 6-digit reset code." : `Enter the code sent to ${email.trim()} and choose a new password.`}
        onBack={() => go("signin")}
      >
        <form onSubmit={submit} className="space-y-3.5" noValidate>
          <Field label="Email Address">
            <IconInput icon={Mail} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={mode === "reset"} placeholder="you@shop.com" />
          </Field>
          {mode === "reset" && (
            <>
              <Field label="Reset code">
                <OtpInput value={otp} onChange={setOtp} autoFocus />
              </Field>
              <Field label="New password">
                <IconInput icon={Lock} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 6 characters" />
              </Field>
            </>
          )}
          {message && <p className="text-xs font-medium text-danger">{message}</p>}
          <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} disabled={!online}>
            {mode === "forgot" ? "Send Reset Code" : "Update Password"}
          </Button>
          {mode === "reset" && (
            <Button
              variant="ghost"
              className="w-full"
              icon={RefreshCw}
              disabled={resetWait > 0 || busy}
              onClick={() => sendReset(email.trim().toLowerCase()).then(() => notify.success("A new code was sent")).catch(() => {})}
            >
              {resetWait > 0 ? `Resend code in ${resetWait}s` : "Resend code"}
            </Button>
          )}
        </form>
      </Shell>
    );
  } else {
    const signup = mode === "signup";
    panel = (
      <Shell title={signup ? "Create Account" : "Welcome to Printigo"} subtitle={signup ? "Start with a free trial. No card required." : "Sign in to continue billing."}>
        <Button
          size="lg"
          className="w-full gap-2.5"
          disabled={busy || !online}
          onClick={() => {
            clearError();
            setLocalError(null);
            void signInGoogle().catch(() => {});
          }}
        >
          <img src={googleLogo} alt="" className="h-[18px] w-[18px]" />
          Continue with Google
        </Button>
        <div className="my-5 flex items-center gap-3 text-[11px] font-medium tracking-wide text-ink-3 uppercase">
          <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
        </div>
        <form onSubmit={submit} className="space-y-3.5" noValidate>
          {signup && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Your name">
                <IconInput icon={User} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ravi Kumar" />
              </Field>
              <Field label="Shop name (optional)">
                <Input className="h-11" value={shopName} onChange={(e) => setShopName(e.target.value)} placeholder="Fresh Mart" />
              </Field>
            </div>
          )}
          <Field label="Email Address">
            <IconInput icon={Mail} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@shop.com" />
          </Field>
          <Field label="Password">
            <IconInput
              icon={Lock}
              type="password"
              autoComplete={signup ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={signup ? "At least 6 characters" : "Enter your password"}
            />
          </Field>
          {!signup && (
            <div className="-mt-1 text-right">
              <button type="button" onClick={() => go("forgot")} className="text-xs font-medium text-accent hover:underline">
                Forgot Password?
              </button>
            </div>
          )}
          {message && <p className="text-xs font-medium text-danger">{message}</p>}
          <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} disabled={!online}>
            {signup ? "Create Account" : "Sign In"}
          </Button>
        </form>
        <p className="mt-5 text-center text-sm text-ink-2">
          {signup ? "Already have an account? " : "New to Printigo? "}
          <button type="button" onClick={() => go(signup ? "signin" : "signup")} className="font-semibold text-accent hover:underline">
            {signup ? "Sign In" : "Create Account"}
          </button>
        </p>
      </Shell>
    );
  }

  return (
    <div className="flex min-h-full bg-canvas">
      <aside className="relative hidden w-[44%] max-w-[560px] flex-col justify-between overflow-hidden bg-gradient-to-br from-accent via-accent to-accent-hover p-10 text-white lg:flex">
        <div className="pointer-events-none absolute -top-24 -right-24 h-80 w-80 rounded-full bg-white/10 blur-2xl" />
        <div className="pointer-events-none absolute -bottom-32 -left-20 h-96 w-96 rounded-full bg-black/10 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <img src={logo} alt="Printigo" className="h-12 w-12 rounded-xl bg-white/95 object-contain p-1 shadow-lg" />
          <div>
            <p className="text-xl leading-tight font-bold">Printigo</p>
            <p className="text-xs text-white/75">Desktop POS</p>
          </div>
        </div>
        <div className="relative">
          <h1 className="text-[32px] leading-[1.15] font-bold tracking-tight">Next-Gen Thermal Billing &amp; Retail POS</h1>
          <ul className="mt-8 space-y-4">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/15">
                  <Icon size={17} />
                </span>
                <span>
                  <span className="block text-sm font-semibold">{title}</span>
                  <span className="block text-xs text-white/75">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-[11px] text-white/60">© {new Date().getFullYear()} Printigo · Windows &amp; macOS</p>
      </aside>

      <main className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-10">
        <div className="mb-8 flex items-center gap-2.5 lg:hidden">
          <img src={logo} alt="Printigo" className="h-10 w-10 rounded-xl object-contain" />
          <span className="text-lg font-bold text-ink">Printigo</span>
        </div>
        {!online && (
          <div className="mb-6 flex w-full max-w-[400px] items-center gap-2 rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-300">
            <CloudOff size={14} /> You're offline. Connect to the internet to sign in.
          </div>
        )}
        {panel}
      </main>
    </div>
  );
}
