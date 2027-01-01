import type { RsvpStatus } from "@/lib/scoreboard";

/** One-line meaning of each RSVP choice, shared by the site and the reminder email. */
export const RSVP_HINTS: Record<RsvpStatus, string> = {
  in: "I'll play if we get enough",
  maybe: "Don't know yet if I can make it",
  out: "Can't make it",
};
