/*
 * RealismCharacterRoster.ts  [Y]
 * ------------------------------
 * Who the player can play as (pure data, no three.js: the headless tests use it directly).
 *
 * Sources, in list order:
 *   1. 'player'            "Your character": the realism-multiplayer.js identity (male.glb / female.glb by its gender,
 *                          tinted with its skin colour). Free Roam / Online only.
 *   2. Story characters    window.REALISM_STORY_CHARACTERS (realism-story-characters.js) merged with realism-config.js
 *                          story.cast and the built-in cast (StoryActors.storyCast / castEntry): displayName, gender,
 *                          model, scale, heightM, shirt / pants / skin / shoes. The game's own male.glb / female.glb
 *                          (or model '') are dressed in the cast colours like the story actors; any other .glb is
 *                          shown with its own textures.
 *   3. 'npc:<key>'         the pedestrian GLBs (RealismNPCs: male, female, femaleAthlete), own textures.
 *                          Free Roam / Online only.
 *
 * Never in the roster:
 *   - the old "block" character: Sketchbook's default box man, build/assets/boxman.glb (the fallback player /
 *     NPC model). Any entry whose model is boxman.glb, or whose id is 'boxman' / 'block', is dropped.
 *   - the VIP club dancers (RealismVipDancer.ts) and anything named like a dancer (id / displayName matching
 *     /dancer|stripper/i), and any cast entry with `playable: false`.
 *
 * Unlocks (Story Mode only): the protagonist (story.protagonistId, default 'ethan') always; any other story
 * character once they appear in a mission the save has COMPLETED: the mission's `cast` list, spawnActor ids
 * (or their opts.cast), say() / walkSay() speakers and phoneCall callers / line speakers. Derived from the
 * save's completed list every time, so it can't drift from the save. Free Roam / Online: everything unlocked.
 *
 * Selections: localStorage 'realism.characters.v1' = { v: 1, sel: { story, freeroam, online } }.
 */

import { DEFAULT_CAST, storyCast, castEntry } from '../story/StoryActors';

export type CharMode = 'story' | 'freeroam' | 'online';
export const CHAR_MODES: CharMode[] = ['story', 'freeroam', 'online'];
export const CHAR_LS_KEY = 'realism.characters.v1';
export const PLAYER_ID = 'player';
export const MODEL_DIR = 'build/assets/characters/';
export const BLOCK_MODEL_RE = /(^|\/)boxman\.glb$/i;
const BLOCK_IDS = ['boxman', 'block'];
const DANCER_RE = /dancer|stripper/i;

/** The pedestrian GLBs (same list as RealismNPCs.loadModel). */
export const NPC_MODELS: { key: string; name: string; gender: string; path: string; heightM: number }[] = [
	{ key: 'male', name: 'Man', gender: 'male', path: MODEL_DIR + 'male.glb', heightM: 1.70 },
	{ key: 'female', name: 'Woman', gender: 'female', path: MODEL_DIR + 'female.glb', heightM: 1.68 },
	{ key: 'femaleAthlete', name: 'Athletic Woman', gender: 'female', path: MODEL_DIR + 'female-athlete.glb', heightM: 1.70 },
];

export interface RosterEntry
{
	id: string;
	name: string;
	role: string;
	source: 'player' | 'story' | 'npc';
	gender: string;
	model: string;        // .glb path ('' = the identity's model, 'player' only)
	dress: boolean;       // vertex-colour outfit (game's male / female.glb in cast colours)
	heightM: number;
	sizeMul: number;
	fit: boolean;
	scale: number;
	skin?: number[]; shirt?: number[]; pants?: number[]; shoes?: number[];
	offset?: number[]; rotation?: number[];
	tint?: string;
	chapter?: number;     // story: first chapter the character appears in (0 = never)
}

export interface RosterItem { id: string; name: string; role: string; unlocked: boolean; current: boolean }

/** True for the old Sketchbook box man (never playable). */
export function isBlockModel(id: string, model: string): boolean
{
	if (BLOCK_IDS.indexOf(String(id || '').toLowerCase()) >= 0) return true;
	return BLOCK_MODEL_RE.test(String(model || ''));
}

/** True for a VIP club dancer (never playable). */
export function isDancer(id: string, c: any): boolean
{
	if (DANCER_RE.test(String(id || ''))) return true;
	if (c && (DANCER_RE.test(String(c.displayName || '')) || DANCER_RE.test(String(c.role || '')) || c.dancer === true)) return true;
	return false;
}

/** The protagonist's cast id: story.protagonistId (default 'ethan'). */
export function protagonistId(storyCfg: any): string
{
	const p = storyCfg && typeof storyCfg.protagonistId === 'string' && storyCfg.protagonistId ? storyCfg.protagonistId : 'ethan';
	return p;
}

// ------------------------------------------------------------------ unlocks

/** Cast ids a mission introduces: its cast list + every spawn / say / phone id in its steps (cached on the mission). */
export function missionPeople(m: any): string[]
{
	if (!m) return [];
	if (Array.isArray(m.__rrPeople)) return m.__rrPeople;
	const out: string[] = [];
	const add = (id: any) => { if (typeof id === 'string' && id && out.indexOf(id) < 0) out.push(id); };
	if (Array.isArray(m.cast)) for (const c of m.cast) add(c);
	let steps: any = null;
	if (typeof m.steps === 'function')
	{
		try
		{
			const noop = () => null;
			steps = m.steps({ world: {}, story: {}, mission: m, flags: {}, meters: {}, player: noop, actor: noop, where: noop, objective() { /* */ }, banner() { /* */ } });
		}
		catch (e) { steps = null; }
	}
	const seen: any[] = [];
	const walk = (s: any, depth: number): void =>
	{
		if (!s || typeof s !== 'object' || depth > 12 || seen.indexOf(s) >= 0) return;
		seen.push(s);
		if (Array.isArray(s)) { for (const x of s) walk(x, depth + 1); return; }
		switch (s.k)
		{
			case 'say': add(s.who); break;
			case 'spawn': add(s.o && typeof s.o.cast === 'string' ? s.o.cast : s.id); break;
			case 'phone':
				add(s.caller);
				if (Array.isArray(s.lines)) for (const l of s.lines) if (Array.isArray(l)) add(l[0]);
				break;
		}
		for (const key of ['steps', 'then', 'else', 'options'])
		{
			const v = s[key];
			if (v && typeof v === 'object') walk(v, depth + 1);
		}
	};
	walk(steps, 0);
	try { Object.defineProperty(m, '__rrPeople', { value: out, enumerable: false, configurable: true }); } catch (e) { /* frozen */ }
	return out;
}

/** Story characters unlocked by a save: protagonist + everyone introduced by a completed mission. */
export function unlockedStoryIds(missions: any[], completed: string[], protagonist: string): string[]
{
	const out: string[] = [protagonist];
	const done = completed || [];
	for (const m of missions || [])
	{
		if (!m || done.indexOf(m.id) < 0) continue;
		for (const id of missionPeople(m)) if (out.indexOf(id) < 0) out.push(id);
	}
	return out;
}

/** First chapter each cast id appears in (for the role line). */
function firstChapters(missions: any[]): { [id: string]: number }
{
	const r: { [id: string]: number } = {};
	for (const m of missions || [])
	{
		const ch = Number(m && m.chapter) || 0;
		for (const id of missionPeople(m)) if (!(r[id] > 0) || (ch > 0 && ch < r[id])) r[id] = ch;
	}
	return r;
}

// ------------------------------------------------------------------ roster

function num(v: any, d: number): number { const n = Number(v); return isFinite(n) && n > 0 ? n : d; }
function arr3(v: any): number[] { return Array.isArray(v) && v.length === 3 ? v.map((x: any) => Number(x) || 0) : undefined; }

/**
 * The full roster (every mode). storyCfg = realism-config.js story (its cast is a fallback for
 * realism-story-characters.js), missions = the story missions (for the role line; may be empty).
 */
export function buildRoster(storyCfg: any, missions?: any[]): RosterEntry[]
{
	const out: RosterEntry[] = [];
	const prot = protagonistId(storyCfg);
	out.push({ id: PLAYER_ID, name: 'Your Character', role: 'Online identity (name, gender, skin)', source: 'player', gender: 'male', model: '', dress: false,
		heightM: 0, sizeMul: 1, fit: true, scale: 0.01 });
	const table: any = storyCast(storyCfg) || {};
	const ids: string[] = [];
	const push = (id: string) => { if (id && id.charAt(0) !== '_' && ids.indexOf(id) < 0) ids.push(id); };
	push(prot);
	for (const id in DEFAULT_CAST) if (DEFAULT_CAST.hasOwnProperty(id)) push(id);
	for (const id in table) if (table.hasOwnProperty(id)) push(id);
	const chapters = firstChapters(missions || []);
	for (const id of ids)
	{
		const raw = table[id];
		if (raw !== undefined && (!raw || typeof raw !== 'object')) continue;
		if (raw && raw.playable === false) continue;
		const c: any = castEntry(id, table);
		let model = typeof c.model === 'string' ? c.model : '';
		if (isBlockModel(id, model) || isDancer(id, c)) continue;
		const def = /characters\/(male|female)\.glb$/i.exec(model);
		let dress = false;
		if (!model || def)
		{
			const g = def ? def[1].toLowerCase() : (c.gender === 'female' ? 'female' : 'male');
			c.gender = g;
			model = MODEL_DIR + g + '.glb';
			dress = true;
		}
		const ch = chapters[id] || 0;
		out.push({
			id: id, name: String(c.displayName || id), source: 'story',
			role: c.role ? String(c.role) : (id === prot ? 'Protagonist' : (ch > 0 ? 'Story \u2022 Chapter ' + ch : 'Story character')),
			gender: c.gender === 'female' ? 'female' : 'male', model: model, dress: dress,
			heightM: num(c.heightM, c.gender === 'female' ? 1.66 : 1.78), sizeMul: num(c.sizeMul, 1), fit: c.fit !== false, scale: num(c.scale, 0.01),
			skin: arr3(c.skin), shirt: arr3(c.shirt), pants: arr3(c.pants), shoes: arr3(c.shoes),
			offset: arr3(c.offset), rotation: arr3(c.rotation), tint: typeof c.tint === 'string' ? c.tint : undefined, chapter: ch,
		});
	}
	for (const n of NPC_MODELS)
	{
		if (isBlockModel(n.key, n.path)) continue;
		out.push({ id: 'npc:' + n.key, name: n.name, role: 'Citizen', source: 'npc', gender: n.gender, model: n.path, dress: false,
			heightM: n.heightM, sizeMul: 1, fit: true, scale: 0.01 });
	}
	return out;
}

/** Entries offered in a mode (story: story characters only). */
export function entriesFor(roster: RosterEntry[], mode: CharMode): RosterEntry[]
{
	return mode === 'story' ? roster.filter((e) => e.source === 'story') : roster.slice();
}

export function defaultSelection(mode: CharMode, storyCfg: any): string
{
	return mode === 'story' ? protagonistId(storyCfg) : PLAYER_ID;
}

// ------------------------------------------------------------------ selections (localStorage)

export interface CharSave { v: 1; sel: { [mode: string]: string } }

export function readSelections(): CharSave
{
	const s: CharSave = { v: 1, sel: {} };
	try
	{
		const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(CHAR_LS_KEY) : null;
		const j = raw ? JSON.parse(raw) : null;
		if (j && j.sel && typeof j.sel === 'object') for (const m of CHAR_MODES) if (typeof j.sel[m] === 'string') s.sel[m] = j.sel[m];
	}
	catch (e) { /* broken save: defaults */ }
	return s;
}

export function writeSelections(s: CharSave): void
{
	try { if (typeof localStorage !== 'undefined') localStorage.setItem(CHAR_LS_KEY, JSON.stringify({ v: 1, sel: s.sel })); }
	catch (e) { /* private mode / quota */ }
}
