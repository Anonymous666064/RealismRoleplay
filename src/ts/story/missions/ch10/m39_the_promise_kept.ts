/*
 * Chapter 10 / Mission 39: THE PROMISE KEPT   (screenplay "No Turning Back", section 4, chapter 10). FINAL MISSION.
 * Location: the family home's back steps and yard (house near -562, 303). Evening.
 * Characters: Adrian (the player), Lucia, their child.
 *
 * Flow: sit with Lucia on the back steps while the child plays in the yard -> the harbor and the promise (a callback
 * to the harbor night, chapter 4) -> the drawing -> "It's everything." -> CAMERA: pull back across the yard, the porch
 * light comes on, fade -> the ending caption -> FINAL MISSION COMPLETE -> NO TURNING BACK / A SECOND CHANCE ->
 * END CREDITS (cast displayNames from realism-config.js story.cast, then "Story: No Turning Back").
 * Every spoken line is the screenplay's text, word for word.
 * Ending (flags.ending, set in M35, endings.ts): only the closing caption changes (ENDING_CAPTIONS below).
 */

import { Mission, Step } from '../../StoryTypes';
import {
	defineMission, say, caption, titleCard, camShot, camRelease, letterbox, fadeOut, fadeIn,
	spawnActor, despawn, actorWalkTo, actorFace, spawnProp, interact, wait, setTimeOfDay, playerVisible, run, background,
	setFlag, completeMission,
} from '../../StoryScript';
import { DEFAULT_CAST, castEntry } from '../../StoryActors';
import { endingOf, EndingId } from '../ch08/endings';

/** The closing caption of each ending (screenplay section 6). Edit freely: only this text changes. */
const ENDING_CAPTIONS: { [id: string]: string } = {
	full: 'Adrian and Lucia met every condition the court set and left that life behind. Not every consequence disappeared, and not everyone forgave them. They built a family anyway, and they kept trying.',
	strained: 'It took a long separation and years of counseling before Lucia could trust him again. She did, slowly, on her own terms. They kept trying.',
	independent: 'Lucia chose a life of her own, and Adrian let her go. He kept every condition and told the truth to the end. The quiet house is the life he still works toward.',
	failed: 'Adrian held back what he knew. The case was weaker and the consequences heavier: years he will not get back. The quiet came later, and it cost more.',
};

/** END CREDITS: every cast displayName (built-in cast, then realism-config.js story.cast), no repeats. */
function credits(cfgCast: any): Step[]
{
	const ids: string[] = [];
	for (const id in DEFAULT_CAST) if (DEFAULT_CAST.hasOwnProperty(id)) ids.push(id);
	if (cfgCast && typeof cfgCast === 'object') for (const id in cfgCast) if (cfgCast.hasOwnProperty(id) && ids.indexOf(id) < 0) ids.push(id);
	const names: string[] = [];
	for (const id of ids)
	{
		const n = String(castEntry(id, cfgCast).displayName || '').trim();
		if (n && names.indexOf(n) < 0) names.push(n);
	}
	const out: Step[] = [titleCard('END CREDITS', '', 2.5)];
	for (let i = 0; i < names.length; i += 6) out.push(titleCard('CAST', names.slice(i, i + 6).join('   \u00b7   '), 4));
	out.push(titleCard('Story: No Turning Back', '', 4));
	return out;
}

export const MISSION: Mission = defineMission({
	id: 'ch10_m39_the_promise_kept',
	file: 'ch10/m39_the_promise_kept',
	title: 'The Promise Kept',
	chapter: 10,
	order: 39,
	chapterTitle: 'A Second Chance',
	location: 'Family home, backyard',
	cast: ['lucia', 'child'],
	startAt: 'suburbanHome.t_backDoor',
	marker: 'suburbanHome.t_street',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'suburbanHome.t_street',
	objectives: [
		{ id: 'sit', text: 'Sit with Lucia on the back steps.' },
	],
	steps: (c) => [
		// ---------------------------------------------------------------- [Evening.]
		setTimeOfDay(19.4),
		fadeOut(0),
		spawnProp('t_steps', 't_backSteps', 'suburbanHome.t_steps'),
		spawnActor('lucia', { at: 'suburbanHome.t_stepsLucia', dy: -0.1 }, { anim: 'sit', blip: false }),
		spawnActor('child', 'suburbanHome.t_kidYard', { blip: false }),
		fadeIn(1.4),
		caption('Evening. The child plays in the yard.', 3),
		interact('suburbanHome.t_steps', 'Sit with Lucia', { radius: 1.8, label: 'Back steps', objective: 'sit' }),
		fadeOut(0.3),
		playerVisible(false),
		spawnActor('adrian', { at: 'suburbanHome.t_stepsAdrian', dy: -0.1 }, { anim: 'sit', blip: false }),
		letterbox(true),
		camShot({ from: 'suburbanHome.t_camSteps', lookAt: 'actor:lucia', duration: 0, lookHeight: 0.9 }),
		fadeIn(0.6),

		// ---------------------------------------------------------------- the harbor (chapter 4 callback)
		say('lucia', 'Do you remember the harbor?'),
		say('adrian', 'The night we made that promise?'),
		say('lucia', "You said you wouldn't leave."),
		say('adrian', 'I remember.'),
		say('lucia', "I didn't know what I was asking for."),
		say('adrian', 'Neither did I.'),
		say('lucia', "We didn't keep every promise perfectly."),
		say('adrian', 'No.'),
		say('lucia', 'But we kept trying.'),
		say('adrian', "That's what mattered."),

		// ---------------------------------------------------------------- [Their child runs over, holding a drawing.]
		actorWalkTo('child', 'suburbanHome.t_kidSteps', { run: true }),
		actorFace('child', 'actor:lucia'),
		camShot({ from: 'suburbanHome.t_camSteps', lookAt: 'actor:child', duration: 0, lookHeight: 0.8 }),
		say('child', "Look! It's our house."),
		say('lucia', "That's beautiful."),
		say('child', "And that's you. And Dad. And me."),
		say('adrian', 'You made us taller.'),
		say('child', "You're supposed to be tall."),
		say('lucia', "That's true."),
		// [The child runs back to the yard.]  [Adrian looks toward the house.]
		actorWalkTo('child', 'suburbanHome.t_kidYard', { run: true, wait: false }),
		camShot({ from: 'suburbanHome.t_camSteps', lookAt: 'suburbanHome.t_porchLight', duration: 2.4, lookHeight: 0, blend: 0.8 }),
		caption('Adrian looks toward the house.', 2.4),
		camShot({ from: 'suburbanHome.t_camSteps', lookAt: 'actor:lucia', duration: 0, lookHeight: 0.9 }),
		say('lucia', 'What are you thinking about?'),
		say('adrian', 'How quiet it is.'),
		say('lucia', 'Is that good?'),
		say('adrian', "It's everything."),
		setFlag('ch10_promiseKept', true),

		// ---------------------------------------------------------------- [CAMERA: Pull back across the yard. The porch light comes on.]
		background([wait(3), spawnProp('t_porchLight', 't_porchLight', 'suburbanHome.t_porchLight')]),
		camShot({ from: 'suburbanHome.t_camPullFrom', to: 'suburbanHome.t_camPullTo', lookAt: 'suburbanHome.t_steps', duration: 9, ease: 'inOut', height: 1.2, lookHeight: 0.6 }),
		caption('The family keeps talking as the screen fades.', 2.5),
		fadeOut(2.5),
		despawn('adrian'),
		despawn('lucia'),
		despawn('child'),
		playerVisible(true),

		// ---------------------------------------------------------------- the ending, the titles, the credits
		run((x) => [caption(ENDING_CAPTIONS[endingOf(x) as EndingId] || ENDING_CAPTIONS.full, 7)]),
		titleCard('FINAL MISSION COMPLETE', '', 3),
		titleCard('NO TURNING BACK', 'A SECOND CHANCE', 5),
		run((x) => credits(x.story && x.story.settings ? x.story.settings.cast : null)),
		camRelease(0),
		letterbox(false),
		wait(0.3),
		completeMission(),
	],
});
