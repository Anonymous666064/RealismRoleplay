/*
 * realism-config.js  -  San Verano County settings
 * ================================================
 * Loaded by index.html BEFORE build/sketchbook.min.js. No rebuild needed:
 * edit, save, hard refresh (Ctrl+Shift+R).
 *
 * Everything is optional. Anything you leave out keeps its default.
 * Paths are relative to index.html, e.g. 'build/assets/props/hydrant.glb'.
 *
 * Asset override fields (city.props, house.furniture):
 *   model      : path to your .glb
 *   scale      : 1.5  or  [x, y, z]
 *   rotation   : [x, y, z] degrees, fixes models exported facing the wrong way
 *   offset     : [x, y, z] metres (y = up), e.g. sink a model into the ground
 *   castShadow : true / false (false is faster)
 *   disabled   : true hides that asset everywhere
 *
 * Built-in assets face +Z (towards the road / into the room) and stand on y = 0.
 * Export your model the same way, or fix it with rotation / offset.
 */
window.REALISM_CONFIG = {
        // If a .glb 404s on your server, the game tries /build/assets/... and then this URL + the path.
        // Default is your GitHub repo through the jsDelivr CDN. Set to '' to turn the fallback off.
        assetFallbackUrl: 'https://cdn.jsdelivr.net/gh/Anonymous666064/RealismRoleplay@main/Sketchbook-master/',

        // ---------------------------------------------------------------- [Z] title screen / menus
        // GTA-style start: boot logo -> "press Enter" -> loading (real progress) -> display setup (first visit only)
        // -> main menu (Story Mode, Free Roam, Online, Settings, Characters). Esc in game: GTA IV-like pause menu.
        // Brightness + text size live in Settings > Display (localStorage 'realism.display.v1' remembers the setup).
        ui: {
                logoUrl: '',            // boot / title logo image, e.g. 'build/assets/logo.png'. '' = the text "REALISM ROLEPLAY"
                bootSeconds: 2,         // how long the boot logo shows
                skipBootRepeat: true,   // skip the boot logo when the page is reloaded in the same browser tab session
                // loadingTips: ['Loading San Verano County geometry...', 'Tip: press M for the map'],   // replaces the built-in tips
        },

        // Optional in-car MDT GLB. Position/rotation are in police-car local space; rotation is degrees.
        // Leave model empty to use the built-in laptop. Adjust position/scale to fit your vehicle model.
        police: {
                mdtLaptop: {
                        model: '', // e.g. 'build/assets/police_mdt_laptop.glb'
                        position: [0, 0.62, 0.62],
                        rotation: [0, 180, 0],
                        scale: 0.72,
                },
        },

        // Character model fitting (all measurements are metres in-game; no build required).
        // height is the desired standing model height. scale is an extra visual multiplier.
        // y and seatedY are vertical offsets in metres. seatedScale multiplies the standing
        // visual scale while seated. Tweak each gender independently to fit your supplied GLB.
        // [v47] Your GLBs (Armature scaled 0.01) need scale 0.01. Since v47 the game also checks the real
        // skinned height, so a wrong scale here (1, 0.5...) can no longer make a giant: it is refitted to height.
        // Every character you pick in the Characters menu uses the same check.
        player: {
                models: {
                        male: {
                                height: 1.70,
                                scale: 0.01,
                                y: 0,
                                seatedScale: 0.72,
                                seatedY: 0,
                        },
                        female: {
                                height: 1.68,
                                scale: 0.01,
                                y: 0,
                                seatedScale: 0.72,
                                seatedY: 0,
                        },
                        femaleAthlete: {
                                height: 1.70,
                                scale: 0.01,
                                y: 0,
                                seatedScale: 0.72,
                                seatedY: 0,
                        },
                },
        },

        // Same seed = same map. Change it for a different county layout.
        seed: 1337,

        // ---------------------------------------------------------------- performance
        // [v80] Settings > Display / Graphics defaults (players' own choices are saved in localStorage and win)
        display: {
                fpsCap: 60,              // 30 / 45 / 60 / 0 = unlimited
                renderScale: 1,          // 0.5..1 resolution scale
                autoRes: true,           // auto pixel adjustment: lowers resolution when FPS drops under target
                minScale: 0.6,           // lowest resolution auto pixel adjustment may use
                clarity: 0.35,           // 0..1 contrast / crispness
                vibrance: 1.2,           // 0..2 (1 = neutral)
                look: 'vibrant',         // normal / vibrant / warm / cool
                reflections: true,       // environment-map reflections on High / Ultra
                shadowQuality: 'preset', // preset / off / low / medium / high
        },
        performance: {
                // 'auto' picks low on phones / Chromebooks, medium on laptops, high on desktops.
                // Or force one: 'low' | 'medium' | 'high' | 'ultra'
                preset: 'auto',

                // Tweak any preset value on top of the chosen preset, e.g.
                //   pixelRatio: 1        highest render resolution multiplier (0.75 = faster, blurrier)
                //   shadows: false
                //   fxaa: false
                //   viewDistance: 600    metres (fog + camera far plane)
                //   buildingDistance, treeDistance, detailDistance, interiorDistance: metres
                //   pointLights: 4       real lights moved to the nearest lamps / rooms (0 = none)
                //   water: 'simple'      flat water instead of the animated ocean shader
                //   interiors: false     hide furniture entirely
                //   trafficLights: false stop animating the signals
                //   lighting: 'lambert'  cheap per-vertex lighting (low/medium) | 'phong' per-pixel (high/ultra)
                //   bakedShadows: true   ray-cast sun shadows baked into ground + roads at load (free per frame)
                //   shadowMapSize: 1024  realtime shadow resolution, only when shadows: true
                overrides: {},

                // Frame-rate governor: holds this FPS by lowering shadows, water, lights, resolution
                // and view distance step by step, and restores them when there is headroom.
                targetFps: 30,
                adaptive: true,

                // Small FPS / draw-call readout in the bottom-left corner ("Realism v3" = new build loaded).
                showFps: true,

                // Colour strength of the city, roads and terrain (0.2 to 1.2). Sketchbook's sun is strong,
                // so higher values wash everything out to white. Also a live slider in Realism Graphics.
                brightness: 0.55,

                // Free the graphics memory of everything far past its view distance (buildings, trees,
                // props, your .glb models...). It is uploaded again when you come back.
                unloadFar: true,
                unloadMargin: 80,   // metres past the view distance before unloading (stops flicker at the edge)

                // Old 'Realism Graphics' folder in the top-right developer menu. The in-game Settings menu
                // (start screen / pause menu) replaces it. Settings changed there are saved in the browser
                // (localStorage) and win over the values in this file.
                showPanel: false,

                // [E] Optimization manager (src/ts/world/RealismOptimizer.ts). Safe defaults; delete any line to
                // use the default. These are the medium baseline; presets: { low: {...}, high: {...} } below win for that preset.
                // In game: F3 = debug overlay, or in the console: world.realismPerf.stats() / .debug(true)
                // / .setPreset('low') / .setEnabled(false) to compare.
                optimizer: {
                        enabled: true,
                        hysteresis: 0.08,         // things hide at viewDistance + 8% (min 6 m) and show again inside it: no popping
                        hysteresisMin: 6,
                        interiorInsidePad: 4,     // metres: the interior you are in (or next to) is always drawn
                        interiorVehicleFactor: 0.6, // interior distance while driving
                        actorCull: true,          // hide off-screen people (their skinned meshes never cull by themselves)
                        actorCullMinDist: 12,     // ... but never closer than this
                        // characters other than you: update every frame closer than near, every midStride frames
                        // up to mid, farStride up to far, beyondStride past it (time is handed over: same speed)
                        lod: { near: 45, mid: 100, far: 180, midStride: 2, farStride: 4, beyondStride: 8, maxDt: 0.25 },
                        anim: { near: 30, mid: 70, midStride: 2, farStride: 4, maxCatchUp: 1 },   // animation mixers; off screen = paused
                        vehicles: { skipStillBeyond: 30, far: 120, farStride: 3 },   // empty cars only
                        // static colliders far from every moving body leave the physics world (come back before you arrive)
                        physics: { manageChunks: true, keepRadius: 260, margin: 64, opsPerFrame: 6, sleepFarBodies: true, sleepDistance: 150, sleepSpeed: 0.3 },
                        shadows: { every: 2, moveThreshold: 0.75, turnThreshold: 0.035 },   // realtime shadow map redraw rate while the camera is still
                        // frame-time governor (adaptive: true above): seconds below targetFps before a step down,
                        // fast seconds before a step up, cooldowns, and the lock-out after a step up that did not hold
                        governor: { downAfter: 2, upAfter: 8, downCooldown: 3, upCooldown: 10, lockout: 60, maxLockout: 240, maxLevel: 9, fastFactor: 1.6 },
                        memory: { sweepEvery: 20, grace: 45, maxGeometries: 6000, maxTextures: 600, heapFraction: 0.8 },
                        budgetMs: 2,              // per-frame time for queued spawn / build / collider work
                        presets: {
                                low: { actorCullMinDist: 8, lod: { near: 30, mid: 70, far: 130, farStride: 5, beyondStride: 10 }, anim: { near: 20, mid: 50, farStride: 5 }, physics: { keepRadius: 200 }, shadows: { every: 3 }, budgetMs: 1.5 },
                                high: { lod: { near: 60, mid: 130, far: 220, beyondStride: 6 }, anim: { near: 45, mid: 100 }, shadows: { every: 1 }, budgetMs: 3 },
                        },
                },

                // [AF] Highest render pixel ratio on phones / tablets, whatever the preset.
                mobilePixelRatioCap: 1.25,
        },

        // ---------------------------------------------------------------- controls (touch + gamepad) [AF]
        // Keyboard / mouse are unchanged. The pause menu (Controls > Touch & controller) saves overrides.
        controls: {
                touch: 'auto',            // 'auto' = only on touch phones / tablets | 'on' | 'off'
                buttonSize: 1,            // 0.7 .. 1.6
                opacity: 0.6,             // 0.15 .. 1
                lookSensitivity: 1,       // touch camera drag
                leftHanded: false,        // swap stick and buttons
                deadZone: 0.15,           // touch stick dead zone (0..0.5)
                runThreshold: 0.85,       // push the stick this far to run
                steering: 'stick',        // in vehicles: 'stick' | 'buttons'
                rotateHint: true,         // "rotate your phone" hint in portrait
                gamepad: {
                        enabled: true,
                        deadZone: 0.18,          // stick dead zone (radial)
                        triggerDeadZone: 0.08,
                        lookSensitivity: 1,
                        invertY: false,
                        vibration: true,         // crashes, explosions, gunshots (if the pad supports it)
                        runThreshold: 0.9,       // full tilt = run (L3 also sprints)
                        prompts: 'auto',         // 'auto' | 'xbox' | 'playstation' button labels
                },
        },

        // ---------------------------------------------------------------- day / night
        dayNight: {
                enabled: true,        // false = the clock stands still at startHour
                cycleMinutes: 24,     // real minutes for one full game day (24 = one game hour per real minute)
                startHour: 12,        // game time when the world starts, 0..24 (12 = noon, 21.5 = 9:30 PM)
                nightBrightness: 0.35, // 0.05..1, moonlight + ambient at night (higher = brighter nights)
                windowsAtNight: true, // office / shop windows glow at night (free: no extra draw calls)
        },

        // ---------------------------------------------------------------- [AC] world clock, sky and lighting
        world: {
                dayNight: true,          // false = the clock stands still at startHour (wins over dayNight.enabled)
                dayLengthMinutes: 48,    // real minutes per game day (wins over dayNight.cycleMinutes)
                startHour: 17.5,         // 17.5 = golden-hour sunset right after you spawn (wins over dayNight.startHour)
                sunMaxElevation: 62,     // degrees above the horizon at noon (lower = longer shadows)
                showClock: true,         // game clock in the minimap info strip
        },
        graphics: {
                newWater: true,        // [AE] new sea + lake: waves, sky reflection, sun glints, shore foam (false = old ocean)
                stylisedSky: true,       // painted sky: sun disc, drifting clouds, wisps, stars + moon (false = old sky)
                skyQuality: 'auto',      // 'auto' (follows the performance preset) | 'low' | 'medium' | 'high'
                skyCover: 0.35,          // 0..1 cloud cover (0.35 scattered cumulus, 0.85 overcast)
                skyWeather: 'fair',      // 'clear' | 'fair' | 'overcast' | 'rain' | 'storm'
                skyWind: 12,             // m/s cloud drift
                nightEmissiveBoost: 0.8, // neon / signs glow this much brighter at night (0 = off)
                fogByTime: 1,            // fog closes in a little at dusk / night (0 = off)
                exposure: 1.0,           // ACES tone-mapping exposure
                colorGrade: true,        // cheap colour grade inside the tone map (no extra pass); applies on load
                gradeSaturation: 1.2,       // [v80] a little more vibrant by default (was 1.1)
                gradeContrast: 0.12,
                gradeSplit: 1,           // cool shadows / warm highlights
                srgbOutput: 0.15,        // 0..1 blend towards true sRGB output (1 washes out this game's materials)
                // [AB] procedural ez-tree pines and aspens near you (same places, same trunks); 0 = preset value
                proceduralTrees: true,      // false = old trees (and your .glb tree models)
                treeNearDistance: 0,        // metres: full-detail trees closer than this (0 = auto, ~60 m)
                treeDrawDistance: 0,        // metres: thinner trees up to this, low-poly beyond (0 = auto, 110 to 280 m)
                treeNearMax: 0,             // full-detail trees per species at once (0 = auto: 8 / 16 / 32)
                treeMidMax: 0,              // thinner trees per species at once (0 = auto: 70 / 140 / 260)
                treeWind: 1,                // leaf sway strength, 0 = still
                treeTint: 1,                // per-tree colour variety, 0 = all the same
        },

        // ---------------------------------------------------------------- city
        city: {
                streetLights: true,
                trafficLights: true,
                stopSigns: true,
                hydrants: true,
                benches: true,
                trashCans: true,
                gangNeighborhoods: true,
                hoodClutter: true,         // [K] run-down street clutter (decals, dumpsters, burnt cars, hoops, chain-link gaps)
                hoodClutterDensity: 1,     // [K] 0..2 multiplier for that clutter
                trafficCycle: 24,          // seconds for a full signal cycle

                // Swap built-in street furniture for your own models.
                // Names: streetLight, trafficLight, stopSign, fireHydrant, bench, trashCan, dumpster,
                //        chainLinkFence, wreckedCar, trashBag, tire, mattress, barrier, picnicTable,
                //        telescope, flagpole, infoBoard, hoop, weightBench, bleacher, policeCar,
                //        tree, pineTree, hedge, bush
                // (For trees / bushes / hedges the 'vegetation' section below is easier and wins
                //  when both are set.)
                props: {
                        // fireHydrant:  { model: 'build/assets/props/hydrant.glb', scale: 1.0 },
                        // stopSign:     { model: 'build/assets/props/stop_sign.glb', scale: [1, 1.1, 1], rotation: [0, 180, 0] },
                        // streetLight:  { model: 'build/assets/props/light_pole.glb', scale: 1.2, castShadow: false },
                        // trafficLight: { model: 'build/assets/props/traffic_light.glb', scale: 1 },
                        //   (your traffic light model is static; the built-in red/yellow/green lenses still animate on top)
                        // wreckedCar:   { disabled: true },
                },

                // Replace generated buildings with your own models.
                // match fields: label (sign text, e.g. 'DINER'), kind (house, shop, office, apartment,
                // warehouse, civic, farm ...), district (e.g. 'hood'), style.
                // fit: true stretches the model to the building's footprint and height.
                // collider: 'box' (fast) | 'trimesh' (walk inside your model) | 'none'
                buildingModels: [
                        // { match: { label: 'DINER' }, model: 'build/assets/buildings/diner.glb', fit: true, collider: 'trimesh' },
                        // { match: { kind: 'shop', district: 'hood' }, model: 'build/assets/buildings/corner_store.glb', fit: true, chance: 0.5 },
                ],

                // Place any model anywhere. position: [x, z] sits on the ground, [x, y, z] is exact.
                extraModels: [
                        // { model: 'build/assets/props/billboard.glb', position: [150, 530], rotationY: 90, scale: 2, collider: 'box' },
                ],
        },

        // ---------------------------------------------------------------- vegetation
        // Trees, bushes and hedges. Everything is placed for you: hedges go along the FRONT of
        // houses / apartments / offices / shops (gaps left at doors, porches, paths, driveways,
        // entrance steps) and along their SIDES, bushes under windows, in yards, parks and along
        // roads, trees where the map puts them. You never place them one by one.
        //
        // To use YOUR OWN models:
        //   1. Put the .glb files in your project, e.g. build/assets/nature/oak.glb
        //   2. Add the path to a list below:  { model: 'build/assets/nature/oak.glb', scale: 1 }
        //   3. Save and hard refresh (Ctrl+Shift+R). Done.
        // The game measures each model when it loads, stands it on the ground (the origin in
        // Blender doesn't matter), merges its meshes for speed and swaps it in everywhere.
        // Add several entries to a list to mix variants: each tree / bush / hedge picks one, the
        // same one every time for the same seed. An empty list [] keeps the built-in model.
        //
        //   scale      trees / bushes: size x the model's real size (1 = as exported,
        //              0.01 for a model exported in centimetres).
        //              hedges: height / depth x the built-in hedge (1 = about 1 m tall);
        //              the LENGTH is automatic: the model is repeated and stretched to fill
        //              every hedge exactly. [x, y, z] also works (x = length of one hedge tile).
        //   rotation   [x, y, z] degrees, for models exported lying down / facing the wrong way.
        //              (A hedge model made along Z is turned to run along X by itself.)
        //   offset     [x, y, z] metres, e.g. [0, -0.1, 0] sinks it a little into the ground
        //              (hedges only use y).
        //   collider   trees / hedges: true (trunk box / hedge box, default). bushes: false (default).
        //   castShadow true / false (false is faster with realtime shadows on).
        //   weight     how often this variant is picked compared to the others (default 1).
        // Keep vegetation models light (under ~3,000 triangles) for Chromebooks: there are
        // thousands of copies. A model that fails to load falls back to the built-in one
        // (see the browser console, F12, for "[Realism]" messages).
        vegetation: {
                enabled: true,              // false = no hedges / bushes and no custom models

                // Round, leafy trees (parks, yards, street trees downtown)
                trees: [
                        { model: 'build/assets/vegetation/japanese_cherry_tree.glb',   scale: 0.2 }
                ],
                // Conifers (hills, countryside)
                pineTrees: [
                        { model: 'build/assets/vegetation/leaf_tree_-_ps1_low_poly.glb', scale: 1.0 }
                ],
                bushes: [
                        { model: 'build/assets/vegetation/low_poly_stylized_2d_grass.glb', scale: 70.0}
                ],
                hedges: [
                        { model: 'build/assets/vegetation/hedge.glb', scale: 1.0 }
                        
                ],

                // How much of each: 0 = none, 1 = normal, up to 2 = more. Trees can only go down (0 to 1).
                density: { trees: 1, bushes: 2, hedges: 1 },

                frontHedges: true,          // hedges along building fronts / front yards
                sideHedges: true,           // hedges along building sides / lot lines

                randomScale: 0.15,          // trees and bushes vary +/- 15% in size

                // Level of detail for trees: only the trees NEAREST to you use your .glb model, every other
                // tree uses the built-in low-poly model (that's what you see in the distance). As you move,
                // the nearest trees switch over. A model is only downloaded when one of its trees first gets
                // this close, so pine models load when you reach the pine areas, and a model with no tree
                // near you for 30 s frees its graphics memory.
                nearModels: 10,     // how many trees use your model at once (0 = never use your models)
                nearDistance: 120,  // metres: farther trees always stay low-poly
        },

        // ---------------------------------------------------------------- houses
        house: {
                interiors: true,

                // Replace generated houses with your own (picked per house, use chance to mix).
                models: [
                        // { match: { kind: 'house' }, model: 'build/assets/houses/house_a.glb', fit: true, collider: 'trimesh', chance: 0.3 },
                        // { match: { kind: 'house', district: 'hood' }, model: 'build/assets/houses/trap_house.glb', fit: true, collider: 'trimesh' },
                ],

                // Swap furniture for your own models.
                // Names: fridge, stove, counter, sink, diningTable, chair, couch, armchair, coffeeTable,
                //        tv, tvStand, rug, floorLamp, bookshelf, bed, nightstand, wardrobe, dresser,
                //        toilet, bathSink, bathtub, desk, officeChair, shelf, checkout, cooler, booth,
                //        barStool, bunkBed, locker, plant, mattress, trashBag (and more in RealismInteriors.ts)
                furniture: {
                        // fridge: { model: 'build/assets/furniture/fridge.glb', scale: 1 },
                        // tv:     { model: 'build/assets/furniture/tv_55.glb', scale: 0.9, rotation: [0, 180, 0] },
                        // couch:  { model: 'build/assets/furniture/couch.glb', scale: 1.05 },
                },

                // Wall paint palettes, rgb 0..1
                // wallColors: [[0.95, 0.94, 0.9], [0.9, 0.85, 0.72]],
                // hoodWallColors: [[0.62, 0.58, 0.5]],
        },

        // ---------------------------------------------------------------- vehicles
        vehicles: {
                // Sketchfab / any .glb cars: use realism-vehicles.js (next to this file) - fit, wheels, dealer,
                // traffic and parked cars are set up there. The entries below still work (that file wins on the same id).
                // car / heli / airplane are the stock Sketchbook vehicles. Add your own:
                //  base:             'car' | 'heli' | 'airplane'  (which handling / seats it uses)
                //  model:            your .glb
                //  sketchbookFormat: true  -> made with Sketchbook's Blender add-on (wheels, seats, collision inside).
                //                    false -> any .glb: the stock vehicle drives, your model is shown on top.
                //  scale / rotation / offset: fit your body over the stock vehicle (sketchbookFormat false only)
                //  keepBaseWheels:   show the stock wheels under your body (default true)
                types: {
                        // policeCruiser: { base: 'car', model: 'build/assets/vehicles/cruiser.glb', sketchbookFormat: false, scale: 1.0, rotation: [0, 180, 0], offset: [0, -0.3, 0] },
                        // suv:           { base: 'car', model: 'build/assets/vehicles/suv_sketchbook.glb', sketchbookFormat: true },
                        // newsHeli:      { base: 'heli', model: 'build/assets/vehicles/news_heli.glb', sketchbookFormat: false, scale: 1.1 },
                },

                // Where they appear. scenario: downtown | police | sheriff | hospital | airport | port |
                // dealer | suburbs | hood | flats | lookout | prison, or 'all'.
                // position: [x, z] on the ground or [x, y, z] (world metres; the map spans -1024..1024).
                spawns: [
                        // { vehicle: 'policeCruiser', scenario: 'police', position: [256, 580], rotationY: 90 },
                        // { vehicle: 'car', scenario: 'all', position: [150, 530] },
                ],

                // [I] driving physics for every car (suspension + tires). Player Settings (localStorage
                // 'realism.carPhysics' = {"enabled":true,"abs":true,"tc":true}) win over these.
                physics: {
                        enabled: true,        // false = Sketchbook's stock cannon raycast vehicle
                        abs: true,            // ABS-lite: brakes never lock the wheels (handbrake still does)
                        tc: true,             // traction control-lite: no wheelspin on throttle
                        // Per-class tuning. Leave out any value to keep the built-in default. Units:
                        // freqF/freqR Hz (spring rate), zetaBump/zetaRebound damping ratios, travelUp/travelDown m,
                        // antiRollF/antiRollR share of the spring rate, mu peak grip, muSlide sliding/peak,
                        // slipAngle rad, slipRatio, rollInfluence 0..1 (lower = less body roll), brakeG, steerFalloff.
                        presets: {
                                sedan:  {},
                                suv:    { freqF: 1.35, freqR: 1.5, travelUp: 0.13, antiRollF: 0.55, antiRollR: 0.38, mu: 0.98 },
                                truck:  { freqF: 1.25, freqR: 1.45, travelUp: 0.15, mu: 0.92, brakeG: 1.05 },
                                sports: { freqF: 2.0, freqR: 2.15, travelUp: 0.07, mu: 1.18, brakeG: 1.4 },
                                police: { freqF: 1.75, freqR: 1.9, travelUp: 0.09, mu: 1.12, brakeG: 1.35 },
                        },
                        // vehicle type id (vehicles.types / 'police' / 'sheriff') -> preset
                        typeMap: { police: 'police', sheriff: 'police' },
                },

                // [AD] realistic driving for the car YOU drive (parked / NPC cars keep the cheap model above).
                // Engine torque curve, clutch, automatic gearbox, limited-slip differentials, Pacejka tyres with
                // combined slip and load sensitivity, brake balance, handbrake that locks the rears (drifts),
                // road / dirt / grass grip, flip-over recovery. Ported from Patch "realistic-car" (MIT).
                // Player Settings (localStorage 'realism.driving') win over these.
                realisticHandling: true,  // false = the [I] tyre model above for every car
                assists: 'normal',        // 'off' | 'normal' (speed-sensitive lock + countersteer) | 'full'
                abs: true,                // wins over physics.abs when set
                tractionControl: true,    // wins over physics.tc when set
                gearbox: 'auto',          // 'auto' | 'manual' (E shifts up, Q down)
                substepHz: 480,           // wheel / tyre substep rate (240 on the low preset)
                // Optional: override the drive model for every car, real units for a 1200 kg car:
                // handling: { torque: 340, topSpeedKmh: 175, redline: 7000, gears: [3.42, 2.26, 1.68, 1.29, 1.03],
                //             brakeTorque: 4200, handbrakeTorque: 3200, gripScale: 1, drive: 'awd' },
                // Per car: realism-vehicles.js -> handling: { ... } (same keys).
                driveEffects: {
                        enabled: true,
                        skidMarks: true,  // black marks when sliding on tarmac, ruts on dirt / grass (one draw call)
                        smoke: true,      // tyre smoke / dust (one draw call)
                        cameraShake: true,// small shake at speed, when sliding and on hits
                        speedFov: true,   // up to +7 degrees field of view at speed
                },
                // Collisions call window.RealismVehicleDamage.onImpact(vehicle, impulse, worldPoint) when it exists.
                impacts: { enabled: true, minSpeed: 3 },   // m/s of closing speed that counts as a hit
                // [AE] damage: every car (yours, parked, police, traffic) has health. Crashes and bullets hurt it:
                // engine smoke below 45 %, engine fire below 15 %, a few seconds later it explodes and burns out.
                health: 1000,          // hit points
                bulletDamage: 1.5,     // x the weapon's damage per bullet (x1.5 more on the engine half)
                explosionRadius: 9,    // metres: people, cars and loose objects inside get hurt and thrown
                explosionDamage: 140,  // damage to a person at the centre (100 = full health)
                // fireFuse: 5, burnTime: 25, impactThreshold: 5, impactDamage: 30, explosionVehicleDamage: 700, wreckCleanup: 180
        },
        // ---------------------------------------------------------------- [AE] effects / water (newWater lives in graphics)
        fx: {
                vehicleFire: true,     // vehicle health, smoke, fire and explosions (false = cars never take damage)
                maxFires: 4,           // burning cars drawn at once (older ones die down to smoke)
                maxChain: 3,           // explosions in one burst; more wait their turn
        },
        water: {
                waveHeight: 0.6,       // metres (0 = flat). The lake gets lakeWaves x this.
                lakeWaves: 0.3,
                physics: true,         // wading / swimming slows you down, you float in deep water, cars sink and stall
                swimSpeed: 0.45,       // walking speed in deep water (x normal)
                stallDepth: 0.7,       // metres of water before a car's engine dies
        },

        // ---------------------------------------------------------------- NPCs
        // People walk the sidewalks and crosswalks, shop and go home. NPC homes are private (locked).
        // Their parked cars can be stolen with F; a stolen car is yours and is saved where you leave it.
        npcs: {
                enabled: true,
                density: 1,        // 0..2 (also in the in-game Settings, which wins once changed there)
                maxVisible: 20,    // people drawn at once (default 16 on low, 20 medium, 26 high)
                parkedCars: true,
                // residents: 3,     // people per NPC home at density 1 (raise for busier streets)
                // radius: 135,      // metres around the player where people are drawn
                // homeShare: 0.55,  // share of ordinary houses that become private NPC homes
                // carShare: 0.6,    // share of NPC homes with a car out front
                // maxRealCars: 3,   // drivable cars spawned near the player at once
                // carAlarm: true,
                // crosswalks: true, // paint crosswalk stripes at junctions
        },

        // ---------------------------------------------------------------- [N] mature content (18+)
        // Off by default. Turning it on (Settings > Content > Mature content (18+)) asks once to confirm you are 18
        // or older. It only unlocks the private VIP room dances (clubs.vipDance). The player's choice is kept in
        // localStorage 'realism.mature.v1' and wins over this default.
        mature: { enabled: false, requireConfirm: true },

        // ---------------------------------------------------------------- clubs (adult nightclub)
        // 7 permanent nightclubs, each on its own reserved lot (RealismClubSites.ts): one per neighbourhood
        // (Downtown, West Suburbs, The Flats, North Suburbs, Hillcrest Projects, Harbor Row) + one at Verano Beach.
        // Each has a stage with poles + pole dancers, bar, VIP booths, boss office with one-way mirror and
        // neon lights (dark pink / purple + dark red / candy red). They are named on the map and the minimap.
        // Pole dancers do procedural routines and rotate every 15-20 minutes. Aesthetic only, no explicit content.
        clubs: {
                enabled: true,
                maxClubs: -1,                 // -1 = all 7 permanent clubs; 0..6 caps how many get built (legacy `count` is ignored)
                openHours: [21, 4],           // ignored (alwaysOpen is true)
                entryFee: 20,                 // entry fee in game money (paid to the cashier)
                volume: 0.35,                 // music volume 0..1
                dancers: 8,                   // dance floor dancers
                bpm: 124,                     // music tempo
                alwaysOpen: true,             // always open 24/7 (no time restriction)
                poleDancers: 3,               // pole dancers per club (rotate every 15-20 min)
                dancerRotationMinutes: 18,    // minutes before a pole dancer switches out
                // [N] Private VIP dances (only with Mature content (18+) on, see `mature` below). Non-explicit:
                // dancers stay fully clothed. Sit on a VIP couch: [J] lap dance / [K] pole dance; [E] / Backspace / Esc
                // or standing up stops it. price is paid by card, then cash, and booked as club income (dances).
                vipDance: { price: 20, lapSeconds: 75, poleSeconds: 60, refundOnStop: false },
                // [O] VIP room dancers (one per VIP room on floor 2). Female models only, given out in turn so neighbouring
                // rooms differ; each room also varies outfit colours, hair, skin tone and height (+-4%, kept 1.6..1.75 m).
                // scale 0.01 = the same path as the NPCs / player (these glbs' armature node is already scaled 0.01).
                // Walk up to her (1.8 m) for the menu: tease / lap dance (18+ only), tips, compliment, end session.
                vipDancer: {
                        scale: 0.01,
                        models: [
                                { path: 'build/assets/characters/female.glb', height: 1.68, scale: 0.01 },
                                { path: 'build/assets/characters/female-athlete.glb', height: 1.70, scale: 0.01 },
                        ],
                        heightVariation: 0.04, minHeight: 1.6, maxHeight: 1.75, menuRange: 1.8,
                },
                // [O] Love meter per dancer per club (localStorage 'realism.vipLove.v1'). Rises with tips ($100 = tipGain),
                // compliments and watching her dance; decays slowly when idle. Unlocks (all clothed): long lap dance,
                // private encore pole routine, and at max a farewell + a text from her in the phone.
                vipLove: { enabled: true, tipGain: 18, complimentGain: 3, watchRate: 0.12, decayRate: 0.02, decayDelay: 20,
                        sessionRange: 4, tiers: { long: 35, encore: 65, max: 100 } },
                // The lots are reserved when the map is generated, so the clubs are always in the same places.
                // Windows are boarded over. Access is always functional (walk through the door).
        },

        // ---------------------------------------------------------------- [C] shops, clothing, friends, rides, gigs
        // Everything below is optional (these are the defaults). Remove the // to change a value.
        // Shops: walk up to a counter and press E (24/7, markets, takeout); food fills needs; delivery by phone.
        shops: {
                // enabled: true, needsScale: 1, deliveryFee: 5, deliverySeconds: [40, 90],
        },
        // Clothing stores + wardrobes (home, hotel room, club dressing rooms); Clothes app on the phone.
        clothing: {
                // enabled: true, shipping: 5,
        },
        // Friends / contacts / texts / hang out + pick-up requests (contactAt, hangoutAt = friendship points).
        // The same `social` section also holds the laptop social sites' options (RealismSocial.ts):
        // playerName: 'Riley', playerHandle: 'riley', chirpEvery: 10, snapEvery: 40, videoEvery: 120 (game minutes).
        social: {
                // enabled: true, contactAt: 35, hangoutAt: 50, pickupRequests: true, askMinutes: [6, 14],
        },
        // Rides (call a ride) + Rides Driver (drive for money). base / perKm / minFare: what you earn as a driver;
        // customerBase / customerPerKm: what you pay as a rider. requestEvery: seconds between driver requests.
        rideshare: {
                // enabled: true, base: 4, perKm: 9, minFare: 6, requestEvery: [20, 60], customerBase: 5, customerPerKm: 11,
        },
        // Gig work (courier deliveries) in the phone's Gig work app.
        gigs: {
                // enabled: true, base: 14, perKm: 16, refreshSeconds: 150, maxOpen: 3,
        },

        // ---------------------------------------------------------------- [D] police stations + patrol
        // Renovated police department (underground garage + ramp, impound lot) and sheriff station.
        // garageSpawns: on-duty officers can take a patrol car from the station garage.
        policeStations: {
                // enabled: true, garageSpawns: true,
        },
        // Patrol gameplay (on duty as police / sheriff): Y = pull over / question / arrest / escort, O = accept a dispatch call (Shift+O drops it).
        // dispatchMin / dispatchMax: seconds between dispatch calls. pay: money per action.
        patrol: {
                // enabled: true, dispatch: true, dispatchMin: 70, dispatchMax: 160,
                // pay: { citation: 40, warning: 15, arrest: 150, perCharge: 60, questioned: 10 },
        },

        // ---------------------------------------------------------------- [G] properties, For Sale signs, realtor calls
        // SV Realty (laptop, svrealty.sv) sells every buyable building incl. the Verano Peak mountain homes.
        // forSaleSign: your .glb for the For Sale sign (loaded like the NPC / vehicle models: path, /path,
        //   then assetFallbackUrl + path). A simple built-in sign shows until it loads or if it is missing.
        //   rotation is in degrees, offset in metres (sign local: +z = front, faces the street).
        //   panelOffset: where the realtor name / phone panel sits on your model.
        // forSaleMarkers: 'houses' (houses + mountain homes) | 'all' | 'none'. homeSpawn: respawn at a home you own.
        properties: {
                forSaleSign: { model: 'build/assets/props/for_sale_sign.glb', scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0], panelOffset: [0, 1.22, 0.07] },
                // forSaleSigns: true, forSaleMarkers: 'houses', homeMarkers: true, homeSpawn: true,
                // priceScale: 1, sellBack: 0.7, incomeScale: 1, taxRate: 0, blips: true, npcHomes: true,
        },

        // ---------------------------------------------------------------- weapons
        // Tab: weapon wheel (hold, point with the mouse, release or click; a quick tap keeps it open).
        // 1-5: switch directly. Right mouse: aim. Left mouse: fire. R: reload.
        weapons: {
                // slots: ['fists', 'pistol', 'smg', 'shotgun', 'rifle'],   // up to 5, in wheel order (1 = top, clockwise)
                // [B] slots now take up to 9 (keys 1-9); taser + cuffs are added after your list unless extraSlots: false
                // extraSlots: true,
                // scale: 0.62,            // weapon size vs real size (the character is about 1.05 m tall)
                // volume: 1,              // weapon sound volume (also follows the game's master volume)
                // infiniteAmmo: false,
                // muzzleLight: 'auto',    // true | false | 'auto' (no flash light on the 'low' preset)
                // tracers: true,
                // decals: 24,             // bullet holes kept at once (0 = none)
                // aimFov: 0.82,           // zoom while aiming (field of view multiplier)
                // aimDistance: 1.05,      // camera distance while aiming
                // shoulder: [0.42, 0.16], // camera offset while aiming: right, up
                // handRotation: [-90, 0, 0],  // degrees: how the gun sits in the hand when not aiming

                // Per weapon: name, damage, fireRate (rounds per minute), auto, magazine, reserve,
                // reloadTime (s), spread / aimSpread (degrees), range (m), recoil (degrees), pellets, impulse, flashSize (m)
                // Your model: model (.glb, barrel pointing +Z, grip at the origin, real size in metres),
                //             scale, rotation [x, y, z] degrees, offset [x, y, z] metres, muzzle [x, y, z] (barrel end).
                // Your sounds: sounds: { shot: 'x.mp3', reload: 'x.mp3', empty: 'x.mp3' }  (built-in sounds otherwise)
                pistol:  {
                        // damage: 26, fireRate: 360, magazine: 12, reserve: 72, reloadTime: 1.4,
                        // model: 'build/assets/weapons/pistol.glb', scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0], muzzle: [0, 0.055, 0.165],
                        // sounds: { shot: 'build/assets/sounds/pistol_shot.mp3', reload: 'build/assets/sounds/pistol_reload.mp3' },
                },
                smg:     {
                        // damage: 17, fireRate: 850, auto: true, magazine: 30, reserve: 180,
                        // model: 'build/assets/weapons/smg.glb', scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0],
                },
                shotgun: {
                        // damage: 14, pellets: 8, fireRate: 70, magazine: 6, reserve: 36, reloadTime: 2.6,
                        // model: 'build/assets/weapons/shotgun.glb', scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0],
                },
                rifle:   {
                        // name: 'AR-15', damage: 34, fireRate: 600, auto: true, magazine: 30, reserve: 180, range: 220,
                        // model: 'build/assets/weapons/rifle.glb', scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0],
                },
                // [B] taser: target ragdolls and shakes for `seconds`, then gets up. cuffs: LMB on a downed / tased /
                // compliant person within `range` m cuffs or uncuffs them; hold E next to a cuffed person to escort them.
                taser:   {
                        // range: 9, seconds: 7, magazine: 1, reserve: 12,
                },
                cuffs:   {
                        // range: 2.2,
                },
                // Your own weapon: give it a kind (pistol | smg | shotgun | rifle | fists) and put it in slots.
                // revolver: { kind: 'pistol', name: 'Revolver', damage: 45, fireRate: 150, magazine: 6, reserve: 36, recoil: 4 },
        },

        // ---------------------------------------------------------------- [B] ragdoll, taser / cuffs status
        // Death, taser and knockdowns use a cheap 11 box ragdoll. At most maxActive simulate at once; each freezes
        // once it settles (or after maxTime s). JS: world.realismStatus.tase / cuff / isCuffed / isDown / ragdoll.
        ragdoll: {
                // enabled: true, maxActive: 4, maxTime: 6, knockdownTime: 2.5, getUpTime: 0.9, shake: 1,
        },
        // ---------------------------------------------------------------- [B] procedural character animation
        // Reach / push when a door is used, hand on the car door, getting in / out, hands on the steering wheel.
        charAnim: {
                // doors: true, npcDoors: true, vehicles: true,
                // doorRealism: true,   // player grabs the real handle and the leaf follows the hand (false: old reach, door animates itself)
                // doorTime: 1,         // door sequence speed scale (1 = about 1.0-1.35 s incl. the step to the handle)
                // doorAlign: true,     // step to the stand point at the handle first
                // fingerCurl: true,    // curl finger bones on the handle / wheel (rigs that have them)
                // fpDoorLook: true,    // first person: view turns with the body towards the handle
                // driveHeadLook: 0.1,  // radians of head yaw into the turn while driving (0..0.2). driveLean is gone (ignored).
        },
        // ---------------------------------------------------------------- [H] camera
        // Shift+C free camera: WASD move, mouse look, Q/E (or Space) down/up, Shift fast, wheel = speed
        // (saved in localStorage 'realism.freecam.v1'). The player / car is frozen (car handbrake) meanwhile.
        // Third person camera collision: the camera is pulled in front of walls / floors / terrain / props and
        // eases back out. Bodies with realismCameraIgnore = true (glass, fences) are ignored.
        camera: {
                freeCam: {
                        // enabled: true, speed: 0.06, minSpeed: 0.25, maxSpeed: 10, wheelStep: 1.25, vehicleBrake: true, hint: true,
                },
                collision: {
                        // enabled: true, radius: 0.22, minDistance: 0.3, outRate: 4, rays: 3, near: 0.05, nearBelow: 1.4,
                },
        },
        // ---------------------------------------------------------------- [H] story mode
        // "Story Mode" on the start screen. Missions: src/ts/story/missions (code) and missions/manifest.json
        // (data, optional). Progress: localStorage 'realism.story.v1'.
        story: {
                // enabled: true, manifestUrl: '', fetchTimeoutMs: 3000, chainDelay: 3, menuLabel: 'Story Mode',
                // [W] manifestUrl: '' (default) = no data missions, nothing fetched. 'missions/manifest.json' loads them.

                // [U] Between missions you are free: the next mission waits at a glowing start marker (gold story
                // blip on the minimap / big map; Esc menu > "Waypoint: next mission"). Walk in, press E.
                // [W] Every completed mission also has a blue replay icon + ring ("Press E: Replay <title>").
                // Story icons / rings only show in Story Mode (not after a normal Play). No mission select popup.
                //   autoChain: false,      true = the old behaviour (the next mission starts by itself)
                // Reward on a mission's FIRST completion (stable random amount per mission, paid through the economy;
                // a mission can set its own `reward: n`). Replays pay replayReward.
                //   reward: { min: 500, max: 1000, account: 'bank' },   replayReward: 0,
                // Dialogue: lines advance by themselves after their reading time; E / Space / click skips ahead,
                // hold Tab to fast-forward. choiceTimeoutSec > 0 picks a choice's default after that many seconds.
                //   dialogue: { autoAdvance: true, baseSec: 0.9, perCharSec: 0.055, minSec: 2, maxSec: 7, fastForward: 4, choiceTimeoutSec: 0 },
                // [X] The player's character in the story (cast id in realism-story-characters.js). Ethan is the
                // protagonist you play; Adrian is his friend (chapter 1). During cut-scenes the protagonist is shown
                // with the model you are actually playing as (the character you picked), never a fixed model.
                protagonistId: 'ethan',
                // [X] Idle prompts: when you take a while to answer a choice (or an NPC who just spoke waits for you),
                // the last person who spoke (not you) says a short line. First after firstDelay seconds, then every
                // interval[0]..interval[1] seconds, at most max per wait, random, no line twice in a row; it disappears
                // as soon as you answer. The pool follows the speaker's role: realism-story-characters.js waitTone
                // ('interrogation' | 'friendly' | 'neutral'), otherwise guessed (officers, detectives, lawyers, judges,
                // agents = interrogation; family and friends = friendly; everyone else = neutral). enabled: false = off.
                idlePrompts: {
                        enabled: true, firstDelay: 8, interval: [10, 14], max: 4,
                        lines: {
                                interrogation: ['Take your time, but I need an answer.', 'We can sit here all day.', "I'm still here.", 'Talk to me.', 'Do you need a second?', 'Are you okay?', "Don't be shy.", "Silence doesn't help you."],
                                friendly: ['Hey, you good?', "Don't worry about it.", 'Take your time.', "Don't worry, everything will be okay.", 'Are you okay?', 'Talk to me.', "I'm still here.", 'Do you need a second?'],
                                neutral: ['Take your time.', 'Do you need a second?', 'Are you okay?', "Don't be shy.", "I'm still here."],
                        },
                },
                // Props: real models instead of the simple shapes. model: '' keeps the shape.
                //   rotation in degrees, offset in metres, scale a number or [x, y, z]; color tints the car body.
                //   props: { sedan: { model: 'build/assets/car.glb', scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0] },
                //            t_fedSuv: { model: 'build/assets/car.glb', scale: [1.1, 1.12, 1.1], color: '#1c2026' } },

                // [U] Story cast: moved to realism-story-characters.js (window.REALISM_STORY_CHARACTERS), loaded
                // right after this file. It explains every field (model, scale, heightM, offset, rotation, anims, ...).
                // A cast: { ... } here still works as a fallback; that file wins field by field.
                // cast: { adrian: { heightM: 1.76 } },

                // [Q] Story places (src/ts/story/StoryLocations.ts has the full list with comments). Override any
                // location or one of its points here, e.g. move the corner store meeting point or the memorial:
                //   cornerStore: { building: { near: [-138.7, 343.5], kind: 'shop' } },
                //   memorialPark: { at: [-16, 520], points: { photo: { at: [-20, 505] } } },
                //   westbrookMeet: { points: { adrian: { at: [-240, 322], heading: 1.57 } } },
                locations: {
                },
                // ==== ch08-ch10 (branch T) BEGIN ====  (endings and sentencing, chapters 8 to 10)
                // The ending (flags.ending) is picked from the meters (0..100, start 50): luciaTrust at the end of
                // M32 "No One Leaves Alone", federalCooperation at the end of M35 "Statements". Lower than ...
                //   failedCooperationBelow  federalCooperation -> 'failed'      (cautionary: weaker case, harsher sentence)
                //   independentBelow        luciaTrust -> 'independent'         (non-canon: Lucia chooses her own road)
                //   strainedBelow           luciaTrust -> 'strained'            (separation and counseling first)
                // otherwise 'full' (full reconciliation, the canonical ending). Mid or high meters always give 'full'.
                // Only a few lines (M36 outside the courthouse) and the final caption (M39) change; the beats stay.
                endings: { failedCooperationBelow: 30, independentBelow: 25, strainedBelow: 40 },
                // M36 "Sentencing": the screenplay leaves the exact sentence to the game's fictional jurisdiction.
                // text: shown after the judge's last line; failedCooperation: shown instead on the 'failed' ending.
                sentencing: {
                        text: 'The sentence reflects both the seriousness of the offenses and the substantial assistance provided: meaningful legal consequences, a term of supervision, restitution where applicable, and restrictions. Not decades in federal prison.',
                        failedCooperation: 'With key information withheld, the court gives the assistance less weight. The sentence is longer, followed by supervision, restitution where applicable, and restrictions.',
                },
                // ==== END ====
        },
        // ---------------------------------------------------------------- [J] soft tissue secondary motion
        // Subtle, damped "jiggle" of the face (cheeks, jaw), belly, glutes, thighs and calves on the player, NPCs and
        // remote players, from walking / running / landing / vehicle bumps / hits / ragdolls (helper bones, no shaders).
        // quality: 'auto' (low preset -> 'low') | 'off' | 'low' (belly + glutes, 6 people, 60 Hz) | 'high' (all, 12, 120 Hz).
        // Full rate within nearDistance m, every farEvery frame up to farDistance m, off beyond; maxCharacters at most.
        // Per region: stiffness (N/m per kg, 500 ~ 3.6 Hz), damping (ratio 0..1), amount (0 = region off); optional
        // mass, maxOffset (m, 1.8 m adult), gravity (sag when lying), rot (rotational gain), maxRot (rad).
        // JS: world.realismJiggle.setQuality('off' | 'low' | 'high') (kept in localStorage 'realism.jiggle.v1').
        jiggle: {
                enabled: true,
                quality: 'auto',
                maxCharacters: 12,
                // nearDistance: 15, farDistance: 40, farEvery: 2,
                regions: {
                        face:   { stiffness: 1600, damping: 0.5,  amount: 0.35 },
                        belly:  { stiffness: 480,  damping: 0.32, amount: 0.6 },
                        glutes: { stiffness: 540,  damping: 0.3,  amount: 0.65 },
                        thighs: { stiffness: 900,  damping: 0.4,  amount: 0.45 },
                        calves: { stiffness: 1200, damping: 0.45, amount: 0.4 },
                },
                // bodyTypes: { male: { belly: 1, glutes: 0.75, ... }, female: {...}, femaleAthlete: {...}, boxman: {...} } amount multipliers + stiffness
        },

        // [L] Procedural idle (RealismIdleAnim.ts, updateOrder 8.65): breathing / sway / weight shift with the arms
        // relaxed at the sides, plus a random fidget after minDelay..maxDelay s standing still. Any movement input,
        // weapon, vehicle, interaction, sitting, ragdoll, cuffs or door sequence interrupts it at once.
        // npc: also NPCs standing within npcDistance m (npcMax at most). Console: world.realismIdle.play('smoke'),
        // .stop(), .setEnabled(false), .setFidgets(false) (the last two kept in localStorage 'realism.idle.v1').
        idle: {
                enabled: true,
                fidgets: true,
                minDelay: 6,
                maxDelay: 12,
                list: ['kick', 'smoke', 'itch', 'fingers', 'stretch', 'bounce'],
                npc: true,
                // npcDistance: 15, npcMax: 4,
        },

        // ---------------------------------------------------------------- outer lands (v55 map expansion + v79 upgrade)
        // false = the new cities, freeways, suburbs, Vista Ridge and Dry Creek are open. true = walled off.
        outerLands: { locked: false }
};
