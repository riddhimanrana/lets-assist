/**
 * PostgREST `or` filter for projects that count as published.
 *
 * `projects.workflow_status` is nullable, and the database treats `NULL` as
 * published (see the projects RLS policies and
 * `supabase/migrations/20261011104000_active_project_membership_boundaries.sql`).
 * An equality filter on `"published"` silently drops those legacy rows, so
 * readers that list published projects use this predicate instead.
 */
export const PUBLISHED_WORKFLOW_FILTER =
  "workflow_status.is.null,workflow_status.eq.published";
