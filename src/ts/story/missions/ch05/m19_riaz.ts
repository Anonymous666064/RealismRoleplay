/*
 * Chapter 5 / Mission 19: RIAZ   (screenplay "No Turning Back", section 4)
 * Location: Riaz's private office (a downtown tower; the room is the 'office' set built above it).
 * Characters: Adrian (the player), Lucia, Riaz, Sameer.
 *
 * Spoken lines are the screenplay's, word for word. The meeting ends with an offer of limited work; Adrian
 * agrees (Mission 20 opens with "You didn't have to agree"), so the choice is only HOW he agrees: for himself,
 * or for himself while leaving Lucia's answer to Lucia (section 6: respecting her choices raises her trust).
 * Adrian and Lucia are not yet trusted with anything sensitive.
 * Saved: flags.ch5_riazTerms = 'agree' | 'luciaDecides', flags.ch5_workingForRiaz = true.
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, choice, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, actorFollowPlayer, actorFace, actorAnim, actorPlace, playerVisible,
	goTo, wait, setTimeOfDay, teleportPlayer, setFlag, meter, when, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch05_m19_riaz',
	file: 'ch05/m19_riaz',
	title: 'Riaz',
	chapter: 5,
	order: 19,
	chapterTitle: 'The Underworld',
	location: "Riaz's private office",
	cast: ['lucia', 'riaz', 'sameer', 'adrian'],
	sets: ['office'],
	startAt: 'riazOffice.street',
	marker: 'riazOffice.street',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'riazOffice.street',
	objectives: [
		{ id: 'go', text: "Go to Riaz's office with Lucia." },
		{ id: 'sit', text: 'Take a seat.' },
		{ id: 'meet', text: 'Hear Riaz out.' },
		{ id: 'terms', text: "Answer Riaz's offer." },
	],
	steps: (c) => [
		// ---------------------------------------------------------------- the tower
		setTimeOfDay(14.2),
		spawnActor('lucia', { at: 'riazOffice.street', dx: -1.3 }),
		actorFollowPlayer('lucia'),
		fadeOut(0),
		fadeIn(1.4),
		goTo('riazOffice', 2.5, { label: "Riaz's office", objective: 'go' }),

		// ---------------------------------------------------------------- the office
		fadeOut(0.6),
		sfx('door'),
		actorFollowPlayer('lucia', false),
		spawnActor('riaz', 'riazOffice.riazChair', { anim: 'sit', blip: false }),
		spawnActor('sameer', 'riazOffice.sameer', { blip: false }),
		actorFace('sameer', 'riazOffice.doorIn'),
		teleportPlayer('riazOffice.doorIn'),
		actorPlace('lucia', { at: 'riazOffice.doorIn', dx: 0.7, dz: 0.2 }, 0),
		fadeIn(0.8),
		goTo('riazOffice.adrianStand', 0.9, { label: 'Chair', objective: 'sit', route: false }),
		fadeOut(0.4),
		playerVisible(false),
		spawnActor('adrian', 'riazOffice.visitorL', { anim: 'sit', blip: false }),
		actorPlace('lucia', 'riazOffice.visitorR'), actorAnim('lucia', 'sit'),
		actorFace('sameer', 'actor:adrian'),
		letterbox(true),
		camShot({ from: 'riazOffice.camDesk', lookAt: 'actor:riaz', duration: 0, lookHeight: 1.0 }),
		fadeIn(0.6),

		say('riaz', 'People come to me because they want something. Money. Safety. Influence. Sometimes all three.'),
		camShot({ from: 'riazOffice.camVisitors', lookAt: 'actor:adrian', duration: 0, lookHeight: 1.0 }),
		say('adrian', 'What do you want?'),
		camShot({ from: 'riazOffice.camDesk', lookAt: 'actor:riaz', duration: 0, lookHeight: 1.0 }),
		say('riaz', "That's a better question than most people ask."),
		camShot({ from: 'riazOffice.camSameer', lookAt: 'actor:sameer', duration: 0 }),
		say('sameer', "He wants to know whether you're worth the trouble."),
		say('riaz', 'Sameer.'),
		say('sameer', "What? I'm saving time."),
		camShot({ from: 'riazOffice.camDesk', lookAt: 'actor:riaz', duration: 0, lookHeight: 1.0 }),
		say('riaz', 'My relative has never learned to let a conversation breathe.'),
		camShot({ from: 'riazOffice.camSameer', lookAt: 'actor:sameer', duration: 0 }),
		say('sameer', 'And you have never learned to stop trusting strangers.'),
		camShot({ from: 'riazOffice.camDesk', lookAt: 'actor:riaz', duration: 0, lookHeight: 1.0 }),
		say('riaz', 'We will see.'),

		// The meeting ends with an offer to perform limited work for the organization.
		caption('The meeting ends with an offer: limited work for the organization. Nothing sensitive. Not yet.', 4.5),
		completeObjective('meet'),
		camShot({ from: 'riazOffice.camVisitors', lookAt: 'actor:adrian', duration: 0, lookHeight: 1.0 }),
		choice([
			{
				label: 'Accept the work', value: 'agree', then: [
					caption('Adrian agrees. Riaz nods once, as if the answer was never in doubt.', 3.5),
					meter('riazConfidence', 4),
				],
			},
			{
				label: 'Accept for yourself; Lucia answers for herself', value: 'luciaDecides', then: [
					caption("Adrian agrees for himself, and leaves Lucia's answer to Lucia. She gives it on her own terms.", 4.5),
					meter('luciaTrust', 5),
					meter('riazConfidence', 2),
				],
			},
		], { prompt: 'Riaz waits for an answer.', flag: 'ch5_riazTerms', objective: 'terms' }),
		setFlag('ch5_workingForRiaz', true),
		when((x) => x.meters.riazConfidence < 55, [
			camShot({ from: 'riazOffice.camSameer', lookAt: 'actor:sameer', duration: 0 }),
			caption('Sameer watches Adrian all the way to the door.', 3),
		]),
		fadeOut(1.8),
		camRelease(0),
		letterbox(false),
		wait(0.4),
		completeMission(),
	],
});
