import {
  ArrowDownToLine,
  ChevronDown,
  Clock3,
  Compass,
  Dice5,
  Flame,
  FolderOpen,
  Heart,
  LayoutGrid,
  List,
  LogOut,
  Moon,
  Search,
  SearchX,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Sun,
  UserRound,
  X,
} from "lucide-react";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Access, SignIn, Submissions } from "./account";
import { type Curation, isCurated, parseCuratedOverrides } from "./curation";
import { Details } from "./details";
import { AppliedTags, Card, defaults, FilterPanel, type Filters, matches } from "./gallery";
import { changeSession, type getLibrary, type SessionAction } from "./library";
import { format, useCopy } from "./libraryCopy";
import { demoCreator, type Persona, type RestrictedRating } from "./model";
import { Dialog, Discord, inline, Tomori, toggle } from "./ui";

const sections = [
  { name: "explore", icon: Compass },
  { name: "favorites", icon: Heart },
  { name: "submissions", icon: FolderOpen },
] as const;
const sorts = [
  { name: "trending", icon: Flame },
  { name: "newest", icon: Clock3 },
  { name: "mostDownloaded", icon: ArrowDownToLine },
  { name: "curated", icon: Star },
] as const;

type Section = (typeof sections)[number]["name"];
type Sort = (typeof sorts)[number]["name"];

const CURATED_OVERRIDES_KEY = "curatedOverrides";

function savedValue(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function savedIds(key: string): string[] | null {
  const ids = savedValue(key);
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : null;
}

export function App({ library, id }: { library: Awaited<ReturnType<typeof getLibrary>>; id?: string }) {
  const router = useRouter();
  const { copy, count } = useCopy();
  const { personas, newest, session } = library;
  const { contributor, confirmed, ratings } = session;
  const [section, setSection] = useState<Section>("explore");
  const [sort, setSort] = useState<Sort>("trending");
  const [list, setList] = useState(false);
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  const [curation, setCuration] = useState<Curation>(() => ({ legacyPicks: null, overrides: new Map() }));
  const [admin, setAdmin] = useState(false);
  const [light, setLight] = useState(false);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(defaults);
  const [filterOpen, setFilterOpen] = useState(false);
  const [login, setLogin] = useState<"account" | "submissions" | "rating" | null>(null);
  const [account, setAccount] = useState(false);
  const [access, setAccess] = useState<RestrictedRating | null>(null);
  const [publicationChanges, setPublicationChanges] = useState<string[]>([]);
  const hidden = personas.filter((p) => !!p.unpublished !== publicationChanges.includes(p.id)).map((p) => p.id);
  const input = useRef<HTMLInputElement>(null);
  const toast = useRef<HTMLDivElement>(null);
  const timeout = useRef<number>(0);
  const saving = useRef(false);
  const favorites = section === "favorites";
  const submissions = section === "submissions" && !!contributor;

  useLayoutEffect(() => {
    setFavoriteIds(savedIds("favorites") ?? []);
    setCuration({
      legacyPicks: savedIds("curated"),
      overrides: parseCuratedOverrides(savedValue(CURATED_OVERRIDES_KEY)),
    });
    setLight(document.documentElement.dataset.theme === "light");
  }, []);

  useEffect(() => {
    function focusSearch(e: KeyboardEvent) {
      if (e.key === "/" && document.activeElement !== input.current && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        input.current?.focus();
      }
    }
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  function toggleTheme() {
    const theme = light ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("theme", theme);
    setLight(!light);
  }

  async function updateSession(data: SessionAction) {
    if (saving.current) return false;
    saving.current = true;
    try {
      await changeSession({ data });
      await router.invalidate({ sync: true });
      return true;
    } catch {
      notify(copy.sessionError);
      return false;
    } finally {
      saving.current = false;
    }
  }

  function notify(message: string) {
    const el = toast.current;
    if (!el) return;
    el.textContent = message;
    el.showPopover();
    clearTimeout(timeout.current);
    timeout.current = window.setTimeout(() => el.hidePopover(), 2200);
  }

  function save(id: string) {
    const next = toggle(favoriteIds, id);
    setFavoriteIds(next);
    localStorage.setItem("favorites", JSON.stringify(next));
    notify(next.includes(id) ? copy.addedFavorite : copy.removedFavorite);
  }

  function curate(person: Persona) {
    const picked = !isCurated(person, curation);
    const overrides = new Map(curation.overrides).set(person.id, picked);
    setCuration({ ...curation, overrides });
    localStorage.setItem(CURATED_OVERRIDES_KEY, JSON.stringify(Object.fromEntries(overrides)));
    notify(picked ? copy.addedPick : copy.removedPick);
  }

  function open(next: string) {
    if (next) {
      void router.navigate({ to: "/persona/$id", params: { id: next }, replace: !!id, resetScroll: false });
    } else if (id) {
      void router.navigate({ to: "/", replace: true, resetScroll: false });
    }
  }

  function reset() {
    if (ratings.length) void updateSession("reset");
    setFilters(defaults);
    setSort("trending");
    setQuery("");
  }
  function navigate(target: Section) {
    if (target === "submissions" && !contributor) {
      setLogin("submissions");
      return;
    }
    open("");
    setQuery("");
    setFilters({ ...defaults, sfw: filters.sfw });
    if (section !== target) setSort("trending");
    setSection(target);
    window.scrollTo(0, 0);
  }

  const available = personas.filter((p) => !hidden.includes(p.id));
  const items = available.filter(
    (p) => (!favorites || favoriteIds.includes(p.id)) && (sort !== "curated" || isCurated(p, curation)),
  );
  const results = items.filter((p) => matches(p, query, filters));
  if (sort === "mostDownloaded") results.sort((a, b) => b.downloads - a.downloads);
  if (sort === "newest") results.sort((a, b) => newest.indexOf(a.id) - newest.indexOf(b.id));
  const current = available.find((p) => p.id === id);
  const index = results.findIndex((p) => p.id === id);
  const patch = (change: Partial<Filters>) => setFilters({ ...filters, ...change });
  const tagClick = (tag: string) => patch({ tags: toggle(filters.tags, tag) });
  const filterProps = {
    filters,
    items,
    verified: confirmed,
    ratings,
    reset,
    update: patch,
    toggleRating: (rating: RestrictedRating) => {
      if (confirmed) {
        void updateSession(rating);
        return;
      }
      setAccess(rating);
      if (!contributor) setLogin("rating");
    },
  };
  const emptyFavorites = favorites && !available.some((p) => favoriteIds.includes(p.id));
  return (
    <>
      <header className="topbar">
        <div className="shell">
          <button type="button" className="brand" onClick={() => navigate("explore")} aria-label={copy.home}>
            <Tomori />
            <span>{inline(copy.brand, <span>{copy.library}</span>)}</span>
          </button>
          <nav aria-label={copy.library}>
            {sections.map(({ name, icon: Icon }) => (
              <button
                type="button"
                key={name}
                aria-current={section === name ? "page" : undefined}
                onClick={() => navigate(name)}
              >
                <Icon />
                {copy[name]}
              </button>
            ))}
          </nav>
          <div className="user">
            <button
              type="button"
              className="round theme"
              aria-label={light ? copy.dark : copy.light}
              onClick={toggleTheme}
            >
              {light ? <Moon /> : <Sun />}
            </button>
            {contributor ? (
              <button type="button" className="button" onClick={() => setAccount(true)}>
                <UserRound />
                {admin ? copy.admin : contributor}
                <ChevronDown />
              </button>
            ) : (
              <button type="button" className="button primary" onClick={() => setLogin("account")}>
                <Discord />
                <span>{inline(copy.signInButton, <span className="long">{copy.withDiscord}</span>)}</span>
              </button>
            )}
          </div>
        </div>
      </header>
      {submissions ? (
        <Submissions
          mine={personas
            .filter((p) => p.creator === contributor)
            .sort((a, b) => Number(!!b.unpublished) - Number(!!a.unpublished))}
          hidden={hidden}
          toggle={(id) => {
            setPublicationChanges(toggle(publicationChanges, id));
            notify(hidden.includes(id) ? copy.publishedToast : copy.withdrawn);
          }}
          view={open}
          back={() => navigate("explore")}
        />
      ) : (
        <>
          <section className="hero">
            <div className="shell">
              <div className="hero-copy">
                <h1>
                  {favorites
                    ? inline(copy.favoritesHeading, <span>{copy.favoritesAccent}</span>)
                    : inline(copy.discoverHeading, <span>{copy.discoverAccent}</span>)}
                  <span className="sparkles" aria-hidden="true" />
                </h1>
                <div className="search-row">
                  <div className="search-box">
                    <Search />
                    <input
                      ref={input}
                      type="text"
                      value={query}
                      aria-label={copy.search}
                      autoComplete="off"
                      placeholder={copy.searchHint}
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setQuery("");
                      }}
                    />
                    {query ? (
                      <button
                        type="button"
                        className="round"
                        aria-label={copy.clearSearch}
                        onClick={() => {
                          setQuery("");
                          input.current?.focus();
                        }}
                      >
                        <X />
                      </button>
                    ) : (
                      <kbd>{copy.shortcut}</kbd>
                    )}
                  </div>
                  <button
                    type="button"
                    className="button random"
                    aria-label={copy.randomPersona}
                    disabled={!results.length}
                    onClick={() => open(results[Math.floor(Math.random() * results.length)].id)}
                  >
                    <Dice5 />
                    <span>{copy.random}</span>
                  </button>
                </div>
              </div>
            </div>
          </section>
          <main className="shell gallery">
            <aside>
              <FilterPanel {...filterProps} />
            </aside>
            <div className="results">
              <div className="toolbar">
                <button type="button" className="button mobile" onClick={() => setFilterOpen(true)}>
                  <SlidersHorizontal />
                  {copy.filters}
                </button>
                <div className="sorts">
                  {sorts.map(({ name, icon: Icon }) => (
                    <button type="button" key={name} aria-pressed={sort === name} onClick={() => setSort(name)}>
                      <Icon />
                      {copy[name]}
                    </button>
                  ))}
                </div>
                <div className="mobile select">
                  <select aria-label={copy.browse} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                    {sorts.map(({ name }) => (
                      <option key={name} value={name}>
                        {copy[name]}
                      </option>
                    ))}
                  </select>
                  <ChevronDown />
                </div>
                <span className="total" aria-live="polite">
                  {count(copy.personas, results.length)}
                </span>
                <div className="layouts">
                  <button type="button" aria-label={copy.grid} aria-pressed={!list} onClick={() => setList(false)}>
                    <LayoutGrid />
                  </button>
                  <button type="button" aria-label={copy.list} aria-pressed={list} onClick={() => setList(true)}>
                    <List />
                  </button>
                </div>
              </div>
              {sort === "curated" && (
                <p className="curation-note">
                  <Star />
                  {copy.curationNote}
                </p>
              )}
              <AppliedTags tags={filters.tags} remove={tagClick} />
              {results.length ? (
                <div className={list ? "cards list" : "cards"}>
                  {results.map((p) => (
                    <Card
                      key={p.id}
                      person={p}
                      curated={isCurated(p, curation)}
                      open={() => open(p.id)}
                      saved={favoriteIds.includes(p.id)}
                      onSave={() => save(p.id)}
                      select={tagClick}
                      selected={filters.tags}
                    />
                  ))}
                </div>
              ) : (
                <div className="empty">
                  {emptyFavorites ? <Heart /> : <SearchX />}
                  <h2>{emptyFavorites ? copy.noFavorites : copy.noMatches}</h2>
                  <p>{emptyFavorites ? copy.favoritesHint : copy.noMatchesHint}</p>
                  <button
                    type="button"
                    className="button"
                    onClick={() => (emptyFavorites ? navigate("explore") : reset())}
                  >
                    {emptyFavorites ? copy.explorePersonas : copy.clearFilters}
                  </button>
                </div>
              )}
            </div>
          </main>
        </>
      )}
      <footer className="shell between">
        <span>{copy.footer}</span>
        <span>{copy.samples}</span>
      </footer>
      {filterOpen && (
        <Dialog variant="filter-dialog" title={copy.filters} close={() => setFilterOpen(false)}>
          <FilterPanel {...filterProps} dismiss={() => setFilterOpen(false)} />
        </Dialog>
      )}
      {account && (
        <Dialog title={copy.account} close={() => setAccount(false)}>
          <h2>{contributor}</h2>
          <p>{confirmed ? copy.confirmed : copy.safe}</p>
          <button
            type="button"
            className="button"
            onClick={() => {
              setAdmin(!admin);
              setAccount(false);
              notify(admin ? copy.adminEnded : copy.adminEnabled);
            }}
          >
            <ShieldCheck />
            {admin ? copy.exitAdmin : copy.previewAdmin}
          </button>
          <button
            type="button"
            className="button"
            onClick={() => {
              setAccount(false);
              navigate("submissions");
            }}
          >
            <FolderOpen />
            {copy.submissions}
          </button>
          <button
            type="button"
            className="plain"
            onClick={async () => {
              if (!(await updateSession("signOut"))) return;
              setAccount(false);
              setAdmin(false);
              setPublicationChanges([]);
              navigate("explore");
              setFilters(defaults);
              setSort("trending");
              notify(copy.signedOut);
            }}
          >
            <LogOut />
            {copy.signOut}
          </button>
        </Dialog>
      )}
      {login && (
        <SignIn
          close={() => {
            setLogin(null);
            setAccess(null);
          }}
          confirm={async (asAdmin) => {
            if (!(await updateSession("signIn"))) return;
            setAdmin(asAdmin);
            if (login === "submissions") {
              setSection("submissions");
              window.scrollTo(0, 0);
            }
            if (login === "account") notify(asAdmin ? copy.adminEnabled : format(copy.signedIn, { name: demoCreator }));
            setLogin(null);
          }}
        />
      )}
      {access && !login && (
        <Access
          rating={access}
          close={() => setAccess(null)}
          verified={confirmed}
          confirm={async () => {
            if (!confirmed) await updateSession("confirm");
            else if (await updateSession(access)) setAccess(null);
          }}
        />
      )}
      {current && (
        <Details
          key={current.id}
          person={current}
          curated={isCurated(current, curation)}
          onCurate={admin ? () => curate(current) : undefined}
          close={() => open("")}
          saved={favoriteIds.includes(current.id)}
          onSave={() => save(current.id)}
          browse={
            !submissions && results.length > 1 && index >= 0
              ? (delta) => open(results[(index + delta + results.length) % results.length].id)
              : undefined
          }
          select={(tag) => {
            if (submissions) navigate("explore");
            else open("");
            setFilters({ ...defaults, sfw: filters.sfw, tags: [tag] });
            setQuery("");
            window.scrollTo(0, 0);
          }}
          notify={notify}
        />
      )}
      {id && !current && (
        <Dialog title={copy.unavailable} close={() => open("")}>
          <h2>{copy.unavailable}</h2>
          <p>{copy.unavailableHint}</p>
          <button type="button" className="button" onClick={() => open("")}>
            {copy.back}
          </button>
        </Dialog>
      )}
      <div role="status" className="toast" ref={toast} popover="manual" />
    </>
  );
}
