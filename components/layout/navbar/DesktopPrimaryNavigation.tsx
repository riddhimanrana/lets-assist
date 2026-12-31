"use client";

import Link from "next/link";

import {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
} from "@/components/ui/navigation-menu";
import { buttonVariants } from "@/components/ui/button";
import { navigation } from "@/lib/i18n/navigation";
import { useLocale } from "@/lib/i18n/use-locale";
import { cn } from "@/lib/utils";

import {
  getPublicNavigation,
  isActiveDestination,
  memberLinks,
  type NavDestination,
} from "./destinations";

type Props = {
  isLoading: boolean;
  isAuthenticated: boolean;
  pathname: string;
};

const destinationClass = cn(
  buttonVariants({ variant: "ghost", size: "sm" }),
  "shrink-0 px-1 xl:px-3 whitespace-nowrap text-muted-foreground aria-[current=page]:text-foreground aria-[current=page]:hover:bg-transparent",
);

export function DesktopPrimaryNavigation({
  isLoading,
  isAuthenticated,
  pathname,
}: Props) {
  const locale = useLocale();
  // The empty placeholder keeps the middle grid track while auth resolves, so
  // the account controls never jump into the centre.
  if (isLoading) return <div className="hidden lg:flex" />;

  const copy = navigation[locale];
  const { home, publicLinks, featureLinks } = getPublicNavigation(locale);

  return (
    <div className="hidden items-center justify-center gap-0.5 lg:flex xl:gap-1">
      {isAuthenticated ? (
        memberLinks.map((destination) => (
          <DestinationLink
            key={destination[1]}
            destination={destination}
            pathname={pathname}
            prefetch={false}
          />
        ))
      ) : (
        <>
          <DestinationLink
            destination={[copy.home, home]}
            pathname={pathname}
          />
          <NavigationMenu aria-label={copy.sections}>
            <NavigationMenuList>
              <NavigationMenuItem>
                <NavigationMenuTrigger
                  className={cn(destinationClass, "xl:px-2")}
                  aria-label={copy.sections}
                >
                  <span className="sr-only">{copy.sections}</span>
                </NavigationMenuTrigger>
                <NavigationMenuContent>
                  <ul className="w-130">
                    {featureLinks.map((feature) => (
                      <FeatureItem key={feature.title} {...feature} />
                    ))}
                  </ul>
                </NavigationMenuContent>
              </NavigationMenuItem>
            </NavigationMenuList>
          </NavigationMenu>
          {publicLinks.map((destination) => (
            <DestinationLink
              key={destination[1]}
              destination={destination}
              pathname={pathname}
            />
          ))}
        </>
      )}
    </div>
  );
}

function DestinationLink({
  destination: [label, href],
  pathname,
  prefetch,
}: {
  destination: NavDestination;
  pathname: string;
  prefetch?: boolean;
}) {
  return (
    <Link
      href={href}
      prefetch={prefetch}
      aria-current={isActiveDestination(pathname, href) ? "page" : undefined}
      className={destinationClass}
    >
      {label}
    </Link>
  );
}

function FeatureItem({
  title,
  description,
  href,
}: ReturnType<typeof getPublicNavigation>["featureLinks"][number]) {
  return (
    <li>
      <NavigationMenuLink
        render={
          <Link href={href}>
            <div className="flex flex-col gap-1 text-sm">
              <div className="leading-none font-medium">{title}</div>
              <div className="text-muted-foreground line-clamp-2">
                {description}
              </div>
            </div>
          </Link>
        }
      />
    </li>
  );
}
