/*
 * Chapter 8 / Mission 32: NO ONE LEAVES ALONE   (screenplay "No Turning Back", section 4, chapter 8)
 * Location: Lucia's temporary apartment (building near 770, 284). Characters: Adrian (the player), Lucia.
 *
 * Flow: night -> walk to her door -> knock -> Lucia opens the door, Adrian stays outside -> "Then tell me
 * everything." -> the player chooses how honestly he tells it (section 6: trust grows when he tells the truth and
 * respects her choices) -> the rest of the scene as written -> the relationship path is set for the endings.
 * Every spoken line is the screenplay's text, word for word. The telling itself is a stage direction (captions).
 * Meters: everything, unsoftened +10 luciaTrust / softened -15; agreeing that she decides with him +5.
 * Saved: flags.ch8_toldLucia = 'everything' | 'softened'; flags.ch8_luciaPath (endings.ts luciaPath()).
 */

import { Mission } from '../../StoryTypes';
import {
	defineMission, say, caption, choice, camShot, camRelease, letterbox, fadeOut, fadeIn, sfx,
	spawnActor, despawn, actorFace, goTo, interact, wait, setTimeOfDay, run,
	setFlag, meter, completeObjective, completeMission,
} from '../../StoryScript';
import { luciaPath } from './endings';

export const MISSION: Mission = defineMission({
	id: 'ch08_m32_no_one_leaves_alone',
	file: 'ch08/m32_no_one_leaves_alone',
	title: 'No One Leaves Alone',
	chapter: 8,
	order: 32,
	chapterTitle: 'Collapse',
	location: "Lucia's temporary apartment",
	cast: ['lucia'],
	startAt: 'luciaTempApartment.t_street',
	marker: 'luciaTempApartment.t_street',   // [U] start marker (free roam: walk in, press E)
	returnTo: 'luciaTempApartment.t_street',
	objectives: [
		{ id: 'go', text: "Go to Lucia's door." },
		{ id: 'knock', text: 'Knock.' },
		{ id: 'tell', text: 'Tell her the truth.' },
	],
	steps: (c) => [
		setTimeOfDay(22),
		fadeIn(1),
		goTo('luciaTempApartment.t_adrian', 1.8, { label: "Lucia's door", objective: 'go' }),
		interact('luciaTempApartment.t_adrian', 'Knock', { radius: 1.8, marker: false, objective: 'knock' }),
		sfx('knock3'),
		wait(1.4),
		sfx('door'),
		spawnActor('lucia', 'luciaTempApartment.t_lucia', { blip: false }),
		actorFace('lucia', 'player'),
		letterbox(true),
		// [Lucia opens the door. Adrian stands outside.]
		camShot({ from: 'luciaTempApartment.t_camLucia', lookAt: 'actor:lucia', duration: 0, blend: 0.5 }),
		say('lucia', 'I said I needed time.'),
		camShot({ from: 'luciaTempApartment.t_cam', lookAt: 'player', duration: 0 }),
		say('adrian', "I know. I'm not asking you to forgive me tonight."),
		camShot({ from: 'luciaTempApartment.t_camLucia', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'Then why are you here?'),
		camShot({ from: 'luciaTempApartment.t_cam', lookAt: 'player', duration: 0 }),
		say('adrian', "Because Riaz knows something is wrong. The investigation is moving. I don't want you caught between us."),
		camShot({ from: 'luciaTempApartment.t_camLucia', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'You keep saying "I don\'t want." What do you want?'),
		camShot({ from: 'luciaTempApartment.t_cam', lookAt: 'player', duration: 0 }),
		say('adrian', 'I want to tell you the truth and let you decide.'),
		camShot({ from: 'luciaTempApartment.t_camLucia', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'Then tell me everything.'),

		// ---------------------------------------------------------------- the telling (section 6: Lucia trust)
		camShot({ from: 'luciaTempApartment.t_camWide', lookAt: 'actor:lucia', duration: 0, blend: 0.8, lookHeight: 1.3 }),
		choice([
			{
				label: "Tell her everything. Don't soften it.", value: 'everything', then: [
					caption('Adrian explains the cooperation agreement, his criminal involvement, and the risks.', 4),
					caption('Lucia asks questions. He answers without minimizing.', 3.5),
					meter('luciaTrust', 10),
				],
			},
			{
				label: 'Tell her, but spare her the worst of it', value: 'softened', then: [
					caption('Adrian explains the cooperation agreement and the risks. When she asks about what he did, he gives her the short version.', 4.5),
					caption('Lucia notices. She lets it go, for now.', 3),
					meter('luciaTrust', -15),
				],
			},
		], { prompt: 'Then tell me everything.', flag: 'ch8_toldLucia', objective: 'tell' }),

		camShot({ from: 'luciaTempApartment.t_camLucia', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'I am angry.'),
		say('adrian', 'You should be.'),
		say('lucia', "I still love you. That doesn't mean I trust you yet."),
		say('adrian', 'I understand.'),
		say('lucia', 'If we do this, we do it with the lawyers and the investigators. No secret plan. No more deciding for me.'),
		camShot({ from: 'luciaTempApartment.t_cam', lookAt: 'player', duration: 0 }),
		say('adrian', 'Agreed.'),
		meter('luciaTrust', 5),               // section 6: he respects her choices
		camShot({ from: 'luciaTempApartment.t_camLucia', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', 'And if I say stop?'),
		camShot({ from: 'luciaTempApartment.t_cam', lookAt: 'player', duration: 0 }),
		say('adrian', 'We stop and speak to the people responsible for keeping us safe.'),
		camShot({ from: 'luciaTempApartment.t_camLucia', lookAt: 'actor:lucia', duration: 0 }),
		say('lucia', "Then let's finish this the right way."),

		// ---------------------------------------------------------------- the relationship path (endings.ts)
		run((x) => { x.flags.ch8_luciaPath = luciaPath(x); }),
		camShot({ from: 'luciaTempApartment.t_camWide', lookAt: 'luciaTempApartment.t_adrian', duration: 2.5, blend: 1 }),
		fadeOut(1.5),
		despawn('lucia'),
		camRelease(0),
		letterbox(false),
		wait(0.3),
		completeMission(),
	],
});
