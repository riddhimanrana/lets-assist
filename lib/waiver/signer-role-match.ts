/** The signer role a label belongs to, from the label type's wording. */
export function getRelevantSignerRole(
  labelType: string,
  roles: { roleKey: string; label: string }[],
  defaultRole: string,
): string {
  if (roles.length <= 1) return defaultRole;

  const normalizedType = labelType.toLowerCase();

  // Parent/Guardian roles
  const parentTriggers = [
    "parent",
    "guardian",
    "father",
    "mother",
    "representative",
    "legal",
  ];
  const isParentLabel = parentTriggers.some((t) => normalizedType.includes(t));

  if (isParentLabel) {
    const parentRole = roles.find((r) =>
      parentTriggers.some(
        (t) =>
          r.roleKey.toLowerCase().includes(t) ||
          r.label.toLowerCase().includes(t),
      ),
    );
    if (parentRole) return parentRole.roleKey;
  }

  // Witness roles
  const witnessTriggers = ["witness"];
  const isWitnessLabel = witnessTriggers.some((t) =>
    normalizedType.includes(t),
  );
  if (isWitnessLabel) {
    const witnessRole = roles.find((r) =>
      witnessTriggers.some(
        (t) =>
          r.roleKey.toLowerCase().includes(t) ||
          r.label.toLowerCase().includes(t),
      ),
    );
    if (witnessRole) return witnessRole.roleKey;
  }

  return defaultRole;
}
