import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileJson,
  Flag,
  Globe2,
  Link2,
  Maximize2,
  MessageSquareText,
  Star,
} from "lucide-react";
import { useEffect, useState } from "react";
import { downloadCard } from "./download";
import { Favorite, Tags } from "./gallery";
import { type Persona, portrait } from "./model";
import { Dialog } from "./ui";

function Pager({
  index,
  total,
  change,
  label,
}: {
  index: number;
  total: number;
  change: (index: number) => void;
  label: string;
}) {
  return (
    <div className="pager">
      <button
        type="button"
        className="round"
        aria-label={`Previous ${label}`}
        onClick={() => change((index + total - 1) % total)}
      >
        <ChevronLeft />
      </button>
      <span>
        {index + 1} / {total}
      </span>
      <button type="button" className="round" aria-label={`Next ${label}`} onClick={() => change((index + 1) % total)}>
        <ChevronRight />
      </button>
    </div>
  );
}

export function Details({
  person,
  curated,
  onCurate,
  saved,
  onSave,
  select,
  close,
  browse,
  notify,
}: {
  person: Persona;
  curated: boolean;
  onCurate?: () => void;
  saved: boolean;
  onSave: () => void;
  select: (tag: string) => void;
  close: () => void;
  browse?: (delta: number) => void;
  notify: (text: string) => void;
}) {
  const [panel, setPanel] = useState<"art" | "download" | "report" | null>(null);
  const [cover, setCover] = useState(0);
  const [line, setLine] = useState(0);
  const art = [person.id, ...(person.artwork ?? [])];
  const dismiss = () => setPanel(null);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (panel) return;
      if (e.key === "ArrowLeft") browse?.(-1);
      if (e.key === "ArrowRight") browse?.(1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [browse, panel]);
  const pager = art.length > 1 && <Pager index={cover} total={art.length} change={setCover} label="image" />;
  return (
    <Dialog title={person.name} close={close} variant="detail">
      <div className="showcase">
        <button type="button" className="enlarge" onClick={() => setPanel("art")} aria-label="Enlarge artwork">
          <img alt={person.name} src={portrait(art[cover])} />
          <Maximize2 />
        </button>
        {pager}
        {onCurate && (
          <button type="button" className="button curator" aria-pressed={curated} onClick={onCurate}>
            <Star fill={curated ? "currentColor" : "none"} />
            {curated ? "Remove from Curated" : "Add to Curated"}
          </button>
        )}
      </div>
      <div className="profile stack">
        <div>
          <div className="meta">
            {person.post ? (
              <a href={`https://botbooru.com/character/${person.post}`} target="_blank" rel="noreferrer">
                {person.source} <ExternalLink />
              </a>
            ) : (
              <span>
                {person.source} {person.source === "TomoriBot" ? "Community" : "· Demo"}
              </span>
            )}
            <b>{person.rating}</b>
            {curated && (
              <span className="star">
                <Star fill="currentColor" />
                Curated
              </span>
            )}
          </div>
          <h2>{person.name}</h2>
          <p className="byline">
            by <span>{person.creator}</span>
          </p>
        </div>
        <div className="stats">
          <span>
            <Globe2 />
            {person.language}
          </span>
          <span>
            <Download />
            {person.downloads.toLocaleString("en")} downloads
          </span>
        </div>
        <p>{person.summary}</p>
        <Tags person={person} select={select} />
        <div className="greeting">
          <div className="between">
            <h3>
              <MessageSquareText />
              Greeting
            </h3>
            {person.greetings.length > 1 && (
              <Pager label="greeting" index={line} total={person.greetings.length} change={setLine} />
            )}
          </div>
          <p key={line}>{person.greetings[line]}</p>
        </div>
        <div className="actions">
          <button type="button" className="button primary" onClick={() => setPanel("download")}>
            <Download />
            Download as…
          </button>
          <Favorite person={person} saved={saved} onSave={onSave} />
          <button
            type="button"
            className="round"
            title="Copy link"
            aria-label="Copy link"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(window.location.href);
                notify("Local link copied");
              } catch {
                notify("Copy the link from your address bar");
              }
            }}
          >
            <Link2 />
          </button>
        </div>
        <div className="between">
          <button type="button" className="plain" onClick={() => setPanel("report")}>
            <Flag />
            Report
          </button>
          {browse && (
            <div className="actions">
              <button type="button" className="plain" onClick={() => browse(-1)}>
                <ChevronLeft />
                Previous
              </button>
              <button type="button" className="plain" onClick={() => browse(1)}>
                Next
                <ChevronRight />
              </button>
            </div>
          )}
        </div>
      </div>
      {panel === "art" && (
        <Dialog variant="lightbox" title="Artwork" close={dismiss}>
          <img src={portrait(art[cover])} alt={person.name} />
          {pager}
        </Dialog>
      )}
      {panel === "download" && (
        <Dialog title="Download as" close={dismiss}>
          <h2>Download as…</h2>
          <p>
            These sample files contain the description and greetings for {person.name}. Artwork and private data are
            excluded.
          </p>
          {(["tomoribot", "sillytavern"] as const).map((format) => (
            <button
              key={format}
              type="button"
              className="choice"
              onClick={() => {
                downloadCard(person, format);
                dismiss();
                notify("Download started");
              }}
            >
              <FileJson />
              <span>
                {format === "tomoribot" ? "TomoriBot JSON" : "SillyTavern V2 JSON"}
                <small>
                  {format === "tomoribot"
                    ? "Saves greetings as sample dialogue."
                    : "Includes alternate greetings, creator and tags."}
                </small>
              </span>
              <Download />
            </button>
          ))}
          {person.rating !== "SFW" && (
            <p>Choose TomoriBot JSON to keep the content rating when importing into TomoriBot.</p>
          )}
        </Dialog>
      )}
      {panel === "report" && (
        <Dialog title="Report persona" close={dismiss}>
          <h2>Report {person.name}</h2>
          <p>This is a local preview. Reports stay in this tab.</p>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              dismiss();
              notify("Report simulated. Nothing was sent.");
            }}
          >
            <label>
              Reason
              <select required defaultValue="">
                <option value="" disabled>
                  Select a reason
                </option>
                <option>Incorrect content rating</option>
                <option>Attribution or ownership</option>
                <option>Private information</option>
                <option>Other</option>
              </select>
            </label>
            <label>
              Additional details
              <textarea rows={3} maxLength={700} />
            </label>
            <button type="submit" className="button primary">
              Simulate report
            </button>
          </form>
        </Dialog>
      )}
    </Dialog>
  );
}
