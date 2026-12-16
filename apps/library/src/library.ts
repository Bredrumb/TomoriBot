import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader, getRequestUrl } from "@tanstack/react-start/server";
import { visibleCatalog } from "./catalog.server";
import { libraryCopyByLocale } from "./libraryCopy";
import { readSession, updateSession } from "./session.server";

export const getLibrary = createServerFn({ method: "GET" }).handler(() => {
  const session = readSession();
  const requested = getRequestHeader("accept-language")?.split(/[,;]/)[0].trim().toLowerCase();
  const locales = Object.keys(libraryCopyByLocale);
  const locale =
    locales.find((key) => key.toLowerCase() === requested) ??
    locales.find((key) => key === requested?.split("-")[0]) ??
    "en";
  return { session, locale, origin: getRequestUrl().origin, ...visibleCatalog(session) };
});

const actions = ["signIn", "signOut", "confirm", "reset", "NSFW", "NSFL"] as const;
export type SessionAction = (typeof actions)[number];

export const changeSession = createServerFn({ method: "POST" })
  .validator((value: unknown) => {
    const action = actions.find((item) => item === value);
    if (!action) throw new Error("Invalid session action");
    return action;
  })
  .handler(({ data }) => updateSession(data));
