/*
 * Chapter 9 / Mission 35: STATEMENTS   (screenplay "No Turning Back", section 4, chapter 9)
 * Location: Federal interview facility (location 't_statementRoom': a conference room built above the tower).
 * Characters: Adrian (the player), Lucia, Marcus, Detective Park, attorneys (Adrian's and Lucia's).
 *
 * Flow: sit down at the table -> the briefing (screenplay dialogue) -> three statement sessions, each with a choice
 * (section 6, FEDERAL COOPERATION: prompt disclosure, corrected mistakes, no exaggeration) -> a montage of time
 * passing and legal review ("not a magical overnight resolution") -> the ending is decided (endings.ts).
 * Every spoken line is the screenplay's text, word for word; the sessions are stage directions (captions).
 * Meters: federalCooperation per session (see each choice).
 * Saved: flags.ch9_statement1/2/3, flags.ending ('full' | 'strained' | 'independent' | 'failed').
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, choice, titleCard, camShot, camRelease, letterbox, fadeOut, fadeIn,
	spawnActor, despawn, interact, wait, setTimeOfDay, playerVisible, run,
	meter, completeObjective, completeMission,
} from '../../StoryScript';
import { finalEnding } from '../ch08/endings';

export const MISSION: Mission = defineMission({
	id: 'ch09_m35_statements',
	file: 'ch09/m35_statements',
	title: 'Statements',
	chapter: 9,
	order: 35,
	chapterTitle: 'The Last Night',
	location: 'Federal interview facility',
	cast: ['lucia', 'marcus', 'park', 'fedDefense', 'luciaCounsel'],
	sets: ['t_statementRoom'],
	startAt: 't_statementRoom.t_entry',
	marker: 'federalInterview',   // [U] the federal interview facility (the statement room is an interior set)
	returnTo: 'federalInterview',
	objectives: [
		{ id: 'sit', text: 'Sit down with your attorney.' },
		{ id: 'brief', text: 'Hear what happens next.' },
		{ id: 'sessions', text: 'Complete the statement sessions. (0/3)' },
	],
	steps: (c) => [
		setTimeOfDay(10),
		fadeOut(0),
		spawnActor('lucia', 't_statementRoom.t_luciaChair', { anim: 'sit', blip: false }),
		spawnActor('fedDefense', 't_statementRoom.t_counselAdrian', { anim: 'sit', blip: false }),
		spawnActor('luciaCounsel', 't_statementRoom.t_counselLucia', { anim: 'sit', blip: false }),
		spawnActor('marcus', 't_statementRoom.t_marcus', { anim: 'sit', blip: false }),
		spawnActor('park', 't_statementRoom.t_park', { anim: 'sit', blip: false }),
		fadeIn(1),
		caption('A conference room. A recorder on the table, a stack of blank statement forms, a calendar on the wall.', 3.5),
		interact('t_statementRoom.t_adrianChair', 'Sit down', { radius: 1.6, label: 'Chair', objective: 'sit' }),
		fadeOut(0.3),
		playerVisible(false),
		spawnActor('adrian', 't_statementRoom.t_adrianChair', { anim: 'sit', blip: false }),
		letterbox(true),
		camShot({ from: 't_statementRoom.t_camPark', lookAt: 'actor:park', duration: 0, lookHeight: 1.1 }),
		fadeIn(0.5),

		// ---------------------------------------------------------------- the briefing
		say('park', 'We need complete statements. No omissions. No guessing.'),
		camShot({ from: 't_statementRoom.t_camTable', lookAt: 'actor:lucia', duration: 0, lookHeight: 1.1 }),
		say('lucia', 'And if we remember something later?'),
		camShot({ from: 't_statementRoom.t_camPark', lookAt: 'actor:park', duration: 0, lookHeight: 1.1 }),
		say('park', 'You tell your attorney and the investigators. We document it.'),
		camShot({ from: 't_statementRoom.t_camTable', lookAt: 'actor:adrian', duration: 0, lookHeight: 1.1 }),
		say('adrian', 'What happens to us?'),
		camShot({ from: 't_statementRoom.t_camPark', lookAt: 'actor:marcus', duration: 0, lookHeight: 1.1 }),
		say('marcus', "The cooperation agreement is not a pardon. Prosecutors will review the evidence, your conduct, and the assistance you've provided. The court will make the final decision."),
		camShot({ from: 't_statementRoom.t_camTable', lookAt: 'actor:lucia', duration: 0, lookHeight: 1.1 }),
		say('lucia', 'So we could still go to prison.'),
		camShot({ from: 't_statementRoom.t_camPark', lookAt: 'actor:marcus', duration: 0, lookHeight: 1.1 }),
		say('marcus', 'Yes.'),
		camShot({ from: 't_statementRoom.t_camTable', lookAt: 'actor:adrian', duration: 0, lookHeight: 1.1 }),
		say('adrian', "But Riaz's organization is finished?"),
		camShot({ from: 't_statementRoom.t_camPark', lookAt: 'actor:park', duration: 0, lookHeight: 1.1 }),
		say('park', 'The investigation is continuing. The arrests are a major step, not the end of every case.'),
		camShot({ from: 't_statementRoom.t_camTable', lookAt: 'actor:lucia', duration: 0, lookHeight: 1.1 }),
		say('lucia', "At least that's an honest answer."),
		completeObjective('brief'),

		// ---------------------------------------------------------------- session 1
		camShot({ from: 't_statementRoom.t_camWide', lookAt: 't_statementRoom.t_adrianChair', duration: 0, blend: 0.8, lookHeight: 0.9 }),
		titleCard('SESSION 1', 'The recorder is running', 2.5),
		choice([
			{
				label: 'Give a complete statement, in order', value: 'complete', then: [
					caption('Adrian starts at the beginning and does not skip the parts that make him look worse.', 4),
					meter('federalCooperation', 5),
				],
			},
			{
				label: 'Give the parts you can prove', value: 'partial', then: [
					caption('Adrian sticks to what can be checked. Park asks twice about the gaps; he says he does not remember.', 4),
					meter('federalCooperation', -10),
				],
			},
		], { prompt: 'Your statement...', flag: 'ch9_statement1' }),
		run((x) => { x.story.addObjective('sessions', 'Complete the statement sessions. (1/3)'); }),

		// ---------------------------------------------------------------- session 2
		titleCard('SESSION 2', 'Two weeks later', 2.5),
		caption('A date in the first statement does not match a motel ledger. Adrian knows which one is wrong.', 4),
		choice([
			{
				label: 'Correct it on the record', value: 'correct', then: [
					caption('"I had that wrong," Adrian says, and gives the right date. Park documents the correction.', 4),
					meter('federalCooperation', 5),
				],
			},
			{
				label: 'Let it stand', value: 'stand', then: [
					caption('Nobody asks, and Adrian says nothing. The ledger will say it for him later.', 4),
					meter('federalCooperation', -10),
				],
			},
		], { prompt: 'The date is wrong...', flag: 'ch9_statement2' }),
		run((x) => { x.story.addObjective('sessions', 'Complete the statement sessions. (2/3)'); }),

		// ---------------------------------------------------------------- session 3
		titleCard('SESSION 3', 'A month later', 2.5),
		caption('A prosecutor asks whether Riaz ever spoke about Deputy Commissioner Holt in front of him.', 4),
		choice([
			{
				label: 'Say only what you heard', value: 'heard', then: [
					caption('Adrian repeats the two sentences he heard, and says plainly what he does not know.', 4),
					meter('federalCooperation', 5),
				],
			},
			{
				label: 'Make it sound stronger than it was', value: 'stronger', then: [
					caption('Adrian fills in what he thinks Riaz meant. The prosecutor writes it down, then underlines "corroborate."', 4),
					meter('federalCooperation', -15),
				],
			},
		], { prompt: 'About Holt...', flag: 'ch9_statement3' }),
		run((x) => { x.story.addObjective('sessions', 'Complete the statement sessions. (3/3)'); }),
		completeObjective('sessions'),

		// ---------------------------------------------------------------- time passing and legal review
		fadeOut(1.2),
		despawn('adrian'),
		playerVisible(true),
		titleCard('WEEK 6', 'Records checked against records', 2.8),
		titleCard('MONTH 3', 'Lucia gives her own statement, with her own attorney', 2.8),
		titleCard('MONTH 5', 'Prosecutors review the evidence and the conduct', 2.8),
		titleCard('MONTH 7', 'A sentencing date is set', 2.8),
		run((x) => { x.flags.ending = finalEnding(x); }),
		camRelease(0),
		letterbox(false),
		wait(0.3),
		completeMission(),
	],
});
