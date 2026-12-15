-- The webhook worker runs outside any request, so it can't see accounts'
-- rows through row-level security. These two functions are all it gets
-- across accounts: which accounts have work due, and pruning old events.
-- Everything else (reading events, sending, recording results) runs inside
-- each account's own RLS context.
CREATE FUNCTION "app"."webhook_due_users"(p_now timestamptz, p_settled timestamptz, p_limit integer)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  SELECT u.user_id FROM (
    SELECT e.user_id FROM app.webhook_events e
    WHERE e.processed_at IS NULL AND e.created_at <= p_settled
    UNION
    SELECT d.user_id FROM app.webhook_deliveries d
    WHERE d.status = 'pending' AND d.next_attempt_at <= p_now
  ) u
  LIMIT p_limit;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."webhook_due_users"(timestamptz, timestamptz, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."webhook_due_users"(timestamptz, timestamptz, integer) TO mt_api;
--> statement-breakpoint
-- Events (and with them their deliveries) older than the retention period.
-- Retries end within about a day, so anything this old is finished.
CREATE FUNCTION "app"."webhook_prune"(p_before timestamptz)
RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = app, pg_temp AS $$
  WITH gone AS (DELETE FROM app.webhook_events e WHERE e.created_at < p_before RETURNING 1)
  SELECT count(*)::integer FROM gone;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."webhook_prune"(timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."webhook_prune"(timestamptz) TO mt_api;
