/**
 * Sunset for a place and a date, worked out here rather than asked of any
 * service (smart planner brief, 12 Dec: "until sunset" ends at the real sunset
 * for that date and city). The NOAA solar calculator's formulas, good to about
 * a minute away from the poles, which is far finer than an itinerary needs.
 */

const rad = (deg) => (deg * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

/**
 * Minutes after local midnight at which the sun sets at (lat, lng) on
 * `isoDate` ("YYYY-MM-DD"), for a place whose clocks are `offsetMinutes`
 * ahead of UTC (330 for India). Null when the sun does not set that day (polar
 * summer or winter) or the input is unusable.
 */
const sunsetMinutes = ({ lat, lng, isoDate, offsetMinutes }) => {
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(offsetMinutes)) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate ?? ''));
  if (!match) return null;
  // Julian day at local noon, then Julian centuries since J2000.
  const noonUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12) - offsetMinutes * 60000;
  const julianDay = noonUtc / 86400000 + 2440587.5;
  const t = (julianDay - 2451545) / 36525;

  const meanLong = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const meanAnomaly = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const center =
    Math.sin(rad(meanAnomaly)) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(rad(2 * meanAnomaly)) * (0.019993 - 0.000101 * t) +
    Math.sin(rad(3 * meanAnomaly)) * 0.000289;
  const trueLong = meanLong + center;
  const omega = 125.04 - 1934.136 * t;
  const apparentLong = trueLong - 0.00569 - 0.00478 * Math.sin(rad(omega));
  const meanObliquity = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const obliquity = meanObliquity + 0.00256 * Math.cos(rad(omega));
  const declination = deg(Math.asin(Math.sin(rad(obliquity)) * Math.sin(rad(apparentLong))));

  const y = Math.tan(rad(obliquity / 2)) ** 2;
  const equationOfTime =
    4 *
    deg(
      y * Math.sin(2 * rad(meanLong)) -
        2 * eccentricity * Math.sin(rad(meanAnomaly)) +
        4 * eccentricity * y * Math.sin(rad(meanAnomaly)) * Math.cos(2 * rad(meanLong)) -
        0.5 * y * y * Math.sin(4 * rad(meanLong)) -
        1.25 * eccentricity * eccentricity * Math.sin(2 * rad(meanAnomaly))
    );

  // The sun's centre 0.833 degrees below the horizon: refraction and its radius.
  const cosHourAngle =
    Math.cos(rad(90.833)) / (Math.cos(rad(lat)) * Math.cos(rad(declination))) - Math.tan(rad(lat)) * Math.tan(rad(declination));
  if (cosHourAngle < -1 || cosHourAngle > 1) return null;
  const hourAngle = deg(Math.acos(cosHourAngle));

  const solarNoon = 720 - 4 * lng - equationOfTime + offsetMinutes;
  const sunset = solarNoon + 4 * hourAngle;
  return Math.round(((sunset % 1440) + 1440) % 1440);
};

module.exports = { sunsetMinutes };
