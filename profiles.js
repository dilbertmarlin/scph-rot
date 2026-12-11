/**
 * SCPH-ROT - Game Profiles & Hardware-Aware Preset Registry
 * Automatically loads exact VRAM zones, 3D geometry/RAM targets, and clear
 * self-explaining presets when a supported PS1 game is running.
 */

const PROFILES = {
  tomb_raider_1: {
    id: 'tomb_raider_1',
    name: 'Tomb Raider (PS1)',
    badge: 'Tomb Raider Profile Active',
    serials: ['SLUS_001.52', 'SLES_000.24', 'SLPS_006.17'],
    defaultTarget: 'world_tex',
    vramTargets: [
      {
        id: 'screen',
        label: 'Screen (384x240)',
        desc: 'Both live 384x240 double-buffered display framebuffers',
        overlayLabel: 'LIVE SCREEN (384x240)',
        overlayColor: 'rgba(255, 190, 46, 0.72)',
        rect: { x: 0, y: 0, width: 384, height: 240 },
        secondary: { x: 0, y: 256, width: 384, height: 240 },
      },
      {
        id: 'world_tex',
        label: 'Cave & Wall Textures',
        desc: 'Exact 4-bit VRAM pages for stone walls, floors, snow & pillars',
        overlayLabel: 'CAVE / WORLD TEXTURES',
        overlayColor: 'rgba(0, 232, 198, 0.75)',
        rect: { x: 448, y: 0, width: 256, height: 256 },
      },
      {
        id: 'lara_tex',
        label: 'Lara & Enemy Textures',
        desc: 'Exact 4-bit VRAM pages for Lara Croft, wolves, bats & props',
        overlayLabel: 'LARA & ENEMY TEXTURES',
        overlayColor: 'rgba(255, 130, 180, 0.75)',
        rect: { x: 704, y: 0, width: 320, height: 256 },
      },
      {
        id: 'palettes',
        label: 'Color Palettes (CLUT)',
        desc: 'Actual 4-bit CLUT color palettes at (384,0) + underwater palettes at (384,128)',
        overlayLabel: 'CLUTs',
        overlayColor: 'rgba(255, 110, 220, 0.85)',
        rect: { x: 384, y: 0, width: 64, height: 64 },
        secondary: { x: 384, y: 128, width: 64, height: 64 },
      },
      {
        id: 'hud_tex',
        label: 'HUD & Fonts',
        desc: 'Text alphabet, compass, medipack & inventory ring sprite sheets',
        overlayLabel: 'HUD & FONTS',
        overlayColor: 'rgba(120, 190, 255, 0.72)',
        rect: { x: 384, y: 256, width: 128, height: 256 },
      },
      {
        id: 'textures',
        label: 'All Active Textures',
        desc: 'Every live 3D world & character texture page (skips dead loading screen)',
        overlayLabel: 'ALL ACTIVE TEXTURES',
        overlayColor: 'rgba(130, 220, 255, 0.55)',
        rect: { x: 448, y: 0, width: 576, height: 256 },
      },
      {
        id: 'everything',
        label: 'Full VRAM',
        desc: 'Entire 1024x512 PS1 Video RAM',
        rect: { x: 0, y: 0, width: 1024, height: 512 },
      },
    ],
    ramTargets: [
      { id: 'tr1_rooms', label: '3D Level Walls', desc: 'Safely warps room wall/floor/ceiling 3D vertices (0% crash risk)' },
      { id: 'tr1_lara', label: "Lara's 3D Body", desc: 'Safely warps Lara Croft\'s 15 3D skeleton meshes (0% crash risk)' },
      { id: 'tr1_objects', label: 'Enemies & Props', desc: 'Safely warps wolves, bats, doors & 3D items (0% crash risk)' },
      { id: 'tr1_lighting', label: '3D Cave Lighting', desc: 'Mutates room vertex shade & ambient light levels (0% crash risk)' },
      { id: 'safe', label: 'Upper RAM (Auto)', desc: 'General upper PS1 game memory (skips code & stack)' },
    ],
    defaultRamTarget: 'tr1_rooms',
    presets: [
      {
        id: 'tr1_melt_walls',
        name: 'Melt Cave Walls (3D)',
        desc: 'Bends 3D room walls, floors & ceilings in-place — 100% crash-proof',
        action: { type: 'tr1_glitch', mode: 'rooms_melt', strength: 55 },
      },
      {
        id: 'tr1_breathing_walls',
        name: 'Breathing World Loop',
        desc: 'Smooth 60 FPS sine-wave ripples through all 3D level geometry',
        action: { type: 'tr1_loop', mode: 'rooms_wave', strength: 58, speed: 1.2 },
      },
      {
        id: 'tr1_warp_lara',
        name: "Warp Lara's 3D Body",
        desc: "Stretches & wobbles Lara's 15 skeletal 3D body parts continuously",
        action: { type: 'tr1_loop', mode: 'lara_warp', strength: 62, speed: 1.5 },
      },
      {
        id: 'tr1_big_head',
        name: 'Giant Head & Twisted Props',
        desc: "Enlarges Lara's 3D head mesh 2.8x and twists enemies & 3D objects",
        action: { type: 'tr1_glitch', mode: 'lara_bighead', strength: 75 },
      },
      {
        id: 'tr1_acid_palettes',
        name: 'Acid Color Palettes',
        desc: 'Bit-shifts Tomb Raider\'s real 4-bit CLUTs at (384,0) for neon colors',
        action: { type: 'vram_fx', target: 'palettes', mode: 'bitshift', amount: 100, shift: 3, continuous: false },
      },
      {
        id: 'tr1_glitch_world_tex',
        name: 'Corrupt Wall Textures',
        desc: 'Scrambles & shears the exact cave & floor VRAM pages (448..703)',
        action: { type: 'vram_fx', target: 'world_tex', mode: 'scanline_shear', amount: 55, shift: 1, continuous: true },
      },
      {
        id: 'tr1_glitch_lara_tex',
        name: 'Corrupt Lara Textures',
        desc: 'Glitches Lara & enemy texture pages (704..1023) with color shifts',
        action: { type: 'vram_fx', target: 'lara_tex', mode: 'clut_scramble', amount: 45, shift: 2, continuous: false },
      },
      {
        id: 'tr1_strobe_lighting',
        name: 'Strobe Cave Lighting',
        desc: '60 FPS pulsing shadow & light waves across every 3D cave room',
        action: { type: 'tr1_loop', mode: 'lighting_disco', strength: 85, speed: 1.8 },
      },
    ],
  },

  dead_or_alive: {
    id: 'dead_or_alive',
    name: 'Dead or Alive (PS1)',
    badge: 'Dead or Alive Profile Active',
    serials: ['SLUS_006.06', 'SLPS_012.89', 'SLES_012.59'],
    defaultTarget: 'p1_tex',
    vramTargets: [
      {
        id: 'screen',
        label: 'Screen (512x480)',
        desc: 'Live 512x480 high-res interlaced display framebuffer',
        overlayLabel: 'LIVE SCREEN (512x480)',
        overlayColor: 'rgba(255, 190, 46, 0.72)',
        rect: { x: 0, y: 0, width: 512, height: 480 },
      },
      {
        id: 'p1_tex',
        label: 'Fighter 1 Textures',
        desc: 'Exact VRAM texture pages for Player 1 face, hair & costume (704..895, 0..255)',
        overlayLabel: 'FIGHTER 1 (P1)',
        overlayColor: 'rgba(0, 232, 198, 0.78)',
        rect: { x: 704, y: 0, width: 192, height: 256 },
      },
      {
        id: 'p2_tex',
        label: 'Fighter 2 Textures',
        desc: 'Exact VRAM texture pages for Player 2 face, hair & costume (704..895, 256..511)',
        overlayLabel: 'FIGHTER 2 (P2)',
        overlayColor: 'rgba(255, 120, 175, 0.78)',
        rect: { x: 704, y: 256, width: 192, height: 256 },
      },
      {
        id: 'stage_tex',
        label: 'Arena Sky & Floor',
        desc: '3D stage skybox panorama (512,256) + arena floor tiles (896,0)',
        overlayLabel: 'ARENA SKY & FLOOR',
        overlayColor: 'rgba(110, 195, 255, 0.75)',
        rect: { x: 512, y: 256, width: 192, height: 256 },
        secondary: { x: 896, y: 0, width: 64, height: 512 },
      },
      {
        id: 'fx_tex',
        label: 'Hit Sparks & FX',
        desc: 'Danger Zone explosions, impact sparks & lighting flashes (512,0)',
        overlayLabel: 'HIT SPARKS & FX',
        overlayColor: 'rgba(255, 165, 80, 0.72)',
        rect: { x: 512, y: 0, width: 192, height: 256 },
      },
      {
        id: 'palettes',
        label: 'Color Palettes (CLUT)',
        desc: 'Real fighter & stage CLUT color palettes right beneath the framebuffer (0,480)',
        overlayLabel: 'CLUT PALETTES',
        overlayColor: 'rgba(255, 110, 220, 0.85)',
        rect: { x: 0, y: 480, width: 512, height: 32 },
      },
      {
        id: 'hud_tex',
        label: 'HUD & Fonts',
        desc: 'Health bars, KO text, damage counters & alphabet font sheets (960,0)',
        overlayLabel: 'HUD & FONTS',
        overlayColor: 'rgba(155, 130, 255, 0.72)',
        rect: { x: 960, y: 0, width: 64, height: 512 },
      },
      {
        id: 'textures',
        label: 'All Active Textures',
        desc: 'Every live Fighter, Arena, Hit FX & HUD texture page (512..1023)',
        overlayLabel: 'ALL ACTIVE TEXTURES',
        overlayColor: 'rgba(130, 220, 255, 0.55)',
        rect: { x: 512, y: 0, width: 512, height: 512 },
      },
      {
        id: 'everything',
        label: 'Full VRAM',
        desc: 'Entire 1024x512 PS1 Video RAM',
        rect: { x: 0, y: 0, width: 1024, height: 512 },
      },
    ],
    ramTargets: [
      { id: 'doa_fighters', label: 'Both Fighters (3D)', desc: 'Safely warps both fighters\' live 3D body & limb meshes (0% crash risk)' },
      { id: 'doa_p1', label: 'Fighter 1 (P1)', desc: 'Safely warps only Player 1\'s 3D skeletal vertex banks (0% crash risk)' },
      { id: 'doa_p2', label: 'Fighter 2 (P2)', desc: 'Safely warps only Player 2\'s 3D skeletal vertex banks (0% crash risk)' },
      { id: 'doa_skeleton', label: 'Skeleton / Rubber Limbs', desc: 'Warps the live skeletal joint proportions for giraffe necks & pretzel limbs (0% crash risk)' },
      { id: 'safe', label: 'Upper RAM (Auto)', desc: 'General upper PS1 game memory (skips code & stack)' },
    ],
    defaultRamTarget: 'doa_fighters',
    presets: [
      {
        id: 'doa_melt_fighters',
        name: 'Melt Fighters (3D)',
        desc: 'Bends both fighters\' 3D meshes in-place — 100% crash-proof & stackable',
        action: { type: 'doa_glitch', mode: 'fighters_melt', strength: 58 },
      },
      {
        id: 'doa_rubber_skeletons',
        name: 'Rubber Skeletons (3D)',
        desc: '60 FPS elastic giraffe-neck & pretzel-limb skeletal joint waves on both fighters',
        action: { type: 'doa_loop', mode: 'skeleton_wave', strength: 65, speed: 1.3 },
      },
      {
        id: 'doa_giant_limbs',
        name: 'Giant Hands & Sneakers',
        desc: 'Enlarges both fighters\' 3D arms, slapping hands & clown sneakers 2.4x',
        action: { type: 'doa_glitch', mode: 'giant_limbs', strength: 75 },
      },
      {
        id: 'doa_breathing_fighters',
        name: 'Breathing Fighters Loop',
        desc: 'Smooth 60 FPS organic sine waves rippling through P1 & P2 3D bodies',
        action: { type: 'doa_loop', mode: 'fighters_wave', strength: 58, speed: 1.4 },
      },
      {
        id: 'doa_acid_palettes',
        name: 'Acid Costume Palettes',
        desc: 'Bit-shifts Dead or Alive\'s real CLUT bank at (0,480) for neon fighters & stages',
        action: { type: 'vram_fx', target: 'palettes', mode: 'bitshift', amount: 100, shift: 3, continuous: false },
      },
      {
        id: 'doa_glitch_p1',
        name: 'VHS Fighter 1 Skin',
        desc: 'Live 60 FPS scanline shear directly across Fighter 1\'s VRAM texture page',
        action: { type: 'vram_fx', target: 'p1_tex', mode: 'scanline_shear', amount: 55, shift: 1, continuous: true },
      },
      {
        id: 'doa_glitch_stage',
        name: 'Melt Arena Sky & Floor',
        desc: 'Pixel-sorts & color-warps the live 3D skybox panorama and arena floor tiles',
        action: { type: 'vram_fx', target: 'stage_tex', mode: 'pixel_sort', amount: 65, shift: 2, continuous: false },
      },
      {
        id: 'doa_wireframe_duel',
        name: 'Neon Wireframe Duel',
        desc: 'Rewrites the 512x480 hi-res fight into real PS1 GP0 0x58 rainbow vector wireframes',
        action: { type: 'circuit_gpu', fx: 'wireframe', strength: 88, speed: 30, spread: 100 },
      },
    ],
  },

  germs: {
    id: 'germs',
    name: 'Germs: Nerawareta Machi (PS1)',
    badge: 'Germs Profile Active',
    serials: ['SLPS_021.07'],
    defaultTarget: 'buildings',
    vramTargets: [
      {
        id: 'screen',
        label: 'Screen (320x240)',
        desc: 'Both 320x240 double-buffered display framebuffers in VRAM',
        overlayLabel: 'SCREEN (320x240)',
        overlayColor: 'rgba(255, 190, 46, 0.72)',
        rect: { x: 0, y: 0, width: 320, height: 240 },
        secondary: { x: 0, y: 240, width: 320, height: 240 },
      },
      {
        id: 'buildings',
        label: 'Buildings & Trees',
        desc: 'Brutalist Indenco building facades, windows, arches & pine trees (448..704, 0..256)',
        overlayLabel: 'BUILDINGS & TREES',
        overlayColor: 'rgba(0, 232, 198, 0.78)',
        rect: { x: 448, y: 0, width: 256, height: 256 },
      },
      {
        id: 'streets',
        label: 'Streets & Interiors',
        desc: 'Asphalt roads, concrete plazas, office walls, desks, doors & interior rooms (384..704, 256..512)',
        overlayLabel: 'STREETS & INTERIORS',
        overlayColor: 'rgba(120, 185, 255, 0.78)',
        rect: { x: 384, y: 256, width: 320, height: 256 },
      },
      {
        id: 'world_sky',
        label: 'Foliage & Outdoor',
        desc: 'Outdoor sky foliage, hills, storefronts & exterior props (704..896, 0..256)',
        overlayLabel: 'FOLIAGE & OUTDOOR',
        overlayColor: 'rgba(90, 235, 145, 0.75)',
        rect: { x: 704, y: 0, width: 192, height: 256 },
      },
      {
        id: 'signs_map',
        label: 'Signs, OS & Transit',
        desc: 'INDENCO billboards, C101/C102 transit route maps, computer OS & NPC faces (704..1024, 256..512)',
        overlayLabel: 'SIGNS / INDENCO OS',
        overlayColor: 'rgba(185, 130, 255, 0.78)',
        rect: { x: 704, y: 256, width: 320, height: 256 },
      },
      {
        id: 'mutants',
        label: 'Mutants & Germ FX',
        desc: 'Organic alien/germ blob sprites & underground anomaly textures (320..384, 256..512)',
        overlayLabel: 'MUTANTS / GERM FX',
        overlayColor: 'rgba(255, 105, 145, 0.80)',
        rect: { x: 320, y: 256, width: 64, height: 256 },
      },
      {
        id: 'hud',
        label: 'HUD, Clock & Map',
        desc: 'Day/time clock, health silhouette, compass radar & town map brochure (320..448, 0..256)',
        overlayLabel: 'HUD & CLOCK',
        overlayColor: 'rgba(255, 210, 90, 0.78)',
        rect: { x: 320, y: 0, width: 128, height: 256 },
      },
      {
        id: 'palettes',
        label: 'Color Palettes (CLUT)',
        desc: 'Germs live CLUT color palette bank at (0..288, 480..512) — shifts town, cars & interior colors',
        overlayLabel: 'CLUT PALETTES',
        overlayColor: 'rgba(255, 90, 220, 0.90)',
        rect: { x: 0, y: 480, width: 288, height: 32 },
      },
      {
        id: 'textures',
        label: 'All Town Textures',
        desc: 'Every active building, street, interior, sign & foliage texture page at once',
        overlayLabel: 'ALL TOWN TEXTURES',
        overlayColor: 'rgba(140, 170, 255, 0.55)',
        rect: { x: 384, y: 0, width: 640, height: 512 },
      },
      {
        id: 'everything',
        label: 'Full VRAM',
        desc: 'Entire 1024x512 PS1 Video RAM',
        rect: { x: 0, y: 0, width: 1024, height: 512 },
      },
    ],
    ramTargets: [
      { id: 'germs_town', label: 'Buildings & Streets (3D)', desc: 'Directly bends every streaming Indenco building, room & street TMD mesh (100% crash-proof)' },
      { id: 'germs_props', label: 'Cars, NPCs & Props (3D)', desc: 'Isolates and warps cars, NPCs, floating arrows, office CRT & furniture TMDs' },
      { id: 'germs_sky', label: '3D Sky Dome', desc: 'Directly folds and warps Germs\'s 144-quad 3D sky hemisphere overhead' },
      { id: 'safe', label: 'Upper Heap RAM (Safe)', desc: 'Safe upper-RAM scan with Undo & Auto-Rescue' },
      { id: 'chaos', label: 'Wide RAM (Wild)', desc: 'Extreme chaos across heap memory (protected by Auto-Rescue)' },
    ],
    defaultRamTarget: 'germs_town',
    presets: [
      {
        id: 'germs_melt_town',
        name: 'Melt Indenco Buildings',
        desc: 'Bends all streaming 3D brutalist buildings, windows, rooms & roads — 100% crash-proof',
        action: { type: 'germs_glitch', mode: 'arch_melt', strength: 62 },
      },
      {
        id: 'germs_breathing_city',
        name: 'Breathing Concrete Loop',
        desc: 'Smooth 60 FPS organic sine waves rippling through Indenco\'s brutalist skyline',
        action: { type: 'germs_loop', mode: 'arch_wave', strength: 58, speed: 1.2 },
      },
      {
        id: 'germs_twist_props',
        name: 'Warp Cars, NPCs & Props',
        desc: 'Continuously twists the blue hatchback, NPCs, boss, floating arrows & CRT office gear',
        action: { type: 'germs_loop', mode: 'props_wave', strength: 68, speed: 1.4 },
      },
      {
        id: 'germs_sky_fold',
        name: 'Fold 3D Sky Dome',
        desc: 'Buckles the giant overhead 144-quad 3D sky hemisphere in real time',
        action: { type: 'germs_loop', mode: 'sky_wave', strength: 72, speed: 1.1 },
      },
      {
        id: 'germs_acid_palettes',
        name: 'Acid Town Palettes',
        desc: 'Bit-shifts Germs\'s real CLUT strip at (0,480) for neon brutalist buildings & cars',
        action: { type: 'vram_fx', target: 'palettes', mode: 'bitshift', amount: 100, shift: 3, continuous: false },
      },
      {
        id: 'germs_vhs_facades',
        name: 'VHS Building Facades',
        desc: 'Live 60 FPS scanline shear directly across Indenco\'s windows, walls & pine trees',
        action: { type: 'vram_fx', target: 'buildings', mode: 'scanline_shear', amount: 55, shift: 1, continuous: true },
      },
      {
        id: 'germs_melt_streets',
        name: 'Melt Streets & Interiors',
        desc: 'Pixel-sorts & color-warps asphalt roads, corridors & office room textures',
        action: { type: 'vram_fx', target: 'streets', mode: 'pixel_sort', amount: 65, shift: 2, continuous: false },
      },
      {
        id: 'germs_wireframe_city',
        name: 'Neon Wireframe Indenco',
        desc: 'Rewrites the foggy brutalist town into real PS1 GP0 0x58 rainbow vector wireframes',
        action: { type: 'circuit_gpu', fx: 'wireframe', strength: 88, speed: 28, spread: 100 },
      },
    ],
  },

  scene3d: {
    id: 'scene3d',
    name: 'Built-in 3D PS1 Scene',
    badge: '3D Test Scene Profile',
    serials: [],
    defaultTarget: 'house',
    vramTargets: [
      { id: 'house', label: 'House', desc: '128x128 photographic cottage wall & roof texture', overlayLabel: 'HOUSE', overlayColor: 'rgba(255, 160, 100, 0.75)', rect: { x: 448, y: 0, width: 128, height: 128 } },
      { id: 'trees', label: 'Trees', desc: '128x128 pine tree bark & canopy texture', overlayLabel: 'TREES', overlayColor: 'rgba(100, 220, 255, 0.75)', rect: { x: 576, y: 0, width: 128, height: 128 } },
      { id: 'ground', label: 'Ground', desc: '128x128 grassy field plane texture', overlayLabel: 'GROUND', overlayColor: 'rgba(90, 230, 140, 0.75)', rect: { x: 320, y: 0, width: 128, height: 128 } },
      { id: 'mountain', label: 'Mountain', desc: '256x128 alpine snow mountain texture', overlayLabel: 'MOUNTAIN', overlayColor: 'rgba(200, 170, 255, 0.75)', rect: { x: 704, y: 0, width: 256, height: 128 } },
      { id: 'screen', label: 'Screen (320x240)', desc: 'Double-buffered 320x240 live display output', overlayLabel: 'LIVE SCREEN', overlayColor: 'rgba(255, 190, 46, 0.7)', rect: { x: 0, y: 0, width: 320, height: 240 }, secondary: { x: 0, y: 240, width: 320, height: 240 } },
      { id: 'textures', label: 'All 3D Textures', desc: 'All 4 photographic scene textures at once', overlayLabel: 'ALL SCENE TEXTURES', overlayColor: 'rgba(130, 170, 255, 0.55)', rect: { x: 320, y: 0, width: 640, height: 128 } },
      { id: 'everything', label: 'Full VRAM', desc: 'Entire 1024x512 PS1 Video RAM', rect: { x: 0, y: 0, width: 1024, height: 512 } },
    ],
    ramTargets: [
      { id: 'safe', label: '3D Scene Mesh', desc: 'Directly mutates House, Trees, Grass & Mountain vertices (100% crash-proof)' },
    ],
    defaultRamTarget: 'safe',
    presets: [
      { id: 's3d_warp', name: 'Twist 3D Mesh', desc: 'Permanently bends House, Tree, Grass & Mountain vertices', action: { type: 'ram_blast', target: 'safe', mode: 'add', strength: 40 } },
      { id: 's3d_loop', name: 'Pulsing 3D Melt Loop', desc: '60 FPS animated geometry warping that periodically resets & re-warps', action: { type: 'ram_loop', target: 'safe', mode: 'add', strength: 45 } },
      { id: 's3d_acid', name: 'Acid Scene Textures', desc: 'Rotates RGB bits across all 4 photographic textures for neon colors', action: { type: 'vram_fx', target: 'textures', mode: 'bitshift', amount: 100, shift: 3, continuous: false } },
      { id: 's3d_vhs', name: 'VHS Texture Tear', desc: '60 FPS horizontal scanline shearing across all 3D object textures', action: { type: 'vram_fx', target: 'textures', mode: 'scanline_shear', amount: 55, shift: 0, continuous: true } },
      { id: 's3d_feedback', name: 'Mirror House Feedback', desc: 'Copies the live PS1 screen into the House texture as a 60 FPS hall of mirrors', action: { type: 'vram_fx', target: 'house', mode: 'feedback', amount: 85, shift: 1, continuous: true } },
      { id: 's3d_ram', name: 'RAM Mountain Texture', desc: 'Streams raw scrolling PS1 memory bytes onto the 3D Mountain at 60 FPS', action: { type: 'ram_feed', target: 'mountain', scrollSpeed: 4096, noise: 25 } },
    ],
  },

  generic: {
    id: 'generic',
    name: 'Auto-Detected PS1 Game',
    badge: 'Hardware GPU Auto-Detect',
    serials: [],
    defaultTarget: 'textures',
    vramTargets: [], // Built dynamically from live GPU packet analysis (gpu_analyze)!
    ramTargets: [
      { id: 'safe', label: 'Upper RAM (Safest)', desc: 'Mutates upper heap & 3D data while skipping executable code & stack' },
      { id: 'models', label: 'High Heap / Models', desc: 'Targets upper memory blocks where 3D models & level data usually sit' },
      { id: 'chaos', label: 'Wide RAM (Wild)', desc: 'Wider memory scan — more extreme glitches, protected by Auto-Rescue' },
    ],
    defaultRamTarget: 'safe',
    presets: [
      { id: 'gen_warp', name: 'Twist 3D / Game RAM', desc: 'Safely tweaks ~22 bytes in upper heap RAM (Undo [Z] saves before every hit)', action: { type: 'ram_blast', target: 'safe', mode: 'add', strength: 35 } },
      { id: 'gen_loop', name: 'Living RAM Pulse', desc: 'Gently mutates upper RAM every 6 frames & snaps back periodically', action: { type: 'ram_loop', target: 'safe', mode: 'add', strength: 32 } },
      { id: 'gen_palettes', name: 'Shift Color Palettes', desc: 'Bit-shifts the real active CLUT color palettes detected from live GPU packets', action: { type: 'vram_fx', target: 'palettes', mode: 'bitshift', amount: 100, shift: 3, continuous: false } },
      { id: 'gen_tex_tear', name: 'VHS Texture Melt', desc: '60 FPS scanline tearing across the game\'s real active texture pages', action: { type: 'vram_fx', target: 'textures', mode: 'scanline_shear', amount: 55, shift: 0, continuous: true } },
      { id: 'gen_feedback', name: 'Screen Mirror Trails', desc: '60 FPS cascading video feedback loop across both display framebuffers', action: { type: 'vram_fx', target: 'screen', mode: 'feedback', amount: 80, shift: 1, continuous: true } },
      { id: 'gen_ram_tex', name: 'RAM Texture Storm', desc: 'Paints scrolling live PS1 memory bytes straight into the active texture pages', action: { type: 'ram_feed', target: 'textures', scrollSpeed: 4096, noise: 25 } },
    ],
  },
};

function resolveProfile({ scene3dActive, discSerial, isoPath }) {
  if (scene3dActive) return PROFILES.scene3d;
  const serial = String(discSerial || '').trim().toUpperCase().replace(/-/g, '_');
  const isoName = String(isoPath || '').toLowerCase();

  // Exact serial match first
  for (const prof of Object.values(PROFILES)) {
    if (prof.serials && prof.serials.includes(serial)) return prof;
  }
  // Filename match for Tomb Raider 1 (exclude TR2 / TR3 / TR4 / TR5)
  if (/tomb\s*raider/i.test(isoName) && !/tomb\s*raider\s*(ii|iii|iv|v|2|3|4|5|chronicles|last\s*revelation)/i.test(isoName)) {
    return PROFILES.tomb_raider_1;
  }
  // Filename match for Dead or Alive
  if (/dead\s*or\s*alive/i.test(isoName)) {
    return PROFILES.dead_or_alive;
  }
  // Filename match for Germs: Nerawareta Machi
  if (/\bgerms\b|nerawareta\s*machi/i.test(isoName)) {
    return PROFILES.germs;
  }
  return PROFILES.generic;
}

function buildDynamicVramTargets(profile, gpuInfo) {
  // If the profile has curated hardware-verified targets (like Tomb Raider 1 or Scene3D), start with them
  if (profile.vramTargets && profile.vramTargets.length > 0) {
    const out = profile.vramTargets.map((t) => ({ ...t, rect: { ...t.rect }, secondary: t.secondary ? { ...t.secondary } : undefined }));
    // If live GPU detected a different screen resolution (e.g., Tomb Raider 512px title/menu or 384px gameplay), keep screen synced!
    if (gpuInfo && gpuInfo.dispW > 0 && gpuInfo.dispH > 0) {
      const scr = out.find((t) => t.id === 'screen');
      if (scr && profile.id !== 'scene3d') {
        scr.rect = { x: 0, y: 0, width: gpuInfo.dispW, height: gpuInfo.dispH };
        scr.label = `Screen (${gpuInfo.dispW}x${gpuInfo.dispH})`;
        scr.overlayLabel = `SCREEN (${gpuInfo.dispW}x${gpuInfo.dispH})`;
        if (Array.isArray(gpuInfo.framebuffers) && gpuInfo.framebuffers.length >= 2) {
          scr.secondary = { ...gpuInfo.framebuffers[1] };
        }
      }
    }
    return out;
  }

  // Generic PS1 game: build 100% hardware-accurate targets directly from live GPU packet inspection!
  const fbs = (gpuInfo && Array.isArray(gpuInfo.framebuffers) && gpuInfo.framebuffers.length > 0)
    ? gpuInfo.framebuffers
    : [{ x: 0, y: 0, width: (gpuInfo && gpuInfo.dispW) || 320, height: (gpuInfo && gpuInfo.dispH) || 240 }];
  const fb0 = fbs[0];
  const fb1 = fbs[1] || undefined;

  const targets = [
    {
      id: 'screen',
      label: `Screen (${fb0.width}x${fb0.height})`,
      desc: fb1 ? 'Both active double-buffered display framebuffers detected from GPU draw areas' : 'Active PS1 display framebuffer',
      overlayLabel: `LIVE SCREEN (${fb0.width}x${fb0.height})`,
      overlayColor: 'rgba(255, 190, 46, 0.72)',
      rect: { ...fb0 },
      secondary: fb1 ? { ...fb1 } : undefined,
    },
  ];

  if (gpuInfo && gpuInfo.textures) {
    targets.push({
      id: 'textures',
      label: 'Active Textures',
      desc: `Exact VRAM texture pages actively referenced by ${gpuInfo.totalPolys || 0} live GPU polygons`,
      overlayLabel: 'ACTIVE TEXTURES (LIVE GPU)',
      overlayColor: 'rgba(0, 232, 198, 0.75)',
      rect: { ...gpuInfo.textures },
    });
  } else {
    targets.push({
      id: 'textures',
      label: 'Texture Area',
      desc: 'Main off-screen PS1 texture atlas region',
      overlayLabel: 'TEXTURES',
      overlayColor: 'rgba(0, 232, 198, 0.65)',
      rect: { x: Math.min(512, fb0.width), y: 0, width: 1024 - Math.min(512, fb0.width), height: 256 },
    });
  }

  if (gpuInfo && gpuInfo.cluts) {
    targets.push({
      id: 'palettes',
      label: `Color Palettes (${gpuInfo.cluts.count || 0})`,
      desc: `Real active CLUT palette rows at (${gpuInfo.cluts.x},${gpuInfo.cluts.y}) detected from live GPU packets`,
      overlayLabel: 'CLUTs',
      overlayColor: 'rgba(255, 110, 220, 0.85)',
      rect: { x: gpuInfo.cluts.x, y: gpuInfo.cluts.y, width: gpuInfo.cluts.width, height: gpuInfo.cluts.height },
    });
  } else {
    targets.push({
      id: 'palettes',
      label: 'Color Palettes',
      desc: 'Fallback CLUT strip below framebuffer (re-click Auto-Find once in-game)',
      overlayLabel: 'PALETTES (FALLBACK)',
      overlayColor: 'rgba(255, 110, 220, 0.5)',
      rect: { x: 0, y: Math.min(480, fb0.height), width: 512, height: 32 },
    });
  }

  targets.push({
    id: 'everything',
    label: 'Full VRAM',
    desc: 'Entire 1024x512 PS1 Video RAM',
    rect: { x: 0, y: 0, width: 1024, height: 512 },
  });

  return targets;
}

module.exports = {
  PROFILES,
  resolveProfile,
  buildDynamicVramTargets,
};
