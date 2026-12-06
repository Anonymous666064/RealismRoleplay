/*
 * Chapter 5 / Mission 18: THE INTRODUCTION   (screenplay "No Turning Back", section 4)
 * Location: a private restaurant (the restaurant on the west side; the private dining room is the
 * 'privateDining' set built above it).
 * Characters: Adrian (the player), Lucia, the intermediary, Riaz.
 *
 * The player walks in with Lucia and joins the man at the corner table; Riaz arrives. Spoken lines are the
 * screenplay's, word for word. Riaz's trust is never instantaneous (continuity rule 3): only a small
 * riazConfidence +3 for being careful.
 * Saved: flags.ch5_metRiaz = true.
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, actorWalkTo, actorFollowPlayer, actorFace, actorAnim, actorPlace, playerVisible,
	goTo, wait, setTimeOfDay, teleportPlayer, setFlag, meter, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch05_m18_the_introduction',
	file: 'ch05/m18_the_introduction',
	title: 'The Introduction',
	chapter: 5,
	order: 18,
	chapterTitle: 'The Underworld',
	location: 'Private restaurant',
	cast: ['lucia', 'intermediary', 'riaz', 'adrian'],
	sets: ['privateDining'],
	startAt: 'privateRestaurant.street',
	marker: 'privateRestaurant.street',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'privateRestaurant.street',
	objectives: [
		{ id: 'enter', text: 'Go into the restaurant with Lucia.' },
		{ id: 'table', text: 'Join the man at the corner table.' },
		{ id: 'riaz', text: 'Meet Riaz.' },
	],
	steps: (c) => [
		// ---------------------------------------------------------------- outside
		setTimeOfDay(20.6),
		spawnActor('lucia', { at: 'privateRestaurant.street', dx: -1.3, dz: 0.4 }),
		actorFollowPlayer('lucia'),
		fadeOut(0),
		fadeIn(1.4),
		goTo('privateRestaurant', 2.5, { label: 'Private restaurant', objective: 'enter' }),

		// ---------------------------------------------------------------- the dining room
		fadeOut(0.6),
		sfx('door'),
		actorFollowPlayer('lucia', false),
		spawnActor('intermediary', 'privateRestaurant.intermediarySeat', { anim: 'sit', blip: false }),
		teleportPlayer('privateRestaurant.entry'),
		actorPlace('lucia', { at: 'privateRestaurant.entry', dx: -0.7, dz: 0.3 }, Math.PI),
		letterbox(true),
		camShot({ from: 'privateRestaurant.camWide', lookAt: 'actor:intermediary', duration: 0, lookHeight: 1.0 }),
		fadeIn(1.2),
		// The restaurant is nearly empty. A man in a dark suit waits at a corner table.
		caption('The restaurant is nearly empty. A man in a dark suit waits at a corner table.', 4),
		camRelease(0.8),
		letterbox(false),
		actorFollowPlayer('lucia'),
		goTo('privateRestaurant.adrianStand', 1.3, { label: 'Corner table', objective: 'table', route: false }),
		actorFollowPlayer('lucia', false),
		actorWalkTo('lucia', 'privateRestaurant.luciaStand'),
		actorFace('lucia', 'actor:intermediary'),
		letterbox(true),
		camShot({ from: 'privateRestaurant.camTable', lookAt: 'actor:intermediary', duration: 0, blend: 0.6, lookHeight: 1.0 }),

		say('intermediary', 'Riaz is willing to meet you.'),
		say('lucia', "We didn't ask for a meeting."),
		say('intermediary', 'He asked for you.'),
		say('adrian', 'Why?'),
		say('intermediary', 'He hears things.'),

		// The doors open. Riaz enters with no visible hurry.
		sfx('door'),
		spawnActor('riaz', 'privateRestaurant.riazDoor', { blip: false }),
		camShot({ from: 'privateRestaurant.camDoor', lookAt: 'actor:riaz', duration: 0 }),
		caption('The doors open. Riaz enters with no visible hurry.', 3),
		actorWalkTo('riaz', 'privateRestaurant.riazStand', { speed: 1.1 }),
		actorFace('riaz', 'actor:lucia'),
		actorFace('lucia', 'actor:riaz'),
		camShot({ from: 'privateRestaurant.camTable', lookAt: 'actor:riaz', duration: 0 }),
		say('riaz', 'Lucia Moreno. You look well.'),
		say('lucia', 'You look expensive.'),
		say('riaz', 'I try to be.'),
		// He turns to Adrian.
		actorFace('riaz', 'player'),
		say('riaz', 'And you are?'),
		say('adrian', 'Adrian.'),
		say('riaz', 'Just Adrian?'),
		say('adrian', 'For now.'),
		say('riaz', 'I appreciate a man who understands that names are not the same as character.'),

		// They sit.
		caption('They sit.', 1.8),
		fadeOut(0.5),
		playerVisible(false),
		spawnActor('adrian', 'privateRestaurant.adrianSeat', { anim: 'sit', blip: false }),
		actorPlace('lucia', 'privateRestaurant.luciaSeat'), actorAnim('lucia', 'sit'),
		actorPlace('riaz', 'privateRestaurant.riazSeat'), actorAnim('riaz', 'sit'),
		camShot({ from: { at: 'privateRestaurant.camTable', dx: -0.4, dz: -0.2 }, lookAt: 'actor:riaz', duration: 0, height: 1.25, lookHeight: 0.9 }),
		fadeIn(0.6),
		say('riaz', 'I hear you are careful.'),
		say('adrian', 'I try to be.'),
		say('riaz', 'Careful people are useful. But they can also be difficult to know.'),
		camShot({ from: { at: 'privateRestaurant.camTable', dx: -0.4, dz: -0.2 }, lookAt: 'actor:lucia', duration: 0, height: 1.25, lookHeight: 0.9 }),
		say('lucia', "He's not here to entertain you."),
		camShot({ from: { at: 'privateRestaurant.camTable', dx: -0.4, dz: -0.2 }, lookAt: 'actor:riaz', duration: 0, height: 1.25, lookHeight: 0.9 }),
		say('riaz', "No. He's here because I asked to meet him."),
		meter('riazConfidence', 3),
		setFlag('ch5_metRiaz', true),
		completeObjective('riaz'),
		camShot({ from: 'privateRestaurant.camWide', lookAt: 'actor:riaz', duration: 3.5, lookHeight: 0.9 }),
		fadeOut(2),
		wait(0.5),
		completeMission(),
	],
});
