/**
 * The chapters of the campaign, read from the original's data.
 */
import { asRecord, text, reflow } from './script-text.js';

/** A chapter of the campaign at one difficulty: an `offical*.english` file of the original. */
export interface Chapter {
  /** The file, `offical31` for instance. */
  id: string;
  /** Its title, the difficulty left out: "Struggle For Freedom". */
  name: string;
  /** None for the lessons, which are the same at each. */
  difficulty: 'easy' | 'normal' | 'hard' | null;
  /** The text of its Overview page. */
  text: string;
  /** Its missions in order, each with the missions completed before it can be played (its
   * `$Checked` line's last field, `{DoneTheWarBegins}`). The secret one of "Priest Training" asks
   * for itself: another mission leads to it. */
  missions: { id: string; after: string[] }[];
}

/** The chapters that are the same at every difficulty: "Early Missions" and "Priest Training". */
const LESSONS = new Set(['offical1', 'offical2']);

/**
 * The campaign as the original's Campaign menu lists it (tell.english [UCampaign], FUN_00507ee0):
 * the `offical*` files in the order of their names, each a chapter at one difficulty with an
 * Overview whose `$Checked=label,MissionBegin,File,{DoneFile},{DonePrevious}` lines are its
 * missions.
 */
export function campaignOf(raw: unknown): Chapter[] {
  const chapters: Chapter[] = [];
  const files = (Array.isArray(raw) ? raw : [])
    .map(asRecord)
    .filter((file) => /^offical\d+$/.test(String(file.file)))
    .sort((a, b) => String(a.file).localeCompare(String(b.file)));

  for (const file of files) {
    const title = String(asRecord(file.header).title ?? '');
    const level = /^(.*?)\s*\((Easy|Normal|Hard)\)$/.exec(title);
    const overview = text(asRecord(file.sections), 'Overview');
    const missions = [
      ...overview.matchAll(/^\$Checked=[^,]*,MissionBegin,([^,]+),[^,]*,(.*)$/gm),
    ].map(([, id, after]) => ({
      id: id!.trim().toLowerCase(),
      after: [...(after ?? '').matchAll(/\{Done([^}]+)\}/gi)].map(([, done]) =>
        done!.toLowerCase(),
      ),
    }));

    if ((!level && !LESSONS.has(String(file.file))) || !missions.length) {
      continue;
    }

    chapters.push({
      id: String(file.file),
      name: level?.[1] ?? title,
      difficulty: (level?.[2]?.toLowerCase() ?? null) as Chapter['difficulty'],
      text: reflow(
        overview
          .split('\n')
          .filter((line) => !/^\s*[{$]/.test(line))
          .join('\n')
          .trim(),
      ),
      missions,
    });
  }

  return chapters;
}
