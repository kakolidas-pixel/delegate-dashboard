/** Benchmark checks with enough to them to be tested. */

/**
 * That a summary says reporting is now permitted and no longer required. "Allows"
 * or "removes the obligation" say so as well as "may" does.
 */
export const saysPermission = (summary: string) =>
  /\bmay\b|\ballow\w*|\bpermi\w*|\boption\w*|\bvoluntar\w*|\bdiscretion\w*|\bno longer (?:be )?(?:required|obliged|mandatory|bound)\b|\b(?:removes?|lifts?|drops?|ends?) (?:the |its |their )?(?:mandatory |reporting )*(?:obligation|requirement|duty)\b/i.test(summary) &&
  !/\b(?:still|remains?) (?:required|obliged|mandatory|bound)\b|\bmay not\b/i.test(summary);
