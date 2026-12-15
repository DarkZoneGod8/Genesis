export const DEFAULT_GEOGRAPHY = {
  seed: '17', terrainVersion: 3, continentalScale: 192, seaLevel: 4900, moistureScale: 56,
  roughness: 700, verticalScale: 96, climbAngle: 43,
};
export const MOUNTAIN_DEMO = {
  ...DEFAULT_GEOGRAPHY, seed: '8', continentalScale: 256, verticalScale: 136,
};
export const MOUNTAIN_SPAWN = { x: 36.5, z: 58.5, yaw: Math.PI };

export function geographyParams(settings) {
  return {
    terrain: '1', terrain_version: settings.terrainVersion, sea_level: settings.seaLevel,
    continental_scale: settings.continentalScale, terrain_roughness: settings.roughness,
    moisture_scale: settings.moistureScale, fertility_multiplier: '1000',
  };
}
