# Let's Assist

Let's Assist is a comprehensive online volunteering platform that helps organizations and high school CSF programs manage, automatically track, and coordinate volunteering activities for students and communities. It simplifies the process for organizations to create and manage volunteer events, track student contributions, and verify hours securely using QR codes.

Try it out at [lets-assist.com](https://lets-assist.com/)

## Video Demo

<https://github.com/user-attachments/assets/e4e3fcae-33c7-4de5-8aa9-8e502911abf1>

## Tech Stack

This project is built using the following technologies:

- [Next.js](https://nextjs.org/): React framework for SSR and static site generation.
- [Vercel](https://vercel.com/): Cloud platform for deployment and hosting.
- [Tailwind CSS](https://tailwindcss.com/): Utility-first CSS framework for rapid UI development.
- [PostHog](https://posthog.com/): Open-source product analytics platform.
- [shadcn/ui](https://ui.shadcn.com/): Reusable components built with Base UI and Tailwind CSS.
- [Supabase](https://supabase.com/): Open-source Firebase alternative with PostgreSQL database.
- [Catpuccin](https://catppuccin.com/): Soothing color palette for consistent theming.
- [Cloudflare](https://www.cloudflare.com/): Security, domain and performance optimization.
  And many other libraries...

## Development environments

This repository has two intentionally separate local database workflows:

- **Platform/shared local:** run `bun run supabase`, then `bun run dev:next` in a second terminal. This seeds fictional platform data and does not seed DVHS CSF.
- **Isolated DVHS CSF local:** run `bun run dev`. The launcher creates the dedicated namespaced CSF Supabase/Docker stack, seeds fictional CSF data, and starts Next.js.

Hosted `development` previews and Production are separate environments with separate proof requirements. A local green run is not evidence that either hosted environment is ready, and normal development work must not touch Production.

Start with the [documentation index](docs/README.md), [environment guide](docs/development/environments.md), and [testing guide](docs/development/testing.md). The detailed launcher safety rules remain in [`scripts/local-dev/README.md`](scripts/local-dev/README.md).

## Private Plugin Model (Not Open Source)

Core Let&apos;s Assist application code in this repository is open-source under GPL-3.0, but **organization-specific custom plugins are intentionally not open-sourced here**.

- Custom client plugins (for example, organization-specific workflows) are stored in **separate private repositories**.
- This repo only stores the platform-side plugin control plane and runtime registration hooks.
- Private plugin code is distributed as private packages/references and loaded into the runtime intentionally.
- Platform admins control rollout from `/admin/plugins` (catalog, entitlement, and force-update execution).
- Plugin rollout control is admin-dashboard driven (no environment-variable allowlist toggles).
- Organization pages render installed extensions such as `organization.overview.cards`. Guest receipts do not load plugin code or send guest details to extension hooks.
- Per-person targeting is configured from `/admin/plugins` via install configuration JSON (`organization_plugin_installs.configuration.targeting`).
- Organization admins control local install/update state from `/organization/[org]/settings`.

Private implementations are checked out through the `lib/plugins/private` submodule. DVHS CSF is active. Speech and Debate remains [archived reference code](docs/architecture/dv-speech-debate.md) and is not an app offering.

Production client-specific logic should remain in private repos and be imported into this app runtime, not developed directly in public source.

For implementation details and update/force-update operations, see:

- [`docs/development/private-plugins.md`](docs/development/private-plugins.md)

## FAQ

<details>
  <summary>What was your inspiration for Let's Assist?</summary>
  <br>
  A: My inspiration for this project actually came from when I went to Santa Cruz Beach and saw a whole ton of trash, scatter all over the beach, and geese getting stuck in it. As I was cleaning up the trash, I thought why don't I make an application so that our whole community can help to clean up something, instead of individual contributions. After I found out about high school volunteering requirements, I knew I could enter a completely untapped market of volunteers to help in their community.
  <br>
  <img src="https://github.com/user-attachments/assets/2e59f1c1-4500-46b1-804f-b5347dfe0b32" alt="Santa Cruz Beach Cleanup" width="500">
</details>

<details>
<summary>I thought you said this was a solo project, who are the other contributors?</summary>
  <br>
A: This is a solo project. Essentially as I was in the creation stage of letsassist, I saw a hackathon and I asked my friends if they wanted to come together to help. We created an initial prototype and submitted that but after that the group disbanded. This was an extremely rough first sketch and after the hackathon I deleted all of it and restarted from scratch with a completely new tech stack, new look, redo, and this version is an actually real useable product, with 5 to 10 times more features than the previous one ever did (you can check commit history to confirm this)
<br>

[Before](https://youtu.be/OTF20YUN25U?si=5pVTplgBM3Kz02OR) and [After](https://lets-assist.com/)
<br>

  <div style="display: flex; justify-content: space-between;">
    <img src="https://github.com/user-attachments/assets/dc18a87f-fdf1-4334-aa61-cc4dd9f89098" alt="Before Prototype" width="300">
    <img src="https://github.com/user-attachments/assets/b51cc020-bd2c-4d58-bf9a-11edeecac453" alt="After Redo" width="300">
  </div>
</details>

<details>
  <summary>What makes Let's Assist any different from SignUpGenius?</summary>
  <br>
  A: I created Let’s Assist for two main reasons. First, I wanted an easy way to find and browse volunteering opportunities in my community. Second, I needed a fast, efficient way to track my hours across all projects. Let’s Assist solves both issues because platforms like SignUpGenius aren’t designed specifically for volunteering. By addressing these problems, Let’s Assist enhances the experience for thousands of high school volunteers and improves our community with a more meaningful impact.
</details>

<details>
    <summary>Are you looking to bring more people on board?</summary>
    <br>
    A: Let's Assist is a solo project and I am not looking to bring anyone on board at this time.
</details>

## License

This project is licensed under the [GPL-3.0 License](LICENSE)

## Contact

For questions or feedback, please contact [support@lets-assist.com](mailto:support@lets-assist.com).
