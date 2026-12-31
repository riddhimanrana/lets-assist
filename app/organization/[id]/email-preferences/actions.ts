"use server";

import { setMyOutreachPreference } from "../outreach/actions";

export type PreferenceFormState = {
  subscribed: boolean;
  canSubscribe: boolean;
  requestId: string;
  notice?: string;
  error?: string;
};

export async function savePreference(
  previous: PreferenceFormState,
  form: FormData,
): Promise<PreferenceFormState> {
  const result = await setMyOutreachPreference(form);
  if (!result.ok)
    return { ...previous, notice: undefined, error: result.error };
  return {
    ...result.data,
    requestId: crypto.randomUUID(),
    notice: result.data.subscribed
      ? "Event emails turned on."
      : "Event emails turned off.",
  };
}
