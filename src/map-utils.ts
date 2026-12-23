import { MapData } from './map-data';

/**
 * Where a coordinate lies on a map image, in percent of its width and height from the top left.
 *
 * @param lat Latitude
 * @param lon Longitude
 * @param mapData Map data containing bounds and padding
 */
export function pinPercent(lat: number, lon: number, { bounds, padding }: MapData): { x: number; y: number } {
  const xNorm = (lon - bounds.minLon) / (bounds.maxLon - bounds.minLon);
  const yNorm = (lat - bounds.minLat) / (bounds.maxLat - bounds.minLat);

  return {
    x: padding.left + xNorm * (100 - padding.left - padding.right),
    // y is inverted: a higher latitude is higher up on the image
    y: padding.top + (1 - yNorm) * (100 - padding.top - padding.bottom),
  };
}
