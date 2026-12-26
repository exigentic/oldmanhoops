"use client";

import Script from "next/script";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export interface TurnstileWidgetProps {
  siteKey: string;
  action: string;
  // Called with a fresh token, or null when the token expires, times out or errors.
  onToken: (token: string | null) => void;
  onError: () => void;
}

export interface TurnstileWidgetHandle {
  // Tokens are single-use: call after every failed submit to get a new one.
  // Returns false when there is no live widget to reset.
  reset: () => boolean;
}

export const TurnstileWidget = forwardRef<TurnstileWidgetHandle, TurnstileWidgetProps>(
  function TurnstileWidget({ siteKey, action, onToken, onError }, ref) {
    const containerRef = useRef<HTMLDivElement>(null);
    const widgetIdRef = useRef<string | undefined>(undefined);
    // Script may already be loaded from an earlier visit (client-side navigation).
    const [scriptReady, setScriptReady] = useState(
      () => typeof window !== "undefined" && !!window.turnstile
    );

    // Keep the latest callbacks without re-rendering the widget when they change.
    const callbacksRef = useRef({ onToken, onError });
    useEffect(() => {
      callbacksRef.current = { onToken, onError };
    });

    useImperativeHandle(ref, () => ({
      reset() {
        const turnstile = window.turnstile;
        if (widgetIdRef.current === undefined || !turnstile) return false;
        turnstile.reset(widgetIdRef.current);
        return true;
      },
    }));

    useEffect(() => {
      const turnstile = window.turnstile;
      const container = containerRef.current;
      if (!scriptReady || !turnstile || !container) return;

      const widgetId = turnstile.render(container, {
        sitekey: siteKey,
        action,
        appearance: "interaction-only",
        "refresh-expired": "auto",
        callback: (token) => callbacksRef.current.onToken(token),
        "expired-callback": () => callbacksRef.current.onToken(null),
        "timeout-callback": () => callbacksRef.current.onToken(null),
        "error-callback": () => {
          callbacksRef.current.onToken(null);
          callbacksRef.current.onError();
        },
      });
      widgetIdRef.current = widgetId;

      // Strict mode mounts twice: render -> remove -> render must be clean.
      return () => {
        if (widgetId !== undefined) turnstile.remove(widgetId);
        widgetIdRef.current = undefined;
      };
    }, [scriptReady, siteKey, action]);

    return (
      <>
        {/* onReady (not onLoad) also fires when the component remounts after the script loaded. */}
        <Script
          src={SCRIPT_SRC}
          strategy="afterInteractive"
          onReady={() => setScriptReady(true)}
          // Blocked by an ad blocker or network: no widget callback will ever fire.
          onError={() => callbacksRef.current.onError()}
        />
        <div ref={containerRef} />
      </>
    );
  }
);
