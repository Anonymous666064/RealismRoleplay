/*
 * Chapter 10 / Mission 38: THREE YEARS LATER   (screenplay "No Turning Back", section 4, chapter 10)
 * Location: Suburban neighborhood: the family home (house near -562, 303; its own kitchen and living room).
 * Characters: Adrian (the player), Lucia, their young child (cast 'child', about 1.1 m), a neighbor.
 *
 * Flow: [THREE YEARS LATER] -> the house from the street (bicycle against the porch, a drawing taped to the front
 * window, a neighbor walking by) -> the kitchen: make breakfast -> Lucia comes in with a small backpack -> the blue
 * shoes -> fetch them from under the couch -> the child runs through the kitchen -> the park -> a quiet smile.
 * Every spoken line is the screenplay's text, word for word.
 * Saved: flags.ch10_family = true.
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, titleCard, camShot, camRelease, letterbox, fadeOut, fadeIn,
	spawnActor, despawn, actorWalkTo, actorFace, actorPlace, spawnProp, removeProp, interact, wait, setTimeOfDay,
	setFlag, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch10_m38_three_years_later',
	file: 'ch10/m38_three_years_later',
	title: 'Three Years Later',
	chapter: 10,
	order: 38,
	chapterTitle: 'A Second Chance',
	location: 'Suburban neighborhood',
	cast: ['lucia', 'child', 'neighbor'],
	startAt: 'suburbanHome.t_adrianKitchen',
	marker: 'suburbanHome.t_street',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'suburbanHome.t_street',
	objectives: [
		{ id: 'breakfast', text: 'Make breakfast.' },
		{ id: 'shoes', text: 'Get the blue shoes from under the couch.' },
		{ id: 'back', text: 'Back to the kitchen.' },
	],
	steps: (c) => [
		setTimeOfDay(7.8),
		fadeOut(0),
		letterbox(true),
		titleCard('THREE YEARS LATER', '', 3.5),
		spawnProp('t_bike', 't_bicycle', 'suburbanHome.t_bike'),
		spawnProp('t_drawing', 't_childDrawing', 'suburbanHome.t_drawing'),
		spawnProp('t_shoes', 't_blueShoes', 'suburbanHome.t_shoes'),
		spawnActor('neighbor', 'suburbanHome.t_neighbor', { blip: false }),
		spawnActor('child', 'suburbanHome.t_kidLiving', { blip: false }),
		// [CAMERA: A modest family home. A bicycle rests against the porch. A child's drawing is taped to the front window.]
		camShot({ from: 'suburbanHome.t_camFront', lookAt: 'suburbanHome.t_porch', duration: 0, lookHeight: 1.2 }),
		fadeIn(1.5),
		actorWalkTo('neighbor', 'suburbanHome.t_neighborGo', { wait: false }),
		camShot({ from: 'suburbanHome.t_camFront', lookAt: 'suburbanHome.t_bike', duration: 3, lookHeight: 0.5, blend: 1.5 }),
		camShot({ from: 'suburbanHome.t_camFront', lookAt: 'suburbanHome.t_drawing', duration: 3, lookHeight: 0, blend: 1.5 }),
		despawn('neighbor'),
		camRelease(0.8),
		letterbox(false),

		// ---------------------------------------------------------------- [Adrian is in the kitchen preparing breakfast.]
		interact('suburbanHome.t_counter', 'Make breakfast', { radius: 1.4, label: 'Stove', objective: 'breakfast' }),
		spawnProp('t_breakfast', 't_breakfast', { at: 'suburbanHome.t_counter', dy: 0.92 }),
		spawnProp('t_backpack', 't_backpack', { at: 'suburbanHome.t_luciaKitchen', dx: 0.35, dy: 0.0 }),
		spawnActor('lucia', 'suburbanHome.t_kidDoor', { blip: false }),
		actorWalkTo('lucia', 'suburbanHome.t_luciaKitchen'),
		actorFace('lucia', 'player'),
		letterbox(true),
		camShot({ from: 'suburbanHome.t_camKitchen', lookAt: 'actor:lucia', duration: 0, blend: 0.5, lookHeight: 1.3 }),
		caption('Lucia comes in, holding a small backpack.', 2.5),
		say('lucia', 'Have you seen the blue shoes?'),
		say('adrian', 'Which blue shoes?'),
		say('lucia', 'The blue shoes.'),
		say('adrian', 'That narrows it down.'),
		say('child', "They're under the couch!"),
		say('lucia', 'Why are they under the couch?'),
		say('child', 'Because I put them there.'),
		say('adrian', 'Case closed.'),
		say('lucia', 'You are both impossible.'),
		camRelease(0.6),
		letterbox(false),

		// ---------------------------------------------------------------- the blue shoes
		interact('suburbanHome.t_shoes', 'Get the blue shoes', { radius: 1.4, label: 'Couch', objective: 'shoes' }),
		removeProp('t_shoes'),
		caption('Under the couch. Exactly where she said.', 2.5),
		actorPlace('child', 'suburbanHome.t_kidDoor'),
		interact('suburbanHome.t_luciaKitchen', 'Give Lucia the shoes', { radius: 1.6, label: 'Lucia', objective: 'back' }),

		// ---------------------------------------------------------------- [The child runs through the kitchen.]
		letterbox(true),
		camShot({ from: 'suburbanHome.t_camKitchen', lookAt: 'actor:child', duration: 0, blend: 0.5, lookHeight: 0.8 }),
		actorWalkTo('child', 'suburbanHome.t_kidRun', { run: true }),
		actorFace('child', 'player'),
		say('child', 'Dad, can we go to the park?'),
		say('adrian', 'After breakfast.'),
		say('child', 'You said that yesterday.'),
		say('adrian', 'And we went yesterday.'),
		say('child', 'But I want to go today.'),
		camShot({ from: 'suburbanHome.t_camKitchen', lookAt: 'actor:lucia', duration: 0, lookHeight: 1.3 }),
		say('lucia', "That's how days work, sweetheart."),
		// [Adrian looks at Lucia. They share a quiet smile.]
		caption('Adrian looks at Lucia. They share a quiet smile.', 3.5),
		setFlag('ch10_family', true),
		fadeOut(1.6),
		despawn('lucia'),
		despawn('child'),
		camRelease(0),
		letterbox(false),
		wait(0.3),
		completeMission(),
	],
});
