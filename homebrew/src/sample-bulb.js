// Power-eight Mandelbulb. Generate a compact radial lookup table rather
// than evaluating transcendental functions on every PS1 frame. Run
// node homebrew/src/sample-bulb.js to reproduce the table in generators.h.
function inside(cx, cy, cz) {
  let x = cx, y = cy, z = cz;
  for (let step = 0; step < 12; ++step) {
    const radius = Math.hypot(x,y,z);
    if (radius > 2) return false;
    const power = radius ** 8;
    const theta = 8 * Math.acos(z / radius);
    const phi = 8 * Math.atan2(y,x);
    x = cx + power * Math.sin(theta) * Math.cos(phi);
    y = cy + power * Math.sin(theta) * Math.sin(phi);
    z = cz + power * Math.cos(theta);
  }
  return true;
}

// Rotation by 2*pi/7 and conjugation preserve the escape radius. Only
// the first pi/7 wedge needs to be stored for 70 sectors around the bulb.
for (let row = 0; row <= 26; ++row) {
  const theta = Math.PI * row / 26;
  const values = [];
  for (let column = 0; column <= 5; ++column) {
    const phi = Math.PI * column / 35;
    let r = 238;
    while (r && !inside(
      Math.sin(theta)*Math.cos(phi)*r/200,
      Math.sin(theta)*Math.sin(phi)*r/200,
      Math.cos(theta)*r/200
    )) r--;
    values.push(r);
  }
  console.log('    {' + values.join(',') + '},');
}
