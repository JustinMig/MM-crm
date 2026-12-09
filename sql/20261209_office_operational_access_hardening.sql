-- Candidate for separate review: this is a concrete access defect found during
-- the performance audit, not a latency optimization.
--
-- Production audit_log_archive currently has RLS disabled and full privileges
-- granted to anon/authenticated. The maintenance functions below are SECURITY
-- DEFINER with no internal actor authorization, yet both roles can execute them.
--
-- Confirmed application consumers use createAdminClient() only, behind existing
-- server authorization in app/api/system-health, app/api/admin/crm-to-crm/start,
-- and app/api/migration/portable-backup. There are no direct browser consumers,
-- and pg_cron is not installed. Retain those server/service-role paths.

ALTER TABLE public.audit_log_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.audit_log_archive FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.audit_log_archive TO service_role;

REVOKE EXECUTE ON FUNCTION public.crm_archive_audit_log(timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.crm_prune_operational_telemetry(timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.crm_storage_integrity(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.crm_archive_audit_log(timestamptz, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_prune_operational_telemetry(timestamptz, timestamptz)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_storage_integrity(uuid)
  TO service_role;
