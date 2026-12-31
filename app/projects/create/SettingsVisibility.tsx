"use client";

import Link from "next/link";
import { AlertTriangle } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { FieldError } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { ProjectVisibility } from "@/types";

import { FormGroup, OptionCard } from "./form-parts";

// The option card draws the focus ring, so the radio inside it does not.
const RADIO_CLASS = "focus-visible:ring-0";

export function VisibilitySettings({
  visibility,
  isOrganization,
  canUsePublicVisibility,
  updateVisibilityAction,
  error,
}: {
  visibility: ProjectVisibility;
  isOrganization: boolean;
  canUsePublicVisibility: boolean;
  updateVisibilityAction: (visibility: ProjectVisibility) => void;
  error?: string;
}) {
  const isPublicVisibilityDisabled = !canUsePublicVisibility;

  return (
    <FormGroup
      title="Who can see this project?"
      description="Choose who can discover and view your project on the Let's Assist platform."
    >
      <RadioGroup
        value={visibility}
        onValueChange={(value) =>
          updateVisibilityAction(value as ProjectVisibility)
        }
      >
        {/* Public */}
        <OptionCard
          htmlFor="visibility-public"
          selected={visibility === "public"}
          disabled={isPublicVisibilityDisabled}
          invalid={!!error}
          control={
            <RadioGroupItem
              value="public"
              id="visibility-public"
              disabled={isPublicVisibilityDisabled}
              className={RADIO_CLASS}
            />
          }
          title="Public (everyone)"
          badge={
            isPublicVisibilityDisabled ? (
              <Badge variant="outline">Trusted members</Badge>
            ) : (
              <Badge variant="secondary">Recommended</Badge>
            )
          }
          description={
            isOrganization
              ? "Anyone can find this project on your organization’s public profile, in the home feed, or in search."
              : "Anyone can find this project in the home feed or in search."
          }
        />

        {/* Unlisted */}
        <OptionCard
          htmlFor="visibility-unlisted"
          selected={visibility === "unlisted"}
          invalid={!!error}
          control={
            <RadioGroupItem
              value="unlisted"
              id="visibility-unlisted"
              className={RADIO_CLASS}
            />
          }
          title="Unlisted (by link only)"
          badge={<Badge variant="outline">Private link</Badge>}
          description={
            isOrganization
              ? "Share the direct link with volunteers. This project stays off your organization’s public profile, search, and feeds."
              : "Share the direct link with volunteers. This project stays out of search and feeds."
          }
        />

        {/* Organization Only - only show for organization projects */}
        {isOrganization && (
          <OptionCard
            htmlFor="visibility-org-only"
            selected={visibility === "organization_only"}
            invalid={!!error}
            control={
              <RadioGroupItem
                value="organization_only"
                id="visibility-org-only"
                className={RADIO_CLASS}
              />
            }
            title="Organization members only"
            badge={<Badge variant="outline">Private</Badge>}
            description="Active members can find this project on your organization’s profile."
          />
        )}
      </RadioGroup>

      {error ? <FieldError>{error}</FieldError> : null}

      {isPublicVisibilityDisabled && (
        <Alert variant="warning">
          <AlertTriangle aria-hidden="true" />
          <AlertDescription>
            Public visibility is available to Trusted Members only. You can
            still create this project as a{" "}
            <span className="font-medium">Regular Member</span>
            {isOrganization ? " inside your organization" : ""}.{" "}
            <Link href="/trusted-member">Apply here</Link> to enable Public feed
            posting.
          </AlertDescription>
        </Alert>
      )}
    </FormGroup>
  );
}
