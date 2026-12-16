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
import { type Persona, portrait, type Rating } from "./model";
import { Dialog, Discord } from "./ui";

export function SignIn({ close, confirm }: { close: () => void; confirm: (asAdmin: boolean) => void }) {
  return (
    <Dialog title="Sign in" close={close}>
      <span className="symbol">
        <Discord />
      </span>
      <h2>Sign in with Discord</h2>
      <p>
        Try the library as <strong>mirri</strong>, a sample contributor. This demo doesn’t connect to Discord. Sign-in
        lasts until you refresh.
      </p>
      <button type="button" className="button primary" onClick={() => confirm(false)}>
        Continue as mirri
        <ChevronRight />
      </button>
      <button type="button" className="plain" onClick={() => confirm(true)}>
        <ShieldCheck />
        Preview as admin
      </button>
    </Dialog>
  );
}

export function Access({ rating, close, confirm }: { rating: Rating; close: () => void; confirm: () => void }) {
  const [verified, setVerified] = useState(false);
  return (
    <Dialog title="Content settings" close={close}>
      <span className="symbol">{verified ? <ShieldCheck /> : <LockKeyhole />}</span>
      <h2>{verified ? `Show ${rating} personas?` : "Adult access"}</h2>
      {verified ? (
        <>
          <p>
            Only enable {rating} if you’re 18 or older. You can turn it off in Filters. The other content ratings stay
            as they are.
          </p>
          <button type="button" className="button primary" onClick={confirm}>
            Enable {rating}
          </button>
        </>
      ) : (
        <>
          <p>
            In the proposed Discord flow, you’d run <code>/verify-age</code> in an age-restricted server channel with
            the same account.
          </p>
          <p>This preview simulates that step locally. It can’t verify your age.</p>
          <button type="button" className="button primary" onClick={() => setVerified(true)}>
            Simulate confirmation
          </button>
        </>
      )}
      <button type="button" className="plain" onClick={close}>
        Cancel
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
  const [current, setCurrent] = useState<Persona | null>(null);
  const [intro, setIntro] = useState(false);
  const publishing = current && hidden.includes(current.id);
  const close = () => setCurrent(null);
  return (
    <main className="shell submissions stack">
      <button type="button" className="plain" onClick={back}>
        <ArrowLeft />
        Explore personas
      </button>
      <div className="between">
        <h1>My submissions</h1>
        <button className="button primary" type="button" onClick={() => setIntro(true)}>
          <Plus />
          Publish from Discord
        </button>
      </div>
      <p>
        Your library listings are snapshots. Changes in Discord stay private until you publish a new snapshot. This demo
        resets on refresh.
      </p>
      {mine.map((person) => {
        const unpublished = hidden.includes(person.id);
        return (
          <article className="submission" key={person.id}>
            <img src={portrait(person.id)} alt="" />
            <div>
              <h2>{person.name}</h2>
              <small>{unpublished ? "Private" : "Published"}</small>
            </div>
            {!unpublished && (
              <button className="plain" type="button" onClick={() => view(person.id)}>
                View
              </button>
            )}
            <button type="button" className="button" onClick={() => setCurrent(person)}>
              {unpublished ? <FileText /> : <EyeOff />}
              {unpublished ? "Review" : "Withdraw"}
            </button>
          </article>
        );
      })}
      {intro && (
        <Dialog title="Publish from Discord" close={() => setIntro(false)}>
          <span className="symbol">
            <Discord />
          </span>
          <h2>Publish from Discord</h2>
          <p>
            In the proposed flow, use <code>/persona publish</code> to choose a persona in Discord. Add tags and a
            rating, then check the snapshot before you share it.
          </p>
          <p>The local demo uses a private sample persona. Nothing leaves your browser.</p>
          {hidden.length ? (
            <button
              type="button"
              className="button primary"
              onClick={() => {
                setIntro(false);
                setCurrent(mine.find((p) => hidden.includes(p.id)) ?? null);
              }}
            >
              Preview sample <ChevronRight />
            </button>
          ) : (
            <p>All your sample personas are already published.</p>
          )}
        </Dialog>
      )}
      {current && (
        <Dialog title={publishing ? "Review snapshot" : "Withdraw listing"} close={close}>
          {publishing ? (
            <>
              <h2>Review snapshot</h2>
              <div className="submission preview">
                <img src={portrait(current.id)} alt="" />
                <div>
                  <h3>{current.name}</h3>
                  <small>
                    by {current.creator} · {current.language} · {current.rating}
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
              <p>Only the details above appear in this preview. Chat history and memories stay private.</p>
            </>
          ) : (
            <>
              <h2>Withdraw {current.name}?</h2>
              <p>This hides the listing in the local gallery. You can publish it again from My submissions.</p>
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
                Publish in demo
              </>
            ) : (
              <>
                <Check />
                Confirm withdrawal
              </>
            )}
          </button>
        </Dialog>
      )}
    </main>
  );
}
