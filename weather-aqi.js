(function (root) {
  "use strict";

  function finiteAqi(value) {
    if (value == null || value === "" || typeof value === "boolean") return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
  }

  function usAqi(value) {
    const aqi = finiteAqi(value);
    if (aqi == null) return { label: "Not available", shortLabel: "Unavailable", className: "", severity: "Unavailable" };
    if (aqi <= 50) return { label: "Good", shortLabel: "Good", className: "aqi-good", severity: "Low" };
    if (aqi <= 100) return { label: "Moderate", shortLabel: "Moderate", className: "aqi-moderate", severity: "Moderate" };
    if (aqi <= 150) return { label: "Unhealthy for Sensitive Groups", shortLabel: "USG", className: "aqi-moderate", severity: "Moderate" };
    if (aqi <= 200) return { label: "Unhealthy", shortLabel: "Unhealthy", className: "aqi-poor", severity: "Severe" };
    if (aqi <= 300) return { label: "Very Unhealthy", shortLabel: "Very unhealthy", className: "aqi-poor", severity: "Severe" };
    if (aqi <= 500) return { label: "Hazardous", shortLabel: "Hazardous", className: "aqi-poor", severity: "Severe" };
    return { label: "Above US AQI scale", shortLabel: "Above scale", className: "aqi-poor", severity: "Severe" };
  }

  function euAqi(value) {
    const aqi = finiteAqi(value);
    if (aqi == null) return { label: "Not available", className: "", severity: "Unavailable" };
    if (aqi <= 20) return { label: "Good", className: "aqi-good", severity: "Low" };
    if (aqi <= 40) return { label: "Fair", className: "aqi-good", severity: "Low" };
    if (aqi <= 60) return { label: "Moderate", className: "aqi-moderate", severity: "Moderate" };
    if (aqi <= 80) return { label: "Poor", className: "aqi-poor", severity: "High" };
    if (aqi <= 100) return { label: "Very Poor", className: "aqi-poor", severity: "Severe" };
    return { label: "Extremely Poor", className: "aqi-poor", severity: "Severe" };
  }

  const api = Object.freeze({ finiteAqi, usAqi, euAqi });
  root.WeatherAqi = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
