"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card, CardContent } from "@/components/ui/card";
import { HelpSearch } from "./HelpSearch";
import { articles, sections } from "./articles";
import { resolveHelpTarget } from "./search";
import { SchoolsSection } from "./sections/schools";

const [intro, ...guides] = articles;

function Welcome() {
  return (
    <Card>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <h2
            id={intro.id}
            tabIndex={-1}
            className="scroll-mt-24 text-lg font-semibold"
          >
            {intro.title}
          </h2>
          <p className="text-sm text-muted-foreground">{intro.steps[0]}</p>
        </div>
        <div className="space-y-2">
          <h3 className="font-medium">Quick start</h3>
          <div className="flex flex-col items-start gap-2">
            <Link
              href="/projects"
              className={buttonVariants({ variant: "outline" })}
            >
              Explore projects <ArrowRight aria-hidden data-icon="inline-end" />
            </Link>
            <Link
              href="/projects/create"
              className={buttonVariants({ variant: "outline" })}
            >
              Create a project <ArrowRight aria-hidden data-icon="inline-end" />
            </Link>
          </div>
        </div>
        <div className="space-y-2">
          <h3 className="font-medium">Key features</h3>
          <ul className="grid gap-2 text-sm">
            <li>
              <a
                className="underline underline-offset-4"
                href="#projects-calendar"
              >
                Add a shift to your calendar
              </a>
            </li>
            <li>
              <a
                className="underline underline-offset-4"
                href="#organizations-volunteers"
              >
                Join an organization
              </a>
            </li>
            <li>
              <a
                className="underline underline-offset-4"
                href="#data-export-personal"
              >
                Download your hours
              </a>
            </li>
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}

export function HelpGuide() {
  const [selection, setSelection] = useState({ id: "", revision: 0 });
  const { section, topic } = resolveHelpTarget(selection.id);
  const group = guides.filter((item) => item.section === section);
  const welcome = section === "getting-started";
  const openId =
    topic && topic !== intro.id ? topic : !welcome ? group[0]?.id : undefined;

  useEffect(() => {
    const sync = () =>
      setSelection((last) => ({
        id: location.hash.slice(1),
        revision: last.revision + 1,
      }));
    if (location.hash) sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  useEffect(() => {
    if (!selection.id) return;
    const element = document.getElementById(topic ?? section);
    element?.focus({ preventScroll: true });
    element?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [selection, section, topic]);

  function select(id: string) {
    if (location.hash === "#" + id) {
      setSelection((last) => ({ id, revision: last.revision + 1 }));
    } else {
      location.hash = id;
    }
  }

  return (
    <>
      <HelpSearch onSelect={select} />
      <nav
        aria-label="Help topics"
        className="flex flex-wrap gap-1 border-b pb-3"
      >
        {Object.entries(sections).map(([key, label]) => (
          <a
            href={"#" + key}
            key={key}
            aria-current={section === key ? "location" : undefined}
            className={buttonVariants({
              size: "sm",
              variant: section === key ? "secondary" : "ghost",
            })}
          >
            {label}
          </a>
        ))}
      </nav>
      <section
        id={section}
        tabIndex={-1}
        aria-label={sections[section]}
        key={selection.revision}
        className="grid min-w-0 scroll-mt-28 gap-3"
      >
        {section === "schools" ? (
          <SchoolsSection topic={topic} />
        ) : (
          <>
            {welcome ? (
              <Welcome />
            ) : (
              <h2 className="text-lg font-semibold">{sections[section]}</h2>
            )}
            <Accordion defaultValue={openId ? [openId] : []}>
              {group.map((item) => (
                <AccordionItem key={item.id} value={item.id}>
                  <AccordionTrigger
                    id={item.id}
                    className="scroll-mt-24 gap-2 text-base"
                  >
                    {item.title}
                  </AccordionTrigger>
                  <AccordionContent className="space-y-4">
                    <ol className="text-muted-foreground list-decimal space-y-2 pl-5 pr-2 leading-relaxed marker:text-foreground">
                      {item.steps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                    <Link
                      href={item.action[1]}
                      prefetch={false}
                      data-slot="button"
                      className={cn(
                        buttonVariants({ variant: "outline" }),
                        "h-auto max-w-full whitespace-normal py-2",
                      )}
                    >
                      {item.action[0]}{" "}
                      <ArrowRight aria-hidden data-icon="inline-end" />
                    </Link>
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </>
        )}
      </section>
    </>
  );
}
