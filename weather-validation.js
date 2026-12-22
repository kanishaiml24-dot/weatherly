(function (root) {
  "use strict";

  const MIN_DATE = "1940-01-01";
  const ARCHIVE_LAG_DAYS = 5;

  function parseDate(value) {
    if (!value) return { valid: false, error: "Choose a date." };
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return { valid: false, error: "Enter a valid date." };

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return { valid: false, error: "Enter a valid date." };
    }
    return { valid: true, date };
  }

  function dateError(value, maxDate) {
    const parsed = parseDate(value);
    if (!parsed.valid) return parsed.error;
    if (value < MIN_DATE) return `Choose a date on or after ${MIN_DATE}.`;
    if (value > maxDate) return `Choose a date on or before ${maxDate}.`;
    return "";
  }

  function addDays(value, days) {
    const date = typeof value === "string"
      ? new Date(`${value}T12:00:00Z`)
      : new Date(value);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  function locationDate(timestamp, timeZone) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(new Date(timestamp));
    const values = Object.fromEntries(
      parts
        .filter(part => part.type !== "literal")
        .map(part => [part.type, part.value])
    );
    return `${values.year}-${values.month}-${values.day}`;
  }

  function getMaxDate(timestamp, timeZone, lagDays) {
    return addDays(locationDate(timestamp, timeZone), -lagDays);
  }

  function getTimeBounds() {
    return { min: "00:00", max: "23:00" };
  }

  function hour12To24(hour12, period) {
    const hour = Number(hour12);
    if (!Number.isInteger(hour) || hour < 1 || hour > 12 ||
        (period !== "AM" && period !== "PM")) return null;
    return (hour % 12) + (period === "PM" ? 12 : 0);
  }

  function validateRange(start, end, type, timestamp, timeZone, lagDays) {
    const maxDate = getMaxDate(timestamp, timeZone, lagDays);
    const startError = dateError(start, maxDate);
    const endError = dateError(end, maxDate);
    const errors = { start: startError, end: endError };
    let valid = !startError && !endError;

    if (valid && end < start) {
      errors.end = "End date must be on or after the start date.";
      valid = false;
    }

    if (valid) {
      const startParsed = parseDate(start).date;
      const endParsed = parseDate(end).date;
      const days = (endParsed - startParsed) / 86400000 + 1;
      const maximum = type === "hourly" ? 92 : 366;
      if (days > maximum) {
        errors.start = type === "daily"
          ? `Daily ranges may not exceed ${maximum} days.`
          : `Hourly ranges may not exceed ${maximum} days.`;
        valid = false;
      }
    }

    return { valid, errors, maxDate };
  }

  function validateMoment(dateValue, timeValue, timestamp, timeZone, lagDays) {
    if (!dateValue) return { valid: false, error: "Choose a date." };
    const maxDate = getMaxDate(timestamp, timeZone, lagDays);
    const dateMessage = dateError(dateValue, maxDate);
    if (dateMessage) return { valid: false, error: dateMessage };

    if (!timeValue) return { valid: false, error: "Choose a local time." };
    const timeMatch = /^([01]\d|2[0-3]):00$/.exec(timeValue);
    if (!timeMatch) return { valid: false, error: "Choose an hour ending in :00." };

    if (dateValue === maxDate) {
      const bounds = getTimeBounds(dateValue, timestamp, timeZone, lagDays);
      if (timeValue > bounds.max) {
        return { valid: false, error: `Choose a time on or before ${bounds.max}.` };
      }
    }
    return { valid: true, error: "" };
  }

  /* -------------------- Phase 2: Data Validation & Quality Checks -------------------- */
  function isFiniteNum(value) {
    return value != null && value !== "" && typeof value !== "boolean" && Number.isFinite(Number(value));
  }

  function validCoordinates(latitude, longitude) {
    if (!isFiniteNum(latitude) || !isFiniteNum(longitude)) return false;
    const lat = Number(latitude);
    const lon = Number(longitude);
    return Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  }

  function validateProviderLocation(data, latitude, longitude) {
    if (!data || typeof data !== "object") {
      throw new Error("The weather provider returned an invalid payload.");
    }
    const lat = Number(data.latitude);
    const lon = Number(data.longitude);
    const timezone = data.timezone;
    if (!validCoordinates(lat, lon) ||
        Math.abs(lat - Number(latitude)) > 1 ||
        Math.abs(lon - Number(longitude)) > 1) {
      throw new Error("The weather provider returned coordinates that do not match the selected location.");
    }
    if (typeof timezone !== "string" || !timezone) {
      throw new Error("The weather provider did not return a valid timezone.");
    }
    try {
      new Intl.DateTimeFormat("en", { timeZone: timezone });
    } catch {
      throw new Error("The weather provider returned an unsupported timezone.");
    }
  }

  function validateUnits(actual, required, label) {
    for (const [field, expected] of Object.entries(required)) {
      if (actual?.[field] !== expected) {
        throw new Error(`${label} reported an unexpected unit for ${field}; expected ${expected}.`);
      }
    }
  }

  function validateNumericRanges(series, ranges, label) {
    for (const [field, [minimum, maximum]] of Object.entries(ranges)) {
      const values = series?.[field];
      if (Array.isArray(values)) {
        if (values.some(value => value != null && (!isFiniteNum(value) || Number(value) < minimum || Number(value) > maximum))) {
          throw new Error(`${label} returned an out-of-range value for ${field}.`);
        }
      } else if (series && Object.prototype.hasOwnProperty.call(series, field)) {
        const value = series[field];
        if (value != null && (!isFiniteNum(value) || Number(value) < minimum || Number(value) > maximum)) {
          throw new Error(`${label} returned an out-of-range value for ${field}.`);
        }
      }
    }
  }

  function detectDuplicateTimestamps(times) {
    if (!Array.isArray(times)) return { hasDuplicates: false, duplicateCount: 0, nonMonotonicCount: 0 };
    const seen = new Set();
    let duplicateCount = 0;
    let nonMonotonicCount = 0;
    for (let i = 0; i < times.length; i++) {
      const t = Number(times[i]);
      if (!isFiniteNum(times[i])) {
        nonMonotonicCount++;
        continue;
      }
      if (seen.has(t)) duplicateCount++;
      seen.add(t);
      if (i > 0 && isFiniteNum(times[i - 1]) && t <= Number(times[i - 1])) {
        nonMonotonicCount++;
      }
    }
    return {
      hasDuplicates: duplicateCount > 0,
      duplicateCount,
      nonMonotonicCount
    };
  }

  function hasAlignedSeries(series, keys) {
    if (!Array.isArray(series?.time) || !series.time.length) return false;
    for (let i = 0; i < series.time.length; i++) {
      const time = Number(series.time[i]);
      if (series.time[i] == null || !Number.isFinite(time) ||
          (i > 0 && time <= Number(series.time[i - 1]))) {
        return false;
      }
    }
    return keys.every(key =>
      Array.isArray(series[key]) &&
      series[key].length === series.time.length &&
      series[key].every(value => value == null || (typeof value === "number" && Number.isFinite(value)))
    );
  }

  function assessSeriesCompleteness(values) {
    if (!Array.isArray(values) || !values.length) {
      return { total: 0, valid: 0, missing: 0, ratio: 0, complete: false, status: "Unavailable" };
    }
    const total = values.length;
    const valid = values.filter(v => isFiniteNum(v)).length;
    const missing = total - valid;
    const ratio = valid / total;
    const status = valid === 0 ? "Unavailable" : missing === 0 ? "Complete" : "Partial";
    return { total, valid, missing, ratio, complete: missing === 0, status };
  }

  function checkStaleness(timestampSeconds, nowMs = Date.now(), maxAgeHours = 6) {
    if (!isFiniteNum(timestampSeconds)) {
      return {
        validTimestamp: false,
        ageHours: null,
        isStale: true,
        isFutureSkewed: false,
        statusLabel: "Timestamp unavailable"
      };
    }
    const ageHours = (Number(nowMs) / 1000 - Number(timestampSeconds)) / 3600;
    const isStale = ageHours > maxAgeHours;
    const isFutureSkewed = ageHours < -3;
    let statusLabel = `Fresh (${ageHours.toFixed(1)}h from report time)`;
    if (isFutureSkewed) {
      statusLabel = `Timestamp ahead of clock by ${Math.abs(ageHours).toFixed(1)}h`;
    } else if (isStale) {
      statusLabel = `Potentially stale (${ageHours.toFixed(1)}h old; threshold ${maxAgeHours}h)`;
    }
    return {
      validTimestamp: true,
      ageHours,
      isStale: isStale || isFutureSkewed,
      isFutureSkewed,
      statusLabel
    };
  }

  function detectForecastInconsistencies(forecast) {
    const issues = [];
    const c = forecast?.current || {};
    const h = forecast?.hourly || {};
    const d = forecast?.daily || {};

    if (isFiniteNum(c.rain) && isFiniteNum(c.precipitation) && Number(c.rain) > Number(c.precipitation) + 0.1) {
      issues.push(`Current rain (${c.rain} mm) exceeds total precipitation (${c.precipitation} mm).`);
    }
    if (isFiniteNum(c.wind_gusts_10m) && isFiniteNum(c.wind_speed_10m) && Number(c.wind_gusts_10m) < Number(c.wind_speed_10m) * 0.8) {
      issues.push(`Current wind gusts (${c.wind_gusts_10m} km/h) are notably below sustained wind (${c.wind_speed_10m} km/h).`);
    }

    if (Array.isArray(h.time)) {
      let dewAboveTempCount = 0;
      let gustBelowWindCount = 0;
      for (let i = 0; i < h.time.length; i++) {
        const t = h.temperature_2m?.[i];
        const td = h.dew_point_2m?.[i];
        if (isFiniteNum(t) && isFiniteNum(td) && Number(td) > Number(t) + 0.5) {
          dewAboveTempCount++;
        }
        const ws = h.wind_speed_10m?.[i];
        const wg = h.wind_gusts_10m?.[i];
        if (isFiniteNum(ws) && isFiniteNum(wg) && Number(wg) < Number(ws) * 0.8) {
          gustBelowWindCount++;
        }
      }
      if (dewAboveTempCount > 0) {
        issues.push(`Hourly dew point exceeds air temperature by >0.5°C in ${dewAboveTempCount} hourly step(s).`);
      }
      if (gustBelowWindCount > 0) {
        issues.push(`Hourly wind gusts fall notably below sustained wind in ${gustBelowWindCount} hourly step(s).`);
      }
    }

    if (Array.isArray(d.time)) {
      let sunOrderIssues = 0;
      for (let i = 0; i < d.time.length; i++) {
        const rise = d.sunrise?.[i];
        const set = d.sunset?.[i];
        if (isFiniteNum(rise) && isFiniteNum(set) && Number(rise) >= Number(set)) {
          sunOrderIssues++;
        }
      }
      if (sunOrderIssues > 0) {
        issues.push(`Sunrise timestamp is not before sunset in ${sunOrderIssues} daily record(s).`);
      }
    }

    return issues;
  }

  function validateForecastDataset(forecast, expectedLat, expectedLon, nowMs = Date.now()) {
    const errors = [];
    const warnings = [];
    const checks = [];

    if (!forecast || typeof forecast !== "object" || !forecast.current || !forecast.hourly || !forecast.daily) {
      return {
        valid: false,
        errors: ["Forecast payload is missing required current, hourly, or daily sections."],
        warnings: [],
        checks: [{ name: "API Payload Schema", status: "fail", detail: "Missing required top-level forecast sections." }],
        availability: {},
        staleness: checkStaleness(null, nowMs, 6)
      };
    }

    try {
      validateProviderLocation(forecast, expectedLat, expectedLon);
      checks.push({ name: "Coordinates & Timezone", status: "pass", detail: `Verified (${Number(forecast.latitude).toFixed(3)}, ${Number(forecast.longitude).toFixed(3)}) · ${forecast.timezone}` });
    } catch (e) {
      errors.push(e.message);
      checks.push({ name: "Coordinates & Timezone", status: "fail", detail: e.message });
    }

    const dupHourly = detectDuplicateTimestamps(forecast.hourly.time);
    const dupDaily = detectDuplicateTimestamps(forecast.daily.time);
    if (dupHourly.hasDuplicates || dupHourly.nonMonotonicCount > 0 || dupDaily.hasDuplicates || dupDaily.nonMonotonicCount > 0) {
      const msg = "Duplicate or non-monotonic timestamps detected in forecast series.";
      errors.push(msg);
      checks.push({ name: "Duplicate Record Guard", status: "fail", detail: msg });
    } else {
      checks.push({ name: "Duplicate Record Guard", status: "pass", detail: `Unique strictly increasing timestamps (${forecast.hourly.time.length} hourly, ${forecast.daily.time.length} daily)` });
    }

    try {
      validateUnits(forecast.current_units, {
        temperature_2m: "°C", apparent_temperature: "°C", relative_humidity_2m: "%",
        precipitation: "mm", wind_speed_10m: "km/h", pressure_msl: "hPa", cloud_cover: "%"
      }, "Current forecast");
      validateUnits(forecast.hourly_units, {
        temperature_2m: "°C", dew_point_2m: "°C", apparent_temperature: "°C",
        relative_humidity_2m: "%", precipitation: "mm", precipitation_probability: "%",
        wind_speed_10m: "km/h", pressure_msl: "hPa", cloud_cover: "%", visibility: "m"
      }, "Hourly forecast");
      validateUnits(forecast.daily_units, {
        temperature_2m_max: "°C", temperature_2m_min: "°C",
        precipitation_sum: "mm", precipitation_probability_max: "%", wind_speed_10m_max: "km/h"
      }, "Daily forecast");
      checks.push({ name: "Measurement Units", status: "pass", detail: "Metric baseline units verified (°C, km/h, mm, hPa, m, %)" });
    } catch (e) {
      errors.push(e.message);
      checks.push({ name: "Measurement Units", status: "fail", detail: e.message });
    }

    try {
      validateNumericRanges(forecast.current, {
        temperature_2m: [-100, 70], apparent_temperature: [-120, 80],
        relative_humidity_2m: [0, 100], precipitation: [0, 500],
        wind_speed_10m: [0, 400], wind_gusts_10m: [0, 500],
        wind_direction_10m: [0, 360], pressure_msl: [800, 1100],
        cloud_cover: [0, 100], visibility: [0, 100000], weather_code: [0, 99]
      }, "Current forecast");
      validateNumericRanges(forecast.hourly, {
        temperature_2m: [-100, 70], dew_point_2m: [-120, 70], apparent_temperature: [-120, 80],
        relative_humidity_2m: [0, 100], precipitation_probability: [0, 100],
        precipitation: [0, 500], pressure_msl: [800, 1100],
        cloud_cover: [0, 100], visibility: [0, 100000],
        wind_speed_10m: [0, 400], wind_gusts_10m: [0, 500],
        wind_direction_10m: [0, 360], uv_index: [0, 50], weather_code: [0, 99]
      }, "Hourly forecast");
      validateNumericRanges(forecast.daily, {
        temperature_2m_max: [-100, 70], temperature_2m_min: [-100, 70],
        precipitation_sum: [0, 5000], precipitation_probability_max: [0, 100],
        wind_speed_10m_max: [0, 400], wind_gusts_10m_max: [0, 500],
        uv_index_max: [0, 50], weather_code: [0, 99]
      }, "Daily forecast");
      for (let i = 0; i < forecast.daily.time.length; i++) {
        const minimum = forecast.daily.temperature_2m_min[i];
        const maximum = forecast.daily.temperature_2m_max[i];
        if (minimum != null && maximum != null && Number(minimum) > Number(maximum)) {
          throw new Error("The weather provider returned a daily minimum above its maximum.");
        }
      }
      checks.push({ name: "Physical Range Bounds", status: "pass", detail: "All numerical values within plausible meteorological bounds" });
    } catch (e) {
      errors.push(e.message);
      checks.push({ name: "Physical Range Bounds", status: "fail", detail: e.message });
    }

    const staleness = checkStaleness(forecast.current.time, nowMs, 6);
    if (staleness.isStale) {
      warnings.push(staleness.statusLabel);
      checks.push({ name: "Data Freshness", status: "warn", detail: staleness.statusLabel });
    } else {
      checks.push({ name: "Data Freshness", status: "pass", detail: staleness.statusLabel });
    }

    const inconsistencies = detectForecastInconsistencies(forecast);
    if (inconsistencies.length) {
      warnings.push(...inconsistencies);
      checks.push({ name: "Cross-Field Consistency", status: "warn", detail: inconsistencies.join(" ") });
    } else {
      checks.push({ name: "Cross-Field Consistency", status: "pass", detail: "No cross-variable physical contradictions detected" });
    }

    const hourlyTempAvail = assessSeriesCompleteness(forecast.hourly.temperature_2m);
    const hourlyPrecipAvail = assessSeriesCompleteness(forecast.hourly.precipitation);
    const hourlyWindAvail = assessSeriesCompleteness(forecast.hourly.wind_speed_10m);
    const hourlyHumAvail = assessSeriesCompleteness(forecast.hourly.relative_humidity_2m);
    const dailyTempAvail = assessSeriesCompleteness(forecast.daily.temperature_2m_max);

    const partialFields = [
      ["Hourly temperature", hourlyTempAvail],
      ["Hourly precipitation", hourlyPrecipAvail],
      ["Hourly wind", hourlyWindAvail],
      ["Hourly humidity", hourlyHumAvail],
      ["Daily forecast", dailyTempAvail]
    ].filter(([, stat]) => !stat.complete);

    if (partialFields.length) {
      const detail = partialFields.map(([label, stat]) => `${label}: ${stat.valid}/${stat.total}`).join("; ");
      warnings.push(`Missing/null samples detected (${detail}).`);
      checks.push({ name: "Null & Completeness Check", status: "warn", detail });
    } else {
      checks.push({ name: "Null & Completeness Check", status: "pass", detail: "No missing hourly or daily core values" });
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      checks,
      staleness,
      availability: {
        hourlyTemp: hourlyTempAvail,
        hourlyPrecip: hourlyPrecipAvail,
        hourlyWind: hourlyWindAvail,
        hourlyHumidity: hourlyHumAvail,
        daily: dailyTempAvail
      }
    };
  }

  function validateAirQualityDataset(data, expectedLat, expectedLon, nowMs = Date.now()) {
    if (!data || typeof data !== "object" || !data.current || !isFiniteNum(data.current.time)) {
      throw new Error("The air-quality service returned incomplete current readings.");
    }
    validateProviderLocation(data, expectedLat, expectedLon);
    const fields = ["us_aqi", "european_aqi", "pm2_5", "pm10", "ozone", "nitrogen_dioxide", "dust", "uv_index"];
    if (fields.some(k => data.current[k] != null && (!isFiniteNum(data.current[k]) || Number(data.current[k]) < 0))) {
      throw new Error("The air-quality service returned an invalid negative or non-numeric measurement.");
    }
    const staleness = checkStaleness(data.current.time, nowMs, 6);
    const presentCount = fields.filter(k => isFiniteNum(data.current[k])).length;
    return { valid: true, staleness, presentCount, totalFields: fields.length };
  }

  function computeEnsembleUncertainty(ensemble, startTimeSec, hoursCount = 24, daysCount = 7) {
    if (!ensemble?.hourly?.time?.length) return null;
    const h = ensemble.hourly;
    const memberKeys = prefix => Object.keys(h)
      .filter(k => k === prefix || new RegExp(`^${prefix}_member\\d+$`).test(k))
      .sort();

    const tempKeys = memberKeys("temperature_2m");
    const precipKeys = memberKeys("precipitation");
    const windKeys = memberKeys("wind_speed_10m");

    if (tempKeys.length < 2) return null;

    const times = h.time.map(Number);
    let startIdx = times.findIndex(t => t >= Number(startTimeSec));
    if (startIdx < 0) startIdx = 0;

    const calcStats = values => {
      if (!values.length) return null;
      const min = Math.min(...values);
      const max = Math.max(...values);
      const mean = values.reduce((s, v) => s + v, 0) / values.length;
      const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
      const stdDev = Math.sqrt(variance);
      return { min, max, mean, spread: max - min, stdDev, count: values.length };
    };

    const end24 = Math.min(times.length, startIdx + hoursCount);
    const tempSpreads24 = [];
    const precipSpreads24 = [];
    const windSpreads24 = [];
    let maxTempSpread24 = null;
    let maxTempSpread24Time = null;

    for (let i = startIdx; i < end24; i++) {
      const tVals = tempKeys.map(k => h[k]?.[i]).filter(isFiniteNum).map(Number);
      const tStat = calcStats(tVals);
      if (tStat) {
        tempSpreads24.push(tStat.spread);
        if (maxTempSpread24 == null || tStat.spread > maxTempSpread24) {
          maxTempSpread24 = tStat.spread;
          maxTempSpread24Time = times[i];
        }
      }
      if (precipKeys.length >= 2) {
        const pVals = precipKeys.map(k => h[k]?.[i]).filter(isFiniteNum).map(Number);
        const pStat = calcStats(pVals);
        if (pStat) precipSpreads24.push(pStat.spread);
      }
      if (windKeys.length >= 2) {
        const wVals = windKeys.map(k => h[k]?.[i]).filter(isFiniteNum).map(Number);
        const wStat = calcStats(wVals);
        if (wStat) windSpreads24.push(wStat.spread);
      }
    }

    const end7d = Math.min(times.length, startIdx + daysCount * 24);
    const tempSpreads7d = [];
    for (let i = startIdx; i < end7d; i++) {
      const tVals = tempKeys.map(k => h[k]?.[i]).filter(isFiniteNum).map(Number);
      const tStat = calcStats(tVals);
      if (tStat) tempSpreads7d.push(tStat.spread);
    }

    const avg = arr => arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null;
    const meanTempSpread24 = avg(tempSpreads24);
    const meanTempSpread7d = avg(tempSpreads7d);
    const maxPrecipSpread24 = precipSpreads24.length ? Math.max(...precipSpreads24) : null;
    const meanWindSpread24 = avg(windSpreads24);

    let confidence24h = "Unavailable";
    if (meanTempSpread24 != null) {
      confidence24h = meanTempSpread24 <= 2.0 ? "High agreement" : meanTempSpread24 <= 4.5 ? "Moderate spread" : "High uncertainty";
    }
    let confidence7d = "Unavailable";
    if (meanTempSpread7d != null) {
      confidence7d = meanTempSpread7d <= 3.0 ? "High agreement" : meanTempSpread7d <= 6.5 ? "Moderate spread" : "High uncertainty";
    }

    return {
      provider: "Open-Meteo Ensemble API (ICON Seamless EPS)",
      memberCount: tempKeys.length,
      meanTempSpread24hC: meanTempSpread24,
      maxTempSpread24hC: maxTempSpread24,
      maxTempSpread24hTime: maxTempSpread24Time,
      meanTempSpread7dC: meanTempSpread7d,
      maxPrecipSpread24hMm: maxPrecipSpread24,
      meanWindSpread24hKmh: meanWindSpread24,
      confidence24h,
      confidence7d
    };
  }

  function computeHistoricalBaselineComparison(baselineArchive, currentTempC, forecastDaily, timeZone) {
    const d = baselineArchive?.daily;
    if (!d?.time?.length || !forecastDaily?.time?.length) return null;

    const tz = baselineArchive.timezone || timeZone || "UTC";
    const refDate = locationDate(Number(forecastDaily.time[0]) * 1000, tz);
    const refMonth = Number(refDate.slice(5, 7));
    const refDoy = (() => {
      const dt = new Date(`${refDate}T12:00:00Z`);
      const start = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
      return Math.round((dt - start) / 86400000);
    })();

    const windowTemps = [];
    const windowMax = [];
    const windowMin = [];
    const windowPrecip = [];
    const windowWind = [];
    const windowHum = [];
    const yearsRepresented = new Set();

    for (let i = 0; i < d.time.length; i++) {
      const dateStr = locationDate(Number(d.time[i]) * 1000, tz);
      const dt = new Date(`${dateStr}T12:00:00Z`);
      const start = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
      const doy = Math.round((dt - start) / 86400000);
      const diff = Math.min(Math.abs(doy - refDoy), 365 - Math.abs(doy - refDoy));
      if (diff <= 3) {
        yearsRepresented.add(dateStr.slice(0, 4));
        if (isFiniteNum(d.temperature_2m_mean?.[i])) windowTemps.push(Number(d.temperature_2m_mean[i]));
        if (isFiniteNum(d.temperature_2m_max?.[i])) windowMax.push(Number(d.temperature_2m_max[i]));
        if (isFiniteNum(d.temperature_2m_min?.[i])) windowMin.push(Number(d.temperature_2m_min[i]));
        if (isFiniteNum(d.precipitation_sum?.[i])) windowPrecip.push(Number(d.precipitation_sum[i]));
        if (isFiniteNum(d.wind_speed_10m_max?.[i])) windowWind.push(Number(d.wind_speed_10m_max[i]));
        if (isFiniteNum(d.relative_humidity_2m_mean?.[i])) windowHum.push(Number(d.relative_humidity_2m_mean[i]));
      }
    }

    if (!windowTemps.length) return null;
    const avg = arr => arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null;

    const histMeanTempC = avg(windowTemps);
    const histMeanMaxC = avg(windowMax);
    const histMeanMinC = avg(windowMin);
    const histMeanDailyPrecipMm = avg(windowPrecip);
    const histMeanWindMaxKmh = avg(windowWind);
    const histMeanHumidityPct = avg(windowHum);

    const todayMaxC = isFiniteNum(forecastDaily.temperature_2m_max?.[0]) ? Number(forecastDaily.temperature_2m_max[0]) : null;
    const todayMinC = isFiniteNum(forecastDaily.temperature_2m_min?.[0]) ? Number(forecastDaily.temperature_2m_min[0]) : null;
    const forecast7dMeans = [];
    for (let i = 0; i < Math.min(7, forecastDaily.time.length); i++) {
      if (isFiniteNum(forecastDaily.temperature_2m_max?.[i]) && isFiniteNum(forecastDaily.temperature_2m_min?.[i])) {
        forecast7dMeans.push((Number(forecastDaily.temperature_2m_max[i]) + Number(forecastDaily.temperature_2m_min[i])) / 2);
      }
    }
    const forecast7dMidC = avg(forecast7dMeans);
    const sortedYears = Array.from(yearsRepresented).sort();

    return {
      referenceDate: refDate,
      referenceMonth: refMonth,
      yearsCount: sortedYears.length,
      yearRangeLabel: sortedYears.length ? `${sortedYears[0]}–${sortedYears[sortedYears.length - 1]}` : "Unavailable",
      sampleDaysCount: windowTemps.length,
      histMeanTempC,
      histMeanMaxC,
      histMeanMinC,
      histMeanDailyPrecipMm,
      histMeanWindMaxKmh,
      histMeanHumidityPct,
      currentTempAnomalyC: isFiniteNum(currentTempC) && histMeanTempC != null ? Number(currentTempC) - histMeanTempC : null,
      todayMaxAnomalyC: todayMaxC != null && histMeanMaxC != null ? todayMaxC - histMeanMaxC : null,
      todayMinAnomalyC: todayMinC != null && histMeanMinC != null ? todayMinC - histMeanMinC : null,
      forecast7dAnomalyC: forecast7dMidC != null && histMeanTempC != null ? forecast7dMidC - histMeanTempC : null
    };
  }

  const api = {
    MIN_DATE,
    ARCHIVE_LAG_DAYS,
    parseDate,
    dateError,
    addDays,
    locationDate,
    getMaxDate,
    getTimeBounds,
    hour12To24,
    validateRange,
    validateMoment,
    isFiniteNum,
    validCoordinates,
    validateProviderLocation,
    validateUnits,
    validateNumericRanges,
    detectDuplicateTimestamps,
    hasAlignedSeries,
    assessSeriesCompleteness,
    checkStaleness,
    detectForecastInconsistencies,
    validateForecastDataset,
    validateAirQualityDataset,
    computeEnsembleUncertainty,
    computeHistoricalBaselineComparison
  };

  root.WeatherValidation = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
