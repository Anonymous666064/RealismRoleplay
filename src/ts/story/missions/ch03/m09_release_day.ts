/*
 * Chapter 3 / Mission 09: RELEASE DAY   (screenplay "No Turning Back", section 4, chapter 3)
 * Locations: the correctional facility exit (the gate in the prison's east wall, on Prison Road) and the
 * Bellwether bus terminal (open-air bays on Harbor Road).
 * Characters: Adrian (24, the player; adult from here on), the facility officer, Marcus Reed (brief introduction).
 *
 * Flow: the gate opens, Adrian steps outside with a small bag -> the officer's sign-out -> the bus stop on Prison
 * Road, where Marcus waits by a vending machine and gives Adrian his card -> the bus into Bellwether.
 *
 * Saved: flags.ch3_marcusCard = true (Adrian has Marcus's card: the cooperation offer is open, not yet accepted).
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, titleCard, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, despawn, actorWalkTo, actorFace, actorPlace, spawnProp, removeProp,
	goTo, interact, wait, setTimeOfDay, teleportPlayer, setFlag, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch03_m09_release_day',
	file: 'ch03/m09_release_day',
	title: 'Release Day',
	chapter: 3,
	order: 9,
	chapterTitle: 'A Different City',
	location: 'Correctional facility exit; Bellwether bus terminal',
	cast: ['facilityOfficer', 'marcus'],
	startAt: 'correctionalFacility.gateInside',
	marker: 'correctionalFacility.exit',   // [U] outside the prison gate
	objectives: [
		{ id: 'gate', text: 'Walk out through the gate.' },
		{ id: 'sign', text: 'Sign the release form.' },
		{ id: 'stop', text: 'Walk to the bus stop.' },
		{ id: 'bus', text: 'Take the bus into Bellwether.' },
	],
	steps: (c) => [
		setTimeOfDay(9),
		letterbox(true),
		fadeOut(0),
		titleCard('CHAPTER 3', 'A Different City', 3),
		spawnProp('gate', 'prisonGate', 'correctionalFacility.gate'),
		spawnProp('bag', 'duffel', { at: 'correctionalFacility.gateInside', dx: 0.35 }),
		spawnProp('shelter', 'busShelter', 'correctionalFacility.busStop'),
		spawnProp('vending', 'vendingMachine', 'correctionalFacility.vending'),
		spawnActor('officer', 'correctionalFacility.officerGate', { cast: 'facilityOfficer', blip: false }),
		spawnActor('marcus', 'correctionalFacility.marcus', { blip: false }),

		// ---------------------------------------------------------------- the gate opens
		camShot({ from: 'correctionalFacility.camGate', lookAt: 'correctionalFacility.gate', duration: 0, lookHeight: 2 }),
		fadeIn(1.6),
		sfx('door'),
		caption('The gate opens. Adrian steps outside carrying a small bag.', 3.5),
		removeProp('bag'),
		camRelease(0.8),
		letterbox(false),
		goTo('correctionalFacility.gateOutside', 1.6, { label: 'Outside', objective: 'gate' }),
		actorFace('officer', 'player'),
		say('officer', 'Sign here.', { name: 'Officer' }),
		interact('correctionalFacility.signHere', 'Sign the release form', { radius: 1.6, objective: 'sign', marker: false }),
		letterbox(true),
		camShot({ from: 'correctionalFacility.camGate', lookAt: 'actor:officer', duration: 0, blend: 0.6 }),
		say('adrian', "That's it?"),
		say('officer', "That's it.", { name: 'Officer' }),
		say('adrian', 'No speech?'),
		say('officer', 'You want a speech?', { name: 'Officer' }),
		say('adrian', 'Not particularly.'),
		say('officer', 'Then good luck.', { name: 'Officer' }),
		camRelease(0.6),
		letterbox(false),

		// ---------------------------------------------------------------- the bus stop: Marcus Reed
		// Adrian walks toward the bus stop. A man in a plain jacket waits near a vending machine.
		goTo('correctionalFacility.adrianStop', 1.8, { label: 'Bus stop', objective: 'stop' }),
		actorFace('marcus', 'player'),
		letterbox(true),
		camShot({ from: 'correctionalFacility.camStop', lookAt: 'actor:marcus', duration: 0, blend: 0.8 }),
		say('marcus', 'Adrian Vale?'),
		say('adrian', "Who's asking?"),
		say('marcus', 'Marcus Reed. We spoke through your attorney about a possible cooperation arrangement.'),
		say('adrian', 'I remember.'),
		say('marcus', "You don't have to decide today. Get settled. Think about it."),
		say('adrian', "What's the catch?"),
		say('marcus', "It's not a catch. It's a choice with consequences."),
		say('adrian', 'Sounds like a catch.'),
		say('marcus', 'Fair enough.'),
		caption('Marcus gives him a card.', 2.2),
		setFlag('ch3_marcusCard', true),
		say('marcus', "Call if you want to hear the full proposal. Don't call because you think I can make your past disappear. I can't."),
		actorWalkTo('marcus', { at: 'correctionalFacility.busStop', dx: -14, dz: 2 }),
		camShot({ from: 'correctionalFacility.camGateWide', lookAt: 'correctionalFacility.busStop', duration: 3, height: 0, lookHeight: 1 }),
		despawn('marcus'),

		// ---------------------------------------------------------------- the bus into Bellwether
		spawnProp('bus', 'bus', [-697, -881.2], { heading: 1.72 }),   // pulled up on Prison Road, facing back to town
		camRelease(0.6),
		letterbox(false),
		interact([-698.6, -883.0], 'Board the bus', { radius: 2.4, objective: 'bus', label: 'Bus to Bellwether' }),
		fadeOut(1.2),
		removeProp('bus'),
		despawn('officer'),
		setTimeOfDay(11.5),
		spawnProp('canopy', 'terminalCanopy', 'busTerminal.canopy'),
		spawnProp('bus2', 'bus', 'busTerminal.bay'),
		teleportPlayer('busTerminal.arrive'),
		letterbox(true),
		camShot({ from: 'busTerminal.camArrive', lookAt: 'player', duration: 0 }),
		fadeIn(1.2),
		caption('BELLWETHER', 3),
		camShot({ from: 'busTerminal.camWide', lookAt: 'busTerminal.canopy', duration: 3.5, height: 0, lookHeight: 1.5, blend: 1.2 }),
		camRelease(0.8),
		letterbox(false),
		wait(0.3),
		completeMission(),
	],
});
