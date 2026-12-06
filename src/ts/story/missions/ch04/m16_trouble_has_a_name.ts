/*
 * Chapter 4 / Mission 16: TROUBLE HAS A NAME   (screenplay "No Turning Back", section 4, chapter 4)
 * Location: Lucia's apartment building on Harbor Row (outside the entrance; inside is the 'luciaApartment' set).
 * Characters: Adrian (the player), Lucia, a man (the "unknown caller": someone Lucia owes).
 *
 * Flow: Adrian arrives at night and sees Lucia arguing with a man outside the building -> the confrontation ->
 * the man backs away with a warning -> inside, the questions Lucia won't answer tonight.
 *
 * Saved: flags.ch4_metDebtCollector = true (the man and the people Lucia owes: chapter 5 picks this up),
 *        flags.ch4_talkLater = true (Lucia agreed they should talk about it, "just not tonight").
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, walkSay, caption, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, despawn, actorWalkTo, actorFace, actorPlace, spawnProp,
	goTo, interact, wait, setTimeOfDay, teleportPlayer, setFlag, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch04_m16_trouble_has_a_name',
	file: 'ch04/m16_trouble_has_a_name',
	title: 'Trouble Has a Name',
	chapter: 4,
	order: 16,
	chapterTitle: 'Lucia',
	location: "Lucia's apartment building",
	cast: ['lucia', 'debtCollector'],
	sets: ['luciaApartment'],
	startAt: 'luciaApartment.street',
	marker: 'luciaApartment.door',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'luciaApartment.street',
	objectives: [
		{ id: 'arrive', text: "Go to Lucia's apartment building." },
		{ id: 'inside', text: 'Go inside with Lucia.' },
	],
	steps: (c) => [
		setTimeOfDay(21.5),
		fadeOut(0),
		spawnActor('lucia', 'luciaApartment.lucia', { blip: false }),
		spawnActor('man', 'luciaApartment.man', { cast: 'debtCollector', blip: false }),
		actorFace('lucia', 'actor:man'),
		actorFace('man', 'actor:lucia'),
		fadeIn(1.2),

		// ---------------------------------------------------------------- outside: Lucia arguing with a man
		goTo('luciaApartment.adrian', 1.6, { label: "Lucia's building", objective: 'arrive', during: [
			caption('Lucia is arguing with a man outside the building.', 3),
		] }),
		letterbox(true),
		camShot({ from: 'luciaApartment.camArgue', lookAt: 'actor:man', duration: 0, blend: 0.8 }),
		say('man', "You can't keep ignoring the people you owe.", { name: 'Man' }),
		say('lucia', "I'm not ignoring you. I'm telling you to leave."),
		say('man', 'You think moving apartments changes anything?', { name: 'Man' }),
		actorFace('man', 'player'),
		camShot({ from: 'luciaApartment.camMan', lookAt: 'player', duration: 0 }),
		say('adrian', 'She asked you to leave.'),
		camShot({ from: 'luciaApartment.camArgue', lookAt: 'actor:man', duration: 0 }),
		say('man', 'And who are you?', { name: 'Man' }),
		actorFace('lucia', 'player'),
		say('lucia', "Adrian, don't."),
		say('man', 'Her new boyfriend?', { name: 'Man' }),
		camShot({ from: 'luciaApartment.camMan', lookAt: 'player', duration: 0 }),
		say('adrian', "That's not your concern."),

		// The man backs away, but leaves a warning.
		camShot({ from: 'luciaApartment.camArgue', lookAt: 'actor:man', duration: 0 }),
		actorWalkTo('man', { at: 'luciaApartment.man', dx: 3, dz: 5 }, { wait: true }),
		actorFace('man', 'player'),
		say('man', "This isn't finished.", { name: 'Man' }),
		setFlag('ch4_metDebtCollector', true),
		actorWalkTo('man', 'luciaApartment.manLeave'),
		wait(2.5),
		despawn('man'),
		camRelease(0.6),
		letterbox(false),

		// ---------------------------------------------------------------- inside
		interact('luciaApartment.door', 'Go inside', { radius: 2, objective: 'inside', label: 'Inside' }),
		fadeOut(0.6),
		sfx('door'),
		actorPlace('lucia', 'luciaApartment.luciaIn'),
		teleportPlayer('luciaApartment.adrianIn'),
		actorFace('lucia', 'player'),
		letterbox(true),
		camShot({ from: 'luciaApartment.camLucia', lookAt: 'actor:lucia', duration: 0 }),
		fadeIn(0.8),
		say('adrian', 'Who was that?'),
		say('lucia', "Someone I should've stopped answering a long time ago."),
		camShot({ from: 'luciaApartment.camRoom', lookAt: 'player', duration: 0 }),
		say('adrian', 'Is he dangerous?'),
		camShot({ from: 'luciaApartment.camLucia', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', "He's connected to people who are."),
		camShot({ from: 'luciaApartment.camRoom', lookAt: 'player', duration: 0 }),
		say('adrian', 'Then we should talk about it.'),
		camShot({ from: 'luciaApartment.camLucia', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'I know. Just not tonight.'),
		setFlag('ch4_talkLater', true),
		wait(1.2),
		fadeOut(1.6),
		camRelease(0),
		letterbox(false),
		wait(0.3),
		completeMission(),
	],
});
