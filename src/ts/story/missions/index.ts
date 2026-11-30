/*
 * story/missions/index.ts   THE MISSION REGISTRY
 * =================================================================================================
 * Every story mission of "No Turning Back", in play order. One file per mission:
 *
 *     missions/chNN/mNN_<slug>.ts    e.g. missions/ch01/m02_empty_house.ts
 *
 * A mission file exports `MISSION = defineMission({ id, file, title, chapter, order, objectives, steps })`
 * (StoryScript.ts). All of its dialogue, objectives, camera shots, spawns and actions are written in that
 * file as a plain list of steps, so a line or a position is fixed by editing that one file.
 * How to write one: src/ts/story/README-missions.md.
 *
 * To add a mission:
 *   1. create missions/chNN/mNN_<slug>.ts (copy a chapter 1 file),
 *   2. import it below and add it to STORY_MISSIONS (keep chapter / order ascending),
 *   3. run   node .tools/h/build.js && node .tools/h/testMissions.js   (lint + run it end to end).
 *
 * Ids are stored in the save ('realism.story.v1'): never rename a released mission id.
 * The runtime sorts by chapter, then order, then id; the test checks this list is already in that order.
 * Data-only missions can still be added in the site's missions/manifest.json (see StoryMode.ts).
 * =================================================================================================
 */

import { StoryMission } from '../StoryTypes';

// ---------------------------------------------------------------- chapter 1: The Accident
import { MISSION as CH01_M01 } from './ch01/m01_ordinary_day';
import { MISSION as CH01_M02 } from './ch01/m02_empty_house';
import { MISSION as CH01_M03 } from './ch01/m03_the_knock';
import { MISSION as CH01_M04 } from './ch01/m04_what_we_leave_behind';

// ==== ch02-ch04 (branch R) BEGIN ====
// ---------------------------------------------------------------- chapter 2: Consequences
import { MISSION as CH02_M05 } from './ch02/m05_the_interview';
import { MISSION as CH02_M06 } from './ch02/m06_a_town_in_mourning';
import { MISSION as CH02_M07 } from './ch02/m07_the_courtroom';
import { MISSION as CH02_M08 } from './ch02/m08_time_served';
// ---------------------------------------------------------------- chapter 3: A Different City
import { MISSION as CH03_M09 } from './ch03/m09_release_day';
import { MISSION as CH03_M10 } from './ch03/m10_no_fixed_address';
import { MISSION as CH03_M11 } from './ch03/m11_the_first_paycheck';
import { MISSION as CH03_M12 } from './ch03/m12_the_woman_at_the_bus_stop';
// ---------------------------------------------------------------- chapter 4: Lucia
import { MISSION as CH04_M13 } from './ch04/m13_second_encounter';
import { MISSION as CH04_M14 } from './ch04/m14_a_table_for_two';
import { MISSION as CH04_M15 } from './ch04/m15_the_promise';
import { MISSION as CH04_M16 } from './ch04/m16_trouble_has_a_name';
// ==== END ====

// ==== ch05-ch07 (branch S) BEGIN ====
import { MISSION as CH05_M17 } from './ch05/m17_small_favor';
import { MISSION as CH05_M18 } from './ch05/m18_the_introduction';
import { MISSION as CH05_M19 } from './ch05/m19_riaz';
import { MISSION as CH05_M20 } from './ch05/m20_price_of_belonging';
import { MISSION as CH06_M21 } from './ch06/m21_vacancy';
import { MISSION as CH06_M22 } from './ch06/m22_night_clerk';
import { MISSION as CH06_M23 } from './ch06/m23_family_business';
import { MISSION as CH06_M24 } from './ch06/m24_bad_feeling';
import { MISSION as CH07_M25 } from './ch07/m25_other_phone';
import { MISSION as CH07_M26 } from './ch07/m26_lines_we_cross';
import { MISSION as CH07_M27 } from './ch07/m27_handlers_warning';
import { MISSION as CH07_M28 } from './ch07/m28_truth_comes_out';
// ==== END ====

// ==== ch08-ch10 (branch T) BEGIN ====  (imports)
import { MISSION as CH08_M29 } from './ch08/m29_sameers_questions';
import { MISSION as CH08_M30 } from './ch08/m30_the_evidence_room';
import { MISSION as CH08_M31 } from './ch08/m31_the_last_meeting';
import { MISSION as CH08_M32 } from './ch08/m32_no_one_leaves_alone';
import { MISSION as CH09_M33 } from './ch09/m33_the_motel_standoff';
import { MISSION as CH09_M34 } from './ch09/m34_the_arrests';
import { MISSION as CH09_M35 } from './ch09/m35_statements';
import { MISSION as CH10_M36 } from './ch10/m36_sentencing';
import { MISSION as CH10_M37 } from './ch10/m37_a_quiet_apartment';
import { MISSION as CH10_M38 } from './ch10/m38_three_years_later';
import { MISSION as CH10_M39 } from './ch10/m39_the_promise_kept';
// ==== END ====

export const STORY_MISSIONS: StoryMission[] = [
	CH01_M01,
	CH01_M02,
	CH01_M03,
	CH01_M04,
	// ==== ch02-ch04 (branch R) BEGIN ====
	CH02_M05,
	CH02_M06,
	CH02_M07,
	CH02_M08,
	CH03_M09,
	CH03_M10,
	CH03_M11,
	CH03_M12,
	CH04_M13,
	CH04_M14,
	CH04_M15,
	CH04_M16,
	// ==== END ====
	// ==== ch05-ch07 (branch S) BEGIN ====
	CH05_M17,
	CH05_M18,
	CH05_M19,
	CH05_M20,
	CH06_M21,
	CH06_M22,
	CH06_M23,
	CH06_M24,
	CH07_M25,
	CH07_M26,
	CH07_M27,
	CH07_M28,
	// ==== END ====
	// ==== ch08-ch10 (branch T) BEGIN ====
	CH08_M29,
	CH08_M30,
	CH08_M31,
	CH08_M32,
	CH09_M33,
	CH09_M34,
	CH09_M35,
	CH10_M36,
	CH10_M37,
	CH10_M38,
	CH10_M39,
	// ==== END ====
];
