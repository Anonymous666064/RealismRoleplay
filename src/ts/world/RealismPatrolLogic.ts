/*
 * RealismPatrolLogic.ts  [D]
 * --------------------------
 * The pure (DOM / three.js free) half of the police + sheriff patrol gameplay (RealismPatrol.ts):
 * random civilian profiles, the answers people give, what a search finds, when someone runs,
 * charges / fines / pay, dispatch call types and the saved patrol log. Everything takes a random
 * source, so it is deterministic in tests (node --experimental-strip-types).
 */

export type Rnd = () => number;

export function seeded(seed: number): Rnd
{
	let s = (Math.floor(Math.abs(seed)) % 2147483646) + 1;
	return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

export function pick<T>(rnd: Rnd, list: T[]): T { return list[Math.min(list.length - 1, Math.floor(rnd() * list.length))]; }

const FIRST = ['James', 'Maria', 'Devon', 'Ashley', 'Marcus', 'Elena', 'Tyrone', 'Brittany', 'Carlos', 'Jasmine', 'Kevin', 'Sofia', 'Andre', 'Nicole', 'Luis', 'Tanya', 'Brandon', 'Gabriela', 'Darnell', 'Megan', 'Hector', 'Keisha', 'Trevor', 'Rosa', 'Jamal', 'Amber', 'Victor', 'Crystal', 'Dmitri', 'Leah'];
const LAST = ['Johnson', 'Ramirez', 'Williams', 'Nguyen', 'Brooks', 'Castillo', 'Thompson', 'Reyes', 'Carter', 'Morales', 'Price', 'Delgado', 'Washington', 'Kim', 'Harris', 'Ortega', 'Bennett', 'Flores', 'Coleman', 'Vargas', 'Sanders', 'Mendoza', 'Hayes', 'Romero', 'Fisher', 'Chavez'];
const STREETS = ['Palm Ave', 'Mission Blvd', 'Harbor St', 'Vista Dr', 'Grove St', 'Ocean View Rd', 'Mesa Ln', 'Cypress Ct', 'Sunset Way', 'Del Rio St'];
const WARRANTS = ['Failure to appear (traffic)', 'Felony warrant: armed robbery', 'Bench warrant: unpaid fines', 'Probation violation', 'Warrant: aggravated assault', 'Warrant: grand theft auto', 'Warrant: burglary'];
const CONTRA_PERSON = ['a small bag of cannabis', 'a meth pipe', 'an unregistered pistol', 'a switchblade', 'stolen jewelry', 'several pills without a prescription', 'a bag of cocaine'];
const CONTRA_CAR = ['an open container of beer', 'an unregistered pistol under the seat', 'a duffel bag of cannabis', 'burglary tools', 'a stolen license plate', 'a scale and baggies', 'a sawed-off shotgun'];
const COLOURS: [number, string][] = [[0x111111, 'black'], [0xeeeeee, 'white'], [0x999999, 'silver'], [0x555555, 'grey'], [0xaa1111, 'red'], [0x1133aa, 'blue'], [0x116622, 'green'], [0xccaa22, 'gold'], [0x663311, 'brown']];
const MAKES = ['Vapid Stanier', 'Declasse Premier', 'Karin Asterope', 'Albany Primo', 'Ubermacht Oracle', 'Dundreary Admiral', 'Benefactor Schafter', 'Vapid Minivan'];

export interface Profile
{
	name: string;
	dob: string;
	age: number;
	address: string;
	license: 'Valid' | 'Suspended' | 'Expired' | 'None';
	hasId: boolean;
	warrant: string;           // '' when none
	contraband: string;        // on the person, '' when none
	carContraband: string;     // in the vehicle, '' when none
	intoxicated: boolean;
	priors: number;
	temper: 'calm' | 'nervous' | 'hostile';
	flight: number;            // 0..1 how likely to run when cornered
	// vehicle (drivers only)
	plate: string;
	make: string;
	colour: string;
	registration: 'Valid' | 'Expired' | 'Stolen' | '';
	insured: boolean;
	ownerName: string;
}

export function makePlate(rnd: Rnd): string
{
	const L = 'ABCDEFGHJKLMNPRSTUVWXYZ';
	return String(1 + Math.floor(rnd() * 9)) + L[Math.floor(rnd() * L.length)] + L[Math.floor(rnd() * L.length)] + L[Math.floor(rnd() * L.length)] + String(100 + Math.floor(rnd() * 900));
}

export function colourName(hex: number): string
{
	if (typeof hex !== 'number' || !isFinite(hex)) return 'dark';
	const r = (hex >> 16) & 255, g = (hex >> 8) & 255, b = hex & 255;
	let best = 'dark', bd = 1e9;
	for (let i = 0; i < COLOURS.length; i++)
	{
		const c = COLOURS[i][0];
		const d = Math.pow(((c >> 16) & 255) - r, 2) + Math.pow(((c >> 8) & 255) - g, 2) + Math.pow((c & 255) - b, 2);
		if (d < bd) { bd = d; best = COLOURS[i][1]; }
	}
	return best;
}

/**
 * A random civilian. kind 'driver' adds a vehicle; `shady` (0..1) raises the odds of warrants and
 * contraband (dispatch suspects, reckless drivers).
 */
export function makeProfile(rnd: Rnd, kind: 'driver' | 'ped', shady: number = 0, carColour?: number): Profile
{
	const age = 18 + Math.floor(rnd() * 52);
	const year = 2026 - age;
	const sh = Math.max(0, Math.min(1, shady));
	const warrant = rnd() < 0.1 + sh * 0.35 ? pick(rnd, WARRANTS) : '';
	const contraband = rnd() < 0.14 + sh * 0.4 ? pick(rnd, CONTRA_PERSON) : '';
	const carContraband = kind === 'driver' && rnd() < 0.12 + sh * 0.35 ? pick(rnd, CONTRA_CAR) : '';
	const intoxicated = rnd() < 0.08 + sh * 0.15;
	const priors = warrant || contraband ? 1 + Math.floor(rnd() * 5) : (rnd() < 0.25 ? 1 + Math.floor(rnd() * 2) : 0);
	const lr = rnd();
	const license: Profile['license'] = kind === 'ped' ? (lr < 0.75 ? 'Valid' : (lr < 0.88 ? 'None' : 'Expired')) : (lr < 0.82 - sh * 0.2 ? 'Valid' : (lr < 0.92 - sh * 0.1 ? 'Suspended' : (lr < 0.97 ? 'Expired' : 'None')));
	const hiding = !!(warrant || contraband || carContraband);
	const tr = rnd();
	const temper: Profile['temper'] = hiding ? (tr < 0.55 ? 'nervous' : (tr < 0.85 ? 'hostile' : 'calm')) : (tr < 0.7 ? 'calm' : (tr < 0.92 ? 'nervous' : 'hostile'));
	let flight = 0.02;
	if (warrant) flight += warrant.indexOf('Felony') === 0 || warrant.indexOf('aggravated') >= 0 || warrant.indexOf('grand theft') >= 0 ? 0.45 : 0.18;
	if (contraband || carContraband) flight += 0.15;
	if (temper === 'hostile') flight += 0.1;
	flight = Math.min(0.85, flight + sh * 0.1);
	const first = pick(rnd, FIRST), last = pick(rnd, LAST);
	const name = first + ' ' + last;
	const p: Profile = {
		name: name,
		dob: (1 + Math.floor(rnd() * 12)) + '/' + (1 + Math.floor(rnd() * 28)) + '/' + year,
		age: age,
		address: (100 + Math.floor(rnd() * 8900)) + ' ' + pick(rnd, STREETS),
		license: license,
		hasId: rnd() < (warrant ? 0.65 : 0.9),
		warrant: warrant, contraband: contraband, carContraband: carContraband,
		intoxicated: intoxicated, priors: priors, temper: temper, flight: flight,
		plate: '', make: '', colour: '', registration: '', insured: true, ownerName: '',
	};
	if (kind === 'driver')
	{
		p.plate = makePlate(rnd);
		p.make = pick(rnd, MAKES);
		p.colour = carColour !== undefined ? colourName(carColour) : pick(rnd, COLOURS)[1];
		const rr = rnd();
		p.registration = rr < 0.86 - sh * 0.2 ? 'Valid' : (rr < 0.95 - sh * 0.1 ? 'Expired' : 'Stolen');
		p.insured = rnd() < 0.9;
		p.ownerName = p.registration === 'Stolen' ? pick(rnd, FIRST) + ' ' + pick(rnd, LAST) : (rnd() < 0.85 ? name : first.charAt(0) === 'A' ? 'Avis Rentals' : pick(rnd, FIRST) + ' ' + last);
		if (p.registration === 'Stolen') p.flight = Math.min(0.9, p.flight + 0.25);
	}
	return p;
}

// ------------------------------------------------------------------------------------- questions

export interface Question { id: string; label: string; }

export const STOP_QUESTIONS: Question[] = [
	{ id: 'why', label: 'Do you know why I stopped you?' },
	{ id: 'where', label: 'Where are you headed?' },
	{ id: 'drink', label: 'Have you had anything to drink?' },
	{ id: 'car', label: 'Anything in the car I should know about?' },
	{ id: 'owner', label: 'Is this your vehicle?' },
	{ id: 'consent', label: 'Mind if I search the vehicle?' },
];

export const PED_QUESTIONS: Question[] = [
	{ id: 'doing', label: 'What are you up to today?' },
	{ id: 'live', label: 'Do you live around here?' },
	{ id: 'drink', label: 'Have you been drinking?' },
	{ id: 'person', label: 'Anything on you I should know about?' },
	{ id: 'record', label: 'Ever been arrested?' },
	{ id: 'consent', label: 'Mind if I pat you down?' },
];

export interface Answer { text: string; tell: string; consent?: boolean; }

function vary(rnd: Rnd, p: Profile, calm: string[], nervous: string[], hostile: string[]): string
{
	return pick(rnd, p.temper === 'hostile' ? hostile : (p.temper === 'nervous' ? nervous : calm));
}

/** What the person says to a question, plus a "tell" the officer notices (may be ''). */
export function answer(p: Profile, id: string, rnd: Rnd): Answer
{
	const hideCar = !!p.carContraband, hidePerson = !!p.contraband, wanted = !!p.warrant;
	let text = '', tell = '';
	switch (id)
	{
		case 'why':
			text = vary(rnd, p, ['Was I going a little fast? Sorry, officer.', 'No idea, officer. Is something wrong?', 'I think my tail light might be out?'],
				['Uh... no? I was driving fine, right?', 'Was it the stop sign? I... I stopped. Mostly.', 'I really need to get going, is this gonna take long?'],
				['You tell me. You people stop me for nothing.', 'Probably because of what I look like.', 'I know my rights. Why am I being detained?']);
			break;
		case 'where':
		case 'doing':
			text = vary(rnd, p, ['Heading home from work.', 'Just grabbing groceries.', 'Picking up my kid from practice.', 'Meeting a friend for lunch.'],
				['Just... around. Nowhere really.', 'My cousin\'s place. Or my friend\'s. Somewhere over there.', 'Nothing! Just walking. Is that illegal now?'],
				['None of your business.', 'Wherever I want.', 'Why does that matter to you?']);
			if ((wanted || hidePerson || hideCar) && rnd() < 0.5) tell = 'Story doesn\'t add up, keeps looking away.';
			break;
		case 'live':
			text = p.temper === 'hostile' ? 'Doesn\'t matter where I live.' : (rnd() < 0.6 ? 'Yeah, over on ' + p.address.replace(/^\d+ /, '') + '.' : 'No, just visiting.');
			break;
		case 'drink':
			if (p.intoxicated)
			{
				text = pick(rnd, ['Just one or two... beers.', 'Nah. Nothing. Okay, maybe a little.', 'I\'m good, I\'m totally fine to drive.']);
				tell = 'Smell of alcohol, slurred speech, red eyes.';
			}
			else text = vary(rnd, p, ['No, nothing at all.', 'Not a drop, officer.', 'I don\'t drink.'], ['No! Why, do I look drunk?', 'No, no. Nothing.'], ['No. Want me to blow in something?', 'Nope.']);
			break;
		case 'car':
			if (hideCar)
			{
				text = pick(rnd, ['No, nothing.', 'Just my gym bag.', 'Why would there be anything?']);
				tell = rnd() < 0.7 ? 'Glances toward the back seat.' : 'Hands shaking on the wheel.';
			}
			else text = vary(rnd, p, ['Nope, just my stuff.', 'Nothing, you can look if you want.'], ['N-no. Nothing.', 'Just some trash, sorry it\'s messy.'], ['Nothing that concerns you.', 'No.']);
			break;
		case 'person':
			if (hidePerson)
			{
				text = pick(rnd, ['No sir, nothing.', 'Just my phone and wallet.', 'Why, what are you looking for?']);
				tell = rnd() < 0.7 ? 'Keeps touching a jacket pocket.' : 'Blades their body away from you.';
			}
			else text = vary(rnd, p, ['Just my keys and phone.', 'Nothing, officer.'], ['No! I mean, no.', 'Just my wallet.'], ['Nothing. Are we done?', 'Nope.']);
			break;
		case 'owner':
			if (p.registration === 'Stolen') { text = pick(rnd, ['It\'s my buddy\'s. He lent it to me.', 'Yeah, it\'s mine. Bought it last week.', 'My uncle\'s car.']); tell = 'Can\'t name the registered owner.'; }
			else text = p.ownerName === p.name ? 'Yes, it\'s mine.' : (p.ownerName === 'Avis Rentals' ? 'It\'s a rental.' : 'It belongs to ' + p.ownerName.split(' ')[0] + ', family.');
			break;
		case 'record':
			if (p.priors > 0) text = p.temper === 'calm' ? 'Once, a long time ago.' : pick(rnd, ['Maybe once or twice.', 'That was a misunderstanding.', 'Why, you gonna look it up anyway?']);
			else text = 'No, never.';
			if (wanted && rnd() < 0.6) tell = 'Visibly tenses up.';
			break;
		case 'consent':
		{
			const hiding = id === 'consent' && (hideCar || hidePerson);
			let yes = !hiding && p.temper !== 'hostile' ? rnd() < 0.85 : (hiding ? rnd() < 0.15 : rnd() < 0.3);
			text = yes ? pick(rnd, ['Sure, go ahead.', 'Fine, I\'ve got nothing to hide.', 'Okay, whatever.']) : pick(rnd, ['No, I don\'t consent to any searches.', 'Do you have a warrant?', 'I\'d rather you didn\'t.']);
			if (!yes && hiding) tell = 'Refused quickly.';
			return { text: text, tell: tell, consent: yes };
		}
		default:
			text = '...';
	}
	return { text: text, tell: tell };
}

// -------------------------------------------------------------------------------------- outcomes

/** Does the person run? trigger: what the officer just did. */
export function willFlee(p: Profile, trigger: 'start' | 'out' | 'search' | 'arrest' | 'run' | 'approach', rnd: Rnd): boolean
{
	const k = { start: 0.25, approach: 0.35, run: 0.55, out: 0.5, search: 0.7, arrest: 0.9 }[trigger] || 0.3;
	return rnd() < p.flight * k;
}

export interface SearchResult { found: string[]; text: string; }

export function search(p: Profile, what: 'person' | 'vehicle', rnd: Rnd): SearchResult
{
	const found: string[] = [];
	if (p.contraband && rnd() < 0.92) found.push(p.contraband);
	if (what === 'vehicle' && p.carContraband && rnd() < 0.95) found.push(p.carContraband);
	if (what === 'vehicle' && p.registration === 'Stolen' && rnd() < 0.5) found.push('a punched ignition (vehicle likely stolen)');
	const text = found.length ? 'Search found: ' + found.join(', ') + '.' : pick(rnd, what === 'vehicle' ? ['Vehicle search: nothing illegal found.', 'Vehicle is clean. Fast food wrappers and a phone charger.'] : ['Pat-down: nothing illegal found.', 'Pat-down: keys, phone, wallet. Clean.']);
	return { found: found, text: text };
}

export interface Violation { id: string; label: string; fine: number; }

export const VIOLATIONS: Violation[] = [
	{ id: 'speed', label: 'Speeding', fine: 150 },
	{ id: 'stop', label: 'Running a stop sign / red light', fine: 120 },
	{ id: 'reckless', label: 'Reckless driving', fine: 300 },
	{ id: 'reg', label: 'Expired registration', fine: 90 },
	{ id: 'dl', label: 'Driving on a suspended / no license', fine: 350 },
	{ id: 'insurance', label: 'No proof of insurance', fine: 200 },
	{ id: 'jaywalk', label: 'Jaywalking', fine: 60 },
	{ id: 'intox', label: 'Public intoxication', fine: 180 },
	{ id: 'loiter', label: 'Loitering / trespass', fine: 100 },
];

/** Citation reasons that fit what the officer knows (always at least one). */
export function violationsFor(p: Profile, isStop: boolean, known: { docs: boolean; ran: boolean }): Violation[]
{
	const out: Violation[] = [];
	const add = (id: string) => { for (let i = 0; i < VIOLATIONS.length; i++) if (VIOLATIONS[i].id === id) out.push(VIOLATIONS[i]); };
	if (isStop)
	{
		add('speed'); add('stop'); add('reckless');
		if ((known.docs || known.ran) && p.registration === 'Expired') add('reg');
		if ((known.docs || known.ran) && p.license !== 'Valid') add('dl');
		if (known.docs && !p.insured) add('insurance');
	}
	else
	{
		add('jaywalk'); add('loiter');
		if (p.intoxicated) add('intox');
	}
	return out;
}

/** Arrest charges from what is known about the person. */
export function charges(p: Profile, found: string[], fled: boolean, known: { ran: boolean }, isStop: boolean): string[]
{
	const c: string[] = [];
	if (known.ran && p.warrant) c.push('Outstanding warrant: ' + p.warrant);
	for (let i = 0; i < found.length; i++)
	{
		const f = found[i];
		if (/pistol|shotgun|switchblade/.test(f)) c.push('Unlawful possession of a weapon');
		else if (/cannabis|meth|cocaine|pills|scale/.test(f)) c.push('Possession of a controlled substance');
		else if (/stolen|punched/.test(f)) c.push('Possession of stolen property');
		else if (/burglary tools/.test(f)) c.push('Possession of burglary tools');
		else if (/open container/.test(f)) c.push('Open container in a vehicle');
	}
	if (isStop && known.ran && p.registration === 'Stolen') c.push('Grand theft auto');
	if (isStop && known.ran && p.license === 'Suspended') c.push('Driving on a suspended license');
	if (p.intoxicated && isStop) c.push('Driving under the influence');
	if (fled) c.push('Evading / resisting an officer');
	const out: string[] = [];
	for (let i = 0; i < c.length; i++) if (out.indexOf(c[i]) < 0) out.push(c[i]);
	return out;
}

/** True when the arrest has at least one charge that sticks. */
export function lawfulArrest(chargeList: string[]): boolean { return chargeList.length > 0; }

export interface PayTable { citation: number; warning: number; arrest: number; perCharge: number; wrongful: number; questioned: number; }
export const PAY_DEFAULTS: PayTable = { citation: 40, warning: 15, arrest: 150, perCharge: 60, wrongful: -100, questioned: 10 };

export function bookingPay(chargeList: string[], t: PayTable = PAY_DEFAULTS): number
{
	if (!chargeList.length) return t.wrongful;
	return t.arrest + t.perCharge * Math.min(6, chargeList.length);
}

// ---------------------------------------------------------------------------------------- dispatch

export interface CallType { id: string; title: string; priority: 1 | 2 | 3; pay: number; suspect: number; flee: number; work: string; time: number; }

/**
 * suspect: chance a suspect is on scene (0 = none, 1 = always); flee: chance the suspect runs when
 * the officer gets close; work: the hold action when there is no suspect; time: minutes to respond.
 */
export const CALL_TYPES: CallType[] = [
	{ id: 'suspicious', title: 'Suspicious person', priority: 2, pay: 160, suspect: 1, flee: 0.15, work: '', time: 6 },
	{ id: 'shoplift', title: 'Shoplifter at a store', priority: 2, pay: 220, suspect: 1, flee: 0.5, work: '', time: 6 },
	{ id: 'disturb', title: 'Disturbance / fight', priority: 1, pay: 240, suspect: 1, flee: 0.35, work: '', time: 5 },
	{ id: 'alarm', title: 'Burglar alarm', priority: 2, pay: 180, suspect: 0.4, flee: 0.8, work: 'Check the doors and windows', time: 6 },
	{ id: 'noise', title: 'Noise complaint', priority: 3, pay: 110, suspect: 0, flee: 0, work: 'Knock and talk to the residents', time: 8 },
	{ id: 'accident', title: 'Minor traffic collision', priority: 2, pay: 150, suspect: 0, flee: 0, work: 'Take statements and clear the scene', time: 6 },
	{ id: 'welfare', title: 'Welfare check', priority: 3, pay: 120, suspect: 0, flee: 0, work: 'Check on the resident', time: 8 },
	{ id: 'reckless', title: 'Reckless driver reported', priority: 1, pay: 200, suspect: 0, flee: 0, work: '', time: 5 },
];

export function callPay(t: CallType, distance: number, minutesLate: number): number
{
	const dist = Math.min(150, Math.max(0, distance) * 0.15);
	const late = Math.max(0, minutesLate) * 15;
	return Math.max(40, Math.round(t.pay + dist + (4 - t.priority) * 15 - late));
}

// -------------------------------------------------------------------------------------- save state

export const SAVE_KEY = 'realism.patrol.v1';

export interface PatrolStats { stops: number; questioned: number; citations: number; warnings: number; arrests: number; booked: number; calls: number; earned: number; fled: number; }
export interface PatrolLogEntry { t: number; kind: string; text: string; }
export interface JailEntry { name: string; charges: string[]; dept: string; t: number; }
export interface PatrolSave { v: 1; stats: PatrolStats; log: PatrolLogEntry[]; jail: JailEntry[]; }

export function emptySave(): PatrolSave
{
	return { v: 1, stats: { stops: 0, questioned: 0, citations: 0, warnings: 0, arrests: 0, booked: 0, calls: 0, earned: 0, fled: 0 }, log: [], jail: [] };
}

export function parseSave(raw: string | null): PatrolSave
{
	const s = emptySave();
	if (!raw) return s;
	try
	{
		const o = JSON.parse(raw);
		if (!o || o.v !== 1) return s;
		if (o.stats) for (const k in s.stats) if (typeof o.stats[k] === 'number' && isFinite(o.stats[k])) (s.stats as any)[k] = o.stats[k];
		if (Array.isArray(o.log)) s.log = o.log.filter((e: any) => e && typeof e.text === 'string').slice(0, 40);
		if (Array.isArray(o.jail)) s.jail = o.jail.filter((e: any) => e && typeof e.name === 'string' && Array.isArray(e.charges)).slice(0, 20);
	}
	catch (e) { /* corrupt: start over */ }
	return s;
}

export function addLog(s: PatrolSave, kind: string, text: string, now: number = Date.now()): void
{
	s.log.unshift({ t: now, kind: kind, text: text });
	if (s.log.length > 40) s.log.length = 40;
}
