import Link from "next/link";
import { ArrowRight, Plus } from "lucide-react";

import { PageHeader } from "@/components/layout/PageHeader";
import { ProjectsInfiniteScroll } from "@/components/projects/ProjectsInfiniteScroll";
import { buttonVariants } from "@/components/ui/button-variants";
import { createProjectSignupHref, discovery } from "@/lib/i18n/discovery";
import { localizedHref, type Locale } from "@/lib/i18n/locale";

const en = {
  title: "Upcoming volunteer projects",
  description:
    "Find an open project, choose a shift, and sign up. Organizers can start a project of their own.",
  volunteer: "Sign up to volunteer",
  getStarted: "Ways to get started",
  shift: {
    title: "Find a shift",
    description: "Choose an open public project below.",
  },
  groups: {
    title: "Explore groups",
    description: "See organization profiles and their projects.",
  },
  own: {
    title: "Create your own",
    description: "Set up a project and share its link.",
  },
  openProjects: "Open public projects",
  openDescription:
    "If this list is quiet, an organizer may still have an unlisted or organization-only project to share with you. Ask for their direct link or explore organizations.",
};

const pageCopy: Record<Locale, typeof en> = {
  en,
  es: {
    title: "Próximos proyectos de voluntariado",
    description:
      "Busca un proyecto con plazas disponibles, elige un turno e inscríbete. Si organizas actividades, puedes crear tu propio proyecto.",
    volunteer: "Inscribirme como voluntario",
    getStarted: "Cómo empezar",
    shift: {
      title: "Buscar un turno",
      description:
        "Elige un proyecto público de la lista con plazas disponibles.",
    },
    groups: {
      title: "Explorar grupos",
      description:
        "Consulta los perfiles de las organizaciones y sus proyectos.",
    },
    own: {
      title: "Crear mi propio proyecto",
      description: "Crea un proyecto y comparte el enlace.",
    },
    openProjects: "Proyectos públicos con plazas disponibles",
    openDescription:
      "Algunos proyectos solo se comparten por enlace o con miembros de una organización. Si no encuentras lo que buscas, pide el enlace a quien organiza el proyecto o explora las organizaciones.",
  },
  zh: {
    title: "即将开展的志愿服务项目",
    description:
      "查找还有名额的项目，选择班次并报名。组织者也可以发起自己的项目。",
    volunteer: "报名成为志愿者",
    getStarted: "如何参与",
    shift: {
      title: "查找班次",
      description: "从下方选择一个还有名额的公开项目。",
    },
    groups: {
      title: "浏览组织",
      description: "查看各个组织的介绍和志愿服务项目。",
    },
    own: { title: "发起自己的项目", description: "创建项目并分享链接。" },
    openProjects: "开放报名的公开项目",
    openDescription:
      "有些项目只能通过链接访问，或仅向组织成员开放。如果在这里找不到合适的项目，可以向组织者索取链接，或浏览各个组织。",
  },
};

export function ProjectsPageContent({ locale }: { locale: Locale }) {
  const copy = pageCopy[locale];
  const createHref = createProjectSignupHref(locale);
  const links = [
    { href: "#open-projects", ...copy.shift },
    { href: localizedHref("/organization", locale), ...copy.groups },
    { href: createHref, ...copy.own },
  ];

  return (
    <div className="mx-auto min-h-screen w-full max-w-screen-2xl px-4 py-8 sm:px-6">
      <PageHeader
        title={copy.title}
        description={copy.description}
        className="mb-6"
      />
      <div className="mb-8 flex flex-wrap gap-3">
        <Link
          href={localizedHref("/signup", locale)}
          className={buttonVariants({ size: "lg" })}
        >
          {copy.volunteer} <ArrowRight aria-hidden="true" className="size-4" />
        </Link>
        <Link
          href={createHref}
          className={buttonVariants({ size: "lg", variant: "outline" })}
        >
          <Plus aria-hidden="true" className="size-4" />{" "}
          {discovery[locale].create}
        </Link>
      </div>
      <nav
        aria-label={copy.getStarted}
        className="mb-8 grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3"
      >
        {links.map(({ href, title, description }) => (
          <Link
            key={href}
            href={href}
            className="bg-background p-4 transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
          >
            <span className="block text-sm font-semibold">{title}</span>
            <span className="mt-1 block text-sm text-muted-foreground">
              {description}
            </span>
          </Link>
        ))}
      </nav>
      <div id="open-projects" className="mb-4 scroll-mt-24">
        <h2 className="text-xl font-semibold tracking-tight">
          {copy.openProjects}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {copy.openDescription}
        </p>
      </div>
      <ProjectsInfiniteScroll locale={locale} />
    </div>
  );
}
