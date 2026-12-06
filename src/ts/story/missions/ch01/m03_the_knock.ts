/*
 * Chapter 1 / Mission 03: THE KNOCK   (screenplay "No Turning Back", section 4)
 * Location: Adrian's family home (the kitchen / hallway / porch set 'valeKitchen', built above the Vale house).
 * Characters: Adrian (17, the player), his mother, Officer Daniels, Officer Ruiz.
 *
 * Spoken lines are the screenplay's, word for word. The screenplay leaves the interview itself to gameplay
 * ("Choose whether Adrian answers, asks for counsel, or requests a break"); those three outcomes are written
 * as short stage directions (captions), so nobody is given words the screenplay doesn't have. As the
 * screenplay says, there is no false-confession or obstruction option, and none is rewarded.
 * Saved: flags.ch1_interview = 'answer' | 'counsel' (flags.ch1_tookBreak = true when a break was asked for).
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, choice, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, actorWalkTo, actorFace, actorAnim, actorPlace, playerVisible,
	completeObjective, interact, wait, setTimeOfDay, teleportPlayer, setFlag, meter, completeMission,
} from '../../StoryScript';
import { Step } from '../../StoryTypes';

/**
 * The interview choice. With withBreak, "Ask for a break" is offered too and leads back to the choice
 * between the other two. flags.ch1_interview ends as 'answer' or 'counsel'.
 */
function interviewChoice(withBreak: boolean): Step[]
{
	const options: any[] = [
		{
			label: 'Answer the officers', value: 'answer', then: [
				caption('Adrian answers. He tells them what happened at the house, from the start, and leaves nothing out.', 4.5),
				caption('His mother listens. Officer Daniels writes. Nobody interrupts.', 3.5),
				meter('federalCooperation', 5),   // section 6: truthful disclosure is remembered
			],
		},
		{
			label: 'Ask for counsel first', value: 'counsel', then: [
				caption('Adrian asks for a lawyer before he says anything more. His mother is already reaching for her phone.', 4.5),
				caption('Officer Daniels nods. The interview will continue with counsel present.', 3.5),
			],
		},
	];
	if (withBreak) options.push({
		label: 'Ask for a break', value: 'break', then: [
			setFlag('ch1_tookBreak', true),
			caption('The officers give Adrian a few minutes. His mother does not let go of his hand.', 4),
			wait(1),
			...interviewChoice(false),
		],
	});
	return [choice(options, { prompt: withBreak ? 'What does Adrian do?' : 'The officers wait for Adrian.', flag: 'ch1_interview', objective: 'decide' })];
}

export const MISSION: Mission = defineMission({
	id: 'ch01_m03_the_knock',
	file: 'ch01/m03_the_knock',
	title: 'The Knock',
	chapter: 1,
	order: 3,
	chapterTitle: 'The Accident',
	location: "Adrian's family home",
	cast: ['mother', 'officerDaniels', 'officerRuiz'],
	youngAdrian: true,
	sets: ['valeKitchen'],
	startAt: 'valeHome.kitchenStart',
	marker: 'valeHome.door',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'valeHome.door',
	objectives: [
		{ id: 'sit', text: 'Sit with your mother.' },
		{ id: 'interview', text: 'Speak with the officers through the interview sequence.' },
		{ id: 'decide', text: 'Choose whether Adrian answers, asks for counsel, or requests a break.' },
	],
	steps: (c) => [
		// ---------------------------------------------------------------- early morning, kitchen
		setTimeOfDay(6.8),
		fadeOut(0),
		spawnActor('mother', 'valeHome.motherCounter', { blip: false }),
		actorFace('mother', 'player'),
		letterbox(true),
		camShot({ from: 'valeHome.camKitchen', lookAt: 'actor:mother', duration: 0 }),
		fadeIn(1.6),
		say('mother', "You didn't sleep."),
		say('adrian', 'I did.'),
		say('mother', "You look like you haven't slept in a week."),
		say('adrian', "I'm fine."),
		say('mother', 'Adrian.'),
		say('adrian', 'What?'),
		say('mother', 'You can tell me if something happened.'),

		// Three knocks at the front door.
		sfx('knock3'),
		caption('Three knocks at the front door.', 2),
		say('mother', 'Stay here.'),
		actorWalkTo('mother', 'valeHome.frontDoorIn'),
		spawnActor('officerDaniels', 'valeHome.porch1', { blip: false }),
		spawnActor('officerRuiz', 'valeHome.porch2', { blip: false }),
		sfx('door'),
		camShot({ from: 'valeHome.camDoor', lookAt: 'actor:officerDaniels', duration: 0 }),
		caption('She opens the door. Two officers stand outside.', 2.5),
		say('officerDaniels', 'Good morning. Are you Mrs. Vale?'),
		say('mother', 'Yes.'),
		say('officerDaniels', "I'm Officer Daniels. This is Officer Ruiz. We're investigating an incident involving Ethan Cole. We need to speak with Adrian."),
		// Adrian appears in the hallway.
		teleportPlayer('valeHome.hallway'),
		camShot({ from: 'valeHome.camHall', lookAt: 'actor:mother', duration: 0 }),
		say('mother', "What's happened to Ethan?"),
		camShot({ from: 'valeHome.camDoor', lookAt: 'actor:officerRuiz', duration: 0 }),
		caption('Officer Ruiz lowers his eyes.', 2),
		say('officerRuiz', "I'm sorry. Ethan died yesterday."),
		say('mother', 'No. What?'),
		say('adrian', 'Mom\u2014'),
		say('mother', 'What do you mean, died?'),
		say('officerDaniels', 'There was a firearm discharge at a vacant property. Adrian was reportedly with him.'),
		say('mother', 'Adrian?'),
		actorFace('mother', 'player'),
		camShot({ from: 'valeHome.camHall', lookAt: 'actor:mother', duration: 0 }),
		say('mother', "Tell me what's going on."),
		say('adrian', 'I was there.'),
		say('officerDaniels', "We'd like to speak with you and your mother. We'll explain the process. You have the right to legal counsel."),
		say('mother', 'He needs a lawyer.'),
		say('officerDaniels', "That's entirely appropriate."),
		camRelease(0.8),
		letterbox(false),

		// ---------------------------------------------------------------- gameplay: the kitchen table
		actorWalkTo('mother', 'valeHome.motherTable', { wait: false }),
		actorWalkTo('officerDaniels', 'valeHome.officerChair1', { wait: false }),
		actorWalkTo('officerRuiz', 'valeHome.officerChair2', { wait: false }),
		interact('valeHome.adrianChair', 'Sit with your mother', { radius: 1.6, objective: 'sit', label: 'Your chair' }),
		fadeOut(0.4),
		playerVisible(false),
		spawnActor('adrian', 'valeHome.adrianChair', { anim: 'sit', blip: false }),
		actorPlace('mother', 'valeHome.motherTable'), actorAnim('mother', 'sit'),
		actorPlace('officerDaniels', 'valeHome.officerChair1'), actorAnim('officerDaniels', 'sit'),
		actorPlace('officerRuiz', 'valeHome.officerChair2'), actorAnim('officerRuiz', 'sit'),
		letterbox(true),
		camShot({ from: 'valeHome.camTable', lookAt: 'actor:officerDaniels', duration: 0, lookHeight: 1.1 }),
		fadeIn(0.6),
		caption('Officer Daniels explains the process: Adrian can answer, ask for counsel, or ask for a break at any time.', 4.5),
		completeObjective('interview'),
		...interviewChoice(true),
		fadeOut(2.2),
		wait(0.8),
		completeMission(),
	],
});
