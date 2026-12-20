export type OrganizationIdentity = {
  id: string;
  username: string | null;
  name: string;
  logo_url: string | null;
};
type CertificateIdentity = {
  organization_name: string | null;
  projects?: {
    organizations?: OrganizationIdentity | OrganizationIdentity[] | null;
  } | null;
};

/** Only use the club joined to this project when its name matches the certificate snapshot. */
export function dashboardOrganizationIdentity(
  certificate: CertificateIdentity,
) {
  const orgs = certificate.projects?.organizations;
  const org = Array.isArray(orgs) ? (orgs.length === 1 ? orgs[0] : null) : orgs;
  return org?.id && org.name === certificate.organization_name ? org : null;
}
