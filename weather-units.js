(function (root) {
  "use strict";

  function finiteNumber(value) {
    if (value == null || value === "" || typeof value === "boolean") return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function normalizePrefs(prefs) {
    const source = prefs && typeof prefs === "object" ? prefs : {};
    return {
      tempUnit: source.tempUnit === "F" ? "F" : "C",
      windUnit: ["kmh", "mph", "ms"].includes(source.windUnit) ? source.windUnit : "kmh",
      pressureUnit: source.pressureUnit === "imperial" ? "imperial" : "metric"
    };
  }

  function temperature(celsius, prefs) {
    const value = finiteNumber(celsius);
    if (value == null) return null;
    return normalizePrefs(prefs).tempUnit === "F" ? (value * 9) / 5 + 32 : value;
  }

  function temperatureDelta(deltaCelsius, prefs) {
    const value = finiteNumber(deltaCelsius);
    if (value == null) return null;
    return normalizePrefs(prefs).tempUnit === "F" ? value * 9 / 5 : value;
  }

  function temperatureLabel(prefs) {
    return normalizePrefs(prefs).tempUnit === "F" ? "°F" : "°C";
  }

  function wind(kmh, prefs) {
    const value = finiteNumber(kmh);
    if (value == null) return null;
    const unit = normalizePrefs(prefs).windUnit;
    if (unit === "mph") return value * 0.621371;
    if (unit === "ms") return value / 3.6;
    return value;
  }

  function windLabel(prefs) {
    const unit = normalizePrefs(prefs).windUnit;
    return unit === "mph" ? "mph" : unit === "ms" ? "m/s" : "km/h";
  }

  function rain(mm, prefs) {
    const value = finiteNumber(mm);
    if (value == null) return null;
    return normalizePrefs(prefs).pressureUnit === "imperial" ? value / 25.4 : value;
  }

  function rainLabel(prefs) {
    return normalizePrefs(prefs).pressureUnit === "imperial" ? "in" : "mm";
  }

  function pressure(hpa, prefs) {
    const value = finiteNumber(hpa);
    if (value == null) return null;
    return normalizePrefs(prefs).pressureUnit === "imperial" ? value * 0.02952998 : value;
  }

  function pressureLabel(prefs) {
    return normalizePrefs(prefs).pressureUnit === "imperial" ? "inHg" : "hPa";
  }

  function visibility(meters, prefs) {
    const value = finiteNumber(meters);
    if (value == null) return null;
    if (normalizePrefs(prefs).pressureUnit === "imperial") {
      return { value: value / 1609.344, label: "mi" };
    }
    return { value: value / 1000, label: "km" };
  }

  function format(value, decimals = 1, fallback = "--") {
    const number = finiteNumber(value);
    if (number == null) return fallback;
    return Number(number.toFixed(decimals)).toLocaleString(undefined, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  }

  function metadata(prefs) {
    const normalized = normalizePrefs(prefs);
    const imperial = normalized.pressureUnit === "imperial";
    return Object.freeze({
      temperature: temperatureLabel(normalized),
      wind: windLabel(normalized),
      rain: rainLabel(normalized),
      rainDecimals: imperial ? 2 : 1,
      pressure: pressureLabel(normalized),
      pressureDecimals: imperial ? 2 : 0,
      visibility: imperial ? "mi" : "km"
    });
  }

  const api = Object.freeze({
    finiteNumber,
    normalizePrefs,
    temperature,
    temperatureDelta,
    temperatureLabel,
    wind,
    windLabel,
    rain,
    rainLabel,
    pressure,
    pressureLabel,
    visibility,
    format,
    metadata
  });

  root.WeatherUnits = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
