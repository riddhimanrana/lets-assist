"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Search } from "lucide-react";
import { toast } from "sonner";

import { ShieldCheckIcon, useAnimatedIcon } from "@/components/icons/animated";
import { PageHeader } from "@/components/layout/PageHeader";
import { NoAvatar } from "@/components/shared/NoAvatar";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";

import { searchUsers, addTrustedMember } from "../actions";
import { DataTable } from "./trusted-members/data-table";
import type { TrustReviewPage } from "@/lib/admin/trusted-applications";

type Account = NonNullable<
  Awaited<ReturnType<typeof searchUsers>>["data"]
>[number];

interface TrustedMembersTabProps {
  initial: TrustReviewPage;
}

export function TrustedMembersTab({ initial }: TrustedMembersTabProps) {
  const router = useRouter();
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [searchEmail, setSearchEmail] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<Account[] | null>(null);
  const [selected, setSelected] = useState<Account | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const request = useRef(0);
  const saving = useRef(false);
  const addIcon = useAnimatedIcon();

  function editSearch(value: string) {
    request.current++;
    setSearchEmail(value);
    setSearchResults(null);
    setSelected(null);
    setIsSearching(false);
    setError(null);
  }
  function changeOpen(open: boolean) {
    if (saving.current) return;
    if (!open) editSearch("");
    setAddMemberOpen(open);
  }
  const handleSearch = async () => {
    const term = searchEmail.trim();
    if (term.length < 2 || isSearching) return;
    const id = ++request.current;
    setIsSearching(true);
    setSearchResults(null);
    setError(null);
    try {
      const result = await searchUsers(term);
      if (id !== request.current) return;
      if (result.error) setError(result.error);
      else setSearchResults(result.data || []);
    } catch {
      if (id === request.current)
        setError("We couldn’t search accounts. Try again.");
    } finally {
      if (id === request.current) setIsSearching(false);
    }
  };
  const handleAddMember = async () => {
    if (!selected || saving.current) return;
    saving.current = true;
    setIsAdding(true);
    setError(null);
    try {
      const result = await addTrustedMember(
        selected.id,
        selected.email,
        selected.full_name || selected.email,
      );
      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success("Trusted Member access granted.");
      editSearch("");
      setAddMemberOpen(false);
      router.refresh();
    } catch {
      setError(
        "We couldn’t confirm the grant. Check the member list before trying again.",
      );
    } finally {
      saving.current = false;
      setIsAdding(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Trusted members"
        description="Review applications and manage trusted member status for users."
        actions={
          <Dialog open={addMemberOpen} onOpenChange={changeOpen}>
            <DialogTrigger
              render={
                <Button
                  className="w-full sm:w-auto"
                  {...addIcon.triggerProps}
                />
              }
            >
              <ShieldCheckIcon
                ref={addIcon.ref}
                size={16}
                aria-hidden="true"
                data-icon="inline-start"
              />
              Add trusted member
            </DialogTrigger>
            <DialogContent>
              {selected ? (
                <>
                  <DialogHeader>
                    <DialogTitle>Grant Trusted Member access?</DialogTitle>
                    <DialogDescription>
                      This account will be able to create organizations and list
                      projects publicly.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="grid min-w-0 gap-1 rounded-lg border p-4 text-sm [overflow-wrap:anywhere]">
                    <strong>
                      {selected.full_name || selected.username || "Account"}
                    </strong>
                    <span>{selected.email}</span>
                    {selected.username && (
                      <span className="text-muted-foreground">
                        @{selected.username}
                      </span>
                    )}
                  </div>
                  <DialogFooter>
                    <Button
                      variant="outline"
                      disabled={isAdding}
                      onClick={() => {
                        setSelected(null);
                        setError(null);
                      }}
                    >
                      Back to search
                    </Button>
                    <Button disabled={isAdding} onClick={handleAddMember}>
                      {isAdding ? "Granting…" : "Grant access"}
                    </Button>
                  </DialogFooter>
                </>
              ) : (
                <>
                  <DialogHeader>
                    <DialogTitle>Add trusted member</DialogTitle>
                    <DialogDescription>
                      Search by account email, name or username. Review the
                      account before granting access.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="flex min-w-0 flex-wrap gap-2">
                    <InputGroup className="basis-36 grow">
                      <InputGroupAddon>
                        <Search aria-hidden="true" />
                      </InputGroupAddon>
                      <InputGroupInput
                        maxLength={100}
                        autoComplete="off"
                        aria-label="Search accounts"
                        placeholder="user@example.com"
                        value={searchEmail}
                        onChange={(e) => editSearch(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleSearch();
                          }
                        }}
                      />
                    </InputGroup>
                    <Button
                      onClick={handleSearch}
                      disabled={isSearching || searchEmail.trim().length < 2}
                      variant="outline"
                    >
                      {isSearching ? (
                        <Loader2
                          data-icon="inline-start"
                          className="animate-spin"
                        />
                      ) : null}
                      Search
                    </Button>
                  </div>

                  <ul className="max-h-75 divide-y overflow-y-auto">
                    {searchResults?.map((user) => (
                      <li
                        key={user.id}
                        className="flex items-center justify-between gap-3 py-2.5"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar className="size-8">
                            <AvatarImage
                              src={user.avatar_url || undefined}
                              alt={user.full_name || "User"}
                            />
                            <AvatarFallback>
                              <NoAvatar
                                fullName={
                                  user.full_name || user.email.split("@")[0]
                                }
                              />
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">
                              {user.full_name || user.email.split("@")[0]}
                            </p>
                            <p className="text-muted-foreground truncate text-xs">
                              {user.email}
                            </p>
                          </div>
                        </div>
                        <Button
                          variant="outline"
                          aria-label={
                            "Review " + (user.email || user.full_name)
                          }
                          onClick={() => setSelected(user)}
                          disabled={isAdding}
                          className="shrink-0"
                        >
                          Review
                        </Button>
                      </li>
                    ))}
                    {searchResults?.length === 0 && !isSearching && (
                      <li className="text-muted-foreground py-6 text-center text-sm">
                        No users found.
                      </li>
                    )}
                  </ul>

                  <DialogFooter>
                    <Button
                      variant="outline"
                      onClick={() => changeOpen(false)}
                      className="w-full sm:w-auto"
                    >
                      Cancel
                    </Button>
                  </DialogFooter>
                </>
              )}
              {error && (
                <p role="alert" className="text-destructive text-sm">
                  {error}
                </p>
              )}
            </DialogContent>
          </Dialog>
        }
      />

      <DataTable initial={initial} />
    </>
  );
}
