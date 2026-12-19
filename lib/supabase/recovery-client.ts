import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { SUPABASE_DB_OPTIONS } from "./retry-policy";

// The SDK stores the PKCE verifier, its flow slots and index with this
// suffix, optionally followed by an SSR cookie chunk number.
function verifier(name: string) {
  return name.startsWith("sb-") && /-code-verifier(?:\.\d+)?$/u.test(name);
}

/**
 * A reset grants a temporary session only inside this action. Share the
 * SDK's verifier bookkeeping with the request, never the account session.
 * Even if sign-out fails, the exchange cannot sign the browser in, replace
 * another account or expose the temporary session in a response cookie.
 */
export async function createRecoveryClient() {
  const jar = await cookies();
  const client = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      db: SUPABASE_DB_OPTIONS,
      cookies: {
        getAll: () => jar.getAll().filter(({ name }) => verifier(name)),
        setAll(changes) {
          for (const { name, value, options } of changes) {
            if (verifier(name)) jar.set(name, value, options);
          }
        },
      },
    },
  );
  return client.auth;
}
