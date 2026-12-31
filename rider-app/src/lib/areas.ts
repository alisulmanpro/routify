/** Screen points of a finger-drawn area as map coordinates (the map is flat and not rotated, areas are small). */
export type Point = { latitude: number; longitude: number };
type Bounds = { northEast: Point; southWest: Point };

export function toCoordinate(x: number, y: number, size: { width: number; height: number }, { northEast, southWest }: Bounds): Point {
  return {
    latitude: northEast.latitude - (y / size.height) * (northEast.latitude - southWest.latitude),
    longitude: southWest.longitude + (x / size.width) * (northEast.longitude - southWest.longitude),
  };
}
