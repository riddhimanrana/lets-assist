"use client";

import { discovery } from "@/lib/i18n/discovery";
import { projectSearchLimit } from "@/lib/projects/discovery-constraints";
import { Search, X } from "lucide-react";

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";

import type { ProjectFeedFilterProps } from "./types";

export function ProjectFeedSearchField({
  locale = "en",
  searchTerm,
  setSearchTerm,
  className,
}: Pick<ProjectFeedFilterProps, "locale" | "searchTerm" | "setSearchTerm"> & {
  className?: string;
}) {
  const copy = discovery[locale];
  return (
    <InputGroup className={className}>
      <InputGroupAddon>
        <Search aria-hidden="true" />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        maxLength={projectSearchLimit}
        aria-label={copy.search}
        placeholder={copy.search}
        value={searchTerm}
        onChange={(event) => setSearchTerm(event.target.value)}
      />
      {searchTerm ? (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label={copy.clearSearch}
            onClick={() => setSearchTerm("")}
          >
            <X aria-hidden="true" />
          </InputGroupButton>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  );
}
