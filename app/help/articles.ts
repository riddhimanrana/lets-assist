export const sections = {
  "getting-started": "Getting started",
  projects: "Projects",
  organizations: "Organizations",
  schools: "Schools & CSF",
  certificates: "Certificates",
  account: "Account & privacy",
  "data-export": "Data export",
} as const;

export type HelpSection = keyof typeof sections;
interface Article {
  id: string;
  section: HelpSection;
  title: string;
  keywords?: string;
  steps: readonly string[];
  action?: readonly [label: string, href: string];
}

// Each search result targets the same article that supplies its text.
export const articles = [
  {
    section: "getting-started",
    id: "getting-started-welcome",
    title: "Welcome to Let's Assist",
    keywords: "quick start key features",
    steps: ["Find your first shift or bring a team together to run an event."],
  },
  {
    section: "getting-started",
    id: "getting-started-account",
    title: "Set up your account",
    keywords: "register sign up log in verification password email",
    steps: [
      "Use an email address you can check. If you received an invitation by email, use that address.",
      "Follow the verification instructions, then check your name in Profile before volunteering. Organizers use it to find you at check-in.",
      "Visit Notifications to choose which updates you receive.",
    ],
    action: ["Create an account", "/signup"],
  },
  {
    section: "account",
    id: "account-profile",
    title: "Choose who can see your profile",
    keywords:
      "privacy member list directory hide public private name photo visitor",
    steps: [
      "In Profile, choose Private, My organizations or Public under Profile visibility. Select Save visibility to confirm.",
      "Use View as visitor to check what someone outside your groups can see. Your account email and phone number stay off your profile page.",
      "Check Public member lists separately. Each group needs to allow public listings, and you can withdraw your permission even when a directory is closed. This keeps your membership and hours in place.",
    ],
    action: ["Review profile privacy", "/account/profile"],
  },
  {
    section: "account",
    id: "account-notifications",
    title: "Change email and in-app notifications",
    keywords:
      "unsubscribe opt out alerts preferences reminders stop messages announcements",
    steps: [
      "In Notifications, choose your topics and whether to allow optional email. Select Save changes. Important account and security messages are separate.",
      "To stop invitations from a particular group, open its preferences under Event announcements. To receive invitations, subscribe there and turn on Email updates and Project updates.",
      "If settings changed in another tab, reload and review the current choices before saving again.",
    ],
    action: ["Open notification settings", "/account/notifications"],
  },
  {
    section: "account",
    id: "account-content",
    title: "Hide organization posts on Home or your dashboard",
    keywords: "home feed cards updates personal preferences sections",
    steps: [
      "Open Organization content to see the sections offered by your active organizations and where each appears.",
      "Turn off one source to hide its cards across the listed organizations, or hide everything at once. Each switch saves automatically.",
      "Turning all sections back on restores your individual choices. Your memberships and event email settings stay the same.",
    ],
    action: ["Choose what appears on Home", "/account/plugins"],
  },
  {
    section: "getting-started",
    id: "getting-started-navigation",
    title: "Find your projects, shifts and hours",
    steps: [
      "Browse opportunities on Home when signed in. Visitors can browse under Upcoming projects.",
      "Open My projects to revisit a signup, manage a project you created or resume a draft.",
      "Open Volunteer dashboard for upcoming shifts, your hours, goals and exports. Open Organizations for team tools.",
    ],
    action: ["Open projects", "/projects"],
  },
  {
    section: "getting-started",
    id: "getting-started-first-steps",
    title: "Sign up for your first shift",
    keywords:
      "volunteer near me opportunity openings availability map time slot register",
    steps: [
      "Search for a project, place or organization. Try a date filter and check the available spots.",
      "Open a project and read the location, time zone and requirements. Choose a shift and complete the signup, including any required waiver.",
      "Check the signup status before you go. Pending means the organizer still needs to review it.",
    ],
    action: ["Explore projects", "/projects"],
  },
  {
    section: "getting-started",
    id: "getting-started-guest",
    title: "Use a guest signup or find your receipt",
    keywords: "anonymous without account confirmation email cancel",
    steps: [
      "If the project offers guest signup, enter an email you can access and complete the confirmation steps.",
      "Keep the receipt link private. Open it to check your shifts or cancel when cancellation is available.",
      "If the receipt is missing, check your spam folder and confirm the address with the organizer before signing up again.",
    ],
    action: ["Get help with a receipt", "/contact#support"],
  },
  {
    section: "projects",
    id: "projects-creating",
    title: "Create a project from a template",
    keywords:
      "start event schedule shifts roles one day multi-day school fair food drive park cleanup",
    steps: [
      "Start a new project or open Create project from the organization you manage. Check who will publish it.",
      "Choose a template or start from scratch. Replace the example details, then set the date, time zone, location and capacity for each shift.",
      "Choose signup only or track hours. Review visibility, check-in and any waiver before publishing. Open Drafts to resume later.",
    ],
    action: ["Create project", "/projects/create"],
  },
  {
    section: "projects",
    id: "projects-visibility",
    title: "Share a project with the right people",
    keywords: "private invite unlisted secret link public trusted member",
    steps: [
      "Check the publishing options available to your account and organization. Public projects can appear in search.",
      "Anyone with an unlisted link may be able to open it. Use organization-only access when membership is required and the option is available.",
      "Review the published page, then copy the project link for your volunteers. A link alone does not reserve a place.",
    ],
    action: ["Manage your projects", "/projects?tab=created"],
  },
  {
    section: "projects",
    id: "projects-calendar",
    title: "Add a shift to your calendar",
    keywords: "Google Apple Outlook iCal download ics reminder",
    steps: [
      "Use the calendar download for the shift you want. A tentative calendar entry does not complete your signup.",
      "For a confirmed signup, open the shift on your dashboard and import the downloaded file into your calendar. You can do this without connecting Google.",
      "Check the project for changes. A downloaded file will not update itself if the organizer moves the shift.",
    ],
    action: ["View upcoming shifts", "/dashboard"],
  },
  {
    section: "projects",
    id: "projects-cancel",
    title: "Cancel a signup or change shifts",
    keywords: "reschedule remove withdraw cancel reservation",
    steps: [
      "Open My projects and choose the Volunteering for tab and find your project. If you registered as a guest, use your receipt link.",
      "Find the shift by its date and time. Check availability for another shift before cancelling, since your place can be taken.",
      "Confirm the cancellation and check the updated status. Contact the organizer if a correction is needed after attendance.",
    ],
    action: ["Find your signup", "/projects?tab=volunteering"],
  },
  {
    section: "projects",
    id: "projects-tracking",
    title: "Record attendance and check out",
    keywords: "track hours qr code scan manual check in",
    steps: [
      "Check whether the organizer is tracking hours. Signup-only events record participation plans without awarding verified hours.",
      "At the event, follow the organizer’s check-in instructions. You may need to scan a QR code or check in with a person.",
      "Follow the checkout instructions before you leave. If a time is wrong, tell the organizer which shift you attended and when.",
    ],
    action: ["Find your project", "/projects"],
  },
  {
    section: "projects",
    id: "projects-live-attendance",
    title: "Check people in at an event",
    keywords:
      "organizer roster manual late checkout shift end print approval guest confirmation",
    steps: [
      "Open Attendance on a project that tracks hours. Each shift opens for manual check-in two hours before it starts. Projects with automatic attendance are view-only here.",
      "Search by name, email or phone. Tap a count to narrow the list. Pending signups need approval or guest confirmation before check-in.",
      "Choose Check in on arrival and Check out on departure. After a shift ends, Use shift end records the scheduled end time. For a different time, open Hours and review the record.",
      "Print attendance includes all matches across pages. Clear the filters first for the whole roster. Keep printed names and contact details private.",
    ],
    action: ["Find your event", "/projects?tab=created"],
  },
  {
    section: "projects",
    id: "projects-management",
    title: "Manage signups and publish volunteer hours",
    keywords:
      "approval review roster check out attendance organizer volunteer hours missing",
    steps: [
      "Open your project and review Signups, including pending requests. Use Attendance on the day of the event.",
      "For projects that track hours, check each volunteer’s attendance, correct missing times and review the credited duration.",
      "Open Hours and review the records before you publish. Volunteers can then see published hours and certificates.",
    ],
    action: ["Open projects you created", "/projects?tab=created"],
  },
  {
    section: "projects",
    id: "projects-certificates",
    title: "Find missing hours after an event",
    steps: [
      "Check whether the project tracked hours and whether you used an account or a guest email.",
      "Look in All hours on the dashboard or open the guest receipt. A signup confirmation alone does not verify service.",
      "Ask the organizer to check the shift and publication status. Include the project, date and time so they can locate your record.",
    ],
    action: ["Check your hours", "/dashboard"],
  },
  {
    section: "projects",
    id: "projects-csv",
    title: "Record service from outside Let’s Assist",
    keywords:
      "self reported add manual hours import spreadsheet csv previous work",
    steps: [
      "Open Volunteer dashboard and choose Add self-reported hours. Enter the service details and check the dates and duration.",
      "Review the entry in All hours. Self-reported records are labeled separately from hours published by organizers.",
      "To make a spreadsheet, use Export. The file keeps the self-reported label.",
    ],
    action: ["Open dashboard", "/dashboard"],
  },
  {
    section: "organizations",
    id: "organizations-volunteers",
    title: "Join with a code or invitation",
    keywords: "join organization club team email six digit 6-digit link",
    steps: [
      "Sign in, open Organizations and choose Join with code. Enter the six digits from the administrator, check the group and account, then choose Join organization. A join link opens the same review.",
      "Open your email invitation and sign in with the invited address. If you’re signed in to the wrong account, choose Switch account. This signs you out of this browser and brings you back to the invitation after sign-in. Check the organization and role before accepting.",
      "Ask an administrator for a new invitation if the link has expired. Joining a group does not sign you up for its projects.",
    ],
    action: ["Open organizations", "/organization"],
  },
  {
    section: "organizations",
    id: "organizations-admins",
    title: "Create an organization and invite your team",
    keywords:
      "group setup onboarding trusted member invitations staff bulk import email",
    steps: [
      "Search for your organization first. If it already exists, ask its administrator for an invitation.",
      "To start a new group, apply for Trusted Member access. After approval, choose Create organization and enter your group’s details.",
      "Follow the setup checklist on Overview. In Settings, open Invitations to add teammates. Confirm the email and role before sending.",
    ],
    action: ["Start an organization", "/organization/create"],
  },
  {
    section: "organizations",
    id: "organizations-benefits",
    title: "Publish a project for your organization",
    keywords: "group event organizer benefits staff",
    steps: [
      "Open Organizations and use the management filter to find a group you manage.",
      "Open the group’s Projects tab, choose Create project and confirm the organization as publisher. Check the audience before sharing.",
      "Return to Projects to find upcoming events. Authorized organizers can use the shortcuts to manage signups, attendance and hours.",
    ],
    action: ["Find your organization", "/organization"],
  },
  {
    section: "organizations",
    id: "organizations-roles",
    title: "Understand member, staff and admin access",
    keywords: "permissions role administrator missing manage",
    steps: [
      "Members can find projects available to them. Staff have additional tools for coordinating volunteers and reviewing activity.",
      "Administrators manage membership and settings, including invitations and plugin access. Pick the smallest role someone needs.",
      "If a control is missing, check which account and organization you opened, then ask an administrator to review your role.",
    ],
    action: ["Find your group", "/organization"],
  },
  {
    section: "organizations",
    id: "organizations-plugins",
    title: "Review plugins and organization updates",
    keywords:
      "install add-on remove update permissions marketplace data access settings hide home dashboard content",
    steps: [
      "As an administrator, open your organization’s Settings and choose Plugins. Available tools depend on the group’s access.",
      "Open a plugin’s details to review what it does and what data it uses. Check the status before installing or changing it. Some tools require additional approval or setup.",
      "To hide updates for yourself, use Organization content in your account. This leaves your membership and the group’s installation unchanged.",
    ],
    action: ["Manage your organization content", "/account/plugins"],
  },
  {
    section: "organizations",
    id: "organization-data-management",
    title: "Find a member’s hours",
    keywords: "export member data directory csv reports",
    steps: [
      "With staff or administrator access, open your organization’s Members tab and search for the volunteer.",
      "Open their details and choose the dates you need. Check that you selected the right member and organization before exporting.",
    ],
    action: ["Open organizations", "/organization"],
  },
  {
    section: "organizations",
    id: "organization-verification",
    title: "Find a verified organization",
    keywords: "badge trust verification",
    steps: [
      "Search the directory by name or @handle. Use the verified filter to narrow the results.",
      "Check the organization’s page and contact details before joining. The organization badge and verification of an individual’s hours are separate.",
    ],
    action: ["Search the directory", "/organization"],
  },
  {
    section: "certificates",
    id: "certificates-understanding",
    title: "Tell verified and self-reported service apart",
    keywords: "certificate types official",
    steps: [
      "For a project that tracks hours, an organizer reviews attendance and publishes the credited service.",
      "Hours you enter yourself are labeled self-reported. Ask the recipient which types of records they accept before submitting.",
    ],
    action: ["View your hours", "/dashboard"],
  },
  {
    section: "certificates",
    id: "certificates-viewing",
    title: "Open a volunteer certificate",
    keywords: "view certificates service proof",
    steps: [
      "Sign in with the account used for the project. Open Certificates and select the service record you need.",
      "Review your name, project, service date and credited duration. Contact the organizer if a published record needs correction.",
    ],
    action: ["Open certificates", "/certificates"],
  },
  {
    section: "certificates",
    id: "certificates-sharing",
    title: "Share, verify or print a certificate",
    keywords: "pdf download verification link public school",
    steps: [
      "Open the individual certificate and review the information visible to someone with its link.",
      "Copy that page’s address for the intended recipient, or use Print and choose Save as PDF if your device offers it.",
      "Recipients can check the record details and verification status on the certificate page. Keep guest receipts and account links private.",
    ],
    action: ["Choose a certificate", "/certificates"],
  },
  {
    section: "certificates",
    id: "certificates-export",
    title: "Prepare a school service report",
    keywords: "export certificate data date range spreadsheet csv requirements",
    steps: [
      "Confirm the required dates and whether your school accepts self-reported service.",
      "In Volunteer dashboard, choose Export. Set the service dates and record types, then check the preview before downloading.",
      "If your school requires individual certificates, include the requested records separately.",
    ],
    action: ["Open dashboard", "/dashboard"],
  },
  {
    section: "data-export",
    id: "data-export-personal",
    title: "Export volunteer hours to CSV",
    keywords: "personal data download spreadsheet excel date range",
    steps: [
      "In Volunteer dashboard, open All hours. Search for a project or organization and choose the service dates you need.",
      "Switch to Export. Your search and dates carry over. Choose which record types to include and check the match count.",
      "Download the CSV. The preview shows a sample for long lists, while the file includes all matching entries. Clear the filters to start again.",
    ],
    action: ["Open dashboard", "/dashboard"],
  },
  {
    section: "data-export",
    id: "data-export-organization",
    title: "Export member data for an organization",
    keywords:
      "staff administrator organization hours report csv download spreadsheet",
    steps: [
      "Open the correct organization and choose Members. The group export requires staff or administrator access.",
      "Set the date range and wait for the hours to load. Use an individual’s details if you only need their record.",
      "Check the file before sharing it. Send member details only to people authorized to receive them.",
    ],
    action: ["Choose an organization", "/organization"],
  },
  {
    section: "data-export",
    id: "data-export-analytics",
    title: "Read your activity chart and goals",
    keywords: "analytics statistics trends progress month total dashboard",
    steps: [
      "Open the dashboard to see service by month. A shift counts toward the month you volunteered, even if the certificate arrived later.",
      "Review the time period and hour types before comparing totals with an export. Use All hours to check individual entries.",
    ],
    action: ["Review your activity", "/dashboard"],
  },
] as const satisfies readonly Article[];
