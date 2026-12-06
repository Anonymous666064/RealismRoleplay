/*
 * Chapter 2 / Mission 05: THE INTERVIEW   (screenplay "No Turning Back", section 4, chapter 2)
 * Location: County interview center (the police station on the map; the room is the 'interviewRoom' set).
 * Characters: Adrian (17, the player), his attorney, Detective Elena Park, Officer Daniels.
 *
 * Flow: arrive at the interview center with the attorney -> the interview room (a clock ticks, a paper cup of
 * water sits untouched) -> Park's questions. The player picks one of three truthful response styles (brief,
 * emotional, detailed); as the screenplay says, all three converge on the same established facts, so the style
 * only changes the stage direction before Adrian's answer. Spoken lines are the screenplay's, word for word.
 *
 * Saved: flags.ch2_interviewStyle = 'brief' | 'emotional' | 'detailed', flags.ch2_admittedRunning = true.
 * Meter: federalCooperation +3 when Adrian admits that he ran (Park: "the first honest thing you've said").
 */

import { Mission, Step } from '../../StoryTypes';
import {
	defineMission, say, caption, choice, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx, titleCard,
	spawnActor, actorFollowPlayer, actorFace, actorAnim, actorPlace, spawnProp, playerVisible, background,
	goTo, interact, wait, setTimeOfDay, teleportPlayer, setFlag, meter, completeObjective, completeMission,
} from '../../StoryScript';

/** The wall clock: a few ticks in the background while the room is quiet. */
function clockTicks(n: number): Step[]
{
	const out: Step[] = [];
	for (let i = 0; i < n; i++) { out.push(sfx('click')); out.push(wait(1)); }
	return out;
}

export const MISSION: Mission = defineMission({
	id: 'ch02_m05_the_interview',
	file: 'ch02/m05_the_interview',
	title: 'The Interview',
	chapter: 2,
	order: 5,
	chapterTitle: 'Consequences',
	location: 'County interview center',
	cast: ['attorney', 'park', 'officerDaniels'],
	youngAdrian: true,
	sets: ['interviewRoom'],
	startAt: { at: 'countyInterview.door', dz: -6 },
	marker: 'countyInterview.door',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'countyInterview.door',
	objectives: [
		{ id: 'arrive', text: 'Go into the county interview center with your attorney.' },
		{ id: 'sit', text: 'Sit down beside your attorney.' },
		{ id: 'tell', text: 'Tell Detective Park what happened.' },
		{ id: 'questions', text: "Answer Detective Park's questions." },
	],
	steps: (c) => [
		setTimeOfDay(10),
		letterbox(true),
		fadeOut(0),
		titleCard('CHAPTER 2', 'Consequences', 3),
		fadeIn(1.4),
		letterbox(false),

		// ---------------------------------------------------------------- outside: in with the attorney
		spawnActor('attorney', { at: 'countyInterview.door', dz: -7, dx: 1.2 }),
		actorFollowPlayer('attorney'),
		interact('countyInterview.door', 'Go inside', { radius: 3, objective: 'arrive', label: 'County interview center' }),
		fadeOut(0.6),
		sfx('door'),
		actorFollowPlayer('attorney', false),

		// ---------------------------------------------------------------- INTERVIEW ROOM. A clock ticks. A paper cup of water sits untouched.
		spawnProp('cup', 'paperCup', 'countyInterview.cup'),
		spawnProp('door', 'doorLeaf', 'countyInterview.doorLeaf'),
		spawnActor('park', 'countyInterview.chairDetective', { anim: 'sit', blip: false }),
		spawnActor('officerDaniels', 'countyInterview.officerDoor', { blip: false }),
		actorPlace('attorney', { at: 'countyInterview.chairCounsel', dz: 0.6 }),
		teleportPlayer('countyInterview.adrianIn'),
		fadeIn(0.8),
		background(clockTicks(8)),
		interact('countyInterview.chairSuspect', 'Sit down', { radius: 1.4, objective: 'sit', label: 'Your chair' }),
		fadeOut(0.35),
		playerVisible(false),
		spawnActor('adrian', 'countyInterview.chairSuspect', { anim: 'sit', blip: false }),
		actorPlace('attorney', 'countyInterview.chairCounsel'),
		actorAnim('attorney', 'sit'),
		letterbox(true),
		camShot({ from: 'countyInterview.camClock', lookAt: 'countyInterview.cup', duration: 0, lookHeight: 0.8 }),
		fadeIn(0.6),
		caption('A clock ticks. A paper cup of water sits untouched.', 3),
		camShot({ from: 'countyInterview.camPark', lookAt: 'actor:park', duration: 0 }),

		say('park', "Adrian, I'm Detective Elena Park. I know this is difficult."),
		say('adrian', 'You keep saying that.'),
		say('park', 'Because it is.'),
		say('adrian', 'Is that supposed to make me feel better?'),
		say('park', "No. It's supposed to make sure you understand that we're going to ask questions carefully."),
		camShot({ from: 'countyInterview.camWide', lookAt: 'actor:attorney', duration: 0, lookHeight: 1.0 }),
		caption('His attorney sits beside him.', 2.2),
		say('attorney', "My client will answer questions after we've reviewed the relevant information."),
		say('park', "That's fine."),

		// The detective slides a photograph of the property across the table.
		camShot({ from: 'countyInterview.camAdrian', lookAt: 'countyInterview.tableMid', duration: 0, lookHeight: 0.8 }),
		spawnProp('photo', 'photoFrame', 'countyInterview.tableMid'),
		caption('The detective slides a photograph of the property across the table.', 3),
		camShot({ from: 'countyInterview.camPark', lookAt: 'actor:park', duration: 0 }),
		say('park', 'You were there with Ethan.'),
		say('adrian', 'Yes.'),
		say('park', 'Tell me what happened.'),

		// ---------------------------------------------------------------- three truthful response styles, one set of facts
		camShot({ from: 'countyInterview.camAdrian', lookAt: 'actor:adrian', duration: 0 }),
		choice([
			{ label: 'Keep it brief', value: 'brief', then: [caption('Adrian keeps it short. Just the facts, one after another.', 3)] },
			{ label: 'Say how it felt', value: 'emotional', then: [caption("Adrian's voice breaks. He has to stop twice before he gets through it.", 3.5)] },
			{ label: 'Go through it in detail', value: 'detailed', then: [caption('Adrian goes slowly, step by step, from the front door to the back room.', 3.5)] },
		], { prompt: 'How does Adrian tell it?', flag: 'ch2_interviewStyle', objective: 'tell' }),
		say('adrian', 'We went inside. We found the firearm. I told him to leave it alone. It went off. He fell. I panicked.'),
		camShot({ from: 'countyInterview.camPark', lookAt: 'actor:park', duration: 0 }),
		say('park', 'Did you understand it was loaded?'),
		say('adrian', 'No.'),
		say('park', 'Did you intend to hurt him?'),
		say('adrian', 'No. Never.'),
		say('park', 'What happened after the discharge?'),
		camShot({ from: 'countyInterview.camAdrian', lookAt: 'actor:adrian', duration: 0 }),
		caption('Adrian looks at the table.', 2.2),
		say('adrian', 'I ran.'),
		say('park', 'Why?'),
		say('adrian', 'I was scared.'),
		say('park', 'Of what?'),
		say('adrian', "Everything. His parents. My mom. The police. I don't know."),
		camShot({ from: 'countyInterview.camPark', lookAt: 'actor:park', duration: 0 }),
		say('park', 'Did you call for help?'),
		say('adrian', 'Eventually.'),
		say('park', 'Why not immediately?'),
		camShot({ from: 'countyInterview.camAdrian', lookAt: 'actor:adrian', duration: 0 }),
		say('adrian', "I don't have an answer that makes it okay."),
		camShot({ from: 'countyInterview.camWide', lookAt: 'actor:park', duration: 0, lookHeight: 1.0 }),
		caption('The detective closes the folder.', 2.2),
		say('park', "That's the first honest thing you've said about that part."),
		setFlag('ch2_admittedRunning', true),
		meter('federalCooperation', 3),
		completeObjective('questions'),
		wait(1.2),
		fadeOut(2),
		camRelease(0),
		letterbox(false),
		wait(0.5),
		completeMission(),
	],
});
