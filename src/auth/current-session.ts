import "server-only";

import { cookies } from "next/headers";
import { resolveSession, SESSION_COOKIE_NAME } from "./session";

export async function getCurrentSession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  return resolveSession(token);
}
