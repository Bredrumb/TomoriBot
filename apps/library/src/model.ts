export type Rating = "SFW" | "NSFW" | "NSFL";
export type Source = "TomoriBot" | "BotBooru";

export interface Persona {
  id: string;
  name: string;
  creator: string;
  source: Source;
  rating: Rating;
  language: string;
  downloads: number;
  tags: string[];
  summary: string;
  greetings: string[];
  aliases?: string;
  artwork?: string[];
  post?: number;
  curated?: boolean;
}

export function portrait(id: string) {
  return `/portraits/${id}.webp`;
}
