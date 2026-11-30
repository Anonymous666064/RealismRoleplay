/*
 * story/missions/_template.ts  [H]
 * Example mission showing the mission interface. It is NOT registered (missions/index.ts is empty);
 * copy this file, rename the id / title and add it to STORY_MISSIONS to use it.
 *
 *   id          unique, stable string (saved in localStorage 'realism.story.v1')
 *   title       shown in the banner / story HUD
 *   chapter     missions are played chapter by chapter, then by `order`
 *   requires    mission ids that must be completed first (optional)
 *   objectives  initial objective list (ctx.setObjectives / ctx.objective change it later)
 *   cutscenes   named cut-scenes made of camera shots (ctx.playCutscene('intro', done))
 *   start(ctx)  called once when the mission begins
 *   update(dt, ctx)  every frame while it runs (not while paused / a menu is open); keep it cheap
 *   end(ctx, outcome)  'complete' | 'fail' | 'abort': clean up everything start() created
 */

import * as THREE from 'three';
import { StoryMission, StoryContext } from '../StoryTypes';

const MEET_AT = new THREE.Vector3(0, 0, 0);   // world position of the meeting point (example)
const tmp = new THREE.Vector3();

export const MISSION: StoryMission = {
	id: 'template_meet_contact',
	title: 'Template: Meet the contact',
	chapter: 1,
	order: 0,
	description: 'Example only. Drive to the meeting point and talk to your contact.',
	objectives: [
		{ id: 'goto', text: 'Go to the meeting point' },
		{ id: 'talk', text: 'Talk to your contact' },
		{ id: 'cash', text: 'Bring $200 (optional)', optional: true },
	],
	cutscenes: {
		intro: {
			id: 'intro', letterbox: true, skippable: true,
			shots: [
				{ pos: [20, 30, 20], lookAt: [0, 0, 0], duration: 3, caption: 'San Verano County. Somewhere near the docks.' },
				{ pos: [4, 2, 4], lookAt: [0, 1.5, 0], duration: 2.5, blend: 1.5 },
			],
		},
	},

	start(ctx: StoryContext): void
	{
		ctx.playCutscene('intro', () => ctx.banner('Go to the meeting point', 4));
		if (ctx.flags.metContactBefore) ctx.banner('Welcome back', 2);
	},

	update(dt: number, ctx: StoryContext): void
	{
		const p = ctx.player();
		if (!p) return;
		p.getWorldPosition(tmp);
		if (tmp.distanceTo(MEET_AT) < 6) ctx.objective('goto', true);
		// ... talk to the NPC, then:
		// ctx.objective('talk', true); ctx.flags.metContactBefore = true; ctx.complete();
	},

	end(ctx: StoryContext, outcome): void
	{
		// remove markers / NPCs / vehicles this mission spawned
	},
};
