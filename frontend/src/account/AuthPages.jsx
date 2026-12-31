import { useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { apiRequest } from "@/lib/api";
import { endSession, signIn, useSession } from "./session";
import { AccountForm, useAction } from "./forms";
import GoogleSignIn from "./GoogleSignIn";

const email = { name: "email", label: "Email address", type: "email", autoComplete: "email", maxLength: 254 };
const name = { name: "name", label: "Full name", autoComplete: "name", minLength: 2, maxLength: 80 };
export const currentPassword = { name: "password", label: "Password", type: "password", autoComplete: "current-password", minLength: 12, maxLength: 128 };
export const newPassword = { name: "newPassword", label: "New password", type: "password", autoComplete: "new-password", minLength: 12, maxLength: 128, hint: "Use 12 to 128 characters." };
const code = { name: "token", label: "Code", autoComplete: "one-time-code", pattern: "[a-f0-9]{64}", minLength: 64, maxLength: 64, spellCheck: false, hint: "Paste the full 64-character code from your email." };

function AuthLayout({ title, intro, children, footer }) {
  return (
    <div className="frame auth-layout">
      <section className="auth-content" aria-labelledby="account-title">
        <h1 id="account-title">{title}</h1>
        {intro && <p className="account-intro">{intro}</p>}
        {children}
        {footer && <div className="auth-links">{footer}</div>}
      </section>
      <figure className="auth-photo">
        <img src="/lots/camera.webp" alt="Vintage 35mm rangefinder from the Auctra sample catalogue" width="768" height="512" />
        <figcaption><Link to="/auctions/preview-camera">Explore the sample rangefinder lot</Link></figcaption>
      </figure>
    </div>
  );
}

function safeReturn(path) {
  const allowed = /^\/(?:account(?:\/|$)|watchlist$|auctions\/[a-f\d]{24}$)/i;
  return typeof path === "string" && allowed.test(path) ? path : "/account";
}

export function SignIn() {
  const { status } = useSession();
  const { state } = useLocation();
  const navigate = useNavigate();
  const action = useAction();
  const destination = safeReturn(state?.from);
  if (status === "authenticated") return <Navigate to={destination} replace />;

  async function complete(values, method) {
    await signIn(values, method);
    navigate(destination, { replace: true });
  }

  return (
    <AuthLayout title="Sign in" intro={state?.notice || "Sign in to manage your Auctra account."}
      footer={<><Link to="/forgot-password">Forgot password?</Link><Link to="/verify-email">Verify email</Link><Link to="/register">Create an account</Link></>}>
      <AccountForm fields={[email, currentPassword]} submit="Sign in" busyLabel="Signing in…"
        onSubmit={complete} action={action} />
      <GoogleSignIn complete={complete} action={action} />
    </AuthLayout>
  );
}

export function Registration() {
  const navigate = useNavigate();
  const field = { ...newPassword, name: "password", label: "Password" };
  async function register(values) {
    await apiRequest("/auth/register", { method: "POST", data: values });
    navigate("/verify-email", { state: { email: values.email.trim(), sent: true } });
  }
  return (
    <AuthLayout title="Create an account" intro="Start with a buyer account. Verify your email before signing in."
      footer={<Link to="/login">Already have an account? Sign in</Link>}>
      <AccountForm fields={[name, email, field]} submit="Create account" busyLabel="Creating account…" onSubmit={register} />
    </AuthLayout>
  );
}

export function VerifyEmail() {
  const { state } = useLocation();
  const navigate = useNavigate();
  async function verify(values) {
    await apiRequest("/auth/verify-email", { method: "POST", data: values });
    navigate("/login", { replace: true, state: { notice: "Email verified. You can sign in now." } });
  }
  async function resend(values) {
    const response = await apiRequest("/auth/resend-verification", { method: "POST", data: values });
    return response.message;
  }
  return (
    <AuthLayout title="Verify your email"
      intro={state?.sent ? "Check your inbox for a code if this is a new account." : "Enter the code from your verification email."}
      footer={<Link to="/login">Back to sign in</Link>}>
      <AccountForm fields={[{ ...code, label: "Verification code" }]} submit="Verify email" busyLabel="Verifying…" onSubmit={verify} />
      <details className="account-disclosure">
        <summary>Request a new code</summary>
        <AccountForm fields={[{ ...email, defaultValue: state?.email }]} submit="Send code" busyLabel="Sending…" onSubmit={resend} />
      </details>
    </AuthLayout>
  );
}

export function ForgotPassword() {
  const [sent, setSent] = useState(false);
  async function request(values) {
    const response = await apiRequest("/auth/forgot-password", { method: "POST", data: values });
    setSent(true);
    return response.message;
  }
  return (
    <AuthLayout title="Forgot your password?" intro="Enter the email address for your Auctra account."
      footer={<><Link to="/login">Back to sign in</Link>{sent && <Link to="/reset-password">Enter a reset code</Link>}</>}>
      <AccountForm fields={[email]} submit="Send reset code" busyLabel="Sending…" onSubmit={request} />
    </AuthLayout>
  );
}

export function ResetPassword() {
  const navigate = useNavigate();
  async function reset(values) {
    await apiRequest("/auth/reset-password", { method: "POST", data: values });
    endSession();
    navigate("/login", { replace: true, state: { notice: "Password updated. Sign in with your new password." } });
  }
  return (
    <AuthLayout title="Set a new password" intro="Use the code from your password reset email."
      footer={<Link to="/forgot-password">Request another reset code</Link>}>
      <AccountForm fields={[{ ...code, label: "Reset code" }, newPassword]} submit="Set new password" busyLabel="Updating…" onSubmit={reset} />
    </AuthLayout>
  );
}
