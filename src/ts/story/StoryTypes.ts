/*
 * StoryTypes.ts  [H]
 * Types shared by the story runtime (StoryMode.ts) and the mission modules (missions/*.ts).
 * Kept apart so missions/index.ts never imports StoryMode.ts (no circular import).
 */

/** One objective line shown to the player. */
export interface StoryObjective
{
	id: string;
	text: string;
	optional?: boolean;
	done?: boolean;
}

/** One camera shot of a cut-scene (world coordinates, metres; San Verano County). */
export interface CinematicShot
{
	pos: [number, number, number];      // camera position
	lookAt: [number, number, number];   // point the camera looks at
	duration: number;                   // seconds on this shot (moving from the previous shot when blend > 0)
	blend?: number;                     // seconds to ease in from the previous shot (0 = hard cut)
	fov?: number;                       // vertical field of view, degrees
	caption?: string;                   // subtitle shown during the shot
	followPlayer?: boolean;             // pos / lookAt are offsets from the player instead of world points
}

export interface Cutscene
{
	id: string;
	shots: CinematicShot[];
	letterbox?: boolean;     // black bars
	skippable?: boolean;     // Esc / Space skips
	freezePlayer?: boolean;  // no gameplay input while it plays (default true)
}

/**
 * Plays cut-scenes. Interface only for now: the runtime ships a NullCutscenePlayer that finishes at once,
 * a real one (camera rig driving world.camera at updateOrder > 4.7, realismSetUIBlocking('story', on)) can be
 * plugged in with story.setCutscenePlayer(player).
 */
export interface ICutscenePlayer
{
	readonly playing: boolean;
	play(cutscene: Cutscene, onDone: (skipped: boolean) => void): void;
	stop(): void;
	update?(dt: number): void;
}

export type StoryOutcome = 'complete' | 'fail' | 'abort';

/** What a mission gets from the runtime. */
export interface StoryContext
{
	world: any;
	story: any;                                            // the StoryMode instance
	mission: StoryMission;
	/** Player character (also while in free camera), or null. */
	player(): any;
	/** Replace the objective list (shown in the story HUD line). */
	setObjectives(list: StoryObjective[]): void;
	/** Tick / untick one objective by id. */
	objective(id: string, done: boolean): void;
	/** Short banner at the top of the screen. */
	banner(text: string, seconds?: number): void;
	/** Plays one of mission.cutscenes (by id) or an inline cut-scene. */
	playCutscene(cutscene: string | Cutscene, onDone?: (skipped: boolean) => void): void;
	/** Saved per-save-slot flags (persisted with the story save). */
	flags: { [key: string]: any };
	complete(): void;
	fail(reason?: string): void;
}

/** A mission module (missions/*.ts) or a JSON mission wrapped by the runtime. */
export interface StoryMission
{
	id: string;               // unique, stable (used in the save)
	title: string;
	chapter: number;          // 1, 2, 3 ... missions are played chapter by chapter
	order?: number;           // order inside the chapter (default 0, then id)
	description?: string;
	requires?: string[];      // mission ids that must be completed first
	objectives?: StoryObjective[];
	cutscenes?: { [id: string]: Cutscene };
	start(ctx: StoryContext): void;
	update?(dt: number, ctx: StoryContext): void;
	end?(ctx: StoryContext, outcome: StoryOutcome): void;
}

/** missions/manifest.json entry (data only, no code). */
export interface StoryJsonMission
{
	id: string;
	title: string;
	chapter: number;
	order?: number;
	description?: string;
	requires?: string[];
	objectives?: (StoryObjective | string)[];
	cutscenes?: Cutscene[];
	intro?: string;           // id of the cut-scene to play on start
}

/** Relationship / consequence meters (screenplay section 6). 0..100, start at 50. */
export interface StoryMeters
{
	luciaTrust: number;
	riazConfidence: number;
	publicConsequence: number;
	federalCooperation: number;
}

export const METER_KEYS: (keyof StoryMeters)[] = ['luciaTrust', 'riazConfidence', 'publicConsequence', 'federalCooperation'];

/** localStorage 'realism.story.v1' (meters / chaptersDone were added in phase 1; older saves get defaults). */
export interface StorySave
{
	v: 1;
	chapter: number;
	current: string | null;
	completed: string[];
	flags: { [key: string]: any };
	meters?: StoryMeters;
	chaptersDone?: number[];
	rewarded?: { [missionId: string]: number };   // [U] money paid on the first completion (optional, v1 compatible)
	updatedAt: number;
}

// =====================================================================================================
// Scripted missions (phase 1). A mission file builds its whole scene as a list of steps (see StoryScript.ts
// for the step helpers say(), choice(), camShot() ... and README-missions.md for a walkthrough).
// =====================================================================================================

/**
 * Where something is. One of:
 *   'cornerStore'               a StoryLocations id (see StoryLocations.ts / config story.locations)
 *   'cornerStore.cashier'       a named point of a location
 *   'actor:ethan' | 'player'    a spawned actor / the player (live position)
 *   [x, z] | [x, y, z]          world metres (y = ground when left out)
 *   { at: <At>, dx?, dz?, dy? } an offset from another place
 */
export type At = string | number[] | { at: At; dx?: number; dy?: number; dz?: number };

export interface SayOpts
{
	/** Seconds before it advances on its own (default: wait for E / Space / click; walk lines default to 3.2 s + 0.06 s per char). */
	auto?: number;
	/** A line spoken while the player keeps control (no letterbox, no input block, auto-advances). */
	walk?: boolean;
	/** Override the speaker name shown (default: the cast displayName, or the speaker id upper-cased). */
	name?: string;
	/** Actor that talks (gets the 'talk' gesture). Default: the speaker id when that actor is spawned. */
	actor?: string;
}

export interface ChoiceOption
{
	label: string;
	/** Steps run when this option is picked (then the script continues after the choice). */
	then?: Step[];
	/** Saved as flags[choice.flag] when picked. */
	value?: string;
	/** Option is offered only when this returns true. */
	when?: (c: ScriptApi) => boolean;
}

export interface CamShot
{
	from: At;                 // camera position (an At; 'actor:x' uses the actor position)
	lookAt: At;               // point looked at (actors: their head height is added)
	to?: At;                  // camera moves from `from` to `to` over `duration`
	duration?: number;        // seconds this step waits (default 3). 0 = set the shot and continue
	ease?: 'linear' | 'inOut' | 'in' | 'out';
	fov?: number;
	blend?: number;           // seconds to blend in from the current camera (default 0 = cut)
	height?: number;          // added to from / to y (default 1.6)
	lookHeight?: number;      // added to lookAt y (default 1.5)
	hold?: boolean;           // keep the shot after the step ends (default true, until camRelease())
}

/** One instruction of a mission script. Build them with the helpers in StoryScript.ts, not by hand. */
export interface Step
{
	k: string;
	[key: string]: any;
}

/** The API a `run()` step / `when` callback gets. */
export interface ScriptApi
{
	world: any;
	story: any;
	mission: Mission;
	flags: { [key: string]: any };
	meters: StoryMeters;
	player(): any;
	actor(id: string): any;
	where(at: At, out?: any): any;          // resolves an At to { x, y, z, heading }
	objective(id: string, done: boolean): void;
	banner(text: string, seconds?: number): void;
}

/** A cast entry (realism-config.js story.cast.<id>). */
export interface CastEntry
{
	displayName?: string;
	model?: string;          // 'build/assets/characters/<file>.glb' ('' = default model for gender)
	gender?: 'male' | 'female';
	scale?: number;          // the GLB's unit scale: 0.01 = centimetres (default, like the game's characters), 1 = metres
	fit?: boolean;           // default true: fit the model to heightM (then scale only matters with fit: false)
	sizeMul?: number;        // extra size multiplier on top (default 1)
	heightM?: number;        // standing height in metres
	youngHeightM?: number;   // adrian only: height in chapter 1 (age 17)
	skin?: number[];         // rgb 0..1 (vertex colour tints, same system as the pedestrians)
	shirt?: number[];
	pants?: number[];
	shoes?: number[];
	tint?: string;           // minimap blip colour ('#rrggbb'); default yellow-ish per actor
	voicePitch?: number;     // reserved (subtitle-only dialogue for now)
}

/** A mission file's export. defineMission() turns it into a StoryMission the runtime can run. */
export interface Mission extends StoryMission
{
	file?: string;               // 'ch01/m01_ordinary_day' (for error messages)
	chapterTitle?: string;       // 'The Accident'
	location?: string;           // screenplay location line
	cast?: string[];             // cast ids used (preloaded at start)
	youngAdrian?: boolean;       // chapter 1: Adrian (17) is a little shorter
	sets?: string[];             // StorySets ids built before the player is placed (removed at the end)
	startAt?: At;                // where the player is put when the mission starts (default: stays)
	startHeading?: number;
	returnTo?: At;               // [U] only used when a completed mission ends inside a set (or after an abort / fail)
	marker?: At;                 // [U] where the GTA-style start marker stands (default: startAt / returnTo / the location's door, outside sets)
	reward?: number;             // [U] money paid on the first completion (default: seeded random story.reward.min..max)
	steps: (c: ScriptApi) => Step[];
}
