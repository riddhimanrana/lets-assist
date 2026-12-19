import type { DiscoveredProject } from "../project-view/types";

export type MapPoint = { lat: number; lng: number };
export type ProjectPin = {
  project: DiscoveredProject;
  position: MapPoint;
};
export const METERS_PER_MILE = 1609.344;

export function projectPins(projects: readonly DiscoveredProject[]) {
  return projects.flatMap<ProjectPin>((project) => {
    const point = project.location_data?.coordinates;
    if (
      !point ||
      !Number.isFinite(point.latitude) ||
      !Number.isFinite(point.longitude) ||
      Math.abs(point.latitude) > 90 ||
      Math.abs(point.longitude) > 180
    )
      return [];
    return [
      { project, position: { lat: point.latitude, lng: point.longitude } },
    ];
  });
}

function distanceMeters(a: MapPoint, b: MapPoint) {
  const radians = Math.PI / 180;
  const lat = Math.sin(((b.lat - a.lat) * radians) / 2);
  const lng = Math.sin(((b.lng - a.lng) * radians) / 2);
  const h =
    lat * lat +
    Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * lng * lng;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function pinsWithinRadius(
  pins: ProjectPin[],
  origin: MapPoint | null,
  miles: number,
) {
  return origin
    ? pins.filter(
        (pin) =>
          distanceMeters(origin, pin.position) <= miles * METERS_PER_MILE,
      )
    : pins;
}
