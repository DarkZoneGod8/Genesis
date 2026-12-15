// Camera forward is (sin(yaw), cos(yaw)); Three.js screen-right is
// (-cos(yaw), sin(yaw)) for the camera's +Y up vector.
export function movementVector(forward, sideways, yaw) {
  return {
    x: Math.sin(yaw) * forward - Math.cos(yaw) * sideways,
    z: Math.cos(yaw) * forward + Math.sin(yaw) * sideways,
  };
}

export const PHYSICS_STEP = 1 / 120;
const GRAVITY = 22;
const JUMP_SPEED = 6.8;

export function stepPlayer(body, input, surface, maxClimb, onMissing) {
  const dt = PHYSICS_STEP;
  const from = surface.sample(body.x, body.z);
  if (!from?.passable) return;
  if (input.jump && body.grounded && Math.hypot(from.dx, from.dz) <= maxClimb) {
    body.vy = JUMP_SPEED;
    body.grounded = false;
  }

  // Steep faces support impacts, then slide the controller toward lower ground.
  const grade = Math.hypot(from.dx, from.dz);
  const slide = body.grounded && grade > maxClimb ? 3 / grade : 0;
  // Remove uphill pressure while sliding so held keys cannot pin the body.
  const pressure = slide ? Math.max(0,input.vx*from.dx+input.vz*from.dz)/(grade*grade) : 0;
  const dx = (input.vx - from.dx * (slide+pressure)) * dt;
  const dz = (input.vz - from.dz * (slide+pressure)) * dt;
  let ground = from;
  function move(x, z) {
    const next = surface.sample(x, z);
    if (!next) { onMissing?.(x, z); return false; }
    if (!next.passable || surface.blocked?.(x,z,body.y)) return false;
    if (body.grounded && next.height-ground.height>.32) return false;
    const steep = Math.hypot(next.dx, next.dz) > maxClimb;
    const climbs = next.height > ground.height + 1e-6;
    if ((steep && climbs && (body.grounded || body.y <= next.height)) ||
      (!body.grounded && next.height > body.y && body.vy <= 0)) return false;
    body.x = x;
    body.z = z;
    ground = next;
    return true;
  }

  if ((dx || dz) && !move(body.x + dx, body.z + dz)) {
    const face = surface.sample(body.x+dx,body.z+dz);
    if (dx && dz) {
      move(body.x + dx, body.z);
      move(body.x, body.z + dz);
    } else if (face?.passable && Math.hypot(face.dx,face.dz)>maxClimb) {
      const along = (dx*face.dz-dz*face.dx)/(face.dx**2+face.dz**2);
      move(body.x+along*face.dz,body.z-along*face.dx);
    }
  }
  if (body.grounded && (Math.hypot(ground.dx, ground.dz) <= maxClimb || ground.height >= body.y)) {
    body.y = ground.height;
    return;
  }
  body.grounded = false;
  body.vy -= GRAVITY * dt;
  const ceiling=surface.ceiling?.(body.x,body.z,body.y) ?? Infinity;
  body.y += body.vy * dt;
  if (body.y>ceiling) {body.y=ceiling;body.vy=0;}
  if (body.y <= ground.height) {
    body.y = ground.height;
    body.vy = 0;
    body.grounded = true;
  }
}

export function keyboardMotion(keys, yaw) {
  const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
  const sideways = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
  const length = Math.max(1, Math.hypot(forward, sideways));
  const speed = keys.has('KeyR') || keys.has('ShiftLeft') || keys.has('ShiftRight') ? 6.2 : 3.7;
  const motion = movementVector(forward / length, sideways / length, yaw);
  return {vx: motion.x * speed, vz: motion.z * speed, speed};
}
