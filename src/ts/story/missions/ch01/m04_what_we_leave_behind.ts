/*
 * Chapter 1 / Mission 04: WHAT WE LEAVE BEHIND   (screenplay "No Turning Back", section 4)
 * Locations: the Cole family home (exterior, a house on Willow Lane 1) and the memorial park (Central Park).
 * Characters: Adrian (17, the player), Ethan's mother, Ethan's father, Adrian's mother.
 *
 * The player walks up to the Coles' door with his mother; then, at the memorial park, can interact with a small
 * photograph of Ethan. Spoken lines are the screenplay's, word for word. Ends with [CHAPTER 1 COMPLETE.]
 * (the chapter card is shown by StoryMode once every chapter 1 mission is done).
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, actorFollowPlayer, actorFace, actorPlace, spawnProp,
	goTo, interact, wait, setTimeOfDay, teleportPlayer, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch01_m04_what_we_leave_behind',
	file: 'ch01/m04_what_we_leave_behind',
	title: 'What We Leave Behind',
	chapter: 1,
	order: 4,
	chapterTitle: 'The Accident',
	location: 'Cole family home, exterior; memorial park',
	cast: ['ethansMother', 'ethansFather', 'mother'],
	youngAdrian: true,
	startAt: 'coleHome.street',
	marker: 'coleHome.street',   // [U] start marker (free roam: walk in, press E)
	objectives: [
		{ id: 'cole', text: "Go to the Cole family's door with your mother." },
		{ id: 'park', text: 'Go to the memorial park.' },
		{ id: 'photo', text: "Visit Ethan's photograph." },
	],
	steps: (c) => [
		setTimeOfDay(15.5),
		spawnActor('mother', { at: 'coleHome.street', dx: -1.2 }),
		actorFollowPlayer('mother'),
		spawnActor('ethansMother', 'coleHome.ethansMother', { blip: false }),
		spawnActor('ethansFather', 'coleHome.ethansFather', { blip: false }),
		fadeOut(0),
		fadeIn(1.4),
		// The player controls Adrian arriving with his mother at the Cole family home.
		goTo('coleHome.adrian', 1.6, { label: 'The Cole family home', objective: 'cole' }),
		actorFollowPlayer('mother', false),
		actorPlace('mother', 'coleHome.mother'),
		actorFace('ethansMother', 'player'),
		actorFace('ethansFather', 'player'),
		letterbox(true),
		camShot({ from: 'coleHome.camPorch', lookAt: 'actor:ethansMother', duration: 0, blend: 0.8 }),
		// No one speaks for several seconds.
		wait(4),
		say('ethansMother', "I keep thinking he'll come through that door."),
		say('adrian', "I'm sorry."),
		say('ethansMother', 'I know you were his friend.'),
		say('adrian', 'He was my best friend.'),
		say('ethansMother', 'Then you know what he wanted. He wanted to leave here. He wanted to do something with his life.'),
		caption('She struggles to continue.', 2.5),
		say('ethansMother', "I don't know what I'm supposed to do with all the things he left behind."),
		say('adrian', "I don't know either."),
		camShot({ from: 'coleHome.camPorch', lookAt: 'actor:ethansFather', duration: 0 }),
		say('ethansFather', 'We need time.'),
		say('adrian', 'I understand.'),
		say('ethansFather', "I don't think you do. But I can't talk about this today."),
		caption('Adrian nods.', 2),
		camShot({ from: 'coleHome.camWide', lookAt: 'coleHome.door', duration: 3, height: 1.2, lookHeight: 1.2 }),
		fadeOut(1.4),
		camRelease(0),
		letterbox(false),

		// ---------------------------------------------------------------- the memorial park
		setTimeOfDay(17.4),
		spawnProp('memorial', 'memorialPhoto', 'memorialPark.photo'),
		spawnProp('flowers', 'flowers', { at: 'memorialPark.photo', dx: 0.6, dz: 0.4 }),
		teleportPlayer('memorialPark.entrance'),
		actorPlace('mother', { at: 'memorialPark.entrance', dx: -1.2, dz: 1 }),
		actorFollowPlayer('mother'),
		completeObjective('cole'),
		fadeIn(1.4),
		goTo('memorialPark.stand', 3, { label: 'Memorial', objective: 'park' }),
		actorFollowPlayer('mother', false),
		actorPlace('mother', 'memorialPark.mother'),
		interact('memorialPark.photo', "Look at Ethan's photograph", { radius: 2.4, objective: 'photo', marker: false }),
		letterbox(true),
		camShot({ from: 'memorialPark.camPhoto', lookAt: 'memorialPark.photo', duration: 0, lookHeight: 0.8, blend: 1 }),
		wait(1.5),
		say('adrian', "I should've called for help sooner. I should've listened. I don't know how to make this right."),
		// No response. Wind moves through the trees.
		sfx('wind'),
		camShot({ from: 'memorialPark.camTrees', to: { at: 'memorialPark.camTrees', dy: 3 }, lookAt: 'memorialPark.photo', duration: 6, height: 0, lookHeight: 0.8 }),
		caption('No response. Wind moves through the trees.', 4),
		fadeOut(2.5),
		wait(0.6),
		completeMission(),
	],
});
