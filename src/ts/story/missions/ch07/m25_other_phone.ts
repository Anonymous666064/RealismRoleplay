/*
 * Chapter 7 / Mission 25: THE OTHER PHONE   (screenplay "No Turning Back", section 4)
 * Location: Adrian's apartment (set 'adrianFlat', a bare studio).
 * Characters: Adrian (the player), Marcus (on the second phone).
 *
 * "[Adrian's personal phone vibrates. A second phone lights up.]" The second phone is kept in the dresser
 * drawer; the player takes it out and answers. The call is the screenplay's, word for word, including the
 * silence. After Marcus's last line the player chooses how Adrian answers, without words (stage directions).
 * Saved: flags.ch7_line = 'agreed' | 'hungUp'.
 * Meters: agreed: federalCooperation +5. hung up: federalCooperation -4.
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, caption, choice, titleCard, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx, silence,
	spawnProp, removeProp, goTo, interact, phoneCall, wait, setTimeOfDay, setFlag, meter, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch07_m25_other_phone',
	file: 'ch07/m25_other_phone',
	title: 'The Other Phone',
	chapter: 7,
	order: 25,
	chapterTitle: 'The Secret',
	location: "Adrian's apartment",
	cast: ['marcus'],
	sets: ['adrianFlat'],
	startAt: 'adrianApartment.start',
	marker: 'adrianApartment.street',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'adrianApartment.street',
	objectives: [
		{ id: 'personal', text: 'Check your phone.' },
		{ id: 'drawer', text: 'Answer the second phone in the dresser drawer.' },
		{ id: 'line', text: 'Decide where the line is.' },
	],
	steps: (c) => [
		setTimeOfDay(1.2),
		spawnProp('personalPhone', 'phone', 'adrianApartment.personalPhone'),
		spawnProp('otherPhone', 'phone', 'adrianApartment.otherPhone'),
		letterbox(true),
		fadeOut(0),
		titleCard('CHAPTER 7', 'The Secret', 3),
		camShot({ from: 'adrianApartment.camRoom', lookAt: 'adrianApartment.table', duration: 0, lookHeight: 0.8 }),
		fadeIn(1.6),
		// [Adrian's personal phone vibrates. A second phone lights up.]
		sfx('vibrate'),
		removeProp('personalPhone'),
		spawnProp('personalPhoneLit', 'phoneLit', 'adrianApartment.personalPhone'),
		caption("[Adrian's personal phone vibrates.]", 2.5),
		camRelease(0.6),
		letterbox(false),
		interact('adrianApartment.chair', 'Check your phone', { radius: 1.3, objective: 'personal', label: 'Phone' }),
		caption('A missed call. It can wait.', 2.5),
		removeProp('personalPhoneLit'),
		spawnProp('personalPhone2', 'phone', 'adrianApartment.personalPhone'),
		// the second phone
		removeProp('otherPhone'),
		spawnProp('otherPhoneLit', 'phoneLit', 'adrianApartment.otherPhone'),
		sfx('vibrate'),
		letterbox(true),
		camShot({ from: 'adrianApartment.camDrawer', lookAt: 'adrianApartment.otherPhone', duration: 0, lookHeight: 0 }),
		caption('[A second phone lights up.]', 2.5),
		camRelease(0.6),
		letterbox(false),
		goTo('adrianApartment.drawerUse', 0.9, { label: 'Dresser', objective: 'drawer', route: false }),
		silence(true, 0.15),
		phoneCall('marcus', [
			['marcus', 'We need to talk.'],
			['adrian', 'Not now.'],
			['marcus', 'You said that yesterday.'],
			['adrian', 'I was busy.'],
			['marcus', "You're getting close to Riaz's inner circle. That was the assignment. Becoming part of it was not."],
			['adrian', 'You wanted access. I got access.'],
			['marcus', 'We wanted evidence. We did not ask you to take jobs that put people in danger.'],
			['adrian', "You don't get to pretend this is clean."],
			['marcus', "No. I don't."],
			['adrian', "Then stop talking to me like I'm the only one responsible."],
		], { incoming: true }),
		caption('[Silence.]', 3),
		phoneCall('marcus', [
			['marcus', "You're right. But we need to draw a line."],
		]),
		letterbox(true),
		camShot({ from: 'adrianApartment.camWindow', lookAt: 'adrianApartment.window', duration: 0, lookHeight: 1.0 }),
		choice([
			{
				label: 'Agree to draw the line', value: 'agreed', then: [
					caption('Adrian looks at the street for a long time. Then he tells Marcus where the line is, and means it.', 4.5),
					meter('federalCooperation', 5),
				],
			},
			{
				label: 'Hang up', value: 'hungUp', then: [
					caption('Adrian ends the call without answering and puts the phone face down.', 3.5),
					meter('federalCooperation', -4),
				],
			},
		], { prompt: 'Marcus waits.', flag: 'ch7_line', objective: 'line' }),
		removeProp('otherPhoneLit'),
		silence(false),
		fadeOut(2.2),
		camRelease(0),
		letterbox(false),
		wait(0.4),
		completeMission(),
	],
});
