/*
 * Chapter 5 / Mission 20: THE PRICE OF BELONGING   (screenplay "No Turning Back", section 4)
 * Location: the city nightlife district (outside the club; a car parked on the curb).
 * Characters: Adrian (the player), Lucia, Riaz's associate (and a stranger he meets).
 *
 * "[After a tense job, Adrian and Lucia sit in a parked car.]" The job is kept abstract: Adrian stands at a
 * side door while Riaz's associate talks to a stranger; nothing that changes hands is shown or named. Then the
 * scene in the car, word for word. No choice in this mission.
 * Saved: flags.ch5_firstJob = true, flags.ch5_complete = true. Meters: publicConsequence +2 (the job).
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, camShot, camRelease, letterbox, fadeOut, fadeIn, silence,
	spawnActor, despawn, actorWalkTo, actorFollowPlayer, actorFace, actorAnim, actorPlace, playerVisible, spawnProp,
	goTo, wait, setTimeOfDay, teleportPlayer, setFlag, meter, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch05_m20_price_of_belonging',
	file: 'ch05/m20_price_of_belonging',
	title: 'The Price of Belonging',
	chapter: 5,
	order: 20,
	chapterTitle: 'The Underworld',
	location: 'City nightlife district',
	cast: ['lucia', 'riazAssociate', 'buyer', 'adrian'],
	startAt: 'nightlifeDistrict.arrive',
	marker: 'nightlifeDistrict.arrive',   // [U] start marker (free roam: walk in, press E)
	objectives: [
		{ id: 'door', text: "Meet Riaz's associate at the club's side door." },
		{ id: 'watch', text: 'Keep watch while he talks.' },
		{ id: 'car', text: 'Get back to the car where Lucia is waiting.' },
	],
	steps: (c) => [
		setTimeOfDay(23.4),
		spawnProp('car', 'openSedan', 'nightlifeDistrict.car', { color: '#3c4a57' }),
		spawnActor('lucia', 'nightlifeDistrict.lucia'),
		actorFace('lucia', 'player'),
		spawnActor('associate', 'nightlifeDistrict.associate', { cast: 'riazAssociate' }),
		letterbox(true),
		fadeOut(0),
		camShot({ from: 'nightlifeDistrict.camStreet', lookAt: 'nightlifeDistrict.front', duration: 0, lookHeight: 2 }),
		fadeIn(1.5),
		camShot({ from: 'nightlifeDistrict.camStreet', to: { at: 'nightlifeDistrict.camStreet', dx: 6, dy: -5 }, lookAt: 'nightlifeDistrict.sideDoor', duration: 4, ease: 'inOut' }),
		caption('A job for Riaz. Lucia waits by the car.', 3),
		camRelease(0.8),
		letterbox(false),

		// ---------------------------------------------------------------- the tense job (abstract)
		goTo('nightlifeDistrict.adrianSide', 1.8, { label: 'Side door', objective: 'door' }),
		actorFace('associate', 'player'),
		caption('The associate gives Adrian a look and a nod. Stand there. Say nothing.', 3.5),
		spawnActor('buyer', 'nightlifeDistrict.buyer', { blip: false }),
		actorFace('associate', 'actor:buyer'),
		actorFace('buyer', 'actor:associate'),
		letterbox(true),
		camShot({ from: 'nightlifeDistrict.camSide', lookAt: 'actor:associate', duration: 0, blend: 0.6 }),
		completeObjective('watch'),
		caption('The two men talk too quietly to hear. Adrian watches the alley, and the street, and the people on it.', 4.5),
		silence(true, 0.3),
		caption('A car slows at the mouth of the alley. It keeps going.', 3),
		silence(false),
		caption('Whatever needed to happen happens out of sight. The stranger leaves first.', 3.5),
		actorWalkTo('buyer', { at: 'nightlifeDistrict.buyer', dx: 10, dz: 6 }, { wait: false }),
		wait(1.5),
		despawn('buyer'),
		actorFace('associate', 'player'),
		caption('The associate tells Adrian he did fine. Then he goes back inside.', 3),
		despawn('associate'),
		camRelease(0.6),
		letterbox(false),
		meter('publicConsequence', 2),
		setFlag('ch5_firstJob', true),

		// ---------------------------------------------------------------- the parked car
		actorPlace('lucia', 'nightlifeDistrict.lucia'),
		goTo('nightlifeDistrict.car', 2.6, { label: 'Car', objective: 'car' }),
		fadeOut(0.6),
		playerVisible(false),
		spawnActor('adrian', 'nightlifeDistrict.adrianSeat', { anim: 'sit', blip: false }),
		actorPlace('lucia', 'nightlifeDistrict.luciaSeat'), actorAnim('lucia', 'sit'),
		letterbox(true),
		camShot({ from: 'nightlifeDistrict.camCar', lookAt: 'actor:lucia', duration: 0, height: 1.1, lookHeight: 0.9 }),
		silence(true, 0.25),
		fadeIn(1.2),
		// [After a tense job, Adrian and Lucia sit in a parked car. The radio plays quietly.]
		caption('[The radio plays quietly.]', 2.5),
		say('lucia', "You didn't have to agree."),
		camShot({ from: 'nightlifeDistrict.camCar', lookAt: 'actor:adrian', duration: 0, height: 1.1, lookHeight: 0.9 }),
		say('adrian', 'I know.'),
		camShot({ from: 'nightlifeDistrict.camCar', lookAt: 'actor:lucia', duration: 0, height: 1.1, lookHeight: 0.9 }),
		say('lucia', 'Then why did you?'),
		camShot({ from: 'nightlifeDistrict.camCar', lookAt: 'actor:adrian', duration: 0, height: 1.1, lookHeight: 0.9 }),
		say('adrian', 'Money. Options. Maybe I thought I could keep it contained.'),
		camShot({ from: 'nightlifeDistrict.camCar', lookAt: 'actor:lucia', duration: 0, height: 1.1, lookHeight: 0.9 }),
		say('lucia', 'People say that right before things stop being contained.'),
		say('adrian', 'You want out?'),
		say('lucia', "I want choices. There's a difference."),
		camShot({ from: 'nightlifeDistrict.camCar', lookAt: 'actor:adrian', duration: 0, height: 1.1, lookHeight: 0.9 }),
		say('adrian', 'Then we keep our choices.'),
		camShot({ from: { at: 'nightlifeDistrict.car', dx: 0, dz: 7, dy: 1.5 }, lookAt: 'nightlifeDistrict.car', duration: 0 }),
		say('lucia', 'We keep telling ourselves that.'),
		camShot({ from: { at: 'nightlifeDistrict.car', dx: 0, dz: 7, dy: 1.5 }, to: { at: 'nightlifeDistrict.car', dx: 0, dz: 14, dy: 5 }, lookAt: 'nightlifeDistrict.car', duration: 5, ease: 'inOut' }),
		fadeOut(2.5),
		silence(false),
		setFlag('ch5_complete', true),
		completeMission(),
	],
});
