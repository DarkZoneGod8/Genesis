// Camera forward is (sin(yaw), cos(yaw)); Three.js screen-right is
// (-cos(yaw), sin(yaw)) for the camera's +Y up vector.
export function movementVector(forward, sideways, yaw) {
  return {
    x: Math.sin(yaw) * forward - Math.cos(yaw) * sideways,
    z: Math.cos(yaw) * forward + Math.sin(yaw) * sideways,
  };
}
