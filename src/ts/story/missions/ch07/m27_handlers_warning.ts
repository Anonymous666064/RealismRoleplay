/*
 * Chapter 7 / Mission 27: THE HANDLER'S WARNING   (screenplay "No Turning Back", section 4)
 * Location: a quiet public parking structure (set 'parkingDeck', one level of a concrete deck at night; its
 * street entrance is the open lot east of the warehouses).
 * Characters: Adrian (the player), Marcus, Detective Park.
 *
 * Spoken lines are the screenplay's, word for word. The player takes the stairs up, finds Marcus and Park by
 * Marcus's car. No choice: what Adrian does about Lucia is Mission 28.
 * Saved: flags.ch7_warned = true. Meters: federalCooperation +2 (he showed up and told them about Sameer).
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx, silence,
	spawnActor, actorFace, goTo, interact, wait, setTimeOfDay, teleportPlayer, setFlag, meter, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch07_m27_handlers_warning',
	file: 'ch07/m27_handlers_warning',
	title: "The Handler's Warning",
	chapter: 7,
	order: 27,
	chapterTitle: 'The Secret',
	location: 'Quiet public parking structure',
	cast: ['marcus', 'park'],
	sets: ['parkingDeck'],
	startAt: 'parkingStructure.entrance',
	marker: 'parkingStructure.entrance',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'parkingStructure.entrance',
	objectives: [
		{ id: 'stairs', text: 'Take the stairs up to the third level.' },
		{ id: 'meet', text: "Meet Marcus and Detective Park by Marcus's car." },
	],
	steps: (c) => [
		setTimeOfDay(22.6),
		spawnActor('marcus', 'parkingStructure.marcus'),
		spawnActor('park', 'parkingStructure.park'),
		fadeOut(0),
		fadeIn(1.2),
		interact('parkingStructure.entrance', 'Take the stairs', { radius: 2.5, objective: 'stairs', label: 'Stairwell' }),
		fadeOut(0.5),
		sfx('door'),
		teleportPlayer('parkingStructure.stairs'),
		letterbox(true),
		camShot({ from: 'parkingStructure.camWide', lookAt: 'actor:marcus', duration: 0, lookHeight: 1.2 }),
		fadeIn(1.0),
		caption('The third level is nearly empty. Strip lights, concrete, the city beyond the parapet.', 3.5),
		camRelease(0.8),
		letterbox(false),
		goTo('parkingStructure.adrian', 1.4, { label: 'Marcus', objective: 'meet', route: false }),
		actorFace('marcus', 'player'),
		actorFace('park', 'player'),
		letterbox(true),
		silence(true, 0.3),
		camShot({ from: 'parkingStructure.camTalk', lookAt: 'actor:park', duration: 0, blend: 0.6 }),
		say('park', 'We have corroborating records. We have witnesses. We need the missing link between the family, the motel, and the officials.'),
		camShot({ from: 'parkingStructure.camMarcus', lookAt: 'player', duration: 0, lookHeight: 1.6 }),
		say('adrian', 'Sameer is looking at me.'),
		camShot({ from: 'parkingStructure.camTalk', lookAt: 'actor:marcus', duration: 0 }),
		say('marcus', 'Then we shorten the timeline.'),
		camShot({ from: 'parkingStructure.camMarcus', lookAt: 'player', duration: 0, lookHeight: 1.6 }),
		say('adrian', 'Lucia is involved.'),
		camShot({ from: 'parkingStructure.camTalk', lookAt: 'actor:park', duration: 0 }),
		say('park', 'Is she aware of your cooperation?'),
		say('adrian', 'No.'),
		say('park', 'That is a problem.'),
		say('adrian', 'I know.'),
		say('park', 'You need to tell her enough to make her own decisions.'),
		camShot({ from: 'parkingStructure.camMarcus', lookAt: 'player', duration: 0, lookHeight: 1.6 }),
		say('adrian', 'If I tell her, she could walk.'),
		camShot({ from: 'parkingStructure.camTalk', lookAt: 'actor:marcus', duration: 0 }),
		say('marcus', 'She has that right.'),
		say('adrian', "You don't understand."),
		camShot({ from: 'parkingStructure.camTalk', lookAt: 'actor:park', duration: 0 }),
		say('park', 'We understand more than you think. She is a person, Adrian. Not a piece of your cover.'),
		meter('federalCooperation', 2),
		setFlag('ch7_warned', true),
		camShot({ from: 'parkingStructure.camWide', lookAt: 'player', duration: 4, lookHeight: 1.2 }),
		silence(false),
		fadeOut(2),
		wait(0.4),
		completeMission(),
	],
});
