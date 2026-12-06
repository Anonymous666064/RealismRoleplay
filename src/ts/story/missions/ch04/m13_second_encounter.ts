/*
 * Chapter 4 / Mission 13: SECOND ENCOUNTER   (screenplay "No Turning Back", section 4, chapter 4)
 * Location: the auto repair shop (the 'autoShop' set).
 * Characters: Adrian (the player), Lucia, Tomas.
 *
 * Flow: a work day at Tomas's shop; Adrian takes the counter -> Lucia walks in carrying a damaged side mirror ->
 * the exchange -> the player helps Lucia with the repair order, ordinary and unhurried.
 *
 * Saved: flags.ch4_repairOrder = true.   Meter: luciaTrust +2 (he remembered her name; he follows through on the job).
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, titleCard, camShot, camRelease, letterbox, fadeOut, fadeIn,
	spawnActor, despawn, actorWalkTo, actorFace, spawnProp, removeProp,
	goTo, interact, wait, setTimeOfDay, teleportPlayer, setFlag, meter, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch04_m13_second_encounter',
	file: 'ch04/m13_second_encounter',
	title: 'Second Encounter',
	chapter: 4,
	order: 13,
	chapterTitle: 'Lucia',
	location: 'Auto repair shop',
	cast: ['tomas', 'lucia'],
	sets: ['autoShop'],
	startAt: 'autoRepair.lot',
	marker: 'autoRepair.door',   // [U] auto shop door
	returnTo: 'autoRepair.lot',
	objectives: [
		{ id: 'work', text: 'Go to work at the shop.' },
		{ id: 'counter', text: 'Take the counter.' },
		{ id: 'order', text: 'Help Lucia with the repair order.' },
	],
	steps: (c) => [
		setTimeOfDay(13),
		letterbox(true),
		fadeOut(0),
		titleCard('CHAPTER 4', 'Lucia', 3),
		fadeIn(1.2),
		letterbox(false),
		goTo('autoRepair.door', 2, { label: 'Auto repair shop', objective: 'work' }),
		fadeOut(0.6),
		spawnActor('tomas', 'autoRepair.tomasCar', { blip: false }),
		teleportPlayer('autoRepair.entry'),
		fadeIn(0.8),
		goTo('autoRepair.counterIn', 1.0, { label: 'Counter', objective: 'counter', marker: true }),

		// ---------------------------------------------------------------- Lucia walks in with a damaged side mirror
		spawnActor('lucia', { at: 'autoRepair.bayDoor', dz: 2.4 }),
		letterbox(true),
		camShot({ from: 'autoRepair.camShop', lookAt: 'actor:lucia', duration: 0, blend: 0.8 }),
		caption('Lucia enters the shop carrying a damaged side mirror.', 3),
		actorWalkTo('lucia', 'autoRepair.counterSide', { wait: true }),
		actorFace('lucia', 'actor:tomas'),
		actorFace('tomas', 'actor:lucia'),
		camShot({ from: 'autoRepair.camTomas', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'Is this the place that fixes mirrors?'),
		camShot({ from: 'autoRepair.camShop', lookAt: 'actor:tomas', duration: 0 }),
		say('tomas', 'Depends. You break it?'),
		camShot({ from: 'autoRepair.camTomas', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', "No, I collect broken mirrors. It's a hobby."),
		camShot({ from: 'autoRepair.camShop', lookAt: 'actor:tomas', duration: 0 }),
		say('tomas', 'I like her.'),

		// Adrian looks up from the counter.
		actorWalkTo('lucia', 'autoRepair.counterOut', { wait: true }),
		actorFace('lucia', 'player'),
		camShot({ from: 'autoRepair.camBehind', lookAt: 'actor:lucia', duration: 0, blend: 0.6 }),
		caption('Adrian looks up from the counter.', 2),
		say('lucia', 'Bus-stop guy.'),
		camShot({ from: 'autoRepair.camCounter', lookAt: 'player', duration: 0 }),
		say('adrian', 'Rain-check girl.'),
		camShot({ from: 'autoRepair.camBehind', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', "That's not my name."),
		camShot({ from: 'autoRepair.camCounter', lookAt: 'player', duration: 0 }),
		say('adrian', 'I know. I remembered it.'),
		camShot({ from: 'autoRepair.camBehind', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', "That's almost impressive."),
		camShot({ from: 'autoRepair.camShop', lookAt: 'actor:tomas', duration: 0 }),
		say('tomas', 'You two know each other?'),
		camShot({ from: 'autoRepair.camBehind', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'We survived public transportation together.'),
		camShot({ from: 'autoRepair.camShop', lookAt: 'actor:tomas', duration: 0 }),
		say('tomas', "That's practically a marriage."),
		camShot({ from: 'autoRepair.camCounter', lookAt: 'player', duration: 0 }),
		say('adrian', "Don't encourage him."),
		meter('luciaTrust', 2),
		camRelease(0.6),
		letterbox(false),

		// ---------------------------------------------------------------- the repair order: ordinary and unhurried
		spawnProp('mirror', 'sideMirror', 'autoRepair.counterTop'),
		interact('autoRepair.counterTop', 'Write up the repair order', { radius: 1.4, objective: 'order', label: 'Repair order', marker: false }),
		letterbox(true),
		camShot({ from: 'autoRepair.camCounter', lookAt: 'autoRepair.counterTop', duration: 0, lookHeight: 0.2, blend: 0.6 }),
		caption('One side mirror: cracked housing, glass intact. Adrian writes it up. Lucia signs.', 3.5),
		caption('Ready tomorrow afternoon.', 2.2),
		setFlag('ch4_repairOrder', true),
		camShot({ from: 'autoRepair.camShop', lookAt: 'actor:lucia', duration: 0 }),
		actorWalkTo('lucia', { at: 'autoRepair.bayDoor', dz: 3 }),
		wait(2.5),
		despawn('lucia'),
		fadeOut(1.4),
		removeProp('mirror'),
		camRelease(0),
		letterbox(false),
		wait(0.3),
		completeMission(),
	],
});
