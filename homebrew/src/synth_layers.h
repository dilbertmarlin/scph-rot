/*
 * Offscreen compositing on the PS1 GPU. Descending OT order:
 *   4351..4248   feedback, then 4247..2200 main generator
 *   2199..2180   set up scratch page
 *   2179..132    second generator
 *   131..4       restore draw environment and composite
 *   3..1         echo / slip and mask reset
 * The source image at (320,0) is independent of the scratch at (320,256).
 */
#pragma once

#define FIRST_GENERATOR  2200
#define SECOND_GENERATOR 132

static void flush_texture_cache(int order) {
    DR_TPAGE *cmd = synth_packet_at(order, sizeof(DR_TPAGE));
    if (cmd) {
        setlen(cmd, 1);
        cmd->code[0] = 0x01000000; // GP0(01h), clear texture cache
    }
}

static void set_plane(int order, int x, int y, int mark) {
    DR_AREA *a = synth_packet_at(order, sizeof(DR_AREA));
    DR_OFFSET *o = synth_packet_at(order-1, sizeof(DR_OFFSET));
    DR_STP *m = synth_packet_at(order-2, sizeof(DR_STP));
    DR_TPAGE *d = synth_packet_at(order-3, sizeof(DR_TPAGE));
    if (!a || !o || !m || !d) return;
    setDrawAreaXY(a, x, y, x + 319, y + 239);
    setDrawOffset(o, x, y);
    setDrawStp(m, mark, 0);
    setDrawTPage(d, 0, 1, 0);
}

static void clear_layer(void) {
    FILL *p = synth_packet_at(2199, sizeof(FILL));
    if (!p) return;
    setFill(p);
    setXY0(p, 320, 256);
    setWH(p, 320, 240);
    setRGB0(p, 0, 0, 0);
}

static void mix_layer(int blend, int opacity) {
    set_plane(131, 0, (1-db)*240, fx.echo != 0);
    flush_texture_cache(127);
    // For a variable crossfade, A was already scaled by 1-opacity. Add
    // opacity*B. The other three modes leave A at full intensity and use
    // hardware addition, subtraction and quarter-addition respectively.
    int lum = (opacity*128 + 50)/100;
    for (int x = 0; x < 320; x += 192) {
        int width = x ? 128 : 192;
        POLY_FT4 *p = synth_packet_at(126, sizeof(POLY_FT4));
        if (!p) return;
        setPolyFT4(p);
        setSemiTrans(p, 1);
        setTPage(p, 2, blend ? blend : 1, 320+x, 256);
        setXYWH(p, x, 0, width, 240);
        setUVWH(p, 0, 0, width, 240);
        setRGB0(p, lum, lum, lum);
        p->clut = 0;
    }
}

static SynthPoint feedback_xy(int x, int y, int cs, int sn, int displacement) {
    x -= 160;
    y -= 120;
    return (SynthPoint){
        160 + displacement + ((x*cs - y*sn + 2048) >> 12),
        120 + ((x*sn + y*cs + 2048) >> 12)
    };
}

// Recursive affine transform of the displayed page into its partner.
// Split at both the physical texture-page seams and the ripple bands.
static void feedback(const int *v, int t) {
    int scale = 4096 + (v[VS_ZOOM]-50)*16 + (v[VS_TRAILS]+12);
    int turn = (v[VS_ROTATE]-50)*2;
    int cs = wave(turn+1024,scale), sn = wave(turn,scale);
    int shift = v[VS_SHIFT];
    int gain = (24 + v[VS_TRAILS]) * (100-v[VS_DECAY]) * synth_gain / 25600;
    int r = limit(gain*(128 + wave(t*3,shift)) >> 7, 0, 149);
    int g = limit(gain*(128 + wave(t*3+1365,shift)) >> 7, 0, 149);
    int b = limit(gain*(128 + wave(t*3+2731,shift)) >> 7, 0, 149);
    int sourceY = db*SCREEN_H;
    int ripple = v[VS_DISPLACE];
    for (int y = 0; y < SCREEN_H;) {
        int v0 = (sourceY + y) & 255;
        int rows = limit(ripple ? 12 : SCREEN_H, 1, 256-v0);
        int bottom = limit(y+rows, 0, SCREEN_H);
        int v1 = limit(v0+bottom-y, 0, 255);
        int dx0 = wave(32*y+t*5, ripple/3);
        int dx1 = wave(32*bottom+t*5, ripple/3);
        for (int x = 0; x < SCREEN_W; x += 192) {
            int width = x ? 128 : 192;
            SynthPoint tl = feedback_xy(x,y,cs,sn,dx0);
            SynthPoint tr = feedback_xy(x+width,y,cs,sn,dx0);
            SynthPoint bl = feedback_xy(x,bottom,cs,sn,dx1);
            SynthPoint br = feedback_xy(x+width,bottom,cs,sn,dx1);
            POLY_FT4 *p = synth_packet_at(synth_order--, sizeof(POLY_FT4));
            if (!p) return;
            setPolyFT4(p);
            setTPage(p, 2, 0, x, sourceY+y);
            setXY4(p, tl.x,tl.y,tr.x,tr.y,bl.x,bl.y,br.x,br.y);
            setUV4(p, 0,v0,width,v0,0,v1,width,v1);
            setRGB0(p, r, g, b);
            p->clut = 0;
        }
        y = bottom;
    }
}

// A rippling 16x12 sheet sampled in physical VRAM coordinates. Empty
// texels are transparent, revealing the luminous scaffold underneath.
static void material_sheet(const SynthFrame *s) {
    SynthPoint grid[2][17];
    int t = s->t, amplitude = (s->warp + s->bass/3)/4;
    int lum = synth_gain / 2;
    for (int j = 0; j <= 12; j++) {
        SynthPoint *row = grid[j & 1], *last = grid[1-(j&1)];
        for (int i = 0; i <= 16; i++) {
            int x = i-8, y = j-6;
            int r = (x*x+y*y)*s->folds*5;
            int envelope = (8 - (x < 0 ? -x : x))*(6 - (y < 0 ? -y : y));
            int a = amplitude * envelope / 48;
            int u = wave(t*4 + r + wave(t*3 + y*333,320), a);
            int v = wave(x*281 - t*2 + r + 512, a);
            int h = s->hue + i*4 + j*3 + wave(t*3 - r,41);
            int flare = wave(t*4 + r,96) + s->beat/3;
            row[i] = (SynthPoint){i*20+u,j*20+v,ink(h,63 + flare)};
            if (!i || !j) continue;
            SynthPoint tl = last[i-1], tr = last[i], bl = row[i-1], br = row[i];
            // A travelling caustic crosses the facets. The light comes
            // from a different edge on each side of the moving spine.
            int crest = wave(t*5 + x*321 - y*198 - r,115);
            int heat = limit(crest+flare/2,0,145);
            SynthPoint center = {(tl.x+tr.x+bl.x+br.x)/4 + wave(t*4 + r,5),
                (tl.y+tr.y+bl.y+br.y)/4 + wave(t*3 - i*192,5), ink(h+33,21)};
            face(tl,tr,center,center);
            face(tr,br,center,center);
            center.color = ink(h+64,39 + heat*2);
            face(br,bl,center,center);
            center.color = ink(h+18,16 + heat);
            face(bl,tl,center,center);
            uint32_t edge = ink(h+46,68+heat*2+s->high/3);
            wire(tl,center,tl.color,edge);
            wire(center,br,edge,br.color);
            wire(bl,center,ink(h+12,8),edge);
            POLY_FT4 *p = synth_packet(sizeof(POLY_FT4), &tl);
            if (!p) continue;
            setPolyFT4(p);
            setTPage(p, 2, 0, 320, 0);
            p->clut = 0;
            int u0 = (i-1)*16, u1 = i == 16 ? 255 : i*16;
            int v0 = (j-1)*16, v1 = j*16;
            setUV4(p, u0,v0,u1,v0,u0,v1,u1,v1);
            setXY4(p, tl.x,tl.y,tr.x,tr.y,bl.x,bl.y,br.x,br.y);
            int hue = s->hue + (r >> 5);
            int amount = s->warp / 3;
            uint32_t color = fx.crush ? fx.bits[(hue & 255) >> 4] & 0x3f3f3f : 0;
            setRGB0(p, (lum + (wave(hue*16,amount)*lum >> 7)) ^ (color & 63),
                       (lum + (wave(hue*16+1365,amount)*lum >> 7)) ^ ((color>>8)&63),
                       (lum + (wave(hue*16+2731,amount)*lum >> 7)) ^ ((color>>16)&63));
        }
    }
}
