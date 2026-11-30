/*
 * Ending variations of "No Turning Back" (screenplay section 6), used by chapters 8 to 10.  [T]
 *
 *   'full'        full reconciliation, the canonical ending (default whenever the meters are mid or high)
 *   'strained'    Lucia stays with Adrian but needs separation and counseling before trust is rebuilt
 *   'independent' Lucia chooses to leave; Adrian still cooperates (non-canonical alternate ending)
 *   'failed'      Adrian withheld key information: weaker case, more severe consequences (cautionary branch)
 *
 * Picked in two steps:
 *   end of M32 "No One Leaves Alone": luciaTrust      -> flags.ch8_luciaPath = 'full' | 'strained' | 'independent'
 *   end of M35 "Statements":          federalCooperation (+ ch8_luciaPath) -> flags.ending
 * Thresholds: realism-config.js story.endings (failedCooperationBelow / independentBelow / strainedBelow).
 * The variants only change a few lines in M36 and the final caption in M39; every mission's beats stay the same.
 */

import { ScriptApi } from '../../StoryTypes';

export type EndingId = 'full' | 'strained' | 'independent' | 'failed';

export const ENDING_DEFAULTS = { failedCooperationBelow: 30, independentBelow: 25, strainedBelow: 40 };

function thresholds(c: ScriptApi): { failedCooperationBelow: number; independentBelow: number; strainedBelow: number }
{
	const out: any = { failedCooperationBelow: ENDING_DEFAULTS.failedCooperationBelow, independentBelow: ENDING_DEFAULTS.independentBelow, strainedBelow: ENDING_DEFAULTS.strainedBelow };
	const s: any = c && c.story && c.story.settings ? c.story.settings.endings : null;
	if (s && typeof s === 'object') for (const k in out) if (typeof s[k] === 'number' && isFinite(s[k])) out[k] = s[k];
	return out;
}

function meter(c: ScriptApi, key: string): number
{
	const m: any = c && c.meters ? c.meters : null;
	const v = m ? Number(m[key]) : NaN;
	return isFinite(v) ? v : 50;
}

/** End of M32: where Lucia stands after Adrian tells her everything. */
export function luciaPath(c: ScriptApi): 'full' | 'strained' | 'independent'
{
	const t = thresholds(c), trust = meter(c, 'luciaTrust');
	if (trust < t.independentBelow) return 'independent';
	if (trust < t.strainedBelow) return 'strained';
	return 'full';
}

/** End of M35: the final ending. A failed cooperation outweighs the relationship path. */
export function finalEnding(c: ScriptApi): EndingId
{
	const t = thresholds(c);
	if (meter(c, 'federalCooperation') < t.failedCooperationBelow) return 'failed';
	const p = c.flags ? c.flags.ch8_luciaPath : '';
	return p === 'strained' || p === 'independent' ? p : 'full';
}

/** The ending chosen at M35 (canon when chapter 9 was never played, e.g. a replay from the mission menu). */
export function endingOf(c: ScriptApi): EndingId
{
	const e = c && c.flags ? c.flags.ending : '';
	return e === 'strained' || e === 'independent' || e === 'failed' ? e : 'full';
}

/** M36: the sentence text (realism-config.js story.sentencing). */
export function sentencingText(c: ScriptApi, ending: EndingId): string
{
	const s: any = c && c.story && c.story.settings ? c.story.settings.sentencing : null;
	const def = 'The sentence reflects both the seriousness of the offenses and the substantial assistance provided: meaningful legal consequences, a term of supervision, restitution where applicable, and restrictions.';
	const defFailed = 'With key information withheld, the court gives the assistance less weight. The sentence is longer, followed by supervision, restitution where applicable, and restrictions.';
	if (ending === 'failed') return s && typeof s.failedCooperation === 'string' && s.failedCooperation ? s.failedCooperation : defFailed;
	return s && typeof s.text === 'string' && s.text ? s.text : def;
}
