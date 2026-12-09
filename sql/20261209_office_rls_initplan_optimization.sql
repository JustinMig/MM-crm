-- Preserve both existing SELECT policies and their role/access rules while
-- evaluating the request's stable auth.uid() once rather than for every row.
-- Source: production pg_policies inspection on 2026-12-09.

ALTER POLICY medicare_commission_events_select
ON public.medicare_commission_events
USING (
  (assigned_agent_id = (SELECT auth.uid()))
  OR EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = (SELECT auth.uid())
      AND p.agency_id = medicare_commission_events.agency_id
      AND p.active = true
      AND p.role = 'manager'::text
  )
);

ALTER POLICY ringcentral_office_voicemail_staff_select
ON public.ringcentral_office_voicemails
USING (
  hidden_at IS NULL
  AND EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = (SELECT auth.uid())
      AND p.agency_id = ringcentral_office_voicemails.agency_id
      AND p.active IS TRUE
  )
);
