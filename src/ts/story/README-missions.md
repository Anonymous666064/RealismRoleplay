# Story missions: how to write and edit one

"No Turning Back" (screenplay: /workspace/story/screenplay.txt) runs as scripted missions. Each mission is
one file holding all of its own dialogue, objectives, camera shots, spawns and actions, written as a plain
list of steps. To fix a line or a position, edit that one file.

```
src/ts/story/
  StoryMode.ts        progression, save ('realism.story.v1'), menus, objectives panel, abort, meters
  StoryDirector.ts    runs a mission's steps (dialogue UI, camera, actors, waypoint, phone, rain...)
  StoryScript.ts      the step builders you write missions with  <- the mission API
  StoryTypes.ts       types (Mission, Step, At, SayOpts, ChoiceOption, CamShot, CastEntry, StoryMeters)
  StoryLocations.ts   the screenplay's places mapped onto San Verano County  <- add places here
  StorySets.ts        cheap interior sets (interview room, courtroom, cell...) and props
  StoryActors.ts      cast actors (models from realism-config.js story.cast)
  StoryUI.ts          DOM UI (dialogue box, choices, letterbox, cards, objectives panel)
  missions/index.ts   the registry (play order)
  missions/chNN/mNN_<slug>.ts   one mission per file
```

## 1. A mission file

`missions/ch02/m05_<slug>.ts` (copy a chapter 1 file to start):

```ts
/*
 * Chapter 2 / Mission 05: <TITLE>   (screenplay section ..., lines ...)
 * Locations: ...   Characters: ...
 */
import { Mission } from '../../StoryTypes';
import {
	defineMission, say, walkSay, choice, caption, titleCard, camShot, camRelease, letterbox, fadeOut, fadeIn,
	spawnActor, despawn, actorWalkTo, actorFollowPlayer, actorFace, actorAnim,
	objective, completeObjective, goTo, interact, phoneCall, wait, setTimeOfDay, weather,
	teleportPlayer, giveMoney, setFlag, meter, when, completeMission,
} from '../../StoryScript';

export const MISSION: Mission = defineMission({
	id: 'ch02_m05_slug',             // saved in the player's progress: never rename after release
	file: 'ch02/m05_slug',
	title: 'Mission Title',
	chapter: 2,
	order: 5,                         // global mission number
	chapterTitle: 'Consequences',
	location: 'Bus terminal',
	cast: ['lucia'],                  // cast ids used (preloaded)
	sets: [],                         // StorySets built before the player is placed, e.g. ['interviewRoom']
	startAt: 'busTerminal',           // optional: where the player starts
	marker: 'busTerminal.arrive',     // [U] start marker in free roam (a real outdoor place, never inside a set; see below)
	// reward: 750,                   // [U] optional fixed payout (default: a stable random story.reward.min..max)
	// returnTo: 'busTerminal.door',  // only used when the mission ends inside a set, or is aborted / failed
	objectives: [
		{ id: 'meet', text: 'Meet Lucia at the terminal.' },
		{ id: 'talk', text: 'Talk to Lucia.', optional: true },
	],
	steps: (c) => [
		setTimeOfDay(19), weather('rain', 0.6),
		letterbox(true), fadeIn(1.5),
		titleCard('CHAPTER 2', 'CONSEQUENCES', 3),
		caption('THREE YEARS LATER', 3),
		camShot({ from: 'busTerminal.camWide', lookAt: 'actor:lucia', duration: 4, ease: 'inOut' }),
		letterbox(false), camRelease(),

		spawnActor('lucia', 'busTerminal.bench', { anim: 'sit' }),
		goTo('busTerminal.bench', 3, { objective: 'meet', label: 'Lucia' }),   // yellow waypoint + route + 3D marker
		say('lucia', 'You came.'),
		say('adrian', 'I said I would.'),
		choice([
			{ label: 'Ask about her brother', value: 'brother', then: [ say('lucia', '...'), meter('luciaTrust', 5) ] },
			{ label: 'Say nothing', value: 'quiet' },
		], { flag: 'ch2_luciaTopic' }),
		when((x) => x.flags.ch2_luciaTopic === 'brother', [ completeObjective('talk') ]),
		completeMission(),
	],
});
```

Rules of thumb:
- Spoken lines are the screenplay's, word for word. Speaker ids are cast ids; `adrian` is the player.
- Every objective id must be completed by the end (`goTo/interact { objective }` or `completeObjective`),
  or be `optional: true`. The test fails otherwise.
- Never touch police, NPC traffic or the player's wanted state: the runtime suppresses free roam while a
  mission runs and restores everything on abort or fail.
- No per-frame code in a mission. If you need logic, use `run((c) => [...steps])`, `when(cond, then, else)`
  or `waitUntil(cond)`.

## 2. Steps (StoryScript.ts)

Positions are `At`: a location id (`'cornerStore'`), a point (`'cornerStore.cashier'`), an actor
(`'actor:ethan'`), `'player'`, a world `[x, z]` / `[x, y, z]`, or an offset `{ at: 'westbrook.ethanHood', dx, dy, dz }`.

| Step | What it does |
|---|---|
| `say(who, text, { auto?, walk?, name?, actor? })` | Dialogue box. Advances with E / Space / click, or after `auto` seconds |
| `walkSay(who, text)` | A line while the player keeps control (auto-advances) |
| `choice([{ label, then?, value?, when? }], { prompt?, flag?, walk?, objective? })` | Options; `value` saved as `flags[flag]` |
| `caption(text, sec)` / `titleCard(text, sub, sec)` | On-screen text ("THREE YEARS LATER") / chapter title |
| `camShot({ from, lookAt, to?, duration?, ease?, fov?, blend? })`, `camRelease(blend?)` | Cutscene camera |
| `letterbox(on)`, `fadeOut(sec, color?)`, `fadeIn(sec)`, `silence(on, level?)`, `sfx(name)` | Presentation |
| `spawnActor(id, at, { cast?, heading?, face?, anim?, blip? })`, `despawn(id)` | Actors (minimap blip on by default) |
| `actorWalkTo(id, at, { run?, wait? })`, `actorFollowPlayer(id, on)`, `actorFace(id, at)`, `actorPlace(id, at, h)`, `actorShow(id, on)` | Actor movement |
| `actorAnim(id, 'idle' or 'sit' or 'talk' ...)` | Animations from the existing rigs |
| `spawnProp(id, kind, at, opts)`, `removeProp(id)`, `buildSet(id)`, `removeSet(id)` | Props / sets (removed at mission end anyway) |
| `objective(id, text, optional?)`, `completeObjective(id)` | Add an objective mid-mission / tick it |
| `goTo(at, radius, { label?, objective?, during?, cutDuring?, marker?, route? })` | Waypoint on minimap (yellow) + GPS route + 3D marker until the player arrives; `during` runs steps (e.g. walkSay) on the way |
| `interact(at, prompt, { radius?, objective? })` | "Press E" at a point or actor |
| `waitInVehicle({ driver?, objective? })` | Wait until the player is in a vehicle |
| `phoneCall(caller, [[who, line], ...], { dial?, incoming? })` | Call on the phone UI |
| `wait(sec)`, `waitUntil(cond)`, `setTimeOfDay(hour)`, `weather('rain' or 'clear', amount)`, `teleportPlayer(at, h)`, `playerVisible(on)` | Flow, time, world |
| `giveMoney(n)`, `setFlag(k, v)`, `meter(key, delta)` | Economy / flags / meters (`luciaTrust`, `riazConfidence`, `publicConsequence`, `federalCooperation`, 0..100) |
| `run(fn)`, `when(cond, then, else?)`, `background(steps)` | Logic: `fn(c)` gets `c.flags`, `c.meters`, `c.player()`, `c.actor(id)`, `c.where(at)` |
| `completeMission()`, `failMission(reason)` | End (the last step completes the mission anyway) |

Flags and meters are saved with progress and rolled back if the mission is aborted or failed.

## 3. Add a location

Add an entry to `STORY_LOCATIONS` in `StoryLocations.ts`:

```ts
	busTerminal: { name: 'Bellwether Bus Terminal', building: { near: [410, -220], kind: 'shop' },
		points: { bench: { local: [2, 6], heading: Math.PI }, camWide: { local: [-8, 14] } } },
```

- `building.near` picks the nearest matching map building; `local` points are metres in that building's
  frame (+z is the door side).
- Use `at: [x, z]` for an open-air place.
- Use `set: '<setId>'` with `set: true` points for an interior that the map lacks. Add the builder in
  `StorySets.ts` `SETS`, using the cheap `Kit` boxes.

The owner can override a place without a build in realism-config.js, under
`story.locations.<id>` (e.g. `{ at: [x, z] }` or `{ points: { bench: { at: [x, z] } } }`).

### Free roam, markers and rewards [U]

- A finished mission leaves the player where it ended (free roam). Only if it ended inside an interior set is the
  player placed at `returnTo`, or that set's real exterior door.
- The next mission waits at its `marker`: a glowing ring with the chapter / number badge, a gold story blip on the
  minimap and big map, and "Waypoint: next mission" in the Story Mode pause menu. Walk in and press E.
- [W] There is no mission select popup: "Story Mode" on the title screen always drops you into the world. Every
  completed mission also gets a blue replay icon (minimap + full map, label "Replay: <title>") and a blue ring at its
  marker ("E  Replay <title>"); locked missions show nothing. Markers sharing a spot are spread a few metres apart.
  Rings are drawn only within 150 m (pooled meshes), hidden during missions, cut-scenes, pause and UI blocking; in a
  vehicle the ring shows but E does not start it. Story icons only appear in Story Mode, never after a normal Play.
- [W] A replay pays story.replayReward (0) and no scripted money, never changes the completed list, and a finished
  replay puts the save's `current` / `chapter` back. Its choices (flags / meters) stick, like the first run's.
- `marker` takes any place ref (`'route8Diner.door'`, `{ at: 'courthouse.door', dz: -9 }`). Without it, the marker
  falls back to `startAt`, then `returnTo`, then the exterior of the mission's sets. Time skips (prison, court)
  should name a real outdoor place, e.g. the courthouse steps.
- First completion pays `reward` or a stable random story.reward.min..max (seeded by the mission id); replays pay
  story.replayReward (0). The card reads "Mission passed  +$742".
- Dialogue lines advance on their own (story.dialogue); `say()` lines during `goTo(..., { during })` don't stop
  the player. Choices still wait (story.dialogue.choiceTimeoutSec > 0 picks `defaultIndex` after that time).
- Car props (`sedan`, `parkedCar`, `car`, `t_fedSuv`) use car.glb (story.props.<kind>); `'prop:<id>.hood'` /
  `'prop:<id>.roof'` are places on a spawned prop, e.g. `spawnActor('ethan', 'prop:sedan.hood', { anim: 'sit', perch: true })`.

## 4. Add a cast member

In realism-story-characters.js (repo root, `window.REALISM_STORY_CHARACTERS`; the old realism-config.js
`story.cast` still works as a fallback). The file's header documents every field (model, scale, heightM, fit,
offset, rotation, anims, colours):

```js
	officerHale: { displayName: 'Officer Hale', model: 'build/assets/characters/male.glb', gender: 'male',
		scale: 0.01, heightM: 1.83, shirt: [0.1,0.15,0.3], pants: [0.1,0.1,0.12], tint: '#5dade2' },
```

- `scale` is the GLB unit scale (0.01 for centimetre models like the game's own characters).
- With `fit` (default true), the model is sized to `heightM`; `sizeMul` adds an extra multiplier.
- A missing file falls back to the default male/female model with a console warning.
- `adrian.model` optionally overrides the player's model during missions.

## 5. Register

Import the mission in `missions/index.ts` and add it to `STORY_MISSIONS` in chapter / order order.

## 6. Test

```
cd .tools/h && export NODE_PATH=/workspace/rr/.tools/run/node_modules
node build.js && node testMissions.js                 # lint every registered mission + run all end to end
node build.js && node testMissions.js ch02_m05_slug   # just one mission
node testStory.js                                     # Story Mode (save, menu, abort, chapter cards)
node --expose-gc testU.js                             # [U] markers, reward, dialogue timing, actor collision, sit pose, sky
node --expose-gc testW.js                             # [W] no popup, map icons + replay rings, E, replay pays nothing, culling
node ../checkAll.js                                   # type-check (0 diagnostics)
```

The test lint checks:
- required fields and a unique id
- the registry order
- that every location and point resolves on the map
- known cast ids

The end-to-end run auto-advances dialogue, picks every choice, walks or teleports to targets, and checks:
- every objective completes
- no exceptions
- the waypoint is set and then cleared
- every actor, set and prop is disposed
- save and load
- abort restores state

<!-- ==== ch08-ch10 (branch T) BEGIN ==== -->
## Chapters 8 to 10: endings, sentence, credits (branch T)

- Endings (screenplay section 6) live in `missions/ch08/endings.ts`. End of M32: `flags.ch8_luciaPath` from
  `luciaTrust`. End of M35: `flags.ending` = `full` | `strained` | `independent` | `failed` (failed when
  `federalCooperation` is low, otherwise the M32 path). Thresholds: `realism-config.js` `story.endings`
  (`failedCooperationBelow` 30, `independentBelow` 25, `strainedBelow` 40). Mid or high meters always give `full` (canon).
- Variants change only a few lines outside the courthouse (M36, marked VARIANT) and the closing caption
  (`ENDING_CAPTIONS` in M39).
- The sentence (M36) is `story.sentencing.text` (`.failedCooperation` on the failed ending).
- End credits (M39) list every cast `displayName` (built-in cast, then `story.cast`), then "Story: No Turning Back".
- Test: `node .tools/h/testMissionsT.js` runs missions 29 to 39 end to end, every choice branch, and the ending logic.
<!-- ==== END ==== -->
