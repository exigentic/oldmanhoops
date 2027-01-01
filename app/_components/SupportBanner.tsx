import { SUPPORT_EMOJI, SUPPORT_TEXT, SUPPORT_URL } from "@/lib/support";

/** Slim strip for the top of a page; negative margins cancel <main>'s `p-6 pt-8`. */
export function SupportBanner() {
  return (
    <div className="self-stretch -mx-6 -mt-8 border-b border-stone-400 bg-stone-200 px-4 py-1.5 text-center text-xs text-neutral-600">
      <span aria-hidden="true">{SUPPORT_EMOJI}</span>{" "}
      <a
        href={SUPPORT_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="underline hover:text-neutral-900"
      >
        {SUPPORT_TEXT}
      </a>
    </div>
  );
}
