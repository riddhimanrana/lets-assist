// The public SignUpGenius pages the provider column was checked against.
const PROVIDER_SOURCES_CHECKED = "December 18, 2026";
const providerSources = [
  {
    label: "Hours report",
    href: "https://support.signupgenius.com/hc/en-us/articles/29670376445335-Track-Volunteer-Hours-with-a-Report",
  },
  {
    label: "Ticket scans",
    href: "https://support.signupgenius.com/hc/en-us/articles/41832909503511-Scan-QR-Code-Tickets",
  },
  {
    label: "Dashboard",
    href: "https://support.signupgenius.com/hc/en-us/articles/40622691672471-Welcome-to-the-New-SignUpGenius-Dashboard",
  },
  {
    label: "Admin roles",
    href: "https://support.signupgenius.com/hc/en-us/articles/29465884917271-Add-a-Sign-Up-Administrator",
  },
  {
    label: "Calendar feeds",
    href: "https://support.signupgenius.com/hc/en-us/articles/29572712350871-Manage-Calendar-Subscriptions",
  },
  {
    label: "Time slots",
    href: "https://support.signupgenius.com/hc/en-us/articles/29443862209175-Add-New-Dates-and-Times",
  },
  {
    label: "Waivers",
    href: "https://support.signupgenius.com/hc/en-us/articles/41311877934231-Create-a-Form-or-Waiver",
  },
  {
    label: "Email confirmations",
    href: "https://www.signupgenius.com/sign-ups",
  },
  {
    label: "Plans",
    href: "https://www.signupgenius.com/resources/signupgenius-cost",
  },
];

export function ComparisonSources() {
  return (
    <p
      id="comparison-sources"
      className="mt-3 px-1 text-xs leading-relaxed text-muted-foreground"
    >
      We checked these SignUpGenius guides on {PROVIDER_SOURCES_CHECKED}. Plans
      can change.{" "}
      {providerSources.map((source, i) => (
        <span key={source.href}>
          {i > 0 ? ", " : null}
          <a
            href={source.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-foreground underline underline-offset-4 hover:no-underline"
          >
            {source.label}
          </a>
        </span>
      ))}
      .
    </p>
  );
}
