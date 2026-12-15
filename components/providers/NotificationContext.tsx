"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  useCallback,
  useMemo,
  type Dispatch,
  type SetStateAction,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { resolveNotificationAction } from "@/components/notifications/notification-action-url";
import { safeConsole } from "@/lib/safe-console";
import { startNotificationSession } from "./notification-session";

interface NotificationContextType {
  ownerId: string | undefined;
  unreadCount: number;
  setUnreadCount: Dispatch<SetStateAction<number>>;
  refreshTrigger: number;
  readChanges?: ReadonlyMap<string, boolean>;
  refresh: (readIds?: readonly string[]) => void;
}

const NotificationContext = createContext<NotificationContextType | undefined>(
  undefined,
);

export function useNotification() {
  const context = useContext(NotificationContext);
  if (!context)
    throw new Error(
      "useNotification must be used within a NotificationProvider",
    );
  return context;
}

export function NotificationProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id;
  const router = useRouter();
  const [db] = useState(() => createClient());
  const [badge, setBadge] = useState({ owner: userId, count: 0 });
  const [inbox, setInbox] = useState({
    version: 0,
    owner: userId,
    changes: new Map<string, boolean>() as ReadonlyMap<string, boolean>,
  });
  const session = useRef<{
    owner: string;
    refresh: (readIds?: readonly string[]) => void;
    invalidateCount: () => void;
  } | null>(null);
  const unreadCount = badge.owner === userId ? badge.count : 0;
  const updateBadge = useCallback<Dispatch<SetStateAction<number>>>(
    (value) => {
      setBadge((previous) => {
        if (previous.owner !== userId) return previous;
        const count =
          typeof value === "function" ? value(previous.count) : value;
        return { owner: userId, count: Math.max(0, count) };
      });
    },
    [userId],
  );
  const setUnreadCount = useCallback<Dispatch<SetStateAction<number>>>(
    (value) => {
      // A count requested before this optimistic write cannot replace it.
      if (session.current && session.current.owner === userId)
        session.current.invalidateCount();
      updateBadge(value);
    },
    [userId, updateBadge],
  );
  const refresh = useCallback(
    (ids?: readonly string[]) => {
      const active = session.current;
      if (active && active.owner === userId) active.refresh(ids);
    },
    [userId],
  );

  useEffect(() => {
    setBadge({ owner: userId, count: 0 });
    if (!userId) return;
    const activeToasts = new Set<string | number>();
    const current = startNotificationSession({
      userId,
      db,
      onCount: updateBadge,
      onRefresh: (changes) =>
        setInbox((previous) => ({
          version: previous.version + 1,
          owner: userId,
          changes,
        })),
      onFailure: () => safeConsole.warn("Error refreshing notifications:"),
      onToasts(notices) {
        const grouped = notices.length > 3;
        for (const item of grouped ? notices.slice(0, 1) : notices) {
          const display = grouped
            ? toast.info
            : item.severity === "warning"
              ? toast.warning
              : item.severity === "success"
                ? toast.success
                : toast.info;
          const target = grouped
            ? null
            : resolveNotificationAction(
                item.action_url,
                window.location.origin,
              );
          const key = "notification-" + item.id;
          const release = () => {
            activeToasts.delete(key);
          };
          activeToasts.add(key);
          display(
            grouped ? `${notices.length} new notifications` : item.title,
            {
              id: key,
              description: grouped
                ? "Open your inbox to view them."
                : item.body,
              action: target
                ? {
                    label: "View",
                    onClick: () => {
                      if (session.current?.owner !== userId) return;
                      if (target.kind === "internal") router.push(target.href);
                      else
                        window.open(
                          target.href,
                          "_blank",
                          "noopener,noreferrer",
                        );
                    },
                  }
                : undefined,
              duration: 5000,
              onDismiss: release,
              onAutoClose: release,
            },
          );
        }
      },
    });
    session.current = {
      owner: userId,
      refresh: current.refresh,
      invalidateCount: current.invalidateCount,
    };
    return () => {
      session.current = null;
      current.close();
      for (const key of activeToasts) toast.dismiss(key);
      activeToasts.clear();
    };
  }, [db, userId, router, updateBadge]);

  const value = useMemo(
    () => ({
      ownerId: userId,
      unreadCount,
      setUnreadCount,
      refreshTrigger: inbox.version,
      readChanges: inbox.owner === userId ? inbox.changes : undefined,
      refresh,
    }),
    [unreadCount, setUnreadCount, inbox, userId, refresh],
  );
  return (
    <NotificationContext.Provider value={value}>
      {children}
    </NotificationContext.Provider>
  );
}
