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
import { type Persona, portrait, type Rating, type Source } from "./model";
import { number, toggle } from "./ui";

export type Filters = {
  source: Source | "All";
  language: string;
  tags: string[];
  ratings: Rating[];
};

export const defaults: Filters = { source: "All", language: "All languages", tags: [], ratings: ["SFW"] };

export function matches(p: Persona, query: string, filters: Filters) {
  const { source, tags, language, ratings } = filters;
  if (source !== "All" && p.source !== source) return false;
  if (language !== defaults.language && p.language !== language) return false;
  if (!ratings.includes(p.rating) || !tags.every((tag) => p.tags.includes(tag))) return false;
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
  requestAccess,
  dismiss,
}: {
  items: Persona[];
  filters: Filters;
  update: (patch: Partial<Filters>) => void;
  reset: () => void;
  verified: boolean;
  requestAccess: (rating: Rating) => void;
  dismiss?: () => void;
}) {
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
          Filters
        </h2>
        <button className="plain reset" type="button" onClick={reset}>
          <RotateCcw />
          Reset
        </button>
      </div>
      <section>
        <h3>Source</h3>
        {(["All", "TomoriBot", "BotBooru"] as const).map((source) => (
          <label className="field-row" key={source}>
            <input
              type="radio"
              name={dismiss ? "mobile-source" : "source"}
              checked={filters.source === source}
              onChange={() => update({ source })}
            />
            <span className="radio" />
            {source === "All" ? "All sources" : source}
            <span className="count">
              {source === "All" ? items.length : items.filter((p) => p.source === source).length}
            </span>
          </label>
        ))}
      </section>
      <section>
        <h3>Content rating</h3>
        {(["SFW", "NSFW", "NSFL"] as const).map((rating) => {
          const locked = !verified && rating !== "SFW";
          return (
            <button
              type="button"
              key={rating}
              className="field-row"
              aria-pressed={filters.ratings.includes(rating)}
              onClick={() => (locked ? requestAccess(rating) : update({ ratings: toggle(filters.ratings, rating) }))}
            >
              <span className="box">{filters.ratings.includes(rating) && <Check />}</span>
              {rating}
              {locked && <LockKeyhole className="lock" />}
            </button>
          );
        })}
      </section>
      <section>
        <h3>Language</h3>
        <div className="select">
          <Globe2 />
          <select aria-label="Language" value={filters.language} onChange={(e) => update({ language: e.target.value })}>
            <option>{defaults.language}</option>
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
        <h3>Popular tags</h3>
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
            {expanded ? "Show fewer" : "All tags"} <ChevronRight />
          </button>
        )}
      </section>
      {dismiss && (
        <button type="button" className="button primary wide" onClick={dismiss}>
          Show results
        </button>
      )}
    </div>
  );
}

export function Favorite({ person, saved, onSave }: { person: Persona; saved: boolean; onSave: () => void }) {
  return (
    <button
      type="button"
      className="favorite round"
      onClick={onSave}
      aria-pressed={saved}
      aria-label={saved ? `Remove ${person.name} from favorites` : `Add ${person.name} to favorites`}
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
        <button type="button" className="tag extra" onClick={more} aria-label={`See all tags for ${person.name}`}>
          +{person.tags.length - 2}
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
  return (
    <article className="card">
      <div className="cover">
        <img src={portrait(person.id)} alt="" loading="lazy" />
        {person.rating !== "SFW" && <span className="rating">{person.rating}</span>}
      </div>
      <div className="caption">
        <h2>
          <button type="button" className="card-open" title={person.name} onClick={open}>
            {person.name}
          </button>
          {curated && (
            <span className="star" title="Curated by library admins">
              <Star aria-label="Curated" fill="currentColor" />
            </span>
          )}
        </h2>
        <div className="between">
          <p className="byline">
            by <span>{person.creator}</span>
          </p>
          <span className="downloads" title={`${person.downloads.toLocaleString("en")} downloads`}>
            <Download />
            {number(person.downloads)}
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
  if (!tags.length) return null;
  return (
    <div className="tag-row applied">
      {tags.map((tag) => (
        <button type="button" className="tag" aria-label={`Remove filter ${tag}`} key={tag} onClick={() => remove(tag)}>
          {tag} <X />
        </button>
      ))}
    </div>
  );
}
