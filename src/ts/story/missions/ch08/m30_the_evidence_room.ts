/*
 * Chapter 8 / Mission 30: THE EVIDENCE ROOM   (screenplay "No Turning Back", section 4, chapter 8)
 * Location: Federal field office: a secure briefing room (StorySets 't_evidenceRoom', built above the field office
 * tower) with an evidence board: photographs, dates, business records and witness statements.
 * Characters: Adrian (the player), Marcus Reed, Detective Park.
 *
 * Flow: enter -> look over the board's three columns (any order) -> Park's briefing -> Adrian hands over what he
 * has. As in the screenplay, nothing is manufactured: the player chooses how complete and how careful the hand-over
 * is (section 6, FEDERAL COOPERATION: prompt disclosure and corrected mistakes are rewarded, withholding is not).
 * The board holds records and names only: no procedure of any crime is shown.
 * Saved: flags.ch8_evidence = 'complete' | 'careful' | 'withheld'. federalCooperation +10 / +10 / -15.
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, choice, camShot, camRelease, letterbox, fadeOut, fadeIn,
	spawnActor, actorWalkTo, actorFace, actorPlace, goTo, interact, wait, setTimeOfDay,
	setFlag, meter, background, waitUntil, completeObjective, completeMission,
} from '../../StoryScript';

/** One column of the board: press E, read what is pinned there. */
function boardColumn(flag: string, at: string, prompt: string, note: string)
{
	return background([
		interact(at, prompt, { radius: 1.3, marker: false }),
		caption(note, 3.5),
		setFlag(flag, true),
	]);
}

export const MISSION: Mission = defineMission({
	id: 'ch08_m30_the_evidence_room',
	file: 'ch08/m30_the_evidence_room',
	title: 'The Evidence Room',
	chapter: 8,
	order: 30,
	chapterTitle: 'Collapse',
	location: 'Federal field office',
	cast: ['marcus', 'park'],
	sets: ['t_evidenceRoom'],
	startAt: 't_evidenceRoom.t_entry',
	marker: 'federalFieldOffice',   // [U] the federal field office (the evidence room is an interior set)
	returnTo: 'federalFieldOffice',
	objectives: [
		{ id: 'board', text: 'Go to the evidence board.' },
		{ id: 'inspect', text: 'Look over the board. (0/3)' },
		{ id: 'brief', text: 'Hear the briefing.' },
		{ id: 'give', text: 'Give them what you have.' },
	],
	steps: (c) => [
		setTimeOfDay(10),
		setFlag('ch8_boardMotel', false), setFlag('ch8_boardShipments', false), setFlag('ch8_boardWitnesses', false),
		fadeOut(0),
		spawnActor('marcus', 't_evidenceRoom.t_marcus', { blip: false }),
		spawnActor('park', { at: 't_evidenceRoom.t_park', dx: 0.4, dz: 1.2 }, { blip: false }),
		actorFace('marcus', 't_evidenceRoom.t_board'),
		actorFace('park', 't_evidenceRoom.t_board'),
		letterbox(true),
		camShot({ from: 't_evidenceRoom.t_camWide', lookAt: 't_evidenceRoom.t_board', duration: 0, lookHeight: 1.3 }),
		fadeIn(1.2),
		// The player enters a secure briefing room. A board contains photographs, dates, business records, and witness statements.
		caption('A secure briefing room. A board holds photographs, dates, business records, and witness statements.', 4),
		camRelease(0.6),
		letterbox(false),

		// ---------------------------------------------------------------- the board
		goTo('t_evidenceRoom.t_board', 1.6, { label: 'Evidence board', objective: 'board' }),
		boardColumn('ch8_boardMotel', 't_evidenceRoom.t_boardMotel', 'Look at the motel records',
			'Marlowe Motor Lodge: room ledgers, cash deposits, dates that never match the occupancy. The folder from the office is pinned here too.'),
		boardColumn('ch8_boardShipments', 't_evidenceRoom.t_boardShipments', 'Look at the shipment records',
			'Shipment records and company names. A red string runs from them to a photograph of Deputy Commissioner Holt.'),
		boardColumn('ch8_boardWitnesses', 't_evidenceRoom.t_boardWitnesses', 'Look at the witness statements',
			'Witness statements, names blacked out. Dates of incidents nobody reported at the time.'),
		waitUntil((x) =>
		{
			const f = x.flags;
			const n = (f.ch8_boardMotel ? 1 : 0) + (f.ch8_boardShipments ? 1 : 0) + (f.ch8_boardWitnesses ? 1 : 0);
			x.story.addObjective('inspect', 'Look over the board. (' + n + '/3)');
			return n >= 3;
		}),
		completeObjective('inspect'),

		// ---------------------------------------------------------------- the briefing
		actorWalkTo('park', 't_evidenceRoom.t_park'),
		actorPlace('park', 't_evidenceRoom.t_park'),
		actorFace('park', 'player'),
		actorFace('marcus', 'player'),
		letterbox(true),
		camShot({ from: 't_evidenceRoom.t_camBoard', lookAt: 'actor:park', duration: 0, blend: 0.6 }),
		say('park', 'The motel records connect the family to the financial network. The shipment records connect the network to the corrupt officials. The witness statements connect the leadership to the violence.'),
		say('adrian', 'And Riaz?'),
		say('park', 'We need evidence that ties him personally to the operation.'),
		camShot({ from: 't_evidenceRoom.t_camBoard', lookAt: 'actor:marcus', duration: 0 }),
		say('marcus', 'You have done enough to put yourself at risk. We are not asking you to manufacture anything.'),
		say('adrian', 'I can give you what I have.'),
		camShot({ from: 't_evidenceRoom.t_camBoard', lookAt: 'actor:park', duration: 0 }),
		say('park', 'Then give it to us. We will verify it.'),
		completeObjective('brief'),

		// ---------------------------------------------------------------- the hand-over (section 6: federal cooperation)
		choice([
			{
				label: 'Give them everything, as it happened', value: 'complete', then: [
					caption('Adrian lays it all on the table: names, dates, the meetings he sat in on. Nothing added, nothing left out.', 4.5),
					caption('Park writes. Marcus does not interrupt.', 2.5),
					meter('federalCooperation', 10),
				],
			},
			{
				label: "Give everything, and say what you're unsure of", value: 'careful', then: [
					caption('Adrian goes through what he has. Twice he stops: "I think it was a Tuesday. I am not sure." Park marks both.', 4.5),
					caption('"Good," Park says. "Unsure is something we can check. Invented is not."', 3.5),
					meter('federalCooperation', 10),
				],
			},
			{
				label: 'Keep part of it back', value: 'withheld', then: [
					caption('Adrian gives them some of it. Some of what he knows about Lucia, and about the jobs he took, stays with him.', 4.5),
					caption('Park looks at him a moment longer than she needs to.', 2.5),
					meter('federalCooperation', -15),
				],
			},
		], { prompt: 'Adrian hands over what he has...', flag: 'ch8_evidence', objective: 'give' }),
		wait(0.5),
		caption('Every item goes into the evidence log, to be verified.', 3),
		fadeOut(1.6),
		camRelease(0),
		letterbox(false),
		wait(0.4),
		completeMission(),
	],
});
