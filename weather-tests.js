(function (root) {
  "use strict";

  const WV = root.WeatherValidation || require("./weather-validation.js");
  const WR = root.WeatherReport || require("./weather-report.js");
  const WAQI = root.WeatherAqi || require("./weather-aqi.js");

  function assert(condition, message) {
    if (!condition) throw new Error(message || "Assertion failed");
  }

  function assertEqual(actual, expected, label) {
    if (actual !== expected) {
      throw new Error(`${label || "Assertion"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  }

  function assertClose(actual, expected, tol = 1e-4, label = "Numeric assertion") {
    if (typeof actual !== "number" || !Number.isFinite(actual) || Math.abs(actual - expected) > tol) {
      throw new Error(`${label}: expected ~${expected}, got ${actual}`);
    }
  }

  function buildFixtureForecast(overrides = {}) {
    const baseTime = 1766016000; // 2025-12-18T00:00:00Z
    const hourlyTime = Array.from({ length: 48 }, (_, i) => baseTime + i * 3600);
    const dailyTime = Array.from({ length: 7 }, (_, i) => baseTime + i * 86400);

    const hourlyTemp = hourlyTime.map((_, i) => Number((20 + 4 * Math.sin((i / 24) * 2 * Math.PI) + (i * 0.05)).toFixed(1)));
    const hourlyFeels = hourlyTemp.map(t => Number((t + 2.5).toFixed(1)));
    const hourlyDew = hourlyTemp.map(t => Number((t - 5).toFixed(1)));
    const hourlyHum = hourlyTime.map((_, i) => 60 + (i % 12) * 2);
    const hourlyPrecip = hourlyTime.map((_, i) => (i >= 4 && i <= 6 ? 2.4 : 0));
    const hourlyProb = hourlyTime.map((_, i) => (i >= 4 && i <= 6 ? 75 : 10));
    const hourlyWind = hourlyTime.map((_, i) => 12 + (i % 8));
    const hourlyGust = hourlyWind.map(w => w + 10);
    const hourlyDir = hourlyTime.map((_, i) => (i < 10 ? 90 : 210)); // 120 deg shift at i=10
    const hourlyPressure = hourlyTime.map((_, i) => Number((1015 - i * 0.2).toFixed(1)));
    const hourlyCloud = hourlyTime.map(() => 45);
    const hourlyVis = hourlyTime.map(() => 10000);
    const hourlyUv = hourlyTime.map((_, i) => (i % 24 >= 9 && i % 24 <= 15 ? 6.5 : 0));
    const hourlyCode = hourlyTime.map((_, i) => (i >= 4 && i <= 6 ? 61 : 1));

    const fixture = {
      latitude: 12.9716,
      longitude: 77.5946,
      timezone: "Asia/Kolkata",
      elevation: 920,
      current: {
        time: baseTime,
        temperature_2m: hourlyTemp[0],
        relative_humidity_2m: hourlyHum[0],
        apparent_temperature: hourlyFeels[0],
        is_day: 1,
        precipitation: 0,
        rain: 0,
        weather_code: 1,
        cloud_cover: 45,
        pressure_msl: 1015,
        wind_speed_10m: 12,
        wind_direction_10m: 90,
        wind_gusts_10m: 22,
        visibility: 10000
      },
      current_units: {
        temperature_2m: "°C",
        apparent_temperature: "°C",
        relative_humidity_2m: "%",
        precipitation: "mm",
        wind_speed_10m: "km/h",
        pressure_msl: "hPa",
        cloud_cover: "%"
      },
      hourly: {
        time: hourlyTime,
        temperature_2m: hourlyTemp,
        relative_humidity_2m: hourlyHum,
        dew_point_2m: hourlyDew,
        apparent_temperature: hourlyFeels,
        precipitation_probability: hourlyProb,
        precipitation: hourlyPrecip,
        weather_code: hourlyCode,
        pressure_msl: hourlyPressure,
        cloud_cover: hourlyCloud,
        visibility: hourlyVis,
        wind_speed_10m: hourlyWind,
        wind_direction_10m: hourlyDir,
        wind_gusts_10m: hourlyGust,
        uv_index: hourlyUv
      },
      hourly_units: {
        temperature_2m: "°C",
        dew_point_2m: "°C",
        apparent_temperature: "°C",
        relative_humidity_2m: "%",
        precipitation: "mm",
        precipitation_probability: "%",
        wind_speed_10m: "km/h",
        pressure_msl: "hPa",
        cloud_cover: "%",
        visibility: "m"
      },
      daily: {
        time: dailyTime,
        weather_code: [61, 1, 2, 0, 1, 3, 63],
        temperature_2m_max: [27.5, 28.0, 28.4, 29.0, 29.2, 28.8, 27.1],
        temperature_2m_min: [16.2, 16.5, 17.0, 17.1, 17.4, 17.2, 16.8],
        sunrise: dailyTime.map(t => t + 6 * 3600),
        sunset: dailyTime.map(t => t + 18 * 3600),
        daylight_duration: dailyTime.map(() => 43200),
        uv_index_max: [7.1, 7.5, 7.8, 8.0, 7.4, 6.9, 6.2],
        precipitation_sum: [7.2, 0, 0, 0, 0.4, 1.2, 8.5],
        precipitation_probability_max: [75, 10, 15, 5, 25, 40, 80],
        wind_speed_10m_max: [19, 18, 17, 15, 16, 21, 24],
        wind_gusts_10m_max: [32, 30, 28, 26, 27, 35, 42]
      },
      daily_units: {
        temperature_2m_max: "°C",
        temperature_2m_min: "°C",
        precipitation_sum: "mm",
        precipitation_probability_max: "%",
        wind_speed_10m_max: "km/h"
      }
    };
    return Object.assign(fixture, overrides);
  }

  function runAllTests() {
    const results = [];
    const test = (name, fn) => {
      try {
        fn();
        results.push({ name, passed: true });
      } catch (error) {
        results.push({ name, passed: false, error: error.message });
      }
    };

    test("1. Validates accurate forecast payload and freshness", () => {
      const f = buildFixtureForecast();
      const nowMs = f.current.time * 1000 + 3600 * 1000; // 1h old
      const res = WV.validateForecastDataset(f, 12.9716, 77.5946, nowMs);
      assert(res.valid, `Expected valid forecast, got errors: ${res.errors.join("; ")}`);
      assertEqual(res.warnings.length, 0, "No warnings expected on clean fixture");
      assert(!res.staleness.isStale, "1-hour old data should not be stale");
    });

    test("2. Rejects mismatched coordinates and unsupported timezone", () => {
      const f = buildFixtureForecast();
      f.latitude = 40.0;
      const res = WV.validateForecastDataset(f, 12.9716, 77.5946, f.current.time * 1000);
      assert(!res.valid, "Mismatched coordinates must fail validation");

      const f2 = buildFixtureForecast();
      f2.timezone = "Invalid/Zone_Test";
      const res2 = WV.validateForecastDataset(f2, 12.9716, 77.5946, f2.current.time * 1000);
      assert(!res2.valid, "Unsupported timezone must fail validation");
    });

    test("3. Rejects unexpected measurement units and out-of-range values", () => {
      const f = buildFixtureForecast();
      f.current_units = { ...f.current_units, temperature_2m: "°F" };
      const res = WV.validateForecastDataset(f, 12.9716, 77.5946, f.current.time * 1000);
      assert(!res.valid, "Unexpected unit °F must fail validation");

      const f2 = buildFixtureForecast();
      f2.hourly.relative_humidity_2m[3] = 135;
      const res2 = WV.validateForecastDataset(f2, 12.9716, 77.5946, f2.current.time * 1000);
      assert(!res2.valid, "Out-of-range humidity (135%) must fail validation");
    });

    test("4. Prevents duplicate/non-monotonic timestamps and detects stale data", () => {
      const f = buildFixtureForecast();
      f.hourly.time[5] = f.hourly.time[4]; // duplicate timestamp
      const res = WV.validateForecastDataset(f, 12.9716, 77.5946, f.current.time * 1000);
      assert(!res.valid, "Duplicate hourly timestamps must fail validation");

      const f2 = buildFixtureForecast();
      const staleNowMs = f2.current.time * 1000 + 8 * 3600 * 1000; // 8h old
      const res2 = WV.validateForecastDataset(f2, 12.9716, 77.5946, staleNowMs);
      assert(res2.staleness.isStale, "8h old forecast must be flagged stale");
      assert(res2.warnings.some(w => w.includes("stale")), "Stale warning expected");
    });

    test("5. Detects physical inconsistencies (dew point > temp, Tmin > Tmax)", () => {
      const f = buildFixtureForecast();
      f.hourly.dew_point_2m[2] = f.hourly.temperature_2m[2] + 3.0;
      const res = WV.validateForecastDataset(f, 12.9716, 77.5946, f.current.time * 1000);
      assert(res.warnings.some(w => w.includes("dew point")), "Dew point exceeding air temp should warn");

      const f2 = buildFixtureForecast();
      f2.daily.temperature_2m_min[0] = 35;
      f2.daily.temperature_2m_max[0] = 20;
      const res2 = WV.validateForecastDataset(f2, 12.9716, 77.5946, f2.current.time * 1000);
      assert(!res2.valid, "Daily Tmin > Tmax must fail validation");
    });

    test("6. Handles null/missing values transparently without fake zero replacement", () => {
      const f = buildFixtureForecast();
      f.hourly.precipitation[2] = null;
      f.current.visibility = null;
      const nowMs = f.current.time * 1000 + 1800 * 1000;
      const html = WR.buildForecastReportHtml({
        locationName: "Bengaluru, Karnataka, India",
        lat: 12.9716,
        lon: 77.5946,
        timeZone: "Asia/Kolkata",
        forecast: f,
        forecastRetrievedAt: nowMs,
        airQuality: null,
        airQualityRetrievedAt: null,
        ensembleUncertainty: null,
        ensembleRetrievedAt: null,
        historicalBaseline: null,
        baselineRetrievedAt: null,
        lastHistoryResponse: null,
        lastHistoryType: null,
        lastHistoryRange: null,
        historyRetrievedAt: null,
        prefs: { tempUnit: "C", windUnit: "kmh", pressureUnit: "metric" },
        riskLevels: [{ label: "Thermal stress", level: "Low", evidence: "Apparent temp 22.5 °C" }],
        overallHazard: "Low Risk",
        hazards: [],
        chartImages: [],
        nowMs
      });
      assert(html.includes("Data unavailable (23/24 valid hours)"), "Incomplete 24h precip must report Data unavailable with exact count");
      assert(html.includes("Data unavailable"), "Missing visibility & air quality must display Data unavailable");
      assert(!html.includes("100% accurate"), "Must never claim 100% accuracy");
    });

    test("7. Verifies unit conversions and report values match raw API values", () => {
      const f = buildFixtureForecast();
      const prefsImp = { tempUnit: "F", windUnit: "mph", pressureUnit: "imperial" };
      assertClose(WR.convTemp(20, prefsImp), 68, 1e-4, "20C -> 68F");
      assertClose(WR.convWind(100, prefsImp), 62.1371, 1e-3, "100km/h -> mph");
      assertClose(WR.convRain(25.4, prefsImp), 1.0, 1e-4, "25.4mm -> 1in");
      assertClose(WR.convPressure(1015, prefsImp), 29.9729, 1e-3, "1015hPa -> inHg");

      const nowMs = f.current.time * 1000 + 1800 * 1000;
      const html = WR.buildForecastReportHtml({
        locationName: "Bengaluru, Karnataka, India",
        lat: 12.9716,
        lon: 77.5946,
        timeZone: "Asia/Kolkata",
        forecast: f,
        forecastRetrievedAt: nowMs,
        airQuality: { current: { us_aqi: 42, european_aqi: 30, pm2_5: 11.2, pm10: 18.4, ozone: 54, nitrogen_dioxide: 12, dust: 5 } },
        airQualityRetrievedAt: nowMs,
        ensembleUncertainty: null,
        ensembleRetrievedAt: null,
        historicalBaseline: null,
        baselineRetrievedAt: null,
        lastHistoryResponse: null,
        lastHistoryType: null,
        lastHistoryRange: null,
        historyRetrievedAt: null,
        prefs: prefsImp,
        riskLevels: [],
        overallHazard: "Low Risk",
        hazards: [],
        chartImages: [],
        nowMs
      });
      // 24h rain sum = 2.4 * 3 = 7.2 mm = 0.28346 in -> 0.28 in
      assert(html.includes("0.28 in"), "Report must convert 7.2 mm rain accurately to 0.28 in");
      // 68.0 °F for current 20.0 °C
      assert(html.includes("68.0 °F"), "Report must convert 20.0 °C to 68.0 °F");
      // 90° shift detection in wind analysis
      assert(html.includes("wind shift of 120°"), "Report must detect 120 deg wind direction shift");
      // Official warning vs API distinction
      assert(html.includes("Official Government Warnings"), "Report must include Official Government Warnings separation");
      assert(html.includes("12.9716"), "Report must display location coordinates");
      assert(html.includes("Asia/Kolkata"), "Report must display timezone");
    });

    test("8. Verifies ensemble uncertainty and historical baseline comparison calculations", () => {
      const f = buildFixtureForecast();
      const t0 = f.current.time;
      const ens = {
        latitude: 12.97,
        longitude: 77.59,
        timezone: "Asia/Kolkata",
        hourly: {
          time: Array.from({ length: 48 }, (_, i) => t0 + i * 3600),
          temperature_2m_member01: Array.from({ length: 48 }, () => 20),
          temperature_2m_member02: Array.from({ length: 48 }, () => 22),
          temperature_2m_member03: Array.from({ length: 48 }, () => 24)
        }
      };
      const unc = WV.computeEnsembleUncertainty(ens, t0, 24, 7);
      assertEqual(unc.memberCount, 3, "Ensemble member count");
      assertClose(unc.meanTempSpread24hC, 4.0, 1e-4, "24h ensemble spread");
      assertEqual(unc.confidence24h, "Moderate spread", "Spread 4.0°C -> Moderate spread");

      // Historical baseline check
      const baseline = {
        timezone: "Asia/Kolkata",
        daily: {
          time: [t0 - 365 * 86400, t0 - 2 * 365 * 86400],
          temperature_2m_mean: [18.0, 19.0],
          temperature_2m_max: [25.0, 26.0],
          temperature_2m_min: [15.0, 15.0],
          precipitation_sum: [1.0, 3.0],
          wind_speed_10m_max: [14.0, 16.0],
          relative_humidity_2m_mean: [65, 75]
        }
      };
      const comp = WV.computeHistoricalBaselineComparison(baseline, 20.0, f.daily, "Asia/Kolkata");
      assert(comp != null, "Baseline comparison should compute");
      assertClose(comp.histMeanTempC, 18.5, 1e-4, "Baseline mean temp");
      assertClose(comp.currentTempAnomalyC, 1.5, 1e-4, "Current anomaly +1.5°C");
    });

    test("9. Verifies historical date range validation & monthly/daily aggregation consistency", () => {
      const nowMs = Date.UTC(2026, 11, 18, 12, 0, 0);
      const validRange = WV.validateRange("2026-12-01", "2026-12-10", "daily", nowMs, "Asia/Kolkata", 5);
      assert(validRange.valid, "Valid past range should pass");
      const futureRange = WV.validateRange("2026-12-15", "2026-12-18", "daily", nowMs, "Asia/Kolkata", 5);
      assert(!futureRange.valid, "Range inside 5-day archive lag must fail");

      const base = 1764547200; // 2025-12-01T00:00:00Z
      const histResp = {
        latitude: 12.97,
        longitude: 77.59,
        timezone: "UTC",
        daily: {
          time: [base, base + 86400, base + 2 * 86400, base + 31 * 86400], // Dec (3d) + Jan (1d)
          temperature_2m_mean: [20, 22, 24, 18],
          temperature_2m_min: [15, 16, 17, 12],
          temperature_2m_max: [25, 28, 30, 24],
          precipitation_sum: [0, 5.0, 2.5, 1.0],
          wind_speed_10m_max: [12, 18, 15, 20],
          wind_gusts_10m_max: [20, 30, 25, 34],
          wind_direction_10m_dominant: [90, 95, 100, 180],
          relative_humidity_2m_mean: [60, 70, 80, 55]
        }
      };
      const summary = WR.analyzeHistoricalRange(
        histResp, "daily", { start: "2025-12-01", end: "2026-01-01" },
        { tempUnit: "C", windUnit: "kmh", pressureUnit: "metric" }, "UTC"
      );
      assertClose(summary.meanTempC, 21.0, 1e-4, "Historical mean temp");
      assertClose(summary.totalRainMm, 8.5, 1e-4, "Historical total rain");
      assertClose(summary.maxWindKmh, 20.0, 1e-4, "Historical max wind");
      assertClose(summary.meanHumPct, 66.25, 1e-4, "Historical mean humidity");
      assertEqual(summary.monthlyRows.length, 2, "Should group into 2 months (Dec & Jan)");
      assertEqual(summary.dailyRows.length, 4, "Should produce 4 daily rows");
    });

    test("10. Verifies CSV export provenance metadata and value parity", () => {
      const f = buildFixtureForecast();
      const nowMs = f.current.time * 1000;
      const csv = WR.buildForecastCsvData({
        locationName: "Bengaluru, India",
        lat: 12.9716,
        lon: 77.5946,
        timeZone: "Asia/Kolkata",
        forecast: f,
        forecastRetrievedAt: nowMs,
        airQuality: null,
        ensembleUncertainty: null,
        prefs: { tempUnit: "C", windUnit: "kmh", pressureUnit: "metric" },
        nowMs
      });
      const flat = csv.rows.map(r => r.join(",")).join("\n");
      assert(flat.includes("Open-Meteo Forecast API"), "CSV must include data provider metadata");
      assert(flat.includes("Asia/Kolkata"), "CSV must include timezone metadata");
      assert(flat.includes("12.97160, 77.59460"), "CSV must include coordinates metadata");
      const firstHourlyRow = csv.rows.find(r => r[0] === "hourly");
      assert(firstHourlyRow, "CSV must contain hourly rows");
      assertClose(firstHourlyRow[5], f.hourly.temperature_2m[0], 1e-4, "CSV hourly temp must equal API value");
    });

    test("11. Verifies US AQI categories remain synchronized", () => {
      assertEqual(WAQI.usAqi(143).label, "Unhealthy for Sensitive Groups", "US AQI 143 category");
      assertEqual(WAQI.usAqi(143).severity, "Moderate", "US AQI 143 risk severity");
      assertEqual(WAQI.usAqi(50).label, "Good", "US AQI 50 category");
      assertEqual(WAQI.usAqi(51).label, "Moderate", "US AQI 51 category");
      assertEqual(WAQI.usAqi(151).label, "Unhealthy", "US AQI 151 category");
      assertEqual(WAQI.usAqi(null).label, "Not available", "Missing US AQI");
      assertEqual(WAQI.euAqi(30).label, "Fair", "European AQI remains separate");
    });

    test("12. Verifies historical coverage metadata", () => {
      const base = 1764547200;
      const times = Array.from({ length: 192 }, (_, i) => base + i * 3600);
      const temp = times.map((_, i) => i < 173 ? 20 + i * 0.01 : null);
      const histResp = {
        latitude: 12.97,
        longitude: 77.59,
        timezone: "UTC",
        hourly: {
          time: times,
          temperature_2m: temp,
          relative_humidity_2m: times.map(() => 60),
          precipitation: times.map(() => 0),
          wind_speed_10m: times.map(() => 10),
          wind_gusts_10m: times.map(() => 15),
          wind_direction_10m: times.map(() => 180),
          pressure_msl: times.map(() => 1015)
        }
      };
      const stats = WR.analyzeHistoricalRange(
        histResp,
        "hourly",
        { start: "2025-12-01", end: "2025-12-08" },
        { tempUnit: "C", windUnit: "kmh", pressureUnit: "metric" },
        "UTC"
      );
      assertEqual(stats.coverage.temperature.valid, 173, "Valid temperature observations");
      assertEqual(stats.coverage.temperature.missing, 19, "Missing temperature observations");
      assertClose(stats.coverage.temperature.percent, 173 / 192 * 100, 1e-8, "Temperature coverage percentage");
    });

    test("13. Verifies partial-period monthly labels", () => {
      const base = 1764547200;
      const histResp = {
        latitude: 12.97,
        longitude: 77.59,
        timezone: "UTC",
        daily: {
          time: Array.from({ length: 8 }, (_, i) => base + i * 86400),
          temperature_2m_mean: Array.from({ length: 8 }, (_, i) => 20 + i),
          temperature_2m_min: Array.from({ length: 8 }, (_, i) => 15 + i),
          temperature_2m_max: Array.from({ length: 8 }, (_, i) => 25 + i),
          precipitation_sum: Array.from({ length: 8 }, () => 1),
          wind_speed_10m_max: Array.from({ length: 8 }, () => 10),
          wind_gusts_10m_max: Array.from({ length: 8 }, () => 15),
          wind_direction_10m_dominant: Array.from({ length: 8 }, () => 180),
          relative_humidity_2m_mean: Array.from({ length: 8 }, () => 60),
          pressure_msl_mean: Array.from({ length: 8 }, () => 1015)
        }
      };
      const stats = WR.analyzeHistoricalRange(
        histResp,
        "daily",
        { start: "2025-12-01", end: "2025-12-08" },
        { tempUnit: "C", windUnit: "kmh", pressureUnit: "metric" },
        "UTC"
      );
      assert(stats.monthlyRows[0][0].includes("Partial period"), "Short range must be labeled partial");
    });

    test("14. Converts every 12-hour clock selection to 24-hour API time", () => {
      for (let hour = 1; hour <= 12; hour++) {
        assertEqual(WV.hour12To24(hour, "AM"), hour % 12, `${hour} AM`);
        assertEqual(WV.hour12To24(hour, "PM"), (hour % 12) + 12, `${hour} PM`);
      }
      assertEqual(WV.hour12To24(12, "AM"), 0, "12 AM");
      assertEqual(WV.hour12To24(12, "PM"), 12, "12 PM");
    });

    return results;
  }

  const api = { runAllTests };
  root.WeatherTests = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
    if (require.main === module) {
      const results = runAllTests();
      let failed = 0;
      for (const r of results) {
        console.log(`${r.passed ? "PASS" : "FAIL"}: ${r.name}${r.error ? ` -> ${r.error}` : ""}`);
        if (!r.passed) failed++;
      }
      console.log(`\nSummary: ${results.length - failed}/${results.length} passed.`);
      process.exit(failed ? 1 : 0);
    }
  }
})(typeof window !== "undefined" ? window : globalThis);
