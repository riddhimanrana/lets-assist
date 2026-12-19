import "server-only";
import { safeConsole } from "@/lib/safe-console";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Whether plugin-contributed content appears on the core platform surfaces
 * (`/home` feed, `/dashboard` cards).
 *
 * The preference is opt-out: a user with no stored row sees everything they
 * are entitled to. `hiddenPluginKeys` therefore lists only the plugins the
 * user has switched off individually — an absent key always means "shown".
 */
export const PLUGIN_DISPLAY_PREFERENCES_TABLE =
  "user_plugin_display_preferences";

/** Guard rail matching the table's cardinality CHECK. */
export const MAX_HIDDEN_PLUGIN_KEYS = 200;

export interface PluginDisplayPreferences {
  showPluginContent: boolean;
  hiddenPluginKeys: string[];
}

export const DEFAULT_PLUGIN_DISPLAY_PREFERENCES: PluginDisplayPreferences = {
  showPluginContent: true,
  hiddenPluginKeys: [],
};

export type PluginDisplayPreferencesClient = Pick<SupabaseClient, "from">;
export type PluginDisplayPreferencesWriteClient = Pick<SupabaseClient, "from">;

type PreferenceRow = {
  updated_at?: unknown;
  show_plugin_content?: unknown;
  hidden_plugin_keys?: unknown;
};

function sanitizeHiddenKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const keys = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (trimmed) keys.add(trimmed);
  }
  return [...keys].slice(0, MAX_HIDDEN_PLUGIN_KEYS);
}

/**
 * Reads the viewer's preference.
 *
 * No row means the defaults, so a person who never opened the setting keeps
 * seeing plugin content. A failed read hides plugin content instead: an
 * explicit opt-out must not be undone by a transient database problem, and
 * the platform surfaces already degrade to "no plugin content" whenever the
 * plugin path is unhealthy.
 */
export async function loadPluginDisplayPreferences(
  supabase: PluginDisplayPreferencesClient,
  userId: string,
): Promise<PluginDisplayPreferences> {
  if (!userId) return { showPluginContent: false, hiddenPluginKeys: [] };

  try {
    const row = await readRow(supabase, userId);
    return row ? toPreferences(row) : { ...DEFAULT_PLUGIN_DISPLAY_PREFERENCES };
  } catch {
    safeConsole.warn(
      "[plugin-display-preferences] Could not read preferences. Hiding plugin content.",
    );
    return { showPluginContent: false, hiddenPluginKeys: [] };
  }
}

const fields = "show_plugin_content,hidden_plugin_keys,updated_at";

function toPreferences(row: PreferenceRow) {
  if (
    typeof row.show_plugin_content !== "boolean" ||
    !Array.isArray(row.hidden_plugin_keys)
  )
    throw new Error("Invalid plugin preferences");
  return {
    showPluginContent: row.show_plugin_content,
    hiddenPluginKeys: sanitizeHiddenKeys(row.hidden_plugin_keys),
  };
}

async function readRow(
  supabase: PluginDisplayPreferencesClient,
  userId: string,
) {
  const { data, error } = await supabase
    .from(PLUGIN_DISPLAY_PREFERENCES_TABLE)
    .select(fields)
    .eq("user_id", userId);
  if (error || !Array.isArray(data) || data.length > 1)
    throw new Error("Could not read plugin preferences");
  return data[0] as PreferenceRow | undefined;
}

export type DisplaySnapshot = PluginDisplayPreferences & {
  revision: string | null;
};
function snapshot(row?: PreferenceRow): DisplaySnapshot {
  if (!row) return { ...DEFAULT_PLUGIN_DISPLAY_PREFERENCES, revision: null };
  if (typeof row.updated_at !== "string" || !row.updated_at)
    throw new Error("Missing settings revision");
  return { ...toPreferences(row), revision: row.updated_at };
}

/** The settings editor must never save a fallback for an unreadable row. */
export async function readPluginDisplaySnapshot(
  client: PluginDisplayPreferencesClient,
  userId: string,
) {
  return snapshot(await readRow(client, userId));
}

/** First save inserts only. Later saves compare the database-managed revision. */
export async function savePluginDisplayPreferences(
  supabase: PluginDisplayPreferencesWriteClient,
  userId: string,
  values: { showPluginContent: boolean } | { hiddenPluginKeys: string[] },
  revision: string | null,
): Promise<DisplaySnapshot | null> {
  const patch =
    "showPluginContent" in values
      ? { show_plugin_content: values.showPluginContent }
      : { hidden_plugin_keys: sanitizeHiddenKeys(values.hiddenPluginKeys) };
  const table = supabase.from(PLUGIN_DISPLAY_PREFERENCES_TABLE);
  const write =
    revision === null
      ? table.upsert(
          { user_id: userId, ...patch },
          { onConflict: "user_id", ignoreDuplicates: true },
        )
      : table.update(patch).eq("user_id", userId).eq("updated_at", revision);
  const { data, error } = await write.select(fields).maybeSingle();
  if (error) throw new Error("Could not save plugin preferences");
  return data ? snapshot(data) : null;
}

/**
 * The stored opt-out list after one plugin is switched on or off.
 *
 * Keys for plugins the person can no longer reach are dropped, so an opt-out
 * for an uninstalled plugin cannot sit in the bounded list forever and quietly
 * re-hide that plugin if their organization installs it again years later.
 */
export function nextHiddenPluginKeys(input: {
  current: string[];
  pluginKey: string;
  visible: boolean;
  reachableKeys: string[];
}): string[] {
  const reachable = new Set(input.reachableKeys);
  const hidden = new Set(sanitizeHiddenKeys(input.current));

  if (input.visible) hidden.delete(input.pluginKey);
  else hidden.add(input.pluginKey);

  return [...hidden]
    .filter((key) => reachable.has(key))
    .slice(0, MAX_HIDDEN_PLUGIN_KEYS);
}

export function isPluginHidden(
  preferences: PluginDisplayPreferences,
  pluginKey: string,
): boolean {
  if (!preferences.showPluginContent) return true;
  return preferences.hiddenPluginKeys.includes(pluginKey);
}
