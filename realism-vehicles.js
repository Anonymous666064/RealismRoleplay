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
 * Wheels: the four wheel meshes are found by name (wheel, tire, tyre, rim, FL / FR / RL / RR,
 * front / rear / left / right) or, failing that, by position (the four lowest outer parts). They spin
 * and steer with the real wheels. If they can't be found, the stock wheels are shown, scaled to your
 * car (the console says which mode was used).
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
                //                 autoDetect: true,  // find the wheels by name, then by position
                //                 names: { fl: '', fr: '', rl: '', rr: '' },   // exact node names if detection picks the wrong parts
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
                //                 price: 35000,      // dealer price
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
        },
};
