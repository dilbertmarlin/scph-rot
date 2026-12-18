/**
 * SCPH-ROT - Game Profiles & Hardware-Aware Preset Registry
 * Automatically loads exact VRAM zones, 3D geometry/RAM targets, and clear
 * self-explaining presets when a supported PS1 game is running.
 */

const { canonicalSerial } = require('./disc-identity');
const { buffers } = require('./public/vram-map');

// The research disc and additional recognized editions share the same controls.
function discEditions(researchSerials, ...otherSerials) {
  return { researchSerials, serials: [...researchSerials, ...otherSerials] };
}

// The order is also the column order of the gameplay and waveform previews.
function profileRolls(game, rows) {
  return rows.map(([type, mode, name, desc], preview) => {
    const id = game+'_'+mode;
    return {
      id, game, name, desc, preview, sheet:game+'.png',
      action:{ type, mode:type === 'spu_glitch' ? id : mode, variable:true },
    };
  });
}

function genericRamTargets() {
  return [
    { id: 'safe', label: 'Upper RAM (Safest)', desc: 'Mutates upper heap & 3D data while skipping executable code & stack' },
    { id: 'models', label: 'High Heap / Models', desc: 'Targets upper memory blocks where 3D models & level data usually sit' },
    { id: 'chaos', label: 'Wide RAM (Wild)', desc: 'Wider memory scan — more extreme glitches, protected by Auto-Rescue' },
  ];
}

// Keep the original effect IDs for pinned pads, recipes and recorded takes.
// Spread covers the picture from the bottom up.
function studioVideoPresets(preview) {
  const racing = preview === 'road';
  return [
    {
      id: 'gt2_fault', name: racing ? 'Asphalt Rift' : 'Frame Rift',
      desc: racing ? 'Tear the lower half of the picture into curling strips of asphalt.'
        : 'Twist the lower half of the picture into curling strips.',
      action: { type: 'circuit_gpu', fx: 'gt2_fault', strength: 82, speed: 48, spread: 55 },
    },
    {
      id: 'gt2_fold', name: 'Tunnel Vision',
      desc: 'Fold the scene into a rotating kaleidoscope.',
      action: { type: 'circuit_gpu', fx: 'gt2_fold', strength: 78, speed: 36, spread: 100 },
    },
    {
      id: 'gt2_slip', name: 'Slipstream',
      desc: 'Stretch the last frames into separate red, green and blue trails.',
      action: { type: 'circuit_gpu', fx: 'gt2_slip', strength: 80, speed: 58, spread: 100 },
    },
    {
      id: 'gt2_mosh', name: 'Time Crash',
      desc: 'Let frozen blocks of earlier frames drift across the screen.',
      action: { type: 'circuit_gpu', fx: 'gt2_mosh', strength: 76, speed: 47, spread: 100 },
    },
    {
      id: 'gt2_chrome', name: 'Liquid Chrome',
      desc: 'Solarize the picture and trace the edges in neon.',
      action: { type: 'circuit_gpu', fx: 'gt2_chrome', strength: 74, speed: 32, spread: 100 },
    },
    {
      id: 'gt2_overdrive', name: 'Overdrive',
      desc: 'Tear the picture, smear the colors and light up the torn edges.',
      action: { type: 'circuit_gpu_combo', bends: [
        { fx: 'gt2_fault', strength: 94, speed: 64, spread: 66 },
        { fx: 'gt2_slip', strength: 77, speed: 68, spread: 88 },
        { fx: 'gt2_chrome', strength: 68, speed: 40, spread: 100 },
      ] },
    },
    {
      id: 'gt2_pileup', name: 'Pileup',
      desc: 'Spin the view into a tunnel of drifting time blocks and color trails.',
      action: { type: 'circuit_gpu_combo', bends: [
        { fx: 'gt2_fold', strength: 90, speed: 54, spread: 100 },
        { fx: 'gt2_mosh', strength: 78, speed: 62, spread: 100 },
        { fx: 'gt2_slip', strength: 72, speed: 58, spread: 100 },
      ] },
    },
  ].map(p => ({ ...p, preview }));
}

const PROFILES = {
  tomb_raider_1: {
    id: 'tomb_raider_1',
    name: 'Tomb Raider (PS1)',
    badge: 'Tomb Raider Profile Active',
    ...discEditions(['SLUS_001.52'], 'SLES_000.24', 'SLPS_006.17'),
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
      { id: 'tr1_rooms', label: '3D Level Walls', desc: 'Move vertices in the walls, floors and ceilings.' },
      { id: 'tr1_lara', label: "Lara's 3D Body", desc: 'Warp the meshes that make up Lara’s body.' },
      { id: 'tr1_objects', label: 'Enemies & Props', desc: 'Distort other models loaded with the level.' },
      { id: 'tr1_lighting', label: '3D Cave Lighting', desc: 'Change vertex shading and ambient light in each room.' },
      { id: 'safe', label: 'Upper RAM (Auto)', desc: 'General upper PS1 game memory (skips code & stack)' },
    ],
    defaultRamTarget: 'tr1_rooms',
    presets: [
      ...[
        ['fold', 'Room fold', 'Twist each room around its center. Change the seed to move the folds across floors and walls.'],
        ['shear', 'Fault planes', 'Split walls, ledges and floors into slabs and shift them in different directions.'],
        ['flicker', 'Light bands', 'Break the room into patches of deep shadow and hard light. Roll again to move the boundaries.'],
        ['lara_splay', 'Mesh split', 'Separate clusters of vertices in Lara’s moving body. Run or jump to pull the fragments apart.'],
        ['lara_coil', 'Mesh coil', 'Wind parts of Lara around a changing axis. Each roll changes the bends in her stride.'],
        ['prop_spines', 'Object spines', 'Pull points out of fixed scenery. Watch the chair at Lara’s Home or the door in Caves.'],
        ['scratch', 'Sample scratch', 'At Lara’s Home, run or jump to hear movement sounds scrub back and forth at different speeds.'],
        ['chime', 'Pitch steps', 'At Lara’s Home, turn footsteps into notes by looping tiny fragments at different pitches.'],
      ].map(([mode, name, desc], preview) => {
        const sound = mode === 'scratch' || mode === 'chime';
        const id = 'tr1_' + mode;
        return {
          id, name, desc, preview, sheet: 'tomb-raider.png', discSerial: 'SLUS_001.52',
          action: { type: sound ? 'spu_glitch' : 'tr1_roll', mode: sound ? id : mode, variable: true },
        };
      }),
      {
        id: 'tr1_tpage_hijack',
        name: 'TPage VRAM Hijack',
        desc: 'Rewires GPU texture pages & 4/8/15-bit modes — bleeds live screen & HUD onto cave walls',
        action: { type: 'circuit_gpu', fx: 'tpage_hijack', strength: 78, speed: 22, spread: 100 },
      },
      {
        id: 'tr1_clut_rot',
        name: 'CLUT Memory Rot',
        desc: 'XORs polygon CLUT pointers into raw VRAM rows — decayed, broken-BIOS hardware palettes',
        action: { type: 'circuit_gpu', fx: 'clut_rot', strength: 82, speed: 18, spread: 100 },
      },
      {
        id: 'tr1_rooms_bitrot',
        name: 'Cave Vertex Bit-Rot',
        desc: 'Bit-plane drops & vertex-index stride misreads fracturing 3D caves into jagged shards',
        action: { type: 'tr1_glitch', mode: 'rooms_bitrot', strength: 64 },
      },
      {
        id: 'tr1_uv_barcode',
        name: 'UV Barcode Tear',
        desc: 'Collapses & bit-crushes polygon UV coordinates into stretched affine pixel barcodes',
        action: { type: 'circuit_gpu', fx: 'uv_barcode', strength: 78, speed: 20, spread: 100 },
      },
      {
        id: 'tr1_depth_ghost',
        name: 'Inside-Out Dark-Matter',
        desc: 'Reverses PS1 Ordering Table depth + GPU subtractive blending (rooms turn inside-out)',
        action: { type: 'circuit_gpu_combo', bends: [
          { fx: 'z_reverse', strength: 90, speed: 0, spread: 100 },
          { fx: 'subtractive_ghost', strength: 75, speed: 15, spread: 100 },
        ] },
      },
      {
        id: 'tr1_void_trails',
        name: 'Hall of Mirrors Void',
        desc: 'Drops PS1 GP0 0x02 screen clear + engages GP0 0xE2 hardware texture-window tiling',
        action: { type: 'circuit_gpu_combo', bends: [
          { fx: 'no_clear', strength: 96, speed: 0, spread: 100 },
          { fx: 'tex_window', strength: 65, speed: 24, spread: 100 },
        ] },
      },
      {
        id: 'tr1_poly_spikes',
        name: 'Polygon Razor Spikes',
        desc: 'Screen-space vertex bit-crush & classic PS1 stray triangle shards shooting off-screen',
        action: { type: 'circuit_gpu', fx: 'poly_bitcrush', strength: 74, speed: 22, spread: 100 },
      },
      {
        id: 'tr1_lara_fracture',
        name: 'Skeletal Mesh Fracture',
        desc: "Scrambles vertex indices & axes across Lara's 15 skeletal meshes (broken PS1 model)",
        action: { type: 'tr1_glitch', mode: 'lara_fracture', strength: 72 },
      },
    ],
    warps: [
      { id: 'tr1_00', num: 0,  area: 'Gym',      name: "00 · Lara's Home (Croft Manor)", desc: 'Mansion obstacle course, music room & swimming pool' },
      { id: 'tr1_01', num: 1,  area: 'Peru',     name: '01 · Caves',                     desc: 'Snowy mountain entrance, wolves, bears & Inca ruins' },
      { id: 'tr1_02', num: 2,  area: 'Peru',     name: '02 · City of Vilcabamba',        desc: 'Submerged Inca village, bears & silver key chambers' },
      { id: 'tr1_03', num: 3,  area: 'Peru',     name: '03 · Lost Valley',               desc: 'Iconic misty jungle valley with raptors & the T-Rex!' },
      { id: 'tr1_04', num: 4,  area: 'Peru',     name: '04 · Tomb of Qualopec',          desc: 'Trapped Inca tomb, first Scion piece & Larson ambush' },
      { id: 'tr1_05', num: 5,  area: 'Greece',   name: "05 · St. Francis' Folly",        desc: 'Towering Greek shaft with Neptune, Atlas, Thor & Damocles rooms' },
      { id: 'tr1_06', num: 6,  area: 'Greece',   name: '06 · Colosseum',                 desc: 'Ruined Roman amphitheater, lions, gorillas & Pierre' },
      { id: 'tr1_07', num: 7,  area: 'Greece',   name: '07 · Palace Midas',              desc: 'Marble aqueducts, fire pillars & the golden Hand of Midas' },
      { id: 'tr1_08', num: 8,  area: 'Greece',   name: '08 · The Cistern',               desc: 'Flooded underground aqueducts, crocodiles & water-level valves' },
      { id: 'tr1_09', num: 9,  area: 'Greece',   name: '09 · Tomb of Tihocan',           desc: 'Subterranean Greek sanctuary, centaur boss & second Scion' },
      { id: 'tr1_10', num: 10, area: 'Egypt',    name: '10 · City of Khamoon',           desc: 'Sunlit sandstone temple, panthers, mummies & colossal Sphinx' },
      { id: 'tr1_11', num: 11, area: 'Egypt',    name: '11 · Obelisk of Khamoon',        desc: 'Flooded central obelisk tower & four Egyptian relics' },
      { id: 'tr1_12', num: 12, area: 'Egypt',    name: '12 · Sanctuary of the Scion',    desc: 'Giant twin Pharaoh statues, winged mutants & Larson rematch' },
      { id: 'tr1_13', num: 13, area: 'Atlantis', name: "13 · Natla's Mines",             desc: 'Industrial excavation tunnels, lava cavern & cowboy/skater bosses' },
      { id: 'tr1_14', num: 14, area: 'Atlantis', name: '14 · Atlantis',                  desc: 'Pulsing biomechanical flesh walls, mutant pods & doppelganger' },
      { id: 'tr1_15', num: 15, area: 'Atlantis', name: '15 · The Great Pyramid (Final)', desc: 'Final chamber — giant Torso Mutant & Natla boss showdown' },
    ],
  },

  dead_or_alive: {
    id: 'dead_or_alive',
    name: 'Dead or Alive (PS1)',
    badge: 'Dead or Alive Profile Active',
    ...discEditions(['SLUS_006.06'], 'SLPS_012.89', 'SLES_012.59'),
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
      { id: 'doa_fighters', label: 'Both Fighters (3D)', desc: 'Warp the live body and limb meshes of both fighters.' },
      { id: 'doa_p1', label: 'Fighter 1 (P1)', desc: 'Warp the first fighter’s model.' },
      { id: 'doa_p2', label: 'Fighter 2 (P2)', desc: 'Warp the second fighter’s model.' },
      { id: 'doa_skeleton', label: 'Skeleton / Rubber Limbs', desc: 'Shift the joints that connect moving body parts.' },
      { id: 'safe', label: 'Upper RAM (Auto)', desc: 'General upper PS1 game memory (skips code & stack)' },
    ],
    defaultRamTarget: 'doa_fighters',
    presets: [
      ...[
        ['doa_roll', 'p1_fan', 'P1 • Mesh fan', 'Pull sections of the first fighter apart. Throw a punch to see the triangles spread.'],
        ['doa_roll', 'p2_fan', 'P2 • Mesh fan', 'Spread the second fighter into jagged fans. Each roll changes the direction of the splits.'],
        ['doa_roll', 'p1_knot', 'P1 • Mesh knot', 'Wind sections of the first fighter into knots. Try a kick to see the coils move.'],
        ['doa_roll', 'p2_knot', 'P2 • Mesh knot', 'Wind sections of the second fighter into knots. Roll again to move the twists.'],
        ['doa_roll', 'crossover', 'Mesh crossover', 'Mix points from the two fighters into both models. Roll again to swap different sections.'],
        ['doa_texture', 'crosswire', 'Wall scramble', 'Split the arena’s portrait screens into strips and tiles. Each roll changes their source and spacing.'],
        ['doa_texture', 'rift', 'Floor rift', 'Tear up the arena floor. Move across the ring to see the pattern repeat.'],
        ['spu_glitch', 'exchange', 'Impact swap', 'Trade fragments between strikes and knockdowns. Try a short combo and listen for the landing.'],
        ['spu_glitch', 'ring', 'Impact ring', 'Make each hit ring at different pitches by rewriting the game’s impact samples.'],
      ].map(([type, mode, name, desc], preview) => {
        const id = 'doa_' + mode;
        return {
          id, name, desc, preview, sheet: 'dead-or-alive.png', discSerial: 'SLUS_006.06',
          action: { type, mode: type === 'spu_glitch' ? id : mode, variable: true },
        };
      }),
      {
        id: 'doa_tpage_hijack',
        name: 'TPage VRAM Hijack',
        desc: 'Hijacks fighter & arena texture pages + bit-depths (maps live screen & HUD onto bodies)',
        action: { type: 'circuit_gpu', fx: 'tpage_hijack', strength: 78, speed: 24, spread: 100, skipHud: true },
      },
      {
        id: 'doa_clut_rot',
        name: 'CLUT Memory Rot',
        desc: 'Corrupts polygon CLUT pointers in the GPU stream for harsh decayed hardware palettes',
        action: { type: 'circuit_gpu', fx: 'clut_rot', strength: 82, speed: 20, spread: 100, skipHud: true },
      },
      {
        id: 'doa_fighters_bitrot',
        name: 'Fighter Mesh Bit-Rot',
        desc: 'Bit-plane XOR & vertex-index misreads shattering P1 & P2 3D models into PS1 shards',
        action: { type: 'doa_glitch', mode: 'fighters_bitrot', strength: 64 },
      },
      {
        id: 'doa_skeleton_snap',
        name: 'Broken Rig Joint Snap',
        desc: 'Axis-swaps & bit-corrupts live fighter skeletal joints into impossible broken-CD poses',
        action: { type: 'doa_glitch', mode: 'skeleton_snap', strength: 68 },
      },
      {
        id: 'doa_uv_barcode',
        name: 'UV Barcode Tear',
        desc: 'Rips fighter costumes & 512x480 stage skyboxes into stretched affine pixel barcodes',
        action: { type: 'circuit_gpu', fx: 'uv_barcode', strength: 78, speed: 22, spread: 100, skipHud: true },
      },
      {
        id: 'doa_depth_ghost',
        name: 'Depth Collapse & X-Ray',
        desc: 'Scrambles PS1 Z-order + GPU subtractive dark-matter blending across the arena duel',
        action: { type: 'circuit_gpu_combo', bends: [
          { fx: 'z_scramble', strength: 80, speed: 20, spread: 100 },
          { fx: 'subtractive_ghost', strength: 76, speed: 18, spread: 100, skipHud: true },
        ] },
      },
      {
        id: 'doa_poly_spikes',
        name: 'Polygon Razor Spikes',
        desc: 'Quantizes vertices & shoots stray PS1 hardware triangle spikes across the 512x480 screen',
        action: { type: 'circuit_gpu', fx: 'poly_bitcrush', strength: 74, speed: 24, spread: 100, skipHud: true },
      },
      {
        id: 'doa_wireframe_duel',
        name: 'GP0 Vector Wireframe',
        desc: 'Rewrites the 512x480 hi-res fight into real PS1 GP0 0x58 vector wireframes',
        action: { type: 'circuit_gpu', fx: 'wireframe', strength: 88, speed: 28, spread: 100 },
      },
    ],
  },

  germs: {
    id: 'germs',
    name: 'Germs: Nerawareta Machi (PS1)',
    badge: 'Germs Profile Active',
    ...discEditions(['SLPS_021.07']),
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
      { id: 'germs_town', label: 'Buildings & Streets (3D)', desc: 'Bends active TMD meshes for buildings, rooms and streets in Indenco' },
      { id: 'germs_props', label: 'Cars, NPCs & Props (3D)', desc: 'Isolates and warps cars, NPCs, floating arrows, office CRT & furniture TMDs' },
      { id: 'germs_sky', label: '3D Sky Dome', desc: 'Directly folds and warps Germs\'s 144-quad 3D sky hemisphere overhead' },
      { id: 'safe', label: 'Upper Heap RAM (Safe)', desc: 'Safe upper-RAM scan with Undo & Auto-Rescue' },
      { id: 'chaos', label: 'Wide RAM (Wild)', desc: 'Extreme chaos across heap memory (protected by Auto-Rescue)' },
    ],
    defaultRamTarget: 'germs_town',
    presets: [
      ...profileRolls('germs', [
        ['germs_roll','corkscrew','Building twist','Twist the town around different axes. Turn toward the shop windows to follow the bends.'],
        ['germs_roll','concertina','Building folds','Pull strips of buildings into overlapping folds. Each roll changes their spacing and direction.'],
        ['germs_roll','subsidence','Street collapse','Split sections of the street and displace them above or below the original ground.'],
        ['germs_roll','quills','Car spines','Pull different points of the parked blue car into long spines. Try a low Strength first.'],
        ['germs_roll','marionette','Joint pull','Inside the Chiropr. office, displace sections of the receptionist’s moving model. Walk toward the desk.'],
        ['profile_texture','facade','Window splice','Exchange strips between the shop, windows and neighboring walls.'],
        ['profile_texture','paving','Pavement slip','Stretch and reverse strips of pavement. Walk past the car to see them repeat.'],
        ['profile_texture','phosphor','Street palettes','Scramble the PS1 colors used by the road and buildings while keeping the clock and map intact.'],
        ['spu_glitch','echo','Street echo','Break the street sounds into repeating fragments. Move around the blue car to hear them.'],
        ['spu_glitch','wobble','Street wobble','Bend the pitch of the street samples. Try walking, then changing direction.'],
      ]),
      {
        id: 'germs_tpage_hijack',
        name: 'TPage VRAM Hijack',
        desc: 'Rewires GPU TPAGE pointers & 4/8/15-bit modes — bleeds live screen & HUD onto buildings',
        action: { type: 'circuit_gpu', fx: 'tpage_hijack', strength: 82, speed: 24, spread: 100, skipLowTx: true },
      },
      {
        id: 'germs_clut_rot',
        name: 'CLUT Memory Rot',
        desc: 'XORs polygon CLUT addresses into raw VRAM — harsh decayed hardware palettes (zero rainbow)',
        action: { type: 'circuit_gpu', fx: 'clut_rot', strength: 85, speed: 20, spread: 100, skipLowTx: true },
      },
      {
        id: 'germs_arch_bitrot',
        name: 'TMD Vertex Bit-Rot',
        desc: 'Drops bit-planes & misreads vertex indices across Indenco .TMD meshes into broken shards',
        action: { type: 'germs_glitch', mode: 'arch_bitrot', strength: 68 },
      },
      {
        id: 'germs_uv_barcode',
        name: 'UV Barcode Tear',
        desc: 'Collapses & bit-crushes polygon UV coordinates into stretched affine pixel barcodes',
        action: { type: 'circuit_gpu', fx: 'uv_barcode', strength: 82, speed: 22, spread: 100, skipLowTx: true },
      },
      {
        id: 'germs_depth_ghost',
        name: 'Depth Collapse & Dark-Matter',
        desc: 'Breaks PS1 Z-sorting + forces GP0 subtractive blending (buildings bleed inside-out)',
        action: { type: 'circuit_gpu_combo', bends: [
          { fx: 'z_scramble', strength: 82, speed: 20, spread: 100 },
          { fx: 'subtractive_ghost', strength: 82, speed: 18, spread: 100, skipLowTx: true },
        ] },
      },
      {
        id: 'germs_void_smear',
        name: 'Void Smear (No-Clear)',
        desc: 'Kills GP0 0x02 screen clear & drops the 3D sky dome — infinite PS1 out-of-bounds trails',
        action: { type: 'circuit_gpu_combo', bends: [
          { fx: 'no_clear', strength: 98, speed: 0, spread: 100 },
          { fx: 'sky_void_drop', strength: 100, speed: 0, spread: 100 },
        ] },
      },
      {
        id: 'germs_poly_spikes',
        name: 'Polygon Razor Spikes',
        desc: 'Quantizes screen vertices & shoots classic PS1 stray razor spikes across Newtown',
        action: { type: 'circuit_gpu', fx: 'poly_bitcrush', strength: 78, speed: 24, spread: 100, skipLowTx: true },
      },
      {
        id: 'germs_wireframe_city',
        name: 'GP0 Vector Wireframe',
        desc: 'Rewrites the foggy brutalist town into raw PS1 GP0 0x58 vector wireframes (HUD intact)',
        action: { type: 'circuit_gpu', fx: 'wireframe', strength: 88, speed: 24, spread: 100 },
      },
    ],
    warps: [
      {
        id: 'germs_ofc', num: 1, area: 'Day 1', name: '01 · Newspaper Office (Day 1)',
        desc: 'Daily City-Net branch office — CRT terminal, desk & opening hub',
        type: 'office', day: 1, hour: 5, min: 15, level: 1, weapons: [0],
      },
      {
        id: 'germs_town_day', num: 2, area: 'Day 1', name: '02 · Downtown Newtown & Blue Car',
        desc: 'Early-game foggy brutalist streets right outside Daily City-Net',
        type: 'town', tx: 23300, tz: -5000, yaw: 180, day: 1, hour: 10, min: 30, level: 4, weapons: [0],
        vars: { 11: 100, 12: 100, 13: 100, 19: 100, 27: 100 },
      },
      {
        id: 'germs_psn', num: 3, area: 'Day 2', name: '03 · Thermal Power Plant (Invaded)',
        desc: 'Invaded crimson reactor hall & wireless energy anomaly · Lv.14 Pistol',
        type: 'building', code: 'PSN', sceneIndex: 2, mapEntry: 0, yaw: 180, variant: 1,
        day: 2, hour: 10, min: 15, level: 14, weapons: [5, 0],
        vars: { 11: 100, 12: 100, 13: 100, 19: 100, 27: 100 },
      },
      {
        id: 'germs_cdl', num: 4, area: 'Day 2', name: '04 · Cathedral Outbreak (Invaded)',
        desc: 'Invaded gothic sanctuary with eerie faceless NPCs & boss track · Lv.22 Beretta',
        type: 'building', code: 'CDL', sceneIndex: 4, mapEntry: 0, yaw: -90, variant: 1,
        day: 2, hour: 18, min: 30, level: 22, weapons: [7, 1],
        vars: { 11: 10, 14: 100, 19: 10, 27: 100 },
      },
      {
        id: 'germs_shd', num: 5, area: 'Day 3', name: '05 · Seaside Warehouses (Invaded)',
        desc: 'Dark industrial maze, sensor traps & Warehouse Boss · Lv.28 Ithaca M37',
        type: 'building', code: 'SHD', sceneIndex: 9, mapEntry: 0, yaw: 0, variant: 1,
        day: 3, hour: 13, min: 20, level: 28, weapons: [9, 7],
        vars: { 11: 10, 14: 10, 15: 100, 19: 10, 22: 100, 25: 100, 27: 100 },
      },
      {
        id: 'germs_htl', num: 6, area: 'Day 3', name: '06 · Hotel Seasons (Invaded)',
        desc: 'Full-color surreal lobby, drum-only nightmare track & Kouda · Lv.35 M16A1',
        type: 'building', code: 'HTL', sceneIndex: 16, mapEntry: 0, yaw: 180, variant: 1,
        day: 3, hour: 20, min: 10, level: 35, weapons: [11, 9],
        vars: { 11: 10, 14: 10, 15: 10, 18: 100, 19: 10, 75: 1, 27: 100 },
      },
      {
        id: 'germs_town_night', num: 7, area: 'Day 4', name: '07 · Nighttime Outbreak Streets (20:30)',
        desc: 'Newtown after dark with warm glowing yellow windows & peak outbreak · Lv.40 MP5K',
        type: 'town', tx: 23300, tz: -5000, yaw: 180, day: 4, hour: 20, min: 30, level: 40, weapons: [8, 4],
        vars: { 11: 10, 14: 10, 15: 10, 16: 100, 18: 10, 19: 10, 22: 100, 24: 100, 26: 100, 27: 100 },
      },
      {
        id: 'germs_tou', num: 8, area: 'Day 4', name: '08 · Temple of the Universe (Invaded)',
        desc: 'Ancient spiral monolith halls & Crystal weapon shrine · Lv.42 MP5K',
        type: 'building', code: 'TOU', sceneIndex: 18, mapEntry: 0, yaw: 0, variant: 1,
        day: 4, hour: 15, min: 40, level: 42, weapons: [8, 16],
        vars: { 11: 10, 14: 10, 15: 10, 18: 10, 19: 10, 22: 100, 24: 100, 27: 100 },
      },
      {
        id: 'germs_cmn_mutant', num: 9, area: 'Mutant', name: '09 · Yamasaki Coal Mine L1 (Mutated!)',
        desc: 'Changed / Infected awakening in the mines — Pink Mutant HUD & Lv.100!',
        type: 'building', code: 'CMN', sceneIndex: 21, mapEntry: 0, yaw: 0, variant: 4,
        day: 4, hour: 22, min: 15, level: 100, mutant: true, weapons: [8, 4],
      },
      {
        id: 'germs_hpl', num: 10, area: 'Day 5', name: '10 · Newtown Hospital (Invaded)',
        desc: 'Pulsing drone, isolation ward, cure & Hospital Boss · Lv.50 EMP Gun',
        type: 'building', code: 'HPL', sceneIndex: 20, mapEntry: 2, yaw: 180, variant: 1,
        day: 5, hour: 11, min: 0, level: 50, weapons: [14, 8],
        vars: { 11: 10, 14: 10, 15: 10, 16: 100, 18: 10, 19: 10, 22: 10, 23: 100, 24: 10, 25: 100, 27: 100, 75: 3 },
      },
      {
        id: 'germs_und', num: 11, area: 'Day 5', name: '11 · Underground Waterways (Invaded)',
        desc: 'Subterranean iron bridges beneath Hospital morgue · Lv.55 M47 Dragon',
        type: 'building', code: 'UND', sceneIndex: 22, mapEntry: 0, yaw: 180, variant: 1,
        day: 5, hour: 14, min: 30, level: 55, weapons: [10, 14],
        vars: { 11: 10, 14: 10, 15: 10, 18: 10, 19: 10, 22: 10, 23: 10, 24: 10, 25: 100, 27: 100, 75: 7, 83: 1 },
      },
      {
        id: 'germs_cm2_boss', num: 12, area: 'Endgame', name: '12 · Yamasaki Coal Mine L2 (Final Lair)',
        desc: 'Final Mutant biomechanical chamber & endgame showdown · Lv.65 M47 + Gravity Gun',
        type: 'building', code: 'CM2', sceneIndex: 23, mapEntry: 0, yaw: 90, variant: 1,
        day: 5, hour: 18, min: 0, level: 65, weapons: [10, 15],
        vars: { 11: 10, 14: 10, 15: 10, 16: 10, 18: 10, 19: 10, 22: 10, 23: 10, 24: 10, 25: 10, 27: 100, 75: 7, 83: 1 },
      },
    ],
  },

  ape_escape: {
    id: 'ape_escape',
    name: 'Ape Escape (PS1)',
    badge: 'Ape Escape Profile Active',
    ...discEditions(['SCUS_944.23']),
    defaultTarget: 'textures',
    vramTargets: [],
    manualVramTargets: require('./ape-escape').targets,
    ramTargets: genericRamTargets(),
    defaultRamTarget: 'safe',
    presets: [
      ...[
        ['burst', 'Vertex scatter', 'Break up the mesh with clusters of displaced vertices. The seed chooses which way each cluster tears.'],
        ['ribbons', 'Mesh stretch', 'Pull alternating bands of the model apart along different axes as Spike moves.'],
        ['scatter', 'Joint offsets', 'Shift whole body parts in different directions while keeping the connecting triangles.'],
        ['twist', 'Mesh twist', 'Wind sections of the mesh around a changing axis. Jump to see the joints fold.'],
        ['interleave', 'Page interleave', 'Cross terrain and water tiles, then rewire colors across the clearing.'],
        ['dropout', 'Terrain dropout', 'Punch irregular holes through the ground and water by corrupting transparency.'],
        ['smear', 'Terrain smear', 'Drag texel strips through the landscape and shift the palette channels.'],
      ].map(([mode,name,desc], i) => ({
        id:'ape_'+mode, name, desc, preview:8+i,
        action:{type:i < 4 ? 'ape_glitch' : 'ape_texture', mode, variable:true},
      })),
      { id: 'ape_head', name: 'Head ×3', preview: 0,
        desc: 'Enlarge Spike’s head and hair. Jump to see the model move. Undo returns to the moment before the edit.',
        action: { type: 'ape_glitch', mode: 'head' } },
      { id: 'ape_arms', name: 'Upper Arms ×3', preview: 1,
        desc: 'Enlarge both upper arms. The hands and gadget keep their original size.',
        action: { type: 'ape_glitch', mode: 'arms' } },
      { id: 'ape_boots', name: 'Shoes ×4', preview: 2,
        desc: 'Expand the shoe geometry on both feet. Watch the soles as Spike jumps.',
        action: { type: 'ape_glitch', mode: 'boots' } },
      { id: 'ape_grass', name: 'Net on Grass', preview: 3,
        desc: 'Replace a repeating grass tile with the mesh from the Time Net. Look across the opening clearing.',
        action: { type: 'ape_texture', mode: 'grass' } },
      { id: 'ape_falls', name: 'Net on Waterfall', preview: 4,
        desc: 'Tile the Time Net across the waterfall. The water keeps its own colors and motion.',
        action: { type: 'ape_texture', mode: 'falls' } },
      { id: 'ape_red', name: 'Red Waterfall', preview: 5,
        desc: 'Give the waterfall Spike’s jacket palette. Combine with Net on Waterfall to change the pattern too.',
        action: { type: 'ape_texture', mode: 'red' } },
      { id: 'ape_jacket', name: 'Blue Jacket', preview: 6,
        desc: 'Copy the Time Net palette onto Spike’s jacket. Watch his back as he turns.',
        action: { type: 'ape_texture', mode: 'jacket' } },
      { id: 'ape_sort', name: 'Pixel Sort Net', preview: 7,
        desc: 'Sort the net’s 4-bit pixels into streaks. Equip the Time Net first.',
        action: { type: 'ape_texture', mode: 'sort' } },
    ],
  },

  gt2: {
    id: 'gt2',
    name: 'Gran Turismo 2 (PS1)',
    badge: 'Gran Turismo 2 Profile Active',
    ...discEditions(['SCUS_944.55', 'SCUS_944.88']),
    defaultTarget: 'textures',
    vramTargets: [],
    // These 3D overlay upload regions are inspection targets. Their contents can change with the scene.
    manualVramTargets: [
      {
        id: 'gt2_bank_a', label: 'GT2 Bank A', overlayLabel: 'GT2 BANK A',
        desc: 'Silver car in the opening Shelby replay. Check which car uses it in your race.',
        overlayColor: 'rgba(255, 160, 100, 0.75)',
        rect: { x: 512, y: 256, width: 64, height: 224 },
      },
      {
        id: 'gt2_bank_b', label: 'GT2 Bank B', overlayLabel: 'GT2 BANK B',
        desc: 'Orange car in the opening Shelby replay. Check which car uses it in your race.',
        overlayColor: 'rgba(120, 190, 255, 0.75)',
        rect: { x: 576, y: 256, width: 64, height: 224 },
      },
    ],
    ramTargets: genericRamTargets(),
    defaultRamTarget: 'safe',
    presets: [
      {
        id: 'gt2_car', name: 'Accordion Body',
        desc: 'Stretch and twist the native PS1 body models of all cars on the track.',
        action: { type: 'circuit_gpu', fx: 'gt2_car', strength: 74, speed: 40, spread: 100 },
      },
      {
        id: 'gt2_wheels', name: 'Wheel Bloom',
        desc: 'Pulse the size of the native PS1 wheels as the cars move.',
        action: { type: 'circuit_gpu', fx: 'gt2_wheels', strength: 72, speed: 44, spread: 100 },
      },
      {
        id: 'gt2_road', name: 'Fault Line',
        desc: 'Buckle the native PS1 road surface and trackside barriers.',
        action: { type: 'circuit_gpu', fx: 'gt2_road', strength: 70, speed: 38, spread: 100 },
      },
      {
        id: 'gt2_scenery', name: 'Skyline Melt',
        desc: 'Stretch and tilt repeated scenery models in the native PS1 track.',
        action: { type: 'circuit_gpu', fx: 'gt2_scenery', strength: 72, speed: 36, spread: 100 },
      },
      {
        id: 'gt2_camera', name: 'Crane Drop',
        desc: 'Swing the native PS1 replay camera up and down over the race.',
        action: { type: 'circuit_gpu', fx: 'gt2_camera', strength: 68, speed: 40, spread: 100 },
      },
      {
        id: 'gt2_lens', name: 'Fisheye',
        desc: 'Make the native PS1 replay camera zoom in and out in waves.',
        action: { type: 'circuit_gpu', fx: 'gt2_lens', strength: 70, speed: 42, spread: 100 },
      },
      {
        id: 'gt2_quake', name: 'Total Wreck',
        desc: 'Twist car bodies, pulse wheels, buckle the road and tilt the scenery together in native PS1 geometry.',
        action: { type: 'circuit_gpu_combo', bends: [
          { fx: 'gt2_car', strength: 76, speed: 42, spread: 100 },
          { fx: 'gt2_wheels', strength: 72, speed: 48, spread: 100 },
          { fx: 'gt2_road', strength: 42, speed: 36, spread: 100 },
          { fx: 'gt2_scenery', strength: 70, speed: 39, spread: 100 },
        ] },
      },
      ...profileRolls('gt2', [
        ['gt2_roll','shred','Body splits','Pull diagonal sections of each car in different directions. Start at 40% for a clear view.'],
        ['gt2_roll','torsion','Body twist','Twist each car around a different axis. Roll again as the next car approaches.'],
        ['gt2_roll','rims','Wheel spikes','Stretch wheels into offset lobes and spikes. Watch the tires in a close pass.'],
        ['gt2_roll','faults','Track fractures','Break the road and barriers into slabs. Cars keep driving along the original course.'],
        ['gt2_roll','sprawl','Scenery folds','Fold trackside objects into fins. Change the seed to move the folds.'],
        ['profile_texture','livery','Paint exchange','Swap strips of bodywork textures between three cars in the Shelby replay.'],
        ['profile_texture','asphalt','Asphalt slip','Stretch, reverse and repeat lanes of road and barrier textures in the Shelby replay.'],
        ['spu_glitch','misfire','Engine misfire','Cut the engine loops into uneven bursts. Listen as the cars pass.'],
        ['spu_glitch','whine','Engine whine','Speed up and slow down tiny sections of the engine samples. Each roll changes their pitch.'],
      ]),
      ...studioVideoPresets('road'),
      // One-shot writes observed in the Shelby GT350 '66 demo on both US discs.
      // The texture occupying a page can change between cars and tracks.
      {
        id: 'gt2_paint', name: 'Body Static · VRAM',
        desc: 'Stripe the Shelby texture page once. Other cars may use this slot. Undo restores the page.',
        action: { type: 'gt2_texture', rect: { x: 640, y: 256, width: 64, height: 224 } },
      },
      {
        id: 'gt2_zebra', name: 'Zebra Road · VRAM',
        desc: 'Burn waves into the asphalt and barriers once. Use Undo before changing tracks.',
        action: { type: 'gt2_texture', rect: { x: 768, y: 0, width: 64, height: 224 } },
      },
    ],
  },

  synth: {
    id: 'synth',
    name: 'Video Synth',
    badge: 'PS1 Video Synth',
    serials: [],
    defaultTarget: 'bufferA',
    vramTargets: [
      ...buffers.map(page => ({ ...page, desc: '320×240 PS1 display and feedback page' })),
      { id: 'everything', label: 'Full VRAM', desc: 'Entire 1024×512 PS1 video memory', rect: { x: 0, y: 0, width: 1024, height: 512 } },
    ],
    ramTargets: [],
    presets: [],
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
      { id: 'safe', label: '3D Scene Mesh', desc: 'Bends the vertices of the house, trees, ground and mountains' },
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
    ramTargets: genericRamTargets(),
    defaultRamTarget: 'safe',
    presets: [
      { id: 'gen_tpage_hijack', name: 'TPage VRAM Hijack', desc: 'Rewires GPU TPAGE pointers & 4/8/15-bit modes — bleeds live screen onto 3D surfaces', action: { type: 'circuit_gpu', fx: 'tpage_hijack', strength: 80, speed: 24, spread: 100 } },
      { id: 'gen_clut_rot', name: 'CLUT Memory Rot', desc: 'XORs polygon CLUT addresses into raw VRAM rows — broken-BIOS hardware palettes', action: { type: 'circuit_gpu', fx: 'clut_rot', strength: 82, speed: 20, spread: 100 } },
      { id: 'gen_uv_barcode', name: 'UV Barcode Tear', desc: 'Collapses & bit-crushes polygon UVs into stretched affine pixel barcodes', action: { type: 'circuit_gpu', fx: 'uv_barcode', strength: 80, speed: 22, spread: 100 } },
      { id: 'gen_poly_spikes', name: 'Polygon Razor Spikes', desc: 'Screen-space vertex bit-crush & stray PS1 razor triangle spikes', action: { type: 'circuit_gpu', fx: 'poly_bitcrush', strength: 76, speed: 24, spread: 100 } },
      { id: 'gen_depth_ghost', name: 'Depth Collapse & Dark-Matter', desc: 'Scrambles PS1 Z-order + GPU subtractive dark-matter blending', action: { type: 'circuit_gpu_combo', bends: [{ fx: 'z_scramble', strength: 80, speed: 20, spread: 100 }, { fx: 'subtractive_ghost', strength: 80, speed: 18, spread: 100 }] } },
      { id: 'gen_void_smear', name: 'Hall of Mirrors (No-Clear)', desc: 'Drops GP0 0x02 screen clear + GP0 0xE2 hardware texture-window repeat', action: { type: 'circuit_gpu_combo', bends: [{ fx: 'no_clear', strength: 96, speed: 0, spread: 100 }, { fx: 'tex_window', strength: 68, speed: 24, spread: 100 }] } },
      { id: 'gen_ram_tex', name: 'RAM Texture Storm', desc: 'Streams raw scrolling PS1 memory bytes directly into active VRAM texture pages', action: { type: 'ram_feed', target: 'textures', scrollSpeed: 4096, noise: 30 } },
      { id: 'gen_wireframe', name: 'GP0 Vector Wireframe', desc: 'Rewrites solid 3D polygons into raw PS1 GP0 0x58 vector wireframes', action: { type: 'circuit_gpu', fx: 'wireframe', strength: 88, speed: 26, spread: 100 } },
    ],
  },
};

// The host picks the seed at execution time. Profiles describe the operation,
// never a predetermined address or a sound supplied by the studio.
const variations = [
  ['texture_roll','splice','Texture splice','Transplant blocks across a live texture page. Each roll chooses the page, sources and cuts.'],
  ['texture_roll','stride','Row slip','Change the row length in bands of a texture page. Edges shear, drift or repeat.'],
  ['texture_roll','planes','Bitplane swap','Replace selected bits with data from other tiles. The original shapes bleed through.'],
  ['spu_glitch','splice','Sample splice','Cut grains from other instruments and sounds into each sample. Trigger a sound to hear it.'],
  ['spu_glitch','repeat','Buffer repeat','Loop different fragments inside each sample. Short loops turn hits into pitched buzzes.'],
  ['spu_glitch','reverse','Reverse grains','Reorder fragments and flip their encoded waveform deltas. Listen for fractured attacks.'],
  ['spu_glitch','texture','Texture bleed','Replace sample data with bytes from video memory. Moving the camera can change the sound.'],
].map(([type,mode,name,desc], i) => ({
  id:type+'_'+mode, name, desc, preview:i < 3 ? 15+i : i-3, action:{type,mode,variable:true},
}));

for (const profile of Object.values(PROFILES)) {
  if (profile === PROFILES.synth) continue;
  if (profile !== PROFILES.scene3d) profile.presets = [...(profile.presets || []), ...variations];
  if (profile !== PROFILES.gt2) profile.presets = [...profile.presets, ...studioVideoPresets('alpine')];
}

function resolveProfile({ synthActive, scene3dActive, discSerial }) {
  if (synthActive) return PROFILES.synth;
  if (scene3dActive) return PROFILES.scene3d;
  const serial = canonicalSerial(discSerial);
  const profile = Object.values(PROFILES).find(p => p.serials.includes(serial)) || PROFILES.generic;
  // Other editions can still use the original controls and shared rolls.
  const presets = profile.presets.filter(p => (!p.discSerial || p.discSerial === serial) &&
    (!p.game || profile.researchSerials.includes(serial)));
  return presets.length === profile.presets.length ? profile : { ...profile, presets };
}

// Only use registry titles. The local game key and title can come from a filename.
function profileResearch(profileId, discSerial) {
  const profile = PROFILES[profileId];
  if (profile === PROFILES.scene3d || profile === PROFILES.synth) {
    return { serial: '', title: profile.name, coverage: 'builtin' };
  }
  const serial = canonicalSerial(discSerial);
  if (!serial) return { serial: '', title: '', coverage: 'unknown' };
  if (!profile?.serials?.includes(serial)) return { serial, title: '', coverage: 'generic' };
  const coverage = profile.researchSerials.includes(serial) ? 'mapped' : 'recognized';
  return { serial, title: profile.name, coverage };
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

  for (const target of profile.manualVramTargets || []) {
    targets.push({ ...target, rect: { ...target.rect } });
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
  profileResearch,
  buildDynamicVramTargets,
};
