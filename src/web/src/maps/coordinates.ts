/** Rendering-only conversion. The API and PostgreSQL retain WGS84 coordinates. */
export type Coordinate = [number, number]
const PI = Math.PI
const A = 6378245
const EE = 0.00669342162296594323

export function wgs84ToBd09([lng, lat]: Coordinate): Coordinate {
  // Baidu's overseas basemap uses WGS84. Do not offset European/demo tracks.
  if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) return [lng, lat]
  const x = lng - 105, y = lat - 35
  let dLat = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
  dLat += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3
  dLat += (20 * Math.sin(y * PI) + 40 * Math.sin(y / 3 * PI)) * 2 / 3
  dLat += (160 * Math.sin(y / 12 * PI) + 320 * Math.sin(y * PI / 30)) * 2 / 3
  let dLng = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
  dLng += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3
  dLng += (20 * Math.sin(x * PI) + 40 * Math.sin(x / 3 * PI)) * 2 / 3
  dLng += (150 * Math.sin(x / 12 * PI) + 300 * Math.sin(x / 30 * PI)) * 2 / 3
  const radLat = lat / 180 * PI
  const magic = 1 - EE * Math.sin(radLat) ** 2
  const sqrtMagic = Math.sqrt(magic)
  const gcjLat = lat + dLat * 180 / ((A * (1 - EE)) / (magic * sqrtMagic) * PI)
  const gcjLng = lng + dLng * 180 / (A / sqrtMagic * Math.cos(radLat) * PI)
  const z = Math.sqrt(gcjLng ** 2 + gcjLat ** 2) + 0.00002 * Math.sin(gcjLat * PI * 3000 / 180)
  const theta = Math.atan2(gcjLat, gcjLng) + 0.000003 * Math.cos(gcjLng * PI * 3000 / 180)
  return [z * Math.cos(theta) + 0.0065, z * Math.sin(theta) + 0.006]
}
