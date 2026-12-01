-- Optional Supabase Realtime publication setup for Togetherly
-- Run after 001_initial_schema.sql if enabling live workspace sync on Supabase Free tier.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE tasks, calendar_events, notifications, activity_logs;
  END IF;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
