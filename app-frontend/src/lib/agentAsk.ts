/** Longer than this isn't a question to put over the box: it's read in the conversation. */
const QUESTION_MAX = 200;
/** All of it is the question, though it ends without a mark. */
const PLAIN_MAX = 120;

const ENDS_ASKING = /[?？؟][)"'”’»*_`\s]*$/;
/** Where one sentence ends and the next begins; Chinese and Japanese leave no space there. */
const BREAK = /[.!?؟…:][)"'”’»*_`]*\s+|[。！？]\s*/g;

/**
 * What an agent wrote when it asked, as what it said and what it asked: "I
 * have both ready. Which first?" is a message, then the question over the box
 * where the answer goes. Nothing to lift out (`question` null): it stays in
 * the conversation as it was written.
 */
export function splitQuestion(text: string): { said: string; question: string | null } {
  const whole = text.trim();
  if (!whole) return { said: "", question: null };
  const cut = whole.lastIndexOf("\n");
  const line = whole.slice(cut + 1).trim();
  if (!ENDS_ASKING.test(line)) {
    return cut < 0 && whole.length <= PLAIN_MAX ? { said: "", question: whole } : { said: whole, question: null };
  }
  const from = [...line.matchAll(BREAK)].map((one) => one.index + one[0].length).filter((end) => end < line.length).at(-1) ?? 0;
  const last = line.slice(from);
  if (last.length > QUESTION_MAX) return { said: whole, question: null };
  // The part of the line before it, and the lines over that.
  const said = whole.slice(0, whole.length - last.length).trim();
  // A bold question, or one in a list, comes out as its words alone.
  return { said, question: last.replace(/^[-*•]\s+/, "") };
}
