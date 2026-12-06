/*
 * Chapter 4 / Mission 15: THE PROMISE   (screenplay "No Turning Back", section 4, chapter 4)
 * Location: the harbor overlook (the railing along the Verano Pier deck). Sunset.
 * Characters: Adrian (the player), Lucia.
 *
 * Flow: sunset; the player meets Lucia at the overlook and walks with her along the railing while they talk
 * (lines spoken while the player keeps control); the city lights begin to appear -> at the end of the railing,
 * the promise. The scene establishes the promise motif ("showing up, telling the truth"), which later chapters
 * call back to.
 *
 * Saved: flags.ch4_harborPromise = true.   Meter: luciaTrust +5 ("I can do that." / "Then let's start there.").
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, walkSay, caption, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, actorFollowPlayer, actorFace, actorPlace, spawnProp,
	goTo, wait, setTimeOfDay, setFlag, meter, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch04_m15_the_promise',
	file: 'ch04/m15_the_promise',
	title: 'The Promise',
	chapter: 4,
	order: 15,
	chapterTitle: 'Lucia',
	location: 'Harbor overlook',
	cast: ['lucia'],
	startAt: 'harborOverlook.start',
	marker: 'harborOverlook.start',   // [U] start marker (free roam: walk in, press E)
	objectives: [
		{ id: 'meet', text: 'Meet Lucia at the harbor overlook.' },
		{ id: 'walk', text: 'Walk with Lucia along the railing.' },
	],
	steps: (c) => [
		setTimeOfDay(18.9),
		fadeOut(0),
		spawnProp('railing', 'railing', 'harborOverlook.railing', { heading: 0 }),
		spawnActor('lucia', 'harborOverlook.lucia'),
		letterbox(true),
		camShot({ from: 'harborOverlook.camHigh', lookAt: 'harborOverlook.sunset', duration: 0, height: 0, lookHeight: 0 }),
		fadeIn(1.6),
		caption('Sunset. The city lights begin to appear.', 3.5),
		camRelease(1),
		letterbox(false),
		goTo('actor:lucia', 2.2, { label: 'Lucia', objective: 'meet' }),
		actorFace('lucia', 'player'),
		actorFollowPlayer('lucia'),

		// ---------------------------------------------------------------- along the railing (the player keeps control)
		goTo('harborOverlook.walkEnd', 1.8, { label: 'Along the railing', objective: 'walk', during: [
			walkSay('lucia', 'I used to think leaving town would fix everything.'),
			walkSay('adrian', 'Did it?'),
			walkSay('lucia', 'No. Turns out I brought myself with me.'),
			walkSay('adrian', "That's usually how it works."),
			walkSay('lucia', "You're annoyingly sensible sometimes."),
			walkSay('adrian', "Don't tell anyone."),
		] }),

		// ---------------------------------------------------------------- the promise
		actorFollowPlayer('lucia', false),
		actorPlace('lucia', 'harborOverlook.luciaEnd'),
		actorFace('lucia', 'harborOverlook.sunset'),
		letterbox(true),
		camShot({ from: 'harborOverlook.camSide', lookAt: 'actor:lucia', duration: 0, blend: 1 }),
		// Silence.
		wait(3),
		say('lucia', "People leave when things get difficult. They say they'll call, then they disappear."),
		say('adrian', 'I know what that feels like.'),
		actorFace('lucia', 'player'),
		say('lucia', "I'm not asking you to promise forever. I don't believe in easy promises."),
		say('adrian', 'Then what do you believe in?'),
		say('lucia', 'Showing up. Telling the truth. Not making somebody guess whether they matter.'),
		say('adrian', 'I can do that.'),
		say('lucia', 'Can you?'),
		say('adrian', 'I want to.'),
		camShot({ from: 'harborOverlook.camHands', lookAt: 'actor:lucia', duration: 0, lookHeight: 1.0, blend: 0.8 }),
		caption('She takes his hand.', 2.5),
		camShot({ from: 'harborOverlook.camSide', lookAt: 'actor:lucia', duration: 0, blend: 0.8 }),
		say('lucia', "Then let's start there."),
		setFlag('ch4_harborPromise', true),
		meter('luciaTrust', 5),
		sfx('wind'),
		camShot({ from: 'harborOverlook.camSunset', to: { at: 'harborOverlook.camSunset', dz: 6 }, lookAt: 'harborOverlook.sunset', duration: 5, height: 1.2, lookHeight: 0 }),
		fadeOut(2),
		camRelease(0),
		letterbox(false),
		wait(0.3),
		completeMission(),
	],
});
