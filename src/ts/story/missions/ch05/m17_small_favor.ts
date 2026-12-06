/*
 * Chapter 5 / Mission 17: A SMALL FAVOR   (screenplay "No Turning Back", section 4)
 * Locations: downtown (the plaza in front of city hall), the warehouse district.
 * Characters: Adrian (the player), Lucia, a local associate, the associate's contact (errand only).
 *
 * Lucia introduces Adrian to an associate who offers a paid errand: a character test, not a tutorial.
 * The player refuses or accepts. If accepted, the errand is ONLY abstract objectives (go there, meet the contact)
 * and a cinematic aftermath: nothing about what is carried or how. Both choices lead to the same conversation
 * with Lucia about the risks of entering this world (stage directions, so nobody is given unscripted lines).
 * Spoken lines are the screenplay's, word for word.
 * Saved: flags.ch5_errand = 'refused' | 'accepted'.
 * Meters: accepting raises riazConfidence (+5, the errand is how Riaz first "hears things", M18) and
 * publicConsequence (+3); refusing lowers publicConsequence (-2). Telling Lucia the truth after: luciaTrust +2.
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, choice, titleCard, camShot, camRelease, letterbox, fadeOut, fadeIn,
	spawnActor, despawn, actorWalkTo, actorFollowPlayer, actorFace, actorPlace,
	objective, completeObjective, goTo, interact, wait, setTimeOfDay, giveMoney, setFlag, meter, when, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch05_m17_small_favor',
	file: 'ch05/m17_small_favor',
	title: 'A Small Favor',
	chapter: 5,
	order: 17,
	chapterTitle: 'The Underworld',
	location: 'Downtown and warehouse district',
	cast: ['lucia', 'associate', 'buyer'],
	startAt: 'downtown.adrianStart',
	marker: 'downtown.adrianStart',   // [U] start marker (free roam: walk in, press E)
	objectives: [
		{ id: 'meet', text: 'Meet Lucia downtown.' },
		{ id: 'listen', text: 'Hear the associate out.' },
		{ id: 'decide', text: 'Refuse or accept the errand.' },
		{ id: 'talk', text: 'Talk with Lucia about the risks.' },
	],
	steps: (c) => [
		// ---------------------------------------------------------------- opening
		setTimeOfDay(16.2),
		spawnActor('lucia', 'downtown.lucia'),
		spawnActor('associate', 'downtown.associate', { blip: false }),
		actorFace('lucia', 'actor:associate'),
		letterbox(true),
		fadeOut(0),
		titleCard('CHAPTER 5', 'The Underworld', 3),
		camShot({ from: 'downtown.camWide', lookAt: 'downtown.adrianMeet', duration: 0, height: 0, lookHeight: 1.2 }),
		fadeIn(1.5),
		camShot({ from: 'downtown.camWide', to: { at: 'downtown.camWide', dx: 4, dy: -6 }, lookAt: 'actor:lucia', duration: 4, height: 0, ease: 'inOut' }),
		camRelease(0.8),
		letterbox(false),

		// ---------------------------------------------------------------- the introduction
		goTo('downtown.adrianMeet', 2.2, { label: 'Lucia', objective: 'meet' }),
		actorFace('lucia', 'player'),
		actorFace('associate', 'player'),
		letterbox(true),
		camShot({ from: 'downtown.camMeet', lookAt: 'actor:associate', duration: 0, blend: 0.8 }),
		// Lucia introduces Adrian to an associate who offers a paid errand.
		caption('Lucia introduces Adrian to an associate who offers a paid errand.', 3),
		say('associate', "I need somebody reliable. That's all."),
		say('adrian', 'What does reliable mean?'),
		say('associate', "It means you show up, you don't make promises you can't keep, and you don't bring trouble to my door."),
		camShot({ from: 'downtown.camMeet', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', "He's asking whether this is legitimate."),
		camShot({ from: 'downtown.camMeet', lookAt: 'actor:associate', duration: 0 }),
		say('associate', "I didn't say it was."),
		say('adrian', "Then I'm not interested."),
		say('associate', 'Everybody says that until rent is due.'),
		completeObjective('listen'),

		// ---------------------------------------------------------------- refuse or accept
		choice([
			{
				label: 'Refuse the errand', value: 'refused', then: [
					caption('Adrian shakes his head. The associate shrugs, as if he has heard it before, and walks off into the crowd.', 4),
					actorWalkTo('associate', { at: 'downtown.associate', dx: 14, dz: -4 }, { wait: false }),
					meter('publicConsequence', -2),
					wait(1.5),
					despawn('associate'),
					camRelease(0.6),
					letterbox(false),
				],
			},
			{
				label: 'Accept the errand', value: 'accepted', then: [
					caption('Adrian looks at Lucia, then nods. The associate gives him a place in the warehouse district and a time. Nothing else.', 4.5),
					meter('riazConfidence', 5),
					meter('publicConsequence', 3),
					actorWalkTo('associate', { at: 'downtown.associate', dx: 14, dz: -4 }, { wait: false }),
					wait(1.2),
					despawn('associate'),
					camRelease(0.6),
					letterbox(false),
					// the errand: abstract objectives only
					caption('Lucia goes with him. She does not say anything yet.', 3),
					actorFollowPlayer('lucia'),
					spawnActor('contact', 'warehouseDistrict.contact', { cast: 'buyer' }),
					objective('errandGo', 'Go to the warehouse district.'),
					goTo('warehouseDistrict.gate', 4, { label: 'Warehouse district', objective: 'errandGo' }),
					actorFollowPlayer('lucia', false),
					actorPlace('lucia', { at: 'warehouseDistrict.gate', dx: -6, dz: 1.2 }),
					actorFace('lucia', 'actor:contact'),
					objective('errandMeet', "Meet the associate's contact."),
					interact('actor:contact', 'Meet the contact', { radius: 2.4, objective: 'errandMeet', label: 'The contact' }),
					// cinematic aftermath
					letterbox(true),
					camShot({ from: 'warehouseDistrict.camGate', lookAt: 'actor:contact', duration: 0, blend: 0.6 }),
					caption('It takes less than a minute. Nobody says a name.', 3),
					fadeOut(0.8),
					despawn('contact'),
					wait(0.6),
					fadeIn(1.2),
					camShot({ from: 'warehouseDistrict.camGate', to: 'warehouseDistrict.camHigh', lookAt: 'player', duration: 6, ease: 'inOut', lookHeight: 1.2 }),
					caption('Adrian stands alone between the warehouses with an envelope he did not count yet.', 3.5),
					caption('It is more than a week at the shop pays him.', 3),
					giveMoney(300, 'the errand'),
					setFlag('ch5_errandDone', true),
					camShot({ from: { at: 'warehouseDistrict.gate', dx: -3.5, dz: 3 }, lookAt: 'actor:lucia', duration: 0 }),
					caption('Lucia is still there, watching him.', 2.5),
					camRelease(0.6),
					letterbox(false),
				],
			},
		], { prompt: 'The associate waits for an answer.', flag: 'ch5_errand', objective: 'decide' }),

		// ---------------------------------------------------------------- both choices: the conversation with Lucia
		interact('actor:lucia', 'Talk to Lucia', { radius: 2.4, objective: 'talk', label: 'Lucia' }),
		actorFace('lucia', 'player'),
		letterbox(true),
		camShot({ from: { at: 'player', dx: 2.2, dz: 2.0 }, lookAt: 'actor:lucia', duration: 0, blend: 0.6 }),
		when((x) => x.flags.ch5_errand === 'accepted', [
			caption('Adrian tells Lucia exactly what happened at the warehouse. She listens, and does not look away.', 4),
			meter('luciaTrust', 2),
		], [
			caption('The associate is gone. Lucia stays.', 2.5),
		]),
		caption('They talk about the risks of stepping into this world: who notices, who remembers, and how hard it is to step back out.', 5),
		caption('Neither of them says the word "again". Both of them think it.', 3.5),
		fadeOut(2),
		wait(0.5),
		completeMission(),
	],
});

