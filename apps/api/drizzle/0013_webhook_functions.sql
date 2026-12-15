-- The webhook worker runs outside any request, so it can't see accounts'
-- rows through row-level security. These two functions are all it gets
-- across accounts: which accounts have work due, and pruning old events.
-- Everything else (reading events, sending, recording results) runs inside
-- each account's own RLS context.
--
-- Accounts come back longest-waiting first (by their oldest due event or
-- delivery), so a busy account can't keep the others at the back of the line.
CREATE FUNCTION "app"."webhook_due_users"(p_now timestamptz, p_settled timestamptz, p_limit integer)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT u.user_id FROM (
    SELECT e.user_id, e.created_at AS due FROM app.webhook_events e
    WHERE e.processed_at IS NULL AND e.created_at <= p_settled
    UNION ALL
    SELECT d.user_id, d.next_attempt_at AS due FROM app.webhook_deliveries d
    WHERE d.status = 'pending' AND d.next_attempt_at <= p_now
  ) u
  GROUP BY u.user_id
  ORDER BY min(u.due), u.user_id
  LIMIT p_limit;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."webhook_due_users"(timestamptz, timestamptz, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."webhook_due_users"(timestamptz, timestamptz, integer) TO mt_api;
--> statement-breakpoint
-- Events (and with them their deliveries) older than the retention period.
-- Retries end within about a day, so anything this old is finished. With
-- p_drop_pending (webhooks turned off on the server), events not yet built
-- go too, so they don't arrive as a stale burst when webhooks come back on.
CREATE FUNCTION "app"."webhook_prune"(p_before timestamptz, p_drop_pending boolean)
RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  WITH gone AS (
    DELETE FROM app.webhook_events e
    WHERE e.created_at < p_before OR (p_drop_pending AND e.processed_at IS NULL)
    RETURNING 1
  )
  SELECT count(*)::integer FROM gone;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."webhook_prune"(timestamptz, boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."webhook_prune"(timestamptz, boolean) TO mt_api;
