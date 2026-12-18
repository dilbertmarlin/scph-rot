'use strict';

const GpuEffects = (() => {
  const GPU_FX_DESCS = {
    tpage_hijack: 'TPage VRAM Hijack: Rewires live PS1 GP0 TPAGE page pointers & 4/8/15-bit color depths so 3D surfaces pull live screen mirrors, HUD sheets & raw VRAM bitmaps!',
    clut_rot: 'CLUT Memory Rot: XORs & offsets polygon CLUT addresses into raw VRAM rows — authentic broken-BIOS dark/phosphor/inverted palette decay (zero generic rainbow).',
    uv_barcode: 'UV Barcode Tear: Collapses, swaps & bit-crushes polygon UV coordinates in-place into stretched affine pixel barcodes & torn texture sheets.',
    poly_bitcrush: 'Poly Bit-Crush & Spikes: Drops integer screen-coordinate bit-planes & shoots classic PS1 stray razor triangle shards across the viewport.',
    subtractive_ghost: 'Subtractive Dark-Matter: Forces PS1 GP0 semi-transparency + abr=2 subtractive blending (Back - Front) for inverted dark-matter shadows & X-ray walls.',
    sky_void_drop: 'Sky Void Drop: Neutralizes untextured sky/backdrop polygons into GP0 NOP so No-Clear burns infinite PS1 out-of-bounds trails into the sky.',
    wireframe: 'Hardware Wireframe: Rewrites live solid 3D triangles & quads into genuine PS1 GP0 0x48/0x58 vector wireframe polylines right inside PCSX-Redux!',
    point_cloud: 'Hardware Point Cloud: Converts 3D polygon vertices into real PS1 GP0 0x60/0x68 hardware dots & holographic voxel points inside PCSX-Redux!',
    z_reverse: 'Inside-Out 3D: Physically reverses the PS1 DMA2 Ordering Table linked list so distant cave rooms draw IN FRONT of Lara & foreground walls!',
    z_scramble: 'Z-Scramble Cubism: Shuffles real PS1 polygon Z-order pointers into impossible overlapping M.C. Escher depth collages!',
    no_clear: 'Hall of Mirrors: Patches real PS1 DRAWENV.isbg=0 & drops GP0 0x02 clears inside PCSX-Redux so 3D scenes paint real hardware trails!',
    xray_glass: 'X-Ray Glass: Forces the PlayStation hardware semi-transparency bit on every 3D polygon for glowing translucent worlds.',
    mirror_world: 'Screen Mirror Tex: Redirects every 3D polygon Texture Page straight onto the live PS1 framebuffer — recursive mirrors!',
    lowpoly_flat: 'Flat Low-Poly: Collapses per-polygon UVs to a single texel for crisp, bold untextured brutalist low-poly shading.',
    vortex: 'Vortex Swirl: Twists live screen-space polygons around viewport center like a spinning whirlpool.',
    hsync_poly: 'H-Sync Wave: Horizontally wave-shears real PS1 polygon vertices directly in the GPU display list inside PCSX-Redux!',
    gravity_melt: 'Gravity Melt: Drips 3D vertices downward in organic flowing sine curtains like wet wax.',
    shatter: 'Polygon Shatter: Detaches and explodes triangles & quads outward into floating crystalline shards!',
    cubist_snap: 'Cubist Snap: Quantizes every polygon vertex onto a coarse spatial grid for chunky Picasso-style 3D.',
    kaleidoscope: 'Kaleidoscope: Mirrors & folds all 3D polygon geometry symmetrically across center axes.',
    liquid_uv: 'Liquid UVs: Flows texture coordinates continuously across 3D walls & characters like liquid oil.',
    gouraud_acid: 'Gouraud Acid: Rewrites PS1 per-vertex RGB lighting into flowing psychedelic rainbow plasma.',
    spike_extrude: 'Geo Spikes: Stretches polygon shards into dramatic geometric starburst spikes across the screen.',
    tpage_roulette: 'TPage Roulette: Scrambles polygon Texture Page & CLUT palette pointers across all 1 MB of VRAM.',
    void_sky: 'Acid Void Sky: Cycles the real PS1 DRAWENV GP0 0x02 hardware background clear color directly inside PCSX-Redux!',
    tex_window: 'Tex Window Tile: Modulates the real PS1 GP0 0xE2 Hardware Texture Window register to tile & scroll every 3D texture in hardware!',
  };

  const geometry = ['gt2_car', 'gt2_wheels', 'gt2_road', 'gt2_scenery', 'gt2_camera', 'gt2_lens'];
  // Keep the original IDs for saved racks, automation and the Lua bridge.
  const video = ['gt2_fault', 'gt2_fold', 'gt2_slip', 'gt2_mosh', 'gt2_chrome'];
  const all = Object.freeze([
    ...Object.entries(GPU_FX_DESCS).map(([id, description]) =>
      ({ id, description, family: 'ordinary', profile: null, editableSpread: true })),
    ...geometry.map(id => ({ id, family: 'geometry', profile: 'gt2', editableSpread: false })),
    ...video.map(id => ({ id, family: 'video', profile: null, editableSpread: true })),
  ].map(Object.freeze));
  const byId = new Map(all.map(effect => [effect.id, effect]));
  const lookup = fx => byId.get(fx);

  function presetGroup(action) {
    if (action.variable) return action.type === 'spu_glitch' ? 'sound' : 'corrupt';
    if (action.type === 'ape_texture' || action.type === 'ape_glitch') return 'targets';
    if (action.type === 'gt2_texture') return 'vram';
    return lookup(action.fx || action.bends?.[0]?.fx)?.family || 'ordinary';
  }

  return { all, lookup, presetGroup };
})();

if (typeof module !== 'undefined') module.exports = GpuEffects;
