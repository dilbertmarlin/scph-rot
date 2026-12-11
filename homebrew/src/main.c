/*
 * SCPH-ROT - Native PlayStation 1 3D Test Scene (60 FPS)
 * Runs on real emulated PS1 MIPS R3000A CPU + GTE + GPU inside PCSX-Redux.
 *
 * Scene:
 *   - 16x16 subdivided 3D flat ground plane with photographic meadow grass
 *   - 3D cottage house (subdivided walls with windows/door, gables, pitched shingled roof)
 *   - 8 photographic 3D pine trees (3D bark trunks + crossed transparent canopies)
 *   - Rugged 3D multi-peak alpine mountain range in the background
 *   - Smooth daylight sky gradient backdrop
 *
 * Live PC Integration:
 *   - Shared Control Block at 0x801E0000 (magic "PXD3") for 60 FPS camera + FX
 *   - Exposed Live 3D Vertex Buffer (live_verts[]) for crash-proof 3D shape warping
 *   - Dedicated 15-bit VRAM texture slots:
 *       Ground:   (320, 0) 128x128
 *       House:    (448, 0) 128x128
 *       Trees:    (576, 0) 128x128
 *       Mountain: (704, 0) 256x128
 */

#include <stdint.h>
#include <string.h>
#include <psxetc.h>
#include <psxgpu.h>
#include <psxgte.h>
#include <inline_c.h>

#include "textures_data.h"

#define SCREEN_W 320
#define SCREEN_H 240
#define OT_LEN   2048
#define PACKET_BYTES 131072

#define CTRL_ADDR      0x801E0000
#define SCENE3D_MAGIC  0x33445850u /* "PXD3" */

#define MAX_VERTS 2200
#define MAX_FACES 1200

typedef struct {
    volatile uint32_t signature;
    volatile int32_t mode, speed, warp, symmetry, hue, trails, response;
    volatile int32_t bass, mid, high, beat;
    volatile uint32_t audioTick;
    volatile int32_t tear, drop, crush, slip, splice, echo;
    volatile int32_t routes[8];
} SynthControl;

typedef struct {
    volatile uint32_t magic;
    volatile int32_t  camX;
    volatile int32_t  camY;
    volatile int32_t  camZ;
    volatile int32_t  camYaw;
    volatile int32_t  camPitch;
    volatile int32_t  autoOrbit;
    volatile int32_t  vertJitter;
    volatile int32_t  uvWarp;
    volatile int32_t  colorTint;
    volatile int32_t  resetGeom;
    volatile int32_t  meshAddr;
    volatile int32_t  meshBytes;
    SynthControl synth;
} SceneControlBlock;

_Static_assert(offsetof(SceneControlBlock, synth) == 13 * 4, "Lua synth signature offset");
_Static_assert(offsetof(SceneControlBlock, synth.audioTick) == 25 * 4, "Lua synth audio tick offset");
_Static_assert(offsetof(SceneControlBlock, synth.tear) == 26 * 4, "Lua synth effects offset");
_Static_assert(offsetof(SceneControlBlock, synth.routes) == 32 * 4, "Lua synth routes offset");

typedef struct {
    uint16_t v0, v1, v2, v3;
    uint8_t  u0, v_0, u1, v_1, u2, v_2, u3, v_3;
    uint16_t tpage;
    int8_t   zBias;
    uint8_t  isTri;
    uint8_t  cullBack;
    uint8_t  r, g, b;
} Face;

static DISPENV disp[2];
static DRAWENV draw[2];
static uint32_t ot[2][OT_LEN];
static uint8_t  pktBuf[2][PACKET_BYTES] __attribute__((aligned(4)));
static int      db = 0;

#include "synth.h"

static SVECTOR  live_verts[MAX_VERTS] __attribute__((aligned(16)));
static SVECTOR  pristine_verts[MAX_VERTS] __attribute__((aligned(16)));
static Face     faces[MAX_FACES];
static int      num_verts = 0;
static int      num_faces = 0;

static uint16_t tp_ground;
static uint16_t tp_house;
static uint16_t tp_trees;
static uint16_t tp_mountain;

static uint32_t rng_state = 0x9E3779B9u;
static inline int fast_rand_signed(int range) {
    if (range <= 0) return 0;
    uint32_t x = rng_state;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    rng_state = x;
    return (int)(x % (uint32_t)(range * 2 + 1)) - range;
}

static int add_vert(int16_t x, int16_t y, int16_t z) {
    if (num_verts >= MAX_VERTS) return num_verts - 1;
    int idx = num_verts++;
    pristine_verts[idx].vx = x;
    pristine_verts[idx].vy = y;
    pristine_verts[idx].vz = z;
    pristine_verts[idx].pad = 0;
    live_verts[idx] = pristine_verts[idx];
    return idx;
}

static void add_quad(
    int v0, int v1, int v2, int v3,
    uint8_t u0, uint8_t uv0, uint8_t u1, uint8_t uv1,
    uint8_t u2, uint8_t uv2, uint8_t u3, uint8_t uv3,
    uint16_t tpage, int8_t zBias, uint8_t cullBack, uint8_t r, uint8_t g, uint8_t b
) {
    if (num_faces >= MAX_FACES) return;
    Face *f = &faces[num_faces++];
    f->v0 = (uint16_t)v0; f->v1 = (uint16_t)v1;
    f->v2 = (uint16_t)v2; f->v3 = (uint16_t)v3;
    f->u0 = u0; f->v_0 = uv0; f->u1 = u1; f->v_1 = uv1;
    f->u2 = u2; f->v_2 = uv2; f->u3 = u3; f->v_3 = uv3;
    f->tpage = tpage;
    f->zBias = zBias;
    f->isTri = 0;
    f->cullBack = cullBack;
    f->r = r; f->g = g; f->b = b;
}

static void add_tri(
    int v0, int v1, int v2,
    uint8_t u0, uint8_t uv0, uint8_t u1, uint8_t uv1, uint8_t u2, uint8_t uv2,
    uint16_t tpage, int8_t zBias, uint8_t cullBack, uint8_t r, uint8_t g, uint8_t b
) {
    if (num_faces >= MAX_FACES) return;
    Face *f = &faces[num_faces++];
    f->v0 = (uint16_t)v0; f->v1 = (uint16_t)v1; f->v2 = (uint16_t)v2; f->v3 = (uint16_t)v2;
    f->u0 = u0; f->v_0 = uv0; f->u1 = u1; f->v_1 = uv1;
    f->u2 = u2; f->v_2 = uv2; f->u3 = u2; f->v_3 = uv2;
    f->tpage = tpage;
    f->zBias = zBias;
    f->isTri = 1;
    f->cullBack = cullBack;
    f->r = r; f->g = g; f->b = b;
}

// Subdivide a quad into a 2x2 grid for super-crisp PS1 affine texture perspective!
static void add_subdiv_quad(
    SVECTOR pTL, SVECTOR pTR, SVECTOR pBL, SVECTOR pBR,
    uint8_t uL, uint8_t uR, uint8_t vT, uint8_t vB,
    uint16_t tpage, int8_t zBias, uint8_t cullBack, uint8_t r, uint8_t g, uint8_t b
) {
    int gIdx[3][3];
    for (int iy = 0; iy <= 2; iy++) {
        for (int ix = 0; ix <= 2; ix++) {
            int topX = pTL.vx + ((pTR.vx - pTL.vx) * ix) / 2;
            int topY = pTL.vy + ((pTR.vy - pTL.vy) * ix) / 2;
            int topZ = pTL.vz + ((pTR.vz - pTL.vz) * ix) / 2;
            int botX = pBL.vx + ((pBR.vx - pBL.vx) * ix) / 2;
            int botY = pBL.vy + ((pBR.vy - pBL.vy) * ix) / 2;
            int botZ = pBL.vz + ((pBR.vz - pBL.vz) * ix) / 2;
            int16_t vx = (int16_t)(topX + ((botX - topX) * iy) / 2);
            int16_t vy = (int16_t)(topY + ((botY - topY) * iy) / 2);
            int16_t vz = (int16_t)(topZ + ((botZ - topZ) * iy) / 2);
            gIdx[iy][ix] = add_vert(vx, vy, vz);
        }
    }
    for (int iy = 0; iy < 2; iy++) {
        uint8_t va = (uint8_t)(vT + ((vB - vT) * iy) / 2);
        uint8_t vb = (uint8_t)(vT + ((vB - vT) * (iy + 1)) / 2);
        for (int ix = 0; ix < 2; ix++) {
            uint8_t ua = (uint8_t)(uL + ((uR - uL) * ix) / 2);
            uint8_t ub = (uint8_t)(uL + ((uR - uL) * (ix + 1)) / 2);
            add_quad(
                gIdx[iy][ix], gIdx[iy][ix + 1], gIdx[iy + 1][ix], gIdx[iy + 1][ix + 1],
                ua, va,  ub, va,  ua, vb,  ub, vb,
                tpage, zBias, cullBack, r, g, b
            );
        }
    }
}

static void build_ground_plane(void) {
    // 16x16 subdivided flat meadow ground plane (Y = 0) with positive zBias so grass always sits cleanly beneath the house & trees
    const int NX = 16, NZ = 16;
    const int X0 = -2600, X1 = 2600;
    const int Z0 = -1000, Z1 = 3800;
    int grid[17][17];

    for (int iz = 0; iz <= NZ; iz++) {
        int16_t z = (int16_t)(Z0 + ((Z1 - Z0) * iz) / NZ);
        for (int ix = 0; ix <= NX; ix++) {
            int16_t x = (int16_t)(X0 + ((X1 - X0) * ix) / NX);
            grid[iz][ix] = add_vert(x, 0, z);
        }
    }

    for (int iz = 0; iz < NZ; iz++) {
        for (int ix = 0; ix < NX; ix++) {
            uint8_t shade = (uint8_t)(128 - (iz * 2));
            add_quad(
                grid[iz + 1][ix],
                grid[iz + 1][ix + 1],
                grid[iz][ix],
                grid[iz][ix + 1],
                0, 0,  127, 0,  0, 127,  127, 127,
                tp_ground, 24, 0, shade, shade, shade
            );
        }
    }
}

static void build_house(int16_t cx, int16_t cz) {
    const int16_t hw = 240;
    const int16_t hd = 190;
    const int16_t wh = -230;
    const int16_t rh = -375;
    const int16_t ov = 28;

    SVECTOR flb = { cx - hw, 0,  cz - hd, 0 };
    SVECTOR frb = { cx + hw, 0,  cz - hd, 0 };
    SVECTOR flt = { cx - hw, wh, cz - hd, 0 };
    SVECTOR frt = { cx + hw, wh, cz - hd, 0 };

    SVECTOR blb = { cx - hw, 0,  cz + hd, 0 };
    SVECTOR brb = { cx + hw, 0,  cz + hd, 0 };
    SVECTOR blt = { cx - hw, wh, cz + hd, 0 };
    SVECTOR brt = { cx + hw, wh, cz + hd, 0 };

    // 4 subdivided walls (with backface culling = 1 so back walls never bleed through!)
    // Front wall (door + 2 windows)
    add_subdiv_quad(flt, frt, flb, frb,   0, 127,  0, 62,  tp_house, 0, 1, 134, 132, 128);
    // Back wall
    add_subdiv_quad(brt, blt, brb, blb,   0, 127,  0, 62,  tp_house, 0, 1, 108, 108, 112);
    // Left wall (window + plaster)
    add_subdiv_quad(blt, flt, blb, flb,   0,  46,  0, 62,  tp_house, 0, 1, 118, 118, 118);
    // Right wall (window + plaster)
    add_subdiv_quad(frt, brt, frb, brb,  81, 127,  0, 62,  tp_house, 0, 1, 124, 122, 120);

    // Front & Back gable triangles (spotless cream plaster above windows, sitting cleanly under roof)
    int v_flt = add_vert(cx - hw, wh, cz - hd);
    int v_frt = add_vert(cx + hw, wh, cz - hd);
    int v_fpk = add_vert(cx,      rh, cz - hd);
    add_tri(v_fpk, v_frt, v_flt,  22, 4,  30, 8,  14, 8,  tp_house, 2, 1, 134, 132, 128);

    int v_blt = add_vert(cx - hw, wh, cz + hd);
    int v_brt = add_vert(cx + hw, wh, cz + hd);
    int v_bpk = add_vert(cx,      rh, cz + hd);
    add_tri(v_bpk, v_blt, v_brt,  22, 4,  30, 8,  14, 8,  tp_house, 2, 1, 108, 108, 112);

    // Pitched shingled roof slopes (aligned cleanly with gables, zero overhang clipping)
    SVECTOR rfl = { cx - hw - ov, wh + 10, cz - hd - 10, 0 };
    SVECTOR rbl = { cx - hw - ov, wh + 10, cz + hd + 10, 0 };
    SVECTOR rfr = { cx + hw + ov, wh + 10, cz - hd - 10, 0 };
    SVECTOR rbr = { cx + hw + ov, wh + 10, cz + hd + 10, 0 };
    SVECTOR rfp = { cx,           rh - 4,  cz - hd - 10, 0 };
    SVECTOR rbp = { cx,           rh - 4,  cz + hd + 10, 0 };

    // Left roof slope
    add_subdiv_quad(rbp, rfp, rbl, rfl,   0, 127, 68, 127,  tp_house, -6, 0, 126, 122, 120);
    // Right roof slope
    add_subdiv_quad(rfp, rbp, rfr, rbr,   0, 127, 68, 127,  tp_house, -6, 0, 140, 134, 130);
}

static void build_tree(int16_t cx, int16_t cz, int16_t scale) {
    int16_t tw = (int16_t)((18 * scale) / 100);
    int16_t twTop = (int16_t)((10 * scale) / 100);
    int16_t th = (int16_t)((-145 * scale) / 100);

    int b0 = add_vert(cx - tw, 0,  cz - tw);
    int b1 = add_vert(cx + tw, 0,  cz - tw);
    int b2 = add_vert(cx + tw, 0,  cz + tw);
    int b3 = add_vert(cx - tw, 0,  cz + tw);
    int t0 = add_vert(cx - twTop, th, cz - twTop);
    int t1 = add_vert(cx + twTop, th, cz - twTop);
    int t2 = add_vert(cx + twTop, th, cz + twTop);
    int t3 = add_vert(cx - twTop, th, cz + twTop);

    add_quad(t0, t1, b0, b1,  0, 97,  64, 97,  0, 127,  64, 127,  tp_trees, 0, 1, 122, 118, 114);
    add_quad(t1, t2, b1, b2, 64, 97, 127, 97, 64, 127, 127, 127,  tp_trees, 0, 1, 116, 112, 108);
    add_quad(t2, t3, b2, b3,  0, 97,  64, 97,  0, 127,  64, 127,  tp_trees, 0, 1, 104, 100,  98);
    add_quad(t3, t0, b3, b0, 64, 97, 127, 97, 64, 127, 127, 127,  tp_trees, 0, 1, 112, 108, 104);

    // Crossed photographic pine foliage quads (double-sided, black transparent keying)
    int16_t cw = (int16_t)((155 * scale) / 100);
    int16_t cyBot = (int16_t)((-85 * scale) / 100);
    int16_t cyTop = (int16_t)((-390 * scale) / 100);

    int aTL = add_vert(cx - cw, cyTop, cz);
    int aTR = add_vert(cx + cw, cyTop, cz);
    int aBL = add_vert(cx - cw, cyBot, cz);
    int aBR = add_vert(cx + cw, cyBot, cz);
    add_quad(aTL, aTR, aBL, aBR,  0, 0,  127, 0,  0, 94,  127, 94,  tp_trees, -4, 0, 128, 130, 126);

    int bTL = add_vert(cx, cyTop, cz - cw);
    int bTR = add_vert(cx, cyTop, cz + cw);
    int bBL = add_vert(cx, cyBot, cz - cw);
    int bBR = add_vert(cx, cyBot, cz + cw);
    add_quad(bTL, bTR, bBL, bBR,  0, 0,  127, 0,  0, 94,  127, 94,  tp_trees, -4, 0, 122, 126, 120);
}

static void build_mountain_range(void) {
    const int16_t xs[7] = { -2500, -1680, -860, 0, 880, 1700, 2500 };
    const int16_t zs[4] = { 2150, 2650, 3150, 3750 };
    const int16_t ys[4][7] = {
        {    0,    0,    0,     0,    0,    0,    0 },
        { -170, -490, -350,  -640, -420, -540, -190 },
        { -350, -980, -690, -1420, -880, -1060, -390 },
        {    0,    0,    0,     0,    0,    0,    0 },
    };

    int m[4][7];
    for (int r = 0; r < 4; r++) {
        for (int c = 0; c < 7; c++) {
            m[r][c] = add_vert(xs[c], ys[r][c], zs[r]);
        }
    }

    for (int c = 0; c < 6; c++) {
        uint8_t uL = (uint8_t)((c * 255) / 6);
        uint8_t uR = (uint8_t)(((c + 1) * 255) / 6);
        add_quad(
            m[1][c], m[1][c + 1], m[0][c], m[0][c + 1],
            uL, 64,  uR, 64,  uL, 127,  uR, 127,
            tp_mountain, 0, 0, 124, 126, 130
        );
        add_quad(
            m[2][c], m[2][c + 1], m[1][c], m[1][c + 1],
            uL, 0,   uR, 0,   uL, 64,   uR, 64,
            tp_mountain, 0, 0, 134, 136, 140
        );
        add_quad(
            m[2][c + 1], m[2][c], m[3][c + 1], m[3][c],
            uR, 0,   uL, 0,   uR, 127,  uL, 127,
            tp_mountain, 0, 0, 102, 106, 114
        );
    }
}

static void upload_textures(void) {
    RECT r;
    setRECT(&r, 320, 0, 128, 128);
    LoadImage(&r, (const uint32_t *)tex_ground_data);
    DrawSync(0);

    setRECT(&r, 448, 0, 128, 128);
    LoadImage(&r, (const uint32_t *)tex_house_data);
    DrawSync(0);

    setRECT(&r, 576, 0, 128, 128);
    LoadImage(&r, (const uint32_t *)tex_trees_data);
    DrawSync(0);

    setRECT(&r, 704, 0, 256, 128);
    LoadImage(&r, (const uint32_t *)tex_mountain_data);
    DrawSync(0);

    tp_ground   = getTPage(2, 0, 320, 0);
    tp_house    = getTPage(2, 0, 448, 0);
    tp_trees    = getTPage(2, 0, 576, 0);
    tp_mountain = getTPage(2, 0, 704, 0);
}

static void build_scene(void) {
    num_verts = 0;
    num_faces = 0;

    build_ground_plane();
    build_house(0, 920);

    build_tree(-480,  780, 105);
    build_tree(-640, 1080, 122);
    build_tree(-350, 1340,  94);
    build_tree( 460,  760, 110);
    build_tree( 620, 1060, 128);
    build_tree( 370, 1380,  96);
    build_tree(-880, 1520, 135);
    build_tree( 860, 1480, 130);

    build_mountain_range();
}

static inline int clip_screen_ok(int16_t x, int16_t y) {
    return (x > -520 && x < (SCREEN_W + 520) && y > -440 && y < (SCREEN_H + 440));
}

static void present(void) {
    DrawSync(0);
    VSync(0);
    PutDispEnv(&disp[db]);
    PutDrawEnv(&draw[db]);
    DrawOTag(&ot[db][OT_LEN - 1]);
    db ^= 1;
}

int main(void) {
    ResetGraph(0);

    SetDefDispEnv(&disp[0], 0, 0,        SCREEN_W, SCREEN_H);
    SetDefDispEnv(&disp[1], 0, SCREEN_H, SCREEN_W, SCREEN_H);
    SetDefDrawEnv(&draw[0], 0, SCREEN_H, SCREEN_W, SCREEN_H);
    SetDefDrawEnv(&draw[1], 0, 0,        SCREEN_W, SCREEN_H);

    draw[0].isbg = 1; setRGB0(&draw[0], 64, 128, 214);
    draw[1].isbg = 1; setRGB0(&draw[1], 64, 128, 214);
    draw[0].dtd  = 1;
    draw[1].dtd  = 1;

    InitGeom();
    gte_SetGeomOffset(SCREEN_W / 2, SCREEN_H / 2);
    gte_SetGeomScreen(220);

    upload_textures();
    build_scene();

    SceneControlBlock *ctrl = (SceneControlBlock *)CTRL_ADDR;
    ctrl->magic      = 0;
    ctrl->camX       = 0;
    ctrl->camY       = -235;
    ctrl->camZ       = -180;
    ctrl->camYaw     = 0;
    ctrl->camPitch   = 72;
    ctrl->autoOrbit  = 0; // Start completely still and calm!
    ctrl->vertJitter = 0;
    ctrl->uvWarp     = 0;
    ctrl->colorTint  = 0;
    ctrl->resetGeom  = 0;
    ctrl->meshAddr   = (int32_t)(((uint32_t)live_verts) & 0x1FFFFFu);
    ctrl->meshBytes  = (int32_t)(num_verts * (int)sizeof(SVECTOR));
    synth_init(&ctrl->synth);
    ctrl->magic      = SCENE3D_MAGIC;

    SetDispMask(1);

    int frame = 0;

    while (1) {
        frame++;

        if (ctrl->resetGeom) {
            memcpy(live_verts, pristine_verts, (size_t)num_verts * sizeof(SVECTOR));
            upload_textures();
            ctrl->resetGeom = 0;
        }

        ClearOTagR(ot[db], OT_LEN);
        if (synth_draw(&ctrl->synth)) {
            setRGB0(&draw[db], 0, 0, 0);
            present();
            continue;
        }
        setRGB0(&draw[db], 64, 128, 214);

        int32_t cx, cy, cz, yaw, pitch;
        if (ctrl->autoOrbit) {
            // Very slow, calm horizontal showcase pan (no bobbing or zooming)
            int ang = (frame) & 4095;
            cx = (csin(ang) * 320) >> 12;
            cy = -235;
            cz = -180;
            yaw = -((csin(ang) * 180) >> 12);
            pitch = 72;
            ctrl->camX = cx;
            ctrl->camY = cy;
            ctrl->camZ = cz;
            ctrl->camYaw = yaw;
            ctrl->camPitch = pitch;
        } else {
            cx = ctrl->camX;
            cy = ctrl->camY;
            cz = ctrl->camZ;
            yaw = ctrl->camYaw;
            pitch = ctrl->camPitch;
        }

        MATRIX mYaw = {0}, mPitch = {0}, viewMat = {0};
        SVECTOR rYaw   = { 0, (int16_t)(-yaw), 0, 0 };
        SVECTOR rPitch = { (int16_t)(-pitch), 0, 0, 0 };
        RotMatrix(&rYaw, &mYaw);
        RotMatrix(&rPitch, &mPitch);
        CompMatrixLV(&mPitch, &mYaw, &viewMat);

        VECTOR negCam = { -cx, -cy, -cz };
        VECTOR transVec;
        ApplyMatrixLV(&viewMat, &negCam, &transVec);
        TransMatrix(&viewMat, &transVec);

        gte_SetRotMatrix(&viewMat);
        gte_SetTransMatrix(&viewMat);

        uint8_t *nextpri = pktBuf[db];
        uint8_t *priLimit = pktBuf[db] + PACKET_BYTES - 128;

        int32_t jitter = ctrl->vertJitter;
        int32_t uvWarp = ctrl->uvWarp;
        int32_t tint   = ctrl->colorTint;

        // Sky gradient backdrop
        {
            POLY_G4 *sky = (POLY_G4 *)nextpri;
            setPolyG4(sky);
            setXY4(sky, 0, 0, SCREEN_W, 0, 0, SCREEN_H, SCREEN_W, SCREEN_H);
            if (tint > 0) {
                uint8_t tr = (uint8_t)((110 + ((frame * 3 + tint * 2) & 127)) & 255);
                uint8_t tg = (uint8_t)((40 + ((frame * 5 + tint) & 127)) & 255);
                uint8_t tb = (uint8_t)((180 + ((frame * 2) & 63)) & 255);
                setRGB0(sky, tr, tg, tb);
                setRGB1(sky, tb, tr, tg);
                setRGB2(sky, 220, 140, 230);
                setRGB3(sky, 160, 220, 240);
            } else {
                setRGB0(sky,  58, 122, 212);
                setRGB1(sky,  58, 122, 212);
                setRGB2(sky, 198, 224, 248);
                setRGB3(sky, 198, 224, 248);
            }
            addPrim(&ot[db][OT_LEN - 1], sky);
            nextpri += sizeof(POLY_G4);
        }

        uint8_t uvOff = (uvWarp > 0) ? (uint8_t)((frame * ((uvWarp >> 3) + 1)) & 127) : 0;

        for (int i = 0; i < num_faces; i++) {
            if (nextpri >= priLimit) break;
            const Face *f = &faces[i];

            SVECTOR v0 = live_verts[f->v0];
            SVECTOR v1 = live_verts[f->v1];
            SVECTOR v2 = live_verts[f->v2];

            if (jitter > 0) {
                v0.vx += (int16_t)fast_rand_signed(jitter); v0.vy += (int16_t)fast_rand_signed(jitter);
                v1.vx += (int16_t)fast_rand_signed(jitter); v1.vy += (int16_t)fast_rand_signed(jitter);
                v2.vx += (int16_t)fast_rand_signed(jitter); v2.vy += (int16_t)fast_rand_signed(jitter);
            }

            if (f->isTri) {
                gte_ldv3(&v0, &v1, &v2);
                gte_rtpt();

                if (f->cullBack) {
                    int32_t opz = 0;
                    gte_nclip();
                    gte_stopz(&opz);
                    if (opz <= 0) continue;
                }

                int32_t sz0, sz1, sz2;
                gte_stsz3(&sz0, &sz1, &sz2);
                if (sz0 < 16 || sz1 < 16 || sz2 < 16) continue;

                int zSlot = ((sz0 + sz1 + sz2) / 12) + f->zBias;
                if (zSlot <= 2) zSlot = 2;
                if (zSlot >= OT_LEN - 2) continue;

                int32_t p0, p1, p2;
                gte_stsxy3(&p0, &p1, &p2);
                int16_t x0 = (int16_t)(p0 & 0xFFFF), y0 = (int16_t)(p0 >> 16);
                int16_t x1 = (int16_t)(p1 & 0xFFFF), y1 = (int16_t)(p1 >> 16);
                int16_t x2 = (int16_t)(p2 & 0xFFFF), y2 = (int16_t)(p2 >> 16);
                if (!clip_screen_ok(x0, y0) || !clip_screen_ok(x1, y1) || !clip_screen_ok(x2, y2)) continue;

                POLY_FT3 *pol = (POLY_FT3 *)nextpri;
                setPolyFT3(pol);
                setXY3(pol, x0, y0, x1, y1, x2, y2);
                setUV3(pol,
                    (uint8_t)(f->u0 + uvOff), f->v_0,
                    (uint8_t)(f->u1 + uvOff), f->v_1,
                    (uint8_t)(f->u2 + uvOff), f->v_2);
                pol->tpage = f->tpage;
                if (tint > 0) setRGB0(pol, (uint8_t)(f->r ^ tint), (uint8_t)(f->g + (tint >> 1)), (uint8_t)(f->b ^ (tint >> 1)));
                else setRGB0(pol, f->r, f->g, f->b);
                addPrim(&ot[db][zSlot], pol);
                nextpri += sizeof(POLY_FT3);
            } else {
                SVECTOR v3 = live_verts[f->v3];
                if (jitter > 0) {
                    v3.vx += (int16_t)fast_rand_signed(jitter); v3.vy += (int16_t)fast_rand_signed(jitter);
                }

                gte_ldv3(&v0, &v1, &v2);
                gte_rtpt();

                if (f->cullBack) {
                    int32_t opz = 0;
                    gte_nclip();
                    gte_stopz(&opz);
                    if (opz <= 0) continue;
                }

                int32_t p0, p1, p2, p3;
                gte_stsxy3(&p0, &p1, &p2);

                int32_t sz0, sz1, sz2, sz3;
                gte_stsz3(&sz0, &sz1, &sz2);

                gte_ldv0(&v3);
                gte_rtps();
                gte_stsxy(&p3);
                gte_stsz(&sz3);

                if (sz0 < 16 || sz1 < 16 || sz2 < 16 || sz3 < 16) continue;

                int zSlot = ((sz0 + sz1 + sz2 + sz3) >> 4) + f->zBias;
                if (zSlot <= 2) zSlot = 2;
                if (zSlot >= OT_LEN - 2) continue;

                int16_t x0 = (int16_t)(p0 & 0xFFFF), y0 = (int16_t)(p0 >> 16);
                int16_t x1 = (int16_t)(p1 & 0xFFFF), y1 = (int16_t)(p1 >> 16);
                int16_t x2 = (int16_t)(p2 & 0xFFFF), y2 = (int16_t)(p2 >> 16);
                int16_t x3 = (int16_t)(p3 & 0xFFFF), y3 = (int16_t)(p3 >> 16);
                if (!clip_screen_ok(x0, y0) || !clip_screen_ok(x1, y1) ||
                    !clip_screen_ok(x2, y2) || !clip_screen_ok(x3, y3)) continue;

                POLY_FT4 *pol = (POLY_FT4 *)nextpri;
                setPolyFT4(pol);
                setXY4(pol, x0, y0, x1, y1, x2, y2, x3, y3);
                setUV4(pol,
                    (uint8_t)(f->u0 + uvOff), f->v_0,
                    (uint8_t)(f->u1 + uvOff), f->v_1,
                    (uint8_t)(f->u2 + uvOff), f->v_2,
                    (uint8_t)(f->u3 + uvOff), f->v_3);
                pol->tpage = f->tpage;
                if (tint > 0) setRGB0(pol, (uint8_t)(f->r ^ tint), (uint8_t)(f->g + (tint >> 1)), (uint8_t)(f->b ^ (tint >> 1)));
                else setRGB0(pol, f->r, f->g, f->b);
                addPrim(&ot[db][zSlot], pol);
                nextpri += sizeof(POLY_FT4);
            }
        }

        present();
    }

    return 0;
}
