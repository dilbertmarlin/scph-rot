// Shared PS1 GPU setup. Each program owns its own display and packet buffers.
#pragma once

#include <stdint.h>
#include <psxetc.h>
#include <psxgpu.h>

#define SCREEN_W 320
#define SCREEN_H 240
#ifndef OT_LEN
#define OT_LEN   2048
#endif
#ifndef PACKET_BYTES
#define PACKET_BYTES 131072
#endif

static DISPENV disp[2];
static DRAWENV draw[2];
static uint32_t ot[2][OT_LEN];
static uint8_t pktBuf[2][PACKET_BYTES] __attribute__((aligned(4)));
static int db;

static void init_video(uint8_t r, uint8_t g, uint8_t b) {
    ResetGraph(0);
    SetDispMask(0);

    // Clear both framebuffers and any previous program's offscreen data.
    // GP0 fill widths and heights cannot encode all 1024x512 words at once.
    FILL tiles[4];
    for (int i = 0; i < 4; ++i) {
        FILL *p = &tiles[i];
        setFill(p);
        setXY0(p, (i & 1) * 512, (i >> 1) * 256);
        setWH(p, 512, 256);
        setRGB0(p, 0, 0, 0);
        if (i == 3) termPrim(p);
        else catPrim(p, p + 1);
    }
    DrawOTag((const uint32_t *)tiles);
    DrawSync(0);

    for (int i = 0; i < 2; ++i) {
        SetDefDispEnv(&disp[i], 0, i * SCREEN_H, SCREEN_W, SCREEN_H);
        SetDefDrawEnv(&draw[i], 0, (1 - i) * SCREEN_H, SCREEN_W, SCREEN_H);
        draw[i].isbg = 1;
        draw[i].dtd = 1;
        setRGB0(&draw[i], r, g, b);
    }
}

static void present(void) {
    DrawSync(0);
    VSync(0);
    PutDispEnv(&disp[db]);
    PutDrawEnv(&draw[db]);
    DrawOTag(&ot[db][OT_LEN - 1]);
    db ^= 1;
}
