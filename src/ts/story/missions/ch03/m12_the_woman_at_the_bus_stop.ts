/*
 * Chapter 3 / Mission 12: THE WOMAN AT THE BUS STOP   (screenplay "No Turning Back", section 4, chapter 3)
 * Location: downtown Bellwether, the bus stop on Main Street by the laundromat. Evening, in the rain.
 * Characters: Adrian (the player), Lucia Moreno.
 *
 * Flow: rain begins while Adrian walks down Main Street -> Lucia under the bus shelter with a paper bag, a car
 * splashes water near the curb -> their first conversation -> her bus comes by full and does not stop -> names
 * -> the next bus arrives; she boards, then turns back.
 *
 * Saved: flags.ch3_metLucia = true.   Meter: luciaTrust +2 (an honest, easy first meeting).
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, despawn, actorWalkTo, actorFace, spawnProp, removeProp,
	goTo, wait, setTimeOfDay, weather, setFlag, meter, completeObjective, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch03_m12_the_woman_at_the_bus_stop',
	file: 'ch03/m12_the_woman_at_the_bus_stop',
	title: 'The Woman at the Bus Stop',
	chapter: 3,
	order: 12,
	chapterTitle: 'A Different City',
	location: 'Downtown Bellwether',
	cast: ['lucia'],
	startAt: 'downtownBusStop.start',
	marker: 'downtownBusStop.start',   // [U] start marker (free roam: walk in, press E)
	objectives: [
		{ id: 'shelter', text: 'Get out of the rain at the bus stop.' },
		{ id: 'meet', text: 'Talk to the woman at the bus stop.' },
	],
	steps: (c) => [
		setTimeOfDay(18.4),
		fadeOut(0),
		spawnProp('shelter', 'busShelter', 'downtownBusStop.shelter'),
		spawnActor('lucia', 'downtownBusStop.lucia', { blip: false }),
		fadeIn(1.2),
		// Rain begins.
		weather('rain', 0.75),
		caption('Rain begins.', 2),
		goTo('downtownBusStop.adrian', 1.4, { label: 'Bus stop', objective: 'shelter' }),

		// ---------------------------------------------------------------- Lucia under the shelter
		letterbox(true),
		camShot({ from: 'downtownBusStop.camStreet', lookAt: 'actor:lucia', duration: 0, blend: 0.8 }),
		caption('Lucia stands under the bus shelter, holding a paper bag.', 2.8),
		// A car splashes water near the curb.
		spawnProp('car', 'sedan', { at: 'downtownBusStop.splash', dx: 12 }, { heading: -Math.PI / 2, color: '#5d6d7e' }),
		wait(0.5),
		spawnProp('car', 'sedan', 'downtownBusStop.splash', { heading: -Math.PI / 2, color: '#5d6d7e' }),
		sfx('wind'),
		caption('A car splashes water near the curb.', 2.2),
		spawnProp('car', 'sedan', { at: 'downtownBusStop.splash', dx: -14 }, { heading: -Math.PI / 2, color: '#5d6d7e' }),
		wait(0.4),
		removeProp('car'),
		actorFace('lucia', 'downtownBusStop.splash'),
		camShot({ from: 'downtownBusStop.camShelter', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'Seriously?'),
		actorFace('lucia', 'player'),
		camShot({ from: 'downtownBusStop.camTwo', lookAt: 'player', duration: 0 }),
		say('adrian', 'You okay?'),
		camShot({ from: 'downtownBusStop.camShelter', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'Do I look okay?'),
		say('adrian', 'You look wet.'),
		say('lucia', 'Excellent observation.'),
		say('adrian', "I'm working on it."),
		caption('She looks at him, then laughs despite herself.', 2.8),
		say('lucia', 'You always this helpful?'),
		say('adrian', "Only when it's raining."),
		say('lucia', 'Then I hope it stops soon.'),

		// ---------------------------------------------------------------- her bus is full and does not stop
		spawnProp('bus', 'bus', 'downtownBusStop.busFar'),
		camShot({ from: 'downtownBusStop.camTwo', lookAt: 'downtownBusStop.busNear', duration: 0, lookHeight: 1.6 }),
		wait(0.8),
		spawnProp('bus', 'bus', 'downtownBusStop.busNear'),
		wait(0.6),
		spawnProp('bus', 'bus', 'downtownBusStop.busStop'),
		caption('Her bus approaches. It is full, and it does not stop.', 2.6),
		spawnProp('bus', 'bus', 'downtownBusStop.busPast'),
		wait(0.6),
		spawnProp('bus', 'bus', 'downtownBusStop.busGone'),
		wait(0.4),
		removeProp('bus'),
		camShot({ from: 'downtownBusStop.camShelter', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', "You've got to be kidding me."),
		say('adrian', 'Long day?'),
		say('lucia', 'Long month.'),
		say('adrian', 'Same.'),
		say('lucia', "That's a depressing thing to have in common with a stranger."),
		camShot({ from: 'downtownBusStop.camTwo', lookAt: 'player', duration: 0 }),
		say('adrian', 'We can start with something else.'),
		say('lucia', 'Like what?'),
		say('adrian', "I'm Adrian."),
		camShot({ from: 'downtownBusStop.camShelter', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'Lucia.'),
		setFlag('ch3_metLucia', true),
		meter('luciaTrust', 2),
		completeObjective('meet'),

		// ---------------------------------------------------------------- the next bus: she boards, then turns back
		spawnProp('bus', 'bus', 'downtownBusStop.busNear'),
		camShot({ from: 'downtownBusStop.camStreet', lookAt: 'downtownBusStop.busDoor', duration: 0, lookHeight: 1.4, blend: 0.8 }),
		wait(0.8),
		spawnProp('bus', 'bus', 'downtownBusStop.busStop'),
		caption('The next bus arrives.', 2),
		actorWalkTo('lucia', 'downtownBusStop.busDoor', { wait: true }),
		actorFace('lucia', 'player'),
		camShot({ from: 'downtownBusStop.camShelter', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'Try not to look so miserable, Adrian.'),
		camShot({ from: 'downtownBusStop.camTwo', lookAt: 'player', duration: 0 }),
		say('adrian', "I'll work on that."),
		despawn('lucia'),
		camShot({ from: 'downtownBusStop.camStreet', lookAt: 'downtownBusStop.busStop', duration: 1.2, lookHeight: 1.5 }),
		spawnProp('bus', 'bus', 'downtownBusStop.busPast'),
		wait(0.6),
		spawnProp('bus', 'bus', 'downtownBusStop.busGone'),
		wait(0.5),
		removeProp('bus'),
		camShot({ from: 'downtownBusStop.camTwo', lookAt: 'player', duration: 2.5, blend: 1 }),
		fadeOut(1.6),
		camRelease(0),
		letterbox(false),
		wait(0.3),
		completeMission(),
	],
});
