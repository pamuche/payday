import type { GobdMode } from "../config.js";
import type { IsoDate } from "../dates.js";
import type { Hasher } from "./chain.js";
import { hashEntry } from "./chain.js";
import type { PostedEntry, PreparedEntry } from "./types.js";

export type Decision = { allowed: true } | { allowed: false; reason: string };

const allow: Decision = { allowed: true };
const deny = (reason: string): Decision => ({ allowed: false, reason });

export interface PolicyContext {
  mode: GobdMode;
  closedYears?: ReadonlySet<IsoDate>;
  lockedUntil?: IsoDate;
}

/**
 * The only place that decides what the GoBD mode allows (CLAUDE.md, PLAN 3.2).
 * Double-entry checks are not here: they run in every mode (prepareEntry).
 */
export const GobdPolicy = {
  /** Whether a posted entry may be changed or deleted. */
  canChange(
    entry: Pick<PostedEntry, "hash" | "date" | "fiscalYear" | "number">,
    ctx: PolicyContext,
  ): Decision {
    if (entry.hash !== undefined)
      return deny(
        `entry ${entry.number} was posted in GoBD strict mode and can only be reversed (Storno)`,
      );
    if (ctx.mode === "strict")
      return deny(
        "GoBD strict mode: posted entries can only be reversed (Storno)",
      );
    if (ctx.closedYears?.has(entry.fiscalYear.start))
      return deny(`fiscal year ${entry.fiscalYear.label} is closed`);
    if (ctx.lockedUntil && entry.date <= ctx.lockedUntil)
      return deny(`the period up to ${ctx.lockedUntil} is locked`);
    return allow;
  },

  /** Strict: numbers are gapless; relaxed: a deleted number stays unused (a visible gap). */
  numbersMayHaveGaps(mode: GobdMode): boolean {
    return mode === "relaxed";
  },

  /** Strict entries join the hash chain and stay immutable even if the mode is switched later. */
  chainsOnPost(mode: GobdMode): boolean {
    return mode === "strict";
  },

  /**
   * Whether a bank import posts its bookings (against "Unzugeordnet") at once. Strict keeps them as
   * drafts: once posted, every one would need a Storno when its Gegenkonto is assigned.
   */
  postsImports(mode: GobdMode): boolean {
    return mode === "relaxed";
  },

  /**
   * Whether a file that is only linked (its original lies outside PayDay) needs a copy in the archive
   * once it belongs to this booking: a change or loss outside must not break the books (PLAN F2c).
   */
  archivesLinkedFiles(mode: GobdMode, entry: Pick<PostedEntry, "hash">): boolean {
    return mode === "strict" || entry.hash !== undefined;
  },

  /**
   * Whether a document may leave the archive. Not once it belonged to a booking posted in strict
   * mode, also when that link was taken back since.
   */
  canDeleteDocument(everLinked: readonly Pick<PostedEntry, "hash">[]): Decision {
    return everLinked.some((e) => e.hash !== undefined) ? deny("the document belongs to a booking posted in GoBD strict mode") : allow;
  },

  /** Switching to relaxed is refused while the current fiscal year is closed. */
  canSwitchMode(
    from: GobdMode,
    to: GobdMode,
    currentYearClosed: boolean,
  ): Decision {
    if (from === to) return allow;
    if (to === "relaxed" && currentYearClosed)
      return deny(
        "the current fiscal year is closed; GoBD mode can't be relaxed",
      );
    return allow;
  },
};

/** Turn a prepared entry into a posted one. The caller supplies number, time and the chain head. */
export function postEntry(
  entry: PreparedEntry,
  opts: {
    number: number;
    postedAt: string;
    postedBy?: string;
    mode: GobdMode;
    prevHash: string;
  },
  hasher: Hasher,
): PostedEntry {
  const posted: PostedEntry = {
    ...entry,
    number: opts.number,
    postedAt: opts.postedAt,
  };
  if (opts.postedBy) posted.postedBy = opts.postedBy;
  if (!GobdPolicy.chainsOnPost(opts.mode)) return posted;
  posted.prevHash = opts.prevHash;
  posted.hash = hashEntry(posted, hasher);
  return posted;
}
