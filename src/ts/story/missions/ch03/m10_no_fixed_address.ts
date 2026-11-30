/*
 * Chapter 3 / Mission 10: NO FIXED ADDRESS   (screenplay "No Turning Back", section 4, chapter 3)
 * Locations: the Bellwether bus terminal and the low-cost rental district around Harbor Road
 * (the rental room is the 'rentalRoom' set in Harbor Row Homes; the employment center is the
 * 'employmentOffice' set in the office building on Harbor Road).
 * Characters: Adrian (the player), the landlord, bus passengers, the employment counselor.
 *
 * Flow: bus passengers at the terminal -> Adrian checks into a modest weekly room -> the player explores the
 * district, reads the job listings on a community board and visits the employment center.
 *
 * Saved: flags.ch3_rentedRoom = true.
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, despawn, actorWalkTo, actorFace, actorAnim, spawnProp, playerVisible,
	goTo, interact, wait, setTimeOfDay, teleportPlayer, setFlag, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch03_m10_no_fixed_address',
	file: 'ch03/m10_no_fixed_address',
	title: 'No Fixed Address',
	chapter: 3,
	order: 10,
	chapterTitle: 'A Different City',
	location: 'Bellwether bus terminal; low-cost rental district',
	cast: ['passenger', 'landlord', 'employmentCounselor'],
	sets: ['rentalRoom', 'employmentOffice'],
	startAt: 'busTerminal.arrive',
	marker: 'busTerminal.arrive',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'employmentCenter.door',
	objectives: [
		{ id: 'room', text: 'Find the weekly rental room on Harbor Row.' },
		{ id: 'checkin', text: 'Check in with the landlord.' },
		{ id: 'listings', text: 'Check the job listings.' },
		{ id: 'center', text: 'Visit the community employment center.' },
	],
	steps: (c) => [
		setTimeOfDay(12),
		fadeOut(0),
		// ---------------------------------------------------------------- the terminal: bus passengers
		spawnProp('canopy', 'terminalCanopy', 'busTerminal.canopy'),
		spawnProp('vending', 'vendingMachine', 'busTerminal.vending'),
		spawnProp('board', 'jobBoard', 'busTerminal.jobBoard'),
		spawnActor('passenger1', 'busTerminal.passenger1', { cast: 'passenger', blip: false }),
		spawnActor('passenger2', 'busTerminal.passenger2', { cast: 'customer', anim: 'sit', blip: false }),
		spawnActor('passenger3', 'busTerminal.passenger3', { cast: 'passenger', blip: false }),
		fadeIn(1.2),
		actorWalkTo('passenger3', { at: 'busTerminal.passenger3', dx: -24, dz: -2 }),
		goTo('rentalRoom.door', 2, { label: 'Harbor Row Homes', objective: 'room' }),
		despawn('passenger1'),
		despawn('passenger3'),

		// ---------------------------------------------------------------- the rental room
		// Adrian checks into a modest weekly room.
		fadeOut(0.6),
		sfx('door'),
		spawnActor('landlord', 'rentalRoom.landlord', { blip: false }),
		teleportPlayer('rentalRoom.entry'),
		fadeIn(0.8),
		interact('actor:landlord', 'Talk to the landlord', { radius: 1.8, objective: 'checkin', marker: false }),
		actorFace('landlord', 'player'),
		letterbox(true),
		camShot({ from: 'rentalRoom.camRoom', lookAt: 'actor:landlord', duration: 0, blend: 0.6 }),
		say('landlord', 'Cash up front. No parties. No noise after ten.'),
		say('adrian', 'Understood.'),
		say('landlord', 'You got work?'),
		say('adrian', 'Looking.'),
		say('landlord', "Everybody's looking."),
		setFlag('ch3_rentedRoom', true),
		camShot({ from: 'rentalRoom.camRoom', lookAt: 'rentalRoom.window', duration: 3, lookHeight: 1.4, blend: 1 }),
		caption('One room. One window. Paid up for the week.', 3),
		fadeOut(0.8),
		despawn('landlord'),
		camRelease(0),
		letterbox(false),
		teleportPlayer('rentalRoom.street'),
		fadeIn(0.8),

		// ---------------------------------------------------------------- the district: job listings
		interact('busTerminal.jobBoard', 'Read the job listings', { radius: 1.8, objective: 'listings', label: 'Job board' }),
		letterbox(true),
		camShot({ from: { at: 'busTerminal.jobBoard', dz: 1.6, dx: 0.4 }, lookAt: 'busTerminal.jobBoard', duration: 0, height: 1.5, lookHeight: 1.3, blend: 0.6 }),
		caption('Warehouse nights. Line cook. Delivery driver, clean record required. Free help with job applications: community employment center, Harbor Road.', 5),
		camRelease(0.6),
		letterbox(false),

		// ---------------------------------------------------------------- the community employment center
		goTo('employmentCenter.door', 2, { label: 'Employment center' }),
		fadeOut(0.6),
		sfx('door'),
		spawnActor('employmentCounselor', 'employmentCenter.counselor', { anim: 'sit', blip: false }),
		teleportPlayer('employmentCenter.entry'),
		fadeIn(0.8),
		interact('employmentCenter.adrianChair', 'Sit down', { radius: 1.4, objective: 'center', label: 'Employment counselor' }),
		fadeOut(0.35),
		playerVisible(false),
		spawnActor('adrian', 'employmentCenter.adrianChair', { anim: 'sit', blip: false }),
		letterbox(true),
		camShot({ from: 'employmentCenter.camDesk', lookAt: 'actor:employmentCounselor', duration: 0 }),
		fadeIn(0.6),
		say('employmentCounselor', "Your record limits some options, but it doesn't mean there are no options."),
		camShot({ from: 'employmentCenter.camAdrian', lookAt: 'actor:adrian', duration: 0 }),
		say('adrian', 'People hear "record" and stop listening.'),
		camShot({ from: 'employmentCenter.camDesk', lookAt: 'actor:employmentCounselor', duration: 0 }),
		say('employmentCounselor', "Some will. Some won't. You only need one decent employer to start.", { name: 'Counselor' }),
		caption('She writes down an address: an auto repair shop on Harbor Road.', 3),
		fadeOut(1.4),
		camRelease(0),
		letterbox(false),
		wait(0.3),
		completeMission(),
	],
});
