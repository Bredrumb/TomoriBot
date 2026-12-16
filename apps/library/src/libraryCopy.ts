import { createContext, useContext } from "react";
import type { Rating, Source } from "./model";

type Count = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };

interface LibraryCopy {
  title: string;
  description: string;
  brand: string;
  library: string;
  home: string;
  explore: string;
  favorites: string;
  submissions: string;
  trending: string;
  newest: string;
  mostDownloaded: string;
  curated: string;
  dark: string;
  light: string;
  admin: string;
  signIn: string;
  signInButton: string;
  withDiscord: string;
  signInTitle: string;
  discoverHeading: string;
  discoverAccent: string;
  favoritesHeading: string;
  favoritesAccent: string;
  search: string;
  searchHint: string;
  clearSearch: string;
  shortcut: string;
  random: string;
  randomPersona: string;
  browse: string;
  grid: string;
  list: string;
  curationNote: string;
  personas: Count;
  downloads: Count;
  noFavorites: string;
  noMatches: string;
  favoritesHint: string;
  noMatchesHint: string;
  explorePersonas: string;
  clearFilters: string;
  footer: string;
  samples: string;
  unavailable: string;
  unavailableHint: string;
  back: string;
  close: string;
  filters: string;
  reset: string;
  source: string;
  allSources: string;
  sources: Record<Source, string>;
  contentRating: string;
  ratings: Record<Rating, string>;
  language: string;
  allLanguages: string;
  popularTags: string;
  showFewer: string;
  allTags: string;
  showResults: string;
  removeFilter: string;
  seeTags: string;
  extraTags: string;
  removeFavorite: string;
  addFavorite: string;
  addedFavorite: string;
  removedFavorite: string;
  by: string;
  curatedBy: string;
  previous: string;
  next: string;
  previousImage: string;
  nextImage: string;
  previousGreeting: string;
  nextGreeting: string;
  position: string;
  enlarge: string;
  artwork: string;
  greeting: string;
  removePick: string;
  addPick: string;
  addedPick: string;
  removedPick: string;
  community: string;
  demo: string;
  copyLink: string;
  copied: string;
  copyHint: string;
  downloadAs: string;
  downloadHint: string;
  downloaded: string;
  nativeFormat: string;
  nativeHint: string;
  tavernFormat: string;
  tavernHint: string;
  ratingHint: string;
  report: string;
  reportTitle: string;
  reportHint: string;
  reported: string;
  reason: string;
  selectReason: string;
  reasons: string[];
  details: string;
  simulateReport: string;
  account: string;
  confirmed: string;
  safe: string;
  exitAdmin: string;
  previewAdmin: string;
  adminEnded: string;
  adminEnabled: string;
  signOut: string;
  signedOut: string;
  signedIn: string;
  signInHint: string;
  continueAs: string;
  sessionError: string;
  settings: string;
  showRating: string;
  adult: string;
  adultHint: string;
  enable: string;
  accessHint: string;
  verifyCommand: string;
  simulated: string;
  confirm: string;
  cancel: string;
  publishedToast: string;
  withdrawn: string;
  publishDiscord: string;
  snapshots: string;
  private: string;
  published: string;
  view: string;
  review: string;
  withdraw: string;
  publishHint: string;
  publishCommand: string;
  demoHint: string;
  previewSample: string;
  allPublished: string;
  reviewSnapshot: string;
  withdrawTitle: string;
  credit: string;
  privacy: string;
  withdrawHint: string;
  publish: string;
  confirmWithdrawal: string;
}

export const libraryCopyByLocale: Record<string, LibraryCopy> = {
  en: {
    title: "Tomori Library",
    description: "Browse community personas and download sample cards for TomoriBot or SillyTavern.",
    brand: "Tomori{value}",
    library: "Library",
    home: "Tomori Library home",
    explore: "Explore",
    favorites: "Favorites",
    submissions: "My submissions",
    trending: "Trending",
    newest: "Newest",
    mostDownloaded: "Most downloaded",
    curated: "Curated",
    dark: "Use dark theme",
    light: "Use light theme",
    admin: "Admin",
    signIn: "Sign in",
    signInButton: "Sign in{value}",
    withDiscord: " with Discord",
    signInTitle: "Sign in with Discord",
    discoverHeading: "Discover {value}",
    discoverAccent: "personas",
    favoritesHeading: "Your {value}",
    favoritesAccent: "favorites",
    search: "Search personas",
    searchHint: "Search personas, creators, or tags…",
    clearSearch: "Clear search",
    shortcut: "/",
    random: "Random",
    randomPersona: "Random persona",
    browse: "Browse personas",
    grid: "Grid view",
    list: "List view",
    curationNote: "Selected by library admins",
    personas: { one: "{count} persona", other: "{count} personas" },
    downloads: { one: "{count} download", other: "{count} downloads" },
    noFavorites: "No favorites yet",
    noMatches: "No matching personas",
    favoritesHint: "Tap the heart on a persona to save it here.",
    noMatchesHint: "Try a different search or change your filters.",
    explorePersonas: "Explore personas",
    clearFilters: "Clear all filters",
    footer: "Tomori Library · Local prototype",
    samples: "Sample listings and download counts",
    unavailable: "Persona unavailable",
    unavailableHint: "This listing may be private or hidden by your content settings.",
    back: "Back to library",
    close: "Close",
    filters: "Filters",
    reset: "Reset",
    source: "Source",
    allSources: "All sources",
    sources: { TomoriBot: "TomoriBot", BotBooru: "BotBooru" },
    contentRating: "Content rating",
    ratings: { SFW: "SFW", NSFW: "NSFW", NSFL: "NSFL" },
    language: "Language",
    allLanguages: "All languages",
    popularTags: "Popular tags",
    showFewer: "Show fewer",
    allTags: "All tags",
    showResults: "Show results",
    removeFilter: "Remove filter {tag}",
    seeTags: "See all tags for {name}",
    extraTags: "+{count}",
    removeFavorite: "Remove {name} from favorites",
    addFavorite: "Add {name} to favorites",
    addedFavorite: "Added to favorites",
    removedFavorite: "Removed from favorites",
    by: "by {value}",
    curatedBy: "Curated by library admins",
    previous: "Previous",
    next: "Next",
    previousImage: "Previous image",
    nextImage: "Next image",
    previousGreeting: "Previous greeting",
    nextGreeting: "Next greeting",
    position: "{index} / {total}",
    enlarge: "Enlarge artwork",
    artwork: "Artwork",
    greeting: "Greeting",
    removePick: "Remove from Curated",
    addPick: "Add to Curated",
    addedPick: "Added to Curated",
    removedPick: "Removed from Curated",
    community: "{source} Community",
    demo: "{source} · Demo",
    copyLink: "Copy link",
    copied: "Local link copied",
    copyHint: "Copy the link from your address bar",
    downloadAs: "Download as…",
    downloadHint:
      "These sample files contain the description and greetings for {name}. They exclude artwork and private data.",
    downloaded: "Download started",
    nativeFormat: "TomoriBot JSON",
    nativeHint: "Saves greetings as sample dialogue.",
    tavernFormat: "SillyTavern V2 JSON",
    tavernHint: "Includes alternate greetings, creator and tags.",
    ratingHint: "Choose TomoriBot JSON to keep the content rating when importing into TomoriBot.",
    report: "Report",
    reportTitle: "Report {name}",
    reportHint: "This is a local preview. Reports stay in this tab.",
    reported: "Report simulated. Nothing was sent.",
    reason: "Reason",
    selectReason: "Select a reason",
    reasons: ["Incorrect content rating", "Attribution or ownership", "Private information", "Other"],
    details: "Additional details",
    simulateReport: "Simulate report",
    account: "Account",
    confirmed: "Demo account · Adult access simulated",
    safe: "Demo account · Safe browsing",
    exitAdmin: "Exit admin preview",
    previewAdmin: "Preview as admin",
    adminEnded: "Admin preview ended",
    adminEnabled: "Admin preview enabled",
    signOut: "Sign out",
    signedOut: "Signed out",
    signedIn: "Signed in as {name}",
    signInHint:
      "Try the library as {value}, a sample contributor. This demo doesn't connect to Discord. Sign-in lasts for this browser session.",
    continueAs: "Continue as {name}",
    sessionError: "Couldn't update your session. Refresh and try again.",
    settings: "Content settings",
    showRating: "Show {rating} personas?",
    adult: "Adult access",
    adultHint:
      "Only enable {rating} if you're 18 or older. You can turn it off in Filters. The other content ratings stay as they are.",
    enable: "Enable {rating}",
    accessHint:
      "In the proposed Discord flow, you'd run {value} in an age-restricted server channel with the same account.",
    verifyCommand: "/verify-age",
    simulated: "This preview simulates that step locally. It can't verify your age.",
    confirm: "Simulate confirmation",
    cancel: "Cancel",
    publishedToast: "Published in demo",
    withdrawn: "Listing withdrawn",
    publishDiscord: "Publish from Discord",
    snapshots:
      "Your library listings are snapshots. Changes in Discord stay private until you publish a new snapshot. This demo resets on refresh.",
    private: "Private",
    published: "Published",
    view: "View",
    review: "Review",
    withdraw: "Withdraw",
    publishHint:
      "In the proposed flow, use {value} to choose a persona in Discord. Add tags and a rating, then check the snapshot before you share it.",
    publishCommand: "/persona publish",
    demoHint: "The local demo uses a private sample persona. Publishing changes stay in this tab.",
    previewSample: "Preview sample",
    allPublished: "All your sample personas are already published.",
    reviewSnapshot: "Review snapshot",
    withdrawTitle: "Withdraw {name}?",
    credit: "by {creator} · {language} · {rating}",
    privacy: "Only the details above appear in this preview. Chat history and memories stay private.",
    withdrawHint: "This hides the listing in the local gallery. You can publish it again from My submissions.",
    publish: "Publish in demo",
    confirmWithdrawal: "Confirm withdrawal",
  },
};

export const LocaleContext = createContext("en");

export function format(template: string, values: Record<string, string>) {
  return template.replace(/\{(\w+)\}/g, (_, key) => values[key]);
}

export function useCopy() {
  const locale = useContext(LocaleContext);
  const number = (value: number) => value.toLocaleString(locale);
  function count(forms: Count, value: number) {
    const rule = new Intl.PluralRules(locale).select(value);
    return format(forms[rule] ?? forms.other, { count: number(value) });
  }
  return { copy: libraryCopyByLocale[locale], locale, number, count };
}
