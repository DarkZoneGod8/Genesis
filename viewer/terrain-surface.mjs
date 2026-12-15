// The Rust bridge supplies a (side + 1)² grid including stable boundary vertices.
export class TerrainSurface {
  constructor(side, seaLevel, verticalScale) {
    this.side = side;
    this.seaLevel = seaLevel;
    this.verticalScale = verticalScale;
    this.chunks = new Map();
  }

  has(x, z) {
    return this.chunks.has(`${x},${z}`);
  }

  add(chunk) {
    const heights = Float32Array.from(chunk.corners,
      (height) => (height - this.seaLevel) * this.verticalScale / 10000);
    this.chunks.set(`${chunk.x},${chunk.y}`, { ...chunk, heights });
  }

  sample(x, z, bare = false) {
    const tx = Math.floor(x), tz = Math.floor(z), side = this.side;
    const cx = Math.floor(tx / side), cz = Math.floor(tz / side);
    const chunk = this.chunks.get(`${cx},${cz}`);
    if (!chunk) return null;
    const lx = tx - cx * side, lz = tz - cz * side;
    const i = lz * (side + 1) + lx;
    const { heights } = chunk;
    const a = heights[i], b = heights[i + 1], d = heights[i + side + 1], c = heights[i + side + 2];
    const fx = x - tx, fz = z - tz;
    // Split NW–SE, matching tileTriangles and the rendered triangle planes.
    const dx = fx >= fz ? b - a : c - d;
    const dz = fx >= fz ? c - b : d - a;
    const terrain = chunk.terrain[lz * side + lx];
    for (const p of bare ? [] : this.structures ?? []) {
      if ((p.kind==='floor' || p.kind==='foundation') && Math.abs(x-p.x)<=1 && Math.abs(z-p.z)<=1) {
        return {height:p.y+p.size[1],dx:0,dz:0,terrain,passable:terrain>=2};
      }
    }
    return { height: a + fx * dx + fz * dz, dx, dz, terrain, passable: terrain >= 2 };
  }
}

export const tileTriangles = [0, 2, 1, 0, 3, 2];
export const slopeDegrees = ({ dx, dz }) => Math.atan(Math.hypot(dx, dz)) * 180 / Math.PI;

export function cameraPose(mode, position, yaw, pitch, surface) {
  const { x, y, z } = position;
  const eye = { x, y: y + 1.5, z };
  const forward = { x: Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: Math.cos(yaw) * Math.cos(pitch) };
  if (mode === 'first') return {
    position: eye, target: { x: x + forward.x, y: eye.y + forward.y, z: z + forward.z }, showPlayer: false,
  };
  if (mode === 'overhead') return {
    position: { x: x - Math.sin(yaw) * 0.45, y: y + 31, z: z - Math.cos(yaw) * 0.45 },
    target: { x, y, z }, showPlayer: true,
  };
  const boom = { x: -5.2 * forward.x, y: 1.45 - 5.2 * forward.y, z: -5.2 * forward.z };
  const pointAt = (t) => ({ x: x + boom.x * t, y: eye.y + boom.y * t, z: z + boom.z * t });
  const steps = Math.ceil(Math.hypot(boom.x, boom.y, boom.z) / 0.12);
  let safe = eye;
  for (let i = 1; i <= steps; i++) {
    const point = pointAt(i / steps);
    const ground = surface.sample(point.x, point.z);
    if (ground && point.y < Math.max(ground.height, ground.passable ? -Infinity : 0) + 0.24) break;
    safe = point;
  }
  if (safe === eye) return cameraPose('first', position, yaw, pitch, surface);
  return { position: safe, target: eye, showPlayer: Math.hypot(safe.x - x, safe.z - z) > 0.55 };
}
