/*
 * Chapter 9 / Mission 34: THE ARRESTS   (screenplay "No Turning Back", section 4, chapter 9)
 * Location: Motel exterior and the temporary command area (federal SUVs in the Marlowe Motor Lodge lot).
 * Characters: Adrian (the player), Lucia, Riaz, Sameer, Farah, agents, Nia, Marcus, Detective Park.
 *
 * Arrests: the game's cuff system (RealismTaserCuffs) works on the player's weapon wheel against world Characters;
 * story actors are not Characters, so the arrests are staged with actor walks (an agent at each prisoner's back,
 * hands behind them, stated in a caption). Nothing tactical is shown.
 *
 * Flow: wait at the command area -> Riaz is escorted out and stops beside Adrian -> Sameer is brought out
 * separately; Farah answers him from the tape -> Lucia stands beside Adrian and takes his hand.
 * Every spoken line is the screenplay's text, word for word.
 * Saved: flags.ch9_arrests = true.
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, camShot, camRelease, letterbox, fadeOut, fadeIn,
	spawnActor, despawn, actorWalkTo, actorFace, actorPlace, spawnProp, when,
	goTo, interact, wait, setTimeOfDay, weather, setFlag, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch09_m34_the_arrests',
	file: 'ch09/m34_the_arrests',
	title: 'The Arrests',
	chapter: 9,
	order: 34,
	chapterTitle: 'The Last Night',
	location: 'Motel exterior and temporary command area',
	cast: ['lucia', 'riaz', 'sameer', 'farah', 'nia', 'marcus', 'park', 'fedAgent1', 'fedAgent2', 'fedAgent3'],
	startAt: 'marloweMotorLodge.t_door',
	marker: 'marloweMotorLodge.t_door',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'marloweMotorLodge.t_cmd',
	objectives: [
		{ id: 'wait', text: 'Wait at the command area while officers secure the property.' },
		{ id: 'lucia', text: 'Stand with Lucia.' },
	],
	steps: (c) => [
		setTimeOfDay(23.5),
		weather('rain', 0.35),
		fadeOut(0),
		spawnProp('t_suv1', 't_fedSuv', 'marloweMotorLodge.t_suv1'),
		spawnProp('t_suv2', 't_fedSuv', 'marloweMotorLodge.t_suv2'),
		spawnProp('t_suv3', 't_fedSuv', 'marloweMotorLodge.t_suv3'),
		spawnActor('marcus', 'marloweMotorLodge.t_marcus', { blip: false }),
		spawnActor('park', 'marloweMotorLodge.t_parkOut', { blip: false }),
		spawnActor('nia', 'marloweMotorLodge.t_niaOut', { blip: false }),
		spawnActor('lucia', 'marloweMotorLodge.t_luciaOut', { blip: false }),
		spawnActor('fedAgent2', { at: 'marloweMotorLodge.t_door', dx: 2.2, dz: 1.5 }, { blip: false }),
		actorFace('fedAgent2', 'marloweMotorLodge.t_door'),
		fadeIn(1.2),
		caption('Officers secure the property.', 2.5),
		when((x) => x.flags.ch9_standoff === 'nia',
			[caption('Nia is still at the command area, where Adrian left her.', 3)],
			[caption('Someone has put a jacket around Nia at the command area.', 3)]),
		goTo('marloweMotorLodge.t_adrianOut', 1.6, { label: 'Command area', objective: 'wait' }),

		// ---------------------------------------------------------------- Riaz is escorted out
		letterbox(true),
		spawnActor('riaz', 'marloweMotorLodge.t_door', { blip: false }),
		spawnActor('fedAgent1', { at: 'marloweMotorLodge.t_door', dz: -1.0 }, { blip: false }),
		camShot({ from: 'marloweMotorLodge.t_camArrest', lookAt: 'actor:riaz', duration: 0, blend: 0.6 }),
		actorWalkTo('fedAgent1', { at: 'marloweMotorLodge.t_riazStop', dx: 0.9 }, { wait: false }),
		actorWalkTo('riaz', 'marloweMotorLodge.t_riazStop'),
		caption('Riaz is escorted out, his hands cuffed behind him. He stops beside Adrian.', 3.5),
		actorFace('riaz', 'player'),
		say('riaz', 'You think you won?'),
		say('adrian', 'No.'),
		say('riaz', 'Then what do you think happened?'),
		say('adrian', 'I stopped helping you.'),
		say('riaz', "That's not the same as being free."),
		say('adrian', "Maybe not. But it's a beginning."),
		actorWalkTo('fedAgent1', 'marloweMotorLodge.t_suv1', { wait: false }),
		actorWalkTo('riaz', 'marloweMotorLodge.t_suv1', { wait: false }),
		camShot({ from: 'marloweMotorLodge.t_camWide', lookAt: 'actor:riaz', duration: 3, lookHeight: 1, blend: 1 }),
		despawn('riaz'),
		despawn('fedAgent1'),

		// ---------------------------------------------------------------- [Sameer is brought out separately.]
		spawnActor('sameer', 'marloweMotorLodge.t_door', { blip: false }),
		spawnActor('fedAgent3', { at: 'marloweMotorLodge.t_door', dz: -1.0 }, { blip: false }),
		spawnActor('farah', 'marloweMotorLodge.t_farah', { blip: false }),
		actorWalkTo('fedAgent3', { at: 'marloweMotorLodge.t_sameerOut', dx: 0.8 }, { wait: false }),
		actorWalkTo('sameer', 'marloweMotorLodge.t_sameerOut'),
		actorFace('sameer', 'player'),
		camShot({ from: 'marloweMotorLodge.t_camArrest', lookAt: 'actor:sameer', duration: 0, blend: 0.5 }),
		say('sameer', 'You ruined everything.'),
		actorFace('sameer', 'actor:farah'),
		camShot({ from: 'marloweMotorLodge.t_camArrest', lookAt: 'actor:farah', duration: 0, blend: 0.6 }),
		say('farah', 'No, Sameer. We did that ourselves.'),
		actorWalkTo('fedAgent3', 'marloweMotorLodge.t_sameerCar', { wait: false }),
		actorWalkTo('sameer', 'marloweMotorLodge.t_sameerCar', { wait: false }),
		wait(2.5),
		despawn('sameer'),
		despawn('fedAgent3'),
		camRelease(0.6),
		letterbox(false),

		// ---------------------------------------------------------------- [Lucia stands beside Adrian.]
		actorFace('lucia', 'player'),
		interact('actor:lucia', 'Stand with Lucia', { radius: 2.2, label: 'Lucia', objective: 'lucia' }),
		actorPlace('lucia', 'marloweMotorLodge.t_luciaOut'),
		letterbox(true),
		camShot({ from: 'marloweMotorLodge.t_camArrest', lookAt: 'actor:lucia', duration: 0, lookHeight: 1.2 }),
		caption('Lucia stands beside Adrian. She takes his hand, but neither smiles.', 4),
		setFlag('ch9_arrests', true),
		camShot({ from: 'marloweMotorLodge.t_camArrest', to: 'marloweMotorLodge.t_camWide', lookAt: 'actor:lucia', duration: 4, lookHeight: 1, ease: 'inOut' }),
		fadeOut(1.4),
		camRelease(0),
		letterbox(false),
		weather('clear'),
		wait(0.3),
		completeMission(),
	],
});
