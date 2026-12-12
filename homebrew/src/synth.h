/*
 * PS1 video synth. All motion, projection, shading and feedback live on the
 * console. The host sends controls, routing and four audio envelopes.
 */
#pragma once

typedef struct {
    int16_t x, y;
    uint32_t color;
} SynthPoint;

typedef struct {
    int t, warp, folds, hue, bass, mid, high, beat;
} SynthFrame;

static int16_t synth_sine[1024];
static uint32_t synth_clock[2], synth_tick;
static int synth_age, synth_last, synth_last_layer, synth_level[4], synth_raw[9];
static uint8_t *synth_head;
static int synth_order, synth_blend, synth_boost;
static int synth_base, synth_material, synth_gain, synth_dual;
static uint8_t *generator_limit;

static void synth_init(SynthControl *ctrl) {
    for (int i = 0; i < 1024; ++i) synth_sine[i] = csin(i * 4);
    *ctrl = (SynthControl){ .mode = 1, .speed = 50, .warp = 58, .symmetry = 10,
        .hue = 146, .trails = 65, .response = 80, .opacity = 65,
        .layerSpeed = 40, .layerHue = 110, .zoom = 50, .rotate = 50,
        .lfo1 = 23, .lfo2 = 41, .attack = 10, .release = 55, .layerWarp = 65 };
    ctrl->signature = SYNTH_MAGIC;
}

static inline int limit(int n, int lo, int hi) {
    return n < lo ? lo : n > hi ? hi : n;
}

static inline int wave(int angle, int scale) {
    return (synth_sine[(angle & 4095) >> 2] * scale) >> 12;
}

// Each packet is appended exactly once, even when its draw order is bent.
static void *synth_packet_at(int layer, unsigned bytes) {
    if (layer < 1 || layer >= OT_LEN || bytes > (unsigned)(pktBuf[db] + PACKET_BYTES - synth_head)) return NULL;
    uint8_t *p = synth_head;
    synth_head += bytes;
    uint32_t *slot = &ot[db][layer];
    addPrim(slot, p);
    return p;
}

#include "synth_fx.h"

// Hue is one unsigned byte per turn. Overdrive above 255 lifts the white point.
static uint32_t shade(int hue, int light) {
    // The PS1 averages new polygons with the attenuated feedback layer.
    // Compensate for that loss in the midtones while keeping saturated tips.
    light += (limit(255 - light, 0, limit(light, 0, 150)) * synth_boost) >> 7;
    int phase = (hue & 255) * 6;
    int value = limit(light, 0, 255);
    int low = (value >> 4) + limit((light - 255) * 2, 0, 235);
    int slope = ((value - low) * (phase & 255)) >> 8;
    int up = low + slope, down = value - slope;
    switch (phase >> 8) {
        case 0: return value | (up << 8) | (low << 16);
        case 1: return down | (value << 8) | (low << 16);
        case 2: return low | (value << 8) | (up << 16);
        case 3: return low | (down << 8) | (value << 16);
        case 4: return up | (low << 8) | (value << 16);
        default: return value | (low << 8) | (down << 16);
    }
}

static inline uint32_t ink(int hue, int light) {
    uint32_t color = shade(hue, light);
    if (fx.crush) color = (color ^ fx.bits[(hue & 255) >> 4]) & fx.palette;
    if (synth_gain == 256) return color;
    // Scale red and blue in parallel. Green gets its own multiplication.
    return ((((color & 0xff00ffu) * synth_gain) >> 8) & 0xff00ffu) |
           ((((color & 0x00ff00u) * synth_gain) >> 8) & 0x00ff00u);
}

static SynthPoint polar(int x, int y, int angle, int radius, uint32_t color) {
    return (SynthPoint){ x + wave(angle + 1024, radius), y + wave(angle, radius), color };
}

// DrawOTag consumes the ordering table from high to low. Allocate in draw
// order, leaving the final tag alone. Ribbons additionally sort by depth.
static inline void *synth_packet(unsigned bytes, SynthPoint *a) {
    int layer = synth_order--;
    if (fx.bend) layer = bend_packet(a, layer);
    if (layer < 4 || layer >= 2048 || bytes > (unsigned)(generator_limit - synth_head)) return NULL;
    return synth_packet_at(synth_base + layer, bytes);
}

// Project the source in VRAM onto the destination polygons. UVs follow
// the original vertices even when tear/splice moves a vertex. The PS1
// reads the source as RGB555 with its STP bits set for additive blending.
typedef struct {
    POLY_G4_T base;
    POLY_FT4_T sample;
    DR_TPAGE_T restore;
} SurfaceCommands;

static void face(SynthPoint a, SynthPoint b, SynthPoint c, SynthPoint d) {
    int x = a.x, y = a.y;
    unsigned bytes = synth_material ? 4 + sizeof(SurfaceCommands) : sizeof(POLY_G4);
    POLY_G4 *p = synth_packet(bytes, &a);
    if (!p) return;
    setPolyG4(p);
    setSemiTrans(p, synth_blend);
    setXY4(p, a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y);
    setColor0(p, a.color);
    setColor1(p, b.color);
    setColor2(p, c.color);
    setColor3(p, d.color);
    if (synth_material) {
        // Inline the second primitive in the same DMA packet, including
        // restoration of the average blend mode for the next polygon.
        SurfaceCommands *commands = (SurfaceCommands *)((uint32_t *)p + 1);
        POLY_FT4_T *q = &commands->sample;
        setlen(p, sizeof(SurfaceCommands)/4);
        setPolyFT4_T(q);
        setSemiTrans_T(q, 1);
        setTPage(q, 2, 1, 320, 0);
        q->clut = 0;
        setRGB0(q, synth_material, synth_material, synth_material);
        setXY4(q, a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y);
        setUV4(q, limit(x*4/5,0,255), limit(y*4/5,0,191),
            limit(b.x*4/5,0,255), limit(b.y*4/5,0,191),
            limit(c.x*4/5,0,255), limit(c.y*4/5,0,191),
            limit(d.x*4/5,0,255), limit(d.y*4/5,0,191));
        setDrawTPage_T(&commands->restore, 0, 1, 0);
    }
}

static void wire(SynthPoint a, SynthPoint b, uint32_t ca, uint32_t cb) {
    LINE_G2 *p = synth_packet(sizeof(LINE_G2), &a);
    if (!p) return;
    setLineG2(p);
    setXY2(p, a.x, a.y, b.x, b.y);
    setColor0(p, ca);
    setColor1(p, cb);
}

#include "synth_layers.h"

// A moving tube made from alternating ridges and troughs, with pulses
// travelling down its length. Only two projected rings are needed.
static void spiral(const SynthFrame *s) {
    SynthPoint points[2][32];
    int spokes = s->folds * 2, t = s->t;
    int angular = 65536 / spokes;
    for (int j = 0; j <= 17; ++j) {
        SynthPoint *ring = points[j & 1], *prev = points[1 - (j & 1)];
        int bend = t + j * 137;
        int cx = 160 + wave(bend, (18-j) * s->warp / 38);
        int cy = 120 + wave(bend * 2, (18-j) * s->warp / 56);
        int spin = t + j * (24 + s->warp) + wave(2*t - j*172, 110 + s->mid);
        int radius = j*j + j * (s->bass + s->beat) / 128;
        int pulse = 64 + wave(t*4 - j*585, 64);
        int hue = s->hue + j*6 + wave(t + j*192, 19);
        int glow = 92 + pulse + s->beat / 6;
        for (int k = 0; k < spokes; ++k) {
            int a = (angular * k) >> 4;
            int r = radius + wave(3*a - t*2, j*s->warp / 44);
            int lum = (k & 1) ? 24 + pulse/4 : glow + wave(a + 2*t, 46);
            int h = hue + wave(a*2 + t, 28) + (k & 1)*31;
            ring[k] = polar(cx, cy, spin + a, r, ink(h, lum));
        }
        if (!j) continue;
        uint32_t seam = ink(hue + 52, 75 + ((pulse*pulse) >> 6) + s->high / 5);
        for (int k = 0; k < spokes; ++k) {
            int m = k + 1 == spokes ? 0 : k + 1;
            face(prev[k], prev[m], ring[k], ring[m]);
            wire(ring[k], ring[m], seam, seam);
            if (!(k & 1)) wire(prev[k], ring[k], prev[k].color, ink(hue, glow + 68));
        }
    }
}

// Small diamonds between the petal tips. A rotating glint travels around
// each ring independently of the main pulse.
static void crystals(int angle, int distance, int span, int half, int h, int t) {
    uint32_t flash = ink(h,275 + wave(angle*2 + t*4,64));
    uint32_t shadow = ink(h+55,44);
    SynthPoint root = polar(160,120,angle,distance-span,ink(h+36,148));
    SynthPoint tip = polar(160,120,angle,distance+span,flash);
    SynthPoint l = polar(160,120,angle-half/3,distance,shadow);
    SynthPoint r = polar(160,120,angle+half/3,distance,shadow);
    SynthPoint ridge = polar(160,120,angle,distance-span/5,flash);
    face(root,l,ridge,tip);
    face(root,r,ridge,tip);
    wire(l,tip,flash,root.color);
    wire(r,tip,flash,root.color);
}

// Mirrored, faceted petals in four counter-rotating whorls.
static void kaleidoscope(const SynthFrame *s) {
    int t = s->t, n = s->folds;
    int half = 2048 / n;
    for (int layer = 3; layer >= 0; --layer) {
        int dir = layer & 1 ? 1 : -1;
        int spin = dir * (t + layer * 190) + wave(t*2 + layer*750, s->warp * 3);
        int breath = wave(t*3 - layer*800, s->warp / 3);
        int radius = (32 + 18*layer*layer) * (256 + breath + s->bass/4) / 256;
        int h = s->hue + layer*35 + wave(t*2 + layer*572, 30);
        int spread = half * (115 + wave(2*t + layer*960, 48) + s->mid/5) / 128;
        if (layer >= 1) {
            int reach = radius * 3/4 + wave(t*2 + layer*503, 6);
            for (int i = 0; i < n; ++i)
                crystals(spin + half + i*4096/n,reach,radius/4,half,h+102,t);
        }
        for (int i = 0; i < n; ++i) {
            int a = spin + i*4096 / n;
            int shimmer = wave(a*2 + t*3, 36);
            SynthPoint root = polar(160,120,a, radius / 10, ink(h+20,45));
            SynthPoint ridge = polar(160,120,a, (radius*5)/8, ink(h,284+shimmer+s->beat/4));
            SynthPoint tip = polar(160,120,a, radius, ink(h+76,235+shimmer));
            uint32_t edge = ink(h + 38, 108 + breath + s->high/4);
            for (int side = -1; side <= 1; side += 2) {
                SynthPoint wing = polar(160,120,a + side*spread, radius/2, ink(h+52,26));
                SynthPoint notch = polar(160,120,a + side*spread/3, radius*3/4, ink(h+13,83));
                face(root,wing,ridge,notch);
                face(ridge,notch,tip,tip);
                wire(wing,notch,edge,tip.color);
                wire(notch,tip,tip.color,edge);
            }
            wire(ridge,tip,ridge.color,tip.color);
        }
    }
}

static void stars(int t, int hue, int high, int height) {
    for (int i = 0; i < 72; ++i) {
        int x = (i*173 + (i*i*23) + ((t & 4095) * 320 >> 12)) % 320;
        int y = (i*73 + i*i*59) % height;
        uint32_t color = ink(hue + i*31, 120 + wave(t*3 + 937*i, 104) + high/4);
        wire((SynthPoint){x,y}, (SynthPoint){x+1,y}, color, color);
    }
}


// Orbital strips twist in 3D, narrowing with depth. Sort each section
// independently so intersecting coloured bands pass behind one another.
static void ribbons(const SynthFrame *s) {
    int t = s->t;
    stars(t, s->hue, s->high, 240);
    for (int i = 0; i < s->folds; ++i) {
        int phi = i*4096 / s->folds;
        int roll = phi + t/2;
        int cs = wave(roll + 1024,4096), sn = wave(roll,4096);
        int h = s->hue + wave(phi + t,68);
        int tilt = wave(phi + t,43);
        SynthPoint prevL = {0}, prevR = {0};
        for (int j = 0; j <= 40; ++j) {
            int a = phi*3 + t*2 + j*76;
            int z = wave(a,108);
            int x = wave(a + 1024, 110 + s->bass/7);
            int y = wave(a,tilt) + wave(a*2 + t + phi, 19 + s->warp/2 + s->mid/9);
            int k = 65536 / (278 + z);
            int px = 160 + (((cs*x - sn*y)>>12)*k >> 8);
            int py = 120 + (((sn*x + cs*y)>>12)*k >> 8);
            int w = 1 + (k * j * (14 + s->beat/28) >> 14);
            int twist = roll + a + wave(t*2 + j*54, 512);
            int light = 35 + (j * (284 - z/2 + s->high/5)) / 40;
            SynthPoint l = polar(px,py,twist,w,ink(h+j,light));
            SynthPoint r = polar(px,py,twist,-w,ink(h+91,light/2));
            if (j) {
                synth_order = 550 + 3*z;
                face(prevL,prevR,l,r);
                wire(prevL,l,prevL.color,ink(h+j,light + j*2));
                wire(prevR,r,prevR.color,ink(h+56,light));
            }
            prevL = l;
            prevR = r;
        }
    }
}

#include "fractals.h"
#include "generators.h"

static void draw_generator(int mode, SynthFrame *scene, int base, int material) {
    synth_base = base;
    synth_order = 2047;
    // Reserve room for a complete second pass and draw state restoration
    // even with maximum subdivision, material and packet splicing.
    generator_limit = pktBuf[db] + (base==FIRST_GENERATOR ? 128000 : 256000);
    synth_material = mode==11 ? 0 : (material*synth_gain + 100)/200;
    switch (mode) {
        case 1: spiral(scene); break;
        case 2: kaleidoscope(scene); break;
        case 3: julia_bloom(scene); break;
        case 4: ribbons(scene); break;
        case 5: crystal_grove(scene); break;
        case 6: hypercube(scene); break;
        case 7: mandelbulb(scene); break;
        case 8: recursive_octahedra(scene); break;
        case 9: lorenz(scene); break;
        case 10: tribar(scene); break;
        case 11: material_sheet(scene); break;
    }
}

static void synth_draw(SynthControl *ctrl) {
    int mode = limit(ctrl->mode, 1, 11);
    int layer = limit(ctrl->layer, 0, 11), blend = limit(ctrl->blend, 0, 3);
    int response = limit(ctrl->response,0,100);
    uint32_t tick = ctrl->audioTick;
    if (tick != synth_tick) {
        synth_tick = tick;
        synth_age = 0;
    } else if (synth_age < 18) ++synth_age;
    int input[4] = {ctrl->bass, ctrl->mid, ctrl->high, ctrl->beat};
    for (int i = 0; i < 4; ++i) {
        int level = synth_age >= 18 ? 0 : limit(input[i],0,255);
        // Keep manual routing live even when automatic response is zero.
        synth_raw[i] = smooth_level(synth_raw[i], level);
        synth_level[i] = smooth_level(synth_level[i], level * response / 100);
    }

    int values[VS_TARGETS] = {
        ctrl->speed, ctrl->warp, ctrl->symmetry, ctrl->hue, ctrl->trails,
        ctrl->tear, ctrl->drop, ctrl->crush, ctrl->slip, ctrl->splice, ctrl->echo,
        ctrl->opacity, ctrl->layerSpeed, ctrl->layerHue, ctrl->zoom, ctrl->rotate,
        ctrl->decay, ctrl->shift, ctrl->displace, ctrl->material, ctrl->layerWarp
    };
    modulation_sources(ctrl);
    route_audio(ctrl, values);
    synth_clock[0] += values[VS_SPEED];
    synth_clock[1] += values[VS_B_SPEED];
    int t = (synth_clock[0] >> 3) & 65535;
    int trails = values[VS_TRAILS], echoReady = fx.echo;
    setup_fx(t, values);
    SynthFrame scene = {t, values[VS_WARP], values[VS_SYMMETRY],
        values[VS_HUE] + (t >> 6), synth_level[0], synth_level[1], synth_level[2], synth_level[3]};
    synth_head = pktBuf[db];
    synth_order = OT_LEN-1;
    flush_texture_cache(synth_order--);
    synth_blend = trails > 0 && synth_last == mode;
    synth_boost = synth_blend ? 104 - trails : 0;
    int opacity = layer ? values[VS_OPACITY] : 0;
    synth_gain = blend ? 256 : 256 - (opacity*256+50)/100;
    synth_dual = opacity && synth_gain;
    if (fx.echo) prepare_echo();
    if (synth_blend) feedback(values,t);
    if (synth_gain) draw_generator(mode,&scene,FIRST_GENERATOR,values[VS_MATERIAL]);
    if (opacity) {
        clear_layer();
        set_plane(2198,320,256,1);
        scene.t = (synth_clock[1] >> 3) & 65535;
        scene.hue = values[VS_B_HUE] + (scene.t >> 6);
        scene.warp = values[VS_B_WARP];
        synth_gain = 256;
        synth_blend = synth_boost = 0;
        fx.count = 0;
        draw_generator(layer,&scene,SECOND_GENERATOR,values[VS_MATERIAL]);
        mix_layer(blend,opacity);
    } else if (synth_last_layer) {
        clear_layer();
    }
    if (synth_last == mode && (fx.slip || fx.echo)) overlay_fx(t, echoReady);
    synth_last = mode;
    synth_last_layer = opacity;
}
