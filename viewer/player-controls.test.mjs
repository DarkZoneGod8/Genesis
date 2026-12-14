import assert from 'node:assert/strict';
import { test } from 'node:test';
import { movementVector } from './player-controls.mjs';

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);

test('WASD maps forward and strafe to camera-relative directions', () => {
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2, 0.73]) {
    const forward = movementVector(1, 0, yaw);
    const right = movementVector(0, 1, yaw);
    const left = movementVector(0, -1, yaw);

    close(forward.x, Math.sin(yaw));
    close(forward.z, Math.cos(yaw));
    close(right.x, -Math.cos(yaw));
    close(right.z, Math.sin(yaw));
    close(left.x, Math.cos(yaw));
    close(left.z, -Math.sin(yaw));
    close(forward.x * right.x + forward.z * right.z, 0);
  }
});
