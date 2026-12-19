"use client";

import Link from "next/link";

import { SquarePenIcon, useAnimatedIcon } from "@/components/icons/animated";
import { buttonVariants } from "@/components/ui/button";

/** The owner's header action on their own profile. */
export function ProfileEditButton() {
  const icon = useAnimatedIcon();

  return (
    <Link
      href="/account/profile"
      className={buttonVariants({ variant: "outline" })}
      {...icon.triggerProps}
    >
      <SquarePenIcon
        ref={icon.ref}
        size={16}
        data-icon="inline-start"
        aria-hidden="true"
      />
      Edit profile
    </Link>
  );
}
