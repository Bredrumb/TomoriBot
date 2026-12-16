import { type Persona, portrait, type RestrictedRating } from "./model";

export interface Session {
  contributor: string | null;
  confirmed: boolean;
  ratings: RestrictedRating[];
}

export const anonymous: Session = { contributor: null, confirmed: false, ratings: [] };

export function canView(person: Persona, session: Session) {
  if (person.unpublished && person.creator !== session.contributor) return false;
  return (
    person.rating === "SFW" ||
    (session.contributor !== null && session.confirmed && session.ratings.includes(person.rating))
  );
}

export function publicPreview(person: Persona | undefined, origin: string) {
  if (!person || !canView(person, anonymous)) return null;
  return { title: person.name, description: person.summary, image: new URL(portrait(person.id), origin).href };
}
