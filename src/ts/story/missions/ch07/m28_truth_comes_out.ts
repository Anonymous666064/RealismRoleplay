/*
 * Chapter 7 / Mission 28: THE TRUTH COMES OUT   (screenplay "No Turning Back", section 4)
 * Location: Lucia's apartment (set 'luciaFlat'; the street outside her building is 'luciaApartment').
 * Characters: Adrian (the player), Lucia.
 *
 * "[The apartment is quiet. Lucia has found evidence that Adrian has been meeting with investigators.]" The
 * evidence on her table is the second phone (Mission 25). Every spoken line is the screenplay's, word for word;
 * "[Adrian tells her about Ethan, the conviction, and his time in prison.]" stays a stage direction, as written.
 * No choice: this is the reveal, and Lucia's agency is hers (she opens the door, he leaves).
 * Saved: flags.luciaKnows = true (later chapters: Lucia knows about the cooperation and about Ethan),
 *        flags.ch7_complete = true.
 * Meters: luciaTrust -10 at the reveal, +4 for telling her everything after (net -6): she knows the truth now,
 * which she wanted, but he kept it from her.
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx, silence,
	spawnActor, actorWalkTo, actorFace, actorPlace, spawnProp,
	goTo, interact, wait, setTimeOfDay, teleportPlayer, setFlag, meter, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch07_m28_truth_comes_out',
	file: 'ch07/m28_truth_comes_out',
	title: 'The Truth Comes Out',
	chapter: 7,
	order: 28,
	chapterTitle: 'The Secret',
	location: "Lucia's apartment",
	cast: ['lucia'],
	sets: ['luciaFlat'],
	startAt: 'luciaApartment.street',
	marker: 'luciaApartment.door',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'luciaApartment.street',
	objectives: [
		{ id: 'door', text: "Go to Lucia's apartment." },
		{ id: 'inside', text: 'Go in.' },
		{ id: 'leave', text: 'Leave.' },
	],
	steps: (c) => [
		setTimeOfDay(22.0),
		spawnActor('lucia', 'luciaFlat.lucia'),
		spawnProp('evidence', 'phone', 'luciaFlat.evidence'),
		fadeOut(0),
		fadeIn(1.4),
		interact('luciaApartment.doorstep', 'Knock', { radius: 1.8, objective: 'door', label: "Lucia's door" }),
		sfx('knock3'),
		wait(1.2),
		fadeOut(0.6),
		sfx('door'),
		teleportPlayer('luciaFlat.entry'),
		actorFace('lucia', 'player'),
		silence(true, 0.12),
		letterbox(true),
		camShot({ from: 'luciaFlat.camRoom', lookAt: 'luciaFlat.evidence', duration: 0, lookHeight: 0 }),
		fadeIn(1.2),
		// [The apartment is quiet. Lucia has found evidence that Adrian has been meeting with investigators.]
		caption('[The apartment is quiet.]', 2.5),
		caption('On the table: the second phone. Lucia found it.', 3),
		camRelease(0.6),
		letterbox(false),
		goTo('luciaFlat.adrian', 0.9, { label: 'Lucia', objective: 'inside', route: false }),
		actorFace('lucia', 'player'),
		letterbox(true),
		camShot({ from: 'luciaFlat.camLucia', lookAt: 'actor:lucia', duration: 0, blend: 0.6, lookHeight: 1.5 }),
		say('lucia', 'How long?'),
		camShot({ from: 'luciaFlat.camAdrian', lookAt: 'player', duration: 0, lookHeight: 1.6 }),
		say('adrian', 'Lucia\u2014'),
		camShot({ from: 'luciaFlat.camLucia', lookAt: 'actor:lucia', duration: 0, lookHeight: 1.5 }),
		say('lucia', "Don't say my name like that. How long?"),
		camShot({ from: 'luciaFlat.camAdrian', lookAt: 'player', duration: 0, lookHeight: 1.6 }),
		say('adrian', 'Since before I met you.'),
		camShot({ from: 'luciaFlat.camLucia', lookAt: 'actor:lucia', duration: 0, lookHeight: 1.5 }),
		say('lucia', 'You were working with the police?'),
		camShot({ from: 'luciaFlat.camAdrian', lookAt: 'player', duration: 0, lookHeight: 1.6 }),
		say('adrian', 'Federal investigators. I was helping them build a case against Riaz.'),
		meter('luciaTrust', -10),
		setFlag('luciaKnows', true),
		camShot({ from: 'luciaFlat.camLucia', lookAt: 'actor:lucia', duration: 0, lookHeight: 1.5 }),
		say('lucia', 'And every time you left? Every phone call? Every time you told me you were tired?'),
		say('adrian', 'I was trying to keep you safe.'),
		say('lucia', 'You were trying to keep me uninformed.'),
		camShot({ from: 'luciaFlat.camAdrian', lookAt: 'player', duration: 0, lookHeight: 1.6 }),
		say('adrian', "I didn't know how to tell you."),
		camShot({ from: 'luciaFlat.camLucia', lookAt: 'actor:lucia', duration: 0, lookHeight: 1.5 }),
		say('lucia', 'You promised me honesty.'),
		say('adrian', 'I know.'),
		say('lucia', 'Did you ever love me, or was I useful?'),
		camShot({ from: 'luciaFlat.camAdrian', lookAt: 'player', duration: 0, lookHeight: 1.6 }),
		say('adrian', "I loved you before I knew what to do with it. I love you now. I don't expect you to believe that just because I said it."),
		camShot({ from: 'luciaFlat.camLucia', lookAt: 'actor:lucia', duration: 0, lookHeight: 1.5 }),
		say('lucia', "What else haven't you told me?"),
		// [Adrian tells her about Ethan, the conviction, and his time in prison.]
		camShot({ from: 'luciaFlat.camRoom', lookAt: 'actor:lucia', duration: 0, lookHeight: 1.2 }),
		caption('[Adrian tells her about Ethan, the conviction, and his time in prison.]', 5),
		meter('luciaTrust', 4),
		camShot({ from: 'luciaFlat.camLucia', lookAt: 'actor:lucia', duration: 0, lookHeight: 1.5 }),
		say('lucia', 'You let me believe you just moved here to start over.'),
		say('adrian', 'I wanted that to be true.'),
		say('lucia', "It can be true someday. But you don't get to skip what happened."),
		say('adrian', 'I know.'),
		say('lucia', 'I need time.'),
		say('adrian', "I'll give you time."),
		say('lucia', "And if I decide I can't do this?"),
		camShot({ from: 'luciaFlat.camAdrian', lookAt: 'player', duration: 0, lookHeight: 1.6 }),
		say('adrian', "I won't stop you."),
		// [Lucia opens the door. Adrian leaves.]
		actorWalkTo('lucia', 'luciaFlat.luciaDoor'),
		actorFace('lucia', 'luciaFlat.hallway'),
		camShot({ from: 'luciaFlat.camDoor', lookAt: 'actor:lucia', duration: 0, lookHeight: 1.4 }),
		caption('[Lucia opens the door.]', 2.5),
		sfx('door'),
		camRelease(0.6),
		letterbox(false),
		goTo('luciaFlat.hallway', 1.0, { label: 'Leave', objective: 'leave', route: false }),
		silence(false),
		setFlag('ch7_complete', true),
		fadeOut(2.5),
		wait(0.4),
		completeMission(),
	],
});
