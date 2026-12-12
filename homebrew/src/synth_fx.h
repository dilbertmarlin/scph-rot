/*
 * PS1 synth corruption. The two feedback effects sample the displayed
 * framebuffer. The other effects change the geometry and colors sent to
 * the GPU, never packet lengths, opcodes or DMA links.
 */
#pragma once

// Destination order is part of the packed route format. The faders are
// immutable bases, even if several bands are driving the same destination.
enum {
    VS_SPEED, VS_WARP, VS_SYMMETRY, VS_HUE, VS_TRAILS,
    VS_TEAR, VS_DROP, VS_CRUSH, VS_SLIP, VS_SPLICE, VS_ECHO,
    VS_OPACITY, VS_B_SPEED, VS_B_HUE, VS_ZOOM, VS_ROTATE,
    VS_DECAY, VS_SHIFT, VS_DISPLACE, VS_MATERIAL, VS_B_WARP, VS_TARGETS
};

static int smooth_level(int current, int goal) {
    int delta = goal - current;
    return current + (delta > 0 ? (delta + 1) / 2 : (delta - 4) / 5);
}

// Independent oscillators run even when either animation speed is zero.
// The 16-bit phase accumulator gives a gently curved rate response.
static void modulation_sources(SynthControl *ctrl) {
    static unsigned a, b;
    static uint32_t random = 0x85a3057du;
    static int prev_beat, envelope, rising;
    int rate1 = limit(ctrl->lfo1,1,100), rate2 = limit(ctrl->lfo2,1,100);
    a = (a + 32 + rate1*rate1) & 65535;
    b += 32 + rate2*rate2;
    if (b >= 65536) {
        random ^= random << 13;
        random ^= random >> 17;
        random ^= random << 5;
        b &= 65535;
    }
    // Trigger once per beat edge. Finish attack even for brief impulses.
    if (synth_raw[3] >= 48 && prev_beat < 48) rising = 1;
    prev_beat = synth_raw[3];
    if (rising) {
        envelope += 65280 / limit(ctrl->attack,1,100);
        if (envelope >= 65280) { envelope = 65280; rising = 0; }
    } else {
        envelope = limit(envelope - 65280 / limit(ctrl->release,1,100),0,65280);
    }
    synth_raw[4] = wave(a >> 4, 255);
    synth_raw[5] = (int)((b > 32768 ? 65536-b : b)*510 >> 15) - 255;
    synth_raw[6] = a < 32768 ? 255 : -255;
    synth_raw[7] = (int)((random >> 16) * 511 >> 16) - 255;
    synth_raw[8] = envelope >> 8;
    for (int i = 0; i < 5; i++) ctrl->meters[i] = synth_raw[4+i];
}

static void route_audio(const SynthControl *ctrl, int *values) {
    int offset[VS_TARGETS] = {0};
    for (int i = 0; i < 8; ++i) {
        int word = ctrl->routes[i];
        // (one-based source * 100 + one-based destination) * 1000 + depth + 100
        if (word < 101000 || word > 921200) continue;
        int pair = word / 1000;
        int source = pair / 100 - 1;
        int target = pair % 100 - 1;
        int depth = word - pair * 1000 - 100;
        if ((unsigned)source >= 9 || (unsigned)target >= VS_TARGETS || depth > 100) continue;
        offset[target] += synth_raw[source] * depth;
    }
    for (int i = 0; i < VS_TARGETS; ++i) {
        int lo = i == VS_SYMMETRY ? 3 : 0;
        int hue = i == VS_HUE || i == VS_B_HUE;
        int hi = i == VS_SYMMETRY ? 16 : hue ? 255 : 100;
        int amount = offset[i] * (hi - lo);
        int base = hue ? values[i] & 255 : limit(values[i], lo, hi);
        int value = base + (amount + (amount < 0 ? -12750 : 12750)) / 25500;
        values[i] = hue ? value & 255 : limit(value, lo, hi);
    }
}

static struct {
    int tear, drop, crush, slip, splice, echo, bend, count;
    uint32_t noise, bits[16], palette;
    SynthPoint recent[16];
} fx;

static inline uint32_t scatter(void) {
    uint32_t r = fx.noise;
    r ^= r << 13;
    r ^= r >> 17;
    r ^= r << 5;
    return fx.noise = r;
}

// Vary the noise every few animation ticks rather than redistributing the
// entire frame each refresh. Zero speed holds the damage pattern in place.
static void setup_fx(int t, const int *values) {
    fx.tear = values[VS_TEAR];
    fx.drop = values[VS_DROP];
    fx.crush = values[VS_CRUSH];
    fx.slip = values[VS_SLIP];
    fx.splice = values[VS_SPLICE];
    fx.echo = values[VS_ECHO];
    fx.bend = fx.tear | fx.drop | fx.splice;
    fx.count = 0;
    if (fx.crush) {
        int shift = 3 + fx.crush / 25;
        fx.palette = ((255u << shift) & 255u) * 0x010101u;
        fx.noise = 0x56e3de91u ^ ((t >> 7) * 0x85ebca6bu);
        for (int i = 0; i < 16; ++i) {
            uint32_t bits = scatter();
            fx.bits[i] = (bits >> 24) < (unsigned)(fx.crush * 3) ? bits : 0;
        }
    }
    fx.noise = 0x095b67efu ^ ((t >> 5) * 0x9e3779b9u);
}

// Bend the first vertex of a primitive. Splicing reorders packets
// within the geometry layers and borrows endpoints from earlier primitives
// so flat line drawings also show the torn ordering. Keep displaced tips
// in the middle 144 rows so they can connect to offscreen tunnel rings
// without exceeding the PS1's 511-pixel maximum primitive height.
static int bend_packet(SynthPoint *a, int layer) {
    uint32_t r = scatter();
    if ((int)(r & 127) < fx.drop) return 0;
    if (fx.splice) {
        int i = fx.count++ & 15;
        SynthPoint old = fx.recent[i];
        fx.recent[i] = *a;
        if ((int)((r >> 8) & 127) < fx.splice) {
            layer = 4 + (int)((r >> 16) * 2038u >> 16);
            if (fx.count > 16 && !(r & 0x30000)) {
                a->x = limit(old.x, -96, 416);
                a->y = limit(old.y, 48, 191);
            }
        }
    }
    if ((int)((r >> 15) & 1023) < fx.tear) {
        int dx = ((int)(r >> 24) - 128) * fx.tear >> 6;
        int dy = ((int)((r >> 7) & 63) - 32) * fx.tear >> 5;
        a->x = limit(a->x + dx, -128, 448);
        a->y = limit(a->y + dy, 48, 191);
    }
    return layer;
}

// The PS1 only blends textured pixels whose STP bit is set. Mark pixels
// while drawing an echo frame, then always restore the normal mask state
// at the end of the ordering table. Mask testing stays off throughout.
static void prepare_echo(void) {
    DR_STP *off = synth_packet_at(1, sizeof(DR_STP));
    if (!off) return;
    setDrawStp(off, 0, 0);
    DR_STP *on = synth_packet_at(synth_order--, sizeof(DR_STP));
    if (on) { setDrawStp(on, 1, 0); }
}

// Sample a horizontal strip of the last picture. Split the texture at each
// VRAM page boundary. Layers 3 and 2 execute after all the geometry.
static void copy_strip(int top, int height, int dx, int dy, int additive, int r, int g, int b) {
    while (height > 0) {
        int y = db * SCREEN_H + top;
        int v = y & 255, rows = limit(height, 1, 256 - v);
        int end = limit(v + rows, 0, 255);
        for (int x = 0; x < SCREEN_W; x += 192) {
            int width = x ? SCREEN_W - x : 192;
            int left = x + dx, right = left + width;
            int start = top + dy, last = start + rows;
            POLY_FT4 *p = synth_packet_at(additive ? 3 : 2, sizeof(POLY_FT4));
            if (!p) return;
            setPolyFT4(p);
            setSemiTrans(p, additive);
            setTPage(p, 2, additive, x, y);
            setXY4(p, left, start, right, start, left, last, right, last);
            setUV4(p, 0, v, width, v, 0, end, width, end);
            setRGB0(p, r, g, b);
            p->clut = 0;
        }
        top += rows;
        height -= rows;
    }
}

static void overlay_fx(int t, int echoReady) {
    if (fx.echo && echoReady) {
        int x = 1 + fx.echo / 4 + wave(t, fx.echo / 12);
        int y = wave(t * 2, fx.echo / 8);
        int gain = fx.echo * 7 / 8;
        copy_strip(0, SCREEN_H, x, y, 1, gain, 0, 0);
        copy_strip(0, SCREEN_H, -x, -y, 1, 0, gain, gain);
    }
    if (fx.slip) {
        fx.noise = 0x90c53341u ^ ((t >> 5) * 0x85ebca6bu);
        for (int i = 0; i <= fx.slip / 9; ++i) {
            uint32_t r = scatter();
            int h = 1 + ((int)(r & 31) * fx.slip >> 7);
            int y = (int)(r >> 16) * (SCREEN_H - h) >> 16;
            int shift = ((int)((r >> 8) & 255) - 128) * fx.slip >> 7;
            copy_strip(y, h, shift, 0, 0, 117, 117, 117);
        }
    }
}
