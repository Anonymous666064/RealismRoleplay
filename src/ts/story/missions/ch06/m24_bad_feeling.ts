/*
 * Chapter 6 / Mission 24: A BAD FEELING   (screenplay "No Turning Back", section 4)
 * Location: the Marlowe Motor Lodge parking lot, then the back office.
 * Characters: Adrian (the player), Lucia, Nia.
 *
 * Rain and a distant siren; the conversation in the lot is the screenplay's, word for word. Then "[The player
 * finds a sealed folder left in the office. It contains financial irregularities and names, but not a
 * procedural guide to laundering or smuggling. The evidence points to a larger network.]" The folder is one
 * interact; its contents are described only as stage directions (amounts that don't match, names, a pattern),
 * never as a method. Adrian is undercover (Lucia doesn't know, continuity rule 2), so the player chooses
 * whether he only reads it or also photographs pages for his handler.
 * Saved: flags.ch6_folder = 'read' | 'photographed', flags.ch6_complete = true.
 * Meters: photographed: federalCooperation +5.
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, choice, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx, silence,
	spawnActor, actorWalkTo, actorFace, actorPlace, spawnProp,
	goTo, interact, wait, setTimeOfDay, weather, teleportPlayer, setFlag, meter, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch06_m24_bad_feeling',
	file: 'ch06/m24_bad_feeling',
	title: 'A Bad Feeling',
	chapter: 6,
	order: 24,
	chapterTitle: 'The Motel',
	location: 'Motel parking lot',
	cast: ['lucia', 'nia'],
	startAt: 'marloweMotorLodge.parkingLot',
	marker: 'marloweMotorLodge.parkingLot',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'marloweMotorLodge.arrive',
	objectives: [
		{ id: 'lucia', text: 'Talk to Lucia in the parking lot.' },
		{ id: 'office', text: 'Go back into the office.' },
		{ id: 'folder', text: 'Look at the folder left in the back office.' },
	],
	steps: (c) => [
		setTimeOfDay(21.8),
		weather('rain', 0.75),
		spawnProp('vacancy', 'vacancySign', 'marloweMotorLodge.vacancySign'),
		spawnProp('luciaCar', 'parkedCar', 'marloweMotorLodge.luciaCar', { color: '#6a2c2c' }),
		spawnProp('folder', 'sealedFolder', 'marloweMotorLodge.folderShelf'),
		spawnActor('lucia', 'marloweMotorLodge.luciaLot'),
		actorFace('lucia', 'marloweMotorLodge.door'),
		spawnActor('nia', 'marloweMotorLodge.niaDesk', { blip: false }),
		letterbox(true),
		fadeOut(0),
		camShot({ from: 'marloweMotorLodge.camLot', lookAt: { at: 'marloweMotorLodge.vacancySign', dy: 4.3 }, duration: 0 }),
		fadeIn(1.6),
		// [Rain. A distant siren passes on the highway.]
		caption('[Rain. A distant siren passes on the highway.]', 3.5),
		camRelease(0.8),
		letterbox(false),

		// ---------------------------------------------------------------- Lucia
		goTo({ at: 'marloweMotorLodge.luciaLot', dz: -1.4 }, 1.4, { label: 'Lucia', objective: 'lucia' }),
		actorFace('lucia', 'player'),
		letterbox(true),
		camShot({ from: { at: 'marloweMotorLodge.luciaLot', dx: 2.0, dz: -2.4 }, lookAt: 'actor:lucia', duration: 0, blend: 0.6 }),
		say('lucia', "Something's wrong."),
		say('adrian', 'With what?'),
		say('lucia', 'The people coming through here. The way Nia stops talking when certain cars arrive. The way Sameer watches you.'),
		camShot({ from: { at: 'marloweMotorLodge.luciaLot', dx: -1.6, dz: 1.4 }, lookAt: 'player', duration: 0, lookHeight: 1.6 }),
		say('adrian', "Maybe you're reading too much into it."),
		camShot({ from: { at: 'marloweMotorLodge.luciaLot', dx: 2.0, dz: -2.4 }, lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', "Maybe you're not reading enough."),
		// Nia in the doorway
		actorPlace('nia', 'marloweMotorLodge.niaDoorway'),
		actorFace('nia', 'actor:lucia'),
		actorFace('lucia', 'actor:nia'),
		camShot({ from: 'marloweMotorLodge.camLot', lookAt: 'actor:nia', duration: 0, lookHeight: 1.5 }),
		say('nia', 'You two should keep your voices down.'),
		say('lucia', 'Why?'),
		say('nia', 'Because this place has ears.'),
		actorWalkTo('nia', 'marloweMotorLodge.door', { wait: false }),
		camRelease(0.6),
		letterbox(false),

		// ---------------------------------------------------------------- the sealed folder
		goTo('marloweMotorLodge.door', 1.8, { label: 'Office', objective: 'office' }),
		fadeOut(0.4),
		sfx('door'),
		teleportPlayer('marloweMotorLodge.inside'),
		actorPlace('nia', 'marloweMotorLodge.niaDesk'),
		fadeIn(0.6),
		caption('Nia is at the desk, not looking at anything. The back office door is open. Nobody is inside.', 3.5),
		interact('marloweMotorLodge.folder', 'Look at the sealed folder', { radius: 1.6, objective: 'folder', label: 'Back office' }),
		letterbox(true),
		camShot({ from: { at: 'marloweMotorLodge.folder', dx: 0.9, dz: 0.9, dy: 1.6 }, lookAt: 'marloweMotorLodge.folderShelf', duration: 0, lookHeight: 0.8 }),
		silence(true, 0.3),
		caption('A sealed folder, left on the filing cabinet. The seal has already been cut once and taped back.', 4),
		caption('Inside: ledgers whose totals do not match. Payments that arrive the same day every month. Names.', 4.5),
		caption('Some of the names belong to people who have never stayed at a motel in their lives.', 4),
		caption('It is not a plan for anything. It is a pattern, and it points well past this motel.', 4),
		choice([
			{
				label: 'Read it and put it back exactly as it was', value: 'read', then: [
					caption('Adrian memorizes what he can, presses the tape flat, and sets the folder back at the same angle.', 4),
				],
			},
			{
				label: 'Photograph a few pages for the investigators', value: 'photographed', then: [
					sfx('shutter'),
					caption('Three pages. The shutter is louder than anything else in the building.', 3.5),
					meter('federalCooperation', 5),
					caption('He puts the folder back at the same angle.', 2.5),
				],
			},
		], { prompt: 'What does Adrian do with the folder?', flag: 'ch6_folder' }),
		silence(false),
		camShot({ from: 'marloweMotorLodge.camBack', lookAt: 'actor:nia', duration: 0, lookHeight: 1.3 }),
		caption('Through the doorway, Nia keeps her eyes on the rain.', 3),
		setFlag('ch6_complete', true),
		fadeOut(2.2),
		wait(0.4),
		completeMission(),
	],
});
