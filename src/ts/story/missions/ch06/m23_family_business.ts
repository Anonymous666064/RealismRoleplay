/*
 * Chapter 6 / Mission 23: FAMILY BUSINESS   (screenplay "No Turning Back", section 4)
 * Locations: the Marlowe Motor Lodge office and back office, the diner on Route 8 nearby.
 * Characters: Adrian (the player), Riaz, Farah, Sameer.
 *
 * Riaz holds a meeting in the motel's back office; Adrian is sent to the diner for coffee (an errand that keeps
 * him out of the room, which is the point). Coming back he meets Farah in the office. Spoken lines are the
 * screenplay's, word for word. Riaz has no lines here: he is seen through the back-office door.
 * Saved: flags.ch6_metFarah = true, flags.ch6_sameerNoticed = true.
 * Meters: none.
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, actorWalkTo, actorFace, actorAnim, actorPlace, spawnProp, removeProp,
	goTo, interact, wait, setTimeOfDay, teleportPlayer, setFlag, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch06_m23_family_business',
	file: 'ch06/m23_family_business',
	title: 'Family Business',
	chapter: 6,
	order: 23,
	chapterTitle: 'The Motel',
	location: 'Motel office and nearby diner',
	cast: ['riaz', 'farah', 'sameer'],
	startAt: 'marloweMotorLodge.inside',
	marker: 'marloweMotorLodge.office',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'marloweMotorLodge.arrive',
	objectives: [
		{ id: 'diner', text: 'Pick up coffee at the diner on Route 8.' },
		{ id: 'back', text: 'Bring the coffee back to the motel office.' },
		{ id: 'deliver', text: 'Take it to the back office.' },
	],
	steps: (c) => [
		setTimeOfDay(10.4),
		spawnProp('vacancy', 'vacancySign', 'marloweMotorLodge.vacancySign'),
		spawnActor('riaz', 'marloweMotorLodge.riazBack', { blip: false }),
		spawnActor('sameer', 'marloweMotorLodge.sameerBack'),
		actorFace('sameer', 'player'),
		fadeOut(0),
		letterbox(true),
		camShot({ from: 'marloweMotorLodge.camBack', lookAt: 'actor:riaz', duration: 0, lookHeight: 1.4 }),
		fadeIn(1.4),
		caption('Riaz holds a meeting in the back office. Adrian is not invited.', 3.5),
		caption('Sameer sends him to the diner for coffee.', 2.5),
		camRelease(0.6),
		letterbox(false),

		// ---------------------------------------------------------------- the diner
		spawnProp('coffee', 'coffeeTray', 'route8Diner.coffee'),
		goTo('route8Diner.pickup', 1.6, { label: 'Diner', objective: 'diner' }),
		interact('route8Diner.coffee', 'Pick up the coffee', { radius: 1.8, marker: false }),
		removeProp('coffee'),
		caption('Four coffees, already paid for. The waitress knows whose they are.', 3),

		// ---------------------------------------------------------------- back at the motel: Farah
		spawnActor('farah', 'marloweMotorLodge.farah'),
		actorFace('farah', 'marloweMotorLodge.inside'),
		goTo('marloweMotorLodge.door', 1.8, { label: 'Motel office', objective: 'back' }),
		fadeOut(0.4),
		sfx('door'),
		teleportPlayer('marloweMotorLodge.inside'),
		actorPlace('sameer', 'marloweMotorLodge.sameerBack'),
		fadeIn(0.6),
		goTo({ at: 'marloweMotorLodge.farah', dx: 1.4 }, 1.3, { label: 'Farah', route: false }),
		actorFace('farah', 'player'),
		letterbox(true),
		camShot({ from: 'marloweMotorLodge.camOffice', lookAt: 'actor:farah', duration: 0, blend: 0.6 }),
		say('farah', "You shouldn't confuse my brother's generosity with kindness."),
		say('adrian', "I haven't."),
		say('farah', 'Good. Riaz gives people what they need so they forget to ask what he wants.'),
		setFlag('ch6_metFarah', true),
		actorWalkTo('sameer', { at: 'marloweMotorLodge.farah', dx: -1.6, dz: -0.6 }, { speed: 1.2 }),
		actorFace('sameer', 'actor:farah'),
		actorFace('farah', 'actor:sameer'),
		camShot({ from: 'marloweMotorLodge.camBack', lookAt: 'actor:sameer', duration: 0 }),
		say('sameer', "Farah, you're not supposed to be here."),
		camShot({ from: 'marloweMotorLodge.camOffice', lookAt: 'actor:farah', duration: 0 }),
		say('farah', "It's a public motel."),
		camShot({ from: 'marloweMotorLodge.camBack', lookAt: 'actor:sameer', duration: 0 }),
		say('sameer', 'Not when family business is being discussed.'),
		camShot({ from: 'marloweMotorLodge.camOffice', lookAt: 'actor:farah', duration: 0 }),
		say('farah', "That's the problem. Everything is family business."),
		// Farah leaves. [Sameer watches Adrian.]
		actorWalkTo('farah', 'marloweMotorLodge.inside', { wait: false }),
		actorFace('sameer', 'player'),
		camShot({ from: { at: 'player', dx: 1.2, dz: 1.6 }, lookAt: 'actor:sameer', duration: 0 }),
		caption('[Sameer watches Adrian.]', 2.5),
		say('sameer', 'You listen more than you talk.'),
		say('adrian', 'Usually.'),
		say('sameer', 'People who listen learn things.'),
		say('adrian', 'So do people who talk.'),
		caption('[Sameer gives a thin smile.]', 2.5),
		setFlag('ch6_sameerNoticed', true),
		camRelease(0.6),
		letterbox(false),

		// ---------------------------------------------------------------- the coffee
		interact('marloweMotorLodge.backDoor', 'Take the coffee to the back office', { radius: 1.8, objective: 'deliver', label: 'Back office' }),
		letterbox(true),
		camShot({ from: 'marloweMotorLodge.camBack', lookAt: 'actor:riaz', duration: 0, lookHeight: 1.4 }),
		caption('Riaz takes a cup without looking up. The conversation in the room stops until Adrian is gone.', 4),
		fadeOut(2),
		wait(0.4),
		completeMission(),
	],
});
