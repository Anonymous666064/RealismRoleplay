/*
 * Chapter 6 / Mission 22: THE NIGHT CLERK   (screenplay "No Turning Back", section 4)
 * Location: Marlowe Motor Lodge (office, counter, room twelve around the corner, the ice machine).
 * Characters: Adrian (the player), Nia, Lucia, a late-night guest.
 *
 * "[The player completes a legitimate motel shift: check a room, speak to a guest, replace a light bulb, and
 * help Nia with a malfunctioning computer.]" Speaking to the guest is the scripted exchange (word for word);
 * the other three tasks are done in any order, then the conversation after the guest leaves.
 * Saved: flags.ch6_shiftDone = true. Meters: none (honest work changes nobody's opinion of Adrian yet).
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, despawn, actorWalkTo, actorFace, actorPlace, spawnProp, removeProp,
	objective, completeObjective, goTo, interact, wait, setTimeOfDay, teleportPlayer, setFlag,
	background, waitUntil, completeMission,
} from '../../StoryScript';

/** One shift task: press E at the place, a stage direction, the objective ticks. */
function task(id: string, at: string, prompt: string, note: string, extra?: any[])
{
	return background([
		interact(at, prompt, { radius: 1.9, objective: id }),
		caption(note, 3),
		...(extra || []),
		setFlag('ch6_task_' + id, true),
	]);
}

export const MISSION: Mission = defineMission({
	id: 'ch06_m22_night_clerk',
	file: 'ch06/m22_night_clerk',
	title: 'The Night Clerk',
	chapter: 6,
	order: 22,
	chapterTitle: 'The Motel',
	location: 'Marlowe Motor Lodge',
	cast: ['nia', 'lucia', 'guest'],
	startAt: 'marloweMotorLodge.inside',
	marker: 'marloweMotorLodge.office',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'marloweMotorLodge.arrive',
	objectives: [
		{ id: 'guest', text: 'Speak to the guest at the counter.' },
		{ id: 'room', text: 'Check room twelve.' },
		{ id: 'bulb', text: 'Replace the porch light bulb by room twelve.' },
		{ id: 'computer', text: 'Help Nia with the computer.' },
		{ id: 'talk', text: 'Talk with Nia and Lucia.' },
	],
	steps: (c) => [
		setTimeOfDay(23.8),
		spawnProp('vacancy', 'vacancySign', 'marloweMotorLodge.vacancySign'),
		spawnProp('computer', 'deskComputer', 'marloweMotorLodge.computer'),
		spawnProp('door12', 'motelDoor', 'marloweMotorLodge.roomTwelveDoor'),
		spawnProp('ice', 'iceMachine', 'marloweMotorLodge.iceMachine'),
		spawnProp('lamp', 'wallLamp', 'marloweMotorLodge.porchLamp', { color: '#3a3a36' }),
		spawnActor('nia', 'marloweMotorLodge.niaDesk'),
		spawnActor('lucia', 'marloweMotorLodge.luciaCounter'),
		actorFace('lucia', 'player'),
		fadeOut(0),
		fadeIn(1.4),
		caption('The night shift. Nia hands Adrian a ring of keys and a list.', 3),

		// ---------------------------------------------------------------- a late-night guest
		sfx('door'),
		spawnActor('guest', 'marloweMotorLodge.inside', { blip: false }),
		actorWalkTo('guest', 'marloweMotorLodge.guestCounter'),
		actorFace('guest', 'actor:nia'),
		goTo('marloweMotorLodge.counter', 1.3, { label: 'Counter', route: false }),
		letterbox(true),
		camShot({ from: 'marloweMotorLodge.camCounter', lookAt: 'actor:guest', duration: 0, blend: 0.6 }),
		say('guest', 'Is the ice machine working?'),
		camShot({ from: 'marloweMotorLodge.camCounter', lookAt: 'actor:nia', duration: 0 }),
		say('nia', 'It works when it feels appreciated.'),
		camShot({ from: 'marloweMotorLodge.camCounter', lookAt: 'actor:guest', duration: 0 }),
		say('guest', 'What?'),
		camShot({ from: 'marloweMotorLodge.camCounter', lookAt: 'actor:nia', duration: 0 }),
		say('nia', 'Nothing. Room twelve is around the corner.'),
		completeObjective('guest'),
		actorWalkTo('guest', 'marloweMotorLodge.inside'),
		sfx('door'),
		despawn('guest'),
		camRelease(0.6),
		letterbox(false),

		// ---------------------------------------------------------------- the shift, any order
		objective('room'), objective('bulb'), objective('computer'),
		task('room', 'marloweMotorLodge.roomTwelve', 'Check room twelve', 'Room twelve: clean towels, a dripping tap, a bedside lamp that works. Ready for the guest.'),
		task('bulb', 'marloweMotorLodge.porchLight', 'Replace the light bulb', 'Adrian swaps the dead bulb over the door. The light comes on.', [
			removeProp('lamp'),
			spawnProp('lampOn', 'wallLamp', 'marloweMotorLodge.porchLamp', { color: '#ffe7a3' }),
		]),
		task('computer', 'marloweMotorLodge.counter', 'Help Nia with the computer', 'The reservation screen is frozen. A loose cable and a restart later, it works. Nia pretends not to be impressed.'),
		background([
			interact('marloweMotorLodge.iceMachineUse', 'Try the ice machine', { radius: 1.7, marker: false }),
			caption('The ice machine hums, clicks, and gives nothing.', 3),
			setFlag('ch6_triedIce', true),
		]),
		waitUntil((x) => !!(x.flags.ch6_task_room && x.flags.ch6_task_bulb && x.flags.ch6_task_computer)),

		// ---------------------------------------------------------------- [After the guest leaves.]
		goTo('marloweMotorLodge.counter', 1.4, { label: 'Nia', objective: 'talk' }),
		actorFace('nia', 'player'),
		actorFace('lucia', 'actor:nia'),
		letterbox(true),
		camShot({ from: 'marloweMotorLodge.camCounter', lookAt: 'actor:nia', duration: 0, blend: 0.6 }),
		say('adrian', 'You always talk to customers like that?'),
		say('nia', "Only the ones who ask about the ice machine. It's been broken for three months."),
		camShot({ from: 'marloweMotorLodge.camOffice', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'Why stay here?'),
		camShot({ from: 'marloweMotorLodge.camCounter', lookAt: 'actor:nia', duration: 0 }),
		say('nia', 'Because I need the money. And because somebody has to remember this place used to be a real business.'),
		say('adrian', 'You want to run it properly?'),
		say('nia', 'I want to leave it better than I found it.'),
		setFlag('ch6_shiftDone', true),
		fadeOut(2),
		wait(0.4),
		completeMission(),
	],
});
