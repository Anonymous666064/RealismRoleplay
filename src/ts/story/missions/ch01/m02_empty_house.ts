/*
 * Chapter 1 / Mission 02: THE EMPTY HOUSE   (screenplay "No Turning Back", section 4)
 * Location: the vacant residential property at the end of the block (a boarded-up house on Willow Lane 2).
 * Characters: Adrian (17, the player), Ethan, the emergency dispatcher (phone only).
 *
 * Handled exactly as the screenplay frames it: the accidental discharge is a sound, the picture drops to
 * near silence, Ethan falls out of frame (the camera is on Adrian; nothing is shown). No gore, no blood, no
 * lingering. The only thing the player can do afterwards is call emergency services: the phone keeps vibrating
 * until they do, and nothing else is offered (fleeing is not rewarded: controls stay with the phone).
 * Every spoken line is the screenplay's text, word for word.
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, camShot, camRelease, letterbox, fadeOut, fadeIn, silence, sfx,
	spawnActor, actorWalkTo, actorFollowPlayer, actorFace, actorShow, actorPlace, spawnProp,
	objective, completeObjective, goTo, interact, phoneCall, wait, setTimeOfDay, teleportPlayer, setFlag,
	background, waitUntil, completeMission,
} from '../../StoryScript';

/** One point of interest: press E, Adrian notes what he sees (stage directions of the screenplay). */
function poi(flag: string, at: string, prompt: string, note: string)
{
	return background([
		interact(at, prompt, { radius: 1.8, marker: false }),
		caption(note, 3),
		setFlag(flag, true),
	]);
}

export const MISSION: Mission = defineMission({
	id: 'ch01_m02_empty_house',
	file: 'ch01/m02_empty_house',
	title: 'The Empty House',
	chapter: 1,
	order: 2,
	chapterTitle: 'The Accident',
	location: 'Vacant residential property',
	cast: ['ethan', 'dispatcher'],
	youngAdrian: true,
	startAt: 'vacantHouse.yard',
	marker: 'vacantHouse.yard',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'vacantHouse.yard',
	objectives: [
		{ id: 'follow', text: 'Follow Ethan to the property.' },
		{ id: 'explore', text: 'Explore the accessible rooms.' },
		{ id: 'inspect', text: 'Inspect three environmental points of interest. (0/3)' },
		{ id: 'rejoin', text: 'Rejoin Ethan when he calls.' },
	],
	steps: (c) => [
		setTimeOfDay(17.2),
		setFlag('ch1_poiPhoto', false), setFlag('ch1_poiCurtains', false), setFlag('ch1_poiFurniture', false),
		// ---------------------------------------------------------------- exterior cutscene
		spawnActor('ethan', 'vacantHouse.ethanDoor', { face: 'vacantHouse.camYard' }),
		letterbox(true),
		camShot({ from: 'vacantHouse.camYard', lookAt: 'vacantHouse.shutter', duration: 4, height: 0.4, lookHeight: 0, blend: 0.8 }),
		// The property is quiet. The yard is overgrown. A loose shutter taps against the siding.
		sfx('shutter'),
		camShot({ from: { at: 'vacantHouse.yard', dx: 2.2, dz: 1.6 }, lookAt: 'actor:ethan', duration: 0 }),
		say('ethan', "Tell me this place doesn't look interesting."),
		say('adrian', 'It looks like somebody should call the property owner.'),
		say('ethan', 'We can look from the doorway.'),
		say('adrian', "That's what you said last time."),
		say('ethan', 'And we looked. See? Nothing happened.'),
		say('adrian', "That's not a great argument."),
		camRelease(0.8),
		letterbox(false),

		// ---------------------------------------------------------------- gameplay
		actorWalkTo('ethan', 'vacantHouse.door', { wait: false }),
		goTo('vacantHouse.door', 2.2, { label: 'Follow Ethan', objective: 'follow' }),
		fadeOut(0.5),
		sfx('door'),
		spawnProp('photo', 'sideTableWithPhoto', 'vacantHouse.poiPhoto'),
		spawnProp('curtains', 'curtains', 'vacantHouse.poiCurtains'),
		spawnProp('sheets', 'sheetFurniture', 'vacantHouse.poiFurniture'),
		spawnProp('belongings', 'belongings', 'vacantHouse.belongings', { heading: Math.PI }),
		teleportPlayer('vacantHouse.entry'),
		actorPlace('ethan', 'vacantHouse.ethanLiving'),
		actorFace('ethan', 'player'),
		fadeIn(0.8),
		// Dusty living room. Old curtains. A family photograph lies face-down on a table.
		say('ethan', 'This place has been empty for a while.'),
		say('adrian', 'You think?'),
		say('ethan', 'Look at the furniture. Nobody just leaves all this stuff.'),
		say('adrian', 'Maybe they had to move fast.'),
		say('ethan', 'Maybe they were ghosts.'),
		say('adrian', "You're an idiot."),

		// explore the rooms + three points of interest, in any order
		actorWalkTo('ethan', 'vacantHouse.ethanNext', { wait: false }),
		poi('ch1_poiPhoto', 'vacantHouse.poiPhoto', 'Look at the photograph', 'A family photograph, face-down on the table. Nobody turned it back over.'),
		poi('ch1_poiCurtains', 'vacantHouse.poiCurtains', 'Look at the curtains', 'Old curtains, grey with dust. Afternoon light leaks through the gaps.'),
		poi('ch1_poiFurniture', 'vacantHouse.poiFurniture', 'Look at the furniture', 'Furniture under sheets. Somebody meant to come back for it.'),
		background([goTo('vacantHouse.nextDoor', 1.6, { marker: false, route: false, objective: 'explore' })]),
		waitUntil((x) =>
		{
			const f = x.flags;
			const n = (f.ch1_poiPhoto ? 1 : 0) + (f.ch1_poiCurtains ? 1 : 0) + (f.ch1_poiFurniture ? 1 : 0);
			x.story.addObjective('inspect', 'Inspect three environmental points of interest. (' + n + '/3)');
			return n >= 3;
		}),
		completeObjective('inspect'),
		completeObjective('explore'),

		// ---------------------------------------------------------------- Ethan calls from the next room
		caption('Ethan calls you from the next room.', 2.5),
		goTo('vacantHouse.adrianNext', 1.4, { label: 'Ethan', objective: 'rejoin', route: false }),
		letterbox(true),
		actorPlace('ethan', 'vacantHouse.ethanNext'),
		camShot({ from: 'vacantHouse.camNext', lookAt: 'vacantHouse.belongings', duration: 2.2, height: 1.5, lookHeight: 0.6, blend: 0.6 }),
		// They move into the next room. Ethan notices an old firearm among abandoned belongings.
		caption('Ethan notices an old firearm among abandoned belongings.', 2.5),
		camShot({ from: 'vacantHouse.camNext', lookAt: 'actor:ethan', duration: 0, height: 1.5 }),
		say('adrian', "Don't touch that."),
		say('ethan', 'I was just looking.'),
		say('adrian', 'Leave it alone. We should go.'),
		say('ethan', "Relax. I didn't even\u2014", { auto: 1.6 }),

		// An accidental discharge. The sound cuts through the house. The image briefly drops to near silence.
		sfx('discharge'),
		fadeOut(0.06),
		silence(true, 0.06),
		actorShow('ethan', false),                         // Ethan falls out of frame: never shown
		camShot({ from: 'vacantHouse.camAdrian', lookAt: 'player', duration: 0, height: 1.55, lookHeight: 1.45 }),
		wait(1.4),
		fadeIn(1.2),
		caption('Adrian freezes.', 2),
		say('adrian', 'Ethan?'),
		caption('No response.', 2),
		say('adrian', 'Ethan. Hey. Come on.'),
		caption('Adrian takes a step, then stops. His breathing becomes audible.', 3),
		say('adrian', 'No. No, no, no.'),

		// The only interaction: call for help. The phone keeps vibrating until the player calls.
		objective('call', 'Call emergency services.'),
		phoneCall('dispatcher', [
			['dispatcher', "Emergency services. What's the address of your emergency?"],
			['adrian', "I\u2014there's been an accident."],
			['dispatcher', 'I need you to tell me where you are.'],
			['adrian', "I don't know the number. It's the old house on\u2014"],
			['dispatcher', 'Stay on the line. Help is being sent.'],
		], { dial: '911', buttonLabel: 'Call 911', objective: 'call' }),
		setFlag('ch1_calledHelp', true),
		caption('Adrian looks toward Ethan.', 2.2),
		say('adrian', 'Please hurry.'),
		fadeOut(2.5),
		silence(false),
		wait(1),
		completeMission(),
	],
});
