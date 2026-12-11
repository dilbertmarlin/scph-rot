/*
 * PS1 video synth. All motion, projection, shading and feedback live on the
 * console. The host sends only knobs and the four audio envelopes.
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
static uint32_t synth_clock, synth_tick;
static int synth_age, synth_last, synth_level[4];
static uint8_t *synth_head;
static int synth_order, synth_blend, synth_boost;

static void synth_init(SynthControl *ctrl) {
    for (int i = 0; i < 1024; ++i) synth_sine[i] = csin(i * 4);
    *ctrl = (SynthControl){ .speed = 50, .warp = 58, .symmetry = 10,
        .hue = 146, .trails = 65, .response = 80 };
    ctrl->signature = 0x53594E31u;  // SYN1
}

static inline int limit(int n, int lo, int hi) {
    return n < lo ? lo : n > hi ? hi : n;
}

static inline int wave(int angle, int scale) {
    return (synth_sine[(angle & 4095) >> 2] * scale) >> 12;
}

// Hue is one unsigned byte per turn. Overdrive above 255 lifts the white point.
static uint32_t ink(int hue, int light) {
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

static SynthPoint polar(int x, int y, int angle, int radius, uint32_t color) {
    return (SynthPoint){ x + wave(angle + 1024, radius), y + wave(angle, radius), color };
}

// DrawOTag consumes the ordering table from high to low. Allocate in draw
// order, leaving the final tag alone. Ribbons additionally sort by depth.
static void *synth_packet(unsigned bytes) {
    if (synth_order < 1 || synth_order >= OT_LEN || bytes > (unsigned)(pktBuf[db] + PACKET_BYTES - synth_head)) return NULL;
    uint8_t *p = synth_head;
    synth_head += bytes;
    uint32_t *slot = &ot[db][synth_order--];
    addPrim(slot, p);
    return p;
}

static void face(SynthPoint a, SynthPoint b, SynthPoint c, SynthPoint d) {
    POLY_G4 *p = synth_packet(sizeof(POLY_G4));
    if (!p) return;
    setPolyG4(p);
    setSemiTrans(p, synth_blend);
    setXY4(p, a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y);
    setColor0(p, a.color);
    setColor1(p, b.color);
    setColor2(p, c.color);
    setColor3(p, d.color);
}

static void wire(SynthPoint a, SynthPoint b, uint32_t ca, uint32_t cb) {
    LINE_G2 *p = synth_packet(sizeof(LINE_G2));
    if (!p) return;
    setLineG2(p);
    setXY2(p, a.x, a.y, b.x, b.y);
    setColor0(p, ca);
    setColor1(p, cb);
}

// Sample the displayed buffer into the other one with a slight zoom and
// RGB attenuation. Page boundaries at x=192 and y=256 keep UVs in range.
static void feedback(int trails) {
    int zoom = 1 + (trails >> 4);
    int gain = 24 + trails;
    int sourceY = db ? 240 : 0;
    for (int row = 0; row <= db; row++) {
        int y0 = row ? 16 : 0, y1 = db && !row ? 16 : 240;
        int v0 = (sourceY + y0) & 255;
        int v1 = limit(v0 + y1 - y0, 0, 255);
        int top = y0 ? y0 - zoom : -zoom;
        int bottom = y1 == 240 ? y1 + zoom : y1 - zoom;
        for (int col = 0; col < 2; ++col) {
            int x = col ? 192 : 0;
            int width = col ? 128 : 192;
            int left = col ? 192 : -zoom;
            int right = col ? 320 + zoom : 192;
            POLY_FT4 *p = synth_packet(sizeof(POLY_FT4));
            if (!p) return;
            setPolyFT4(p);
            setTPage(p, 2, 0, x, sourceY + y0);
            setXY4(p, left, top, right, top, left, bottom, right, bottom);
            setUV4(p, 0, v0, width, v0, 0, v1, width, v1);
            setRGB0(p, gain, gain, gain);
            p->clut = 0;
        }
    }
}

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

// A striped sun and a scrolling height field. The rear rows are drawn
// first, so each nearer wave can hide the grid behind its crest.
static void terrain(const SynthFrame *s) {
    SynthPoint strips[2][25];
    int t = s->t, horizon = 88;
    uint32_t sky = ink(s->hue + 25, 35), haze = ink(s->hue + 66, 204 + s->beat/6);
    face((SynthPoint){0,0,sky}, (SynthPoint){320,0,sky},
         (SynthPoint){0,145,haze}, (SynthPoint){320,145,haze});
    stars(t, s->hue, s->high, horizon);
    int sun = 35 + s->bass/28 + wave(t,3);
    for (int i = -8; i < 8; ++i) {
        int a = i*128, b = a + 128;
        int x = wave(a+1024,sun), dx = wave(b+1024,sun);
        int y = 55 + wave(a,sun), dy = 55 + wave(b,sun) - (i >= 0);
        uint32_t c = ink(s->hue + 120 - i*5, 315 - i*6);
        face((SynthPoint){160-x,y,c},(SynthPoint){160+x,y,c},
             (SynthPoint){160-dx,dy,c},(SynthPoint){160+dx,dy,c});
    }
    for (int row = 0; row <= 16; ++row) {
        SynthPoint *line = strips[row & 1], *prev = strips[1 - (row & 1)];
        int depth = row*row, gap = 15 + depth / 12;
        int z = t*4 - row*404;
        int h = s->hue + row*3 + wave(z, 22);
        uint32_t grid = ink(h-25, 205 + wave(z, 51) + row*3 + s->high/4);
        uint32_t trace = ink(h+3, 154 + wave(z, 43) + s->high/5);
        for (int i = 0; i <= 24; ++i) {
            int k = i-12;
            int amp = 12 + s->warp/4 + s->bass/8;
            int slope = 36 + wave(k*s->folds*60 + z, amp) + wave(t*2 - k*314 + row*275, 16 + s->mid/9);
            int lift = (slope * (24 + k*k)) >> 8;
            int x = 160 + k*gap + wave(z/2, s->warp/7);
            int y = horizon + row*3 + 3*depth/4 - lift - wave(t*4 - k*300 + row*120, s->beat/23);
            line[i] = (SynthPoint){x,y,ink(h + 35, 54 + lift + wave(z+k*223, 22))};
            if (!row || !i) continue;
            face(prev[i-1], prev[i], line[i-1], line[i]);
        }
        if (!row) continue;
        for (int i = 1; i <= 24; ++i) {
            wire(line[i-1],line[i],grid,grid);
            wire(prev[i],line[i],trace,trace);
        }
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

static int synth_draw(const SynthControl *ctrl) {
    int mode = ctrl->mode;
    if (mode < 1 || mode > 4) {
        if (synth_last) {
            synth_age = 18;
            synth_tick = ctrl->audioTick;
            for (int i = 0; i < 4; ++i) synth_level[i] = 0;
        }
        synth_last = 0;
        return 0;
    }
    int trails = limit(ctrl->trails,0,100);
    int speed = limit(ctrl->speed,0,100);
    int response = limit(ctrl->response,0,100);
    synth_clock += speed;
    int t = (synth_clock >> 3) & 65535;
    uint32_t tick = ctrl->audioTick;
    if (tick != synth_tick) {
        synth_tick = tick;
        synth_age = 0;
    } else if (synth_age < 18) ++synth_age;
    int input[4] = {ctrl->bass, ctrl->mid, ctrl->high, ctrl->beat};
    for (int i = 0; i < 4; ++i) {
        int goal = synth_age >= 18 ? 0 : limit(input[i],0,255) * response / 100;
        int delta = goal - synth_level[i];
        synth_level[i] += delta > 0 ? (delta+1)/2 : (delta-4)/5;
    }

    SynthFrame scene = {t, limit(ctrl->warp,0,100), limit(ctrl->symmetry,3,16),
        (ctrl->hue & 255) + (t >> 6), synth_level[0], synth_level[1], synth_level[2], synth_level[3]};
    synth_head = pktBuf[db];
    synth_order = OT_LEN-1;
    synth_blend = trails > 0 && synth_last == mode;
    synth_boost = synth_blend ? 104 - trails : 0;
    if (synth_blend) feedback(trails);
    switch (mode) {
        case 1: spiral(&scene); break;
        case 2: kaleidoscope(&scene); break;
        case 3: terrain(&scene); break;
        case 4: ribbons(&scene); break;
    }
    synth_last = mode;
    return 1;
}
