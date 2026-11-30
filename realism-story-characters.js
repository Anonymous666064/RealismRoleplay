/*
 * realism-story-characters.js : the people in Story Mode "No Turning Back" (39 missions).
 * --------------------------------------------------------------------------------------------------
 * Load it in index.html right AFTER realism-config.js and BEFORE the game bundle:
 *     <script src="realism-config.js"></script>
 *     <script src="realism-story-characters.js"></script>
 *     <script src="build/sketchbook.min.js"></script>
 * Edit and reload the page; no build needed. If this file is missing the story falls back to
 * REALISM_CONFIG.story.cast (realism-config.js), then to the built-in cast in src/ts/story/StoryActors.ts.
 * Entries here win field by field: you only need to write the fields you change.
 *
 * One entry per character id (the id the mission scripts use: say('adrian', ...), spawnActor('lucia', ...)).
 * Every field is optional:
 *
 *   displayName  name shown on the dialogue box and the minimap blip            e.g. "Detective Park"
 *   gender       'male' | 'female': which default model / clips to borrow when model is '' or fails to load
 *   model        path to a .glb, e.g. 'build/assets/characters/adrian.glb'
 *                  - the game's male.glb / female.glb are dressed in the colours below (like the pedestrians);
 *                    any other file is shown as it is (its own textures)
 *                  - '' = the default model for the gender (ethan: '' = the player's own model)
 *                  - a missing or broken file falls back to the default model with one console warning
 *   scale        the file's unit scale: 0.01 = exported in centimetres (the game's characters), 1 = metres
 *   fit          true (default): after scale, the model is fitted to heightM, so a wrong scale can't make a
 *                giant or an ant. false: scale (x sizeMul) is used as is and heightM is ignored for the size.
 *   heightM      standing height in metres (default 1.78 male, 1.66 female)
 *   sizeMul      extra size multiplier on top of the fit (default 1)
 *   offset       [x, y, z] metres, moves the VISUAL only (x right, y up, z forward of the character). The
 *                character's position, collision and seat / follow distances don't change. Use it when a
 *                model's feet float or sink: offset: [0, -0.03, 0]
 *   rotation     [x, y, z] degrees, rotates the VISUAL only, e.g. [0, 180, 0] for a model exported facing -z
 *   anims        clip names inside your .glb to use: { walk: 'Walking', idle: 'Idle', sit: 'Sitting' }.
 *                Missing ones use the file's 'walk' / 'idle' clips, then the default model's. Leave sit out to
 *                use the automatic seated pose (solved per rig: thighs level, knees 90 deg, feet flat).
 *   sitBack      metres the seated character sits back from the seat's front edge (default 0.1)
 *   skin / shirt / pants / shoes   [r, g, b] 0..1 outfit colours (game's male.glb / female.glb only)
 *   tint         minimap blip / name colour, '#rrggbb'
 *   voicePitch   reserved (dialogue is subtitles only for now)
 *   youngHeightM ethan only: his height in chapter 1 (age 17)
 *   waitTone     [X] 'interrogation' | 'friendly' | 'neutral': which idle-prompt lines this person says while waiting
 *                for your answer (realism-config.js story.idlePrompts). Left out = guessed from the id / name.
 *
 * [X] Names: ethan = the protagonist you play (Ethan Vale), adrian = his friend who is shot in chapter 1
 * (Adrian Cole); adriansMother / adriansFather are Adrian's parents. (Swapped from the first draft.)
 */
window.REALISM_STORY_CHARACTERS = {
        // Example of a custom model (remove the leading // to use it):
        // adrian: { model: 'build/assets/characters/adrian.glb', scale: 1, heightM: 1.76, offset: [0, 0, 0], rotation: [0, 180, 0], anims: { walk: 'Walk', idle: 'Idle' } },

        ethan: { displayName: "Ethan", model: '', scale: 0.01, heightM: 1.80, youngHeightM: 1.74, shirt: [0.16, 0.2, 0.28], pants: [0.2, 0.22, 0.26], tint: '#f1c40f', voicePitch: 1.0 },
        adrian: { displayName: "Adrian", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.76, shirt: [0.85, 0.32, 0.12], pants: [0.25, 0.3, 0.5], tint: '#ff9f43', voicePitch: 1.05 },
        lucia: { displayName: "Lucia", model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.66, shirt: [0.55, 0.12, 0.2], pants: [0.12, 0.12, 0.13], tint: '#ff6b9a', voicePitch: 1.0 },
        riaz: { displayName: "Riaz", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.79, shirt: [0.1, 0.1, 0.11], pants: [0.1, 0.1, 0.11], tint: '#c0392b', voicePitch: 0.9 },
        sameer: { displayName: "Sameer", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.81, shirt: [0.32, 0.12, 0.12], pants: [0.14, 0.14, 0.16], tint: '#e74c3c', voicePitch: 0.95 },
        marcus: { displayName: "Marcus Reed", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.84, shirt: [0.82, 0.84, 0.86], pants: [0.2, 0.22, 0.28], tint: '#3498db', voicePitch: 0.9 },
        park: { displayName: "Detective Park", model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.65, shirt: [0.3, 0.32, 0.36], pants: [0.18, 0.18, 0.2], tint: '#5dade2', voicePitch: 1.0 },
        nia: { displayName: "Nia", model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.64, shirt: [0.2, 0.55, 0.3], pants: [0.25, 0.3, 0.5], tint: '#2ecc71', voicePitch: 1.1 },
        tomas: { displayName: "Tomas", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.75, shirt: [0.24, 0.34, 0.5], pants: [0.3, 0.32, 0.36], tint: '#95a5a6', voicePitch: 0.95 },
        farah: { displayName: "Farah", model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.67, shirt: [0.55, 0.3, 0.6], pants: [0.12, 0.12, 0.13], tint: '#a569bd', voicePitch: 1.0 },
        holt: { displayName: "Deputy Commissioner Holt", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.80, shirt: [0.12, 0.16, 0.3], pants: [0.12, 0.16, 0.3], tint: '#34495e', voicePitch: 0.85 },
        sloane: { displayName: "Judge Sloane", model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.68, shirt: [0.08, 0.08, 0.09], pants: [0.08, 0.08, 0.09], tint: '#7f8c8d', voicePitch: 0.95 },
        mother: { displayName: "Mother", model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.64, shirt: [0.45, 0.55, 0.7], pants: [0.3, 0.32, 0.36], tint: '#f8c291', voicePitch: 1.0 },
        adriansMother: { displayName: "Adrian's Mother", model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.63, shirt: [0.2, 0.2, 0.24], pants: [0.14, 0.14, 0.16], tint: '#b8a089', voicePitch: 1.0 },
        adriansFather: { displayName: "Adrian's Father", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.80, shirt: [0.3, 0.3, 0.34], pants: [0.16, 0.16, 0.18], tint: '#8d7b68', voicePitch: 0.9 },
        officerDaniels: { displayName: "Officer Daniels", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.82, shirt: [0.1, 0.16, 0.34], pants: [0.1, 0.12, 0.2], tint: '#2f6fe4', voicePitch: 0.9 },
        officerRuiz: { displayName: "Officer Ruiz", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.77, shirt: [0.1, 0.16, 0.34], pants: [0.1, 0.12, 0.2], tint: '#2f6fe4', voicePitch: 0.95 },
        cashier: { displayName: "Cashier", model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.66, shirt: [0.85, 0.15, 0.15], pants: [0.2, 0.25, 0.4], tint: '#e67e22', voicePitch: 1.0 },
        // ---- ch02-ch04
        attorney: { displayName: "Attorney", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.78, shirt: [0.18, 0.2, 0.26], pants: [0.18, 0.2, 0.26], tint: '#9b59b6', voicePitch: 0.95 },
        prosecutor: { displayName: "Prosecutor", model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.70, shirt: [0.26, 0.24, 0.3], pants: [0.14, 0.14, 0.18], tint: '#8e44ad', voicePitch: 1.0 },
        counselor: { displayName: "Counselor", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.74, shirt: [0.55, 0.5, 0.42], pants: [0.3, 0.28, 0.24], tint: '#16a085', voicePitch: 0.95 },
        cellmate: { displayName: "Cell Mate", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.86, shirt: [0.85, 0.45, 0.12], pants: [0.85, 0.45, 0.12], tint: '#d35400', voicePitch: 0.9 },
        inmate: { displayName: "Inmate", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.82, shirt: [0.85, 0.45, 0.12], pants: [0.85, 0.45, 0.12], tint: '#e67e22', voicePitch: 0.9 },
        facilityOfficer: { displayName: "Officer", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.80, shirt: [0.32, 0.36, 0.3], pants: [0.2, 0.22, 0.2], tint: '#7f8c8d', voicePitch: 0.9 },
        student1: { displayName: "Student 1", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.72, shirt: [0.2, 0.45, 0.25], pants: [0.25, 0.3, 0.5], tint: '#bdc3c7', voicePitch: 1.05 },
        student2: { displayName: "Student 2", model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.62, shirt: [0.9, 0.75, 0.3], pants: [0.25, 0.3, 0.5], tint: '#bdc3c7', voicePitch: 1.1 },
        classmate: { displayName: "Classmate", model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.64, shirt: [0.35, 0.3, 0.55], pants: [0.15, 0.15, 0.2], tint: '#bdc3c7', voicePitch: 1.05 },
        passenger: { displayName: "Passenger", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.76, shirt: [0.5, 0.42, 0.34], pants: [0.22, 0.24, 0.3], tint: '#bdc3c7', voicePitch: 1.0 },
        landlord: { displayName: "Landlord", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.70, shirt: [0.82, 0.8, 0.74], pants: [0.32, 0.3, 0.26], tint: '#b9770e', voicePitch: 0.85 },
        employmentCounselor: { displayName: "Employment Counselor", model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.67, shirt: [0.4, 0.55, 0.62], pants: [0.2, 0.2, 0.24], tint: '#48c9b0', voicePitch: 1.0 },
        customer: { displayName: "Customer", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.75, shirt: [0.5, 0.5, 0.52], pants: [0.3, 0.32, 0.36], tint: '#bdc3c7', voicePitch: 1.0 },
        waitress: { displayName: "Waitress", model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.63, shirt: [0.62, 0.78, 0.82], pants: [0.2, 0.2, 0.22], tint: '#f5b7b1', voicePitch: 1.05 },
        debtCollector: { displayName: "Man", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.83, shirt: [0.12, 0.12, 0.14], pants: [0.24, 0.24, 0.28], tint: '#922b21', voicePitch: 0.85 },
        // ---- ch05-ch07
        associate: { displayName: "Associate", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.78, shirt: [0.42, 0.36, 0.28], pants: [0.16, 0.16, 0.18], tint: '#d35400', voicePitch: 0.95 },
        intermediary: { displayName: "Intermediary", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.83, shirt: [0.06, 0.06, 0.08], pants: [0.06, 0.06, 0.08], tint: '#7d3c98', voicePitch: 0.88 },
        riazAssociate: { displayName: "Riaz's Associate", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.86, shirt: [0.2, 0.2, 0.22], pants: [0.12, 0.12, 0.14], tint: '#922b21', voicePitch: 0.85 },
        guest: { displayName: "Guest", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.72, shirt: [0.62, 0.58, 0.4], pants: [0.3, 0.28, 0.24], tint: '#bdc3c7', voicePitch: 1.05 },
        shopOwner: { displayName: "Laundromat Owner", model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.6, shirt: [0.7, 0.62, 0.48], pants: [0.24, 0.26, 0.32], tint: '#a3e4d7', voicePitch: 1.0 },
        buyer: { displayName: "Stranger", model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.8, shirt: [0.14, 0.18, 0.16], pants: [0.1, 0.1, 0.1], tint: '#566573', voicePitch: 0.9 },
        // ---- ch08-ch10  (cast of chapters 8 to 10)
        fedProsecutor: { displayName: "Prosecutor", gender: 'male', model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.78, shirt: [0.18, 0.2, 0.26], pants: [0.14, 0.15, 0.2], tint: '#7f8c8d', voicePitch: 0.95 },
        fedDefense: { displayName: "Defense Attorney", gender: 'female', model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.7, shirt: [0.36, 0.3, 0.42], pants: [0.16, 0.16, 0.2], tint: '#95a5a6', voicePitch: 1.0 },
        luciaCounsel: { displayName: "Lucia's Attorney", gender: 'male', model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.74, shirt: [0.42, 0.44, 0.48], pants: [0.2, 0.2, 0.24], tint: '#95a5a6', voicePitch: 1.0 },
        agentLoudspeaker: { displayName: "Agent (Loudspeaker)", gender: 'male', model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.8, shirt: [0.08, 0.1, 0.16], pants: [0.12, 0.13, 0.16], tint: '#2f6fe4', voicePitch: 0.9 },
        fedAgent1: { displayName: "Federal Agent", gender: 'male', model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.83, shirt: [0.08, 0.1, 0.16], pants: [0.12, 0.13, 0.16], tint: '#2f6fe4', voicePitch: 0.9 },
        fedAgent2: { displayName: "Federal Agent", gender: 'female', model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.7, shirt: [0.08, 0.1, 0.16], pants: [0.12, 0.13, 0.16], tint: '#2f6fe4', voicePitch: 1.0 },
        fedAgent3: { displayName: "Federal Agent", gender: 'male', model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.77, shirt: [0.1, 0.12, 0.18], pants: [0.2, 0.2, 0.18], tint: '#2f6fe4', voicePitch: 0.95 },
        child: { displayName: "Child", gender: 'female', model: 'build/assets/characters/female.glb', scale: 0.01, heightM: 1.1, shirt: [0.95, 0.75, 0.2], pants: [0.25, 0.4, 0.7], shoes: [0.18, 0.43, 0.84], tint: '#f9e79f', voicePitch: 1.4 },
        neighbor: { displayName: "Neighbor", gender: 'male', model: 'build/assets/characters/male.glb', scale: 0.01, heightM: 1.76, shirt: [0.5, 0.62, 0.45], pants: [0.35, 0.33, 0.3], tint: '#a3cb8f', voicePitch: 1.0 },
};
