/*
 * Chapter 2 / Mission 08: TIME SERVED   (screenplay "No Turning Back", section 4, chapter 2)
 * Locations: youth facility, then the adult correctional facility through a time transition
 * (the 'cell' and 'counselingRoom' sets, and the open yard between the cell blocks of the prison on the map).
 * Characters: Adrian (the player), his cell mate, the counselor, inmates.
 *
 * Flow: CORRECTIONAL FACILITY, a door closes: the cell mate's lines -> the counseling room -> the TIME-LAPSE
 * (calendar pages and seasons as title cards: the yard, letters returned unopened, another counseling
 * appointment, the move to the adult facility, Adrian declining an argument in the yard) -> [CHAPTER 2 COMPLETE.]
 * (StoryMode shows the chapter card when every chapter 2 mission is done).
 *
 * Saved: flags.ch2_lettersReturned = true, flags.ch2_declinedArgument = true.
 */

import { Mission, Step } from '../../StoryTypes';
import {
	defineMission, say, caption, titleCard, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, despawn, actorWalkTo, actorFace, actorAnim, actorPlace, spawnProp, removeProp, playerVisible,
	goTo, interact, wait, setTimeOfDay, weather, teleportPlayer, setFlag, completeObjective, completeMission,
} from '../../StoryScript';

/** One calendar page of the time-lapse: black screen, the month and the year, then the scene fades in. */
function calendarPage(month: string, year: string): Step[]
{
	return [fadeOut(0.8), titleCard(month, year, 2.4)];
}

export const MISSION: Mission = defineMission({
	id: 'ch02_m08_time_served',
	file: 'ch02/m08_time_served',
	title: 'Time Served',
	chapter: 2,
	order: 8,
	chapterTitle: 'Consequences',
	location: 'Youth facility; adult correctional facility',
	cast: ['cellmate', 'counselor', 'inmate', 'facilityOfficer'],
	youngAdrian: true,
	sets: ['cell', 'counselingRoom'],
	startAt: 'correctionalFacility.inCell',
	marker: { at: 'courthouse.door', dz: -9 },   // [U] courthouse steps: the sentencing is over, the prison time skip starts from here
	returnTo: 'correctionalFacility.yard',
	objectives: [
		{ id: 'bunk', text: 'Take your bunk.' },
		{ id: 'counsel', text: 'Go to your counseling session.' },
		{ id: 'yard', text: 'Walk the yard.' },
		{ id: 'letters', text: 'Read your mail.' },
		{ id: 'appointment', text: 'Keep your counseling appointment.' },
		{ id: 'decline', text: 'Walk away from the argument.' },
	],
	steps: (c) => [
		// ================================================================ YOUTH FACILITY: the cell
		setTimeOfDay(20),
		fadeOut(0),
		letterbox(true),
		spawnActor('cellmate', 'correctionalFacility.cellmate', { blip: false }),
		camShot({ from: 'correctionalFacility.camCorridor', lookAt: 'player', duration: 0 }),
		caption('YOUTH FACILITY', 2.5),
		fadeIn(1.2),
		// CORRECTIONAL FACILITY. A door closes.
		sfx('door'),
		caption('A door closes.', 2),
		camShot({ from: 'correctionalFacility.camCell', lookAt: 'actor:cellmate', duration: 0 }),
		say('cellmate', 'First week?'),
		say('adrian', 'Is it that obvious?'),
		say('cellmate', 'You keep looking at the door.'),
		say('adrian', 'Maybe I like doors.'),
		say('cellmate', 'Nobody likes these doors.'),
		camRelease(0.6),
		letterbox(false),
		interact('correctionalFacility.bunk', 'Sit on your bunk', { radius: 1.3, objective: 'bunk', label: 'Your bunk' }),

		// ================================================================ later, in a counseling room
		fadeOut(1),
		despawn('cellmate'),
		spawnProp('counselDoor', 'doorLeaf', 'counselingRoom.doorLeaf'),
		spawnActor('counselor', 'counselingRoom.counselor', { anim: 'sit', blip: false }),
		teleportPlayer('counselingRoom.entry'),
		caption('Later.', 1.5),
		fadeIn(0.8),
		interact('counselingRoom.adrianChair', 'Sit down', { radius: 1.3, objective: 'counsel', label: 'Counseling session' }),
		fadeOut(0.35),
		playerVisible(false),
		spawnActor('adrian', 'counselingRoom.adrianChair', { anim: 'sit', blip: false }),
		letterbox(true),
		camShot({ from: 'counselingRoom.camCounselor', lookAt: 'actor:counselor', duration: 0 }),
		fadeIn(0.6),
		say('counselor', "What do you think you owe Ethan's family?"),
		camShot({ from: 'counselingRoom.camAdrian', lookAt: 'actor:adrian', duration: 0 }),
		say('adrian', 'An apology.'),
		say('counselor', 'Have you given one?'),
		say('adrian', "They don't want to hear it."),
		camShot({ from: 'counselingRoom.camCounselor', lookAt: 'actor:counselor', duration: 0 }),
		say('counselor', "Then you may have to accept that an apology is not something you give to get relief. It's something you offer without demanding forgiveness."),
		camShot({ from: 'counselingRoom.camAdrian', lookAt: 'actor:adrian', duration: 0 }),
		say('adrian', 'So I just live with it?'),
		camShot({ from: 'counselingRoom.camCounselor', lookAt: 'actor:counselor', duration: 0 }),
		say('counselor', "You live responsibly. That's different."),
		wait(1),

		// ================================================================ TIME-LAPSE
		// calendar pages, changing seasons, a prison yard, letters returned unopened, a counseling appointment,
		// Adrian declining an argument.

		// ---------------------------------------------------------------- spring, year one: the yard
		...calendarPage('APRIL', 'Year one'),
		camRelease(0),
		letterbox(false),
		despawn('adrian'),
		playerVisible(true),
		setTimeOfDay(10.5),
		spawnProp('yard', 'prisonYard', 'correctionalFacility.yardProps'),
		spawnActor('inmate2', { at: 'correctionalFacility.yardProps', dx: -3, dz: 0.8 }, { cast: 'inmate', anim: 'sit', blip: false }),
		spawnActor('inmate3', { at: 'correctionalFacility.yardProps', dx: 1.2, dz: 4.8 }, { cast: 'inmate', blip: false }),
		spawnActor('officer', { at: 'correctionalFacility.yard', dx: 8, dz: 6 }, { cast: 'facilityOfficer', face: 'correctionalFacility.yard', blip: false }),
		teleportPlayer('correctionalFacility.yard'),
		fadeIn(1),
		goTo('correctionalFacility.yardWalk', 2.5, { label: 'The yard', objective: 'yard' }),

		// ---------------------------------------------------------------- autumn, year two: letters returned unopened
		...calendarPage('OCTOBER', 'Year two'),
		weather('rain', 0.5),
		setTimeOfDay(18),
		teleportPlayer('correctionalFacility.inCell'),
		spawnProp('letters', 'letters', 'correctionalFacility.letters'),
		fadeIn(1),
		interact('correctionalFacility.letters', 'Read your mail', { radius: 1.4, objective: 'letters', label: 'Mail' }),
		letterbox(true),
		camShot({ from: 'correctionalFacility.camCell', lookAt: 'correctionalFacility.letters', duration: 0, lookHeight: 0.2, blend: 0.8 }),
		caption("His letters to Ethan's family. Every one of them returned unopened.", 4),
		setFlag('ch2_lettersReturned', true),
		removeProp('letters'),

		// ---------------------------------------------------------------- winter, year three: another appointment
		...calendarPage('JANUARY', 'Year three'),
		camRelease(0),
		letterbox(false),
		weather('clear'),
		setTimeOfDay(14),
		teleportPlayer('counselingRoom.entry'),
		fadeIn(1),
		interact('counselingRoom.adrianChair', 'Sit down', { radius: 1.3, objective: 'appointment', label: 'Counseling appointment' }),
		fadeOut(0.35),
		playerVisible(false),
		spawnActor('adrian', 'counselingRoom.adrianChair', { anim: 'sit', blip: false }),
		letterbox(true),
		camShot({ from: 'counselingRoom.camAdrian', to: { at: 'counselingRoom.camAdrian', dx: -0.4, dz: -0.4 }, lookAt: 'actor:adrian', duration: 4 }),
		fadeIn(0.6),
		caption('Another appointment. Adrian talks. The counselor listens.', 3.5),

		// ---------------------------------------------------------------- the adult facility, year five: declining an argument
		...calendarPage('JULY', 'Year five'),
		caption('ADULT CORRECTIONAL FACILITY', 2.5),
		camRelease(0),
		letterbox(false),
		despawn('adrian'),
		despawn('counselor'),
		playerVisible(true),
		setTimeOfDay(15.5),
		spawnActor('inmate', 'correctionalFacility.yardInmate', { blip: false }),
		teleportPlayer('correctionalFacility.yard'),
		fadeIn(1),
		actorWalkTo('inmate', { at: 'player', dx: 0.9 }, { wait: true }),
		actorFace('inmate', 'player'),
		letterbox(true),
		camShot({ from: 'correctionalFacility.camYardLow', lookAt: 'actor:inmate', duration: 0, blend: 0.6 }),
		caption('An inmate steps into his path. He wants an argument.', 3),
		camRelease(0.6),
		letterbox(false),
		goTo('correctionalFacility.yardWalk', 2.5, { label: 'Walk away', objective: 'decline' }),
		actorFace('inmate', 'player'),
		caption('Adrian walks away.', 2.5),
		setFlag('ch2_declinedArgument', true),

		// ---------------------------------------------------------------- the last page
		...calendarPage('MARCH', 'Year seven'),
		wait(0.6),
		completeMission(),
	],
});
