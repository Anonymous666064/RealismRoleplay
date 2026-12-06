/*
 * StoryLocations.ts  [Q]
 * ----------------------
 * The screenplay's places ("Bellwether") mapped onto the San Verano County map (seed 1337).
 * Dialogue and on-screen text keep the screenplay names; only the coordinates come from the game map.
 *
 * A location is either
 *   - anchored to a real building: `building: { near: [x, z], kind, sub, boarded? }` picks the closest
 *     matching building (so it still lands somewhere sensible on another seed). Points are then given in
 *     that building's own frame (`local: [lx, lz]`, +z = the front / door side, metres from its centre),
 *     optionally inside one of its generated interior rooms (`room: 'kitchen'` -> that room's floor height);
 *   - a plain world point: `at: [x, z]` (heading in radians, forward = (sin h, cos h));
 *   - a self-contained interior SET (StorySets.ts) floating SET_LIFT metres above its anchor, used where the
 *     map has no fitting room (interview room, courtroom, cell, counselling room, office, the Vale kitchen).
 *     Points of a set are `set: true, local: [x, z]` in the set's own frame.
 *
 * Every location has a default point (its `door` when it has one, else its anchor), plus named points:
 * 'cornerStore.cashier'. Edit coordinates here, or override them without a build in realism-config.js:
 *
 *   story: { locations: { cornerStore: { at: [-150, 344] }, memorialPark: { points: { photo: { at: [-27, 511] } } } } }
 *
 * The tests (.tools/h/testMissions.js) resolve every point of every location and check it is on the map.
 */

import { At } from './StoryTypes';

export const SET_LIFT = 300;   // interior sets float this many metres above their anchor (enclosed, so never seen)

export interface LocPoint
{
	local?: number[];       // [lx, lz] in the building frame (or the set frame with set: true)
	at?: number[];          // [x, z] or [x, y, z] world
	room?: string;          // interior room type of the building plan ('living', 'kitchen', 'main'...): floor height
	set?: boolean;          // local is in the set frame
	heading?: number;       // radians; building / set frame for local points, world otherwise
	y?: number;             // extra height
}

export interface StoryLocation
{
	name: string;                       // screenplay name
	building?: { near: number[]; kind?: string; sub?: string; boarded?: boolean; custom?: string; label?: string };
	at?: number[];                      // world anchor when there is no building (or fallback)
	heading?: number;
	set?: string;                       // StorySets id built for this location
	points?: { [name: string]: LocPoint };
	needsSet?: string;                  // note for writers: no fitting interior on the map yet
}

const PI = Math.PI;

/** All locations (ids are used by mission files: 'cornerStore', 'cornerStore.cashier'). */
export const STORY_LOCATIONS: { [id: string]: StoryLocation } = {
	// ------------------------------------------------------------------ chapter 1: Westbrook (the west residential grid)
	westbrook: {
		name: 'Westbrook, residential district',
		at: [-240, 326], heading: PI / 2,
		points: {
			playerStart: { at: [-254, 326.6], heading: PI / 2 },
			sedan: { at: [-232, 322.6], heading: PI / 2 },
			ethanHood: { at: [-229.6, 322.6], heading: -PI / 2 },
			adrianMeet: { at: [-233.2, 325.6], heading: PI / 2 },
			aerialFrom: { at: [-300, 60, 260] },
			aerialTo: { at: [-262, 34, 300] },
			corner: { at: [-165.5, 326.5], heading: PI / 2 },
			firstAve: { at: [-153.8, 333], heading: 0 },
			willow2: { at: [-153.8, 384], heading: -PI / 2 },
			endOfBlock: { at: [-181.4, 384.2], heading: PI },
		},
	},
	cornerStore: {
		name: 'Corner store',
		building: { near: [-139, 344], kind: 'shop', sub: 'convenience' },
		points: {
			door: { local: [0, 11.4], heading: PI },
			inside: { local: [1.2, 8.0], room: 'main', heading: PI },
			cashier: { local: [10.7, 9.05], room: 'main', heading: PI },
			adrianCounter: { local: [10.1, 6.9], room: 'main', heading: 0 },
			ethanCounter: { local: [11.4, 6.95], room: 'main', heading: 0 },
			camCounter: { local: [7.6, 6.2], room: 'main', y: 1.0 },
			exit: { local: [0, 12.6], heading: 0 },
		},
	},
	vacantHouse: {
		name: 'The old residential property (vacant house)',
		building: { near: [-178.5, 374], kind: 'house', boarded: true },
		points: {
			door: { local: [-2.9, 5.9], heading: PI },
			yard: { local: [-2.9, 9.6], heading: PI },
			ethanDoor: { local: [-2.0, 5.6], heading: PI },
			camYard: { local: [3.5, 13.5], y: 1.2 },
			shutter: { local: [4.5, 4.6], y: 1.6 },
			entry: { local: [-2.9, 3.4], room: 'living', heading: PI },
			ethanLiving: { local: [-1.4, 2.2], room: 'living', heading: -PI / 2 },
			poiPhoto: { local: [-5.6, 1.2], room: 'living' },
			poiCurtains: { local: [4.6, 3.9], room: 'living' },
			poiFurniture: { local: [1.2, 0.9], room: 'living' },
			nextDoor: { local: [4.2, -0.2], room: 'living', heading: PI },
			ethanNext: { local: [5.4, -2.9], room: 'bedroom', heading: PI * 0.75 },
			belongings: { local: [5.9, -3.7], room: 'bedroom' },
			adrianNext: { local: [4.2, -1.3], room: 'bedroom', heading: PI },
			camNext: { local: [2.2, -1.0], room: 'bedroom', y: 0.0 },
			camAdrian: { local: [3.2, -3.4], room: 'bedroom', y: 0.0 },
		},
	},
	valeHome: {
		name: "Adrian's family home",
		building: { near: [-260.7, 372.7], kind: 'house' },
		set: 'valeKitchen',
		points: {
			door: { local: [-2.7, 7.4], heading: PI },
			// kitchen set (StorySets 'valeKitchen'): kitchen x -3..3 z -2.6..2.6, hallway to the front door at z 7
			kitchenStart: { set: true, local: [-1.7, 1.6], heading: PI * 0.8 },
			motherCounter: { set: true, local: [1.6, -1.8], heading: 0 },
			motherTable: { set: true, local: [1.0, 0.3], heading: -PI / 2 },
			adrianChair: { set: true, local: [-1.0, 0.3], heading: PI / 2 },
			officerChair1: { set: true, local: [0.05, 1.05], heading: PI },
			officerChair2: { set: true, local: [0.05, -0.45], heading: 0 },
			hallway: { set: true, local: [0, 4.2], heading: 0 },
			frontDoorIn: { set: true, local: [0, 6.3], heading: 0 },
			porch1: { set: true, local: [-0.5, 7.9], heading: PI },
			porch2: { set: true, local: [0.6, 7.95], heading: PI },
			camKitchen: { set: true, local: [-2.6, -2.1], y: 0.0 },
			camHall: { set: true, local: [0.9, 2.2], y: 0.0 },
			camDoor: { set: true, local: [-0.5, 4.8], y: 0.0 },
			camTable: { set: true, local: [-2.3, 2.1], y: 0.0 },
		},
	},
	coleHome: {
		name: 'Cole family home',
		building: { near: [-224.7, 302.1], kind: 'house' },
		points: {
			door: { local: [-2.1, 8.4], heading: PI },
			street: { local: [-2.1, 16.5], heading: PI },
			ethansMother: { local: [-2.1, 7.0], heading: 0 },
			ethansFather: { local: [-0.7, 6.8], heading: 0 },
			adrian: { local: [-2.1, 9.3], heading: PI },
			mother: { local: [-3.3, 9.7], heading: PI },
			camPorch: { local: [1.6, 11.4], y: 0.0 },
			camWide: { local: [-6.5, 15.0], y: 1.0 },
		},
	},
	memorialPark: {
		name: 'Memorial park',
		at: [-26, 511], heading: -PI / 2,
		points: {
			photo: { at: [-27.6, 511], heading: PI / 2 },
			stand: { at: [-25.6, 511], heading: -PI / 2 },
			mother: { at: [-23.4, 513.2], heading: -PI / 2 },
			camPhoto: { at: [-23.8, 509.2] },
			camTrees: { at: [-6, 498, 14] },
			entrance: { at: [-56, 511], heading: PI / 2 },
		},
	},

	// ------------------------------------------------------------------ later chapters (anchors ready, scenes to be written)
	countyInterview: { name: 'County interview center', building: { near: [280, 594], kind: 'civic', custom: 'police' }, set: 'interviewRoom',
		points: { door: { at: [280, 572] }, chairSuspect: { set: true, local: [0, -0.7], heading: 0 }, chairDetective: { set: true, local: [0, 0.9], heading: PI }, chairCounsel: { set: true, local: [0.9, -0.7], heading: 0 } } },
	courthouse: { name: 'County courthouse', building: { near: [79, 520], kind: 'civic', sub: 'court' }, set: 'courtroom',
		points: { door: { at: [79, 500] }, defendant: { set: true, local: [-1.2, 1.5], heading: PI }, judge: { set: true, local: [0, 5.4], heading: PI }, gallery: { set: true, local: [0, -2.5], heading: 0 }, witness: { set: true, local: [2.4, 4.4], heading: -PI / 2 } } },
	federalCourthouse: { name: 'Federal courthouse', building: { near: [79, 520], kind: 'civic', sub: 'court' }, set: 'courtroom', points: { door: { at: [100, 520] } } },
	correctionalFacility: { name: 'Correctional facility', building: { near: [-745, -905], kind: 'civic', sub: 'prisonadmin' }, set: 'cell',
		points: { exit: { at: [-745, -880] }, bunk: { set: true, local: [-0.9, -0.4], heading: PI / 2 }, cellDoor: { set: true, local: [0, 1.6], heading: 0 } } },
	youthFacility: { name: 'Youth facility', building: { near: [-745, -905], kind: 'civic', sub: 'prisonadmin' }, set: 'cell', points: {} },
	busTerminal: { name: 'Bellwether bus terminal', building: { near: [-590, -452], kind: 'civic', sub: 'terminal' }, needsSet: 'bus bays / shelter props (the airport terminal stands in)', points: {} },
	rentalRoom: { name: 'Low-cost rental room', building: { near: [590, 282], kind: 'apartment' }, points: {} },
	employmentCenter: { name: 'Employment center', building: { near: [-43, 584], kind: 'office' }, points: {} },
	autoRepair: { name: 'Auto repair shop', building: { near: [725, 396], kind: 'shop', sub: 'mechanic' }, points: {} },
	downtownBusStop: { name: 'Downtown bus stop', at: [-43, 476.5], heading: 0, needsSet: 'a bus shelter prop', points: {} },
	route8Diner: { name: 'Diner on Route 8', building: { near: [590, 394], kind: 'shop', sub: 'diner' }, points: {} },
	harborOverlook: { name: 'Harbor overlook', at: [-40, 800], heading: 0, needsSet: 'a railing / overlook platform at the pier', points: {} },
	luciaApartment: { name: "Lucia's apartment", building: { near: [680, 276], kind: 'apartment' }, points: {} },
	luciaTempApartment: { name: "Lucia's temporary apartment", building: { near: [770, 284], kind: 'apartment' }, points: {} },
	adrianApartment: { name: "Adrian's apartment", building: { near: [342, 104], kind: 'apartment' }, points: {} },
	warehouseDistrict: { name: 'Warehouse district', building: { near: [516, 563], kind: 'warehouse' }, points: {} },
	privateRestaurant: { name: 'Private restaurant', building: { near: [-139, 537], kind: 'shop', sub: 'restaurant' }, needsSet: 'private dining room', points: {} },
	riazOffice: { name: "Riaz's private office", building: { near: [177, 457], kind: 'tower' }, set: 'office',
		points: { desk: { set: true, local: [0, 1.6], heading: PI }, visitor: { set: true, local: [0, -0.4], heading: 0 } } },
	nightlifeDistrict: { name: 'City nightlife district', building: { near: [348, 663], custom: 'club' }, points: {} },
	marloweMotorLodge: { name: 'Marlowe Motor Lodge', building: { near: [800, 318], kind: 'shop', sub: 'motel' }, points: {} },
	parkingStructure: { name: 'Quiet public parking structure', at: [540, 690], heading: 0, needsSet: 'parking deck (open lot by the warehouses stands in)', points: {} },
	federalFieldOffice: { name: 'Federal field office', building: { near: [203, 377], kind: 'tower' }, set: 'office', points: {} },
	federalInterview: { name: 'Federal interview facility', building: { near: [203, 377], kind: 'tower' }, set: 'interviewRoom', points: {} },
	counselingRoom: { name: 'Counseling room', building: { near: [79, 364], kind: 'civic', sub: 'hospital' }, set: 'counselingRoom', points: {} },
	suburbanHome: { name: 'Suburban family home', building: { near: [-562, 303], kind: 'house' }, points: {} },
	neighborhoodPark: { name: 'Neighborhood park', at: [-16, 545], heading: 0, points: {} },
	downtown: { name: 'Downtown Bellwether', at: [177, 500], heading: 0, points: {} },
};

// ==== ch02-ch04 (branch R) BEGIN ====
// Chapters 2 to 4 (missions 05 to 16): points added to the existing ids above, plus the sets they use.
// Kept in one block (merged over the table at load) so the other chapters' blocks merge cleanly.
// Open-air places are world points ([x, z], or [x, y, z] on the pier deck); interiors are `set: true` points of
// the StorySets.ts sets named here (built SET_LIFT m above the location's building).
(function chapters2to4(): void
{
	const add = (id: string, patch: { [k: string]: any }, points: { [name: string]: LocPoint }) =>
	{
		const L: any = STORY_LOCATIONS[id] || (STORY_LOCATIONS[id] = { name: id, points: {} });
		for (const k in patch) if (patch.hasOwnProperty(k)) { if (patch[k] === undefined) delete L[k]; else L[k] = patch[k]; }
		if (!L.points) L.points = {};
		for (const p in points) if (points.hasOwnProperty(p)) L.points[p] = points[p];
	};

	// ---------------------------------------------------------------- M05 the interview (set 'interviewRoom')
	add('countyInterview', {}, {
		adrianIn: { set: true, local: [1.4, 1.5], heading: PI },          // just inside the door
		officerDoor: { set: true, local: [1.75, 1.45], heading: -PI * 0.75 },
		tableMid: { set: true, local: [0, 0.1] },
		cup: { set: true, local: [-0.45, -0.25] },
		camPark: { set: true, local: [-0.55, -1.75], y: 0.0 },            // over Adrian's shoulder onto Park
		camAdrian: { set: true, local: [-0.6, 1.75], y: 0.0 },            // over Park's shoulder onto Adrian
		camWide: { set: true, local: [-2.0, 1.8], y: 0.6 },
		camClock: { set: true, local: [1.6, -1.6], y: 0.4 },
		doorLeaf: { set: true, local: [1.4, 2.0], heading: 0 },          // closes the set's doorway
	});

	// ---------------------------------------------------------------- M06 a town in mourning (Westbrook -> memorial park)
	add('memorialPark', {}, {
		walkStart: { at: [-153.8, 336], heading: 0 },
		students: { at: [-110.5, 393.8], heading: PI / 2 },               // Oak Street, by the restaurant
		student1: { at: [-108.6, 393.4], heading: -PI / 2 },
		student2: { at: [-107.8, 394.6], heading: -PI / 2 },
		camStudents: { at: [-104.5, 391.6], y: 0.2 },
		classmate: { at: [-25.4, 513.4], heading: -PI * 0.6 },
		note: { at: [-27.1, 510.2], heading: PI / 2 },
		camNote: { at: [-24.8, 508.8], y: -0.2 },
	});

	// ---------------------------------------------------------------- M07 the courtroom (set 'courtroom')
	add('courthouse', {}, {
		adrianSeat: { set: true, local: [-2.1, 1.2], heading: 0 },
		attorneySeat: { set: true, local: [-1.1, 1.2], heading: 0 },
		attorneyStand: { set: true, local: [-1.1, 1.0], heading: 0 },
		prosecutorStand: { set: true, local: [1.6, 1.0], heading: 0 },
		prosecutorSeat: { set: true, local: [1.1, 1.2], heading: 0 },
		judgeBench: { set: true, local: [0, 5.95], y: 0.3, heading: PI },
		ethansMother: { set: true, local: [2.2, -2.2], heading: 0 },
		ethansFather: { set: true, local: [3.0, -2.2], heading: 0 },
		mother: { set: true, local: [-2.6, -2.2], heading: 0 },
		camJudge: { set: true, local: [0, 2.6], y: 0.0 },
		camDefense: { set: true, local: [-3.6, 3.2], y: 0.0 },
		camProsecutor: { set: true, local: [3.4, 3.0], y: 0.0 },
		camParents: { set: true, local: [-1.6, 0.9], y: -0.3 },
		camWide: { set: true, local: [4.4, -5.4], y: 1.0 },
		doorLeaf: { set: true, local: [0, -6.0], heading: 0 },
	});

	// ---------------------------------------------------------------- M08 time served (sets 'cell', 'counselingRoom'), M09 release day
	add('correctionalFacility', {}, {
		inCell: { set: true, local: [0.2, 0.6], heading: PI },
		bunkSit: { set: true, local: [-0.85, -0.3], heading: PI / 2, y: 0.1 },
		cellmate: { set: true, local: [0.75, 0.35], heading: -PI / 2 },
		letters: { set: true, local: [-0.85, 0.35], y: 0.57 },
		camCorridor: { set: true, local: [0.9, 2.7], y: 0.0 },
		camCell: { set: true, local: [0.9, -1.3], y: 0.2 },
		// the yard (open air between the cell blocks and the admin building)
		yard: { at: [-775, -862], heading: PI / 2 },
		yardInmate: { at: [-768.5, -861.2], heading: -PI / 2 },
		yardWalk: { at: [-762, -872], heading: PI / 2 },
		yardProps: { at: [-781, -858], heading: 0 },
		camYard: { at: [-790, -850, 52] },
		camYardLow: { at: [-778.5, -866] },
		// release: the gate in the east wall onto Prison Road
		gateInside: { at: [-724, -880], heading: PI / 2 },
		gate: { at: [-715, -880], heading: PI / 2 },
		officerGate: { at: [-712.6, -877.8], heading: -PI / 2 },
		signHere: { at: [-713.8, -878.6], heading: PI / 2 },
		gateOutside: { at: [-708, -880], heading: PI / 2 },
		camGate: { at: [-704, -872] },
		camGateWide: { at: [-698, -870, 46] },
		busStop: { at: [-699, -889.4], heading: 0 },
		vending: { at: [-702.7, -889.6], heading: 0 },
		marcus: { at: [-702.4, -887.9], heading: PI / 2 },
		adrianStop: { at: [-700.6, -887.6], heading: -PI / 2 },
		camStop: { at: [-696.4, -884.2] },
	});
	add('counselingRoom', {}, {
		entry: { set: true, local: [-1.6, 1.8], heading: PI },
		adrianChair: { set: true, local: [-0.9, 0], heading: PI / 2 },
		counselor: { set: true, local: [0.9, 0], heading: -PI / 2 },
		camCounselor: { set: true, local: [-1.9, -1.6], y: 0.0 },
		camAdrian: { set: true, local: [1.9, 1.6], y: 0.0 },
		doorLeaf: { set: true, local: [-1.6, 2.4], heading: 0 },
	});

	// ---------------------------------------------------------------- M09 / M10 Bellwether bus terminal (open-air bays on Harbor Road)
	add('busTerminal', { at: [500, 350], heading: 0, building: undefined, needsSet: undefined }, {
		canopy: { at: [500, 349.2], heading: 0 },
		bay: { at: [500, 357.2], heading: -PI / 2 },
		arrive: { at: [497.5, 354.4], heading: 0 },
		bench: { at: [503.5, 348.6], heading: 0 },
		passenger1: { at: [491.6, 350.6], heading: PI / 2 },
		passenger2: { at: [507.4, 349.0], heading: 0 },
		passenger3: { at: [495.2, 353.6], heading: PI },
		vending: { at: [488.2, 348.1], heading: 0 },
		jobBoard: { at: [536, 351.2], heading: 0 },
		camArrive: { at: [512, 352.5], y: 0.4 },
		camWide: { at: [520, 341, 14] },
	});
	add('rentalRoom', { set: 'rentalRoom' }, {
		door: { local: [-8, 8.6], heading: PI },
		street: { local: [-8, 16], heading: PI },
		entry: { set: true, local: [0.9, 1.7], heading: PI },
		landlord: { set: true, local: [0.1, 0.4], heading: 0.4 },
		bed: { set: true, local: [-1.0, -0.9] },
		window: { set: true, local: [0.6, -2.0] },
		camRoom: { set: true, local: [-1.4, 1.9], y: 0.1 },
	});
	add('employmentCenter', { building: { near: [451, 377], kind: 'office' }, set: 'employmentOffice' }, {
		door: { local: [0, 14.6], heading: PI },
		entry: { set: true, local: [2.0, 2.0], heading: PI },
		counselor: { set: true, local: [0, -1.45], heading: 0 },
		adrianChair: { set: true, local: [0, -0.05], heading: PI },
		camDesk: { set: true, local: [1.5, 1.2], y: 0.0 },
		camAdrian: { set: true, local: [-1.1, -2.2], y: 0.0 },
	});

	// ---------------------------------------------------------------- M11 / M13 the auto repair shop (set 'autoShop')
	add('autoRepair', { set: 'autoShop' }, {
		door: { local: [0, 13.2], heading: PI },
		lot: { local: [3, 20], heading: PI },
		entry: { set: true, local: [1.5, 4.2], heading: PI },
		tomas: { set: true, local: [-0.6, 1.6], heading: PI * 0.85 },
		tomasCar: { set: true, local: [-1.0, -1.4], heading: -PI / 2 },
		tools: { set: true, local: [-5.0, 0.4] },
		partsPickup: { set: true, local: [3.6, -3.7] },
		partsShelf: { set: true, local: [5.0, -0.6] },
		sweep: { set: true, local: [0.8, 3.1] },
		counterIn: { set: true, local: [4.0, 1.75], heading: 0 },
		counterOut: { set: true, local: [4.0, 3.25], heading: PI },
		counterSide: { set: true, local: [2.6, 2.4], heading: PI / 2 },
		counterTop: { set: true, local: [4.4, 2.5], y: 1.06 },
		bayDoor: { set: true, local: [0, 4.8], heading: PI },
		camCounter: { set: true, local: [1.6, 3.9], y: 0.0 },
		camBehind: { set: true, local: [5.6, 0.6], y: 0.1 },
		camShop: { set: true, local: [-5.2, 4.3], y: 1.0 },
		camTomas: { set: true, local: [1.6, 0.2], y: 0.0 },
	});

	// ---------------------------------------------------------------- M12 the downtown bus stop (Main Street, by the laundromat)
	add('downtownBusStop', { needsSet: undefined }, {
		start: { at: [-21, 473.4], heading: -PI / 2 },
		shelter: { at: [-47, 472.6], heading: 0 },
		lucia: { at: [-47.6, 473.1], heading: 0.3 },
		adrian: { at: [-45.3, 473.5], heading: -PI / 2 },
		splash: { at: [-47, 476.6] },
		busFar: { at: [30, 477.6], heading: -PI / 2 },
		busNear: { at: [-20, 477.6], heading: -PI / 2 },
		busStop: { at: [-47, 477.6], heading: -PI / 2 },
		busPast: { at: [-80, 477.6], heading: -PI / 2 },
		busGone: { at: [-125, 477.6], heading: -PI / 2 },
		busDoor: { at: [-47.6, 475.4], heading: 0 },
		camShelter: { at: [-41.2, 476.2], y: -0.2 },
		camStreet: { at: [-36, 482.5], y: 0.6 },
		camTwo: { at: [-50.2, 476.4], y: -0.2 },
	});

	// ---------------------------------------------------------------- M14 the diner on Route 8 (set 'dinerBooth')
	add('route8Diner', { set: 'dinerBooth' }, {
		door: { local: [0, 15.2], heading: PI },
		lot: { local: [0, 22], heading: PI },
		entry: { set: true, local: [2.5, 2.4], heading: PI },
		adrianSeat: { set: true, local: [-3.1, -0.72], heading: 0 },
		luciaSeat: { set: true, local: [-3.1, 0.72], heading: PI },
		luciaStand: { set: true, local: [-2.2, 1.1], heading: -PI * 0.75 },
		waitress: { set: true, local: [-2.15, 0.05], heading: -PI / 2 },
		table: { set: true, local: [-3.1, 0], y: 0.77 },
		camLucia: { set: true, local: [-2.0, -1.8], y: -0.25 },
		camAdrian: { set: true, local: [-2.0, 1.8], y: -0.25 },
		camBooth: { set: true, local: [-0.6, 0.0], y: 0.0 },
		camDoor: { set: true, local: [-3.2, -1.2], y: -0.4 },
	});

	// ---------------------------------------------------------------- M15 the harbor overlook (Verano Pier deck, y 3.2)
	add('harborOverlook', { at: [-40, 3.2, 800], needsSet: undefined }, {
		start: { at: [-40, 3.2, 790], heading: 0 },
		lucia: { at: [-44.2, 3.2, 801], heading: -PI / 2 },
		railing: { at: [-45.6, 3.2, 816], heading: 0 },
		walkEnd: { at: [-44.4, 3.2, 826], heading: -PI / 2 },
		luciaEnd: { at: [-44.6, 3.2, 827.4], heading: -PI / 2 },
		camSide: { at: [-38.8, 3.2, 829.5], y: 0.0 },
		camSunset: { at: [-36.5, 3.2, 820], y: 0.8 },
		camHands: { at: [-41.6, 3.2, 825.0], y: -0.4 },
		sunset: { at: [-140, 6, 860] },
		camHigh: { at: [-20, 18, 860] },
	});

	// ---------------------------------------------------------------- M16 Lucia's apartment building (set 'luciaApartment')
	add('luciaApartment', { set: 'luciaApartment' }, {
		street: { at: [700, 318], heading: PI },
		door: { at: [696.4, 279.4], heading: -PI / 2 },
		lucia: { at: [697.6, 279.6], heading: PI / 2 },
		man: { at: [699.4, 279.9], heading: -PI / 2 },
		adrian: { at: [699.0, 282.4], heading: PI },
		manLeave: { at: [712, 300], heading: PI / 4 },
		camArgue: { at: [702.4, 283.6], y: 0.0 },
		camMan: { at: [696.0, 281.8], y: 0.0 },
		entry: { set: true, local: [-1.8, 1.7], heading: PI },
		luciaIn: { set: true, local: [0.3, 0.2], heading: -PI * 0.7 },
		adrianIn: { set: true, local: [-0.9, 0.9], heading: PI * 0.7 },
		camRoom: { set: true, local: [2.5, 1.9], y: 0.0 },
		camLucia: { set: true, local: [-2.2, 1.6], y: 0.0 },
	});
})();
// ==== END ====

// ==== ch05-ch07 (branch S) BEGIN ====
// Chapters 5 to 7 (missions 17 to 28: The Underworld, The Motel, The Secret).
// Points added to existing places, the sets they now use, and two new places (harborLaundromat, luciaFlat).
// Merged into STORY_LOCATIONS right below: points are added (a point of the same name is replaced), other
// fields replace the old value (null deletes it). Kept in one block so other chapters merge cleanly.
const CH05_CH07_LOCATIONS: { [id: string]: any } = {
	// M17: the plaza in front of city hall (downtown), where Lucia introduces the associate.
	downtown: {
		points: {
			adrianStart: { at: [172, 491.5], heading: 0.6 },
			adrianMeet: { at: [177, 495.2], heading: 0 },
			lucia: { at: [175.4, 497.6], heading: PI * 0.75 },
			associate: { at: [178.8, 498.0], heading: -PI * 0.8 },
			camMeet: { at: [182.5, 492.5] },
			camWide: { at: [168, 488, 12] },
		},
	},
	// M17 errand / M26 first assignment: the sidewalk between two warehouses (road on the other side).
	warehouseDistrict: {
		points: {
			gate: { at: [516, 591], heading: 0 },
			contact: { at: [519.6, 590.2], heading: -PI / 2 },
			crates: { at: [522.4, 589.0], heading: 0 },
			sameer: { at: [519.2, 589.8], heading: -PI / 2 },
			adrian: { at: [517.4, 590.6], heading: PI / 2 },
			camGate: { at: [511, 593.2] },
			camHigh: { at: [506, 20, 598] },
		},
	},
	// M18: the private dining room (set 'privateDining' above the restaurant).
	privateRestaurant: {
		set: 'privateDining', needsSet: null,
		points: {
			street: { local: [3, 18], heading: PI },
			entry: { set: true, local: [0, 5.2], heading: PI },
			doorway: { set: true, local: [0, 2.6], heading: PI },
			intermediarySeat: { set: true, local: [-3.0, -2.85], heading: 0 },
			adrianSeat: { set: true, local: [-3.0, -1.35], heading: PI },
			luciaSeat: { set: true, local: [-2.15, -2.1], heading: -PI / 2 },
			riazSeat: { set: true, local: [-3.85, -2.1], heading: PI / 2 },
			adrianStand: { set: true, local: [-2.2, -0.6], heading: PI },
			luciaStand: { set: true, local: [-1.4, -1.2], heading: -PI * 0.7 },
			riazDoor: { set: true, local: [0, 4.4], heading: PI },
			riazStand: { set: true, local: [-3.6, -0.6], heading: PI },
			camTable: { set: true, local: [-0.6, 0.6] },
			camDoor: { set: true, local: [-2.8, -1.6] },
			camWide: { set: true, local: [3.6, 2.8], y: 0.4 },
		},
	},
	// M19 / M26: Riaz's private office (set 'office', see StorySets.office: desk at z 1.6, visitor chairs at z -0.4).
	riazOffice: {
		points: {
			street: { local: [2.5, 16], heading: PI },
			doorIn: { set: true, local: [0, -2.1], heading: 0 },
			riazChair: { set: true, local: [0, 2.3], heading: PI },
			visitorL: { set: true, local: [-0.5, -0.4], heading: 0 },
			visitorR: { set: true, local: [0.5, -0.4], heading: 0 },
			adrianStand: { set: true, local: [-0.5, 0.35], heading: 0 },
			luciaStand: { set: true, local: [0.6, 0.3], heading: 0 },
			sameer: { set: true, local: [2.1, 1.0], heading: -PI * 0.6 },
			window: { set: true, local: [-1.0, 2.8], heading: 0 },
			camDesk: { set: true, local: [-1.6, -1.9] },
			camVisitors: { set: true, local: [1.4, 2.6] },
			camSameer: { set: true, local: [-2.3, 0.4] },
		},
	},
	// M20: outside the club; the parked car on the curb, the side door down the alley.
	nightlifeDistrict: {
		points: {
			car: { at: [338, 643.2], heading: PI / 2 },
			adrianSeat: { at: [337.75, 642.78], heading: PI / 2 },
			luciaSeat: { at: [337.75, 643.62], heading: PI / 2 },
			arrive: { at: [334, 647.2], heading: PI / 2 },
			front: { at: [347.8, 648.4], heading: 0 },
			sideDoor: { at: [364.5, 660], heading: -PI / 2 },
			associate: { at: [365.4, 661.6], heading: -PI / 2 },
			buyer: { at: [366.4, 664.4], heading: -PI * 0.8 },
			adrianSide: { at: [364.0, 657.2], heading: 0 },
			lucia: { at: [339.6, 646.4], heading: PI / 2 },
			camSide: { at: [369, 653.5] },
			camCar: { at: [343.5, 639.6], y: -0.3 },
			camStreet: { at: [326, 636, 9] },
		},
	},
	// Chapter 6: the Marlowe Motor Lodge = the map's motel (30 x 20 m, door to the south side, Harbor Road beyond the lot).
	// Inside: the office (room 'main', reception desk on the back wall at z -4.4) and the back office (room 'back').
	marloweMotorLodge: {
		points: {
			door: { local: [0, 11.2], heading: PI },
			office: { local: [0, 11.2], heading: PI },
			inside: { local: [0, 8.2], room: 'main', heading: PI },
			counter: { local: [0, -3.1], room: 'main', heading: PI },
			luciaCounter: { local: [1.3, -2.6], room: 'main', heading: PI * 0.85 },
			niaDesk: { local: [0.3, -5.15], room: 'main', heading: 0 },
			computer: { local: [0.75, -4.45], room: 'main', y: 1.08, heading: 0 },
			guestCounter: { local: [-1.2, -2.9], room: 'main', heading: PI * 1.1 },
			officeFloor: { local: [-5.5, 2.5], room: 'main', heading: 0 },
			backDoor: { local: [-13.5, -4.6], room: 'main', heading: PI },
			folder: { local: [-11.6, -8.6], room: 'back', heading: 0 },
			folderShelf: { local: [-11.6, -9.25], room: 'back', heading: 0 },
			farah: { local: [-3.2, 1.5], room: 'main', heading: PI / 2 },
			sameerBack: { local: [-12.4, -4.2], room: 'main', heading: PI / 4 },
			riazBack: { local: [-11.8, -7.6], room: 'back', heading: 0 },
			camOffice: { local: [5.5, 6.5], room: 'main' },
			camCounter: { local: [-2.6, -1.2], room: 'main' },
			camBack: { local: [-6.5, -1.5], room: 'main' },
			parkingLot: { local: [6, 20], heading: PI },
			arrive: { local: [2, 27], heading: PI },
			niaLot: { local: [-2.2, 13.4], heading: 0 },
			luciaLot: { local: [3.4, 19.2], heading: PI },
			niaDoorway: { local: [0.9, 11.4], heading: 0 },
			luciaCar: { local: [-5, 19.5], heading: PI / 2 },
			guestCar: { local: [9, 17.5], heading: PI / 2 },
			vacancySign: { local: [-11, 22.5], heading: 0 },
			roomTwelve: { local: [16.4, 3], heading: -PI / 2 },
			roomTwelveDoor: { local: [15.06, 3], heading: PI / 2 },
			porchLight: { local: [16.4, 6.2], heading: -PI / 2 },
			porchLamp: { local: [15.06, 6.2], y: 2.2, heading: PI / 2 },
			iceMachine: { local: [15.5, 8.6], heading: PI / 2 },
			iceMachineUse: { local: [16.9, 8.6], heading: -PI / 2 },
			camSign: { local: [-4, 36], y: 1.0 },
			camLot: { local: [14, 30], y: 0.6 },
			camCorner: { local: [21, 12], y: 0.3 },
		},
	},
	// M23: the diner on Route 8 (counter on the back wall), close to the motel.
	route8Diner: {
		points: {
			pickup: { local: [0, -5.5], room: 'main', heading: PI },
			coffee: { local: [0.5, -7.3], room: 'main', y: 1.08, heading: 0 },
			street: { local: [0, 20], heading: PI },
		},
	},
	// M25: Adrian's apartment (set 'adrianFlat', a small studio above the apartment block).
	adrianApartment: {
		set: 'adrianFlat',
		points: {
			street: { local: [0, 18], heading: PI },
			start: { set: true, local: [1.2, 0.6], heading: PI },
			bed: { set: true, local: [-1.6, -1.2], heading: 0 },
			table: { set: true, local: [1.3, -1.35], heading: 0 },
			personalPhone: { set: true, local: [1.05, -1.35], y: 0.77, heading: 0 },
			chair: { set: true, local: [1.3, -0.65], heading: PI },
			dresser: { set: true, local: [-2.15, 1.3], heading: PI / 2 },
			drawerUse: { set: true, local: [-1.25, 1.3], heading: -PI / 2 },
			otherPhone: { set: true, local: [-2.05, 1.3], y: 0.95, heading: PI / 2 },
			window: { set: true, local: [0.2, -1.6], heading: 0 },
			door: { set: true, local: [1.9, 1.7], heading: PI },
			camRoom: { set: true, local: [2.1, 1.6], y: 0.3 },
			camWindow: { set: true, local: [-0.6, -0.4] },
			camDrawer: { set: true, local: [0.2, 1.0] },
		},
	},
	// M26: the street outside Lucia's building. M28: her door (the inside is the luciaFlat set below).
	luciaApartment: {
		points: {
			street: { local: [0, 19.5], heading: PI },
			doorstep: { local: [0, 16.0], heading: PI },
			luciaDoorstep: { local: [0.9, 15.2], heading: 0 },
			camStreet: { local: [-4, 22] },
		},
	},
	// M26: the second assignment, a laundromat on the south side of downtown that owes the family money.
	harborLaundromat: {
		name: 'Laundromat, south downtown',
		building: { near: [157.5, 742.5], kind: 'shop', sub: 'laundromat' },
		points: {
			door: { local: [0, 14], heading: PI },
			owner: { local: [1.6, 13.4], heading: 0 },
			adrian: { local: [0.2, 15.8], heading: PI },
			sameer: { local: [-2.2, 16.6], heading: PI * 0.8 },
			camDoor: { local: [4.4, 18.4] },
		},
	},
	// M28: inside Lucia's apartment (set 'luciaFlat', above her building).
	luciaFlat: {
		name: "Lucia's apartment (inside)",
		building: { near: [680, 276], kind: 'apartment' },
		set: 'luciaFlat',
		points: {
			entry: { set: true, local: [0.4, 2.6], heading: PI },
			doorInside: { set: true, local: [0.4, 3.1], heading: 0 },
			luciaDoor: { set: true, local: [-0.4, 2.7], heading: 0 },
			table: { set: true, local: [-1.4, -1.0], heading: 0 },
			evidence: { set: true, local: [-1.25, -1.0], y: 0.77, heading: 0 },
			lucia: { set: true, local: [-1.4, -0.1], heading: PI },
			adrian: { set: true, local: [0.2, 0.6], heading: PI * 1.2 },
			couch: { set: true, local: [1.8, -1.4], heading: 0 },
			window: { set: true, local: [0.5, -2.2], heading: 0 },
			hallway: { set: true, local: [0.4, 4.6], heading: 0 },
			camRoom: { set: true, local: [2.2, 1.9] },
			camLucia: { set: true, local: [0.6, 1.3] },
			camAdrian: { set: true, local: [-1.9, -0.6] },
			camDoor: { set: true, local: [-1.6, 1.0] },
		},
	},
	// M27: the parking structure (set 'parkingDeck'); the street entrance is an open lot between the warehouses.
	parkingStructure: {
		at: [552, 700], set: 'parkingDeck', needsSet: null,
		points: {
			entrance: { at: [552, 700], heading: PI },
			stairs: { set: true, local: [-11.6, 7.2], heading: PI * 0.75 },
			marcusCar: { set: true, local: [4.0, -4.6], heading: 0 },
			marcus: { set: true, local: [5.6, -2.4], heading: -PI * 0.75 },
			park: { set: true, local: [3.2, -2.0], heading: -PI * 0.1 },
			adrian: { set: true, local: [4.6, -0.6], heading: PI },
			camTalk: { set: true, local: [1.0, 1.2] },
			camWide: { set: true, local: [-9, 5], y: 0.5 },
			camMarcus: { set: true, local: [3.4, 0.6] },
		},
	},
};

(function addCh05Ch07Locations(): void
{
	for (const id in CH05_CH07_LOCATIONS)
	{
		if (!CH05_CH07_LOCATIONS.hasOwnProperty(id)) continue;
		const add = CH05_CH07_LOCATIONS[id];
		const L: any = STORY_LOCATIONS[id] || (STORY_LOCATIONS[id] = { name: add.name || id, points: {} });
		for (const k in add)
		{
			if (!add.hasOwnProperty(k)) continue;
			if (k === 'points') { if (!L.points) L.points = {}; for (const p in add.points) if (add.points.hasOwnProperty(p)) L.points[p] = add.points[p]; }
			else if (add[k] === null) delete L[k];
			else L[k] = add[k];
		}
	}
})();
// ==== END ====

// ==== ch08-ch10 (branch T) BEGIN ====
// Chapters 8 to 10 (Collapse, The Last Night, A Second Chance), missions 29 to 39.
// Points added to existing locations are prefixed t_ (other chapters add their own points to the same places).
// Sets of their own (new ids, so the shared 'office' / 'interviewRoom' of these buildings stay untouched):
// t_evidenceRoom (M30, the field office's evidence-board briefing room), t_statementRoom (M35, conference room).
// New ids: t_diningRoom (M31, Riaz's private dining room; ch5's privateRestaurant stays untouched) and
// t_quietApartment (M37, the modest apartment with the moving boxes).
const T_LOCATIONS: { [id: string]: StoryLocation } = {
	t_diningRoom: {
		name: 'Private dining room', building: { near: [-139, 537], kind: 'shop', sub: 'restaurant' }, set: 't_diningRoom',
		points: {
			door: { at: [-138.7, 550.2], heading: PI },
			street: { at: [-130, 562], heading: PI },
			// set 't_diningRoom': room x -3..3, z -2.8..2.8, door at +z
			entry: { set: true, local: [0, 2.3], heading: PI },
			adrianChair: { set: true, local: [0, 0.95], heading: PI },
			riazChair: { set: true, local: [0, -0.95], heading: 0 },
			farahChair: { set: true, local: [1.0, 0], heading: -PI / 2 },
			camTable: { set: true, local: [-2.3, 2.1], y: 0.0 },
			camRiaz: { set: true, local: [-0.6, 2.2], y: 0.0 },
			camFarah: { set: true, local: [-2.2, -1.6], y: 0.0 },
		},
	},
	t_quietApartment: {
		name: 'A modest apartment, Bellwether', building: { near: [323.5, 177.2], kind: 'apartment' }, set: 't_quietApartment',
		points: {
			door: { local: [0, 14.2], heading: PI },
			street: { local: [3, 26], heading: PI },
			// set 't_quietApartment': room x -3..3, z -2.6..2.6, door at +z (x 1.6), window over the sill at -z
			entry: { set: true, local: [1.6, 2.1], heading: PI },
			boxes: { set: true, local: [-1.9, 1.5], heading: 0.3 },
			table: { set: true, local: [0.6, -0.4], heading: 0 },
			chairA: { set: true, local: [0.0, -0.4], heading: PI / 2 },
			chairB: { set: true, local: [1.25, -0.35], heading: -PI / 2 },
			adrian: { set: true, local: [0.4, 0.55], heading: PI },
			lucia: { set: true, local: [1.5, 0.4], heading: -PI * 0.75 },
			sill: { set: true, local: [-0.8, -2.42], y: 0.98 },
			luciaWindow: { set: true, local: [-0.8, -1.75], heading: PI },
			camRoom: { set: true, local: [-2.4, 2.1], y: 0.0 },
			camWindow: { set: true, local: [0.9, -0.9], y: 0.0 },
		},
	},
	// ---- Federal field office (tower at 203, 376.5), set 't_evidenceRoom': room x -3.2..3.2, z -3..3.2, board at -z.
	t_evidenceRoom: {
		name: 'Federal field office, briefing room', building: { near: [203, 377], kind: 'tower' }, set: 't_evidenceRoom',
		points: {
			t_entry: { set: true, local: [0, 2.5], heading: PI },
			t_board: { set: true, local: [0, -2.1], heading: PI },
			t_boardMotel: { set: true, local: [-1.6, -2.25] },
			t_boardShipments: { set: true, local: [0, -2.25] },
			t_boardWitnesses: { set: true, local: [1.6, -2.25] },
			t_park: { set: true, local: [1.6, -1.2], heading: -PI / 2 },
			t_marcus: { set: true, local: [-1.7, -0.9], heading: PI / 2 },
			t_adrian: { set: true, local: [0, -1.15], heading: PI },
			t_table: { set: true, local: [0, 0.9] },
			t_camBoard: { set: true, local: [0.4, 1.8], y: 0.0 },
			t_camWide: { set: true, local: [2.6, 2.6], y: 0.3 },
		},
	},
	// ---- Federal interview facility (same tower), set 't_statementRoom': long table, 4 chairs on the +z side, 3 on -z.
	t_statementRoom: {
		name: 'Federal interview facility, conference room', building: { near: [203, 377], kind: 'tower' }, set: 't_statementRoom',
		points: {
			t_entry: { set: true, local: [2.4, 2.2], heading: PI },
			t_adrianChair: { set: true, local: [-0.4, 0.85], heading: PI },
			t_luciaChair: { set: true, local: [0.4, 0.85], heading: PI },
			t_counselAdrian: { set: true, local: [-1.2, 0.85], heading: PI },
			t_counselLucia: { set: true, local: [1.2, 0.85], heading: PI },
			t_marcus: { set: true, local: [-0.6, -0.85], heading: 0 },
			t_park: { set: true, local: [0.6, -0.85], heading: 0 },
			t_camTable: { set: true, local: [-2.8, 1.9], y: 0.0 },
			t_camPark: { set: true, local: [-0.2, 2.2], y: 0.0 },
			t_camWide: { set: true, local: [3.0, 2.3], y: 0.4 },
			t_calendar: { set: true, local: [-3.3, -1.0], y: 1.5 },
		},
	},
};

const T_POINTS: { [id: string]: { [name: string]: LocPoint } } = {
	// ---- Marlowe Motor Lodge (shop/motel at 800, 318). Office = the generated 'main' room: reception desk against
	// the back wall at x -1.2..1.2, z ~-4.4; front door at z +10; the lot in front (+z).
	marloweMotorLodge: {
		t_lotEntry: { local: [13, 25], heading: PI * 1.1 },
		t_door: { local: [0, 11.3], heading: PI },
		t_inside: { local: [0, 8.4], room: 'main', heading: PI },
		t_adrian: { local: [0.4, -2.4], room: 'main', heading: PI },
		t_lucia: { local: [-0.8, -1.7], room: 'main', heading: PI },
		t_nia: { local: [0, -5.15], room: 'main', heading: 0 },
		t_sameer: { local: [-2.0, -3.4], room: 'main', heading: PI / 2 },
		t_riaz: { local: [2.0, -3.5], room: 'main', heading: -PI * 0.7 },
		t_backHall: { local: [-8.0, -5.0], room: 'main', heading: PI },
		t_officeSide: { local: [-5.5, 1.0], room: 'main', heading: 0 },
		t_agentA: { local: [-1.6, 6.4], room: 'main', heading: PI },
		t_agentB: { local: [1.7, 6.2], room: 'main', heading: PI },
		t_agentC: { local: [-3.6, 3.0], room: 'main', heading: PI * 0.8 },
		t_park: { local: [0.2, 7.4], room: 'main', heading: PI },
		t_camOffice: { local: [5.0, 3.0], room: 'main', y: 0.0 },
		t_camDesk: { local: [-3.6, -0.4], room: 'main', y: 0.0 },
		t_camDoor: { local: [2.8, -2.6], room: 'main', y: 0.0 },
		// exterior: sign, lot, the temporary command area (west side of the lot)
		t_signLook: { local: [0, 10.2], y: 4.2 },
		t_camSign: { local: [9, 27], y: 0.0 },
		t_camLot: { local: [6, 26], y: 0.6 },
		t_cmd: { local: [-11, 19], heading: PI / 2 },
		t_safeArea: { local: [-14, 22.5], heading: PI / 2 },
		t_suv1: { local: [-15, 16], heading: PI / 2 },
		t_suv2: { local: [-8.5, 24], heading: 0.35 },
		t_suv3: { local: [10, 21], heading: -0.4 },
		t_marcus: { local: [-12, 18.2], heading: PI / 2 },
		t_parkOut: { local: [-10.5, 20.5], heading: PI / 2 },
		t_adrianOut: { local: [-5.6, 15.2], heading: PI / 2 },
		t_luciaOut: { local: [-6.6, 15.9], heading: PI / 2 },
		t_riazStop: { local: [-4.6, 15.2], heading: -PI / 2 },
		t_sameerOut: { local: [3.5, 14.5], heading: PI * 0.8 },
		t_sameerCar: { local: [9, 19.5], heading: 0 },
		t_farah: { local: [-17, 23], heading: PI / 2 },
		t_niaOut: { local: [-13, 21.5], heading: 0 },
		t_camArrest: { local: [-2.0, 18.6], y: 0.0 },
		t_camWide: { local: [4, 30], y: 2.0 },
	},
	// ---- Lucia's temporary apartment (apartment at 770, 284, front at +z): she opens the building door.
	luciaTempApartment: {
		t_street: { local: [-14, 19], heading: PI * 0.85 },
		t_adrian: { local: [0, 8.6], heading: PI },
		t_lucia: { local: [0, 6.5], room: 'main', heading: 0 },
		t_cam: { local: [2.2, 10.6], y: 0.0 },
		t_camLucia: { local: [-1.4, 10.2], y: 0.0 },
		t_camWide: { local: [-6, 15], y: 0.8 },
	},
	// ---- Federal courthouse: the shared 'courtroom' set (defense table at x -1.6, prosecution +1.6, bench at z 5.4).
	federalCourthouse: {
		t_entry: { set: true, local: [0, -4.6], heading: 0 },
		t_defTable: { set: true, local: [-1.6, 1.25] },
		t_adrian: { set: true, local: [-2.1, 1.2], heading: 0 },
		t_lucia: { set: true, local: [-1.1, 1.2], heading: 0 },
		t_defense: { set: true, local: [-0.2, 1.1], heading: 0 },
		t_prosecutor: { set: true, local: [2.95, 1.1], heading: -0.3 },
		t_judge: { set: true, local: [0, 6.05], y: 0.3, heading: PI },
		t_camJudge: { set: true, local: [-0.7, 0.1], y: 0.0 },
		t_camDefense: { set: true, local: [0.9, 4.2], y: 0.0 },
		t_camGallery: { set: true, local: [3.6, -4.8], y: 0.6 },
		// outside (the courthouse front faces +x in the world; these are in the building frame, +z = out)
		t_steps: { local: [0, 23.5], heading: 0 },
		t_outAdrian: { local: [-0.5, 25.2], heading: PI / 2 },
		t_outLucia: { local: [0.6, 25.3], heading: -PI / 2 },
		t_camOut: { local: [3.6, 28.6], y: 0.0 },
	},
	// ---- Suburban family home (one-storey house at -561.7, 302.9): kitchen at the back left (x -6.1..-1, z -5.4..-0.6),
	// living room at the front, front door at x ~-2.5, back door from the kitchen at x ~-3.56.
	suburbanHome: {
		t_street: { local: [-2.5, 15.5], heading: PI },
		t_camFront: { local: [5.5, 15.5], y: 0.4 },
		t_porch: { local: [-2.5, 6.6], heading: PI },
		t_bike: { local: [-4.4, 6.5], heading: PI / 2 },
		t_drawing: { local: [2.6, 5.7], y: 1.15, heading: 0 },
		t_adrianKitchen: { local: [-4.9, -4.15], room: 'kitchen', heading: PI },
		t_counter: { local: [-4.9, -4.9], room: 'kitchen' },
		t_luciaKitchen: { local: [-3.3, -1.2], room: 'kitchen', heading: PI },
		t_kidDoor: { local: [-3.5, 0.6], room: 'living', heading: PI },
		t_kidRun: { local: [-5.6, -1.3], room: 'kitchen', heading: -PI / 2 },
		t_kidLiving: { local: [1.5, 1.8], room: 'living', heading: 0 },
		t_shoes: { local: [3.6, 2.1], room: 'living' },
		t_camKitchen: { local: [-1.7, -1.5], room: 'kitchen', y: 0.0 },
		t_camLiving: { local: [-1.0, 3.8], room: 'living', y: 0.0 },
		t_neighbor: { local: [8, 14.5], heading: -PI / 2 },
		t_neighborGo: { local: [-14, 14.5], heading: -PI / 2 },
		// backyard
		t_backDoor: { local: [-3.56, -6.6], heading: PI },
		t_steps: { local: [-3.56, -6.05] },
		t_stepsAdrian: { local: [-3.95, -6.25], heading: PI },
		t_stepsLucia: { local: [-3.15, -6.25], heading: PI },
		t_porchLight: { local: [-3.56, -5.72], y: 2.2, heading: PI },
		t_yard: { local: [-3.2, -10.5], heading: 0 },
		t_kidYard: { local: [-1.2, -11.5], heading: 0 },
		t_kidSteps: { local: [-3.5, -7.4], heading: 0 },
		t_camSteps: { local: [-1.8, -9.4], y: 0.0 },
		t_camPullFrom: { local: [-3.3, -10.0], y: 0.4 },
		t_camPullTo: { local: [-3.0, -21.0], y: 4.5 },
	},
};

for (const id in T_LOCATIONS) if (T_LOCATIONS.hasOwnProperty(id)) STORY_LOCATIONS[id] = T_LOCATIONS[id];
for (const id in T_POINTS)
{
	if (!T_POINTS.hasOwnProperty(id) || !STORY_LOCATIONS[id]) continue;
	const L = STORY_LOCATIONS[id];
	if (!L.points) L.points = {};
	for (const p in T_POINTS[id]) if (T_POINTS[id].hasOwnProperty(p)) L.points[p] = T_POINTS[id][p];
}
// ==== END ====

// =====================================================================================================
// resolving
// =====================================================================================================

export interface Where { x: number; y: number; z: number; heading: number; ok: boolean; }

export interface LocationEnv
{
	data: any;                         // MapData (buildings, heightAt)
	plans(): any[];                    // ctx.buildingsPlans (interior rooms), may be empty
	setOrigin(setId: string): number[];   // world [x, y, z] of a built set (or null)
	propPos?(ref: string, out: Where): boolean;   // [U] 'sedan.hood': an anchor of a spawned prop
	actorPos(id: string, out: Where): boolean;
	playerPos(out: Where): boolean;
}

const LOC_CACHE: { [id: string]: any } = {};

/** Merges realism-config.js story.locations over the built-in table (called once by the director). */
export function applyLocationOverrides(over: any): void
{
	if (!over || typeof over !== 'object') return;
	for (const id in over)
	{
		if (!over.hasOwnProperty(id) || !over[id] || typeof over[id] !== 'object') continue;
		const o = over[id];
		const base: any = STORY_LOCATIONS[id] || (STORY_LOCATIONS[id] = { name: o.name || id, points: {} });
		for (const k in o)
		{
			if (!o.hasOwnProperty(k)) continue;
			if (k === 'points' && o.points && typeof o.points === 'object')
			{
				if (!base.points) base.points = {};
				for (const p in o.points) if (o.points.hasOwnProperty(p)) base.points[p] = Object.assign({}, base.points[p] || {}, o.points[p]);
			}
			else base[k] = o[k];
		}
		if (o.at && !o.building) delete base.building;   // a world point given in the config wins over the building
		delete LOC_CACHE[id];
	}
}

/** The building a location stands on (nearest match), cached per data set. */
export function locationBuilding(id: string, data: any): any
{
	const L = STORY_LOCATIONS[id];
	if (!L || !L.building || !data || !Array.isArray(data.buildings)) return null;
	const c = LOC_CACHE[id];
	if (c && c.data === data) return c.b;
	const q = L.building;
	let best: any = null, bd = 1e18;
	for (let i = 0; i < data.buildings.length; i++)
	{
		const b = data.buildings[i];
		if (q.kind && b.kind !== q.kind) continue;
		if (q.sub && b.sub !== q.sub) continue;
		if (q.custom && b.custom !== q.custom) continue;
		if (q.boarded && !b.boarded) continue;
		const dx = b.x - q.near[0], dz = b.z - q.near[1];
		const d = dx * dx + dz * dz;
		if (d < bd) { bd = d; best = b; }
	}
	LOC_CACHE[id] = { data: data, b: best };
	return best;
}

function roomOf(env: LocationEnv, b: any, type: string): any
{
	const plans = env.plans() || [];
	for (let i = 0; i < plans.length; i++)
	{
		const p = plans[i];
		if (p.b !== b && !(p.b && b && p.b.id === b.id && p.b.x === b.x)) continue;
		for (let r = 0; r < p.rooms.length; r++) if (p.rooms[r].type === type) return p.rooms[r];
		return p.rooms.length ? p.rooms[0] : null;
	}
	return null;
}

function groundAt(data: any, x: number, z: number): number
{
	try { const y = data.heightAt(x, z); return isFinite(y) ? y : 0; } catch (e) { return 0; }
}

/** Resolves a location point ('cornerStore' / 'cornerStore.cashier') into out. */
export function resolveLocation(ref: string, env: LocationEnv, out: Where): boolean
{
	const dot = ref.indexOf('.');
	const id = dot >= 0 ? ref.slice(0, dot) : ref;
	const pname = dot >= 0 ? ref.slice(dot + 1) : '';
	const L = STORY_LOCATIONS[id];
	out.ok = false;
	if (!L) return false;
	const pts = L.points || {};
	const P: LocPoint = pname ? pts[pname] : (pts.door || null);
	if (pname && !P) return false;
	const b = locationBuilding(id, env.data);
	if (P && P.set)
	{
		const o = L.set ? env.setOrigin(L.set) : null;
		const base = o || setAnchor(id, env);
		const lx = P.local ? P.local[0] : 0, lz = P.local ? P.local[1] : 0;
		out.x = base[0] + lx; out.z = base[2] + lz;
		out.y = base[1] + (P.y || 0);
		out.heading = P.heading || 0;
		out.ok = true;
		return true;
	}
	if (P && P.at)
	{
		out.x = P.at[0]; out.z = P.at[P.at.length === 3 ? 2 : 1];
		out.y = (P.at.length === 3 ? P.at[1] : groundAt(env.data, out.x, out.z)) + (P.y || 0);
		out.heading = P.heading || 0;
		out.ok = true;
		return true;
	}
	if (b)
	{
		const lx = P && P.local ? P.local[0] : 0;
		const lz = P && P.local ? P.local[1] : b.d / 2 + 1.5;
		const c = Math.cos(b.rot), s = Math.sin(b.rot);
		out.x = b.x + lx * c + lz * s;
		out.z = b.z - lx * s + lz * c;
		let y = NaN;
		if (P && P.room) { const r = roomOf(env, b, P.room); if (r) y = r.y; }
		if (!isFinite(y)) y = P && P.room && typeof b.groundY === 'number' ? b.groundY + 0.25 : groundAt(env.data, out.x, out.z);
		out.y = y + (P && P.y ? P.y : 0);
		out.heading = (P && typeof P.heading === 'number' ? P.heading : PI) + b.rot;
		out.ok = true;
		return true;
	}
	const a = L.at;
	if (!a) return false;
	out.x = a[0]; out.z = a[a.length === 3 ? 2 : 1];
	out.y = a.length === 3 ? a[1] : groundAt(env.data, out.x, out.z);
	out.heading = L.heading || 0;
	out.ok = true;
	return true;
}

/** World [x, y, z] a location's set is built at (above the building / anchor). */
export function setAnchor(id: string, env: LocationEnv): number[]
{
	const L = STORY_LOCATIONS[id];
	const b = L ? locationBuilding(id, env.data) : null;
	let x = 0, z = 0;
	if (b) { x = b.x; z = b.z; }
	else if (L && L.at) { x = L.at[0]; z = L.at[L.at.length === 3 ? 2 : 1]; }
	return [x, groundAt(env.data, x, z) + SET_LIFT, z];
}

/** The location id whose `set` is setId (first match), or ''. */
export function locationOfSet(setId: string): string
{
	for (const id in STORY_LOCATIONS) if (STORY_LOCATIONS.hasOwnProperty(id) && STORY_LOCATIONS[id].set === setId) return id;
	return '';
}

/** Resolves any At (see StoryTypes) into out. */
export function resolveAt(at: At, env: LocationEnv, out: Where): boolean
{
	out.ok = false;
	if (at === null || at === undefined) return false;
	if (typeof at === 'string')
	{
		if (at === 'player') return env.playerPos(out);
		if (at.indexOf('actor:') === 0) return env.actorPos(at.slice(6), out);
		if (at.indexOf('prop:') === 0) return env.propPos ? env.propPos(at.slice(5), out) : false;   // [U] 'prop:<id>.<anchor>' (hood, roof)
		return resolveLocation(at, env, out);
	}
	if (Array.isArray(at))
	{
		out.x = at[0]; out.z = at[at.length === 3 ? 2 : 1];
		out.y = at.length === 3 ? at[1] : groundAt(env.data, out.x, out.z);
		out.heading = 0; out.ok = true;
		return true;
	}
	const o: any = at;
	if (o && o.at !== undefined)
	{
		if (!resolveAt(o.at, env, out)) return false;
		out.x += o.dx || 0; out.y += o.dy || 0; out.z += o.dz || 0;
		return true;
	}
	return false;
}

/** Every location point id ('cornerStore', 'cornerStore.cashier', ...), for the tests. */
export function allLocationRefs(): string[]
{
	const out: string[] = [];
	for (const id in STORY_LOCATIONS)
	{
		if (!STORY_LOCATIONS.hasOwnProperty(id)) continue;
		out.push(id);
		const pts = STORY_LOCATIONS[id].points || {};
		for (const p in pts) if (pts.hasOwnProperty(p)) out.push(id + '.' + p);
	}
	return out;
}

/** [U] True when a point / location ref is inside an interior set (set: true point or a set's own frame). */
export function isSetRef(ref: string): boolean
{
	if (typeof ref !== 'string') return false;
	const dot = ref.indexOf('.');
	if (dot < 0) return false;
	const L = STORY_LOCATIONS[ref.slice(0, dot)];
	const p: any = L && L.points ? (L.points as any)[ref.slice(dot + 1)] : null;
	return !!(p && p.set);
}

const EXTERIOR_POINTS = ['door', 't_door', 'street', 't_street', 'entrance', 'arrive', 'lot', 'exit', 't_steps', 't_lotEntry', 'yard', 'start'];

/** [U] An outside, on-the-map point of the location a ref belongs to (its door / street / lot, else the location). */
export function exteriorRef(refOrLocation: string): string
{
	if (typeof refOrLocation !== 'string' || !refOrLocation) return null;
	if (refOrLocation.indexOf('actor:') === 0 || refOrLocation === 'player') return null;
	let id = refOrLocation.split('.')[0];
	if (!STORY_LOCATIONS[id]) { const viaSet = locationOfSet(id); if (viaSet) id = viaSet; else return null; }
	const L: any = STORY_LOCATIONS[id];
	const pts = L.points || {};
	for (const n of EXTERIOR_POINTS) if (pts[n] && !pts[n].set) return id + '.' + n;
	return id;
}
