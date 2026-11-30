/*
 * Chapter 8 / Mission 29: SAMEER'S QUESTIONS   (screenplay "No Turning Back", section 4, chapter 8)
 * Location: Marlowe Motor Lodge (the motel office: the generated 'main' room of the motel at 800, 318).
 * Characters: Adrian (the player), Sameer, Nia.
 *
 * Flow: night, the motel sign -> walk to the office -> (optional) check on Nia -> Sameer's questions at the desk
 * -> Adrian looks toward the door -> leave. Every spoken line is the screenplay's text, word for word.
 * Meters (section 6): Sameer's suspicion reaches Riaz: riazConfidence -5.
 * Saved: flags.ch8_sameerQuestions = true (M31 and M33 follow from it), flags.ch8_checkedNia when Adrian checks on Nia.
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, choice, titleCard, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, actorFace, actorAnim, actorPlace, goTo, interact, wait, setTimeOfDay, teleportPlayer,
	setFlag, meter, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch08_m29_sameers_questions',
	file: 'ch08/m29_sameers_questions',
	title: "Sameer's Questions",
	chapter: 8,
	order: 29,
	chapterTitle: 'Collapse',
	location: 'Marlowe Motor Lodge',
	cast: ['sameer', 'nia'],
	startAt: 'marloweMotorLodge.t_lotEntry',
	marker: 'marloweMotorLodge.t_lotEntry',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'marloweMotorLodge.t_door',
	objectives: [
		{ id: 'arrive', text: 'Go to the motel office.' },
		{ id: 'nia', text: 'Check on Nia.', optional: true },
		{ id: 'sameer', text: 'Talk to Sameer.' },
		{ id: 'leave', text: 'Leave the office.' },
	],
	steps: (c) => [
		// ---------------------------------------------------------------- opening: the motel at night
		setTimeOfDay(21.5),
		fadeOut(0),
		letterbox(true),
		titleCard('CHAPTER 8', 'Collapse', 3),
		camShot({ from: 'marloweMotorLodge.t_camSign', lookAt: 'marloweMotorLodge.t_signLook', duration: 0, height: 0.6, lookHeight: 0 }),
		fadeIn(1.5),
		// The faded VACANCY sign buzzes over the lot. The motel looks forgotten; it is not unimportant.
		camShot({ from: 'marloweMotorLodge.t_camSign', to: 'marloweMotorLodge.t_camLot', lookAt: 'marloweMotorLodge.t_signLook', duration: 4, height: 0.6, lookHeight: 0, ease: 'inOut' }),
		camRelease(0.8),
		letterbox(false),

		// ---------------------------------------------------------------- gameplay: to the office
		goTo('marloweMotorLodge.t_door', 2.4, { label: 'Motel office', objective: 'arrive' }),
		interact('marloweMotorLodge.t_door', 'Go into the office', { radius: 2.6, marker: false }),
		fadeOut(0.5),
		sfx('door'),
		spawnActor('nia', 'marloweMotorLodge.t_nia', { blip: false }),
		spawnActor('sameer', 'marloweMotorLodge.t_sameer', { blip: false }),
		teleportPlayer('marloweMotorLodge.t_inside'),
		actorFace('sameer', 'player'),
		fadeIn(0.6),
		caption('Sameer leans on the counter as if he owns it. Nia keeps her eyes on the register.', 3.5),

		choice([
			{
				label: 'Check on Nia first', value: 'nia', then: [
					interact('actor:nia', 'Check on Nia', { radius: 2.4, label: 'Nia' }),
					actorFace('nia', 'player'),
					caption('Nia glances at Sameer, then back at Adrian, and gives the smallest shake of her head.', 3.5),
					caption('Not here. Not tonight.', 2.5),
					setFlag('ch8_checkedNia', true),
					completeObjective('nia'),
				],
			},
			{ label: 'Go straight to Sameer', value: 'sameer' },
		], { prompt: 'In the office...' }),

		// ---------------------------------------------------------------- Sameer's questions
		interact('marloweMotorLodge.t_adrian', 'Talk to Sameer', { radius: 2.2, label: 'Sameer' }),
		teleportPlayer('marloweMotorLodge.t_adrian'),
		actorFace('sameer', 'player'),
		letterbox(true),
		camShot({ from: 'marloweMotorLodge.t_camDesk', lookAt: 'actor:sameer', duration: 0, blend: 0.6 }),
		say('sameer', 'You and my cousin have become very close.'),
		say('adrian', "That's what happens when you work together."),
		say('sameer', 'You work for him. There is a difference.'),
		say('adrian', 'Is there?'),
		say('sameer', 'You think being useful makes you family.'),
		say('adrian', "I don't think that."),
		say('sameer', 'Good. Because family knows what to keep quiet.'),
		// [Sameer notices Adrian's discomfort.] The camera follows Adrian's glance to the door.
		camShot({ from: 'marloweMotorLodge.t_camDoor', lookAt: 'marloweMotorLodge.t_door', duration: 2.2, lookHeight: 1.2 }),
		caption("Sameer notices Adrian's discomfort.", 2.5),
		camShot({ from: 'marloweMotorLodge.t_camDesk', lookAt: 'actor:sameer', duration: 0 }),
		say('sameer', 'You have a habit of looking toward the door.'),
		say('adrian', 'Maybe I like fresh air.'),
		say('sameer', 'Maybe you are waiting for someone.'),
		completeObjective('sameer'),
		meter('riazConfidence', -5),          // section 6: Sameer's suspicion will reach Riaz
		setFlag('ch8_sameerQuestions', true),
		camShot({ from: 'marloweMotorLodge.t_camOffice', lookAt: 'actor:nia', duration: 2.5, blend: 0.8 }),
		caption('Nia has stopped typing. Nobody says anything else.', 3),
		camRelease(0.6),
		letterbox(false),

		// ---------------------------------------------------------------- leave
		actorAnim('sameer', 'idle'),
		actorFace('sameer', 'marloweMotorLodge.t_door'),
		goTo('marloweMotorLodge.t_inside', 1.8, { label: 'Door', objective: 'leave', route: false }),
		fadeOut(1.2),
		teleportPlayer('marloweMotorLodge.t_door'),
		actorPlace('sameer', 'marloweMotorLodge.t_sameer'),
		wait(0.6),
		completeMission(),
	],
});
