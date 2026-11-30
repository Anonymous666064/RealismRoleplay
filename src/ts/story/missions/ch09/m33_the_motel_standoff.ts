/*
 * Chapter 9 / Mission 33: THE MOTEL STANDOFF   (screenplay "No Turning Back", section 4, chapter 9)
 * Location: Marlowe Motor Lodge (exterior lot, then the office). Night, rain.
 * Characters: Adrian (the player), Lucia, Riaz, Sameer, Nia, Marcus, Detective Park, federal agents.
 *
 * As the screenplay says: Adrian and Lucia are NOT carrying out a solo assault. The federal operation is already
 * coordinated and authorized; their role is to provide final identification and surrender evidence. There is no
 * player combat and nothing tactical: the officers enter, the loudspeaker gives instructions, people comply.
 *
 * Flow: rain on the motel sign -> arrive with Lucia (Marcus at the command area) -> the office: Riaz at the counter
 * -> the conversation -> vehicles and the loudspeaker -> Sameer -> officers enter; Adrian identifies Riaz and hands
 * over the folder -> "It has to end." -> the player's choice (screenplay): stay with Lucia / help Nia to a safe area
 * under officer direction / stay in the office and comply -> all three lead to the same lawful resolution.
 * Every spoken line is the screenplay's text, word for word.
 * Meters: stay with Lucia luciaTrust +5; help Nia publicConsequence +5; comply federalCooperation +5.
 * Saved: flags.ch9_standoff = 'lucia' | 'nia' | 'comply' (M34 shows Nia safe either way).
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, choice, titleCard, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, despawn, actorWalkTo, actorFollowPlayer, actorFace, actorPlace, actorShow, spawnProp,
	objective, goTo, interact, wait, setTimeOfDay, weather, teleportPlayer,
	setFlag, meter, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch09_m33_the_motel_standoff',
	file: 'ch09/m33_the_motel_standoff',
	title: 'The Motel Standoff',
	chapter: 9,
	order: 33,
	chapterTitle: 'The Last Night',
	location: 'Marlowe Motor Lodge',
	cast: ['lucia', 'riaz', 'sameer', 'nia', 'marcus', 'park', 'agentLoudspeaker', 'fedAgent1', 'fedAgent2', 'fedAgent3'],
	startAt: 'marloweMotorLodge.t_lotEntry',
	marker: 'marloweMotorLodge.t_lotEntry',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'marloweMotorLodge.t_cmd',
	objectives: [
		{ id: 'arrive', text: 'Walk to the motel office with Lucia.' },
		{ id: 'office', text: 'Go into the office.' },
		{ id: 'identify', text: 'Identify Riaz and hand over the evidence to the officers.' },
		{ id: 'choose', text: 'Follow the officers\' instructions.' },
	],
	steps: (c) => [
		// ---------------------------------------------------------------- [EXT. MOTEL - NIGHT]
		setTimeOfDay(23),
		weather('rain', 0.85),
		fadeOut(0),
		letterbox(true),
		titleCard('CHAPTER 9', 'The Last Night', 3),
		spawnActor('lucia', { at: 'marloweMotorLodge.t_lotEntry', dx: -0.9, dz: 0.4 }, { blip: false }),
		spawnActor('marcus', 'marloweMotorLodge.t_marcus', { blip: false }),
		spawnActor('nia', 'marloweMotorLodge.t_nia', { blip: false }),
		spawnActor('riaz', 'marloweMotorLodge.t_riaz', { blip: false }),
		spawnActor('sameer', 'marloweMotorLodge.t_sameer', { blip: false }),
		// Rain strikes the motel sign. Several rooms are dark. A distant helicopter passes over the highway.
		camShot({ from: 'marloweMotorLodge.t_camSign', lookAt: 'marloweMotorLodge.t_signLook', duration: 0, height: 0.6, lookHeight: 0 }),
		fadeIn(1.6),
		sfx('wind'),
		caption('Rain strikes the motel sign. Several rooms are dark. A distant helicopter passes over the highway.', 4),
		camShot({ from: 'marloweMotorLodge.t_camWide', lookAt: 'marloweMotorLodge.t_cmd', duration: 3.5, lookHeight: 1, blend: 1 }),
		caption('The federal operation is already in place. Adrian and Lucia are here to identify, and to hand over what they have. Nothing more.', 4.5),
		camRelease(0.8),
		letterbox(false),

		// ---------------------------------------------------------------- arrival
		actorFollowPlayer('lucia'),
		goTo('marloweMotorLodge.t_door', 2.4, {
			label: 'Motel office', objective: 'arrive',
			during: [
				wait(1.5),
				say('lucia', 'I hate this place.', { walk: true }),
				say('adrian', 'Me too.', { walk: true }),
				say('lucia', 'You used to say it was just a job.', { walk: true }),
				say('adrian', 'I was wrong.', { walk: true }),
			],
		}),
		interact('marloweMotorLodge.t_door', 'Go into the office', { radius: 2.6, marker: false, objective: 'office' }),
		fadeOut(0.5),
		sfx('door'),
		actorFollowPlayer('lucia', false),
		teleportPlayer('marloweMotorLodge.t_adrian'),
		actorPlace('lucia', 'marloweMotorLodge.t_lucia'),
		actorFace('riaz', 'player'),
		actorFace('sameer', 'player'),
		actorFace('nia', 'player'),
		letterbox(true),
		camShot({ from: 'marloweMotorLodge.t_camDesk', lookAt: 'actor:riaz', duration: 0 }),
		fadeIn(0.6),

		// ---------------------------------------------------------------- [Inside the office, Riaz waits near the counter.]
		say('riaz', 'I wondered when you would come back.'),
		say('adrian', "I'm here."),
		say('riaz', 'With her.'),
		camShot({ from: 'marloweMotorLodge.t_camDoor', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', "Don't talk like I belong to you."),
		camShot({ from: 'marloweMotorLodge.t_camDesk', lookAt: 'actor:riaz', duration: 0 }),
		say('riaz', 'I gave you opportunities.'),
		camShot({ from: 'marloweMotorLodge.t_camDoor', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'You gave me reasons to leave.'),
		camShot({ from: 'marloweMotorLodge.t_camDesk', lookAt: 'actor:riaz', duration: 0 }),
		say('riaz', 'Adrian. I trusted you.'),
		say('adrian', 'I know.'),
		say('riaz', 'Then explain this.'),
		say('adrian', "I can't explain it in a way that makes you like me."),
		say('riaz', 'You think the people outside will protect you?'),
		say('adrian', 'I think the truth needs to come out.'),
		say('riaz', 'Truth. Such a clean word for people who have done dirty things.'),
		camShot({ from: 'marloweMotorLodge.t_camDoor', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', "You're right about one thing. None of us gets to pretend we're clean."),

		// ---------------------------------------------------------------- [The sound of vehicles outside.]
		spawnProp('t_suv1', 't_fedSuv', 'marloweMotorLodge.t_suv1'),
		spawnProp('t_suv2', 't_fedSuv', 'marloweMotorLodge.t_suv2'),
		spawnProp('t_suv3', 't_fedSuv', 'marloweMotorLodge.t_suv3'),
		spawnActor('agentLoudspeaker', 'marloweMotorLodge.t_parkOut', { blip: false }),
		actorFace('agentLoudspeaker', 'marloweMotorLodge.t_door'),
		camShot({ from: 'marloweMotorLodge.t_camWide', lookAt: 'marloweMotorLodge.t_cmd', duration: 0, lookHeight: 1 }),
		caption('The sound of vehicles outside.', 2.5),
		say('agentLoudspeaker', 'Riaz Haddad, come out with your hands visible. The building is surrounded. Follow the instructions of the officers.'),
		camShot({ from: 'marloweMotorLodge.t_camOffice', lookAt: 'actor:sameer', duration: 0 }),
		say('sameer', 'You brought them here?'),
		say('adrian', 'The evidence brought them here.'),
		say('sameer', 'You were never family.'),
		say('adrian', 'I know.'),

		// ---------------------------------------------------------------- [Sameer moves toward the back hallway. Officers enter.]
		actorWalkTo('sameer', 'marloweMotorLodge.t_backHall', { wait: false }),
		spawnActor('park', 'marloweMotorLodge.t_inside', { blip: false }),
		spawnActor('fedAgent1', { at: 'marloweMotorLodge.t_inside', dx: -1.2 }, { blip: false }),
		spawnActor('fedAgent2', { at: 'marloweMotorLodge.t_inside', dx: 1.2 }, { blip: false }),
		spawnActor('fedAgent3', { at: 'marloweMotorLodge.t_inside', dz: 0.8 }, { blip: false }),
		sfx('door'),
		actorWalkTo('park', 'marloweMotorLodge.t_park', { wait: false }),
		actorWalkTo('fedAgent1', 'marloweMotorLodge.t_agentA', { wait: false }),
		actorWalkTo('fedAgent2', 'marloweMotorLodge.t_agentB', { wait: false }),
		actorWalkTo('fedAgent3', 'marloweMotorLodge.t_agentC', { wait: false }),
		camShot({ from: 'marloweMotorLodge.t_camDesk', lookAt: 'marloweMotorLodge.t_inside', duration: 2.6, lookHeight: 1.3 }),
		caption('Officers enter from the exterior. Everyone is told to keep their hands where they can be seen.', 3.5),
		actorShow('sameer', false),
		camRelease(0.6),
		letterbox(false),

		// ---------------------------------------------------------------- final identification and the evidence
		actorFace('park', 'player'),
		interact('actor:park', 'Identify Riaz and hand over the folder', { radius: 3, label: 'Detective Park', objective: 'identify' }),
		letterbox(true),
		camShot({ from: 'marloweMotorLodge.t_camOffice', lookAt: 'actor:park', duration: 0 }),
		caption('Adrian nods once toward Riaz, then toward the back hallway. Park takes the folder without a word.', 4),
		camShot({ from: 'marloweMotorLodge.t_camDesk', lookAt: 'actor:riaz', duration: 0 }),
		say('riaz', 'After everything\u2014'),
		say('adrian', 'It has to end.'),

		// ---------------------------------------------------------------- the choice (screenplay): all branches converge
		choice([
			{
				label: 'Stay with Lucia', value: 'lucia', then: [
					actorFace('lucia', 'player'),
					caption('Adrian steps to Lucia\'s side. An officer tells them both to stay where they are, hands visible. They do.', 4),
					caption('Lucia does not look at Riaz again. She looks at Adrian.', 3),
					meter('luciaTrust', 5),
				],
			},
			{
				label: 'Help Nia to safety, under officer direction', value: 'nia', then: [
					caption('An officer points at the door: take the clerk out to the command area, and stay there.', 3.5),
					camRelease(0.5),
					letterbox(false),
					objective('nia', 'Take Nia to the safe area, as the officer directed.'),
					actorFollowPlayer('nia'),
					goTo('marloweMotorLodge.t_safeArea', 2.2, { label: 'Safe area', objective: 'nia' }),
					actorFollowPlayer('nia', false),
					actorPlace('nia', 'marloweMotorLodge.t_niaOut'),
					actorFace('nia', 'player'),
					letterbox(true),
					camShot({ from: 'marloweMotorLodge.t_camWide', lookAt: 'actor:nia', duration: 0, lookHeight: 1 }),
					caption('Nia sits on the bumper of a federal SUV, shaking under a borrowed jacket. She is safe.', 4),
					meter('publicConsequence', 5),
				],
			},
			{
				label: 'Stay in the office and comply', value: 'comply', then: [
					caption('Adrian keeps his hands where the officers can see them and does exactly what he is told.', 4),
					meter('federalCooperation', 5),
				],
			},
		], { prompt: 'The officers are giving instructions...', flag: 'ch9_standoff', objective: 'choose' }),

		// ---------------------------------------------------------------- the same lawful resolution
		fadeOut(1.4),
		caption('Riaz Haddad looks at the officers, at Lucia, at Adrian. Then he shows his hands.', 4),
		caption('The officers move through the building room by room. Nobody fires a shot.', 3.5),
		despawn('agentLoudspeaker'),
		camRelease(0),
		letterbox(false),
		weather('clear'),
		wait(0.4),
		completeMission(),
	],
});
