CREATE FUNCTION public.submit_typography_feedback(p_owner text, p_report jsonb)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
  recorded_at timestamptz;
  feedback_id uuid;
BEGIN
  -- The quota read needs a fresh snapshot after competing inserts commit.
  PERFORM pg_advisory_xact_lock(hashtextextended('chromo:typography-feedback:' || p_owner, 0));
  recorded_at := clock_timestamp();

  INSERT INTO public.typography_feedback (owner, report, created_at)
  SELECT p_owner, p_report, recorded_at
  WHERE (
    SELECT count(*) FROM public.typography_feedback
    WHERE owner = p_owner AND created_at > recorded_at - interval '1 hour'
  ) < 10
  RETURNING id INTO feedback_id;

  RETURN feedback_id;
END;
$$;
