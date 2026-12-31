/** Whether the sun is below the horizon at a place, for the "Sunset to sunrise" appearance (accurate to a few minutes). */
export function isNight(now: Date, latitude: number, longitude: number): boolean {
  const rad = Math.PI / 180;
  const days = now.getTime() / 86_400_000 - 10957.5; // since 1 Jan 2000, 12:00 UTC
  const anomaly = (357.529 + 0.98560028 * days) * rad;
  const lambda = (280.459 + 0.98564736 * days + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * rad;
  const tilt = 23.439 * rad;
  const declination = Math.asin(Math.sin(tilt) * Math.sin(lambda));
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(lambda), Math.cos(lambda));
  const sidereal = (280.46061837 + 360.98564736629 * days + longitude) * rad;
  const altitude = Math.asin(Math.sin(latitude * rad) * Math.sin(declination) + Math.cos(latitude * rad) * Math.cos(declination) * Math.cos(sidereal - ascension));
  return altitude < -0.833 * rad;
}
