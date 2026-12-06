/*
 * Chapter 2 / Mission 06: A TOWN IN MOURNING   (screenplay "No Turning Back", section 4, chapter 2)
 * Locations: Westbrook (First Avenue, Oak Street) and the memorial park (Central Park).
 * Characters: Adrian (17, the player), his mother, two students, a classmate, Ethan's family.
 *
 * Flow: the player walks through town with his mother. Two students on Oak Street notice him (lines spoken while
 * the player keeps walking; the game avoids turning the tragedy into spectacle: no crowd, no camera on them).
 * At the memorial a classmate talks about Ethan's car. Ethan's parents stand apart at the memorial and say
 * nothing. Then the player can place a small handwritten note at the memorial (or keep it).
 *
 * Saved: flags.ch2_memorialNote = 'left' | 'kept'.
 * Meter: publicConsequence +2 when he leaves the note (a quiet, dignified gesture; screenplay section 6).
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, walkSay, caption, choice, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, actorFollowPlayer, actorFace, actorPlace, spawnProp,
	goTo, wait, setTimeOfDay, teleportPlayer, setFlag, meter, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch02_m06_a_town_in_mourning',
	file: 'ch02/m06_a_town_in_mourning',
	title: 'A Town in Mourning',
	chapter: 2,
	order: 6,
	chapterTitle: 'Consequences',
	location: 'Westbrook and memorial park',
	cast: ['mother', 'student1', 'student2', 'classmate', 'ethansMother', 'ethansFather'],
	youngAdrian: true,
	startAt: 'memorialPark.walkStart',
	marker: 'memorialPark.walkStart',   // [U] start marker (free roam: walk in, press E)
	objectives: [
		{ id: 'walk', text: 'Walk through town.' },
		{ id: 'memorial', text: 'Go to the memorial in the park.' },
		{ id: 'note', text: 'Leave a note at the memorial.', optional: true },
	],
	steps: (c) => [
		setTimeOfDay(16),
		fadeOut(0),
		spawnActor('mother', { at: 'memorialPark.walkStart', dx: -1.2, dz: -1 }),
		actorFollowPlayer('mother'),
		spawnActor('student1', 'memorialPark.student1', { blip: false }),
		spawnActor('student2', 'memorialPark.student2', { blip: false }),
		fadeIn(1.4),

		// ---------------------------------------------------------------- the walk through town
		// Ambient lines only: the player keeps control, the camera stays on Adrian.
		goTo('memorialPark.students', 7, { label: 'Oak Street' }),
		actorFace('student1', 'player'),
		walkSay('student1', "That's him, right?"),
		walkSay('student2', "Don't stare."),
		actorFace('student2', 'actor:student1'),
		walkSay('student1', "I wasn't."),
		completeObjective('walk'),

		// ---------------------------------------------------------------- the memorial
		spawnProp('memorial', 'memorialPhoto', 'memorialPark.photo'),
		spawnProp('flowers', 'flowers', { at: 'memorialPark.photo', dx: 0.6, dz: 0.4 }),
		spawnProp('flowers2', 'flowers', { at: 'memorialPark.photo', dx: -0.5, dz: 0.5 }),
		spawnProp('flowers3', 'flowers', { at: 'memorialPark.photo', dx: 0.2, dz: -0.6 }),
		spawnActor('classmate', 'memorialPark.classmate', { blip: false }),
		spawnActor('ethansMother', { at: 'memorialPark.photo', dx: -2.6, dz: -4.2 }, { face: 'memorialPark.photo', blip: false }),
		spawnActor('ethansFather', { at: 'memorialPark.photo', dx: -3.4, dz: -3.6 }, { face: 'memorialPark.photo', blip: false }),
		goTo('memorialPark.stand', 2.5, { label: 'Memorial', objective: 'memorial' }),
		actorFollowPlayer('mother', false),
		actorPlace('mother', 'memorialPark.mother'),
		actorFace('classmate', 'player'),
		letterbox(true),
		camShot({ from: 'memorialPark.camPhoto', lookAt: 'actor:classmate', duration: 0, blend: 1 }),
		say('classmate', 'He was always talking about that stupid car.'),
		say('adrian', 'Yeah.'),
		say('classmate', 'He showed me pictures every day.'),
		say('adrian', 'He showed everybody.'),
		say('classmate', "He really thought he'd get one."),
		say('adrian', 'I know.'),
		camShot({ from: 'memorialPark.camPhoto', lookAt: 'memorialPark.photo', duration: 0, lookHeight: 0.8, blend: 1 }),

		// ---------------------------------------------------------------- the note (optional)
		choice([
			{ label: 'Place your note at the memorial', value: 'left', then: [
				camShot({ from: 'memorialPark.camNote', lookAt: 'memorialPark.note', duration: 0, lookHeight: 0.6, blend: 0.8 }),
				spawnProp('note', 'handwrittenNote', 'memorialPark.photo'),
				caption('Adrian sets a small folded note beside the photograph.', 3),
				meter('publicConsequence', 2),
				completeObjective('note'),
			] },
			{ label: 'Keep it in your pocket', value: 'kept', then: [
				caption('Adrian keeps the note in his pocket.', 2.5),
			] },
		], { prompt: 'The note in your pocket', flag: 'ch2_memorialNote' }),
		sfx('wind'),
		camShot({ from: 'memorialPark.camTrees', lookAt: 'memorialPark.photo', duration: 4, height: 0, lookHeight: 0.8, blend: 1.2 }),
		fadeOut(2),
		camRelease(0),
		letterbox(false),
		wait(0.4),
		completeMission(),
	],
});
