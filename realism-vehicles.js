/*
 * realism-vehicles.js : your own cars for RealismRoleplay
 * ========================================================
 *
 * Put your .glb car models (Sketchfab downloads, Blender exports, ...) in the folder below and add one
 * entry per car under `vehicles`. Every car you add drives EXACTLY like the box car: it is the stock
 * Sketchbook car (same physics, suspension, handling, seats, doors, enter / exit and camera) wearing
 * your model as its body. Change the look here; the driving stays the same unless you pick a
 * physicsPreset or a mass.
 *
 * [v56] 10 empty slots (car1 .. car10) are ready at the bottom of `vehicles`: type the file name in
 * `file` and the car is in the game. Empty slots are skipped silently.
 *
 * Load order in index.html (this file is optional; without it nothing changes):
 *     <script src="realism-config.js"></script>
 *     <script src="realism-vehicles.js"></script>
 *     <script src="build/sketchbook.min.js"></script>      (the game bundle, last)
 *
 * Fitting: with scale 'auto' (the default) the model is measured, turned upright (Z-up or Y-up),
 * turned to face forward, sized to the box car's length, centred on the chassis and put on the
 * ground. scale / rotation / offset are applied ON TOP of that fit, so leave them at their defaults
 * first, look at the car, then nudge.
 *
 * Wheels [v56.2]: fully automatic, you never need the tyre names. The game tries, in order:
 *     1. node names   (wheel, tire, tyre, rim, FL / FR / RL / RR, front / rear / left / right)
 *     2. material names (Rubber, Tire, Wheel, Rim, ...) for Sketchfab models named Object_12 etc.
 *     3. position       (the four lowest outer parts, then a looser second try)
 *     4. the stock wheels, scaled to your car
 * They spin and steer with the real wheels. Leave wheels.names empty; the console says which
 * mode was used (realismWorld.realismVehicles.list()).
 *
 * Dealer [v56.2]: every vehicle in the game is for sale in phone -> Dealer (sedans, every car here,
 * police / sheriff cruisers, the ambulance and the aircraft). spawn.price: 0 = free ("Get").
 *
 * A missing or broken file prints one warning and that car is skipped. The game never stops.
 *
 * Console (F12):
 *     realismWorld.realismVehicles.list()             every car, its status and how it was fitted
 *     realismWorld.realismVehicles.spawn('myCar')     a drivable copy in front of you
 *     realismWorld.realismVehicles.reload()           re-reads this file's window.REALISM_VEHICLES
 *                                                     (edit it in the console, then reload())
 *
 * The older realism-config.js -> vehicles.types entries still work. If both files use the same id,
 * this file wins.
 */
window.REALISM_VEHICLES = {

        // Folder of your .glb files, relative to index.html. A `file` that starts with 'build/', '/',
        // 'http' or 'https' is used as written instead.
        folder: 'build/assets/vehicles/',

        // --- traffic / parked cars (performance: keep these low on Chromebooks and phones) ---
        maxCustomTraffic: 4,    // most custom-model traffic cars on the road at once (0 = none, max 12)
        trafficShare: 0.3,      // 0..1 share of new traffic cars that use one of your models
        parkedShare: 0.25,      // 0..1 share of NPC parked cars that use one of your models
        lodDistance: 45,        // metres: traffic / parked copies farther than this use the simple version
        lowMaterials: 'auto',   // 'auto' = cheaper materials on the low preset (textures kept) | 'keep'

        vehicles: {

                // ------------------------------------------------------------------------------
                // Every field, with its default. Only `file` is needed.
                // ------------------------------------------------------------------------------
                //
                // myCar: {
                //         name: 'My Car',            // shown at the dealer and in the garage
                //         file: 'my_car.glb',        // in `folder` above (or a full path)
                //         base: 'car',               // always 'car' (the box car's physics)
                //         enabled: true,             // false = ignored, nothing loaded
                //
                //         scale: 'auto',             // 'auto' = fit to the box car; a number multiplies the fit (1.1 = 10% bigger)
                //         rotation: [0, 0, 0],       // degrees [x, y, z] on top of the fit ([0, 180, 0] if it drives backwards)
                //         offset: [0, 0, 0],         // metres [x, y, z] on top of the fit (y: up, z: forward)
                //         fit: 'auto',               // 'none' = no measuring: raw model * scale / rotation / offset
                //
                //         hideBaseBody: true,        // hide the box car's body under yours
                //         keepBaseWheels: false,     // true = always show the stock wheels, never your model's
                //         wheels: {
                //                 autoDetect: true,  // always on when names are empty: name, material, position, stock
                //                 names: { fl: '', fr: '', rl: '', rr: '' },   // leave empty (automatic); only to override a wrong pick
                //                 radius: 0,         // 0 = measured; metres, for the log / stock wheel scale
                //                 offsetY: 0,        // metres: raise (+) / lower (-) your wheels
                //         },
                //         hideMeshes: [],            // node names to leave out (ground plane, display stand, ...)
                //                                    // ('ground', 'floor', 'plane', 'stand', 'fabric', ... are left out already)
                //
                //         seatOffset: [0, 0, 0],     // metres: move the seats (driver + passengers) if they sit too low / high
                //         cameraDistance: 0,         // 0 = stock; metres behind the car for the chase camera (bigger cars: 4..5)
                //         colorable: true,           // paint follows the colour you pick (largest body material)
                //         paintMaterial: '',         // material name to paint instead of the largest one
                //
                //         physicsPreset: '',         // '' = same as the box car | 'sedan' | 'suv' | 'truck' | 'sports' | 'police'
                //         mass: 0,                   // 0 = stock; kilograms otherwise
                //         handling: {},              // [AD] realistic driving, any of (real units for a 1200 kg car):
                //                                    //   torque (Nm, 340), topSpeedKmh (175), redline (7000), idle (1000),
                //                                    //   gears ([3.42, 2.26, 1.68, 1.29, 1.03]), reverse (3.3), shiftTime (0.16 s),
                //                                    //   drive ('awd' | 'rwd' | 'fwd'), limitedSlip (900), brakeTorque (2900),
                //                                    //   brakeFront (0.62), handbrakeTorque (3200), gripScale (1), dragArea (0.72),
                //                                    //   lock (0.6 rad), steerRate (3.6), torqueCurve ([[rpm, share], ...])
                //
                //         spawn: {
                //                 dealer: true,      // for sale at the dealership (phone -> Dealer)
                //                 traffic: true,     // can drive around as NPC traffic
                //                 parked: true,      // can be parked outside NPC homes
                //                 weight: 1,         // how often it is picked against your other cars (0 = never)
                //                 price: 35000,      // dealer price (0 = free)
                //         },
                // },

                // ------------------------------------------------------------------------------
                // Examples (remove the // to use them)
                // ------------------------------------------------------------------------------

                // A Sketchfab download that just works:
                // muscleCar: { name: 'Bellwether Muscle', file: 'muscle_car.glb', physicsPreset: 'sports', spawn: { price: 52000, weight: 1 },
                //              handling: { torque: 560, topSpeedKmh: 230, drive: 'rwd', gripScale: 0.95 } },

                // Faces backwards, sits a bit high, its stand is called 'Base':
                // pickup: {
                //         name: 'County Pickup', file: 'pickup/scene.glb',
                //         rotation: [0, 180, 0], offset: [0, -0.05, 0], hideMeshes: ['Base'],
                //         physicsPreset: 'truck', cameraDistance: 4.5,
                //         spawn: { traffic: true, parked: true, weight: 2, price: 41000 },
                // },

                // Wheels with odd names; never in traffic (dealer only):
                // supercar: {
                //         name: 'Verano GT', file: 'gt.glb', scale: 1.05, physicsPreset: 'sports', colorable: false,
                //         wheels: { names: { fl: 'Object_12', fr: 'Object_14', rl: 'Object_16', rr: 'Object_18' } },
                //         spawn: { dealer: true, traffic: false, parked: false, price: 180000 },
                // },

                // ==============================================================================
                // [v56] 10 READY SLOTS for your new .glb cars.
                // To use one: put the file in build/assets/vehicles/ and type its name in `file`
                // (e.g. file: 'charger.glb' or a sub folder 'charger/scene.glb').
                // An empty file ('') is skipped silently, so unused slots cost nothing.
                // Then only if needed:
                //   scale     'auto' fits it to the box car; a number multiplies that fit (1.1 = 10% bigger)
                //   rotation  degrees [x, y, z]  ([0, 180, 0] if it drives backwards)
                //   offset    metres  [x, y, z]  (y: up / down, z: forward / back)
                //   wheels.offsetY  raise (+) / lower (-) the wheels only
                //   seatOffset      move the driver + passengers if they sit too low / high
                // Every other field is listed in the 'Every field' block above.
                // ==============================================================================
                car1: {
                        name: 'Car 1',              // shown at the dealer and in the garage
                        file: 'build/assets/police_car_suv.glb',                    // <-- your .glb here, e.g. 'car1.glb'
                        scale: 'auto',               // 'auto' or a number (1.1 = 10% bigger)
                        rotation: [0, 0, 0],         // degrees [x, y, z]
                        offset: [0, 0, 0],           // metres [x, y, z]
                        wheels: { autoDetect: true, names: { fl: '', fr: '', rl: '', rr: '' }, offsetY: 0 },
                        seatOffset: [0, 0, 0],
                        cameraDistance: 0,           // 0 = stock; 4..5 for big cars
                        hideMeshes: [],              // node names to leave out (display stand, ground plane)
                        colorable: true,
                        physicsPreset: 'police',           // '' | 'sedan' | 'suv' | 'truck' | 'sports' | 'police'
                        handling: {},
                        spawn: { dealer: true, traffic: true, parked: true, weight: 1, price: 0 },
                },
                car2: {
                        name: 'Car 2',              // shown at the dealer and in the garage
                        file: '',                    // <-- your .glb here, e.g. 'car2.glb'
                        scale: 'auto',               // 'auto' or a number (1.1 = 10% bigger)
                        rotation: [0, 0, 0],         // degrees [x, y, z]
                        offset: [0, 0, 0],           // metres [x, y, z]
                        wheels: { autoDetect: true, names: { fl: '', fr: '', rl: '', rr: '' }, offsetY: 0 },
                        seatOffset: [0, 0, 0],
                        cameraDistance: 0,           // 0 = stock; 4..5 for big cars
                        hideMeshes: [],              // node names to leave out (display stand, ground plane)
                        colorable: true,
                        physicsPreset: '',           // '' | 'sedan' | 'suv' | 'truck' | 'sports' | 'police'
                        handling: {},
                        spawn: { dealer: true, traffic: true, parked: true, weight: 1, price: 35000 },
                },
                car3: {
                        name: 'Car 3',              // shown at the dealer and in the garage
                        file: '',                    // <-- your .glb here, e.g. 'car3.glb'
                        scale: 'auto',               // 'auto' or a number (1.1 = 10% bigger)
                        rotation: [0, 0, 0],         // degrees [x, y, z]
                        offset: [0, 0, 0],           // metres [x, y, z]
                        wheels: { autoDetect: true, names: { fl: '', fr: '', rl: '', rr: '' }, offsetY: 0 },
                        seatOffset: [0, 0, 0],
                        cameraDistance: 0,           // 0 = stock; 4..5 for big cars
                        hideMeshes: [],              // node names to leave out (display stand, ground plane)
                        colorable: true,
                        physicsPreset: '',           // '' | 'sedan' | 'suv' | 'truck' | 'sports' | 'police'
                        handling: {},
                        spawn: { dealer: true, traffic: true, parked: true, weight: 1, price: 35000 },
                },
                car4: {
                        name: 'Car 4',              // shown at the dealer and in the garage
                        file: '',                    // <-- your .glb here, e.g. 'car4.glb'
                        scale: 'auto',               // 'auto' or a number (1.1 = 10% bigger)
                        rotation: [0, 0, 0],         // degrees [x, y, z]
                        offset: [0, 0, 0],           // metres [x, y, z]
                        wheels: { autoDetect: true, names: { fl: '', fr: '', rl: '', rr: '' }, offsetY: 0 },
                        seatOffset: [0, 0, 0],
                        cameraDistance: 0,           // 0 = stock; 4..5 for big cars
                        hideMeshes: [],              // node names to leave out (display stand, ground plane)
                        colorable: true,
                        physicsPreset: '',           // '' | 'sedan' | 'suv' | 'truck' | 'sports' | 'police'
                        handling: {},
                        spawn: { dealer: true, traffic: true, parked: true, weight: 1, price: 35000 },
                },
                car5: {
                        name: 'Car 5',              // shown at the dealer and in the garage
                        file: '',                    // <-- your .glb here, e.g. 'car5.glb'
                        scale: 'auto',               // 'auto' or a number (1.1 = 10% bigger)
                        rotation: [0, 0, 0],         // degrees [x, y, z]
                        offset: [0, 0, 0],           // metres [x, y, z]
                        wheels: { autoDetect: true, names: { fl: '', fr: '', rl: '', rr: '' }, offsetY: 0 },
                        seatOffset: [0, 0, 0],
                        cameraDistance: 0,           // 0 = stock; 4..5 for big cars
                        hideMeshes: [],              // node names to leave out (display stand, ground plane)
                        colorable: true,
                        physicsPreset: '',           // '' | 'sedan' | 'suv' | 'truck' | 'sports' | 'police'
                        handling: {},
                        spawn: { dealer: true, traffic: true, parked: true, weight: 1, price: 35000 },
                },
                car6: {
                        name: 'Car 6',              // shown at the dealer and in the garage
                        file: '',                    // <-- your .glb here, e.g. 'car6.glb'
                        scale: 'auto',               // 'auto' or a number (1.1 = 10% bigger)
                        rotation: [0, 0, 0],         // degrees [x, y, z]
                        offset: [0, 0, 0],           // metres [x, y, z]
                        wheels: { autoDetect: true, names: { fl: '', fr: '', rl: '', rr: '' }, offsetY: 0 },
                        seatOffset: [0, 0, 0],
                        cameraDistance: 0,           // 0 = stock; 4..5 for big cars
                        hideMeshes: [],              // node names to leave out (display stand, ground plane)
                        colorable: true,
                        physicsPreset: '',           // '' | 'sedan' | 'suv' | 'truck' | 'sports' | 'police'
                        handling: {},
                        spawn: { dealer: true, traffic: true, parked: true, weight: 1, price: 35000 },
                },
                car7: {
                        name: 'Car 7',              // shown at the dealer and in the garage
                        file: '',                    // <-- your .glb here, e.g. 'car7.glb'
                        scale: 'auto',               // 'auto' or a number (1.1 = 10% bigger)
                        rotation: [0, 0, 0],         // degrees [x, y, z]
                        offset: [0, 0, 0],           // metres [x, y, z]
                        wheels: { autoDetect: true, names: { fl: '', fr: '', rl: '', rr: '' }, offsetY: 0 },
                        seatOffset: [0, 0, 0],
                        cameraDistance: 0,           // 0 = stock; 4..5 for big cars
                        hideMeshes: [],              // node names to leave out (display stand, ground plane)
                        colorable: true,
                        physicsPreset: '',           // '' | 'sedan' | 'suv' | 'truck' | 'sports' | 'police'
                        handling: {},
                        spawn: { dealer: true, traffic: true, parked: true, weight: 1, price: 35000 },
                },
                car8: {
                        name: 'Car 8',              // shown at the dealer and in the garage
                        file: '',                    // <-- your .glb here, e.g. 'car8.glb'
                        scale: 'auto',               // 'auto' or a number (1.1 = 10% bigger)
                        rotation: [0, 0, 0],         // degrees [x, y, z]
                        offset: [0, 0, 0],           // metres [x, y, z]
                        wheels: { autoDetect: true, names: { fl: '', fr: '', rl: '', rr: '' }, offsetY: 0 },
                        seatOffset: [0, 0, 0],
                        cameraDistance: 0,           // 0 = stock; 4..5 for big cars
                        hideMeshes: [],              // node names to leave out (display stand, ground plane)
                        colorable: true,
                        physicsPreset: '',           // '' | 'sedan' | 'suv' | 'truck' | 'sports' | 'police'
                        handling: {},
                        spawn: { dealer: true, traffic: true, parked: true, weight: 1, price: 35000 },
                },
                car9: {
                        name: 'Car 9',              // shown at the dealer and in the garage
                        file: '',                    // <-- your .glb here, e.g. 'car9.glb'
                        scale: 'auto',               // 'auto' or a number (1.1 = 10% bigger)
                        rotation: [0, 0, 0],         // degrees [x, y, z]
                        offset: [0, 0, 0],           // metres [x, y, z]
                        wheels: { autoDetect: true, names: { fl: '', fr: '', rl: '', rr: '' }, offsetY: 0 },
                        seatOffset: [0, 0, 0],
                        cameraDistance: 0,           // 0 = stock; 4..5 for big cars
                        hideMeshes: [],              // node names to leave out (display stand, ground plane)
                        colorable: true,
                        physicsPreset: '',           // '' | 'sedan' | 'suv' | 'truck' | 'sports' | 'police'
                        handling: {},
                        spawn: { dealer: true, traffic: true, parked: true, weight: 1, price: 35000 },
                },
                car10: {
                        name: 'Car 10',              // shown at the dealer and in the garage
                        file: '',                    // <-- your .glb here, e.g. 'car10.glb'
                        scale: 'auto',               // 'auto' or a number (1.1 = 10% bigger)
                        rotation: [0, 0, 0],         // degrees [x, y, z]
                        offset: [0, 0, 0],           // metres [x, y, z]
                        wheels: { autoDetect: true, names: { fl: '', fr: '', rl: '', rr: '' }, offsetY: 0 },
                        seatOffset: [0, 0, 0],
                        cameraDistance: 0,           // 0 = stock; 4..5 for big cars
                        hideMeshes: [],              // node names to leave out (display stand, ground plane)
                        colorable: true,
                        physicsPreset: '',           // '' | 'sedan' | 'suv' | 'truck' | 'sports' | 'police'
                        handling: {},
                        spawn: { dealer: true, traffic: true, parked: true, weight: 1, price: 35000 },
                },
        },
};
