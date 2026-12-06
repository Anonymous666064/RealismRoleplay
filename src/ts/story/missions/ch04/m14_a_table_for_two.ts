/*
 * Chapter 4 / Mission 14: A TABLE FOR TWO   (screenplay "No Turning Back", section 4, chapter 4)
 * Location: the diner on Route 8 (the DINER on Dock Road; the 'dinerBooth' set). Evening.
 * Characters: Adrian (the player), Lucia, the waitress.
 *
 * Flow: Adrian eats alone in a booth facing the door -> Lucia notices him and sits down -> the waitress ->
 * conversation topics (music, family, work, favorite places, in any order; the player can move on at any time)
 * -> what each of them wants from the future, the screenplay's closing exchange.
 *
 * Saved: flags.ch4_dinerTopics = comma list of the topics talked about ('music,family,work,places').
 * Meter: luciaTrust +3 when Adrian answers her last question honestly ("A quiet life.").
 */

import { Mission, Step, ChoiceOption } from '../../StoryTypes';
import {
	defineMission, say, caption, choice, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, actorWalkTo, actorFace, actorAnim, actorPlace, spawnProp, playerVisible,
	goTo, interact, wait, setTimeOfDay, teleportPlayer, setFlag, meter, run, completeObjective, completeMission,
} from '../../StoryScript';

/** The topics the screenplay unlocks; each one is a short stage direction (no new dialogue is written). */
const TOPICS: { id: string; label: string; text: string }[] = [
	{ id: 'music', label: 'Music', text: 'They talk about music. She plays hers too loud. He has missed a few years of it.' },
	{ id: 'family', label: 'Family', text: 'Lucia talks about her family. Adrian talks about his mother, and leaves the rest for another day.' },
	{ id: 'work', label: 'Work', text: 'Adrian talks about the shop, and Tomas. Lucia says she is between things.' },
	{ id: 'places', label: 'Favorite places', text: 'Lucia names her favorite place: the harbor overlook, when the city lights come on.' },
];

/** One round of the topic menu: the topics not talked about yet, plus moving on to the future. */
function topicMenu(done: string[]): Step
{
	const options: ChoiceOption[] = [];
	for (const t of TOPICS)
	{
		if (done.indexOf(t.id) >= 0) continue;
		const next = done.concat([t.id]);
		options.push({ label: t.label, then: [
			caption(t.text, 4),
			setFlag('ch4_dinerTopics', next.join(',')),
			run(() => [topicMenu(next)]),
		] });
	}
	options.push({ label: 'What do you want from the future?', then: [] });
	return choice(options, { prompt: 'Talk about' });
}

export const MISSION: Mission = defineMission({
	id: 'ch04_m14_a_table_for_two',
	file: 'ch04/m14_a_table_for_two',
	title: 'A Table for Two',
	chapter: 4,
	order: 14,
	chapterTitle: 'Lucia',
	location: 'Diner on Route 8',
	cast: ['lucia', 'waitress'],
	sets: ['dinerBooth'],
	startAt: 'route8Diner.lot',
	marker: 'route8Diner.door',   // [U] the Route 8 diner door
	returnTo: 'route8Diner.lot',
	objectives: [
		{ id: 'diner', text: 'Get dinner at the diner on Route 8.' },
		{ id: 'booth', text: 'Take a booth.' },
		{ id: 'talk', text: 'Talk with Lucia.' },
	],
	steps: (c) => [
		setTimeOfDay(20),
		fadeOut(0),
		fadeIn(1.2),
		goTo('route8Diner.door', 2, { label: 'Diner', objective: 'diner' }),
		fadeOut(0.6),
		sfx('door'),
		spawnActor('waitress', { at: 'route8Diner.waitress', dx: 3.5, dz: -2.0 }, { blip: false }),
		teleportPlayer('route8Diner.entry'),
		fadeIn(0.8),
		interact('route8Diner.adrianSeat', 'Sit facing the door', { radius: 1.4, objective: 'booth', label: 'Booth' }),
		fadeOut(0.35),
		playerVisible(false),
		spawnActor('adrian', 'route8Diner.adrianSeat', { anim: 'sit', blip: false }),
		spawnProp('coffee1', 'coffeeCup', { at: 'route8Diner.table', dz: -0.18 }),
		letterbox(true),
		camShot({ from: 'route8Diner.camDoor', lookAt: 'actor:adrian', duration: 0 }),
		fadeIn(0.8),
		caption('Adrian eats alone.', 2),

		// ---------------------------------------------------------------- Lucia notices him
		spawnActor('lucia', 'route8Diner.entry'),
		actorWalkTo('lucia', 'route8Diner.luciaStand', { wait: true }),
		actorFace('lucia', 'actor:adrian'),
		camShot({ from: 'route8Diner.camAdrian', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'You always sit facing the door?'),
		camShot({ from: 'route8Diner.camLucia', lookAt: 'actor:adrian', duration: 0 }),
		say('adrian', 'Habit.'),
		camShot({ from: 'route8Diner.camAdrian', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', "That's not suspicious at all."),
		actorPlace('lucia', 'route8Diner.luciaSeat'),
		actorAnim('lucia', 'sit'),
		camShot({ from: 'route8Diner.camLucia', lookAt: 'actor:adrian', duration: 0 }),
		say('adrian', 'You always ask strangers personal questions?'),
		camShot({ from: 'route8Diner.camAdrian', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'Only the interesting ones.'),
		camShot({ from: 'route8Diner.camLucia', lookAt: 'actor:adrian', duration: 0 }),
		say('adrian', "I'm not interesting."),
		camShot({ from: 'route8Diner.camAdrian', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', "You keep saying that. It's starting to sound like a cover story."),

		// ---------------------------------------------------------------- the waitress
		actorWalkTo('waitress', 'route8Diner.waitress', { wait: true }),
		actorFace('waitress', 'route8Diner.table'),
		camShot({ from: 'route8Diner.camBooth', lookAt: 'actor:waitress', duration: 0 }),
		say('waitress', 'You two ready?'),
		say('lucia', 'Coffee. And fries.'),
		say('adrian', 'Just coffee.'),
		say('waitress', "That's not dinner."),
		say('adrian', "It's a flexible dinner."),
		say('lucia', "He's like this all the time."),
		say('waitress', 'You know him?'),
		say('lucia', "I'm learning."),
		actorWalkTo('waitress', { at: 'route8Diner.waitress', dx: 3.5, dz: -2.0 }),
		spawnProp('coffee2', 'coffeeCup', { at: 'route8Diner.table', dz: 0.18 }),
		spawnProp('fries', 'fries', { at: 'route8Diner.table', dz: 0.2, dx: 0.25 }),

		// ---------------------------------------------------------------- conversation topics
		camShot({ from: 'route8Diner.camBooth', lookAt: 'route8Diner.table', duration: 0, lookHeight: 0.4 }),
		setFlag('ch4_dinerTopics', ''),
		topicMenu([]),

		// ---------------------------------------------------------------- what each of them wants
		camShot({ from: 'route8Diner.camAdrian', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', "What do you want, Adrian? Not what you're supposed to want. What do you actually want?"),
		camShot({ from: 'route8Diner.camLucia', lookAt: 'actor:adrian', duration: 0 }),
		say('adrian', 'A quiet life.'),
		camShot({ from: 'route8Diner.camAdrian', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', "That's it?"),
		camShot({ from: 'route8Diner.camLucia', lookAt: 'actor:adrian', duration: 0 }),
		say('adrian', "It sounds small, but it isn't."),
		camShot({ from: 'route8Diner.camAdrian', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'No. I get that.'),
		meter('luciaTrust', 3),
		completeObjective('talk'),
		camShot({ from: 'route8Diner.camDoor', lookAt: 'route8Diner.table', duration: 3, lookHeight: 0.5, blend: 1.2 }),
		fadeOut(1.6),
		camRelease(0),
		letterbox(false),
		wait(0.3),
		completeMission(),
	],
});
