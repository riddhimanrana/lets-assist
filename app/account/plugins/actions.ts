"use server";

import { revalidatePath } from "next/cache";
import {
  readPluginDisplaySnapshot,
  nextHiddenPluginKeys,
  savePluginDisplayPreferences,
  type DisplaySnapshot,
} from "@/lib/plugins/plugin-display-preferences";
import { listPlatformPluginSources } from "@/lib/plugins/resolve-platform-surfaces";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { createClient } from "@/lib/supabase/server";

type Expected = { accountId: string; revision: string | null };
type Choice =
  { key: string; visible: boolean } | { key: null; visible: boolean };
export type PluginDisplayActionResult =
  { success: true; preferences: DisplaySnapshot } | { error: string };

const unavailable = {
  error:
    "We couldn’t confirm this change. Reload your preferences before trying again.",
};
const conflict = {
  error: "Your settings changed in another session. Reload the latest choices.",
};

function confirmed(preferences: DisplaySnapshot): PluginDisplayActionResult {
  revalidatePath("/home");
  revalidatePath("/dashboard");
  revalidatePath("/account/plugins");
  return { success: true, preferences };
}

async function writeChoice(
  { key, visible }: Choice,
  expected?: Expected,
): Promise<PluginDisplayActionResult> {
  if (typeof visible !== "boolean") return unavailable;
  try {
    const { user, error } = await getAuthUser({ sensitive: true });
    if (
      error ||
      !user ||
      (expected !== undefined && expected?.accountId !== user.id)
    )
      return { error: "Sign in again to change these settings." };
    const client = await createClient();
    const [current, sources] = await Promise.all([
      readPluginDisplaySnapshot(client, user.id),
      key === null ? [] : listPlatformPluginSources(user.id),
    ]);
    const reachableKeys = sources.map((source) => source.pluginKey);
    if (key !== null && !reachableKeys.includes(key))
      return { error: "This content is no longer available to you." };
    const matches = (settings: DisplaySnapshot) =>
      key === null
        ? settings.showPluginContent === visible
        : settings.hiddenPluginKeys.includes(key) !== visible;
    if (matches(current)) return confirmed(current);
    if (expected && current.revision !== expected.revision) return conflict;
    const patch =
      key === null
        ? { showPluginContent: visible }
        : {
            hiddenPluginKeys: nextHiddenPluginKeys({
              current: current.hiddenPluginKeys,
              pluginKey: key,
              visible,
              reachableKeys,
            }),
          };
    if (key !== null && !visible && !patch.hiddenPluginKeys?.includes(key))
      return { error: "You’ve reached the limit for hidden sections." };
    const saved = await savePluginDisplayPreferences(
      client,
      user.id,
      patch,
      current.revision,
    );
    const result = saved ?? (await readPluginDisplaySnapshot(client, user.id));
    return matches(result) ? confirmed(result) : conflict;
  } catch {
    return unavailable;
  }
}

export async function setPluginContentVisibility(
  showPluginContent: boolean,
  expected?: Expected,
) {
  return writeChoice({ key: null, visible: showPluginContent }, expected);
}

export async function setPluginSourceVisibility(
  pluginKey: string,
  visible: boolean,
  expected?: Expected,
): Promise<PluginDisplayActionResult> {
  if (typeof pluginKey !== "string" || !pluginKey || pluginKey.length > 128)
    return unavailable;
  return writeChoice({ key: pluginKey, visible }, expected);
}
