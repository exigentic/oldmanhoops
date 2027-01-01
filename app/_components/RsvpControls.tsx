"use client";

import { useState, useRef, useEffect } from "react";
import { RSVP_HINTS } from "@/lib/rsvp-copy";
import type { CurrentRsvp, RsvpStatus } from "@/lib/scoreboard";
import { CountCards } from "./CountCards";
import { ConfirmDialog } from "./ConfirmDialog";

const STATUS_LABEL: Record<RsvpStatus, string> = {
  in: "In",
  out: "Out",
  maybe: "Maybe",
};

export function RsvpControls({
  counts,
  current,
  viewDate,
  focusNoteOnMount = false,
  onUpdated,
}: {
  counts: { in: number; out: number; maybe: number };
  current: CurrentRsvp | null;
  viewDate: string;
  focusNoteOnMount?: boolean;
  onUpdated?: () => void;
}) {
  const [status, setStatus] = useState<RsvpStatus | null>(current?.status ?? null);
  const [guests, setGuests] = useState<number>(current?.guests ?? 0);
  const [note, setNote] = useState<string>(current?.note ?? "");
  const initialNoteRef = useRef<string>(current?.note ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [noteState, setNoteState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const [pendingStatus, setPendingStatus] = useState<RsvpStatus | null>(null);
  const noteRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (focusNoteOnMount) noteRef.current?.focus();
  }, [focusNoteOnMount]);

  async function submit(next: {
    status?: RsvpStatus | null;
    guests?: number;
    note?: string;
  }): Promise<boolean> {
    const body = {
      status: next.status ?? status,
      guests: next.guests ?? guests,
      note: (next.note ?? note) || null,
      game_date: viewDate,
    };
    if (!body.status) return false;

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/rsvp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Update failed");
        return false;
      }
      onUpdated?.();
      return true;
    } finally {
      setSubmitting(false);
    }
  }

  function selectStatus(next: RsvpStatus) {
    // Guard against accidental overwrites: only confirm when replacing an
    // existing, different status. First-time selection and re-tapping the
    // current status stay instant.
    if (status && status !== next) {
      setPendingStatus(next);
      return;
    }
    setStatus(next);
    submit({ status: next });
  }

  function confirmStatusChange() {
    const next = pendingStatus;
    setPendingStatus(null);
    if (!next) return;
    setStatus(next);
    submit({ status: next });
  }

  async function saveNote() {
    if (note === initialNoteRef.current) return;
    setNoteState("saving");
    const ok = await submit({ note });
    if (ok) {
      initialNoteRef.current = note;
      setNoteState("saved");
      setTimeout(() => setNoteState("idle"), 2000);
    } else {
      setNoteState("idle");
    }
  }

  return (
    <section className="flex flex-col gap-4 w-full">
      <div role="group" aria-label="Your RSVP status" aria-describedby="rsvp-status-hint">
        <CountCards
          counts={counts}
          selected={status}
          onSelect={selectStatus}
          disabled={submitting}
        />
        <p id="rsvp-status-hint" className="mt-2 text-center text-sm text-neutral-600">
          <span className="inline-block">
            <strong>In</strong> = {RSVP_HINTS.in}.
          </span>{" "}
          <span className="inline-block">
            <strong>Maybe</strong> = {RSVP_HINTS.maybe}.
          </span>
        </p>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-sm text-neutral-600">Guests?</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="decrement guests"
            disabled={guests <= 0 || submitting}
            onClick={() => {
              const next = guests - 1;
              setGuests(next);
              submit({ guests: next });
            }}
            className="w-11 h-11 rounded-full bg-stone-200 text-neutral-900 disabled:opacity-30"
          >
            −
          </button>
          <span
            aria-live="polite"
            aria-atomic="true"
            aria-label={`${guests} guests`}
            className="min-w-[1.5rem] text-center font-semibold text-neutral-900"
          >
            {guests}
          </span>
          <button
            type="button"
            aria-label="increment guests"
            disabled={guests >= 10 || submitting}
            onClick={() => {
              const next = guests + 1;
              setGuests(next);
              submit({ guests: next });
            }}
            className="w-11 h-11 rounded-full bg-stone-200 text-neutral-900 disabled:opacity-30"
          >
            +
          </button>
        </div>
      </div>
      <div className="flex flex-col gap-1 text-sm text-neutral-700">
        <div className="flex items-center justify-between">
          <label htmlFor="rsvp-note">Note</label>
          <span aria-live="polite" className="text-xs">
            {noteState === "saving" && (
              <span className="text-neutral-600">Saving…</span>
            )}
            {noteState === "saved" && (
              <span className="text-emerald-600">Saved ✓</span>
            )}
          </span>
        </div>
        <input
          id="rsvp-note"
          ref={noteRef}
          type="text"
          maxLength={100}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
            if (noteState === "saved") setNoteState("idle");
          }}
          onBlur={saveNote}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          placeholder="e.g., running 15 min late"
          aria-describedby="rsvp-note-hint"
          className="rounded-md bg-stone-100 border border-stone-500 px-3 py-2 text-neutral-900"
        />
        <span id="rsvp-note-hint" className="sr-only">
          Press Enter or tab away to save.
        </span>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <ConfirmDialog
        open={pendingStatus !== null}
        title={
          status && pendingStatus
            ? `You're currently ${STATUS_LABEL[status]}. Switch to ${STATUS_LABEL[pendingStatus]}?`
            : ""
        }
        confirmLabel={pendingStatus ? `Switch to ${STATUS_LABEL[pendingStatus]}` : ""}
        cancelLabel={status ? `Keep ${STATUS_LABEL[status]}` : "Cancel"}
        onConfirm={confirmStatusChange}
        onCancel={() => setPendingStatus(null)}
      />
    </section>
  );
}
