"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { formatOrganizationTypeLabel } from "@/components/organization/organization-type-label";
import { FileCheck, Search, SearchX } from "lucide-react";
import { PlusIcon, useAnimatedIcon } from "@/components/icons/animated";
import { PageHeader, SectionHeader } from "@/components/layout/PageHeader";
import { EmptyStateIcon } from "@/components/organization/EmptyStateIcon";
import { getOrganizationDirectoryEmptyActions } from "@/components/organization/organization-directory-actions";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { TrustedAccessState } from "@/lib/organization/trusted-access";
import { TEXT_LINK_CLASS } from "@/lib/text-link";
import {
  directorySortOptions as SORT_OPTIONS,
  filterOrganizations,
  indexOrganizations,
  initialDirectoryFilters,
  type DirectoryFilters,
  type DirectoryMembership,
  type DirectoryOrganization,
} from "@/lib/organization/directory";
import { CsvVerificationModal } from "./CsvVerificationModal";
import { JoinOrganizationCodeDialog } from "@/components/organization/JoinOrganizationCodeDialog";
import OrganizationCard from "./OrganizationCard";

// The earlier card page: two columns from small tablets, three on desktop.
const CARD_GRID =
  "grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3";

// The signup page reads `redirect` and carries it through confirmation.
const SIGN_UP_HREF = "/signup?redirect=/organization";
const SIGN_IN_HREF = "/login?redirect=/organization";
const SIGN_UP_LABEL = "Sign up to join or create an organization";
// The label is long, so it wraps inside the button on a narrow phone.
const SIGN_UP_BUTTON_CLASS =
  "h-auto max-w-full py-2 text-center whitespace-normal";

interface OrganizationsDisplayProps {
  organizations: DirectoryOrganization[];
  isLoggedIn: boolean;
  userMemberships: DirectoryMembership[];
  access?: TrustedAccessState;
  invalidJoinLink?: boolean;
  directoryUnavailable?: boolean;
  membershipUnavailable?: boolean;
  previewWarning?: string | null;
}

const PAGE_SIZE = 12;

const creatorGuidance = {
  new: {
    message: "Trusted Member access is required to create organizations.",
    action: "Apply for access",
  },
  pending: {
    message: "Your Trusted Member application is under review.",
    action: "View application",
  },
  declined: {
    message: "Your Trusted Member application wasn’t approved.",
    action: "Get help",
  },
  unavailable: {
    message: "We couldn’t check your Trusted Member access.",
    action: "Check status",
  },
} as const;

export default function OrganizationsDisplay({
  organizations,
  invalidJoinLink = false,
  directoryUnavailable = false,
  membershipUnavailable = false,
  isLoggedIn,
  userMemberships,
  access = "new",
  previewWarning = null,
}: OrganizationsDisplayProps) {
  const router = useRouter();
  const [filters, setFilters] = useState(initialDirectoryFilters);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const change = (patch: Partial<DirectoryFilters>) => {
    setFilters((previous) => ({ ...previous, ...patch }));
    setVisible(PAGE_SIZE);
  };
  const createIcon = useAnimatedIcon();

  const canCreate = access === "approved";
  const emptyActions = getOrganizationDirectoryEmptyActions({
    isLoggedIn,
    canCreate,
  });
  const index = useMemo(
    () => indexOrganizations(organizations, userMemberships),
    [organizations, userMemberships],
  );
  const types = useMemo(
    () =>
      [...new Set(organizations.map((org) => org.type).filter(Boolean))].sort(
        (a, b) =>
          formatOrganizationTypeLabel(a).localeCompare(
            formatOrganizationTypeLabel(b),
            "en",
          ),
      ),
    [organizations],
  );
  const { userOrgs, otherOrgs } = useMemo(
    () => filterOrganizations(index, filters),
    [index, filters],
  );
  const { search, sort: sortBy } = filters;
  const hasAnyOrganization = organizations.length > 0;
  const filtered = Boolean(
    search.trim() || filters.type || filters.verified || filters.managing,
  );
  const count = userOrgs.length + otherOrgs.length;
  const sortLabel = SORT_OPTIONS.find(
    (option) => option.value === sortBy,
  )?.label;

  return (
    <div className="mx-auto grid w-full max-w-screen-2xl gap-6 px-4 py-8 sm:px-6 lg:gap-8 lg:px-10">
      <div
        data-tour-id="org-header"
        className="flex flex-col gap-4 border-b pb-6 lg:flex-row lg:items-start lg:justify-between"
      >
        <PageHeader
          className="min-w-0 flex-1"
          title="Organizations"
          description="Find a group to volunteer with or join your team with a code."
          meta={
            isLoggedIn && access !== "approved" ? (
              <span>
                {creatorGuidance[access].message}{" "}
                <Link href="/trusted-member" className={TEXT_LINK_CLASS}>
                  {creatorGuidance[access].action}
                </Link>
              </span>
            ) : null
          }
        />
        {/* Full-width stacked actions on a phone, one row from sm up. */}
        <div
          className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center"
          data-tour-id="org-actions"
        >
          {isLoggedIn ? (
            <>
              <CsvVerificationModal>
                <Button variant="outline">
                  <FileCheck data-icon="inline-start" aria-hidden="true" />
                  Verify certificates
                </Button>
              </CsvVerificationModal>
              <JoinOrganizationCodeDialog />
              {canCreate ? (
                <Link
                  href="/organization/create"
                  className={buttonVariants()}
                  {...createIcon.triggerProps}
                >
                  <PlusIcon
                    ref={createIcon.ref}
                    size={16}
                    data-icon="inline-start"
                    aria-hidden="true"
                  />
                  Create organization
                </Link>
              ) : null}
            </>
          ) : (
            <>
              <Link
                href={SIGN_UP_HREF}
                className={cn(buttonVariants(), SIGN_UP_BUTTON_CLASS)}
              >
                {SIGN_UP_LABEL}
              </Link>
              <Link
                href={SIGN_IN_HREF}
                className={buttonVariants({ variant: "outline" })}
              >
                Sign in
              </Link>
            </>
          )}
        </div>
      </div>

      {invalidJoinLink && (
        <Alert variant="warning" role="alert">
          <AlertDescription>
            This join link is invalid or has expired. Ask an administrator for
            the current six-digit code.
          </AlertDescription>
        </Alert>
      )}
      {previewWarning ? (
        <Alert variant="warning">
          <AlertDescription>{previewWarning}</AlertDescription>
        </Alert>
      ) : null}

      {membershipUnavailable && !directoryUnavailable && (
        <Alert variant="warning">
          <AlertDescription>
            Your memberships couldn’t load. Showing the public directory.{" "}
            <button
              type="button"
              onClick={() => router.refresh()}
              className="underline"
            >
              Try again
            </button>
          </AlertDescription>
        </Alert>
      )}
      {hasAnyOrganization && (
        <div className="grid gap-3">
          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <InputGroup className="min-w-0 flex-1 max-md:flex-none">
              <InputGroupAddon>
                <Search aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                placeholder="Search by name, @handle, or keyword"
                aria-label="Search organizations"
                value={search}
                onChange={(event) => change({ search: event.target.value })}
              />
            </InputGroup>
            <div className="flex flex-wrap gap-2">
              {types.length > 1 && (
                <NativeSelect
                  aria-label="Organization type"
                  className="min-w-0 flex-1 md:flex-none"
                  value={filters.type}
                  onChange={(event) => change({ type: event.target.value })}
                >
                  <NativeSelectOption value="">All types</NativeSelectOption>
                  {types.map((type) => (
                    <NativeSelectOption value={type} key={type}>
                      {formatOrganizationTypeLabel(type)}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
              <Select
                value={sortBy}
                onValueChange={(value) => {
                  const sort = SORT_OPTIONS.find(
                    (option) => option.value === value,
                  );
                  if (sort) change({ sort: sort.value });
                }}
              >
                <SelectTrigger
                  aria-label="Sort organizations"
                  className="w-full sm:w-44"
                >
                  <SelectValue>{sortLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectGroup>
                    {SORT_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={filters.verified ? "secondary" : "outline"}
              size="sm"
              aria-pressed={filters.verified}
              onClick={() => change({ verified: !filters.verified })}
            >
              Verified only
            </Button>
            {index.some((entry) => entry.managing) && (
              <Button
                variant={filters.managing ? "secondary" : "outline"}
                size="sm"
                aria-pressed={filters.managing}
                onClick={() => change({ managing: !filters.managing })}
              >
                Groups I manage
              </Button>
            )}
            {filtered && count > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  change({ ...initialDirectoryFilters, sort: sortBy })
                }
              >
                Clear filters
              </Button>
            )}
            <p
              role="status"
              className="text-muted-foreground text-sm sm:ml-auto"
            >
              {count} {count === 1 ? "organization" : "organizations"}
            </p>
          </div>
        </div>
      )}

      {directoryUnavailable ? (
        <Alert variant="destructive">
          <AlertDescription>
            Couldn’t load organizations.{" "}
            <button
              type="button"
              onClick={() => router.refresh()}
              className="underline"
            >
              Try again
            </button>
          </AlertDescription>
        </Alert>
      ) : count === 0 ? (
        hasAnyOrganization && filtered ? (
          <Empty className="border p-6 sm:p-12">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SearchX aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>
                {search.trim()
                  ? `No results for “${search.trim()}”`
                  : "No groups match these filters"}
              </EmptyTitle>
              <EmptyDescription>
                Try another name or clear the filters to see every group.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button
                variant="outline"
                onClick={() =>
                  change({ ...initialDirectoryFilters, sort: sortBy })
                }
              >
                Clear filters
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <Empty className="border p-6 sm:p-12">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <EmptyStateIcon name="users" />
              </EmptyMedia>
              <EmptyTitle>No organizations yet</EmptyTitle>
              <EmptyDescription>{emptyActions.description}</EmptyDescription>
            </EmptyHeader>
            {/* Outline buttons: the page header already holds the one filled
                primary for this view. */}
            <EmptyContent className="flex-row flex-wrap justify-center gap-2">
              {emptyActions.signUp ? (
                <Link
                  href={SIGN_UP_HREF}
                  className={cn(
                    buttonVariants({ variant: "outline" }),
                    SIGN_UP_BUTTON_CLASS,
                  )}
                >
                  {SIGN_UP_LABEL}
                </Link>
              ) : null}
              {emptyActions.signIn ? (
                <Link
                  href={SIGN_IN_HREF}
                  className={buttonVariants({ variant: "outline" })}
                >
                  Sign in
                </Link>
              ) : null}
              {emptyActions.join ? <JoinOrganizationCodeDialog /> : null}
              {emptyActions.create ? (
                <Link
                  href="/organization/create"
                  className={buttonVariants({ variant: "outline" })}
                >
                  Create organization
                </Link>
              ) : null}
            </EmptyContent>
          </Empty>
        )
      ) : (
        <>
          {userOrgs.length > 0 && (
            <section className="grid gap-3">
              <SectionHeader title="Your organizations" />
              <div className={CARD_GRID}>
                {userOrgs.map(({ org, role }) => (
                  <OrganizationCard
                    key={org.id}
                    org={org}
                    memberCount={org.memberCount}
                    isUserMember
                    userRole={role}
                    highlightMembership
                  />
                ))}
              </div>
            </section>
          )}

          {otherOrgs.length > 0 && (
            <section className="grid gap-3">
              <SectionHeader title="Discover" />
              <div className={CARD_GRID}>
                {otherOrgs.slice(0, visible).map(({ org }) => (
                  <OrganizationCard
                    key={org.id}
                    org={org}
                    memberCount={org.memberCount}
                  />
                ))}
              </div>
              {otherOrgs.length > visible && (
                <Button
                  variant="outline"
                  className="justify-self-center"
                  onClick={() => setVisible((n) => n + PAGE_SIZE)}
                >
                  Show more organizations
                </Button>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
