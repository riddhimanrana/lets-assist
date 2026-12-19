"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { SettingsSection } from "@/components/layout/SettingsSection";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemContent,
  ItemTitle,
  ItemDescription,
  ItemActions,
} from "@/components/ui/item";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { MembershipListing } from "@/lib/organization/account-memberships";
import { setMembershipListing } from "./listing-action";

function ListingRow({
  accountId,
  group,
}: {
  accountId: string;
  group: MembershipListing;
}) {
  const [listed, setListed] = useState(group.listed);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const busy = useRef(false);
  const id = "public-listing-" + group.membershipId;
  const closed = !group.directoryPublic;
  async function save(next: boolean) {
    if (busy.current || error || (closed && next)) return;
    busy.current = true;
    setPending(true);
    setConfirmed(false);
    try {
      const result = await setMembershipListing({
        accountId,
        membershipId: group.membershipId,
        organizationId: group.organizationId,
        listed: next,
      });
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setListed(result.listed);
      setConfirmed(true);
    } catch {
      setError(
        "Couldn’t confirm this change. Reload to check the saved choice.",
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <Item className="flex-nowrap px-0">
      <ItemContent className="min-w-0">
        <ItemTitle className="line-clamp-none">
          <Label htmlFor={id} className="block [overflow-wrap:anywhere]">
            <span className="sr-only">Allow a public listing for </span>
            {group.name}
          </Label>
        </ItemTitle>
        <ItemDescription
          className="line-clamp-none"
          id={id + "-description"}
          role="status"
        >
          {pending ? (
            "Saving…"
          ) : (
            <>
              {confirmed && "Saved. "}
              {closed
                ? listed
                  ? "This directory is private. You’ve allowed a listing if it opens."
                  : "This directory is private. The listing is off."
                : listed
                  ? "Listed in the public directory."
                  : "Only visible on the internal roster."}
            </>
          )}
        </ItemDescription>
        {error && (
          <p className="text-destructive text-sm" role="alert">
            {error}{" "}
            <button
              type="button"
              className="underline"
              onClick={() => window.location.reload()}
            >
              Reload profile
            </button>
          </p>
        )}
      </ItemContent>
      <ItemActions>
        <Switch
          id={id}
          checked={listed}
          onCheckedChange={save}
          aria-describedby={id + "-description"}
          disabled={!!error || pending || (closed && !listed)}
          aria-busy={pending}
        />
      </ItemActions>
    </Item>
  );
}

export function MembershipListings({
  accountId,
  groups,
}: {
  accountId: string;
  groups: MembershipListing[] | null;
}) {
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(8);
  if (!groups)
    return <ReadLoadError title="We couldn’t load your directory choices" />;
  if (!groups.length) return null;
  const filtered = groups.filter((g) =>
    g.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <SettingsSection
      title="Public member lists"
      description="Choose where visitors can see your membership and role. Public profiles also show these organizations. Your internal access and hours stay the same."
      footerHint={
        <>
          Changes save automatically. Manage event emails in{" "}
          <Link
            href="/account/notifications"
            className="text-primary underline underline-offset-4"
          >
            notification settings
          </Link>
          .
        </>
      }
    >
      {groups.length > 8 && (
        <Input
          aria-label="Search your memberships"
          type="search"
          placeholder="Search organizations"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setShown(8);
          }}
        />
      )}
      <div className="divide-y">
        {filtered.slice(0, shown).map((group) => (
          <ListingRow
            key={group.membershipId}
            group={group}
            accountId={accountId}
          />
        ))}
        {!filtered.length && (
          <p role="status" className="text-muted-foreground py-3 text-sm">
            No matching organizations.
          </p>
        )}
      </div>
      {filtered.length > shown && (
        <Button
          variant="outline"
          className="justify-self-start"
          onClick={() => setShown((n) => n + 8)}
        >
          Show more organizations
        </Button>
      )}
    </SettingsSection>
  );
}
