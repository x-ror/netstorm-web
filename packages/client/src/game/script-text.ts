/**
 * The texts of the original's scripts, made fit to be shown: without their markup and set anew in
 * lines.
 */
/** "~y" and the like: the colour and the weight of what follows, in the players' missions. */
const COLOURS = /~[a-z.]/gi;
// The mission loader already reads the timer from the section's timeout field.
const TIMEOUT = /^\$Timeout=.*$/gim;

export function text(sections: Record<string, unknown>, name: string): string {
  const value = sections[name];
  return typeof value === 'string'
    ? value.replace(/\r\n?/g, '\n').replace(COLOURS, '').replace(TIMEOUT, '')
    : '';
}

const titleKey = (line: string) =>
  line
    .trim()
    .toLowerCase()
    .replace(/[\s!.?:]+$/, '');

/** Drop a first line that repeats the mission title, which the menu shows as a heading. Case,
 * spacing and closing punctuation may differ ("Capture The Priest!" for "Capture The Priest"). */
export function withoutTitle(body: string, title: string): string {
  const lines = body.trim().split('\n');
  return lines[0] !== undefined && titleKey(lines[0]) === titleKey(title)
    ? lines.slice(1).join('\n')
    : body;
}

/** An attribution line under a quote: "--Lament of Light". An inline dash ("--and yours") is not. */
const ATTRIBUTION = /^(?:--\s*[A-Z]|—\s+\p{Lu})/u;

/**
 * Reflow a text written for the original's 640 px windows. Paragraphs are split on blank lines,
 * even ones holding spaces. A paragraph that opens with a quotation mark is an epigraph or verse
 * and keeps its line breaks; in others, lines are joined with a space, except attribution lines.
 * Only line-end whitespace is touched, so spacing inside a line stays.
 */
export function reflow(body: string): string {
  return body
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n/)
    .map((paragraph) => {
      const lines = paragraph
        .split('\n')
        .map((line) => line.trimEnd())
        .filter((line) => line.trim());

      if (/^\s*["«]/.test(lines[0] ?? '')) {
        return lines.join('\n');
      }

      const out: string[] = [];

      for (const line of lines) {
        if (out.length && !ATTRIBUTION.test(line.trim())) {
          out[out.length - 1] += ` ${line.trimStart()}`;
        } else {
          out.push(out.length ? line.trimStart() : line);
        }
      }

      return out.join('\n');
    })
    .filter((paragraph) => paragraph.trim())
    .join('\n\n')
    .trim();
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
