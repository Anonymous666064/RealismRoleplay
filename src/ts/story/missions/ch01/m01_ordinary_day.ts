/*
 * Chapter 1 / Mission 01: AN ORDINARY DAY   (screenplay "No Turning Back", section 4)
 * Location: Westbrook, residential district (the west residential grid around Willow Lane 1 and 1st Avenue).
 * Characters: Adrian (17, the player), Ethan, the corner store cashier.
 *
 * Flow: opening aerial shot -> Ethan on the sedan's hood (dialogue) -> walk with Ethan to the corner store
 * (pick one optional topic on the way) -> cashier scene -> walk to the old property at the end of the block -> fade.
 * Every line below is the screenplay's text, word for word. Edit lines / positions here; places live in
 * StoryLocations.ts ('westbrook', 'cornerStore', 'vacantHouse').
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, walkSay, choice, camShot, camRelease, letterbox, fadeOut, fadeIn, titleCard,
	spawnActor, despawn, actorFollowPlayer, actorFace, actorAnim, actorPlace, spawnProp,
	goTo, interact, wait, setTimeOfDay, teleportPlayer, setFlag, completeObjective, completeMission, caption,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch01_m01_ordinary_day',
	file: 'ch01/m01_ordinary_day',
	title: 'An Ordinary Day',
	chapter: 1,
	order: 1,
	chapterTitle: 'The Accident',
	location: 'Westbrook, residential district',
	cast: ['ethan', 'cashier'],
	youngAdrian: true,
	startAt: 'westbrook.playerStart',
	marker: 'westbrook.playerStart',   // [U] start marker (free roam: walk in, press E)
	objectives: [
		{ id: 'walk', text: 'Walk with Ethan through the neighborhood.' },
		{ id: 'store', text: 'Stop at the corner store.' },
		{ id: 'topic', text: 'Choose one of three optional conversation topics.', optional: true },
		{ id: 'property', text: 'Continue to the old residential property.' },
	],
	steps: (c) => [
		// ---------------------------------------------------------------- opening cutscene
		setTimeOfDay(16.6),                                   // late afternoon
		spawnProp('sedan', 'sedan', 'westbrook.sedan'),
		spawnActor('ethan', 'prop:sedan.hood', { anim: 'sit', perch: true }),   // [U] on the real hood (car.glb), legs over the bumper
		letterbox(true),
		fadeOut(0),
		titleCard('CHAPTER 1', 'The Accident', 3),
		camShot({ from: 'westbrook.aerialFrom', to: 'westbrook.aerialTo', lookAt: 'westbrook.sedan', duration: 0, height: 0 }),
		fadeIn(1.5),
		// A slow aerial view of Westbrook. Late-afternoon sun reflects off parked cars.
		camShot({ from: 'westbrook.aerialFrom', to: 'westbrook.aerialTo', lookAt: 'westbrook.sedan', duration: 7, height: 0, lookHeight: 0 }),
		// Street level. Ethan sits on the hood of an old sedan, tapping his shoe against the bumper. Adrian approaches.
		camShot({ from: { at: 'westbrook.sedan', dx: 3.6, dz: -2.4 }, lookAt: 'actor:ethan', duration: 2.5, height: 1.4, lookHeight: 1.0 }),
		teleportPlayer('westbrook.adrianMeet'),
		camShot({ from: { at: 'westbrook.adrianMeet', dx: 2.4, dz: 2.2 }, lookAt: 'actor:ethan', duration: 0, lookHeight: 1.1 }),

		say('ethan', 'There he is. The busiest man in Westbrook.'),
		say('adrian', 'You said three-thirty.'),
		say('ethan', 'It is three-thirty.'),
		say('adrian', "It's three-forty."),
		say('ethan', "That's basically three-thirty."),
		say('adrian', "That's not how time works."),
		say('ethan', 'You ever think about being less annoying?'),
		say('adrian', 'Not once.'),
		caption('They laugh. Ethan hops off the hood.', 2),
		actorAnim('ethan', 'idle'),
		actorPlace('ethan', { at: 'westbrook.ethanHood', dx: 0.9 }),
		actorFace('ethan', 'player'),
		say('ethan', "My cousin says he's selling his car."),
		say('adrian', 'Your cousin says a lot of things.'),
		say('ethan', "This time I'm serious. It's a black Mustang. Needs a little work."),
		say('adrian', 'How much work?'),
		say('ethan', 'Depends what you mean by "work."'),
		say('adrian', 'Does it start?'),
		say('ethan', 'Sometimes.'),
		say('adrian', 'Does it stop?'),
		say('ethan', "That's a separate conversation."),
		say('adrian', "You're buying a death trap."),
		say('ethan', "I'm buying a dream."),
		camRelease(0.8),
		letterbox(false),

		// ---------------------------------------------------------------- gameplay: walk to the corner store
		actorFollowPlayer('ethan'),
		goTo('cornerStore.door', 3.5, {
			label: 'Corner store',
			objective: 'store',
			during: [
				wait(4),
				choice([
					{
						label: 'Future plans', value: 'future', then: [
							walkSay('ethan', 'You ever think about leaving this place?'),
							walkSay('adrian', 'Sometimes.'),
							walkSay('ethan', 'Where would you go?'),
							walkSay('adrian', "I don't know. Somewhere quiet."),
							walkSay('ethan', "That's your whole plan? Somewhere quiet?"),
							walkSay('adrian', 'Sounds pretty good.'),
							walkSay('ethan', "I'm going somewhere with a beach. And a car that actually works."),
							walkSay('adrian', "You don't even like the beach."),
							walkSay('ethan', 'I like the idea of the beach.'),
							walkSay('adrian', "That's different."),
							walkSay('ethan', 'Exactly.'),
						],
					},
					{
						label: 'Family', value: 'family', then: [
							walkSay('ethan', "Your mom still asking what you're doing after school?"),
							walkSay('adrian', 'Every day.'),
							walkSay('ethan', 'What do you tell her?'),
							walkSay('adrian', "That I haven't figured it out."),
							walkSay('ethan', "You should tell her you're going to be rich."),
							walkSay('adrian', "She'd ask how."),
							walkSay('ethan', 'Details ruin everything.'),
						],
					},
					// The screenplay writes out two topics; the third option is to walk on in silence.
					{ label: 'Walk in silence', value: 'silence' },
				], { prompt: 'Talk about...', flag: 'ch1_topic', walk: true, objective: 'topic' }),
			],
		}),
		completeObjective('walk'),

		// ---------------------------------------------------------------- at the corner store
		interact('cornerStore.door', 'Go inside', { radius: 3 }),
		fadeOut(0.5),
		actorFollowPlayer('ethan', false),
		spawnActor('cashier', 'cornerStore.cashier', { blip: false }),
		teleportPlayer('cornerStore.adrianCounter'),
		actorPlace('ethan', 'cornerStore.ethanCounter'),
		actorFace('ethan', 'actor:cashier'),
		actorFace('cashier', 'player'),
		letterbox(true),
		camShot({ from: 'cornerStore.camCounter', lookAt: 'actor:cashier', duration: 0, height: 0.6 }),
		fadeIn(0.5),
		say('cashier', 'You two buying anything?'),
		say('ethan', 'Maybe. You got those sour candies?'),
		say('cashier', 'Same ones you bought yesterday.'),
		say('ethan', 'Consistency is important.'),
		camShot({ from: 'cornerStore.camCounter', lookAt: 'actor:ethan', duration: 0, height: 0.6 }),
		say('adrian', 'He eats like a six-year-old.'),
		say('cashier', 'Then he should pay like an adult.'),
		caption('The cashier laughs. Ethan buys two drinks.', 2.5),
		setFlag('ch1_ethanBoughtDrinks', true),

		// ---------------------------------------------------------------- mission transition: toward the old property
		fadeOut(0.6),
		camRelease(0),
		letterbox(false),
		despawn('cashier'),
		teleportPlayer('cornerStore.exit'),
		actorPlace('ethan', { at: 'cornerStore.exit', dx: 1.2 }),
		actorFollowPlayer('ethan'),
		fadeIn(0.6),
		goTo('vacantHouse.yard', 4, {
			label: 'The old property',
			objective: 'property',
			during: [
				wait(2),
				walkSay('ethan', 'Heard the people who lived here moved out.'),
				walkSay('adrian', 'Who told you?'),
				walkSay('ethan', 'My cousin.'),
				walkSay('adrian', 'Your cousin also has a Mustang that doesn\'t stop.'),
				walkSay('ethan', 'You question everything.'),
				walkSay('adrian', 'Usually for a reason.'),
			],
		}),
		fadeOut(1.6),
		wait(0.6),
		completeMission(),
	],
});
