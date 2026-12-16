import "@tanstack/react-start/server-only";
import { deleteCookie, getCookie, setCookie, setResponseHeader } from "@tanstack/react-start/server";
import { anonymous, type Session } from "./access";
import type { SessionAction } from "./library";
import { demoCreator, type RestrictedRating } from "./model";

const cookie = "library-demo";

export function readSession(): Session {
  setResponseHeader("Cache-Control", "private, no-store");
  const [state, ...optIns] = getCookie(cookie)?.split(",") ?? [];
  if (state !== "signedIn" && state !== "confirmed") return anonymous;
  const confirmed = state === "confirmed";
  const ratings = optIns.filter((rating): rating is RestrictedRating => rating === "NSFW" || rating === "NSFL");
  return { contributor: demoCreator, confirmed, ratings: confirmed ? ratings : [] };
}

export function updateSession(action: SessionAction) {
  const session = readSession();
  if (action === "signOut") {
    deleteCookie(cookie, { path: "/" });
    return;
  }
  if (!session.contributor && action !== "signIn") return;
  const confirmed = action === "confirm" || session.confirmed;
  const ratings = new Set(session.ratings);
  if (action === "reset") ratings.clear();
  if (confirmed && (action === "NSFW" || action === "NSFL")) {
    if (ratings.has(action)) ratings.delete(action);
    else ratings.add(action);
  }
  setCookie(cookie, confirmed ? ["confirmed", ...ratings].join(",") : "signedIn", {
    path: "/",
    sameSite: "lax",
    httpOnly: true,
  });
}
