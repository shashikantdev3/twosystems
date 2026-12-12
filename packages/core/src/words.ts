// The words of a text that say what it is about. Shared by the signals and the
// follow-up signs. Part of twosystems, created by Shashikant.

const STOP_WORDS = new Set(
  "a again also an and any are as at be but by can do does for from has have here how i if in into is it its just me my no not now of on or our please so still that the then there this to too us was we what when where which why will with you your".split(
    " ",
  ),
);

/** Distinct lower-case words of three or more letters, without common filler words. */
export function contentWords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}_]{3,}/gu) ?? [];
  return new Set(words.filter((w) => !STOP_WORDS.has(w)));
}
