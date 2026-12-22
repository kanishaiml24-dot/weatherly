(function (root) {
  "use strict";

  const WV = root.WeatherValidation || (typeof require === "function" ? require("./weather-validation.js") : null);
  const WU = root.WeatherUnits || (typeof require === "function" ? require("./weather-units.js") : null);

  const weatherCodes = {
    0: ["Clear sky", "☀️"],
    1: ["Mainly clear", "🌤️"],
    2: ["Partly cloudy", "⛅"],
    3: ["Overcast", "☁️"],
    45: ["Fog", "🌫️"],
    48: ["Rime fog", "🌫️"],
    51: ["Light drizzle", "🌦️"],
    53: ["Moderate drizzle", "🌦️"],
    55: ["Dense drizzle", "🌧️"],
    56: ["Light freezing drizzle", "🌧️"],
    57: ["Dense freezing drizzle", "🌧️"],
    61: ["Slight rain", "🌦️"],
    63: ["Moderate rain", "🌧️"],
    65: ["Heavy rain", "🌧️"],
    66: ["Freezing rain", "🌧️"],
    67: ["Heavy freezing rain", "🌧️"],
    71: ["Slight snow", "🌨️"],
    73: ["Moderate snow", "❄️"],
    75: ["Heavy snow", "❄️"],
    77: ["Snow grains", "🌨️"],
    80: ["Slight rain showers", "🌦️"],
    81: ["Moderate rain showers", "🌧️"],
    82: ["Violent rain showers", "⛈️"],
    85: ["Snow showers", "🌨️"],
    86: ["Heavy snow showers", "❄️"],
    95: ["Thunderstorm", "⛈️"],
    96: ["Thunderstorm with slight hail", "⛈️"],
    99: ["Thunderstorm with heavy hail", "⛈️"]
  };

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, m => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    }[m]));
  }

  function isFiniteNum(v) {
    return v != null && v !== "" && typeof v !== "boolean" && Number.isFinite(Number(v));
  }

  function convTemp(c, prefs) {
    return WU.temperature(c, prefs);
  }

  function convTempDelta(deltaC, prefs) {
    return WU.temperatureDelta(deltaC, prefs);
  }

  function convWind(kmh, prefs) {
    return WU.wind(kmh, prefs);
  }

  function convRain(mm, prefs) {
    return WU.rain(mm, prefs);
  }

  function convPressure(hpa, prefs) {
    return WU.pressure(hpa, prefs);
  }

  function unitLabels(prefs) {
    const units = WU.metadata(prefs);
    return {
      temp: units.temperature,
      wind: units.wind,
      rain: units.rain,
      rainDec: units.rainDecimals,
      pressure: units.pressure,
      pressureDec: units.pressureDecimals,
      visibility: units.visibility
    };
  }

  function fmt(n, d = 1) {
    if (!isFiniteNum(n)) return "--";
    return Number(n).toFixed(d);
  }

  function reportValue(value, unit = "", decimals = 1) {
    if (!isFiniteNum(value)) return "Data unavailable";
    return `${fmt(value, decimals)}${unit ? ` ${unit}` : ""}`;
  }

  function formatVisibility(meters, prefs) {
    const converted = WU.visibility(meters, prefs);
    return converted ? `${fmt(converted.value, 1)} ${converted.label}` : "Data unavailable";
  }

  function compassDirection(degrees) {
    if (!isFiniteNum(degrees)) return null;
    const dirs = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
    return dirs[Math.round(((Number(degrees) % 360) + 360) % 360 / 22.5) % 16];
  }

  function beaufortLabel(kmh) {
    if (!isFiniteNum(kmh)) return "Unavailable";
    const w = Number(kmh);
    if (w < 2) return "Calm";
    if (w < 12) return "Light breeze";
    if (w < 29) return "Moderate breeze";
    if (w < 39) return "Fresh breeze";
    if (w < 50) return "Strong breeze";
    if (w < 62) return "Near gale";
    if (w < 75) return "Gale";
    if (w < 89) return "Strong gale";
    if (w < 103) return "Storm";
    return "Hurricane-force";
  }

  function codeLabel(code) {
    if (!isFiniteNum(code)) return "Data unavailable";
    return weatherCodes[Number(code)]?.[0] || `WMO code ${code}`;
  }

  function formatTs(seconds, timeZone, opts) {
    if (!isFiniteNum(seconds)) return "Data unavailable";
    return new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone || "UTC",
      hourCycle: "h23",
      ...opts
    }).format(new Date(Number(seconds) * 1000));
  }

  function formatDateTime(seconds, timeZone) {
    return formatTs(seconds, timeZone, {
      year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
    });
  }

  function formatTimeOnly(seconds, timeZone) {
    return formatTs(seconds, timeZone, { hour: "2-digit", minute: "2-digit" });
  }

  function formatDateOnly(seconds, timeZone) {
    return formatTs(seconds, timeZone, { weekday: "short", month: "short", day: "numeric" });
  }

  function formatIsoDate(seconds, timeZone) {
    if (!isFiniteNum(seconds)) return "";
    return WV.locationDate(Number(seconds) * 1000, timeZone || "UTC");
  }

  function formatReportMillis(ms, timeZone) {
    if (!isFiniteNum(ms)) return "Data unavailable";
    const localFormatted = new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone || "UTC",
      year: "numeric", month: "short", day: "numeric",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
      hourCycle: "h23"
    }).format(new Date(Number(ms)));
    return `${localFormatted} (${timeZone || "UTC"})`;
  }

  function reportTable(headers, rows, emptyMessage = "Data unavailable") {
    if (!rows.length) return `<p class="report-unavailable">${esc(emptyMessage)}</p>`;
    return `<div class="report-table-wrap"><table class="report-table">
      <thead><tr>${headers.map(h => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody>
    </table></div>`;
  }

  function pressureTendency(hourly, idx) {
    const series = hourly?.pressure_msl;
    if (!Array.isArray(series)) return null;
    const prev = Math.max(0, idx - 3);
    const span = idx - prev;
    if (span < 2) return null;
    if (!isFiniteNum(series[idx]) || !isFiniteNum(series[prev])) return null;
    const per3h = ((Number(series[idx]) - Number(series[prev])) * 3) / span;
    let label = "Steady";
    if (per3h >= 3.6) label = "Rising quickly";
    else if (per3h >= 1.6) label = "Rising";
    else if (per3h <= -3.6) label = "Falling quickly";
    else if (per3h <= -1.6) label = "Falling";
    return { label, per3h };
  }

  function angularDiffDeg(a, b) {
    const diff = Math.abs((Number(a) % 360) - (Number(b) % 360));
    return diff > 180 ? 360 - diff : diff;
  }

  /* -------------------- Phase 4: Intelligent Meteorological Analyzers -------------------- */
  function analyzeTemperature(current, hourly, hourlyIndices, daily, dailyCount, baseline, prefs, timeZone) {
    const u = unitLabels(prefs);
    const tempsC = hourlyIndices.map(i => hourly.temperature_2m[i]);
    const validPairs = hourlyIndices
      .map(i => ({ idx: i, time: hourly.time[i], val: hourly.temperature_2m[i] }))
      .filter(p => isFiniteNum(p.val))
      .map(p => ({ ...p, val: Number(p.val) }));

    const complete24h = validPairs.length === hourlyIndices.length && validPairs.length > 0;
    const firstC = validPairs[0]?.val ?? null;
    const lastC = validPairs[validPairs.length - 1]?.val ?? null;
    const delta24C = complete24h ? lastC - firstC : null;
    const idx6h = validPairs.find(p => p.idx >= (hourlyIndices[0] + 6)) || validPairs[validPairs.length - 1];
    const delta6C = validPairs.length >= 2 && idx6h ? idx6h.val - firstC : null;

    let direction24h = "Data unavailable";
    if (delta24C != null) {
      direction24h = delta24C > 0.5 ? "Increasing" : delta24C < -0.5 ? "Decreasing" : "Steady";
    }

    let peak24 = null;
    let trough24 = null;
    if (validPairs.length) {
      peak24 = validPairs.reduce((a, b) => (b.val > a.val ? b : a));
      trough24 = validPairs.reduce((a, b) => (b.val < a.val ? b : a));
    }

    // 7-day daily max trend
    const dailyMaxPairs = [];
    for (let i = 0; i < dailyCount; i++) {
      if (isFiniteNum(daily.temperature_2m_max[i])) {
        dailyMaxPairs.push({ day: i, time: daily.time[i], maxC: Number(daily.temperature_2m_max[i]) });
      }
    }
    let trend7dText = "7-day temperature trend is unavailable due to missing daily highs.";
    if (dailyMaxPairs.length >= 2) {
      const firstDay = dailyMaxPairs[0];
      const lastDay = dailyMaxPairs[dailyMaxPairs.length - 1];
      const diff7d = lastDay.maxC - firstDay.maxC;
      const dir7d = diff7d > 1.5 ? "warming" : diff7d < -1.5 ? "cooling" : "generally stable";
      const warmestDay = dailyMaxPairs.reduce((a, b) => (b.maxC > a.maxC ? b : a));
      const coldestDay = dailyMaxPairs.reduce((a, b) => (b.maxC < a.maxC ? b : a));
      trend7dText = `Across the ${dailyMaxPairs.length}-day forecast, daytime highs show a ${dir7d} pattern (${diff7d >= 0 ? "+" : ""}${fmt(convTempDelta(diff7d, prefs), 1)} ${u.temp} from day 1 to day ${dailyMaxPairs.length}), peaking around ${fmt(convTemp(warmestDay.maxC, prefs), 1)} ${u.temp} on ${formatDateOnly(warmestDay.time, timeZone)} and dipping to a daytime high of ${fmt(convTemp(coldestDay.maxC, prefs), 1)} ${u.temp} on ${formatDateOnly(coldestDay.time, timeZone)}.`;
    }

    // Feels-like divergence
    let feelsNote = "";
    if (isFiniteNum(current.temperature_2m) && isFiniteNum(current.apparent_temperature)) {
      const diff = Number(current.apparent_temperature) - Number(current.temperature_2m);
      if (diff >= 2.0) {
        feelsNote = `Apparent temperature feels ${fmt(convTempDelta(diff, prefs), 1)} ${u.temp} warmer than actual air temperature due to combined humidity and solar/thermal load.`;
      } else if (diff <= -2.0) {
        feelsNote = `Apparent temperature feels ${fmt(Math.abs(convTempDelta(diff, prefs)), 1)} ${u.temp} colder than air temperature due to wind chill.`;
      } else {
        feelsNote = "Apparent temperature closely matches ambient air temperature.";
      }
    }

    let baselineNote = "Comparable historical baseline data is unavailable.";
    if (baseline && baseline.currentTempAnomalyC != null) {
      const anom = convTempDelta(baseline.currentTempAnomalyC, prefs);
      const meanHist = convTemp(baseline.histMeanTempC, prefs);
      baselineNote = `Compared with the ${esc(baseline.yearRangeLabel)} ERA5 historical reanalysis baseline for this calendar window (${baseline.sampleDaysCount} days, mean ${fmt(meanHist, 1)} ${u.temp}), the current model snapshot is ${anom >= 0 ? "+" : ""}${fmt(anom, 1)} ${u.temp} (${Math.abs(baseline.currentTempAnomalyC) < 0.8 ? "near historical average" : baseline.currentTempAnomalyC > 0 ? "warmer than the multi-year reanalysis mean" : "cooler than the multi-year reanalysis mean"}).`;
    }

    return {
      complete24h,
      validCount: validPairs.length,
      totalCount: tempsC.length,
      delta24C,
      delta6C,
      direction24h,
      peak24,
      trough24,
      trend7dText,
      feelsNote,
      baselineNote
    };
  }

  function analyzePrecipitation(hourly, hourlyIndices, daily, dailyCount, prefs, timeZone) {
    const u = unitLabels(prefs);
    const precipPairs = hourlyIndices.map(i => ({
      idx: i,
      time: hourly.time[i],
      mm: isFiniteNum(hourly.precipitation[i]) ? Number(hourly.precipitation[i]) : null,
      prob: isFiniteNum(hourly.precipitation_probability?.[i]) ? Number(hourly.precipitation_probability[i]) : null
    }));

    const validPrecip = precipPairs.filter(p => p.mm != null);
    const complete24h = validPrecip.length === hourlyIndices.length && hourlyIndices.length > 0;
    const total24hMm = complete24h ? validPrecip.reduce((s, p) => s + p.mm, 0) : null;

    // Identify expected rainfall periods (contiguous runs where mm > 0 or prob >= 40)
    const wetSteps = precipPairs.filter(p => (p.mm != null && p.mm > 0) || (p.prob != null && p.prob >= 40));
    const windows = [];
    let currentWin = null;
    for (const step of wetSteps) {
      if (!currentWin || step.idx !== currentWin.lastIdx + 1) {
        currentWin = {
          start: step.time,
          end: step.time,
          lastIdx: step.idx,
          maxMm: step.mm ?? 0,
          maxProb: step.prob ?? 0,
          sumMm: step.mm ?? 0,
          hasAllMm: step.mm != null
        };
        windows.push(currentWin);
      } else {
        currentWin.end = step.time;
        currentWin.lastIdx = step.idx;
        if (step.mm != null) {
          currentWin.maxMm = Math.max(currentWin.maxMm, step.mm);
          currentWin.sumMm += step.mm;
        } else {
          currentWin.hasAllMm = false;
        }
        if (step.prob != null) currentWin.maxProb = Math.max(currentWin.maxProb, step.prob);
      }
    }

    const peakHour = validPrecip.length ? validPrecip.reduce((a, b) => (b.mm > a.mm ? b : a)) : null;

    const dailyPrecip = [];
    for (let i = 0; i < dailyCount; i++) {
      if (isFiniteNum(daily.precipitation_sum[i])) {
        dailyPrecip.push({
          time: daily.time[i],
          mm: Number(daily.precipitation_sum[i]),
          prob: isFiniteNum(daily.precipitation_probability_max?.[i]) ? Number(daily.precipitation_probability_max[i]) : null
        });
      }
    }
    const complete7d = dailyPrecip.length === dailyCount && dailyCount > 0;
    const total7dMm = complete7d ? dailyPrecip.reduce((s, d) => s + d.mm, 0) : null;
    const wettestDay = dailyPrecip.length ? dailyPrecip.reduce((a, b) => (b.mm > a.mm ? b : a)) : null;

    const rows = wetSteps.slice(0, 16).map(p => [
      esc(formatDateTime(p.time, timeZone)),
      p.mm == null ? "Data unavailable" : reportValue(convRain(p.mm, prefs), u.rain, u.rainDec),
      p.prob == null ? "Data unavailable" : reportValue(p.prob, "%", 0)
    ]);

    return {
      complete24h,
      validCount24h: validPrecip.length,
      totalCount24h: hourlyIndices.length,
      total24hMm,
      complete7d,
      validCount7d: dailyPrecip.length,
      totalCount7d: dailyCount,
      total7dMm,
      windows,
      peakHour,
      wettestDay,
      rows
    };
  }

  function analyzeWind(current, hourly, hourlyIndices, daily, dailyCount, prefs, timeZone) {
    const u = unitLabels(prefs);
    const speeds = hourlyIndices.map(i => hourly.wind_speed_10m[i]).filter(isFiniteNum).map(Number);
    const gusts = hourlyIndices.map(i => hourly.wind_gusts_10m?.[i]).filter(isFiniteNum).map(Number);
    const dirs = hourlyIndices
      .map(i => ({ time: hourly.time[i], deg: hourly.wind_direction_10m?.[i] }))
      .filter(d => isFiniteNum(d.deg))
      .map(d => ({ ...d, deg: Number(d.deg) }));

    const maxWind24Kmh = speeds.length ? Math.max(...speeds) : null;
    const maxGust24Kmh = gusts.length ? Math.max(...gusts) : null;

    // Detect unusual wind conditions
    const unusualNotes = [];
    const curSpeed = isFiniteNum(current.wind_speed_10m) ? Number(current.wind_speed_10m) : null;
    const curGust = isFiniteNum(current.wind_gusts_10m) ? Number(current.wind_gusts_10m) : null;
    if (curSpeed != null && curGust != null && (curGust - curSpeed) >= 20) {
      unusualNotes.push(`Notable gust spread of ${fmt(convWind(curGust - curSpeed, prefs), 1)} ${u.wind} above sustained winds indicates turbulent or convective gusts.`);
    }
    if (maxGust24Kmh != null && maxGust24Kmh >= 62) {
      unusualNotes.push(`Forecast gusts reach ${fmt(convWind(maxGust24Kmh, prefs), 1)} ${u.wind} (${beaufortLabel(maxGust24Kmh)} equivalent), which may impact exposed structures and travel.`);
    } else if (maxWind24Kmh != null && maxWind24Kmh >= 39) {
      unusualNotes.push(`Sustained winds reach ${fmt(convWind(maxWind24Kmh, prefs), 1)} ${u.wind} (${beaufortLabel(maxWind24Kmh)}).`);
    }

    // Check max wind direction shift in 24h when wind >= 10 km/h
    if (dirs.length >= 2) {
      let maxShift = 0;
      let shiftPair = null;
      for (let i = 1; i < dirs.length; i++) {
        const diff = angularDiffDeg(dirs[i].deg, dirs[i - 1].deg);
        if (diff > maxShift) {
          maxShift = diff;
          shiftPair = [dirs[i - 1], dirs[i]];
        }
      }
      if (maxShift >= 90 && shiftPair) {
        unusualNotes.push(`A pronounced wind shift of ${Math.round(maxShift)}° (from ${compassDirection(shiftPair[0].deg)} to ${compassDirection(shiftPair[1].deg)}) occurs near ${formatTimeOnly(shiftPair[1].time, timeZone)}, typical of a frontal or sea-breeze boundary.`);
      }
    }

    let peakDay = null;
    for (let i = 0; i < dailyCount; i++) {
      if (isFiniteNum(daily.wind_speed_10m_max[i])) {
        const val = Number(daily.wind_speed_10m_max[i]);
        if (!peakDay || val > peakDay.kmh) {
          peakDay = { time: daily.time[i], kmh: val };
        }
      }
    }

    return {
      beaufort: beaufortLabel(curSpeed),
      maxWind24Kmh,
      maxGust24Kmh,
      peakDay,
      unusualNotes
    };
  }

  function analyzeHumidityPressure(current, hourly, hourlyIndices, prefs, timeZone) {
    const u = unitLabels(prefs);
    const humPairs = hourlyIndices
      .map(i => ({ time: hourly.time[i], val: hourly.relative_humidity_2m[i] }))
      .filter(p => isFiniteNum(p.val))
      .map(p => ({ ...p, val: Number(p.val) }));
    const pressPairs = hourlyIndices
      .map(i => ({ time: hourly.time[i], val: hourly.pressure_msl[i] }))
      .filter(p => isFiniteNum(p.val))
      .map(p => ({ ...p, val: Number(p.val) }));

    const humMin = humPairs.length ? humPairs.reduce((a, b) => (b.val < a.val ? b : a)) : null;
    const humMax = humPairs.length ? humPairs.reduce((a, b) => (b.val > a.val ? b : a)) : null;
    const humSwing = humMin && humMax ? humMax.val - humMin.val : null;

    const tendency3h = pressureTendency(hourly, hourlyIndices[0] ?? 0);
    const pressMin = pressPairs.length ? Math.min(...pressPairs.map(p => p.val)) : null;
    const pressMax = pressPairs.length ? Math.max(...pressPairs.map(p => p.val)) : null;
    const pressDelta24 = pressPairs.length >= 2 ? pressPairs[pressPairs.length - 1].val - pressPairs[0].val : null;

    let pressureMeaning = "Atmospheric pressure remains relatively steady over the 24-hour window.";
    if (pressDelta24 != null) {
      if (pressDelta24 <= -4) {
        pressureMeaning = `A 24-hour pressure drop of ${fmt(Math.abs(convPressure(pressDelta24, prefs)), u.pressureDec === 2 ? 2 : 1)} ${u.pressure} indicates an approaching low-pressure trough or frontal system.`;
      } else if (pressDelta24 >= 4) {
        pressureMeaning = `A 24-hour pressure rise of +${fmt(convPressure(pressDelta24, prefs), u.pressureDec === 2 ? 2 : 1)} ${u.pressure} suggests building high pressure and stabilizing air.`;
      }
    }

    const dewPointC = isFiniteNum(hourly.dew_point_2m?.[hourlyIndices[0]])
      ? Number(hourly.dew_point_2m[hourlyIndices[0]])
      : null;

    return {
      humMin,
      humMax,
      humSwing,
      dewPointC,
      tendency3h,
      pressMin,
      pressMax,
      pressDelta24,
      pressureMeaning
    };
  }

  /* -------------------- Phase 3 & 5: 12-Section Forecast Report -------------------- */
  function buildForecastReportHtml(ctx) {
    const {
      locationName, lat, lon, timeZone, forecast, forecastRetrievedAt,
      airQuality, airQualityRetrievedAt, ensembleUncertainty, ensembleRetrievedAt,
      historicalBaseline, baselineRetrievedAt,
      lastHistoryResponse, lastHistoryType, lastHistoryRange, historyRetrievedAt,
      prefs, riskLevels, overallHazard, hazards, chartImages, nowMs
    } = ctx;

    const now = nowMs ?? Date.now();
    const u = unitLabels(prefs);
    const current = forecast.current;
    const hourly = forecast.hourly;
    const daily = forecast.daily;

    // Phase 2 pre-report validation gate
    const validation = WV.validateForecastDataset(forecast, lat, lon, now);

    // Locate current hour index
    const times = hourly.time.map(Number);
    const curSec = Number(current.time);
    let hourlyStart = times.findIndex((t, i) => curSec < t || (curSec >= t && curSec < (times[i + 1] ?? Infinity)));
    if (hourlyStart < 0) hourlyStart = Math.max(0, times.length - 1);
    const hourlyEnd = Math.min(hourly.time.length, hourlyStart + 24);
    const hourlyIndices = Array.from({ length: Math.max(0, hourlyEnd - hourlyStart) }, (_, k) => hourlyStart + k);
    const dailyCount = Math.min(7, daily.time.length);

    const tempAnalysis = analyzeTemperature(current, hourly, hourlyIndices, daily, dailyCount, historicalBaseline, prefs, timeZone);
    const precipAnalysis = analyzePrecipitation(hourly, hourlyIndices, daily, dailyCount, prefs, timeZone);
    const windAnalysis = analyzeWind(current, hourly, hourlyIndices, daily, dailyCount, prefs, timeZone);
    const humPressAnalysis = analyzeHumidityPressure(current, hourly, hourlyIndices, prefs, timeZone);

    const condition = codeLabel(current.weather_code);
    const forecastPeriodStr = hourlyIndices.length
      ? `${formatDateTime(hourly.time[hourlyStart], timeZone)} → ${formatDateTime(hourly.time[hourlyEnd - 1], timeZone)} (24h hourly) · ${formatDateOnly(daily.time[0], timeZone)} → ${formatDateOnly(daily.time[dailyCount - 1], timeZone)} (${dailyCount}-day daily)`
      : "Data unavailable";

    // Executive summary
    const tempTrendDesc = tempAnalysis.delta24C == null
      ? "temperature trend unavailable"
      : `${tempAnalysis.direction24h.toLowerCase()} (${tempAnalysis.delta24C >= 0 ? "+" : ""}${fmt(convTempDelta(tempAnalysis.delta24C, prefs), 1)} ${u.temp} over 24h)`;
    const precipExecDesc = precipAnalysis.total24hMm == null
      ? `24h precipitation total unavailable (${precipAnalysis.validCount24h}/${precipAnalysis.totalCount24h} valid points)`
      : `${fmt(convRain(precipAnalysis.total24hMm, prefs), u.rainDec)} ${u.rain} expected over the next 24h`;
    const executiveSummary = `${locationName}: Model conditions indicate ${condition.toLowerCase()} at ${reportValue(convTemp(current.temperature_2m, prefs), u.temp)} (feels like ${reportValue(convTemp(current.apparent_temperature, prefs), u.temp)}). Short-term temperatures are ${tempTrendDesc}, with ${precipExecDesc}. Peak 24h winds are modeled near ${windAnalysis.maxWind24Kmh != null ? `${fmt(convWind(windAnalysis.maxWind24Kmh, prefs), 1)} ${u.wind}` : "Data unavailable"}, and overall API-derived risk status is ${overallHazard || "Data unavailable"}.`;

    // Current conditions table
    const currentUv = isFiniteNum(hourly.uv_index?.[hourlyStart])
      ? hourly.uv_index[hourlyStart]
      : airQuality?.current?.uv_index;
    const currentVis = current.visibility ?? hourly.visibility?.[hourlyStart];
    const currentRows = [
      ["Sky Condition", esc(condition), "Model-derived (WMO code)"],
      ["Air Temperature (2m)", reportValue(convTemp(current.temperature_2m, prefs), u.temp), "Model snapshot"],
      ["Feels-Like (Apparent)", reportValue(convTemp(current.apparent_temperature, prefs), u.temp), "Model-derived"],
      ["Dew Point (2m)", reportValue(convTemp(humPressAnalysis.dewPointC, prefs), u.temp), "Hourly model step"],
      ["Relative Humidity", reportValue(current.relative_humidity_2m, "%", 0), "Model snapshot"],
      ["Mean Sea-Level Pressure", reportValue(convPressure(current.pressure_msl, prefs), u.pressure, u.pressureDec), "Model snapshot"],
      ["Wind Speed / Gusts", `${reportValue(convWind(current.wind_speed_10m, prefs), u.wind)} / ${reportValue(convWind(current.wind_gusts_10m, prefs), u.wind)}`, `${esc(windAnalysis.beaufort)}`],
      ["Wind Direction", isFiniteNum(current.wind_direction_10m) ? `${esc(compassDirection(current.wind_direction_10m))} (${fmt(current.wind_direction_10m, 0)}°)` : "Data unavailable", "Bearing from"],
      ["Precipitation (Current Step)", reportValue(convRain(current.precipitation, prefs), u.rain, u.rainDec), "Model snapshot"],
      ["Cloud Coverage", reportValue(current.cloud_cover, "%", 0), "Total sky cover"],
      ["Horizontal Visibility", esc(formatVisibility(currentVis, prefs)), "Model estimate"],
      ["UV Index", reportValue(currentUv, "", 1), isFiniteNum(hourly.uv_index?.[hourlyStart]) ? "Forecast hourly model" : isFiniteNum(airQuality?.current?.uv_index) ? "Air quality model" : "Unavailable"],
      ["Sunrise / Sunset", `${isFiniteNum(daily.sunrise?.[0]) ? esc(formatTimeOnly(daily.sunrise[0], timeZone)) : "Data unavailable"} / ${isFiniteNum(daily.sunset?.[0]) ? esc(formatTimeOnly(daily.sunset[0], timeZone)) : "Data unavailable"}`, "Astronomical"]
    ];

    // Hourly table
    const hourlyRows = hourlyIndices.map(i => [
      esc(formatDateTime(hourly.time[i], timeZone)),
      reportValue(convTemp(hourly.temperature_2m[i], prefs), u.temp),
      reportValue(convTemp(hourly.apparent_temperature?.[i], prefs), u.temp),
      esc(codeLabel(hourly.weather_code[i])),
      reportValue(convRain(hourly.precipitation[i], prefs), u.rain, u.rainDec),
      reportValue(hourly.precipitation_probability?.[i], "%", 0),
      reportValue(hourly.relative_humidity_2m?.[i], "%", 0),
      `${reportValue(convWind(hourly.wind_speed_10m[i], prefs), u.wind)}${isFiniteNum(hourly.wind_direction_10m?.[i]) ? ` ${compassDirection(hourly.wind_direction_10m[i])}` : ""}`
    ]);

    // 7-day table
    const dailyRows = Array.from({ length: dailyCount }, (_, i) => [
      esc(formatDateOnly(daily.time[i], timeZone)),
      esc(codeLabel(daily.weather_code[i])),
      `${reportValue(convTemp(daily.temperature_2m_min[i], prefs), u.temp)} / ${reportValue(convTemp(daily.temperature_2m_max[i], prefs), u.temp)}`,
      reportValue(convRain(daily.precipitation_sum[i], prefs), u.rain, u.rainDec),
      reportValue(daily.precipitation_probability_max[i], "%", 0),
      `${reportValue(convWind(daily.wind_speed_10m_max[i], prefs), u.wind)} (gusts ${reportValue(convWind(daily.wind_gusts_10m_max?.[i], prefs), u.wind)})`,
      reportValue(daily.uv_index_max?.[i], "", 1)
    ]);

    // Air Quality table
    const air = airQuality?.current;
    const airRows = air ? [
      ["US AQI", reportValue(air.us_aqi, "index", 0)],
      ["European AQI", reportValue(air.european_aqi, "index", 0)],
      ["PM2.5", reportValue(air.pm2_5, "µg/m³")],
      ["PM10", reportValue(air.pm10, "µg/m³")],
      ["Ozone (O₃)", reportValue(air.ozone, "µg/m³")],
      ["Nitrogen Dioxide (NO₂)", reportValue(air.nitrogen_dioxide, "µg/m³")],
      ["Dust", reportValue(air.dust, "µg/m³")]
    ] : [];

    // Risk rows
    const riskRows = (riskLevels || []).map(r => [
      esc(r.label),
      esc(r.level),
      esc(r.evidence || "Based on retrieved forecast / air-quality values")
    ]);

    // Historical section (combining user-selected range if run + automatic 5-yr baseline)
    let historicalHtml = "";
    if (historicalBaseline) {
      const bRows = [
        ["Baseline Period & Coverage", `${esc(historicalBaseline.yearRangeLabel)} (±3 days around ${esc(historicalBaseline.referenceDate)}, ${historicalBaseline.sampleDaysCount} days)`, "ERA5 Historical Reanalysis"],
        ["Historical Mean Temperature", reportValue(convTemp(historicalBaseline.histMeanTempC, prefs), u.temp), current.temperature_2m != null && historicalBaseline.currentTempAnomalyC != null ? `Current diff: ${historicalBaseline.currentTempAnomalyC >= 0 ? "+" : ""}${fmt(convTempDelta(historicalBaseline.currentTempAnomalyC, prefs), 1)} ${u.temp}` : "Data unavailable"],
        ["Historical Mean High / Low", `${reportValue(convTemp(historicalBaseline.histMeanMaxC, prefs), u.temp)} / ${reportValue(convTemp(historicalBaseline.histMeanMinC, prefs), u.temp)}`, historicalBaseline.todayMaxAnomalyC != null ? `Today high diff: ${historicalBaseline.todayMaxAnomalyC >= 0 ? "+" : ""}${fmt(convTempDelta(historicalBaseline.todayMaxAnomalyC, prefs), 1)} ${u.temp}` : "Data unavailable"],
        ["Historical Mean Daily Precip", reportValue(convRain(historicalBaseline.histMeanDailyPrecipMm, prefs), u.rain, u.rainDec), "Reanalysis daily average"],
        ["Historical Mean Max Wind", reportValue(convWind(historicalBaseline.histMeanWindMaxKmh, prefs), u.wind), "Reanalysis daily max average"],
        ["Historical Mean Humidity", reportValue(historicalBaseline.histMeanHumidityPct, "%", 0), "Reanalysis daily mean"]
      ];
      historicalHtml += `<p>Automated comparable baseline retrieved at ${esc(formatReportMillis(baselineRetrievedAt, timeZone))} from Open-Meteo ERA5 Archive:</p>`;
      historicalHtml += reportTable(["Climatology Baseline Metric", "Historical Average", "Current / Forecast Comparison"], bRows);
    } else {
      historicalHtml += `<p class="report-unavailable">Comparable ERA5 historical baseline: Data unavailable.</p>`;
    }

    if (lastHistoryResponse && lastHistoryRange) {
      const hSummary = analyzeHistoricalRange(lastHistoryResponse, lastHistoryType, lastHistoryRange, prefs, lastHistoryResponse.timezone || timeZone);
      historicalHtml += `<h4>Selected Historical Range (${esc(lastHistoryRange.start)} to ${esc(lastHistoryRange.end)} · ${esc(lastHistoryType)})</h4>`;
      historicalHtml += reportTable(["Selected Archive Measure", "Value"], hSummary.summaryRows);
      if (hSummary.monthlyRows.length) {
        historicalHtml += `<h4>Monthly / Partial-Period Records in Selected Range</h4>`;
        historicalHtml += reportTable(["Month", "Mean Temp (Coverage)", "Min / Max Temp", "Total Precip (Coverage)", "Mean / Max Wind", "Mean Humidity"], hSummary.monthlyRows);
      }
    }

    // Ensemble uncertainty summary
    let uncertaintyText = "Data unavailable — Open-Meteo Ensemble uncertainty feed did not return member spread.";
    if (ensembleUncertainty) {
      const s24 = ensembleUncertainty.meanTempSpread24hC != null
        ? `${fmt(convTempDelta(ensembleUncertainty.meanTempSpread24hC, prefs), 1)} ${u.temp}`
        : "Data unavailable";
      const maxS24 = ensembleUncertainty.maxTempSpread24hC != null
        ? `${fmt(convTempDelta(ensembleUncertainty.maxTempSpread24hC, prefs), 1)} ${u.temp}`
        : "Data unavailable";
      const s7d = ensembleUncertainty.meanTempSpread7dC != null
        ? `${fmt(convTempDelta(ensembleUncertainty.meanTempSpread7dC, prefs), 1)} ${u.temp}`
        : "Data unavailable";
      uncertaintyText = `${ensembleUncertainty.provider} (${ensembleUncertainty.memberCount} members): 24h mean temp spread ${s24} (${ensembleUncertainty.confidence24h}, peak spread ${maxS24}); 7-day mean temp spread ${s7d} (${ensembleUncertainty.confidence7d}).`;
    }

    // Validation checks summary
    const validationRows = validation.checks.map(c => [
      esc(c.name),
      `<span class="report-badge report-badge-${c.status}">${esc(c.status.toUpperCase())}</span>`,
      esc(c.detail)
    ]);

    // Alerts separation (Phase 8)
    const apiAlerts = (hazards || []).filter(h => h.tier === "api-risk");
    const infoNotes = (hazards || []).filter(h => h.tier === "informational");

    // Charts figure HTML
    const chartFigs = (chartImages || []).filter(c => c && c.dataUrl).map(c =>
      `<figure class="report-chart-figure">
        <img src="${c.dataUrl}" alt="${esc(c.title)}">
        <figcaption>${esc(c.title)} (${esc(c.unit)})</figcaption>
      </figure>`
    ).join("");

    const availabilityStr = [
      `Forecast: Available (${validation.staleness.statusLabel})`,
      `Air Quality: ${air ? "Available" : "Data unavailable"}`,
      `Ensemble Uncertainty: ${ensembleUncertainty ? `Available (${ensembleUncertainty.memberCount} members)` : "Data unavailable"}`,
      `Historical Baseline: ${historicalBaseline ? `Available (${historicalBaseline.yearRangeLabel})` : "Data unavailable"}`,
      `Station Observations: Data unavailable (not connected)`,
      `Official Warnings: Data unavailable (not connected)`
    ].join(" · ");

    return `
      <header class="weather-report-header">
        <div class="report-header-top">
          <div>
            <p class="eyebrow">THE WEATHERLY · EVIDENCE-BASED METEOROLOGICAL REPORT</p>
            <h2 id="weatherReportHeading">Weather Intelligence Report: ${esc(locationName)}</h2>
          </div>
          <span class="report-badge report-badge-${validation.valid ? (validation.warnings.length ? "warn" : "pass") : "fail"}">
            ${validation.valid ? (validation.warnings.length ? "VALIDATED WITH WARNINGS" : "DATA VALIDATED") : "VALIDATION ISSUES"}
          </span>
        </div>
        <div class="report-meta-grid">
          <div><small>Selected Location &amp; Coords</small><strong>${esc(locationName)} (${fmt(lat, 4)}, ${fmt(lon, 4)})</strong><span>Provider Grid: ${fmt(forecast.latitude, 4)}, ${fmt(forecast.longitude, 4)} · Timezone: ${esc(timeZone)}</span></div>
          <div><small>Report Generated</small><strong>${esc(formatReportMillis(now, timeZone))}</strong><span>Forecast Retrieved: ${esc(formatReportMillis(forecastRetrievedAt, timeZone))}</span></div>
          <div><small>Forecast Period &amp; Units</small><strong>${esc(forecastPeriodStr)}</strong><span>Units: ${esc(u.temp)} · ${esc(u.wind)} · ${esc(u.rain)} · ${esc(u.pressure)} · ${esc(u.visibility)}</span></div>
          <div><small>Data Providers &amp; Uncertainty</small><strong>Open-Meteo Forecast, Air Quality, Ensemble &amp; ERA5 Archive</strong><span>${esc(uncertaintyText)}</span></div>
        </div>
        <div class="report-availability-bar"><strong>Data Availability:</strong> ${esc(availabilityStr)}</div>
      </header>

      <section class="report-block">
        <h3>Pre-Report Data Validation Gate (Phase 2)</h3>
        ${reportTable(["Validation Check", "Status", "Details"], validationRows)}
      </section>

      <section class="report-block">
        <h3>1. Executive Weather Summary <span class="report-tag">MODEL FORECAST &amp; ANALYSIS</span></h3>
        <p>${esc(executiveSummary)}</p>
        <p class="report-note">Transparency note: Forecast outputs carry inherent meteorological uncertainty and are not 100-percent accurate. Observed surface-station feeds and official government warning feeds are not connected.</p>
      </section>

      <section class="report-block">
        <h3>2. Current Weather Conditions <span class="report-tag">MODEL ESTIMATE · OBSERVED DATA UNAVAILABLE</span></h3>
        <p><strong>Observed station measurements:</strong> Data unavailable — no real-time weather station (METAR/SYNOP) feed is connected. Values below are Open-Meteo model-estimated current conditions for <strong>${esc(formatDateTime(current.time, timeZone))} (${esc(timeZone)})</strong>.</p>
        ${reportTable(["Parameter", "Value", "Classification / Notes"], currentRows)}
      </section>

      <section class="report-block">
        <h3>3. Temperature Analysis <span class="report-tag">MODEL FORECAST &amp; HISTORICAL COMPARISON</span></h3>
        <p><strong>Short-term trend:</strong> Next 24-hour temperatures are <strong>${esc(tempAnalysis.direction24h)}</strong>${tempAnalysis.delta24C != null ? ` (${tempAnalysis.delta24C >= 0 ? "+" : ""}${fmt(convTempDelta(tempAnalysis.delta24C, prefs), 1)} ${esc(u.temp)} net change${tempAnalysis.delta6C != null ? `; 6-hour change ${tempAnalysis.delta6C >= 0 ? "+" : ""}${fmt(convTempDelta(tempAnalysis.delta6C, prefs), 1)} ${esc(u.temp)}` : ""})` : ""}.${tempAnalysis.peak24 ? ` Forecast 24h peak is ${fmt(convTemp(tempAnalysis.peak24.val, prefs), 1)} ${esc(u.temp)} at ${esc(formatTimeOnly(tempAnalysis.peak24.time, timeZone))}, and 24h low is ${fmt(convTemp(tempAnalysis.trough24.val, prefs), 1)} ${esc(u.temp)} at ${esc(formatTimeOnly(tempAnalysis.trough24.time, timeZone))}.` : ""}</p>
        <p>${esc(tempAnalysis.feelsNote)}</p>
        <p>${esc(tempAnalysis.trend7dText)}</p>
        <p>${tempAnalysis.baselineNote}</p>
      </section>

      <section class="report-block">
        <h3>4. Hourly Weather Outlook (Next 24 Hours) <span class="report-tag">MODEL FORECAST</span></h3>
        ${reportTable(["Local Time", `Temp (${u.temp})`, `Feels (${u.temp})`, "Condition", `Precip (${u.rain})`, "Prob", "Humidity", `Wind (${u.wind})`], hourlyRows, "Hourly forecast data unavailable.")}
      </section>

      <section class="report-block">
        <h3>5. 7-Day Weather Forecast <span class="report-tag">MODEL FORECAST</span></h3>
        ${reportTable(["Date", "Model Condition", `Low / High (${u.temp})`, `Precip (${u.rain})`, "Max Prob", `Max Wind / Gusts (${u.wind})`, "Max UV"], dailyRows, "Daily forecast data unavailable.")}
      </section>

      <section class="report-block">
        <h3>6. Rainfall and Precipitation Analysis <span class="report-tag">MODEL FORECAST</span></h3>
        <p><strong>24-hour forecast accumulation:</strong> ${precipAnalysis.total24hMm == null ? `Data unavailable (${precipAnalysis.validCount24h}/${precipAnalysis.totalCount24h} valid hours)` : `${fmt(convRain(precipAnalysis.total24hMm, prefs), u.rainDec)} ${esc(u.rain)}`}. <strong>7-day forecast accumulation:</strong> ${precipAnalysis.total7dMm == null ? `Data unavailable (${precipAnalysis.validCount7d}/${precipAnalysis.totalCount7d} valid days)` : `${fmt(convRain(precipAnalysis.total7dMm, prefs), u.rainDec)} ${esc(u.rain)}`}.${precipAnalysis.peakHour && precipAnalysis.peakHour.mm > 0 ? ` Peak hourly rainfall is modeled at ${fmt(convRain(precipAnalysis.peakHour.mm, prefs), u.rainDec)} ${esc(u.rain)} around ${esc(formatDateTime(precipAnalysis.peakHour.time, timeZone))}.` : " No measurable hourly rainfall (>0) is modeled in the next 24 hours."}${precipAnalysis.wettestDay && precipAnalysis.wettestDay.mm > 0 ? ` Wettest forecast day in the 7-day window is ${esc(formatDateOnly(precipAnalysis.wettestDay.time, timeZone))} (${fmt(convRain(precipAnalysis.wettestDay.mm, prefs), u.rainDec)} ${esc(u.rain)}).` : ""}</p>
        ${precipAnalysis.windows.length ? `<p><strong>Expected wet windows (precipitation &gt; 0 or probability &ge; 40%):</strong> ${precipAnalysis.windows.map(w => `${esc(formatTimeOnly(w.start, timeZone))}–${esc(formatTimeOnly(w.end, timeZone))} (peak prob ${fmt(w.maxProb, 0)}%)`).join("; ")}.</p>` : ""}
        ${reportTable(["Local Time", `Precipitation (${u.rain})`, "Probability"], precipAnalysis.rows, "No modeled precipitation events (>=40% chance or >0 volume) in the next 24 hours.")}
      </section>

      <section class="report-block">
        <h3>7. Wind Conditions <span class="report-tag">MODEL ESTIMATE &amp; FORECAST</span></h3>
        <p>Current model wind is ${reportValue(convWind(current.wind_speed_10m, prefs), u.wind)} (${esc(windAnalysis.beaufort)}) from ${isFiniteNum(current.wind_direction_10m) ? `${esc(compassDirection(current.wind_direction_10m))} (${fmt(current.wind_direction_10m, 0)}°)` : "Data unavailable"}, with gusts to ${reportValue(convWind(current.wind_gusts_10m, prefs), u.wind)}. Over the next 24 hours, maximum sustained wind reaches ${reportValue(convWind(windAnalysis.maxWind24Kmh, prefs), u.wind)} and peak gusts reach ${reportValue(convWind(windAnalysis.maxGust24Kmh, prefs), u.wind)}.${windAnalysis.peakDay ? ` Windiest day in the 7-day outlook is ${esc(formatDateOnly(windAnalysis.peakDay.time, timeZone))} (${fmt(convWind(windAnalysis.peakDay.kmh, prefs), 1)} ${esc(u.wind)}).` : ""}</p>
        ${windAnalysis.unusualNotes.length ? `<p><strong>Notable wind dynamics:</strong> ${esc(windAnalysis.unusualNotes.join(" "))}</p>` : "<p>No unusual wind shear, severe gusts, or abrupt 90°+ directional shifts are flagged in the next 24 hours.</p>"}
      </section>

      <section class="report-block">
        <h3>8. Humidity and Pressure Analysis <span class="report-tag">MODEL ESTIMATE &amp; FORECAST</span></h3>
        <p>Current model relative humidity is ${reportValue(current.relative_humidity_2m, "%", 0)} (dew point ${reportValue(convTemp(humPressAnalysis.dewPointC, prefs), u.temp)}). Over the next 24 hours, humidity ranges from ${humPressAnalysis.humMin ? `${fmt(humPressAnalysis.humMin.val, 0)}% (${esc(formatTimeOnly(humPressAnalysis.humMin.time, timeZone))})` : "Data unavailable"} to ${humPressAnalysis.humMax ? `${fmt(humPressAnalysis.humMax.val, 0)}% (${esc(formatTimeOnly(humPressAnalysis.humMax.time, timeZone))})` : "Data unavailable"}${humPressAnalysis.humSwing != null && humPressAnalysis.humSwing >= 20 ? ` — a significant ${fmt(humPressAnalysis.humSwing, 0)}-point diurnal humidity swing` : ""}.</p>
        <p>Mean sea-level pressure is ${reportValue(convPressure(current.pressure_msl, prefs), u.pressure, u.pressureDec)}${humPressAnalysis.tendency3h ? ` (${esc(humPressAnalysis.tendency3h.label)}, ${humPressAnalysis.tendency3h.per3h >= 0 ? "+" : "−"}${fmt(Math.abs(convPressure(humPressAnalysis.tendency3h.per3h, prefs)), u.pressureDec === 2 ? 3 : 1)} ${esc(u.pressure)}/3h)` : ""}. ${esc(humPressAnalysis.pressureMeaning)}</p>
      </section>

      <section class="report-block">
        <h3>9. Air Quality Assessment <span class="report-tag">MODEL ESTIMATE · OPEN-METEO AIR QUALITY</span></h3>
        <p>Retrieved: ${esc(formatReportMillis(airQualityRetrievedAt, timeZone))}. Air quality and particulate levels are chemical-transport model estimates, not regulatory ground-station measurements.</p>
        ${reportTable(["Pollutant / Index", "Model Value"], airRows, "Data unavailable: air-quality data could not be retrieved for this location.")}
      </section>

      <section class="report-block">
        <h3>10. Weather Risk Assessment <span class="report-tag">API-DERIVED RISK INDICATORS</span></h3>
        <p>Overall dashboard risk classification: <strong>${esc(overallHazard || "Unavailable")}</strong>. These scores apply deterministic meteorological thresholds to Open-Meteo model forecasts and are NOT official government warnings.</p>
        ${reportTable(["Risk Domain", "Level", "Basis / Threshold Evidence"], riskRows)}
      </section>

      <section class="report-block">
        <h3>11. Historical Weather Comparison <span class="report-tag">HISTORICAL REANALYSIS (ERA5)</span></h3>
        ${historicalHtml}
      </section>

      <section class="report-block">
        <h3>12. Important Weather Advisories <span class="report-tag">OFFICIAL WARNINGS VS MODEL SIGNALS</span></h3>
        <div class="report-tier-grid">
          <div class="report-tier-card">
            <h4>Official Government Warnings</h4>
            <p class="report-unavailable">Data unavailable — No official national weather agency alert feed (e.g. NWS, MeteoAlarm, IMD) is integrated. Check official local authorities for emergency warnings.</p>
          </div>
          <div class="report-tier-card">
            <h4>API-Derived Risk Indicators</h4>
            ${apiAlerts.length ? `<ul>${apiAlerts.map(a => `<li><strong>${esc(a.title)}:</strong> ${esc(a.detail)}</li>`).join("")}</ul>` : "<p>No severe model threshold crossings detected in the next 72 hours.</p>"}
          </div>
          <div class="report-tier-card">
            <h4>Informational Notifications</h4>
            ${infoNotes.length ? `<ul>${infoNotes.map(a => `<li><strong>${esc(a.title)}:</strong> ${esc(a.detail)}</li>`).join("")}</ul>` : "<p>No supplemental informational advisories triggered.</p>"}
          </div>
        </div>
      </section>

      ${chartFigs ? `<section class="report-block"><h3>Embedded Forecast Analytics Charts</h3><div class="report-charts-grid">${chartFigs}</div></section>` : ""}

      <footer class="report-provenance">
        <h3>Report Provenance &amp; Accuracy Limitations</h3>
        <p><strong>Location:</strong> ${esc(locationName)} (${fmt(lat, 5)}, ${fmt(lon, 5)}) · <strong>Provider grid point:</strong> ${fmt(forecast.latitude, 4)}, ${fmt(forecast.longitude, 4)} · <strong>Timezone:</strong> ${esc(timeZone)}.</p>
        <p><strong>Timestamps:</strong> Report generated ${esc(formatReportMillis(now, timeZone))} · Forecast retrieved ${esc(formatReportMillis(forecastRetrievedAt, timeZone))} · Air quality retrieved ${esc(formatReportMillis(airQualityRetrievedAt, timeZone))} · Ensemble retrieved ${esc(formatReportMillis(ensembleRetrievedAt, timeZone))}.</p>
        <p><strong>Forecast uncertainty:</strong> ${esc(uncertaintyText)}</p>
        <p>Weather forecasts and reanalysis reconstructions are inherently uncertain and are not 100-percent accurate. Missing provider values are never interpolated or replaced with synthetic values.</p>
      </footer>`;
  }

  /* -------------------- Phase 6: Historical Range Analyzer & Report -------------------- */
  function analyzeHistoricalRange(historyResponse, type, range, prefs, timeZone) {
    const u = unitLabels(prefs);
    const series = type === "hourly" ? historyResponse.hourly : historyResponse.daily;
    const isHourly = type === "hourly";
    const tempKey = isHourly ? "temperature_2m" : "temperature_2m_mean";
    const rainKey = isHourly ? "precipitation" : "precipitation_sum";
    const windKey = isHourly ? "wind_speed_10m" : "wind_speed_10m_max";
    const gustKey = isHourly ? "wind_gusts_10m" : "wind_gusts_10m_max";
    const humKey = isHourly ? "relative_humidity_2m" : "relative_humidity_2m_mean";
    const directionKey = isHourly ? "wind_direction_10m" : "wind_direction_10m_dominant";
    const pressureKey = isHourly ? "pressure_msl" : "pressure_msl_mean";

    const times = series.time || [];
    const tempVals = [];
    const minVals = [];
    const maxVals = [];
    const rainVals = [];
    const windVals = [];
    const gustVals = [];
    const humVals = [];
    const pressureVals = [];
    const directionVals = [];
    let wetCount = 0;
    let peakRain = null;
    let peakWind = null;
    let warmest = null;
    let coldest = null;

    const dailyMap = new Map();
    const monthlyMap = new Map();

    for (let i = 0; i < times.length; i++) {
      const ts = times[i];
      const dateIso = formatIsoDate(ts, timeZone);
      const monthIso = dateIso.slice(0, 7);

      if (!dailyMap.has(dateIso)) {
        dailyMap.set(dateIso, { temps: [], mins: [], maxs: [], rains: [], winds: [], gusts: [], hums: [], pressures: [], directions: [], total: 0 });
      }
      if (!monthlyMap.has(monthIso)) {
        monthlyMap.set(monthIso, { temps: [], mins: [], maxs: [], rains: [], winds: [], gusts: [], hums: [], pressures: [], directions: [], total: 0, dates: new Set() });
      }
      const dBucket = dailyMap.get(dateIso);
      const mBucket = monthlyMap.get(monthIso);
      dBucket.total++;
      mBucket.total++;
      mBucket.dates.add(dateIso);

      const t = series[tempKey]?.[i];
      if (isFiniteNum(t)) {
        const tv = Number(t);
        tempVals.push(tv);
        dBucket.temps.push(tv);
        mBucket.temps.push(tv);
        if (!warmest || tv > warmest.val) warmest = { time: ts, val: tv };
        if (!coldest || tv < coldest.val) coldest = { time: ts, val: tv };
      }

      const tMin = isHourly ? t : series.temperature_2m_min?.[i];
      const tMax = isHourly ? t : series.temperature_2m_max?.[i];
      if (isFiniteNum(tMin)) {
        const v = Number(tMin);
        minVals.push(v);
        dBucket.mins.push(v);
        mBucket.mins.push(v);
      }
      if (isFiniteNum(tMax)) {
        const v = Number(tMax);
        maxVals.push(v);
        dBucket.maxs.push(v);
        mBucket.maxs.push(v);
      }

      const r = series[rainKey]?.[i];
      if (isFiniteNum(r)) {
        const rv = Number(r);
        rainVals.push(rv);
        dBucket.rains.push(rv);
        mBucket.rains.push(rv);
        if (rv > 0) wetCount++;
        if (!peakRain || rv > peakRain.val) peakRain = { time: ts, val: rv };
      }

      const w = series[windKey]?.[i];
      if (isFiniteNum(w)) {
        const wv = Number(w);
        windVals.push(wv);
        dBucket.winds.push(wv);
        mBucket.winds.push(wv);
        if (!peakWind || wv > peakWind.val) peakWind = { time: ts, val: wv };
      }

      const g = series[gustKey]?.[i];
      if (isFiniteNum(g)) {
        const gv = Number(g);
        gustVals.push(gv);
        dBucket.gusts.push(gv);
      }

      const hm = series[humKey]?.[i];
      if (isFiniteNum(hm)) {
        const hv = Number(hm);
        humVals.push(hv);
        dBucket.hums.push(hv);
        mBucket.hums.push(hv);
      }

      const pressure = series[pressureKey]?.[i];
      if (isFiniteNum(pressure)) {
        const value = Number(pressure);
        pressureVals.push(value);
        dBucket.pressures.push(value);
        mBucket.pressures.push(value);
      }

      const direction = series[directionKey]?.[i];
      if (isFiniteNum(direction)) {
        const value = Number(direction);
        directionVals.push(value);
        dBucket.directions.push(value);
        mBucket.directions.push(value);
      }
    }

    const avg = arr => arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null;
    const meanDirection = values => {
      if (!values.length) return null;
      const radians = values.map(value => value * Math.PI / 180);
      const x = radians.reduce((sum, value) => sum + Math.cos(value), 0);
      const y = radians.reduce((sum, value) => sum + Math.sin(value), 0);
      if (Math.hypot(x, y) < 1e-8) return null;
      return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
    };
    const meanTempC = avg(tempVals);
    const minTempC = minVals.length ? Math.min(...minVals) : (tempVals.length ? Math.min(...tempVals) : null);
    const maxTempC = maxVals.length ? Math.max(...maxVals) : (tempVals.length ? Math.max(...tempVals) : null);
    const rainComplete = rainVals.length === times.length && times.length > 0;
    const totalRainMm = rainComplete ? rainVals.reduce((s, v) => s + v, 0) : null;
    const meanWindKmh = avg(windVals);
    const maxWindKmh = windVals.length ? Math.max(...windVals) : null;
    const maxGustKmh = gustVals.length ? Math.max(...gustVals) : null;
    const meanHumPct = avg(humVals);
    const minHumPct = humVals.length ? Math.min(...humVals) : null;
    const maxHumPct = humVals.length ? Math.max(...humVals) : null;
    const meanPressureHpa = avg(pressureVals);
    const minPressureHpa = pressureVals.length ? Math.min(...pressureVals) : null;
    const maxPressureHpa = pressureVals.length ? Math.max(...pressureVals) : null;
    const meanWindDirectionDeg = meanDirection(directionVals);

    const coverageFor = (validCount) => {
      const total = times.length;
      const valid = validCount;
      return {
        valid,
        missing: Math.max(0, total - valid),
        total,
        percent: total ? (valid / total) * 100 : 0
      };
    };
    const coverage = {
      temperature: coverageFor(tempVals.length),
      precipitation: coverageFor(rainVals.length),
      wind: coverageFor(windVals.length),
      humidity: coverageFor(humVals.length),
      pressure: coverageFor(pressureVals.length),
      direction: coverageFor(directionVals.length)
    };
    const unavailableVariables = Object.entries(coverage)
      .filter(([, item]) => item.valid === 0)
      .map(([name]) => name);

    let humidityTrendText = "Humidity trend unavailable.";
    if (humVals.length >= 4) {
      const mid = Math.floor(humVals.length / 2);
      const firstHalf = avg(humVals.slice(0, mid));
      const secondHalf = avg(humVals.slice(mid));
      const diff = secondHalf - firstHalf;
      const dir = diff > 3 ? "increasing" : diff < -3 ? "decreasing" : "stable";
      humidityTrendText = `Mean relative humidity is ${fmt(meanHumPct, 0)}% (range ${fmt(minHumPct, 0)}%–${fmt(maxHumPct, 0)}%), showing a ${dir} trend (${diff >= 0 ? "+" : ""}${fmt(diff, 1)} percentage points between first and second half of the selected period).`;
    } else if (meanHumPct != null) {
      humidityTrendText = `Mean relative humidity is ${fmt(meanHumPct, 0)}% (${humVals.length}/${times.length} valid points).`;
    }

    const summaryRows = [
      ["Selected Date Range", `${esc(range.start)} to ${esc(range.end)} (${esc(type)})`],
      ["Dataset", isHourly ? "Open-Meteo ERA5 Hourly Reanalysis" : "Open-Meteo ERA5 Daily Reanalysis"],
      ["Mean Temperature", meanTempC == null ? "Data unavailable" : `${reportValue(convTemp(meanTempC, prefs), u.temp)} (${tempVals.length}/${times.length} points)`],
      ["Period Min / Max Temp", minTempC == null || maxTempC == null ? "Data unavailable" : `${reportValue(convTemp(minTempC, prefs), u.temp)} / ${reportValue(convTemp(maxTempC, prefs), u.temp)}`],
      ["Total Precipitation", totalRainMm == null ? `Data unavailable (${rainVals.length}/${times.length} points)` : `${reportValue(convRain(totalRainMm, prefs), u.rain, u.rainDec)} (${wetCount} wet ${isHourly ? "hours" : "days"})`],
      ["Mean / Max Wind Speed", meanWindKmh == null ? "Data unavailable" : `${reportValue(convWind(meanWindKmh, prefs), u.wind)} / ${reportValue(convWind(maxWindKmh, prefs), u.wind)}`],
      ["Mean Wind Direction", meanWindDirectionDeg == null ? "Data unavailable" : `${reportValue(meanWindDirectionDeg, "°", 0)} ${compassDirection(meanWindDirectionDeg)}`],
      ["Peak Wind Gust", maxGustKmh == null ? "Data unavailable" : reportValue(convWind(maxGustKmh, prefs), u.wind)],
      ["Mean Relative Humidity", meanHumPct == null ? "Data unavailable" : `${reportValue(meanHumPct, "%", 0)} (range ${fmt(minHumPct, 0)}–${fmt(maxHumPct, 0)}%)`],
      ["Mean / Min / Max Sea-Level Pressure", meanPressureHpa == null ? "Data unavailable" : `${reportValue(convPressure(meanPressureHpa, prefs), u.pressure, u.pressureDec)} / ${reportValue(convPressure(minPressureHpa, prefs), u.pressure, u.pressureDec)} / ${reportValue(convPressure(maxPressureHpa, prefs), u.pressure, u.pressureDec)}`]
    ];

    const dailyRows = Array.from(dailyMap.entries()).map(([dateStr, b]) => {
      const tMean = avg(b.temps);
      const tMin = b.mins.length ? Math.min(...b.mins) : null;
      const tMax = b.maxs.length ? Math.max(...b.maxs) : null;
      const rComplete = b.rains.length === b.total && b.total > 0;
      const rSum = rComplete ? b.rains.reduce((s, v) => s + v, 0) : null;
      const wMax = b.winds.length ? Math.max(...b.winds) : null;
      const gMax = b.gusts.length ? Math.max(...b.gusts) : null;
      const hMean = avg(b.hums);
      const direction = meanDirection(b.directions);
      const pressure = avg(b.pressures);
      return [
        esc(dateStr),
        tMean == null ? "Data unavailable" : reportValue(convTemp(tMean, prefs), u.temp),
        tMin == null || tMax == null ? "Data unavailable" : `${reportValue(convTemp(tMin, prefs), u.temp)} / ${reportValue(convTemp(tMax, prefs), u.temp)}`,
        rSum == null ? `Data unavailable (${b.rains.length}/${b.total})` : reportValue(convRain(rSum, prefs), u.rain, u.rainDec),
        wMax == null ? "Data unavailable" : `${reportValue(convWind(wMax, prefs), u.wind)}${gMax != null ? ` (gust ${fmt(convWind(gMax, prefs), 1)})` : ""}`,
        hMean == null ? "Data unavailable" : reportValue(hMean, "%", 0),
        direction == null ? "Data unavailable" : `${reportValue(direction, "°", 0)} ${compassDirection(direction)}`,
        pressure == null ? "Data unavailable" : reportValue(convPressure(pressure, prefs), u.pressure, u.pressureDec)
      ];
    });

    const parseIso = value => {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
      return match ? { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) } : null;
    };
    const rangeStart = parseIso(range.start);
    const rangeEnd = parseIso(range.end);
    const daysInMonth = monthStr => {
      const [year, month] = monthStr.split("-").map(Number);
      return new Date(Date.UTC(year, month, 0)).getUTCDate();
    };
    const monthlyRows = Array.from(monthlyMap.entries()).map(([monthStr, b]) => {
      const tMean = avg(b.temps);
      const tMin = b.mins.length ? Math.min(...b.mins) : null;
      const tMax = b.maxs.length ? Math.max(...b.maxs) : null;
      const rComplete = b.rains.length === b.total && b.total > 0;
      const rSum = rComplete ? b.rains.reduce((s, v) => s + v, 0) : null;
      const wMean = avg(b.winds);
      const wMax = b.winds.length ? Math.max(...b.winds) : null;
      const hMean = avg(b.hums);
      const direction = meanDirection(b.directions);
      const pressure = avg(b.pressures);
      const [year, month] = monthStr.split("-").map(Number);
      const monthDays = daysInMonth(monthStr);
      const rangeCoversFullMonth =
        rangeStart && rangeEnd &&
        rangeStart.year === year && rangeStart.month === month &&
        rangeStart.day === 1 &&
        rangeEnd.year === year && rangeEnd.month === month &&
        rangeEnd.day === monthDays;
      const expectedRecords = isHourly ? monthDays * 24 : monthDays;
      const timestampComplete =
        b.dates.size === monthDays &&
        b.total >= expectedRecords;
      const periodStatus = rangeCoversFullMonth && timestampComplete
        ? "Complete month"
        : `Partial period (${b.dates.size}/${monthDays} dates, ${b.total} observations)`;
      return [
        `${esc(monthStr)} · ${esc(periodStatus)}`,
        tMean == null ? "Data unavailable" : `${reportValue(convTemp(tMean, prefs), u.temp)} (${b.temps.length}/${b.total})`,
        tMin == null || tMax == null ? "Data unavailable" : `${reportValue(convTemp(tMin, prefs), u.temp)} / ${reportValue(convTemp(tMax, prefs), u.temp)}`,
        rSum == null ? `Data unavailable (${b.rains.length}/${b.total})` : `${reportValue(convRain(rSum, prefs), u.rain, u.rainDec)} (${b.rains.length}/${b.total})`,
        wMean == null ? "Data unavailable" : `${reportValue(convWind(wMean, prefs), u.wind)} / ${reportValue(convWind(wMax, prefs), u.wind)}`,
        hMean == null ? "Data unavailable" : reportValue(hMean, "%", 0),
        direction == null ? "Data unavailable" : `${reportValue(direction, "°", 0)} ${compassDirection(direction)}`,
        pressure == null ? "Data unavailable" : reportValue(convPressure(pressure, prefs), u.pressure, u.pressureDec)
      ];
    });

    return {
      meanTempC, minTempC, maxTempC, totalRainMm, rainComplete, wetCount,
      meanWindKmh, maxWindKmh, maxGustKmh, meanWindDirectionDeg, meanHumPct, minHumPct, maxHumPct,
      meanPressureHpa, minPressureHpa, maxPressureHpa,
      warmest, coldest, peakRain, peakWind,
      humidityTrendText,
      summaryRows, dailyRows, monthlyRows,
      validTempCount: tempVals.length, totalRecords: times.length,
      coverage, unavailableVariables
    };
  }

  function buildHistoricalReportHtml(ctx) {
    const {
      locationName, lat, lon, timeZone, historyResponse, historyType,
      historyRange, historyRetrievedAt, prefs, chartImages, nowMs
    } = ctx;
    const now = nowMs ?? Date.now();
    const u = unitLabels(prefs);
    const tz = historyResponse.timezone || timeZone || "UTC";
    const stats = analyzeHistoricalRange(historyResponse, historyType, historyRange, prefs, tz);

    const chartFigs = (chartImages || []).filter(c => c && c.dataUrl).map(c =>
      `<figure class="report-chart-figure">
        <img src="${c.dataUrl}" alt="${esc(c.title)}">
        <figcaption>${esc(c.title)} (${esc(c.unit)})</figcaption>
      </figure>`
    ).join("");

    const dailyLimitNote = stats.dailyRows.length > 62
      ? `<p class="report-note">Showing first 62 of ${stats.dailyRows.length} daily summaries in print view; export CSV for the complete ${stats.totalRecords}-record series.</p>`
      : "";

    return `
      <header class="weather-report-header">
        <div class="report-header-top">
          <div>
            <p class="eyebrow">THE WEATHERLY · HISTORICAL REANALYSIS REPORT</p>
            <h2 id="historyReportHeading">Historical Climate Report: ${esc(locationName)}</h2>
          </div>
          <span class="report-badge report-badge-pass">HISTORICAL REANALYSIS (ERA5)</span>
        </div>
        <div class="report-meta-grid">
          <div><small>Selected Location &amp; Coords</small><strong>${esc(locationName)} (${fmt(lat, 4)}, ${fmt(lon, 4)})</strong><span>Archive Grid: ${fmt(historyResponse.latitude, 4)}, ${fmt(historyResponse.longitude, 4)} · Timezone: ${esc(tz)}</span></div>
          <div><small>Date Range &amp; Resolution</small><strong>${esc(historyRange.start)} → ${esc(historyRange.end)}</strong><span>Resolution: ${esc(historyType)} (${stats.totalRecords} records)</span></div>
          <div><small>Report Generated</small><strong>${esc(formatReportMillis(now, tz))}</strong><span>Archive Retrieved: ${esc(formatReportMillis(historyRetrievedAt, tz))}</span></div>
          <div><small>Data Source &amp; Units</small><strong>Open-Meteo Historical Archive (ERA5)</strong><span>Units: ${esc(u.temp)} · ${esc(u.wind)} · ${esc(u.rain)} · ${esc(u.pressure)}</span></div>
        </div>
      </header>

      <section class="report-block">
        <h3>1. Historical Summary Metrics</h3>
        ${reportTable(["Metric", "Retrieved Value"], stats.summaryRows)}
      </section>

      <section class="report-block">
        <h3>2. Historical Temperature Analysis</h3>
        <p>Period mean temperature is ${reportValue(convTemp(stats.meanTempC, prefs), u.temp)}, spanning from a minimum of ${reportValue(convTemp(stats.minTempC, prefs), u.temp)} to a maximum of ${reportValue(convTemp(stats.maxTempC, prefs), u.temp)}.${stats.warmest ? ` Warmest point: ${fmt(convTemp(stats.warmest.val, prefs), 1)} ${esc(u.temp)} on ${esc(formatDateTime(stats.warmest.time, tz))}.` : ""}${stats.coldest ? ` Coldest point: ${fmt(convTemp(stats.coldest.val, prefs), 1)} ${esc(u.temp)} on ${esc(formatDateTime(stats.coldest.time, tz))}.` : ""}</p>
      </section>

      <section class="report-block">
        <h3>3. Rainfall Summary</h3>
        <p>Total retrieved precipitation across the period: <strong>${stats.totalRainMm == null ? "Data unavailable (incomplete records)" : `${fmt(convRain(stats.totalRainMm, prefs), u.rainDec)} ${esc(u.rain)}`}</strong> across ${stats.wetCount} wet ${historyType === "hourly" ? "hours" : "days"}.${stats.peakRain && stats.peakRain.val > 0 ? ` Peak precipitation occurred on ${esc(formatDateTime(stats.peakRain.time, tz))} (${fmt(convRain(stats.peakRain.val, prefs), u.rainDec)} ${esc(u.rain)}).` : ""}</p>
      </section>

      <section class="report-block">
        <h3>4. Wind Analysis</h3>
        <p>Mean wind speed is ${reportValue(convWind(stats.meanWindKmh, prefs), u.wind)}, peaking at ${reportValue(convWind(stats.maxWindKmh, prefs), u.wind)}${stats.meanWindDirectionDeg == null ? "" : `, with a circular-mean direction of ${reportValue(stats.meanWindDirectionDeg, "°", 0)} ${esc(compassDirection(stats.meanWindDirectionDeg))}`}${stats.maxGustKmh != null ? ` and maximum gusts of ${reportValue(convWind(stats.maxGustKmh, prefs), u.wind)}` : ""}.${stats.peakWind ? ` Peak wind period occurred around ${esc(formatDateTime(stats.peakWind.time, tz))}.` : ""}</p>
      </section>

      <section class="report-block">
        <h3>5. Humidity Trends</h3>
        <p>${esc(stats.humidityTrendText)}</p>
      </section>

      <section class="report-block">
        <h3>6. Atmospheric Pressure</h3>
        <p>Mean sea-level pressure is ${reportValue(convPressure(stats.meanPressureHpa, prefs), u.pressure, u.pressureDec)} across the selected period, ranging from ${reportValue(convPressure(stats.minPressureHpa, prefs), u.pressure, u.pressureDec)} to ${reportValue(convPressure(stats.maxPressureHpa, prefs), u.pressure, u.pressureDec)}. ${stats.meanPressureHpa == null ? "Pressure records were not available in this archive response." : "Pressure values are provider reanalysis estimates, not station observations."}</p>
      </section>

      <section class="report-block">
        <h3>7. Monthly / Partial-Period Records</h3>
        ${reportTable(["Month", `Mean Temp (${u.temp})`, `Min / Max (${u.temp})`, `Total Precip (${u.rain})`, `Mean / Max Wind (${u.wind})`, "Mean Humidity", "Mean Wind Direction", `Mean Pressure (${u.pressure})`], stats.monthlyRows, "No monthly comparison data available.")}
      </section>

      <section class="report-block">
        <h3>8. Daily Comparison</h3>
        ${dailyLimitNote}
        ${reportTable(["Local Date", `Mean Temp (${u.temp})`, `Min / Max (${u.temp})`, `Precip (${u.rain})`, `Max Wind / Gust (${u.wind})`, "Mean Humidity", "Mean Wind Direction", `Mean Pressure (${u.pressure})`], stats.dailyRows.slice(0, 62), "No daily comparison data available.")}
      </section>

      ${chartFigs ? `<section class="report-block"><h3>9. Historical Visual Trends</h3><div class="report-charts-grid">${chartFigs}</div></section>` : ""}

      <footer class="report-provenance">
        <h3>Historical Data Provenance</h3>
        <p>Source: Open-Meteo ERA5 Reanalysis Archive (model-based historical reconstruction, never generated from current forecasts). Missing values are reported as Data unavailable.</p>
      </footer>`;
  }

  /* -------------------- Phase 7: Structured CSV Builders -------------------- */
  function buildForecastCsvData(ctx) {
    const {
      locationName, lat, lon, timeZone, forecast, forecastRetrievedAt,
      airQuality, ensembleUncertainty, prefs, nowMs
    } = ctx;
    const u = unitLabels(prefs);
    const hourly = forecast.hourly;
    const daily = forecast.daily;
    const times = hourly.time.map(Number);
    const curSec = Number(forecast.current.time);
    let start = times.findIndex((t, i) => curSec < t || (curSec >= t && curSec < (times[i + 1] ?? Infinity)));
    if (start < 0) start = 0;
    const end = Math.min(hourly.time.length, start + 24);

    const metadata = [
      ["Report Type", "The Weatherly - Forecast & Environmental CSV Export"],
      ["Location", locationName],
      ["Coordinates", `${fmt(lat, 5)}, ${fmt(lon, 5)}`],
      ["Provider Grid Coordinates", `${fmt(forecast.latitude, 4)}, ${fmt(forecast.longitude, 4)}`],
      ["Timezone", timeZone],
      ["Data Providers", "Open-Meteo Forecast API; Open-Meteo Air Quality API; Open-Meteo Ensemble API"],
      ["Data Class", "Model Forecast & Model Estimates (not ground-station observations)"],
      ["Forecast Retrieved At", formatReportMillis(forecastRetrievedAt, timeZone)],
      ["CSV Exported At", formatReportMillis(nowMs ?? Date.now(), timeZone)],
      ["Measurement Units", `Temp: ${u.temp} | Wind: ${u.wind} | Precip: ${u.rain} | Pressure: ${u.pressure}`],
      ["Ensemble Uncertainty", ensembleUncertainty ? `${ensembleUncertainty.memberCount} members; 24h mean temp spread ${fmt(convTempDelta(ensembleUncertainty.meanTempSpread24hC, prefs), 1)} ${u.temp}` : "Data unavailable"],
      []
    ];

    const headers = [
      "record_type", "data_class", "location", "local_time_or_date", "timezone",
      `temperature (${u.temp})`, `feels_like (${u.temp})`, `dew_point (${u.temp})`,
      `min_temp (${u.temp})`, `max_temp (${u.temp})`,
      `precipitation (${u.rain})`, "precip_probability (%)",
      `wind_speed (${u.wind})`, `wind_gusts (${u.wind})`, "wind_direction_deg",
      `pressure_msl (${u.pressure})`, "humidity (%)", "cloud_cover (%)", "uv_index", "condition"
    ];

    const rows = [];
    for (let i = start; i < end; i++) {
      rows.push([
        "hourly", "model_forecast", locationName, formatDateTime(hourly.time[i], timeZone), timeZone,
        convTemp(hourly.temperature_2m[i], prefs),
        convTemp(hourly.apparent_temperature?.[i], prefs),
        convTemp(hourly.dew_point_2m?.[i], prefs),
        "", "",
        convRain(hourly.precipitation?.[i], prefs),
        hourly.precipitation_probability?.[i] ?? "",
        convWind(hourly.wind_speed_10m?.[i], prefs),
        convWind(hourly.wind_gusts_10m?.[i], prefs),
        hourly.wind_direction_10m?.[i] ?? "",
        convPressure(hourly.pressure_msl?.[i], prefs),
        hourly.relative_humidity_2m?.[i] ?? "",
        hourly.cloud_cover?.[i] ?? "",
        hourly.uv_index?.[i] ?? "",
        codeLabel(hourly.weather_code?.[i])
      ]);
    }
    for (let i = 0; i < daily.time.length; i++) {
      rows.push([
        "daily", "model_forecast", locationName, formatDateOnly(daily.time[i], timeZone), timeZone,
        "", "", "",
        convTemp(daily.temperature_2m_min?.[i], prefs),
        convTemp(daily.temperature_2m_max?.[i], prefs),
        convRain(daily.precipitation_sum?.[i], prefs),
        daily.precipitation_probability_max?.[i] ?? "",
        convWind(daily.wind_speed_10m_max?.[i], prefs),
        convWind(daily.wind_gusts_10m_max?.[i], prefs),
        "", "", "", "",
        daily.uv_index_max?.[i] ?? "",
        codeLabel(daily.weather_code?.[i])
      ]);
    }
    if (airQuality?.current) {
      const a = airQuality.current;
      rows.push([]);
      rows.push(["air_quality_summary", "model_estimate", "us_aqi", "eu_aqi", "pm2_5 (ug/m3)", "pm10 (ug/m3)", "ozone (ug/m3)", "no2 (ug/m3)", "dust (ug/m3)"]);
      rows.push(["current_air_quality", "model_estimate", a.us_aqi ?? "Data unavailable", a.european_aqi ?? "Data unavailable", a.pm2_5 ?? "Data unavailable", a.pm10 ?? "Data unavailable", a.ozone ?? "Data unavailable", a.nitrogen_dioxide ?? "Data unavailable", a.dust ?? "Data unavailable"]);
    }

    return { headers, rows: [...metadata, headers, ...rows] };
  }

  function buildHistoryCsvData(ctx) {
    const {
      locationName, lat, lon, timeZone, historyResponse, historyType,
      historyRange, historyRetrievedAt, prefs, nowMs
    } = ctx;
    const u = unitLabels(prefs);
    const tz = historyResponse.timezone || timeZone || "UTC";
    const series = historyType === "hourly" ? historyResponse.hourly : historyResponse.daily;
    const isHourly = historyType === "hourly";

    const metadata = [
      ["Report Type", "The Weatherly - Historical Reanalysis CSV Export"],
      ["Location", locationName],
      ["Coordinates", `${fmt(lat, 5)}, ${fmt(lon, 5)}`],
      ["Archive Grid Coordinates", `${fmt(historyResponse.latitude, 4)}, ${fmt(historyResponse.longitude, 4)}`],
      ["Timezone", tz],
      ["Date Range", `${historyRange.start} to ${historyRange.end}`],
      ["Resolution", historyType],
      ["Data Provider", "Open-Meteo Historical Archive API (ERA5 Reanalysis)"],
      ["Archive Retrieved At", formatReportMillis(historyRetrievedAt, tz)],
      ["CSV Exported At", formatReportMillis(nowMs ?? Date.now(), tz)],
      ["Measurement Units", `Temp: ${u.temp} | Wind: ${u.wind} | Precip: ${u.rain} | Pressure: ${u.pressure}`],
      []
    ];

    const headers = [
      "record_type", "data_class", "location", "local_time_or_date", "timezone",
      `temperature (${u.temp})`, `min_temp (${u.temp})`, `max_temp (${u.temp})`,
      `precipitation (${u.rain})`, `wind_speed (${u.wind})`, `wind_gusts (${u.wind})`,
      "wind_direction_deg", "humidity (%)", `pressure_msl (${u.pressure})`, "condition"
    ];

    const tempKey = isHourly ? "temperature_2m" : "temperature_2m_mean";
    const rainKey = isHourly ? "precipitation" : "precipitation_sum";
    const windKey = isHourly ? "wind_speed_10m" : "wind_speed_10m_max";
    const gustKey = isHourly ? "wind_gusts_10m" : "wind_gusts_10m_max";
    const dirKey = isHourly ? "wind_direction_10m" : "wind_direction_10m_dominant";
    const humKey = isHourly ? "relative_humidity_2m" : "relative_humidity_2m_mean";

    const dataRows = series.time.map((ts, i) => [
      historyType,
      "historical_reanalysis_era5",
      locationName,
      isHourly ? formatDateTime(ts, tz) : formatIsoDate(ts, tz),
      tz,
      convTemp(series[tempKey]?.[i], prefs) ?? "",
      isHourly ? "" : (convTemp(series.temperature_2m_min?.[i], prefs) ?? ""),
      isHourly ? "" : (convTemp(series.temperature_2m_max?.[i], prefs) ?? ""),
      convRain(series[rainKey]?.[i], prefs) ?? "",
      convWind(series[windKey]?.[i], prefs) ?? "",
      convWind(series[gustKey]?.[i], prefs) ?? "",
      series[dirKey]?.[i] ?? "",
      series[humKey]?.[i] ?? "",
      convPressure(series[isHourly ? "pressure_msl" : "pressure_msl_mean"]?.[i], prefs) ?? "",
      isHourly ? codeLabel(series.weather_code?.[i]) : ""
    ]);

    return { headers, rows: [...metadata, headers, ...dataRows] };
  }

  const api = {
    esc,
    convTemp,
    convTempDelta,
    convWind,
    convRain,
    convPressure,
    unitLabels,
    fmt,
    reportValue,
    formatVisibility,
    compassDirection,
    beaufortLabel,
    codeLabel,
    formatDateTime,
    formatTimeOnly,
    formatDateOnly,
    formatIsoDate,
    formatReportMillis,
    pressureTendency,
    analyzeTemperature,
    analyzePrecipitation,
    analyzeWind,
    analyzeHumidityPressure,
    analyzeHistoricalRange,
    buildForecastReportHtml,
    buildHistoricalReportHtml,
    buildForecastCsvData,
    buildHistoryCsvData
  };

  root.WeatherReport = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
