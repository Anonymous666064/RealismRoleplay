/*
 * Chapter 10 / Mission 37: A QUIET APARTMENT   (screenplay "No Turning Back", section 4, chapter 10)
 * Location: Modest apartment, Bellwether (location 't_quietApartment': the apartment block near 323.5, 177.2, with
 * the set 't_quietApartment': one small room, a window with a sill, a fridge that works, a door that locks).
 * Characters: Adrian (the player), Lucia.
 * Props: moving boxes, the secondhand table that leans, two mismatched chairs, the small plant.
 *
 * Flow: go up to the new apartment -> set down the last box -> look at the table -> the conversation -> Lucia puts the
 * plant on the windowsill -> the rest of the conversation -> they laugh.
 * Every spoken line is the screenplay's text, word for word.
 * Saved: flags.ch10_apartment = true.
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, despawn, actorWalkTo, actorFace, actorPlace, spawnProp, goTo, interact, wait, setTimeOfDay, teleportPlayer,
	setFlag, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch10_m37_a_quiet_apartment',
	file: 'ch10/m37_a_quiet_apartment',
	title: 'A Quiet Apartment',
	chapter: 10,
	order: 37,
	chapterTitle: 'A Second Chance',
	location: 'Modest apartment, Bellwether',
	cast: ['lucia'],
	sets: ['t_quietApartment'],
	startAt: 't_quietApartment.street',
	marker: 't_quietApartment.street',   // [U] start marker (free roam: walk in, press E)
	returnTo: 't_quietApartment.door',
	objectives: [
		{ id: 'arrive', text: 'Go up to the new apartment.' },
		{ id: 'box', text: 'Set down the last moving box.' },
		{ id: 'table', text: 'Check the table.' },
	],
	steps: (c) => [
		setTimeOfDay(16.5),
		fadeIn(1),
		goTo('t_quietApartment.door', 2.0, { label: 'Apartment', objective: 'arrive' }),
		interact('t_quietApartment.door', 'Go up', { radius: 2.4, marker: false }),
		fadeOut(0.6),
		sfx('door'),
		spawnProp('t_boxes', 't_movingBoxes', 't_quietApartment.boxes'),
		spawnProp('t_table', 't_leaningTable', 't_quietApartment.table'),
		spawnProp('t_chairA', 't_oddChair', 't_quietApartment.chairA', { color: '#4f6d7a' }),
		spawnProp('t_chairB', 't_oddChair', 't_quietApartment.chairB', { color: '#8c5a3c' }),
		spawnActor('lucia', 't_quietApartment.lucia', { blip: false }),
		teleportPlayer('t_quietApartment.entry'),
		fadeIn(0.8),
		// [The apartment is small. There are moving boxes, a secondhand table, and two mismatched chairs.]
		caption('The apartment is small. Moving boxes, a secondhand table, and two mismatched chairs.', 4),

		interact('t_quietApartment.boxes', 'Set down the last box', { radius: 1.6, label: 'Boxes', objective: 'box' }),
		caption('The last box. Everything they own fits in this room, with space left over.', 3.5),
		interact('t_quietApartment.table', 'Check the table', { radius: 1.5, label: 'Table', objective: 'table' }),
		teleportPlayer('t_quietApartment.adrian'),
		actorFace('lucia', 'player'),
		letterbox(true),
		camShot({ from: 't_quietApartment.camRoom', lookAt: 'actor:lucia', duration: 0, blend: 0.5, lookHeight: 1.3 }),

		// ---------------------------------------------------------------- the table
		say('lucia', 'The table leans.'),
		say('adrian', 'It has character.'),
		say('lucia', 'It has a broken leg.'),
		say('adrian', 'Character.'),
		say('lucia', 'We need a real table.'),
		say('adrian', 'We need a lot of things.'),
		say('lucia', 'We have a door that locks, a fridge that works, and nobody calling us at three in the morning.'),
		say('adrian', "That's a good start."),

		// ---------------------------------------------------------------- [She places a small plant on the windowsill.]
		actorWalkTo('lucia', 't_quietApartment.luciaWindow'),
		camShot({ from: 't_quietApartment.camWindow', lookAt: 't_quietApartment.sill', duration: 0, blend: 0.6, lookHeight: 0 }),
		spawnProp('t_plant', 't_plant', 't_quietApartment.sill'),
		caption('She places a small plant on the windowsill.', 3),
		actorFace('lucia', 'player'),
		camShot({ from: 't_quietApartment.camRoom', lookAt: 'actor:lucia', duration: 0, blend: 0.6, lookHeight: 1.3 }),
		say('adrian', "What's that?"),
		say('lucia', 'A plant.'),
		say('adrian', 'I can see that.'),
		say('lucia', 'It needs looking after.'),
		say('adrian', 'You bought us a responsibility?'),
		say('lucia', 'I thought we could practice.'),
		// [They laugh.]
		caption('They laugh.', 3),
		setFlag('ch10_apartment', true),
		camShot({ from: 't_quietApartment.camWindow', lookAt: 't_quietApartment.sill', duration: 3, lookHeight: 0.1, blend: 1 }),
		fadeOut(1.5),
		actorPlace('lucia', 't_quietApartment.lucia'),
		despawn('lucia'),
		camRelease(0),
		letterbox(false),
		wait(0.3),
		completeMission(),
	],
});
