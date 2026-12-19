"use client";

import { useId, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { sections } from "./articles";
import { searchHelp } from "./search";

export function HelpSearch({ onSelect }: { onSelect: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const results = searchHelp(query);
  const show = expanded && Boolean(query.trim());
  const selected = show ? results[active] : undefined;

  function clear() {
    setQuery("");
    setActive(0);
    setExpanded(false);
  }

  function select(id: string) {
    clear();
    onSelect(id);
  }

  return (
    <div
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setExpanded(false);
      }}
      className="relative"
    >
      <InputGroup>
        <InputGroupAddon>
          <Search aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          ref={input}
          type="search"
          autoComplete="off"
          maxLength={140}
          aria-label="Search help articles"
          placeholder="Try “cancel a signup” or “export hours”"
          aria-controls={show && results.length ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={
            selected ? listId + "-" + selected.id : undefined
          }
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            setExpanded(true);
          }}
          onFocus={() => setExpanded(true)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && show) {
              event.preventDefault();
              setExpanded(false);
            }
            if (selected && event.key === "Enter") {
              event.preventDefault();
              select(selected.id);
            }
            if (
              results.length &&
              (event.key === "ArrowDown" || event.key === "ArrowUp")
            ) {
              event.preventDefault();
              const step = event.key === "ArrowDown" ? 1 : -1;
              const next = show
                ? (active + step + results.length) % results.length
                : 0;
              setExpanded(true);
              setActive(next);
              document
                .getElementById(listId + "-" + results[next].id)
                ?.scrollIntoView({ block: "nearest" });
            }
          }}
        />
        {query && (
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              size="icon-sm"
              aria-label="Clear search"
              onClick={() => {
                clear();
                input.current?.focus();
              }}
            >
              <X aria-hidden />
            </InputGroupButton>
          </InputGroupAddon>
        )}
      </InputGroup>
      <p className="sr-only" role="status">
        {show && results.length
          ? results.length +
            " matching articles. Use the arrow keys and Enter to open an article."
          : ""}
      </p>
      {show && (
        <div className="bg-popover text-popover-foreground absolute inset-x-0 top-full z-40 mt-2 rounded-xl border p-1 shadow-md">
          {results.length ? (
            <ul
              id={listId}
              role="listbox"
              aria-label="Help results"
              className="max-h-[min(46dvh,22rem)] overflow-auto overscroll-contain"
            >
              {results.map((item, i) => (
                <li
                  role="option"
                  id={listId + "-" + item.id}
                  key={item.id}
                  aria-selected={active === i}
                  className="aria-selected:bg-accent aria-selected:text-accent-foreground flex cursor-pointer flex-col gap-0.5 rounded-lg px-3 py-2 text-sm hover:bg-accent sm:flex-row sm:items-center sm:justify-between"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => select(item.id)}
                >
                  <span className="font-medium">{item.title}</span>
                  <span className="text-muted-foreground text-xs">
                    {sections[item.section]}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p role="status" className="p-3 text-sm">
              No articles found. Try a shorter search, such as “hours” or
              “join”.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
