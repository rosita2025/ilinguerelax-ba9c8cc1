DROP POLICY IF EXISTS "Anyone can insert funnel events" ON public.funnel_events;
CREATE POLICY "Anyone can insert funnel events" ON public.funnel_events
FOR INSERT TO anon, authenticated
WITH CHECK (
  event_name IS NOT NULL AND length(event_name) BETWEEN 1 AND 100
  AND (provider IS NULL OR lower(provider) <> 'hotmart')
);