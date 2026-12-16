/**
 * A lookup is a list the site declares in code: its knowledge entry and the
 * name a form reads it by. Startup publishes every lookup, so a deploy is the
 * one way a list changes. A run pins the edition in force when it starts, and
 * each row it opens carries a ref, so a form reads `lookup.<as>` from the
 * edition its work was done against.
 */
export interface Lookup<T = unknown> {
  domain: string;
  key: string;
  /** The name a row's form reads it by: `lookup.<as>`. */
  as: string;
  data: T;
}

/** One choice in a list: the value an answer stores, the label a person sees. */
export interface Choice { value: string; label: string }
/** One checklist item. */
export interface CheckItem { id: string; label: string }

/** A list of choices, read as `lookup.<as>.items`. */
export interface Choices { items: Choice[] }
/** A checklist, read as `lookup.<as>.items`. */
export interface Checklist { items: CheckItem[] }

/** The ref a row carries to one edition of a lookup. */
export interface LookupRef { domain: string; key: string; version: number; as: string }

/** One lookup as a run pinned it: its edition and its data. */
export interface PinnedLookup<T = unknown> { version: number; data: T }
/** The lookups a run pinned, by `domain/key`. */
export type Pinned = Record<string, PinnedLookup>;

/** A lookup's id: `domain/key`. */
export const lookupId = ({ domain, key }: Pick<Lookup, 'domain' | 'key'>) => `${domain}/${key}`;

function pinnedOf<T>(pinned: Pinned, lookup: Lookup<T>): PinnedLookup<T> {
  const found = pinned[lookupId(lookup)];
  if (!found) throw new Error(`lookup ${lookupId(lookup)} was not pinned`);
  return found as PinnedLookup<T>;
}

/** The refs a row carries to the editions the run pinned. */
export const refsOf = (pinned: Pinned, ...lookups: Lookup[]): LookupRef[] =>
  lookups.map((lookup) => ({ domain: lookup.domain, key: lookup.key, version: pinnedOf(pinned, lookup).version, as: lookup.as }));

/** The data of the edition the run pinned, for a run that decides by it. */
export const dataOf = <T>(pinned: Pinned, lookup: Lookup<T>): T => pinnedOf(pinned, lookup).data;
