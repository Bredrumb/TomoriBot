import "@fontsource-variable/nunito";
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
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Access, SignIn, Submissions } from "./account";
import { catalog, draft, newest } from "./catalog";
import { Details } from "./details";
import { AppliedTags, Card, defaults, FilterPanel, type Filters, matches } from "./gallery";
import type { Rating } from "./model";
import { Dialog, Discord, Tomori, toggle } from "./ui";
import "./style.css";

const personas = [...catalog, draft];
const sections = [
  { name: "Explore", icon: Compass },
  { name: "Favorites", icon: Heart },
  { name: "My submissions", icon: FolderOpen },
] as const;
const sorts = [
  { name: "Trending", icon: Flame },
  { name: "Newest", icon: Clock3 },
  { name: "Most downloaded", icon: ArrowDownToLine },
  { name: "Curated", icon: Star },
] as const;

type Section = (typeof sections)[number]["name"];
type Sort = (typeof sorts)[number]["name"];

function savedIds(key: string, initial: string[] = []): string[] {
  try {
    const value = localStorage.getItem(key);
    if (value === null) return initial;
    const ids: unknown = JSON.parse(value);
    return Array.isArray(ids) ? personas.filter((p) => ids.includes(p.id)).map((p) => p.id) : [];
  } catch {
    return [];
  }
}

function App() {
  const [section, setSection] = useState<Section>("Explore");
  const [sort, setSort] = useState<Sort>("Trending");
  const [list, setList] = useState(false);
  const [favoriteIds, setFavoriteIds] = useState(() => savedIds("favorites"));
  const [curated, setCurated] = useState(() =>
    savedIds(
      "curated",
      catalog.filter((p) => p.curated).map((p) => p.id),
    ),
  );
  const [admin, setAdmin] = useState(false);
  const [light, setLight] = useState(() => localStorage.getItem("theme") === "light");
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(defaults);
  const [filterOpen, setFilterOpen] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [login, setLogin] = useState<"account" | "submissions" | "rating" | null>(null);
  const [account, setAccount] = useState(false);
  const [verified, setVerified] = useState(false);
  const [access, setAccess] = useState<Rating | null>(null);
  const [hidden, setHidden] = useState([draft.id]);
  const [id, setId] = useState(location.hash.slice(1));
  const input = useRef<HTMLInputElement>(null);
  const toast = useRef<HTMLDivElement>(null);
  const timeout = useRef<number>(0);
  const favorites = section === "Favorites";
  const submissions = section === "My submissions";

  useEffect(() => {
    function listen() {
      setId(location.hash.slice(1));
    }
    function focusSearch(e: KeyboardEvent) {
      if (e.key === "/" && document.activeElement !== input.current && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        input.current?.focus();
      }
    }
    window.addEventListener("hashchange", listen);
    window.addEventListener("keydown", focusSearch);
    return () => {
      window.removeEventListener("hashchange", listen);
      window.removeEventListener("keydown", focusSearch);
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = light ? "light" : "dark";
    localStorage.setItem("theme", light ? "light" : "dark");
  }, [light]);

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
    notify(next.includes(id) ? "Added to favorites" : "Removed from favorites");
  }

  function curate(id: string) {
    const next = toggle(curated, id);
    setCurated(next);
    localStorage.setItem("curated", JSON.stringify(next));
    notify(next.includes(id) ? "Added to Curated" : "Removed from Curated");
  }

  function open(id: string) {
    if (id && !location.hash) location.hash = id;
    else history.replaceState(null, "", id ? `#${id}` : location.pathname);
    setId(id);
  }

  function reset() {
    setFilters(defaults);
    setSort("Trending");
    setQuery("");
  }
  function navigate(target: Section) {
    if (target === "My submissions" && !signedIn) {
      setLogin("submissions");
      return;
    }
    open("");
    setQuery("");
    setFilters({ ...defaults, ratings: filters.ratings });
    if (section !== target) setSort("Trending");
    setSection(target);
    window.scrollTo(0, 0);
  }

  const available = personas.filter(
    (p) => !hidden.includes(p.id) && (p.rating === "SFW" || (verified && filters.ratings.includes(p.rating))),
  );
  const items = available.filter(
    (p) => (!favorites || favoriteIds.includes(p.id)) && (sort !== "Curated" || curated.includes(p.id)),
  );
  const results = items.filter((p) => matches(p, query, filters));
  if (sort === "Most downloaded") results.sort((a, b) => b.downloads - a.downloads);
  if (sort === "Newest") results.sort((a, b) => newest.indexOf(a.id) - newest.indexOf(b.id));
  const current = available.find((p) => p.id === id);
  const index = results.findIndex((p) => p.id === id);
  const patch = (change: Partial<Filters>) => setFilters({ ...filters, ...change });
  const tagClick = (tag: string) => patch({ tags: toggle(filters.tags, tag) });
  const filterProps = {
    filters,
    items,
    verified,
    reset,
    update: patch,
    requestAccess: (rating: Rating) => {
      setAccess(rating);
      if (!signedIn) setLogin("rating");
    },
  };
  const count = `${results.length} ${results.length === 1 ? "persona" : "personas"}`;
  const emptyFavorites = favorites && favoriteIds.length === 0;
  return (
    <>
      <header className="topbar">
        <div className="shell">
          <button type="button" className="brand" onClick={() => navigate("Explore")} aria-label="Tomori Library home">
            <Tomori />
            <span>
              Tomori<span>Library</span>
            </span>
          </button>
          <nav aria-label="Library">
            {sections.map(({ name, icon: Icon }) => (
              <button
                type="button"
                key={name}
                aria-current={section === name ? "page" : undefined}
                onClick={() => navigate(name)}
              >
                <Icon />
                {name}
              </button>
            ))}
          </nav>
          <div className="user">
            <button
              type="button"
              className="round theme"
              aria-label={light ? "Use dark theme" : "Use light theme"}
              onClick={() => setLight(!light)}
            >
              {light ? <Moon /> : <Sun />}
            </button>
            {signedIn ? (
              <button type="button" className="button" onClick={() => setAccount(true)}>
                <UserRound />
                {admin ? "Admin" : "mirri"}
                <ChevronDown />
              </button>
            ) : (
              <button type="button" className="button primary" onClick={() => setLogin("account")}>
                <Discord />
                <span>
                  Sign in<span className="long"> with Discord</span>
                </span>
              </button>
            )}
          </div>
        </div>
      </header>
      {submissions ? (
        <Submissions
          mine={[draft, ...catalog.filter((p) => p.creator === "mirri")]}
          hidden={hidden}
          toggle={(id) => {
            setHidden(toggle(hidden, id));
            notify(hidden.includes(id) ? "Published in demo" : "Listing withdrawn");
          }}
          view={open}
          back={() => navigate("Explore")}
        />
      ) : (
        <>
          <section className="hero">
            <div className="shell">
              <div className="hero-copy">
                <h1>
                  {favorites ? (
                    <>
                      Your <span>favorites</span>
                    </>
                  ) : (
                    <>
                      Discover <span>personas</span>
                    </>
                  )}
                  <span className="sparkles" aria-hidden="true" />
                </h1>
                <div className="search-row">
                  <div className="search-box">
                    <Search />
                    <input
                      ref={input}
                      type="text"
                      value={query}
                      aria-label="Search personas"
                      autoComplete="off"
                      placeholder="Search personas, creators, or tags…"
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setQuery("");
                      }}
                    />
                    {query ? (
                      <button
                        type="button"
                        className="round"
                        aria-label="Clear search"
                        onClick={() => {
                          setQuery("");
                          input.current?.focus();
                        }}
                      >
                        <X />
                      </button>
                    ) : (
                      <kbd>/</kbd>
                    )}
                  </div>
                  <button
                    type="button"
                    className="button random"
                    aria-label="Random persona"
                    disabled={!results.length}
                    onClick={() => open(results[Math.floor(Math.random() * results.length)].id)}
                  >
                    <Dice5 />
                    <span>Random</span>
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
                  Filters
                </button>
                <div className="sorts">
                  {sorts.map(({ name, icon: Icon }) => (
                    <button type="button" key={name} aria-pressed={sort === name} onClick={() => setSort(name)}>
                      <Icon />
                      {name}
                    </button>
                  ))}
                </div>
                <div className="mobile select">
                  <select aria-label="Browse personas" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                    {sorts.map(({ name }) => (
                      <option key={name}>{name}</option>
                    ))}
                  </select>
                  <ChevronDown />
                </div>
                <span className="total" aria-live="polite">
                  {count}
                </span>
                <div className="layouts">
                  <button type="button" aria-label="Grid view" aria-pressed={!list} onClick={() => setList(false)}>
                    <LayoutGrid />
                  </button>
                  <button type="button" aria-label="List view" aria-pressed={list} onClick={() => setList(true)}>
                    <List />
                  </button>
                </div>
              </div>
              {sort === "Curated" && (
                <p className="curation-note">
                  <Star />
                  Selected by library admins
                </p>
              )}
              <AppliedTags tags={filters.tags} remove={tagClick} />
              {results.length ? (
                <div className={list ? "cards list" : "cards"}>
                  {results.map((p) => (
                    <Card
                      key={p.id}
                      person={p}
                      curated={curated.includes(p.id)}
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
                  <h2>{emptyFavorites ? "No favorites yet" : "No matching personas"}</h2>
                  <p>
                    {emptyFavorites
                      ? "Tap the heart on a persona to save it here."
                      : "Try a different search or change your filters."}
                  </p>
                  <button
                    type="button"
                    className="button"
                    onClick={() => (emptyFavorites ? navigate("Explore") : reset())}
                  >
                    {emptyFavorites ? "Explore personas" : "Clear all filters"}
                  </button>
                </div>
              )}
            </div>
          </main>
        </>
      )}
      <footer className="shell between">
        <span>Tomori Library · Local prototype</span>
        <span>Sample listings and download counts</span>
      </footer>
      {filterOpen && (
        <Dialog variant="filter-dialog" title="Filters" close={() => setFilterOpen(false)}>
          <FilterPanel {...filterProps} dismiss={() => setFilterOpen(false)} />
        </Dialog>
      )}
      {account && (
        <Dialog title="Account" close={() => setAccount(false)}>
          <h2>mirri</h2>
          <p>Demo account · {verified ? "Adult access simulated" : "Safe browsing"}</p>
          <button
            type="button"
            className="button"
            onClick={() => {
              setAdmin(!admin);
              setAccount(false);
              notify(admin ? "Admin preview ended" : "Admin preview enabled");
            }}
          >
            <ShieldCheck />
            {admin ? "Exit admin preview" : "Preview as admin"}
          </button>
          <button
            type="button"
            className="button"
            onClick={() => {
              setAccount(false);
              navigate("My submissions");
            }}
          >
            <FolderOpen />
            My submissions
          </button>
          <button
            type="button"
            className="plain"
            onClick={() => {
              setAccount(false);
              setSignedIn(false);
              setAdmin(false);
              setVerified(false);
              navigate("Explore");
              reset();
              notify("Signed out");
            }}
          >
            <LogOut />
            Sign out
          </button>
        </Dialog>
      )}
      {login && (
        <SignIn
          close={() => {
            setLogin(null);
            setAccess(null);
          }}
          confirm={(asAdmin) => {
            setAdmin(asAdmin);
            setSignedIn(true);
            if (login === "submissions") {
              setSection("My submissions");
              window.scrollTo(0, 0);
            }
            if (login === "account") notify(asAdmin ? "Admin preview enabled" : "Signed in as mirri");
            setLogin(null);
          }}
        />
      )}
      {access && !login && (
        <Access
          rating={access}
          close={() => setAccess(null)}
          confirm={() => {
            setVerified(true);
            patch({ ratings: toggle(filters.ratings, access) });
            setAccess(null);
          }}
        />
      )}
      {current && (
        <Details
          key={current.id}
          person={current}
          curated={curated.includes(current.id)}
          onCurate={admin ? () => curate(current.id) : undefined}
          close={() => open("")}
          saved={favoriteIds.includes(current.id)}
          onSave={() => save(current.id)}
          browse={
            !submissions && results.length > 1 && index >= 0
              ? (delta) => open(results[(index + delta + results.length) % results.length].id)
              : undefined
          }
          select={(tag) => {
            if (submissions) navigate("Explore");
            else open("");
            setFilters({ ...defaults, ratings: filters.ratings, tags: [tag] });
            setQuery("");
            window.scrollTo(0, 0);
          }}
          notify={notify}
        />
      )}
      {id && !current && (
        <Dialog title="Unavailable" close={() => open("")}>
          <h2>Persona unavailable</h2>
          <p>This listing may be private or hidden by your content settings.</p>
          <button type="button" className="button" onClick={() => open("")}>
            Back to library
          </button>
        </Dialog>
      )}
      <div role="status" className="toast" ref={toast} popover="manual" />
    </>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
