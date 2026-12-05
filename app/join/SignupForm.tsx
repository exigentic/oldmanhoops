"use client";

import { useRef, useState } from "react";
import { VerifyOtpForm } from "@/app/_components/VerifyOtpForm";
import {
  TurnstileWidget,
  type TurnstileWidgetHandle,
} from "@/app/_components/TurnstileWidget";

interface SignupFormProps {
  initialCode: string;
  signupCodeRequired: boolean;
  turnstileSiteKey: string;
}

export function SignupForm({
  initialCode,
  signupCodeRequired,
  turnstileSiteKey,
}: SignupFormProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState(initialCode);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [botError, setBotError] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);

  function onTurnstileToken(token: string | null) {
    setTurnstileToken(token);
    // Turnstile retries on its own; a fresh token clears any earlier load error.
    if (token) setBotError(null);
  }

  function onTurnstileError() {
    setBotError("Bot check couldn't load. Refresh and try again.");
  }

  // Tokens are single-use, so any failed submit needs a fresh one.
  function resetBotCheck() {
    setTurnstileToken(null);
    if (!turnstileRef.current?.reset()) onTurnstileError();
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!turnstileToken) return;
    setSubmitting(true);
    setError(null);
    try {
      const trimmedPhone = phone.trim();
      const payload: {
        name: string;
        email: string;
        code?: string;
        phone?: string;
        turnstileToken: string;
      } = { name, email, turnstileToken };
      if (signupCodeRequired) payload.code = code;
      if (trimmedPhone.length > 0) payload.phone = trimmedPhone;
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Signup failed");
        resetBotCheck();
      } else {
        setSent(true);
      }
    } catch (err) {
      console.error("Signup request failed:", err);
      setError("Signup failed. Please try again.");
      resetBotCheck();
    } finally {
      setSubmitting(false);
    }
  }

  if (sent) {
    return <VerifyOtpForm email={email} type="invite" />;
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4 w-full max-w-sm">
      <label className="flex flex-col gap-1 text-sm text-neutral-700">
        <span className="flex items-baseline gap-2">
          Name
          <span className="text-xs text-neutral-600 font-normal">
            won&apos;t be shown to non-members
          </span>
        </span>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          aria-invalid={!!error}
          aria-describedby={error ? "signup-error" : undefined}
          className="rounded-md bg-stone-100 border border-stone-500 px-3 py-2 text-neutral-900"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm text-neutral-700">
        Email
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          aria-invalid={!!error}
          aria-describedby={error ? "signup-error" : undefined}
          className="rounded-md bg-stone-100 border border-stone-500 px-3 py-2 text-neutral-900"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm text-neutral-700">
        <span className="flex items-baseline gap-2">
          Phone
          <span className="text-xs text-neutral-600 font-normal">
            Optional — we&apos;ll use this for SMS reminders when that&apos;s added.
          </span>
        </span>
        <input
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          autoComplete="tel"
          aria-invalid={!!error}
          aria-describedby={error ? "signup-error" : undefined}
          className="rounded-md bg-stone-100 border border-stone-500 px-3 py-2 text-neutral-900"
        />
      </label>
      {signupCodeRequired && (
        <label className="flex flex-col gap-1 text-sm text-neutral-700">
          Access code
          <input
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={!!error}
            aria-describedby={error ? "signup-error" : undefined}
            className="rounded-md bg-stone-100 border border-stone-500 px-3 py-2 text-neutral-900"
          />
        </label>
      )}
      <TurnstileWidget
        ref={turnstileRef}
        siteKey={turnstileSiteKey}
        action="signup"
        onToken={onTurnstileToken}
        onError={onTurnstileError}
      />
      {botError && (
        <p role="alert" className="text-sm text-red-600">
          {botError}
        </p>
      )}
      {error && (
        <p id="signup-error" role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={submitting || !turnstileToken}
        className="rounded-md bg-indigo-600 text-white px-4 py-2 font-semibold disabled:opacity-50 hover:bg-indigo-700"
      >
        {submitting ? "Signing up..." : turnstileToken ? "Sign up" : "Verifying..."}
      </button>
    </form>
  );
}
