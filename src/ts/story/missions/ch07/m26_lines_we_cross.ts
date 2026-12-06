/*
 * Chapter 7 / Mission 26: LINES WE CROSS   (screenplay "No Turning Back", section 4)
 * Locations: the warehouse district, a laundromat south of downtown, Riaz's office, the street outside Lucia's
 * building.
 * Characters: Adrian (the player), Riaz, Lucia, Sameer (and a laundromat owner).
 *
 * "[The mission consists of a series of story-driven assignments that show the escalating moral cost of Riaz's
 * demands. The player can question orders, refuse a harmful act, or gather non-operational evidence. The game
 * never turns murder, kidnapping, or trafficking into an instructional sequence.]"
 * Two assignments, each a stage direction and a three-way choice (comply / question or refuse / evidence),
 * never a method. Then Riaz's lines and Lucia's confrontation, word for word.
 * Saved: flags.ch7_assignment1 = 'complied' | 'questioned' | 'evidence',
 *        flags.ch7_assignment2 = 'complied' | 'refused' | 'evidence',
 *        flags.ch7_patternChanged = true when Adrian questioned or refused anything.
 * Meters (per choice): see the options below. Complying raises riazConfidence and publicConsequence; refusing
 * lowers riazConfidence; evidence raises federalCooperation and costs a little of Riaz's confidence.
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, choice, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, despawn, actorWalkTo, actorFace, actorAnim, actorPlace, spawnProp, playerVisible,
	objective, goTo, interact, wait, setTimeOfDay, teleportPlayer, setFlag, meter, when, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch07_m26_lines_we_cross',
	file: 'ch07/m26_lines_we_cross',
	title: 'Lines We Cross',
	chapter: 7,
	order: 26,
	chapterTitle: 'The Secret',
	location: 'Multiple city locations',
	cast: ['sameer', 'shopOwner', 'riaz', 'lucia', 'adrian'],
	sets: ['office'],
	startAt: { at: 'warehouseDistrict.gate', dx: -14, dz: 2 },
	marker: { at: 'warehouseDistrict.gate', dx: -14, dz: 2 },   // [U] start marker (free roam: walk in, press E)
	returnTo: 'luciaApartment.street',
	objectives: [
		{ id: 'warehouse', text: 'Meet Sameer in the warehouse district.' },
		{ id: 'a1', text: "Sameer's first assignment." },
		{ id: 'laundromat', text: 'Go to the laundromat south of downtown.' },
		{ id: 'a2', text: "Sameer's second assignment." },
		{ id: 'riaz', text: 'Report to Riaz.' },
		{ id: 'lucia', text: 'See Lucia.' },
	],
	steps: (c) => [
		setTimeOfDay(15.0),
		// ---------------------------------------------------------------- assignment 1: the warehouse
		spawnActor('sameer', 'warehouseDistrict.sameer'),
		spawnProp('crates', 'crates', 'warehouseDistrict.crates'),
		fadeOut(0),
		fadeIn(1.4),
		caption("Riaz's demands come one at a time now. Each one is a little more than the last.", 3.5),
		goTo('warehouseDistrict.adrian', 1.6, { label: 'Sameer', objective: 'warehouse' }),
		actorFace('sameer', 'player'),
		letterbox(true),
		camShot({ from: 'warehouseDistrict.camGate', lookAt: 'actor:sameer', duration: 0, blend: 0.6 }),
		caption('Sameer points at the crates. A van will come. Adrian is to wait with them, hand them over, and forget the driver.', 5),
		caption("He doesn't say what is inside. Adrian doesn't know, and that is the point.", 3.5),
		choice([
			{
				label: 'Do it without asking', value: 'complied', then: [
					caption('Adrian waits. The van comes and goes. He forgets the driver, the way he was told to.', 4),
					meter('riazConfidence', 4), meter('publicConsequence', 3),
				],
			},
			{
				label: "Ask what's in the crates", value: 'questioned', then: [
					caption('Sameer looks at him for a long moment, and says that is not a question people ask twice.', 4),
					caption('Adrian waits anyway. He does not ask again.', 3),
					meter('riazConfidence', -3),
					setFlag('ch7_patternChanged', true),
				],
			},
			{
				label: 'Remember the van for the investigators', value: 'evidence', then: [
					caption('Adrian waits. He forgets nothing: the van, the plate, the time, the marks stenciled on the crates.', 4.5),
					meter('federalCooperation', 5), meter('riazConfidence', -1), meter('publicConsequence', 2),
				],
			},
		], { prompt: 'What does Adrian do?', flag: 'ch7_assignment1', objective: 'a1' }),
		despawn('sameer'),
		camRelease(0.6),
		letterbox(false),

		// ---------------------------------------------------------------- assignment 2: the laundromat
		spawnActor('sameer', 'harborLaundromat.sameer'),
		spawnActor('owner', 'harborLaundromat.owner', { cast: 'shopOwner' }),
		actorFace('owner', 'harborLaundromat.adrian'),
		goTo('harborLaundromat.adrian', 1.8, { label: 'Laundromat', objective: 'laundromat' }),
		actorFace('sameer', 'actor:owner'),
		letterbox(true),
		camShot({ from: 'harborLaundromat.camDoor', lookAt: 'actor:owner', duration: 0, blend: 0.6 }),
		caption('The owner owes the family money. He has two kids and a second mortgage on the building.', 4),
		caption('Sameer wants Adrian to make him understand what happens if he is late again.', 3.5),
		choice([
			{
				label: 'Deliver the threat', value: 'complied', then: [
					caption('Adrian says what he was sent to say. The owner nods too fast. Nobody touches anybody. It does not need to happen.', 5),
					meter('riazConfidence', 4), meter('publicConsequence', 6),
				],
			},
			{
				label: 'Refuse', value: 'refused', then: [
					caption('Adrian tells Sameer he is not doing it. Not to a man in front of his own shop.', 3.5),
					caption('Sameer does it himself, quietly, and remembers who would not.', 3.5),
					meter('riazConfidence', -6), meter('publicConsequence', -1),
					setFlag('ch7_patternChanged', true),
				],
			},
			{
				label: 'Keep it calm and note the debt', value: 'evidence', then: [
					caption('Adrian keeps his voice low and gives the owner a date, not a threat. He remembers the amount, the date and who it is owed to.', 5),
					meter('federalCooperation', 4), meter('riazConfidence', -2), meter('publicConsequence', 1),
				],
			},
		], { prompt: 'Sameer is watching.', flag: 'ch7_assignment2', objective: 'a2' }),
		despawn('owner'),
		despawn('sameer'),
		camRelease(0.6),
		letterbox(false),

		// ---------------------------------------------------------------- Riaz
		goTo('riazOffice', 2.5, { label: "Riaz's office", objective: 'riaz' }),
		fadeOut(0.5),
		sfx('door'),
		spawnActor('riaz', 'riazOffice.window'),
		actorFace('riaz', 'riazOffice.adrianStand'),
		teleportPlayer('riazOffice.adrianStand'),
		letterbox(true),
		camShot({ from: 'riazOffice.camSameer', lookAt: 'actor:riaz', duration: 0, lookHeight: 1.0 }),
		fadeIn(0.6),
		when((x) => !!x.flags.ch7_patternChanged, [
			caption('Riaz already knows about every question Adrian asked.', 3),
		], [
			caption('Riaz already knows how both jobs went.', 3),
		]),
		say('riaz', 'There are people who think loyalty is a word. I think it is a pattern.'),
		camShot({ from: 'riazOffice.camVisitors', lookAt: 'player', duration: 0, lookHeight: 1.6 }),
		say('adrian', 'And if the pattern changes?'),
		camShot({ from: 'riazOffice.camSameer', lookAt: 'actor:riaz', duration: 0, lookHeight: 1.0 }),
		say('riaz', 'Then I learn why.'),
		fadeOut(1.2),
		despawn('riaz'),
		camRelease(0),
		letterbox(false),
		teleportPlayer('riazOffice.street'),
		fadeIn(1),

		// ---------------------------------------------------------------- [Later, Lucia confronts Adrian.]
		setTimeOfDay(21.0),
		spawnActor('lucia', 'luciaApartment.luciaDoorstep'),
		goTo('luciaApartment.doorstep', 1.6, { label: 'Lucia', objective: 'lucia' }),
		actorFace('lucia', 'player'),
		letterbox(true),
		camShot({ from: 'luciaApartment.camStreet', lookAt: 'actor:lucia', duration: 0, blend: 0.6, lookHeight: 1.5 }),
		say('lucia', 'You look sick.'),
		say('adrian', 'Long day.'),
		say('lucia', "Don't do that."),
		say('adrian', 'Do what?'),
		say('lucia', 'Give me a sentence that ends the conversation without answering anything.'),
		say('adrian', "I'm trying to keep you out of it."),
		say('lucia', "You don't get to decide what I can handle."),
		caption('She goes inside. She does not close the door all the way.', 3),
		actorWalkTo('lucia', { at: 'luciaApartment.doorstep', dz: -3 }, { wait: false }),
		fadeOut(2.2),
		wait(0.4),
		completeMission(),
	],
});
