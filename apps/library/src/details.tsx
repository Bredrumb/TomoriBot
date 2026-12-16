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
import { format, useCopy } from "./libraryCopy";
import { Dialog, inline } from "./ui";

function Pager({
  index,
  total,
  change,
  label,
}: {
  index: number;
  total: number;
  change: (index: number) => void;
  label: "image" | "greeting";
}) {
  const { copy, number } = useCopy();
  return (
    <div className="pager">
      <button
        type="button"
        className="round"
        aria-label={label === "image" ? copy.previousImage : copy.previousGreeting}
        onClick={() => change((index + total - 1) % total)}
      >
        <ChevronLeft />
      </button>
      <span>{format(copy.position, { index: number(index + 1), total: number(total) })}</span>
      <button
        type="button"
        className="round"
        aria-label={label === "image" ? copy.nextImage : copy.nextGreeting}
        onClick={() => change((index + 1) % total)}
      >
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
  const { copy, count } = useCopy();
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
        <button type="button" className="enlarge" onClick={() => setPanel("art")} aria-label={copy.enlarge}>
          <img alt={person.name} src={portrait(art[cover])} />
          <Maximize2 />
        </button>
        {pager}
        {onCurate && (
          <button type="button" className="button curator" aria-pressed={curated} onClick={onCurate}>
            <Star fill={curated ? "currentColor" : "none"} />
            {curated ? copy.removePick : copy.addPick}
          </button>
        )}
      </div>
      <div className="profile stack">
        <div>
          <div className="meta">
            {person.post ? (
              <a href={`https://botbooru.com/character/${person.post}`} target="_blank" rel="noreferrer">
                {copy.sources[person.source]} <ExternalLink />
              </a>
            ) : (
              <span>
                {format(person.source === "TomoriBot" ? copy.community : copy.demo, {
                  source: copy.sources[person.source],
                })}
              </span>
            )}
            <b>{copy.ratings[person.rating]}</b>
            {curated && (
              <span className="star">
                <Star fill="currentColor" />
                {copy.curated}
              </span>
            )}
          </div>
          <h2>{person.name}</h2>
          <p className="byline">{inline(copy.by, <span>{person.creator}</span>)}</p>
        </div>
        <div className="stats">
          <span>
            <Globe2 />
            {person.language}
          </span>
          <span>
            <Download />
            {count(copy.downloads, person.downloads)}
          </span>
        </div>
        <p>{person.summary}</p>
        <Tags person={person} select={select} />
        <div className="greeting">
          <div className="between">
            <h3>
              <MessageSquareText />
              {copy.greeting}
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
            {copy.downloadAs}
          </button>
          <Favorite person={person} saved={saved} onSave={onSave} />
          <button
            type="button"
            className="round"
            title={copy.copyLink}
            aria-label={copy.copyLink}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(
                  new URL(`/persona/${encodeURIComponent(person.id)}`, window.location.origin).href,
                );
                notify(copy.copied);
              } catch {
                notify(copy.copyHint);
              }
            }}
          >
            <Link2 />
          </button>
        </div>
        <div className="between">
          <button type="button" className="plain" onClick={() => setPanel("report")}>
            <Flag />
            {copy.report}
          </button>
          {browse && (
            <div className="actions">
              <button type="button" className="plain" onClick={() => browse(-1)}>
                <ChevronLeft />
                {copy.previous}
              </button>
              <button type="button" className="plain" onClick={() => browse(1)}>
                {copy.next}
                <ChevronRight />
              </button>
            </div>
          )}
        </div>
      </div>
      {panel === "art" && (
        <Dialog variant="lightbox" title={copy.artwork} close={dismiss}>
          <img src={portrait(art[cover])} alt={person.name} />
          {pager}
        </Dialog>
      )}
      {panel === "download" && (
        <Dialog title={copy.downloadAs} close={dismiss}>
          <h2>{copy.downloadAs}</h2>
          <p>{format(copy.downloadHint, { name: person.name })}</p>
          {(["tomoribot", "sillytavern"] as const).map((format) => (
            <button
              key={format}
              type="button"
              className="choice"
              onClick={() => {
                downloadCard(person, format);
                dismiss();
                notify(copy.downloaded);
              }}
            >
              <FileJson />
              <span>
                {format === "tomoribot" ? copy.nativeFormat : copy.tavernFormat}
                <small>{format === "tomoribot" ? copy.nativeHint : copy.tavernHint}</small>
              </span>
              <Download />
            </button>
          ))}
          {person.rating !== "SFW" && <p>{copy.ratingHint}</p>}
        </Dialog>
      )}
      {panel === "report" && (
        <Dialog title={format(copy.reportTitle, { name: person.name })} close={dismiss}>
          <h2>{format(copy.reportTitle, { name: person.name })}</h2>
          <p>{copy.reportHint}</p>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              dismiss();
              notify(copy.reported);
            }}
          >
            <label>
              {copy.reason}
              <select required defaultValue="">
                <option value="" disabled>
                  {copy.selectReason}
                </option>
                {copy.reasons.map((reason) => (
                  <option key={reason}>{reason}</option>
                ))}
              </select>
            </label>
            <label>
              {copy.details}
              <textarea rows={3} maxLength={700} />
            </label>
            <button type="submit" className="button primary">
              {copy.simulateReport}
            </button>
          </form>
        </Dialog>
      )}
    </Dialog>
  );
}
