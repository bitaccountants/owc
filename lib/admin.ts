import { headers } from "next/headers";
import { auth } from "@/lib/auth";

export const ADMIN_EMAIL = "muhammad.b.saleem@gmail.com";

/** Returns the signed-in admin user, or null when the caller may not manage pulls. */
export async function getAdmin() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || session.user.email !== ADMIN_EMAIL) return null;
  return session.user;
}
