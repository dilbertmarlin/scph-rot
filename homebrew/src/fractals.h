/*
 * Native fixed-point geometry for three more instruments. Every primitive
 * goes through the synth's normal GPU packet path, including its effects.
 */
#pragma once

// Julia Bloom. Start outside the Julia set and repeatedly take both complex
// square roots of z-c. One circuit of the contour visits one root on each
// branch, so the opposite roots make up the second half of the next contour.
typedef struct { int16_t re, im; } JuliaPoint;

static JuliaPoint julia_root(int x, int y, JuliaPoint previous) {
    // Coordinates in 20.12. Compute the larger component first to avoid
    // cancellation near the real axis. SquareRoot0 uses the GTE's LZCS.
    int r = SquareRoot0(x*x + y*y);
    int u = SquareRoot0((r + (x < 0 ? -x : x)) * 2048);
    int v = u ? y * 2048 / u : 0;
    int a = x < 0 ? v : u, b = x < 0 ? u : v;
    // Follow the continuous root, including crossings of the branch cut.
    if (a * previous.re + b * previous.im < 0) { a = -a; b = -b; }
    return (JuliaPoint){a,b};
}

static void julia_bloom(const SynthFrame *s) {
    static JuliaPoint path[128];
    int t = s->t, turn = t + wave(t*2, 160);
    // Keep c in the period-two bulb centered on -1. This keeps the contour
    // connected as the orbit breathes. The seed radius 1.75 exceeds the
    // escape radius for all these parameters. Seven inversions give 128
    // points. Keep the upper branch first on the second inversion.
    int radius = limit(180 + s->warp*8 + s->mid, 0, 1016);
    int cx = -4096 + wave(t*2 + 1024, radius), cy = wave(t*2, radius);
    JuliaPoint seed = julia_root(7168 - cx, -cy, (JuliaPoint){4096,0});
    path[0] = julia_root(seed.re - cx, seed.im - cy, (JuliaPoint){4096,0});
    path[1] = julia_root(-seed.re - cx, -seed.im - cy, (JuliaPoint){0,4096});
    path[2] = (JuliaPoint){-path[0].re,-path[0].im};
    path[3] = (JuliaPoint){-path[1].re,-path[1].im};
    for (int n = 4; n < 128; n *= 2) {
        JuliaPoint prev = {4096,0};
        for (int i = 0; i < n; ++i) {
            prev = julia_root(path[i].re - cx, path[i].im - cy, prev);
            path[i] = prev;
            path[i+n] = (JuliaPoint){-prev.re,-prev.im};
        }
    }

    // Fold smaller copies through the main contour, throwing a changing
    // number of rays off each outline. Smaller contours need fewer samples.
    for (int layer = 3; layer >= 0; --layer) {
        int spin = turn + layer * (426 + wave(2*t,202) + s->mid/3);
        int scale = (16 + layer*24) * (256 + wave(3*t - layer*768, 26) + s->bass/4) >> 8;
        int cs = wave(spin+1024, scale * 32), sn = wave(spin, scale * 32);
        SynthPoint prev = {0}, echo = {0};
        int step = layer >= 2 ? 1 : 2;
        for (int i = 0; i <= 128; i += step) {
            JuliaPoint p = path[i & 127];
            int x = (p.re * cs - p.im * sn) >> 17;
            int y = (p.im * cs + p.re * sn) >> 17;
            int pulse = wave(i*32*s->folds + t*5 + layer*1280, 42);
            int h = s->hue + 29*layer + wave(i*64 - t*3, 49) + pulse;
            int swell = 358 + pulse + s->beat/5;
            SynthPoint edge = {160+x,120+y,ink(h,270+pulse+s->high/4)};
            SynthPoint halo = {160+((x*swell)>>8),120+((y*swell)>>8),ink(h+55,32)};
            if (i) {
                face(prev,edge,echo,halo);
                wire(prev,edge,prev.color,edge.color);
            }
            prev = edge;
            echo = halo;
        }
    }
}

// Crystal Grove. Each prism gives rise to two rotated, scaled copies of
// itself. All branches in one generation receive the same travelling pulse.
typedef struct {
    int fork, curl, width;
    uint32_t base, shine, shadow;
} CrystalLevel;

static void crystal_arm(const CrystalLevel *level, SynthPoint base, int a, int len, int depth) {
    SynthPoint tip = polar(base.x,base.y,a,len,level->shine);
    int x = (base.x + tip.x)/2, y = (base.y + tip.y)/2;
    int dx = wave(a, level->width), dy = wave(a+1024,level->width);
    SynthPoint left = {x-dx,y+dy,level->base}, right = {x+dx,y-dy,level->shadow};
    face(base,left,right,tip);
    wire(left,tip,level->base,level->shine);
    if (depth > 1) {
        int next = (len * 181 + 128) >> 8;
        crystal_arm(level+1,tip,a+level->curl+level->fork,next,depth-1);
        crystal_arm(level+1,tip,a+level->curl-level->fork,next,depth-1);
    }
}

static void crystal_grove(const SynthFrame *s) {
    CrystalLevel levels[7];
    int t = s->t, n = s->folds;
    // At most 635 prisms (5 * (2^7 - 1)), each a quad and a highlight.
    int depth = n <= 5 ? 7 : n <= 10 ? 6 : 5;
    for (int d = 0; d < depth; ++d) {
        int phase = 3*t - d*555;
        int pulse = wave(phase,58);
        int h = s->hue + d*20 + pulse/2;
        levels[d] = (CrystalLevel){
            242 + s->warp*4 + wave(phase,113) + s->mid/2,
            wave(t*2-d*312,176) + s->beat/2,
            ((depth-d)*(depth-d) >> 2) + 2 + s->bass/88,
            ink(h+24,213+pulse), ink(h,282+pulse+s->high/5), ink(h+60,56)
        };
    }
    int len = 51 + wave(2*t, 6) + s->bass/21;
    for (int i = 0; i < n; ++i) {
        int angle = t/2 + i * 4096 / n;
        SynthPoint root = polar(160,120,angle,9 + s->beat/12,ink(s->hue+32,87));
        crystal_arm(levels,root,angle,len,depth);
    }
}

// Hypercube. Rotate a 4D cube in several planes, project along W into 3D,
// then along Z onto the display. Multiplying both perspective transforms
// together saves a divide for each coordinate.
static void rotate_plane(int *a, int *b, int angle) {
    int x = *a, y = *b;
    *a = wave(angle+1024,x) - wave(angle,y);
    *b = wave(angle,x) + wave(angle+1024,y);
}

static void hyper_edge(SynthPoint a, SynthPoint b, int width, uint32_t shadow) {
    int dx = b.x - a.x, dy = b.y - a.y;
    int ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy;
    int len = (ax > ay ? ax : ay) + 1;
    int nx = dy*width/len, ny = -dx*width/len;
    face((SynthPoint){a.x+nx,a.y+ny,shadow},(SynthPoint){b.x+nx,b.y+ny,shadow},a,b);
    face(a,b,(SynthPoint){a.x-nx,a.y-ny,shadow},(SynthPoint){b.x-nx,b.y-ny,shadow});
    wire(a,b,a.color,b.color);
}

static void hypercube(const SynthFrame *s) {
    SynthPoint frames[2][16];
    int t = s->t, layers = 2 + s->folds/3;
    for (int j = 0; j < layers; ++j) {
        SynthPoint *v = frames[j & 1], *last = frames[1 - (j & 1)];
        int phase = t*3 - j*636;
        int twist = j * (16 + s->warp + s->mid/6);
        int size = (246 + wave(phase,14) + s->bass/6) * (layers-j) / layers;
        int hue = s->hue + j*29 + wave(phase,21);
        uint32_t shade = ink(hue+39,28);
        for (int k = 0; k < 16; ++k) {
            int x = (k & 1) ? 256 : -256, y = (k & 2) ? 256 : -256;
            int z = (k & 4) ? 256 : -256, w = (k & 8) ? 256 : -256;
            rotate_plane(&w,&x,t - twist);
            rotate_plane(&z,&y,t*2 + twist);
            rotate_plane(&w,&z,t/2 + twist + s->beat);
            rotate_plane(&x,&y,t/2 + twist + 383);
            int scale = (size << 10) / (1024 + w + z);
            int h = hue + w/11;
            v[k] = (SynthPoint){160 + ((x*scale)>>10),120 + ((y*scale)>>10),
                               ink(h,218 - (w+z)/5 + s->high/4)};
            if (j) wire(last[k],v[k],shade,v[k].color);
        }
        int width = 3 + (layers-j) + s->beat/58;
        // Each of the 32 edges joins vertices differing by exactly one bit.
        for (int bit = 8; bit; bit >>= 1)
            for (int k = 0; k < 16; ++k)
                if (!(k & bit)) hyper_edge(v[k],v[k | bit],width,shade);
    }
}
