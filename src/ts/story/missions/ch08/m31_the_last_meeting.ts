/*
 * Chapter 8 / Mission 31: THE LAST MEETING   (screenplay "No Turning Back", section 4, chapter 8)
 * Location: Private dining room (location 't_diningRoom': the restaurant near -139, 537, with the set
 * 't_diningRoom' built for it: a table for three, a sideboard, heavy curtains, one pendant light).
 * Characters: Adrian (the player), Riaz, Farah.
 *
 * Flow: arrive at the restaurant -> go in -> sit at Riaz's table -> the conversation (Farah pushes back, Adrian stays
 * silent, then answers) -> Riaz has his answer -> leave. Every spoken line is the screenplay's text, word for word.
 * Meters (section 6): Adrian contradicts Riaz and Riaz reads it as a choice already made: riazConfidence -10.
 * Saved: flags.ch8_riazKnows = true (Riaz is waiting for him at the motel in M33).
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, despawn, actorFace, goTo, interact, wait, setTimeOfDay, teleportPlayer, playerVisible,
	setFlag, meter, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch08_m31_the_last_meeting',
	file: 'ch08/m31_the_last_meeting',
	title: 'The Last Meeting',
	chapter: 8,
	order: 31,
	chapterTitle: 'Collapse',
	location: 'Private dining room',
	cast: ['riaz', 'farah'],
	sets: ['t_diningRoom'],
	startAt: 't_diningRoom.street',
	marker: 't_diningRoom.street',   // [U] start marker (free roam: walk in, press E)
	returnTo: 't_diningRoom.door',
	objectives: [
		{ id: 'arrive', text: 'Go to the restaurant. Riaz is waiting.' },
		{ id: 'sit', text: 'Sit down at the table.' },
		{ id: 'talk', text: 'Hear Riaz out.' },
		{ id: 'leave', text: 'Leave.' },
	],
	steps: (c) => [
		setTimeOfDay(20),
		fadeIn(1),
		goTo('t_diningRoom.door', 2.2, { label: 'Restaurant', objective: 'arrive' }),
		interact('t_diningRoom.door', 'Go in', { radius: 2.6, marker: false }),
		fadeOut(0.6),
		sfx('door'),
		spawnActor('riaz', 't_diningRoom.riazChair', { anim: 'sit', blip: false }),
		spawnActor('farah', 't_diningRoom.farahChair', { anim: 'sit', blip: false }),
		teleportPlayer('t_diningRoom.entry'),
		fadeIn(0.8),
		caption('A private room. One table, three chairs. Riaz is already seated; Farah sits at the side.', 3.5),

		interact('t_diningRoom.adrianChair', 'Sit down', { radius: 1.6, label: 'Chair', objective: 'sit' }),
		fadeOut(0.3),
		playerVisible(false),
		spawnActor('adrian', 't_diningRoom.adrianChair', { anim: 'sit', blip: false }),
		letterbox(true),
		camShot({ from: 't_diningRoom.camRiaz', lookAt: 'actor:riaz', duration: 0, lookHeight: 1.1 }),
		fadeIn(0.5),

		// ---------------------------------------------------------------- the conversation
		say('riaz', 'You look tired.'),
		say('adrian', 'I am.'),
		say('riaz', 'You have been distant.'),
		say('adrian', 'Things have changed.'),
		say('riaz', 'Things always change. People reveal whether they can change with them.'),
		camShot({ from: 't_diningRoom.camFarah', lookAt: 'actor:farah', duration: 0, lookHeight: 1.1 }),
		say('farah', 'Riaz, let him go.'),
		say('riaz', 'This is a conversation.'),
		say('farah', "No. It's a test. You keep testing people until they fail."),
		say('riaz', 'And you keep pretending you are not part of this family.'),
		say('farah', "I am part of the family. That's why I know what we've become."),
		// [Adrian remains silent.]
		camShot({ from: 't_diningRoom.camTable', lookAt: 'actor:adrian', duration: 0, lookHeight: 1.1 }),
		caption('Adrian remains silent.', 3),
		camShot({ from: 't_diningRoom.camRiaz', lookAt: 'actor:riaz', duration: 0, lookHeight: 1.1 }),
		say('riaz', 'Tell me, Adrian. If you had to choose between the people who gave you a place and the people who gave you a promise, which would you choose?'),
		camShot({ from: 't_diningRoom.camTable', lookAt: 'actor:adrian', duration: 0, lookHeight: 1.1 }),
		say('adrian', "I shouldn't have to choose between being useful and being human."),
		// [Riaz studies him.]
		camShot({ from: 't_diningRoom.camRiaz', lookAt: 'actor:riaz', duration: 2.5, lookHeight: 1.1 }),
		caption('Riaz studies him.', 2.5),
		say('riaz', 'That sounds like something a man says when he has already chosen.'),
		completeObjective('talk'),
		meter('riazConfidence', -10),
		setFlag('ch8_riazKnows', true),
		wait(0.8),

		// ---------------------------------------------------------------- leave
		fadeOut(0.6),
		despawn('adrian'),
		playerVisible(true),
		teleportPlayer('t_diningRoom.entry'),
		camRelease(0),
		letterbox(false),
		actorFace('riaz', 'player'),
		fadeIn(0.6),
		interact('t_diningRoom.entry', 'Leave', { radius: 1.6, label: 'Door' }),
		fadeOut(0.8),
		sfx('door'),
		teleportPlayer('t_diningRoom.door'),
		completeObjective('leave'),
		wait(0.4),
		completeMission(),
	],
});
