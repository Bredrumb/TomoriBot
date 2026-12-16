import {
  ArrowLeft,
  BookOpenCheck,
  Check,
  ChevronRight,
  EyeOff,
  FileText,
  LockKeyhole,
  Plus,
  ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import { format, useCopy } from "./libraryCopy";
import { demoCreator, type Persona, portrait, type RestrictedRating } from "./model";
import { Dialog, Discord, inline } from "./ui";

export function SignIn({ close, confirm }: { close: () => void; confirm: (asAdmin: boolean) => void }) {
  const { copy } = useCopy();
  return (
    <Dialog title={copy.signIn} close={close}>
      <span className="symbol">
        <Discord />
      </span>
      <h2>{copy.signInTitle}</h2>
      <p>{inline(copy.signInHint, <strong>{demoCreator}</strong>)}</p>
      <button type="button" className="button primary" onClick={() => confirm(false)}>
        {format(copy.continueAs, { name: demoCreator })}
        <ChevronRight />
      </button>
      <button type="button" className="plain" onClick={() => confirm(true)}>
        <ShieldCheck />
        {copy.previewAdmin}
      </button>
    </Dialog>
  );
}

export function Access({
  rating,
  verified,
  close,
  confirm,
}: {
  rating: RestrictedRating;
  verified: boolean;
  close: () => void;
  confirm: () => void;
}) {
  const { copy } = useCopy();
  const values = { rating: copy.ratings[rating] };
  return (
    <Dialog title={copy.settings} close={close}>
      <span className="symbol">{verified ? <ShieldCheck /> : <LockKeyhole />}</span>
      <h2>{verified ? format(copy.showRating, values) : copy.adult}</h2>
      {verified ? (
        <>
          <p>{format(copy.adultHint, values)}</p>
          <button type="button" className="button primary" onClick={confirm}>
            {format(copy.enable, values)}
          </button>
        </>
      ) : (
        <>
          <p>{inline(copy.accessHint, <code>{copy.verifyCommand}</code>)}</p>
          <p>{copy.simulated}</p>
          <button type="button" className="button primary" onClick={confirm}>
            {copy.confirm}
          </button>
        </>
      )}
      <button type="button" className="plain" onClick={close}>
        {copy.cancel}
      </button>
    </Dialog>
  );
}

export function Submissions({
  mine,
  hidden,
  toggle,
  back,
  view,
}: {
  mine: Persona[];
  hidden: string[];
  toggle: (id: string) => void;
  back: () => void;
  view: (id: string) => void;
}) {
  const { copy } = useCopy();
  const [current, setCurrent] = useState<Persona | null>(null);
  const [intro, setIntro] = useState(false);
  const publishing = current && hidden.includes(current.id);
  const close = () => setCurrent(null);
  return (
    <main className="shell submissions stack">
      <button type="button" className="plain" onClick={back}>
        <ArrowLeft />
        {copy.explorePersonas}
      </button>
      <div className="between">
        <h1>{copy.submissions}</h1>
        <button className="button primary" type="button" onClick={() => setIntro(true)}>
          <Plus />
          {copy.publishDiscord}
        </button>
      </div>
      <p>{copy.snapshots}</p>
      {mine.map((person) => {
        const unpublished = hidden.includes(person.id);
        return (
          <article className="submission" key={person.id}>
            <img src={portrait(person.id)} alt="" />
            <div>
              <h2>{person.name}</h2>
              <small>{unpublished ? copy.private : copy.published}</small>
            </div>
            {!unpublished && (
              <button className="plain" type="button" onClick={() => view(person.id)}>
                {copy.view}
              </button>
            )}
            <button type="button" className="button" onClick={() => setCurrent(person)}>
              {unpublished ? <FileText /> : <EyeOff />}
              {unpublished ? copy.review : copy.withdraw}
            </button>
          </article>
        );
      })}
      {intro && (
        <Dialog title={copy.publishDiscord} close={() => setIntro(false)}>
          <span className="symbol">
            <Discord />
          </span>
          <h2>{copy.publishDiscord}</h2>
          <p>{inline(copy.publishHint, <code>{copy.publishCommand}</code>)}</p>
          <p>{copy.demoHint}</p>
          {hidden.length ? (
            <button
              type="button"
              className="button primary"
              onClick={() => {
                setIntro(false);
                setCurrent(mine.find((p) => hidden.includes(p.id)) ?? null);
              }}
            >
              {copy.previewSample} <ChevronRight />
            </button>
          ) : (
            <p>{copy.allPublished}</p>
          )}
        </Dialog>
      )}
      {current && (
        <Dialog
          title={publishing ? copy.reviewSnapshot : format(copy.withdrawTitle, { name: current.name })}
          close={close}
        >
          {publishing ? (
            <>
              <h2>{copy.reviewSnapshot}</h2>
              <div className="submission preview">
                <img src={portrait(current.id)} alt="" />
                <div>
                  <h3>{current.name}</h3>
                  <small>
                    {format(copy.credit, {
                      creator: current.creator,
                      language: current.language,
                      rating: copy.ratings[current.rating],
                    })}
                  </small>
                </div>
              </div>
              <p>{current.summary}</p>
              <p className="greeting">{current.greetings[0]}</p>
              <div className="tag-row">
                {current.tags.map((tag) => (
                  <span className="tag" key={tag}>
                    {tag}
                  </span>
                ))}
              </div>
              <p>{copy.privacy}</p>
            </>
          ) : (
            <>
              <h2>{format(copy.withdrawTitle, { name: current.name })}</h2>
              <p>{copy.withdrawHint}</p>
            </>
          )}
          <button
            type="button"
            className="button primary"
            onClick={() => {
              toggle(current.id);
              close();
            }}
          >
            {publishing ? (
              <>
                <BookOpenCheck />
                {copy.publish}
              </>
            ) : (
              <>
                <Check />
                {copy.confirmWithdrawal}
              </>
            )}
          </button>
        </Dialog>
      )}
    </main>
  );
}
