/*
 * Chapter 3 / Mission 11: THE FIRST PAYCHECK   (screenplay "No Turning Back", section 4, chapter 3)
 * Location: the auto repair shop (Tomas Vega's MECHANIC & BODY SHOP on Harbor Road; the 'autoShop' set).
 * Characters: Adrian (the player), Tomas Vega, a customer.
 *
 * Flow: Adrian shows up at the shop -> Tomas's questions -> a simple legitimate work shift (organize the tools,
 * move the parts, speak with a customer, help clean the shop) -> after the shift -> the first paycheck.
 *
 * Saved: flags.ch3_hiredByTomas = true.   Money: +$180 (the first paycheck).
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, despawn, actorWalkTo, actorFace, actorPlace, spawnProp, removeProp,
	goTo, interact, wait, setTimeOfDay, teleportPlayer, giveMoney, setFlag, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch03_m11_the_first_paycheck',
	file: 'ch03/m11_the_first_paycheck',
	title: 'The First Paycheck',
	chapter: 3,
	order: 11,
	chapterTitle: 'A Different City',
	location: 'Auto repair shop',
	cast: ['tomas', 'customer'],
	sets: ['autoShop'],
	startAt: 'autoRepair.lot',
	marker: 'autoRepair.door',   // [U] auto shop door
	returnTo: 'autoRepair.lot',
	objectives: [
		{ id: 'shop', text: 'Go to the auto repair shop.' },
		{ id: 'tomas', text: 'Talk to Tomas.' },
		{ id: 'tools', text: 'Organize the tools on the workbench.' },
		{ id: 'parts', text: 'Move the box of parts to the shelf.' },
		{ id: 'customer', text: 'Speak with the customer at the counter.' },
		{ id: 'clean', text: 'Help clean the shop.' },
		{ id: 'paid', text: 'Finish the shift.' },
	],
	steps: (c) => [
		setTimeOfDay(8.5),
		fadeOut(0),
		fadeIn(1.2),
		goTo('autoRepair.door', 2, { label: 'Auto repair shop', objective: 'shop' }),

		// ---------------------------------------------------------------- inside the shop: Tomas
		fadeOut(0.6),
		spawnActor('tomas', 'autoRepair.tomas'),
		teleportPlayer('autoRepair.entry'),
		fadeIn(0.8),
		interact('actor:tomas', 'Talk to Tomas', { radius: 2, objective: 'tomas', marker: false }),
		actorFace('tomas', 'player'),
		letterbox(true),
		camShot({ from: 'autoRepair.camTomas', lookAt: 'actor:tomas', duration: 0, blend: 0.6 }),
		say('tomas', 'You ever worked around cars?'),
		say('adrian', 'A little.'),
		say('tomas', "That's not an answer."),
		say('adrian', "Enough to know when I don't know something."),
		say('tomas', "Good. That's better than half the people who walk in here."),
		setFlag('ch3_hiredByTomas', true),
		camRelease(0.6),
		letterbox(false),
		actorWalkTo('tomas', 'autoRepair.tomasCar'),

		// ---------------------------------------------------------------- the shift: a simple legitimate job
		spawnProp('parts', 'partsBox', 'autoRepair.partsPickup'),
		interact('autoRepair.tools', 'Organize the tools', { radius: 1.5, objective: 'tools', label: 'Workbench' }),
		caption('Wrenches by size. Sockets back in their case.', 2.5),
		interact('autoRepair.partsPickup', 'Pick up the box of parts', { radius: 1.5, label: 'Box of parts' }),
		removeProp('parts'),
		interact('autoRepair.partsShelf', 'Put the parts on the shelf', { radius: 1.6, objective: 'parts', label: 'Parts shelf' }),

		// a customer at the counter
		spawnActor('customer', { at: 'autoRepair.counterOut', dz: 0.4 }, { face: 'autoRepair.counterIn', blip: false }),
		interact('autoRepair.counterIn', 'Help the customer', { radius: 1.4, objective: 'customer', label: 'Counter' }),
		actorFace('customer', 'player'),
		letterbox(true),
		camShot({ from: 'autoRepair.camCounter', lookAt: 'actor:customer', duration: 0, blend: 0.6 }),
		say('customer', 'You the new guy?'),
		say('adrian', 'Apparently.'),
		say('customer', "Don't let Tomas scare you. He likes acting miserable."),
		camShot({ from: 'autoRepair.camShop', lookAt: 'actor:tomas', duration: 0 }),
		say('tomas', 'I can hear you.'),
		camShot({ from: 'autoRepair.camCounter', lookAt: 'actor:customer', duration: 0 }),
		say('customer', "That's why I said it."),
		camRelease(0.6),
		letterbox(false),
		actorWalkTo('customer', 'autoRepair.bayDoor'),
		interact('autoRepair.sweep', 'Sweep up', { radius: 1.6, objective: 'clean', label: 'Clean up' }),
		despawn('customer'),
		fadeOut(1),
		caption('The rest of the shift.', 2),

		// ---------------------------------------------------------------- after the shift
		setTimeOfDay(17.6),
		actorPlace('tomas', 'autoRepair.tomas'),
		teleportPlayer({ at: 'autoRepair.tomas', dx: -0.9, dz: -0.9 }),
		actorFace('tomas', 'player'),
		letterbox(true),
		camShot({ from: 'autoRepair.camTomas', lookAt: 'actor:tomas', duration: 0 }),
		fadeIn(1),
		say('tomas', "You're quiet."),
		say('adrian', 'Usually.'),
		say('tomas', "That's okay. Just don't be quiet when something's wrong."),
		giveMoney(180, 'First paycheck'),
		caption('First paycheck: $180.', 3),
		completeObjective('paid'),
		camShot({ from: 'autoRepair.camShop', lookAt: 'autoRepair.bayDoor', duration: 3, lookHeight: 1.5, blend: 1.2 }),
		fadeOut(1.4),
		camRelease(0),
		letterbox(false),
		wait(0.3),
		completeMission(),
	],
});
