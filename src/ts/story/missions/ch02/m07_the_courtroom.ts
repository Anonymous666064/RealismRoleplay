/*
 * Chapter 2 / Mission 07: THE COURTROOM   (screenplay "No Turning Back", section 4, chapter 2)
 * Location: County courthouse (the 'courtroom' set).
 * Characters: Adrian (17, the player), his defense attorney, Judge Sloane, the prosecutor, Ethan's family.
 *
 * Flow: the player walks into the courthouse with his attorney and takes his seat at the defense table; then
 * the COURTROOM CUTSCENE. Spoken lines are the screenplay's, word for word. As the screenplay asks, the outcome is
 * stated as a fictional proceeding (conviction and a custodial sentence) without naming a statute, a charge or
 * a length of sentence that would pretend one legal outcome applies everywhere.
 *
 * Saved: flags.ch2_convicted = true.
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, actorFollowPlayer, actorFace, actorAnim, actorPlace, spawnProp, playerVisible,
	interact, wait, setTimeOfDay, teleportPlayer, setFlag, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch02_m07_the_courtroom',
	file: 'ch02/m07_the_courtroom',
	title: 'The Courtroom',
	chapter: 2,
	order: 7,
	chapterTitle: 'Consequences',
	location: 'County courthouse',
	cast: ['attorney', 'sloane', 'prosecutor', 'ethansMother', 'ethansFather'],
	youngAdrian: true,
	sets: ['courtroom'],
	startAt: { at: 'courthouse.door', dz: -6 },
	marker: 'courthouse.door',   // [U] start marker (free roam: walk in, press E)
	returnTo: { at: 'courthouse.door', dz: -4 },
	objectives: [
		{ id: 'arrive', text: 'Go into the county courthouse with your attorney.' },
		{ id: 'seat', text: 'Take your seat at the defense table.' },
		{ id: 'hearing', text: 'Face the court.' },
	],
	steps: (c) => [
		setTimeOfDay(9.5),
		fadeOut(0),
		spawnActor('attorney', { at: 'courthouse.door', dz: -7, dx: 1.2 }),
		actorFollowPlayer('attorney'),
		fadeIn(1.2),
		interact('courthouse.door', 'Go inside', { radius: 3, objective: 'arrive', label: 'County courthouse' }),
		fadeOut(0.6),
		sfx('door'),
		actorFollowPlayer('attorney', false),

		// ---------------------------------------------------------------- the courtroom
		spawnProp('door', 'doorLeaf', 'courthouse.doorLeaf'),
		spawnActor('sloane', 'courthouse.judgeBench', { blip: false }),
		spawnActor('prosecutor', 'courthouse.prosecutorSeat', { anim: 'sit', blip: false }),
		spawnActor('ethansMother', 'courthouse.ethansMother', { blip: false }),
		spawnActor('ethansFather', 'courthouse.ethansFather', { blip: false }),
		actorPlace('attorney', 'courthouse.attorneySeat'),
		actorAnim('attorney', 'sit'),
		teleportPlayer('courthouse.gallery'),
		fadeIn(0.8),
		interact('courthouse.adrianSeat', 'Take your seat', { radius: 1.4, objective: 'seat', label: 'Defense table' }),
		fadeOut(0.35),
		playerVisible(false),
		spawnActor('adrian', 'courthouse.adrianSeat', { anim: 'sit', blip: false }),
		letterbox(true),

		// ---------------------------------------------------------------- COURTROOM CUTSCENE
		camShot({ from: 'courthouse.camWide', lookAt: 'actor:sloane', duration: 0, height: 0.6 }),
		fadeIn(0.8),
		wait(1.5),
		camShot({ from: 'courthouse.camJudge', lookAt: 'actor:sloane', duration: 0 }),
		say('sloane', 'This court recognizes the seriousness of the death of Ethan Cole and the lasting harm experienced by his family.'),
		actorPlace('prosecutor', 'courthouse.prosecutorStand'),
		actorAnim('prosecutor', 'idle'),
		camShot({ from: 'courthouse.camProsecutor', lookAt: 'actor:prosecutor', duration: 0 }),
		say('prosecutor', "The defendant's actions after the incident, including leaving the scene, are relevant to the court's consideration."),
		actorPlace('attorney', 'courthouse.attorneyStand'),
		actorAnim('attorney', 'idle'),
		camShot({ from: 'courthouse.camDefense', lookAt: 'actor:attorney', duration: 0 }),
		say('attorney', 'Adrian was seventeen, frightened, and inexperienced. He has acknowledged his role and has not claimed that the outcome was anything other than devastating.', { name: 'Defense Attorney' }),
		camShot({ from: 'courthouse.camJudge', lookAt: 'actor:sloane', duration: 0 }),
		say('sloane', 'Fear explains conduct. It does not erase responsibility.'),

		// Adrian looks toward Ethan's parents. Ethan's mother does not look back.
		actorFace('adrian', 'actor:ethansMother'),
		camShot({ from: 'courthouse.camParents', lookAt: 'actor:ethansMother', duration: 3.5, blend: 0.8 }),
		caption("Adrian looks toward Ethan's parents. Ethan's mother does not look back.", 3.5),
		actorFace('adrian', 'actor:sloane'),
		camShot({ from: 'courthouse.camJudge', lookAt: 'actor:sloane', duration: 0 }),
		say('sloane', "The court will consider the evidence, the defendant's age, the circumstances, and the applicable law."),

		// ---------------------------------------------------------------- the outcome (a fictional proceeding)
		fadeOut(1.6),
		camRelease(0),
		caption('Adrian Vale is convicted for his role in the death of Ethan Cole.', 3.5),
		caption('The court imposes a custodial sentence: youth custody first, then an adult facility.', 4),
		setFlag('ch2_convicted', true),
		completeObjective('hearing'),
		letterbox(false),
		wait(0.5),
		completeMission(),
	],
});
