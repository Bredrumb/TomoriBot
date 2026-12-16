import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Globe2,
  Heart,
  LockKeyhole,
  RotateCcw,
  SlidersHorizontal,
  Star,
  X,
} from "lucide-react";
import { useState } from "react";
import { type Persona, portrait, type RestrictedRating, type Source } from "./model";
import { format, useCopy } from "./libraryCopy";
import { inline, toggle } from "./ui";

export type Filters = {
  source: Source | "All";
  language: string;
  tags: string[];
  sfw: boolean;
};

export const defaults: Filters = { source: "All", language: "", tags: [], sfw: true };

export function matches(p: Persona, query: string, filters: Filters) {
  const { source, tags, language, sfw } = filters;
  if (source !== "All" && p.source !== source) return false;
  if (language !== defaults.language && p.language !== language) return false;
  if ((!sfw && p.rating === "SFW") || !tags.every((tag) => p.tags.includes(tag))) return false;
  const words = query.trim().toLowerCase().split(/\s+/);
  const text = [p.name, p.aliases, p.summary, p.creator, ...p.tags].join(" ").toLowerCase();
  return words.every((word) => text.includes(word.replace(/^[@#]/, "")));
}

export function FilterPanel({
  items,
  filters,
  update,
  reset,
  verified,
  ratings,
  toggleRating,
  dismiss,
}: {
  items: Persona[];
  filters: Filters;
  update: (patch: Partial<Filters>) => void;
  reset: () => void;
  verified: boolean;
  ratings: RestrictedRating[];
  toggleRating: (rating: RestrictedRating) => void;
  dismiss?: () => void;
}) {
  const { copy, number } = useCopy();
  const [expanded, setExpanded] = useState(false);
  const allTags = items.flatMap((p) => p.tags);
  const tags = Array.from(new Set(allTags)).sort(
    (a, b) => allTags.filter((t) => t === b).length - allTags.filter((t) => t === a).length,
  );
  const visible = expanded ? tags : [...new Set([...tags.slice(0, 10), ...filters.tags])];
  return (
    <div className="filter-content">
      <div className="between filter-title">
        <h2>
          <SlidersHorizontal />
          {copy.filters}
        </h2>
        <button className="plain reset" type="button" onClick={reset}>
          <RotateCcw />
          {copy.reset}
        </button>
      </div>
      <section>
        <h3>{copy.source}</h3>
        {(["All", "TomoriBot", "BotBooru"] as const).map((source) => (
          <label className="field-row" key={source}>
            <input
              type="radio"
              name={dismiss ? "mobile-source" : "source"}
              checked={filters.source === source}
              onChange={() => update({ source })}
            />
            <span className="radio" />
            {source === "All" ? copy.allSources : copy.sources[source]}
            <span className="count">
              {number(source === "All" ? items.length : items.filter((p) => p.source === source).length)}
            </span>
          </label>
        ))}
      </section>
      <section>
        <h3>{copy.contentRating}</h3>
        {(["SFW", "NSFW", "NSFL"] as const).map((rating) => {
          const locked = !verified && rating !== "SFW";
          const selected = rating === "SFW" ? filters.sfw : ratings.includes(rating);
          return (
            <button
              type="button"
              key={rating}
              className="field-row"
              aria-pressed={selected}
              onClick={() => (rating === "SFW" ? update({ sfw: !filters.sfw }) : toggleRating(rating))}
            >
              <span className="box">{selected && <Check />}</span>
              {copy.ratings[rating]}
              {locked && <LockKeyhole className="lock" />}
            </button>
          );
        })}
      </section>
      <section>
        <h3>{copy.language}</h3>
        <div className="select">
          <Globe2 />
          <select
            aria-label={copy.language}
            value={filters.language}
            onChange={(e) => update({ language: e.target.value })}
          >
            <option value="">{copy.allLanguages}</option>
            {Array.from(new Set([...items.map((p) => p.language), filters.language]))
              .filter((language) => language !== defaults.language)
              .map((language) => (
                <option key={language}>{language}</option>
              ))}
          </select>
          <ChevronDown />
        </div>
      </section>
      <section>
        <h3>{copy.popularTags}</h3>
        <div className="tag-row">
          {visible.map((tag) => (
            <button
              className="tag"
              type="button"
              key={tag}
              aria-pressed={filters.tags.includes(tag)}
              onClick={() => update({ tags: toggle(filters.tags, tag) })}
            >
              {tag}
            </button>
          ))}
        </div>
        {tags.length > 10 && (
          <button className="plain expand" type="button" onClick={() => setExpanded(!expanded)}>
            {expanded ? copy.showFewer : copy.allTags} <ChevronRight />
          </button>
        )}
      </section>
      {dismiss && (
        <button type="button" className="button primary wide" onClick={dismiss}>
          {copy.showResults}
        </button>
      )}
    </div>
  );
}

export function Favorite({ person, saved, onSave }: { person: Persona; saved: boolean; onSave: () => void }) {
  const { copy } = useCopy();
  return (
    <button
      type="button"
      className="favorite round"
      onClick={onSave}
      aria-pressed={saved}
      aria-label={format(saved ? copy.removeFavorite : copy.addFavorite, { name: person.name })}
    >
      <Heart fill={saved ? "currentColor" : "none"} />
    </button>
  );
}

export function Tags({
  person,
  select,
  more,
  selected,
}: {
  person: Persona;
  select: (tag: string) => void;
  more?: () => void;
  selected?: string[];
}) {
  const { copy, number } = useCopy();
  return (
    <div className="tag-row">
      {person.tags.slice(0, more ? 2 : undefined).map((tag) => (
        <button
          type="button"
          className="tag"
          key={tag}
          aria-pressed={selected?.includes(tag)}
          onClick={() => select(tag)}
        >
          {tag}
        </button>
      ))}
      {more && person.tags.length > 2 && (
        <button
          type="button"
          className="tag extra"
          onClick={more}
          aria-label={format(copy.seeTags, { name: person.name })}
        >
          {format(copy.extraTags, { count: number(person.tags.length - 2) })}
        </button>
      )}
    </div>
  );
}

export function Card({
  person,
  curated,
  open,
  saved,
  onSave,
  select,
  selected,
}: {
  person: Persona;
  curated: boolean;
  open: () => void;
  saved: boolean;
  onSave: () => void;
  select: (tag: string) => void;
  selected: string[];
}) {
  const { copy, locale, count } = useCopy();
  return (
    <article className="card">
      <div className="cover">
        <img src={portrait(person.id)} alt="" loading="lazy" />
        {person.rating !== "SFW" && <span className="rating">{copy.ratings[person.rating]}</span>}
      </div>
      <div className="caption">
        <h2>
          <button type="button" className="card-open" title={person.name} onClick={open}>
            {person.name}
          </button>
          {curated && (
            <span className="star" title={copy.curatedBy}>
              <Star aria-label={copy.curated} fill="currentColor" />
            </span>
          )}
        </h2>
        <div className="between">
          <p className="byline">{inline(copy.by, <span>{person.creator}</span>)}</p>
          <span className="downloads" title={count(copy.downloads, person.downloads)}>
            <Download />
            {person.downloads
              .toLocaleString(locale, { notation: "compact", maximumFractionDigits: 1 })
              .toLocaleLowerCase(locale)}
          </span>
        </div>
        <p className="summary">{person.summary}</p>
        <Tags person={person} more={open} select={select} selected={selected} />
      </div>
      <Favorite person={person} saved={saved} onSave={onSave} />
    </article>
  );
}

export function AppliedTags({ tags, remove }: { tags: string[]; remove: (tag: string) => void }) {
  const { copy } = useCopy();
  if (!tags.length) return null;
  return (
    <div className="tag-row applied">
      {tags.map((tag) => (
        <button
          type="button"
          className="tag"
          aria-label={format(copy.removeFilter, { tag })}
          key={tag}
          onClick={() => remove(tag)}
        >
          {tag} <X />
        </button>
      ))}
    </div>
  );
}
