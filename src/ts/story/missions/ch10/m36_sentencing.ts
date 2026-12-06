/*
 * Chapter 10 / Mission 36: SENTENCING   (screenplay "No Turning Back", section 4, chapter 10)
 * Location: Federal courthouse (the shared 'courtroom' set), then the courthouse steps.
 * Characters: Adrian (the player), Lucia, the prosecutor, the defense attorney, Judge Sloane, and Ethan's family
 * through a submitted victim-impact statement (read into the record: a caption, no lines are invented for them).
 *
 * The sentence itself: the screenplay leaves it configurable for the game's fictional jurisdiction.
 * realism-config.js story.sentencing.text (and .failedCooperation for the 'failed' ending), via endings.ts.
 *
 * Flow: take your seat at the defense table -> the victim-impact statement -> the hearing (screenplay dialogue)
 * -> the sentence -> outside the courthouse with Lucia (screenplay dialogue).
 * Ending variants (flags.ending, set in M35): the screenplay's lines all play; strained / independent / failed add
 * two or three lines after "We're still here." (marked VARIANT below; not screenplay text, section 6 endings).
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, titleCard, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, despawn, actorFace, goTo, interact, wait, setTimeOfDay, teleportPlayer, playerVisible, run, when,
	setFlag, completeObjective, completeMission,
} from '../../StoryScript';
import { endingOf, sentencingText } from '../ch08/endings';

export const MISSION: Mission = defineMission({
	id: 'ch10_m36_sentencing',
	file: 'ch10/m36_sentencing',
	title: 'Sentencing',
	chapter: 10,
	order: 36,
	chapterTitle: 'A Second Chance',
	location: 'Federal courthouse',
	cast: ['lucia', 'sloane', 'fedProsecutor', 'fedDefense'],
	sets: ['courtroom'],
	startAt: 'federalCourthouse.t_entry',
	marker: 'federalCourthouse.t_steps',   // [U] the federal courthouse steps
	returnTo: 'federalCourthouse.t_steps',
	objectives: [
		{ id: 'seat', text: 'Take your seat at the defense table.' },
		{ id: 'hear', text: 'Hear the sentence.' },
		{ id: 'outside', text: 'Walk out with Lucia.' },
	],
	steps: (c) => [
		setTimeOfDay(9.5),
		fadeOut(0),
		letterbox(true),
		titleCard('CHAPTER 10', 'A Second Chance', 3),
		spawnActor('sloane', 'federalCourthouse.t_judge', { blip: false }),
		spawnActor('fedProsecutor', 'federalCourthouse.t_prosecutor', { anim: 'sit', blip: false }),
		spawnActor('fedDefense', 'federalCourthouse.t_defense', { anim: 'sit', blip: false }),
		spawnActor('lucia', 'federalCourthouse.t_lucia', { anim: 'sit', blip: false }),
		camShot({ from: 'federalCourthouse.t_camGallery', lookAt: 'actor:sloane', duration: 0, lookHeight: 1.2 }),
		fadeIn(1.2),
		camRelease(0.6),
		letterbox(false),
		interact('federalCourthouse.t_adrian', 'Take your seat', { radius: 1.6, label: 'Defense table', objective: 'seat' }),
		fadeOut(0.3),
		playerVisible(false),
		spawnActor('adrian', 'federalCourthouse.t_adrian', { anim: 'sit', blip: false }),
		letterbox(true),
		camShot({ from: 'federalCourthouse.t_camGallery', lookAt: 'federalCourthouse.t_defTable', duration: 0, lookHeight: 0.9 }),
		fadeIn(0.5),

		// ---------------------------------------------------------------- the victim-impact statement
		caption("The clerk reads a statement submitted by Ethan Cole's family into the record.", 4),
		caption('They write about their son. They do not write about forgiveness.', 4),

		// ---------------------------------------------------------------- the hearing
		camShot({ from: 'federalCourthouse.t_camJudge', lookAt: 'actor:sloane', duration: 0, lookHeight: 1.3 }),
		say('sloane', "Cooperation is relevant. It is not absolution. The court must consider the seriousness of the conduct, the harm caused, the defendant's history, and the assistance provided."),
		camShot({ from: 'federalCourthouse.t_camDefense', lookAt: 'actor:fedProsecutor', duration: 0, lookHeight: 1.1 }),
		say('fedProsecutor', 'The defendants provided substantial, corroborated assistance in an investigation that dismantled a significant criminal organization. Their cooperation included records, testimony, and identification of corrupt actors.'),
		camShot({ from: 'federalCourthouse.t_camDefense', lookAt: 'actor:fedDefense', duration: 0, lookHeight: 1.1 }),
		say('fedDefense', 'They have accepted responsibility and are prepared to comply with the conditions imposed by the court.'),
		camShot({ from: 'federalCourthouse.t_camJudge', lookAt: 'actor:sloane', duration: 0, lookHeight: 1.3 }),
		say('sloane', 'Adrian Vale, you cannot undo the death of Ethan Cole. You cannot ask his family to forget. What you can do is live in a way that does not add further harm.'),
		// [Adrian looks down.]
		camShot({ from: 'federalCourthouse.t_camDefense', lookAt: 'actor:adrian', duration: 2.4, lookHeight: 0.8 }),
		caption('Adrian looks down.', 2.4),
		camShot({ from: 'federalCourthouse.t_camJudge', lookAt: 'actor:sloane', duration: 0, lookHeight: 1.3 }),
		say('sloane', 'The court has considered the cooperation agreement and the applicable sentencing factors. The sentence will reflect both the seriousness of the offenses and the substantial assistance provided.'),
		// The precise sentence: realism-config.js story.sentencing.
		run((x) => [caption(sentencingText(x, endingOf(x)), 6)]),
		completeObjective('hear'),
		setFlag('ch10_sentenced', true),
		sfx('door'),
		fadeOut(1.4),

		// ---------------------------------------------------------------- [Outside the courthouse.]
		despawn('adrian'),
		despawn('sloane'),
		despawn('fedProsecutor'),
		despawn('fedDefense'),
		despawn('lucia'),
		playerVisible(true),
		teleportPlayer('federalCourthouse.t_steps'),
		spawnActor('lucia', 'federalCourthouse.t_outLucia', { blip: false }),
		camRelease(0),
		letterbox(false),
		fadeIn(1),
		goTo('federalCourthouse.t_outAdrian', 1.0, { label: 'Lucia', objective: 'outside', route: false }),
		actorFace('lucia', 'player'),
		letterbox(true),
		camShot({ from: 'federalCourthouse.t_camOut', lookAt: 'actor:lucia', duration: 0, blend: 0.6, lookHeight: 1.4 }),
		say('lucia', "I thought I'd feel different."),
		say('adrian', 'Do you?'),
		say('lucia', 'I feel tired.'),
		say('adrian', 'Yeah.'),
		say('lucia', 'And scared.'),
		say('adrian', 'Me too.'),
		say('lucia', "But we're still here."),
		say('adrian', "We're still here."),

		// ---------------------------------------------------------------- VARIANT lines (section 6 endings; not screenplay text)
		when((x) => endingOf(x) === 'strained', [
			say('lucia', 'I need time apart first. And counseling. Both of us.'),
			say('adrian', "Then that's what we do."),
		]),
		when((x) => endingOf(x) === 'independent', [
			say('lucia', "I'm going to start over. On my own."),
			say('adrian', "I won't stop you."),
			say('lucia', "I know. That's why I can."),
		]),
		when((x) => endingOf(x) === 'failed', [
			say('lucia', 'You should have told them everything.'),
			say('adrian', 'I know.'),
		]),

		camShot({ from: 'federalCourthouse.t_camOut', lookAt: 'federalCourthouse.t_steps', duration: 3, lookHeight: 1.2, blend: 1.2 }),
		fadeOut(1.5),
		despawn('lucia'),
		camRelease(0),
		letterbox(false),
		wait(0.3),
		completeMission(),
	],
});
