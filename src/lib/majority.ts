/** The committee's thresholds (specification §9). Every count in the application comes from here. */
function denominator(n: number): number {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`Invalid denominator: ${n}`);
  return n;
}

export const simpleMajority = (n: number) => (denominator(n) === 0 ? 0 : Math.floor(n / 2) + 1);
export const specialMajority = (n: number) => Math.ceil((2 * denominator(n)) / 3);
export const oneThird = (n: number) => Math.ceil(denominator(n) / 3);

/** Quorum is a strict majority of registered voting delegations. Nobody registered means no quorum. */
export function hasQuorum(votingPresent: number, votingRegistered: number): boolean {
  return denominator(votingRegistered) > 0 && denominator(votingPresent) >= simpleMajority(votingRegistered);
}

/** A vote cannot pass with nobody eligible, however the threshold rounds. */
export function carries(votesFor: number, eligible: number, needed = simpleMajority(eligible)): boolean {
  return denominator(eligible) > 0 && denominator(votesFor) <= eligible && votesFor >= needed;
}
