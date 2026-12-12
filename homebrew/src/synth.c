// SCPH-ROT Video Synth. Standalone PS-X EXE with its own Lua control block.
#include <stddef.h>
#include <stdint.h>
// The two generators have separate 2048-entry ranges. Additional layers
// hold GPU state changes, feedback and the final composite.
#define OT_LEN 4352
#define PACKET_BYTES 262144
#include "video.h"
#include <psxgte.h>
#include <inline_c.h>

#define CTRL_ADDR 0x801E0000
#define SYNTH_MAGIC 0x53594E34u  // SYN4

typedef struct {
    volatile uint32_t signature;
    volatile int32_t mode, speed, warp, symmetry, hue, trails, response;
    volatile int32_t bass, mid, high, beat;
    volatile uint32_t audioTick;
    volatile int32_t tear, drop, crush, slip, splice, echo;
    volatile int32_t routes[8];
    volatile int32_t layer, blend, opacity, layerSpeed, layerHue;
    volatile int32_t zoom, rotate, decay, shift, displace, material;
    volatile int32_t lfo1, lfo2, attack, release, layerWarp;
    volatile int32_t meters[5];
} SynthControl;

_Static_assert(offsetof(SynthControl, mode) == 1 * 4, "Lua synth mode offset");
_Static_assert(offsetof(SynthControl, audioTick) == 12 * 4, "Lua synth audio tick offset");
_Static_assert(offsetof(SynthControl, tear) == 13 * 4, "Lua synth effects offset");
_Static_assert(offsetof(SynthControl, routes) == 19 * 4, "Lua synth routes offset");
_Static_assert(offsetof(SynthControl, layer) == 27 * 4, "Lua layer offset");
_Static_assert(offsetof(SynthControl, layerWarp) == 42 * 4, "Lua layer warp offset");
_Static_assert(offsetof(SynthControl, meters) == 43 * 4, "Lua modulation meters offset");

#include "synth.h"

int main(void) {
    SynthControl *ctrl = (SynthControl *)CTRL_ADDR;
    ctrl->signature = 0;
    init_video(0, 0, 0);
    InitGeom();
    gte_SetGeomOffset(SCREEN_W/2, SCREEN_H/2);
    gte_SetGeomScreen(512);
    synth_init(ctrl);
    SetDispMask(1);

    while (1) {
        ClearOTagR(ot[db], OT_LEN);
        synth_draw(ctrl);
        present();
    }
}
