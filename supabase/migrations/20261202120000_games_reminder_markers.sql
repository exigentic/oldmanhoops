-- Reminder dedupe markers for Vercel Schedules (at-least-once delivery).
-- reminder_claimed_at: set atomically by the sender just before it calls the
--   email provider; reclaimable after a timeout so a killed invocation self-heals.
-- reminder_sent_at: set once the provider accepted the batch.
ALTER TABLE public.games
  ADD COLUMN reminder_claimed_at timestamptz NULL,
  ADD COLUMN reminder_sent_at   timestamptz NULL;

-- Atomic claim using the DB clock. Returns true iff this caller now owns the claim.
CREATE FUNCTION public.claim_game_reminder(
  p_game_id uuid,
  p_reclaim_after interval DEFAULT interval '5 minutes'
) RETURNS boolean
LANGUAGE sql
SET search_path = public
AS $$
  WITH c AS (
    UPDATE public.games
       SET reminder_claimed_at = now()
     WHERE id = p_game_id
       AND reminder_sent_at IS NULL
       AND (reminder_claimed_at IS NULL OR reminder_claimed_at < now() - p_reclaim_after)
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM c);
$$;

-- Release a claim after a definite (not-accepted) send failure.
CREATE FUNCTION public.release_game_reminder(p_game_id uuid) RETURNS void
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE public.games
     SET reminder_claimed_at = NULL
   WHERE id = p_game_id AND reminder_sent_at IS NULL;
$$;

-- Record that the provider accepted the batch.
CREATE FUNCTION public.mark_game_reminder_sent(p_game_id uuid) RETURNS void
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE public.games
     SET reminder_sent_at = now()
   WHERE id = p_game_id;
$$;

-- Server-only: Supabase default privileges grant EXECUTE to anon/authenticated,
-- so revoke explicitly and grant only to service_role.
REVOKE EXECUTE ON FUNCTION
  public.claim_game_reminder(uuid, interval),
  public.release_game_reminder(uuid),
  public.mark_game_reminder_sent(uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.claim_game_reminder(uuid, interval),
  public.release_game_reminder(uuid),
  public.mark_game_reminder_sent(uuid)
TO service_role;
