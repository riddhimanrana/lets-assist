// Fixed names and DDL shared by install, ownership checks, and teardown.
// Trigger names on a relation are unique. A second release cannot adopt them.
export const guardFunction = "private.reject_organization_change()";
export const acceptanceFunction =
  "public.accept_organization_invitation(uuid,uuid)";
const memberships = [
  "public.organization_members",
  "public.organization_invitations",
  "public.organization_autojoin_suppressions",
];
export const guardRelations = ["public.organizations", ...memberships];
const guardedSettings = [
  "join_code",
  "auto_join_domain",
  "staff_join_token",
  "staff_join_token_created_at",
  "staff_join_token_expires_at",
  "staff_join_token_issued_by",
];
const settingsTuple = (row) =>
  "(" + guardedSettings.map((column) => row + "." + column).join(", ") + ")";
const triggers = [
  ...memberships.map((table) => ({
    table,
    name: "review_org_write_hold",
    events: "INSERT OR UPDATE OR DELETE",
    condition: "FOR EACH ROW",
  })),
  ...guardRelations.map((table) => ({
    table,
    name: "review_org_truncate_hold",
    events: "TRUNCATE",
    condition: "FOR EACH STATEMENT",
  })),
  {
    table: "public.organizations",
    name: "review_org_lifecycle_hold",
    events: "INSERT OR DELETE",
    condition: "FOR EACH ROW",
  },
  {
    table: "public.organizations",
    name: "review_org_settings_hold",
    events: "UPDATE",
    condition: `FOR EACH ROW WHEN (${settingsTuple("OLD")} IS DISTINCT FROM ${settingsTuple("NEW")})`,
  },
];

export const sqlLiteral = (value) => "'" + value.replaceAll("'", "''") + "'";
export const releaseMark = (releaseId, phase) =>
  sqlLiteral(`lets-assist:organization-cutover:741:${phase}:${releaseId}`);

export function installGuardSql(releaseId) {
  const mark = releaseMark(releaseId, "guard");
  return `CREATE FUNCTION ${guardFunction} RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Organization membership changes are temporarily paused.' USING ERRCODE = '55006';
END;
$$;
REVOKE ALL ON FUNCTION ${guardFunction} FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION ${guardFunction} TO postgres;
COMMENT ON FUNCTION ${guardFunction} IS ${mark};
${triggers
  .map(
    ({
      table,
      name,
      events,
      condition,
    }) => `CREATE TRIGGER ${name} BEFORE ${events} ON ${table} ${condition} EXECUTE FUNCTION ${guardFunction};
ALTER TABLE ${table} ENABLE ALWAYS TRIGGER ${name};
COMMENT ON TRIGGER ${name} ON ${table} IS ${mark};`,
  )
  .join("\n")}`;
}

export const removeGuardSql = [
  ...triggers.map(({ table, name }) => `DROP TRIGGER ${name} ON ${table};`),
  `DROP FUNCTION ${guardFunction} RESTRICT;`,
].join("\n");

// The full schema inventory checks every trigger's definition and enabled mode.
// Also inspect dependencies outside its application namespaces and require the
// release's durable ownership mark on each individual trigger.
export function guardOwnershipSql(releaseId) {
  const mark = releaseMark(releaseId, "guard");
  const oid = `pg_catalog.to_regprocedure('${guardFunction}')`;
  return `pg_catalog.obj_description(${oid}, 'pg_proc') = ${mark}
  AND (SELECT count(*) = 9
       AND bool_and(pg_catalog.obj_description(t.oid, 'pg_trigger') IS NOT DISTINCT FROM ${mark})
       FROM pg_catalog.pg_trigger t WHERE t.tgfoid = ${oid})`;
}
