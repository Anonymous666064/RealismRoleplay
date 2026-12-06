/*
 * StoryScript.ts  [Q]
 * -------------------
 * The building blocks of a mission file. A mission is plain data: a list of steps that run one after
 * another (each step waits until it is finished: a line was read, the player arrived, a choice was made...).
 *
 *   import { defineMission, say, choice, goTo, ... } from '../../StoryScript';
 *
 *   export const MISSION = defineMission({
 *       id: 'ch01_m01', title: 'An Ordinary Day', chapter: 1, order: 1,
 *       objectives: [{ id: 'walk', text: 'Walk with Ethan through the neighborhood.' }],
 *       steps: (c) => [
 *           spawnActor('ethan', 'westbrookMeet.ethan'),
 *           say('ethan', 'There he is. The busiest man in Westbrook.'),
 *           goTo('cornerStore.door', 3, { label: 'Corner store', objective: 'store' }),
 *           completeMission(),
 *       ],
 *   });
 *
 * Every helper only builds a { k: 'kind', ... } object; StoryDirector.ts runs them. Nothing here touches
 * the world, so a mission file can be imported by the headless tests without a browser.
 * The full list (with arguments) is in README-missions.md.
 */

import { At, Step, SayOpts, ChoiceOption, CamShot, Mission, ScriptApi, StoryContext, StoryOutcome } from './StoryTypes';

// ------------------------------------------------------------------ dialogue

/** A dialogue line. who = cast id ('ethan', 'mother', 'cashier'...). Waits for E / Space / click unless opts.auto / opts.walk. */
export function say(who: string, text: string, opts?: SayOpts): Step { return { k: 'say', who: who, text: text, o: opts || {} }; }

/** A line spoken while walking: the player keeps control, it advances on its own. */
export function walkSay(who: string, text: string, opts?: SayOpts): Step { const o: any = opts || {}; o.walk = true; return say(who, text, o); }

/** A stage direction shown as an italic subtitle, e.g. '[No response.]'. */
export function caption(text: string, seconds?: number): Step { return { k: 'caption', text: text, sec: seconds || 0 }; }

/** Dialogue options. The picked option's `then` steps run, then the script goes on. opts.flag saves option.value. */
export function choice(options: ChoiceOption[], opts?: { prompt?: string; flag?: string; walk?: boolean; objective?: string; timeout?: number; defaultIndex?: number }): Step
{
	return { k: 'choice', options: options, o: opts || {} };
}

// ------------------------------------------------------------------ camera / screen

/** A cut-scene camera shot (holds until camRelease()). */
export function camShot(shot: CamShot): Step { return { k: 'cam', shot: shot }; }
/** Back to the gameplay camera (blend seconds). */
export function camRelease(blend?: number): Step { return { k: 'camRelease', blend: blend === undefined ? 0.6 : blend }; }
/** Cinematic black bars (also blocks player input while on). */
export function letterbox(on: boolean): Step { return { k: 'letterbox', on: on }; }
/** Fade the screen. to 1 = black, 0 = clear. */
export function fadeOut(seconds?: number, color?: string): Step { return { k: 'fade', to: 1, sec: seconds === undefined ? 1 : seconds, color: color || '#000' }; }
export function fadeIn(seconds?: number): Step { return { k: 'fade', to: 0, sec: seconds === undefined ? 1 : seconds }; }
/** Big centred text such as 'THREE YEARS LATER' or a chapter title. */
export function titleCard(text: string, sub?: string, seconds?: number): Step { return { k: 'title', text: text, sub: sub || '', sec: seconds || 3.5 }; }
/** Near-silence: master volume down to `level` (0..1) until silence(false). */
export function silence(on: boolean, level?: number): Step { return { k: 'silence', on: on, level: level === undefined ? 0.08 : level }; }
/** A one-shot sound: 'knock3', 'shutter', 'discharge', 'vibrate', 'wind', 'click', 'door'. */
export function sfx(name: string): Step { return { k: 'sfx', name: name }; }

// ------------------------------------------------------------------ actors

/** Spawns a cast member (realism-config.js story.cast.<cast>) at a place. opts.cast when the id differs from the cast key. */
export function spawnActor(id: string, at: At, opts?: { cast?: string; heading?: number; face?: At; anim?: string; blip?: boolean; hidden?: boolean; perch?: boolean; collide?: boolean }): Step
{
	return { k: 'spawn', id: id, at: at, o: opts || {} };
}
export function despawn(id: string): Step { return { k: 'despawn', id: id }; }
/** Walks an actor to a place. opts.wait false = don't wait for the arrival. */
export function actorWalkTo(id: string, at: At, opts?: { run?: boolean; wait?: boolean; speed?: number }): Step { return { k: 'walkTo', id: id, at: at, o: opts || {} }; }
export function actorFollowPlayer(id: string, on?: boolean): Step { return { k: 'follow', id: id, on: on !== false }; }
export function actorFace(id: string, target: At): Step { return { k: 'face', id: id, target: target }; }
/** 'idle' | 'sit' | 'talk' | 'walk' (talk = idle with head / arm gestures). */
export function actorAnim(id: string, anim: string): Step { return { k: 'anim', id: id, anim: anim }; }
/** Shows / hides an actor without disposing it. */
export function actorShow(id: string, on: boolean): Step { return { k: 'show', id: id, on: on }; }
/** Puts an actor somewhere at once. */
export function actorPlace(id: string, at: At, heading?: number): Step { return { k: 'place', id: id, at: at, heading: heading }; }

// ------------------------------------------------------------------ objectives / guidance

/** Adds (or re-shows) an objective line. */
export function objective(id: string, text?: string, optional?: boolean): Step { return { k: 'objective', id: id, text: text || '', optional: !!optional }; }
export function completeObjective(id: string): Step { return { k: 'done', id: id }; }

/** Waits until the player is within `radius` m of `at`; shows the yellow waypoint, GPS route and 3D marker meanwhile. */
export function goTo(at: At, radius?: number, opts?: { label?: string; objective?: string; during?: Step[]; cutDuring?: boolean; marker?: boolean; route?: boolean }): Step
{
	return { k: 'goTo', at: at, r: radius || 3, o: opts || {} };
}

/** Waits until the player presses E near `at` (radius default 2.2 m). */
export function interact(at: At, prompt: string, opts?: { radius?: number; objective?: string; marker?: boolean; label?: string }): Step
{
	return { k: 'interact', at: at, prompt: prompt, o: opts || {} };
}

/** Waits until the player sits in a vehicle (opts.driver: must drive). */
export function waitInVehicle(opts?: { driver?: boolean; objective?: string }): Step { return { k: 'vehicle', o: opts || {} }; }

/**
 * A phone call on the phone overlay. lines = [[who, text], ...]. opts.dial: the player must press the call
 * button first (outgoing); opts.incoming: the player must answer. While waiting, the phone vibrates.
 */
export function phoneCall(caller: string, lines: string[][], opts?: { dial?: string; incoming?: boolean; buttonLabel?: string; number?: string; objective?: string }): Step
{
	return { k: 'phone', caller: caller, lines: lines, o: opts || {} };
}

// ------------------------------------------------------------------ world / state

export function wait(seconds: number): Step { return { k: 'wait', sec: seconds }; }
export function setTimeOfDay(hour: number): Step { return { k: 'time', hour: hour }; }
/** 'rain' | 'clear' (rain is a cheap mission-only effect). amount 0..1. */
export function weather(kind: string, amount?: number): Step { return { k: 'weather', kind: kind, amount: amount === undefined ? 0.7 : amount }; }
/** Moves the player (fade around it yourself for time skips). */
export function teleportPlayer(at: At, heading?: number): Step { return { k: 'teleport', at: at, heading: heading }; }
/** Paid out when the mission completes (never on abort / fail). */
export function giveMoney(amount: number, note?: string): Step { return { k: 'money', amount: amount, note: note || '' }; }
export function setFlag(key: string, value: any): Step { return { k: 'flag', key: key, value: value }; }
/** luciaTrust | riazConfidence | publicConsequence | federalCooperation, +/- delta (0..100). */
export function meter(key: string, delta: number): Step { return { k: 'meter', key: key, delta: delta }; }
/** Builds a self-contained interior set (StorySets.ts) or a prop; removed when the mission ends. */
export function buildSet(id: string): Step { return { k: 'set', id: id, on: true }; }
export function removeSet(id: string): Step { return { k: 'set', id: id, on: false }; }
export function spawnProp(id: string, kind: string, at: At, opts?: { heading?: number; text?: string; color?: string }): Step { return { k: 'prop', id: id, kind: kind, at: at, o: opts || {} }; }
export function removeProp(id: string): Step { return { k: 'unprop', id: id }; }

// ------------------------------------------------------------------ flow

/** Runs code. Return an array of steps to run them next. */
export function run(fn: (c: ScriptApi) => Step[] | void): Step { return { k: 'run', fn: fn }; }
/** if / else on the flags or meters. */
export function when(cond: (c: ScriptApi) => boolean, then: Step[], otherwise?: Step[]): Step { return { k: 'if', cond: cond, then: then, else: otherwise || [] }; }
/** Runs steps side by side with the main script (lines while walking, an actor wandering...). */
/** Shows / hides the player's own model (e.g. while a seated 'adrian' actor stands in during a cut-scene). Restored at the end. */
export function playerVisible(on: boolean): Step { return { k: 'playerVisible', on: on }; }

/** Waits until cond() is true (checked every frame), e.g. until three background interactions set their flags. */
export function waitUntil(cond: (c: ScriptApi) => boolean): Step { return { k: 'until', cond: cond }; }

export function background(steps: Step[]): Step { return { k: 'bg', steps: steps }; }
/** Shows the mission-complete card and completes the mission. */
export function completeMission(): Step { return { k: 'complete' }; }
export function failMission(reason: string): Step { return { k: 'fail', reason: reason }; }

// ------------------------------------------------------------------ mission

/** Required fields of a mission file (checked by the lint test .tools/h/testMissions.js). */
export const MISSION_REQUIRED = ['id', 'title', 'chapter', 'order', 'objectives', 'steps', 'file'];

/**
 * Turns a mission file's object into a StoryMission the runtime understands (start / end call the
 * StoryDirector of StoryMode). Keeps `steps` so the director (and the tests) can read the script.
 */
export function defineMission(m: { [k: string]: any; steps: (c: ScriptApi) => Step[] }): Mission
{
	const mission: any = m;
	mission.start = function (ctx: StoryContext): void
	{
		const story: any = ctx.story;
		if (!story || typeof story.runScript !== 'function') throw new Error('story runtime has no script director');
		story.runScript(mission, ctx);
	};
	mission.end = function (ctx: StoryContext, outcome: StoryOutcome): void
	{
		const story: any = ctx.story;
		if (story && typeof story.stopScript === 'function') story.stopScript(mission, outcome);
	};
	if (typeof mission.order !== 'number') mission.order = 0;
	return mission as Mission;
}
