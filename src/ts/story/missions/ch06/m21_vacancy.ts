/*
 * Chapter 6 / Mission 21: VACANCY   (screenplay "No Turning Back", section 4)
 * Location: Bellwether outskirts, the Marlowe Motor Lodge (the map's motel at (800, 318), see StoryLocations
 * 'marloweMotorLodge': office = the motel's main room, VACANCY sign on its pole by the lot).
 * Characters: Adrian (the player), Lucia, Nia, Riaz (on the phone).
 *
 * Spoken lines are the screenplay's, word for word; the camera direction opens the mission. Riaz asks Adrian to
 * observe, so the mission ends on an optional look around the office (the guest register, the key board):
 * learning who comes and goes, without anything sensitive yet.
 * Saved: flags.ch6_metNia = true, flags.ch6_observed = true when the player looked around.
 * Meters: riazConfidence +2 (he answered the call and came).
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, titleCard, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, actorWalkTo, actorFollowPlayer, actorFace, actorPlace, spawnProp,
	objective, completeObjective, goTo, interact, phoneCall, wait, setTimeOfDay, teleportPlayer, setFlag, meter,
	background, waitUntil, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch06_m21_vacancy',
	file: 'ch06/m21_vacancy',
	title: 'Vacancy',
	chapter: 6,
	order: 21,
	chapterTitle: 'The Motel',
	location: 'Marlowe Motor Lodge',
	cast: ['lucia', 'nia'],
	startAt: 'marloweMotorLodge.arrive',
	marker: 'marloweMotorLodge.parkingLot',   // [U] Marlowe motel lot
	returnTo: 'marloweMotorLodge.arrive',
	objectives: [
		{ id: 'lot', text: 'Cross the parking lot to the office.' },
		{ id: 'office', text: 'Go into the office.' },
		{ id: 'call', text: "Answer Riaz's call." },
		{ id: 'observe', text: 'Look around: the register and the key board.' },
	],
	steps: (c) => [
		setTimeOfDay(19.6),
		spawnProp('vacancy', 'vacancySign', 'marloweMotorLodge.vacancySign'),
		spawnProp('luciaCar', 'parkedCar', 'marloweMotorLodge.luciaCar', { color: '#6a2c2c' }),
		spawnActor('lucia', { at: 'marloweMotorLodge.arrive', dx: -1.3, dz: 0.3 }),
		spawnActor('nia', 'marloweMotorLodge.niaLot'),
		actorFace('nia', 'marloweMotorLodge.vacancySign'),
		letterbox(true),
		fadeOut(0),
		titleCard('CHAPTER 6', 'The Motel', 3),
		// [CAMERA: A faded neon VACANCY sign buzzes above a cracked parking lot. A truck passes on the highway.]
		camShot({ from: 'marloweMotorLodge.camSign', lookAt: { at: 'marloweMotorLodge.vacancySign', dy: 4.5 }, duration: 0 }),
		fadeIn(1.8),
		caption('A faded neon VACANCY sign buzzes above a cracked parking lot.', 3.5),
		sfx('wind'),
		camShot({ from: 'marloweMotorLodge.camSign', to: 'marloweMotorLodge.camLot', lookAt: 'marloweMotorLodge.door', duration: 5, ease: 'inOut', lookHeight: 1.5 }),
		caption('A truck passes on the highway.', 2.5),
		camRelease(0.8),
		letterbox(false),

		// ---------------------------------------------------------------- Nia
		actorFollowPlayer('lucia'),
		goTo({ at: 'marloweMotorLodge.niaLot', dz: 2.2 }, 2.0, { label: 'Office', objective: 'lot' }),
		actorFollowPlayer('lucia', false),
		actorFace('nia', 'player'),
		actorFace('lucia', 'actor:nia'),
		letterbox(true),
		camShot({ from: { at: 'marloweMotorLodge.niaLot', dx: 2.4, dz: 2.6 }, lookAt: 'actor:nia', duration: 0, blend: 0.6 }),
		say('nia', "If you're here to complain about the sign, get in line."),
		say('adrian', 'I was going to ask if the office was open.'),
		say('nia', 'It is. Unfortunately.'),
		camShot({ from: { at: 'marloweMotorLodge.niaLot', dx: -2.2, dz: 3.0 }, lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'You must be Nia.'),
		camShot({ from: { at: 'marloweMotorLodge.niaLot', dx: 2.4, dz: 2.6 }, lookAt: 'actor:nia', duration: 0 }),
		say('nia', "Depends who's asking."),
		setFlag('ch6_metNia', true),
		camRelease(0.6),
		letterbox(false),

		// ---------------------------------------------------------------- [They enter the office.]
		actorWalkTo('nia', 'marloweMotorLodge.door', { wait: false }),
		actorFollowPlayer('lucia'),
		goTo('marloweMotorLodge.door', 1.8, { label: 'Office', objective: 'office' }),
		fadeOut(0.5),
		sfx('door'),
		actorFollowPlayer('lucia', false),
		teleportPlayer('marloweMotorLodge.inside'),
		actorPlace('nia', 'marloweMotorLodge.niaDesk'),
		actorPlace('lucia', 'marloweMotorLodge.luciaCounter'),
		spawnProp('computer', 'deskComputer', 'marloweMotorLodge.computer'),
		fadeIn(0.8),
		caption('The office smells of old coffee and carpet cleaner.', 3),

		// ---------------------------------------------------------------- Riaz on the phone
		phoneCall('riaz', [
			['riaz', 'Adrian. I trust you found the place.'],
			['adrian', "I'm here."],
			['riaz', 'Good. The motel is important to the family. It looks forgotten. That is not the same as being unimportant.'],
			['adrian', 'What do you need from me?'],
			['riaz', 'Observe. Listen. Learn who comes and goes. Do not assume the first story you hear is the true one.'],
		], { incoming: true, objective: 'call' }),
		meter('riazConfidence', 2),

		// ---------------------------------------------------------------- observe (any order)
		objective('observe'),
		background([
			interact('marloweMotorLodge.counter', 'Look at the guest register', { radius: 1.8, marker: false }),
			caption('The guest register. Half the names are in the same handwriting.', 3.5),
			setFlag('ch6_sawRegister', true),
		]),
		background([
			interact('marloweMotorLodge.officeFloor', 'Look at the key board', { radius: 2.0, marker: false }),
			caption('A board of room keys. Most of the hooks are full. A few never seem to be.', 3.5),
			setFlag('ch6_sawKeys', true),
		]),
		waitUntil((x) =>
		{
			const n = (x.flags.ch6_sawRegister ? 1 : 0) + (x.flags.ch6_sawKeys ? 1 : 0);
			x.story.addObjective('observe', 'Look around: the register and the key board. (' + n + '/2)');
			return n >= 2;
		}),
		completeObjective('observe'),
		setFlag('ch6_observed', true),
		actorFace('nia', 'player'),
		caption('Nia watches him look. She does not ask what he is looking for.', 3.5),
		fadeOut(2),
		wait(0.4),
		completeMission(),
	],
});
