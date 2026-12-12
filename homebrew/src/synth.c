// SCPH-ROT Video Synth. Standalone PS-X EXE with its own Lua control block.
#include <stddef.h>
#include <stdint.h>
#include "video.h"
#include <psxgte.h>

#define CTRL_ADDR 0x801E0000
#define SYNTH_MAGIC 0x53594E33u  // SYN3

typedef struct {
    volatile uint32_t signature;
    volatile int32_t mode, speed, warp, symmetry, hue, trails, response;
    volatile int32_t bass, mid, high, beat;
    volatile uint32_t audioTick;
    volatile int32_t tear, drop, crush, slip, splice, echo;
    volatile int32_t routes[8];
} SynthControl;

_Static_assert(offsetof(SynthControl, mode) == 1 * 4, "Lua synth mode offset");
_Static_assert(offsetof(SynthControl, audioTick) == 12 * 4, "Lua synth audio tick offset");
_Static_assert(offsetof(SynthControl, tear) == 13 * 4, "Lua synth effects offset");
_Static_assert(offsetof(SynthControl, routes) == 19 * 4, "Lua synth routes offset");

#include "synth.h"

int main(void) {
    SynthControl *ctrl = (SynthControl *)CTRL_ADDR;
    ctrl->signature = 0;
    init_video(0, 0, 0);
    InitGeom();
    synth_init(ctrl);
    SetDispMask(1);

    while (1) {
        ClearOTagR(ot[db], OT_LEN);
        synth_draw(ctrl);
        present();
    }
}
