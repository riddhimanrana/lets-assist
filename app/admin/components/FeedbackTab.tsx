"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { toast } from "sonner";
import {
  deleteFeedback,
  getAllFeedback,
  updateFeedbackModerationStatus,
} from "../actions";
import { useHydrated } from "@/hooks/useHydrated";
import {
  initialQuery,
  statusLabel,
  type FeedbackPage,
  type FeedbackQuery,
  type ModerationStatus,
} from "./FeedbackTabModel";
import { FeedbackQueue } from "./FeedbackQueue";
import { FeedbackDetail } from "./FeedbackDetail";
import { FeedbackTabView } from "./FeedbackTabView";

type NextSelection = {
  id?: string;
  position?: number;
  focus?: "detail" | "row";
};
const confirmWarning =
  "We couldn’t confirm that change. Refresh the queue to check the current status.";

function focusSelection(focus: NextSelection["focus"]) {
  if (!focus) return;
  requestAnimationFrame(() => {
    const control =
      focus === "detail"
        ? document.getElementById("feedback-detail-heading")
        : document.querySelector<HTMLElement>(
            '[data-feedback-row][aria-current="true"]',
          );
    control?.focus({ preventScroll: true });
    control?.scrollIntoView({ block: "nearest" });
  });
}

export function FeedbackTab({ initial }: { initial: FeedbackPage }) {
  const ready = useHydrated();
  const [page, setPage] = useState(initial);
  const [query, setQuery] = useState(initialQuery);
  const [selectedId, setSelectedId] = useState<string | null>(
    initial.data[0]?.id ?? null,
  );
  const [warning, setWarning] = useState<string>();
  const [loadError, setLoadError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [writing, setWriting] = useState(false);
  const locked = useRef(false);
  const sequence = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(
    () => () => {
      ++sequence.current;
      clearTimeout(timer.current);
    },
    [],
  );

  const load = useCallback(
    async (
      request: FeedbackQuery,
      selection: NextSelection = {},
      delay = 0,
    ) => {
      const generation = ++sequence.current;
      clearTimeout(timer.current);
      setLoadError(undefined);
      setQuery(request);
      setLoading(true);
      const fetchPage = async () => {
        try {
          const response = await getAllFeedback(request);
          if (generation !== sequence.current) return;
          if ("error" in response) {
            setLoadError(response.error);
            return;
          }
          const { data } = response;
          const position = Math.min(selection.position ?? 0, data.length - 1);
          setPage(response);
          setQuery({ ...request, page: response.page });
          setSelectedId(
            data.find((item) => item.id === selection.id)?.id ??
              data[position]?.id ??
              null,
          );
          focusSelection(selection.focus);
        } catch {
          if (generation === sequence.current)
            setLoadError("We couldn’t load feedback. Please try again.");
        } finally {
          if (generation === sequence.current) setLoading(false);
        }
      };
      if (delay) {
        timer.current = setTimeout(() => void fetchPage(), delay);
        return;
      }
      await fetchPage();
    },
    [],
  );

  const selectedIndex = page.data.findIndex((item) => item.id === selectedId);
  const current = page.data[selectedIndex] ?? null;
  const available = ready && !loading && !writing && !loadError;
  const hasPrevious = page.page > 1;
  const hasNext = page.page * page.pageSize < page.matched;

  function changeQuery(next: FeedbackQuery) {
    if (locked.current) return;
    setWarning(undefined);
    void load(next, {}, next.search !== query.search ? 250 : 0);
  }

  function move(offset: number, focus?: NextSelection["focus"]) {
    if (!available || locked.current) return;
    const next = selectedIndex + offset;
    const row = page.data[next];
    if (row) {
      setSelectedId(row.id);
      focusSelection(focus);
    } else if ((offset < 0 && hasPrevious) || (offset > 0 && hasNext)) {
      void load(
        { ...query, page: page.page + offset },
        { position: offset < 0 ? page.pageSize - 1 : 0, focus },
      );
    }
  }

  async function act(status: ModerationStatus | "delete", id?: string) {
    if (!available || locked.current || !current || (id && id !== current.id))
      return;
    if (status === "approved" && current.truncated) return;
    locked.current = true;
    setWriting(true);
    setWarning(undefined);
    let next: NextSelection = { id: current.id, position: selectedIndex };
    const focused = document.activeElement?.hasAttribute("data-feedback-row");
    try {
      const result =
        status === "delete"
          ? await deleteFeedback(current.id, current.version)
          : await updateFeedbackModerationStatus({
              feedbackId: current.id,
              version: current.version,
              status,
            });
      if ("error" in result) {
        setWarning(result.error);
      } else {
        toast.success(
          status === "delete"
            ? "Feedback removed"
            : `Marked as ${statusLabel[status].toLowerCase()}`,
        );
        const nextId = page.data[selectedIndex + 1]?.id;
        next = {
          id: nextId,
          position: selectedIndex,
          focus: focused ? "row" : "detail",
        };
      }
    } catch {
      setWarning(confirmWarning);
    } finally {
      // Decisions can change the order, page count and active filter. Let the
      // server return the exact next page, including on a lost write response.
      await load(query, next);
      locked.current = false;
      setWriting(false);
    }
  }

  function shortcuts(event: KeyboardEvent<HTMLDivElement>) {
    if (
      !available ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.repeat ||
      event.nativeEvent.isComposing ||
      !(event.target instanceof HTMLElement) ||
      !event.target.matches("[data-feedback-row], #feedback-detail-heading")
    )
      return;
    const key = event.key.toLowerCase();
    const focus = event.target.hasAttribute("data-feedback-row")
      ? "row"
      : "detail";
    if (["j", "n", "arrowdown"].includes(key)) move(1, focus);
    else if (["k", "p", "arrowup"].includes(key)) move(-1, focus);
    else if (key === "a") void act("approved");
    else if (key === "f") void act("flagged");
    else if (key === "r") void act("archived");
    else return;
    event.preventDefault();
  }

  const navigation = {
    selectedIndex,
    canPrevious: selectedIndex > 0 || hasPrevious,
    canNext: selectedIndex < page.data.length - 1 || hasNext,
  };
  return (
    <FeedbackTabView
      query={query}
      onChange={changeQuery}
      page={page}
      loading={loading}
      writing={writing}
      warning={warning}
      loadError={loadError}
    >
      <div
        className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]"
        onKeyDown={shortcuts}
      >
        <FeedbackQueue
          {...navigation}
          filteredFeedback={page.data}
          selectedId={selectedId}
          setSelectedId={(id) => {
            setSelectedId(id);
            focusSelection("detail");
          }}
          selectByOffset={(offset) => move(offset, "row")}
          disabled={!available}
        />
        <FeedbackDetail
          {...navigation}
          key={current?.version ?? "none"}
          selectedFeedback={current}
          selectByOffset={(offset) => move(offset, "detail")}
          handleModeration={act}
          handleDelete={(id) => act("delete", id)}
          isActionLoading={!available}
        />
      </div>
    </FeedbackTabView>
  );
}
