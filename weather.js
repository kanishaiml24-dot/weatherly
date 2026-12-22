(function () {
  "use strict";

  const STORAGE_KEYS = {
    prefs: "atmosiq_prefs_v1",
    favorites: "weatherly_favorites_v1",
    lastForecast: "weatherly_last_forecast_v1"
  };

  const DEFAULT_PREFS = {
    tempUnit: "C",
    windUnit: "kmh",
    pressureUnit: "metric",
    theme: "light",
    language: "en",
    autoRefreshMs: 0,
    forecastDays: 7,
    notificationsEnabled: false
  };

  const WEATHER_API_UNITS = {
    temperature_unit: "celsius",
    wind_speed_unit: "kmh",
    precipitation_unit: "mm"
  };
  const API_TIMEOUT_MS = 10000;
  const API_RETRIES = 1;
  const responseCache = new Map();
  const pendingRequests = new Map();
  const REVEAL_CARD_SELECTOR = ".summary-stat, .location-card, .kpi, .hour-card, .day, .chart-card, .history-pane, .history-kpi-box, .environment-card, .risk, .setting-item, .about-offer-card, .about-purpose-card, .compare-card, .advice-card";
  let cardRevealObserver = null;
  let hourlyRevealObserver = null;
  let cardMutationObserver = null;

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

  const MIN_DATE = WeatherValidation.MIN_DATE;
  const ARCHIVE_LAG_DAYS = WeatherValidation.ARCHIVE_LAG_DAYS;

  const state = {
    prefs: loadPrefs(),
    favorites: loadFavorites(),
    comparisons: [],
    forecastError: null,
    place: null,
    lat: null,
    lon: null,
    name: null,
    elevation: null,
    current: null,
    forecast: null,
    forecastRetrievedAt: null,
    forecastValidation: null,
    ensembleUncertainty: null,
    ensembleRetrievedAt: null,
    historicalBaselineRaw: null,
    historicalBaseline: null,
    baselineRetrievedAt: null,
    airQuality: null,
    airQualityRetrievedAt: null,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    locationRequest: 0,
    locationController: null,
    searchRequest: 0,
    searchController: null,
    suggestionRequest: 0,
    suggestionController: null,
    historyRequest: 0,
    forecastReportBusy: false,
    historyReportBusy: false,
    momentRequest: 0,
    trendRequest: 0,
    gridRequest: 0,
    map: null,
    marker: null,
    gridLayerGroup: null,
    radarLayer: null,
    radarRequest: 0,
    radarFrames: [],
    radarHost: null,
    radarFrameIndex: 0,
    activeMapLayer: "standard",
    gridData: null,
    charts: {
      temp: null,
      humidity: null,
      rain: null,
      wind: null,
      pressure: null,
      history: null,
      historyEnv: null,
      trend: null,
      comparison: null
    },
    lastHistoryResponse: null,
    lastHistoryType: null,
    lastHistoryRange: null,
    historyRetrievedAt: null,
    lastTrendData: null,
    trendRetrievedAt: null,
    lastHazards: [],
    lastRiskDetails: [],
    autoRefreshTimer: null,
    refreshing: false,
    pendingPlace: null,
    suggestedPlace: null,
    lastNotificationKey: null
  };

  let MAX_DATE = WeatherValidation.getMaxDate(Date.now(), state.timeZone, ARCHIVE_LAG_DAYS);
  let dateTimePicker = null;
  let dateTimePopover = null;
  let dateTimeCloseTimer = null;
  let customSelect = null;
  let customSelectPopover = null;
  const customSelectRecords = new Map();

  // A year is "complete" in the archive only once the 5-day reanalysis lag has passed Dec 31.
  function latestCompleteYear() {
    const maxDate = WeatherValidation.getMaxDate(Date.now(), state.timeZone, ARCHIVE_LAG_DAYS);
    const year = Number(maxDate.slice(0, 4));
    return maxDate.slice(5) === "12-31" ? year : year - 1;
  }


  function loadPrefs() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.prefs);
      if (!raw) return { ...DEFAULT_PREFS };
      return sanitizePrefs(JSON.parse(raw));
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }

  function sanitizePrefs(stored) {
    const out = { ...DEFAULT_PREFS, ...(stored && typeof stored === "object" ? stored : {}) };
    const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
    out.tempUnit = pick(out.tempUnit, ["C", "F"], DEFAULT_PREFS.tempUnit);
    out.windUnit = pick(out.windUnit, ["kmh", "mph", "ms"], DEFAULT_PREFS.windUnit);
    out.pressureUnit = pick(out.pressureUnit, ["metric", "imperial"], DEFAULT_PREFS.pressureUnit);
    out.theme = pick(out.theme, ["light", "dark"], DEFAULT_PREFS.theme);
    out.language = pick(out.language, ["en", "ta", "hi"], DEFAULT_PREFS.language);
    out.autoRefreshMs = pick(Number(out.autoRefreshMs), [0, 300000, 900000, 1800000], 0);
    out.forecastDays = pick(Number(out.forecastDays), [7, 16], 7);
    out.notificationsEnabled = out.notificationsEnabled === true;
    return out;
  }

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_KEYS.prefs, JSON.stringify(state.prefs));
    } catch {
      // Ignore storage quota errors
    }
  }

  const UI_TRANSLATIONS = {
    en: {
      dashboard: "Dashboard", liveWeather: "Live Weather", mapSection: "Weather Map",
      forecast: "Weather Forecast", analytics: "Weather Analytics", history: "Historical Weather",
      environment: "Environmental", alerts: "Weather Alerts", settings: "Settings", about: "About The Weatherly",
      searchPlaceholder: "Search", analyze: "Analyze location", gps: "My location", refresh: "Refresh",
      dashboardHeading: "Weather Intelligence Dashboard", liveHeading: "Current Weather Estimate",
      mapHeading: "Interactive Weather Map", forecastHeading: "Weather Forecast",
      analyticsHeading: "Advanced Weather Analytics", historyHeading: "Historical Weather & Climate Comparisons",
      envHeading: "Environmental Monitoring", alertsHeading: "Atmospheric Interpretation",
      settingsHeading: "Settings & Display Preferences", aboutHeading: "About The Weatherly"
    },
    ta: {
      dashboard: "முகப்பு", liveWeather: "நேரடி வானிலை", mapSection: "வானிலை வரைபடம்",
      forecast: "வானிலை முன்னறிவிப்பு", analytics: "வானிலை பகுப்பாய்வு",
      history: "வரலாற்று வானிலை", environment: "சுற்றுச்சூழல்", alerts: "வானிலை எச்சரிக்கைகள்",
      settings: "அமைப்புகள்", about: "வெதர்லி பற்றி", searchPlaceholder: "இடத்தைத் தேடு",
      analyze: "இடத்தை ஆய்வு செய்", gps: "எனது இடம்", refresh: "புதுப்பி",
      dashboardHeading: "வானிலை நுண்ணறிவு முகப்பு", liveHeading: "தற்போதைய வானிலை",
      mapHeading: "இணைய வானிலை வரைபடம்", forecastHeading: "வானிலை முன்னறிவிப்பு",
      analyticsHeading: "மேம்பட்ட வானிலை பகுப்பாய்வு", historyHeading: "வரலாற்று வானிலை",
      envHeading: "சுற்றுச்சூழல் கண்காணிப்பு", alertsHeading: "வளிமண்டல விளக்கம்",
      settingsHeading: "அமைப்புகள் & காட்சி விருப்பங்கள்", aboutHeading: "வெதர்லி பற்றி"
    },
    hi: {
      dashboard: "डैशबॉर्ड", liveWeather: "लाइव मौसम", mapSection: "मौसम मानचित्र",
      forecast: "मौसम पूर्वानुमान", analytics: "मौसम विश्लेषण",
      history: "ऐतिहासिक मौसम", environment: "पर्यावरण", alerts: "मौसम अलर्ट",
      settings: "सेटिंग्स", about: "Weatherly के बारे में", searchPlaceholder: "स्थान खोजें",
      analyze: "स्थान का विश्लेषण", gps: "मेरा स्थान", refresh: "रीफ़्रेश",
      dashboardHeading: "मौसम बुद्धिमत्ता डैशबॉर्ड", liveHeading: "वर्तमान मौसम",
      mapHeading: "इंटरैक्टिव मौसम मानचित्र", forecastHeading: "मौसम पूर्वानुमान",
      analyticsHeading: "उन्नत मौसम विश्लेषण", historyHeading: "ऐतिहासिक मौसम",
      envHeading: "पर्यावरण निगरानी", alertsHeading: "वायुमंडलीय व्याख्या",
      settingsHeading: "सेटिंग्स और प्रदर्शन प्राथमिकताएँ", aboutHeading: "Weatherly के बारे में"
    }
  };

  function applyLanguage() {
    const language = state.prefs.language || "en";
    const t = UI_TRANSLATIONS[language];
    document.documentElement.lang = language === "ta" ? "ta" : language === "hi" ? "hi" : "en";
    document.querySelectorAll("[data-i18n-section]").forEach(el => {
      el.textContent = t[el.dataset.i18nSection] || el.textContent;
    });
    const ids = ["dashboardHeading", "liveHeading", "mapHeading", "forecastHeading", "analyticsHeading",
      "historyHeading", "envHeading", "alertsHeading", "settingsHeading", "aboutHeading"];
    ids.forEach(id => {
      const el = document.getElementById(id);
      if (el && t[id]) el.textContent = t[id];
    });
    document.getElementById("placeInput").placeholder = t.searchPlaceholder;
    document.getElementById("searchBtn").textContent = t.analyze;
    document.getElementById("gpsBtn").textContent = t.gps;
    const refresh = document.getElementById("refreshBtn");
    if (refresh) refresh.innerHTML = `<span aria-hidden="true">↻</span> ${t.refresh}`;
  }

  function loadFavorites() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.favorites) || "[]");
      if (!Array.isArray(saved)) return [];
      return saved.filter(place =>
        place && typeof place.name === "string" &&
        Number.isFinite(Number(place.latitude)) && Number.isFinite(Number(place.longitude)) &&
        Math.abs(Number(place.latitude)) <= 90 && Math.abs(Number(place.longitude)) <= 180
      ).slice(0, 8).map(place => ({
        name: place.name,
        admin1: String(place.admin1 || ""),
        country: String(place.country || ""),
        country_code: String(place.country_code || ""),
        latitude: Number(place.latitude),
        longitude: Number(place.longitude),
        timezone: String(place.timezone || ""),
        elevation: place.elevation != null && Number.isFinite(Number(place.elevation))
          ? Number(place.elevation)
          : null
      }));
    } catch (error) {
      console.warn("Saved locations could not be loaded:", error);
      return [];
    }
  }

  function saveFavorites() {
    try {
      localStorage.setItem(STORAGE_KEYS.favorites, JSON.stringify(state.favorites));
      return true;
    } catch (error) {
      console.error("Saved locations could not be stored:", error);
      setStatus("The browser could not save this location. Check storage permissions.", "error");
      return false;
    }
  }

  function saveLastForecast(place, forecast, retrievedAt) {
    try {
      localStorage.setItem(STORAGE_KEYS.lastForecast, JSON.stringify({
        place,
        forecast,
        retrievedAt: retrievedAt || Date.now()
      }));
      return true;
    } catch (error) {
      console.warn("Last weather data could not be cached:", error);
      return false;
    }
  }

  function loadLastForecast() {
    try {
      const cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.lastForecast) || "null");
      if (!cached?.place || !cached?.forecast?.current || !cached?.forecast?.hourly || !cached?.forecast?.daily) return null;
      return cached;
    } catch (error) {
      console.warn("Cached weather data could not be loaded:", error);
      return null;
    }
  }

  function convTemp(c) {
    return window.WeatherUnits.temperature(c, state.prefs);
  }

  function tempUnitLabel() {
    return window.WeatherUnits.temperatureLabel(state.prefs);
  }

  function convWind(kmh) {
    return window.WeatherUnits.wind(kmh, state.prefs);
  }

  function windUnitLabel() {
    return window.WeatherUnits.windLabel(state.prefs);
  }

  function convRain(mm) {
    return window.WeatherUnits.rain(mm, state.prefs);
  }

  function rainUnitLabel() {
    return window.WeatherUnits.rainLabel(state.prefs);
  }

  function convPressure(hpa) {
    return window.WeatherUnits.pressure(hpa, state.prefs);
  }

  function pressureUnitLabel() {
    return window.WeatherUnits.pressureLabel(state.prefs);
  }

  function formatVisibility(meters) {
    const converted = window.WeatherUnits.visibility(meters, state.prefs);
    if (!converted) return "Not available";
    return `${fmt(converted.value, 1)} ${converted.label}`;
  }

  /* -------------------- Formatting & DOM Helpers -------------------- */
  const NIGHT_ICONS = {
    0: "🌙", 1: "🌙☁️", 2: "☁️", 3: "☁️", 45: "🌫️", 48: "🌫️",
    51: "🌙🌦️", 53: "🌧️", 55: "🌧️", 56: "🌧️", 57: "🌧️",
    61: "🌙🌧️", 63: "🌧️", 65: "🌧️", 66: "🌧️", 67: "🌧️",
    71: "🌙🌨️", 73: "🌨️", 75: "❄️", 77: "🌨️",
    80: "🌙🌧️", 81: "🌧️", 82: "⛈️", 85: "🌨️", 86: "❄️",
    95: "⛈️", 96: "⛈️", 99: "⛈️"
  };

  function codeInfo(c, isDay = true) {
    const hasCode = c != null && c !== "" && Number.isFinite(Number(c));
    const [label, icon] = weatherCodes[c] || (hasCode ? ["Weather update", "🌍"] : ["Unavailable", "—"]);
    return [label, !isDay && NIGHT_ICONS[c] ? NIGHT_ICONS[c] : icon];
  }

  function skyKey(code, isDay = true) {
    if (code >= 95) return "storm";
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
    if (code === 45 || code === 48) return "fog";
    if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
    if (code === 2 || code === 3) return "cloudy";
    return isDay ? "clear-day" : "clear-night";
  }

  // True when the instant falls between sunrise and sunset at the selected location.
  function isDaytime(timestamp) {
    const d = state.forecast?.daily;
    if (!d || toSeconds(timestamp) == null) return true;
    const date = formatLocationDate(timestamp, state.timeZone);
    const i = d.time.findIndex(t => formatLocationDate(t, state.timeZone) === date);
    if (i < 0) return true;
    const rise = toSeconds(d.sunrise?.[i]);
    const set = toSeconds(d.sunset?.[i]);
    if (rise == null || set == null) {
      const duration = d.daylight_duration?.[i];
      return duration == null ? true : Number(duration) > 0; // polar day vs polar night
    }
    const t = Number(timestamp);
    return t >= rise && t < set;
  }

  function comfortLabel(apparentC) {
    if (apparentC == null || !Number.isFinite(Number(apparentC))) return "--";
    const t = Number(apparentC);
    if (t < -10) return "Very cold";
    if (t < 0) return "Freezing";
    if (t < 10) return "Cold";
    if (t < 16) return "Cool";
    if (t < 24) return "Comfortable";
    if (t < 30) return "Warm";
    if (t < 36) return "Hot";
    if (t < 41) return "Very hot";
    return "Dangerous heat";
  }

  function uvCategory(index) {
    if (index == null || !Number.isFinite(Number(index))) return "Not available";
    const value = Number(index);
    if (value >= 11) return "Extreme";
    if (value >= 8) return "Very High";
    if (value >= 6) return "High";
    if (value >= 3) return "Moderate";
    return "Low";
  }

  // Pressure change over the last ~3 hours, using Met Office style wording.
  function pressureTendency(hourly, idx) {
    const series = hourly?.pressure_msl;
    if (!Array.isArray(series)) return null;
    const prev = Math.max(0, idx - 3);
    const span = idx - prev;
    if (span < 2) return null;
    const now = Number(series[idx]);
    const before = Number(series[prev]);
    if (series[idx] == null || series[prev] == null || !Number.isFinite(now) || !Number.isFinite(before)) return null;
    const per3h = ((now - before) * 3) / span;
    let label = "Steady";
    if (per3h >= 3.6) label = "Rising quickly";
    else if (per3h >= 1.6) label = "Rising";
    else if (per3h <= -3.6) label = "Falling quickly";
    else if (per3h <= -1.6) label = "Falling";
    return { label, per3h };
  }

  function fmt(n, d = 1) {
    if (n == null || !Number.isFinite(Number(n))) return "--";
    return Number(n).toFixed(d);
  }

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, m => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    }[m]));
  }

  function compassDirection(degrees) {
    if (degrees == null || !Number.isFinite(Number(degrees))) return "--";
    const dirs = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
    return dirs[Math.round(((Number(degrees) % 360) + 360) % 360 / 22.5) % 16];
  }

  function setStatus(text, type = "normal", loading = false) {
    const statusEl = document.getElementById("status");
    const textEl = document.getElementById("statusText");
    const spinner = document.getElementById("globalSpinner");
    textEl.textContent = text;
    statusEl.classList.remove("is-error", "is-success");
    if (type === "error") statusEl.classList.add("is-error");
    if (type === "success") statusEl.classList.add("is-success");
    spinner.hidden = !loading;
  }

  function setButtonLoading(button, loading, loadingText = "Loading...") {
    if (!button) return;
    if (loading) {
      if (!button.dataset.originalText) button.dataset.originalText = button.textContent.trim();
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      button.classList.add("is-loading");
      button.innerHTML = `<span class="button-spinner" aria-hidden="true"></span><span>${esc(loadingText)}</span>`;
      return;
    }
    button.classList.remove("is-loading");
    button.removeAttribute("aria-busy");
    button.textContent = button.dataset.originalText || "Loading";
    button.disabled = false;
  }

  function apiCacheTtl(url) {
    const parsed = new URL(url);
    if (parsed.hostname === "geocoding-api.open-meteo.com" ||
        parsed.hostname === "api.bigdatacloud.net") return 60 * 60 * 1000;
    if (parsed.hostname === "archive-api.open-meteo.com") return 60 * 60 * 1000;
    if (parsed.hostname === "air-quality-api.open-meteo.com" ||
        parsed.hostname === "ensemble-api.open-meteo.com" ||
        parsed.hostname === "api.rainviewer.com") return 5 * 60 * 1000;
    return 60 * 1000;
  }

  function abortError() {
    const error = new Error("Request cancelled because the selected location changed.");
    error.name = "AbortError";
    return error;
  }

  function apiErrorMessage(error, fallback = "Weather data is unavailable.") {
    if (error?.name === "AbortError") return "Request cancelled.";
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return "You appear to be offline. Reconnect to the internet and try again.";
    }
    if (error?.status === 429) return "The provider is rate-limited right now. Wait a moment and try again.";
    if (error?.status === 408 || /timeout|timed out/i.test(error?.message || "")) {
      return "The provider timed out. Try again; the request may take longer during outages.";
    }
    if (/no .*found|no location|no results/i.test(error?.message || "")) {
      return error.message;
    }
    return error?.message || fallback;
  }

  function setApiStatus(element, text, stateName = "normal") {
    if (!element) return;
    element.textContent = text;
    element.classList.remove("is-error", "is-success");
    if (stateName === "error") element.classList.add("is-error");
    if (stateName === "success") element.classList.add("is-success");
  }

  function apiStateMessage(error, emptyMessage, fallback) {
    if (!error) return emptyMessage;
    return `${apiErrorMessage(error, fallback)} ${emptyMessage ? `(${emptyMessage})` : ""}`.trim();
  }

  function waitBeforeRetry(delay, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(abortError());
        return;
      }
      const finish = () => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      };
      const timer = setTimeout(finish, delay);
      const onAbort = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        reject(abortError());
      };
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  async function fetchJsonWithRetry(url, requestController) {
    const host = new URL(url).hostname;
    let lastError;
    for (let attempt = 0; attempt <= API_RETRIES; attempt++) {
      if (requestController.signal.aborted) throw abortError();
      const attemptController = new AbortController();
      let timedOut = false;
      const abortAttempt = () => attemptController.abort();
      requestController.signal.addEventListener("abort", abortAttempt, { once: true });
      const timeoutId = setTimeout(() => {
        timedOut = true;
        attemptController.abort();
      }, API_TIMEOUT_MS);

      try {
        const response = await fetch(url, { signal: attemptController.signal });
        if (!response.ok) {
          let body = null;
          try {
            body = await response.json();
          } catch {
            // Use the HTTP status when the provider does not return a JSON error body.
          }
          const error = new Error(body?.reason || `${host} returned HTTP ${response.status}.`);
          error.status = response.status;
          error.kind = response.status === 429 ? "rate-limit"
            : response.status === 408 ? "timeout"
            : "http";
          if ((response.status === 429 || response.status >= 500) && attempt < API_RETRIES) {
            const retryAfter = Number(response.headers.get("Retry-After"));
            const delay = Number.isFinite(retryAfter) && retryAfter > 0
              ? Math.min(retryAfter * 1000, 1500)
              : 400;
            await waitBeforeRetry(delay, requestController.signal);
            continue;
          }
          throw error;
        }

        let data;
        try {
          data = await response.json();
        } catch {
          throw new Error(`${host} returned an invalid JSON response.`);
        }
        if (data && !Array.isArray(data) && data.error) {
          throw new Error(data.reason || `${host} reported a data error.`);
        }
        return data;
      } catch (error) {
        if (requestController.signal.aborted) throw abortError();
        lastError = error;
        const transient = timedOut || error instanceof TypeError ||
          (error && error.name === "AbortError");
        if (!transient || attempt >= API_RETRIES) {
          if (timedOut) {
            const timeoutError = new Error(`${host} did not respond within ${API_TIMEOUT_MS / 1000} seconds after ${attempt + 1} attempt${attempt ? "s" : ""}.`);
            timeoutError.status = 408;
            timeoutError.kind = "timeout";
            throw timeoutError;
          }
          if (error instanceof TypeError) {
            const networkError = new Error(`Could not reach ${host} after ${attempt + 1} attempt${attempt ? "s" : ""}. Check your internet connection or provider availability.`);
            networkError.kind = "network";
            throw networkError;
          }
          throw error;
        }
        await waitBeforeRetry(400, requestController.signal);
      } finally {
        clearTimeout(timeoutId);
        requestController.signal.removeEventListener("abort", abortAttempt);
      }
    }
    throw lastError;
  }

  function requestJson(url, options = {}) {
    const signal = options.signal;
    if (options.forceRefresh) responseCache.delete(url);
    if (signal?.aborted) return Promise.reject(abortError());

    const cached = options.forceRefresh ? null : responseCache.get(url);
    if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.data);
    if (cached) responseCache.delete(url);

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      const error = new Error("You appear to be offline. Reconnect to the internet and try again.");
      error.kind = "offline";
      return Promise.reject(error);
    }

    let pending = pendingRequests.get(url);
    if (options.forceRefresh && pending) {
      pending.controller.abort();
      pendingRequests.delete(url);
      pending = null;
    }
    if (!pending || pending.controller.signal.aborted) {
      pending = { controller: new AbortController(), subscribers: 0, promise: null };
      pending.promise = fetchJsonWithRetry(url, pending.controller).then(data => {
        if (pendingRequests.get(url) !== pending) return data;
        if (responseCache.size >= 100) {
          responseCache.delete(responseCache.keys().next().value);
        }
        responseCache.set(url, { data, retrievedAt: Date.now(), expiresAt: Date.now() + apiCacheTtl(url) });
        return data;
      }).finally(() => {
        if (pendingRequests.get(url) === pending) pendingRequests.delete(url);
      });
      pendingRequests.set(url, pending);
    }

    pending.subscribers++;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      pending.subscribers--;
      if (pending.subscribers === 0 && pendingRequests.get(url) === pending) {
        pending.controller.abort();
      }
    };
    if (!signal) return pending.promise.finally(release);

    let abortHandler;
    const cancelled = new Promise((resolve, reject) => {
      abortHandler = () => {
        release();
        reject(abortError());
      };
      signal.addEventListener("abort", abortHandler, { once: true });
    });
    return Promise.race([pending.promise, cancelled]).finally(() => {
      signal.removeEventListener("abort", abortHandler);
      release();
    });
  }

  function hasAlignedSeries(series, keys) {
    return WeatherValidation.hasAlignedSeries(series, keys);
  }

  function responseRetrievedAt(url) {
    return responseCache.get(url)?.retrievedAt ?? Date.now();
  }

  function refreshDataFreshness() {
    const el = document.getElementById("dataFreshness");
    if (!el) return;
    if (!state.forecastRetrievedAt) {
      el.textContent = "";
      return;
    }
    const minutes = Math.max(0, Math.floor((Date.now() - Number(state.forecastRetrievedAt)) / 60000));
    el.textContent = minutes < 1 ? "Updated just now" : `Updated ${minutes} min ago · cached/model data`;
  }

  function validateProviderLocation(data, latitude, longitude) {
    return WeatherValidation.validateProviderLocation(data, latitude, longitude);
  }

  function validateUnits(actual, required, label) {
    return WeatherValidation.validateUnits(actual, required, label);
  }

  function validateNumericRanges(series, ranges, label) {
    return WeatherValidation.validateNumericRanges(series, ranges, label);
  }

  function toSeconds(value) {
    if (value == null || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function formatDurationSeconds(sec) {
    if (sec == null || !Number.isFinite(Number(sec))) return "--";
    const totalMins = Math.round(Number(sec) / 60);
    const hrs = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    return `${hrs}h ${String(mins).padStart(2, "0")}m`;
  }

  function getMoonPhase(timestamp) {
    const synodicMonth = 29.530588853;
    const knownNewMoon = Date.UTC(2000, 0, 6, 18, 14) / 86400000;
    const day = Number(timestamp) / 86400;
    const age = ((day - knownNewMoon) % synodicMonth + synodicMonth) % synodicMonth;
    const boundaries = [1.84566, 5.53699, 9.22831, 12.91963, 16.61096, 20.30228, 23.99361, 27.68493];
    const phases = [
      ["New moon", "🌑"],
      ["Waxing crescent", "🌒"],
      ["First quarter", "🌓"],
      ["Waxing gibbous", "🌔"],
      ["Full moon", "🌕"],
      ["Waning gibbous", "🌖"],
      ["Last quarter", "🌗"],
      ["Waning crescent", "🌘"],
      ["New moon", "🌑"]
    ];
    const phaseIndex = boundaries.findIndex(boundary => age < boundary);
    const [name, icon] = phases[phaseIndex < 0 ? phases.length - 1 : phaseIndex];
    const illumination = Math.round((1 - Math.cos((2 * Math.PI * age) / synodicMonth)) * 50);
    return { name, icon, illumination };
  }

  function formatLocationDate(timestamp, timeZone = state.timeZone) {
    const seconds = toSeconds(timestamp);
    if (seconds == null) return "";
    return WeatherValidation.locationDate(seconds * 1000, timeZone);
  }

  function formatLocationTime(timestamp, timeZone = state.timeZone) {
    const seconds = toSeconds(timestamp);
    if (seconds == null) return "--";
    return new Intl.DateTimeFormat(undefined, {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).format(new Date(seconds * 1000));
  }

  function formatLocationDateTime(timestamp, timeZone = state.timeZone) {
    const seconds = toSeconds(timestamp);
    if (seconds == null) return "--";
    return new Intl.DateTimeFormat(undefined, {
      timeZone,
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).format(new Date(seconds * 1000));
  }

  function formatChartTimestamp(timestamp, timeZone = state.timeZone) {
    const seconds = toSeconds(timestamp);
    if (seconds == null) return "--";
    const compact = window.matchMedia("(max-width: 560px)").matches;
    return new Intl.DateTimeFormat(undefined, {
      timeZone,
      ...(compact
        ? { month: "numeric", day: "numeric", hour: "2-digit", hourCycle: "h23" }
        : { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    }).format(new Date(seconds * 1000));
  }

  function locationDateTimeKey(timestamp, timeZone = state.timeZone) {
    const seconds = toSeconds(timestamp);
    if (seconds == null) return "";
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).formatToParts(new Date(seconds * 1000));
    const values = Object.fromEntries(
      parts.filter(part => part.type !== "literal").map(part => [part.type, part.value])
    );
    return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
  }

  function formatHistoryTimestamp(timestamp, type, timeZone = state.timeZone) {
    const seconds = toSeconds(timestamp);
    if (seconds == null) return "--";
    const options = type === "hourly"
      ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
      : { year: "numeric", month: "short", day: "numeric" };
    return new Intl.DateTimeFormat(undefined, {
      ...options,
      timeZone
    }).format(new Date(seconds * 1000));
  }

  function formatForecastDate(timestamp) {
    const seconds = toSeconds(timestamp);
    if (seconds == null) return "--";
    return new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      timeZone: state.timeZone
    }).format(new Date(seconds * 1000));
  }

  function findCurrentHourIndex(hourly, currentTime) {
    const times = hourly?.time;
    const current = Number(currentTime);
    if (!Array.isArray(times) || !times.length || !Number.isFinite(current)) return 0;
    for (let i = 0; i < times.length; i++) {
      const start = Number(times[i]);
      const end = i + 1 < times.length ? Number(times[i + 1]) : Infinity;
      if (current < start) return i;
      if (current >= start && current < end) return i;
    }
    return times.length - 1;
  }

  /* -------------------- Theme Management -------------------- */
  function applyTheme() {
    document.documentElement.dataset.theme = state.prefs.theme;
    refreshAllChartsTheme();
  }

  /* -------------------- Leaflet Map & Weather Layers -------------------- */
  function loadMapAsset(type, url) {
    return new Promise(resolve => {
      const asset = document.createElement(type);
      if (type === "link") {
        asset.rel = "stylesheet";
        asset.href = url;
      } else {
        asset.src = url;
      }

      let settled = false;
      const finish = loaded => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        if (!loaded) asset.remove();
        resolve(loaded);
      };
      const timeoutId = setTimeout(() => finish(false), API_TIMEOUT_MS);
      asset.onload = () => finish(true);
      asset.onerror = () => finish(false);
      document.head.appendChild(asset);
    });
  }

  async function loadFirstMapAsset(type, urls) {
    for (const url of urls) {
      if (await loadMapAsset(type, url)) return true;
    }
    return false;
  }

  async function ensureLeaflet() {
    const scripts = [
      "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js",
      "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"
    ];
    const stylesheets = [
      "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css",
      "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"
    ];
    const cssLink = document.querySelector('link[href*="leaflet.css"]');
    const cssReady = cssLink?.sheet
      ? Promise.resolve(true)
      : loadFirstMapAsset("link", stylesheets);

    let scriptReady = typeof L !== "undefined";
    if (!scriptReady) {
      for (const url of scripts) {
        if (await loadMapAsset("script", url) && typeof L !== "undefined") {
          scriptReady = true;
          break;
        }
      }
    }
    return scriptReady && await cssReady;
  }

  function initMap() {
    if (typeof L === "undefined") {
      document.getElementById("map").textContent =
        "The map library could not be loaded. Weather data is still available; check your connection and reload to restore the map.";
      return;
    }
    state.map = L.map("map", {
      zoomControl: true,
      attributionControl: false
    }).setView([20, 0], 2);

    L.control.attribution({
      position: "bottomright",
      prefix: false
    }).addTo(state.map);

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>'
    }).addTo(state.map);

    state.gridLayerGroup = L.layerGroup().addTo(state.map);

  }

  async function loadRegionalGrid(lat, lon, requestId, signal, forceRefresh = false) {
    const gridReq = ++state.gridRequest;
    const offsets = [-1.4, -0.7, 0, 0.7, 1.4];
    const lats = [];
    const lons = [];

    for (const dLat of offsets) {
      for (const dLon of offsets) {
        const pLat = Math.max(-85, Math.min(85, lat + dLat));
        const pLon = ((lon + dLon + 180) % 360 + 360) % 360 - 180;
        lats.push(pLat.toFixed(3));
        lons.push(pLon.toFixed(3));
      }
    }

    try {
      const params = new URLSearchParams({
        latitude: lats.join(","),
        longitude: lons.join(","),
        current: "temperature_2m,precipitation,rain,wind_speed_10m,wind_direction_10m,cloud_cover,weather_code",
        ...WEATHER_API_UNITS
      });
      const url = `https://api.open-meteo.com/v1/forecast?${params}`;
      const data = await requestJson(url, { signal, forceRefresh });
      if (!Array.isArray(data) || data.length !== lats.length) {
        responseCache.delete(url);
        throw new Error("The weather service returned an incomplete regional grid.");
      }
      if (data.some(item => !item?.current)) {
        responseCache.delete(url);
        throw new Error("The weather service returned missing regional grid points.");
      }
      if (requestId !== state.locationRequest || gridReq !== state.gridRequest) return;

      state.gridData = data.map((item, idx) => ({
        lat: Number(lats[idx]),
        lon: Number(lons[idx]),
        current: item.current
      }));
      if (!state.gridData.length) {
        throw new Error("The weather service returned no regional grid points.");
      }

      renderActiveMapLayer();
    } catch (error) {
      if (requestId === state.locationRequest && gridReq === state.gridRequest &&
          state.activeMapLayer !== "standard" && state.activeMapLayer !== "radar") {
        console.warn("Regional weather overlay unavailable:", error);
        const legend = document.getElementById("mapLegend");
        if (legend) {
          legend.hidden = false;
          legend.innerHTML = `<strong>Map overlay unavailable</strong><span>${esc(apiErrorMessage(error, "Regional weather could not be loaded."))}</span>`;
        }
      }
    }
  }

  function tempColor(c) {
    if (c <= 0) return "#3b82f6";
    if (c <= 10) return "#06b6d4";
    if (c <= 20) return "#10b981";
    if (c <= 28) return "#f59e0b";
    if (c <= 35) return "#f97316";
    return "#ef4444";
  }

  function rainColor(mm) {
    if (mm <= 0) return "#334155";
    if (mm < 2.5) return "#38bdf8";
    if (mm < 10) return "#2563eb";
    return "#7c3aed";
  }

  function cloudColor(pct) {
    if (pct < 25) return "#0284c7";
    if (pct < 60) return "#475569";
    return "#1e293b";
  }

  async function enableRadarLayer(requestId) {
    try {
      const json = await requestJson("https://api.rainviewer.com/public/weather-maps.json");
      const past = Array.isArray(json?.radar?.past) ? json.radar.past : [];
      if (!past.length) throw new Error("No live radar frames returned.");
      const frames = past.filter(frame =>
        Number.isFinite(Number(frame?.time)) &&
        typeof frame?.path === "string" &&
        /^\/v2\/radar\/\d+$/.test(frame.path)
      );
      if (!frames.length) throw new Error("RainViewer returned no valid radar frames.");
      const host = new URL(json.host || "https://tilecache.rainviewer.com");
      if (host.protocol !== "https:") throw new Error("RainViewer returned an invalid tile host.");

      if (requestId !== state.radarRequest || state.activeMapLayer !== "radar") return;
      state.radarFrames = frames;
      state.radarHost = host.origin;
      state.radarFrameIndex = frames.length - 1;
      showRadarFrame(requestId);
    } catch (err) {
      if (requestId === state.radarRequest && state.activeMapLayer === "radar") {
        console.warn("Radar unavailable; the base map remains available:", err);
        const legend = document.getElementById("mapLegend");
        if (legend) {
          legend.hidden = false;
          legend.innerHTML = `<strong>Radar unavailable</strong><span>${esc(apiErrorMessage(err, "No radar frames could be loaded."))}</span>`;
        }
      }
    }
  }

  function showRadarFrame(requestId) {
    if (!state.map || !state.radarFrames.length || !state.radarHost) return;
    if (requestId !== state.radarRequest || state.activeMapLayer !== "radar") return;
    const frame = state.radarFrames[state.radarFrameIndex];
    if (!frame) return;
    if (state.radarLayer) state.map.removeLayer(state.radarLayer);
    state.radarLayer = L.tileLayer(`${state.radarHost}${frame.path}/256/{z}/{x}/{y}/2/1_1.png`, {
      opacity: 0.65,
      maxNativeZoom: 7,
      maxZoom: 18,
      attribution: 'Radar: <a href="https://www.rainviewer.com/" target="_blank" rel="noopener">RainViewer</a>'
    });
    state.radarLayer.addTo(state.map);
  }

  function renderMapLegend(layer) {
    const legend = document.getElementById("mapLegend");
    if (layer === "standard") {
      legend.hidden = true;
      return;
    }

    const configs = {
      temperature: {
        title: `Temperature (${tempUnitLabel()})`,
        gradient: "linear-gradient(90deg,#3b82f6,#06b6d4,#10b981,#f59e0b,#ef4444)",
        left: state.prefs.tempUnit === "F" ? "≤32°F" : "≤0°C",
        right: state.prefs.tempUnit === "F" ? "≥95°F" : "≥35°C"
      },
      rainfall: {
        title: `Rainfall (${rainUnitLabel()} / step)`,
        gradient: "linear-gradient(90deg,#334155,#38bdf8,#2563eb,#7c3aed)",
        left: "0",
        right: state.prefs.pressureUnit === "imperial" ? "0.39+ in" : "10+ mm"
      },
      wind: {
        title: `Wind Vector (${windUnitLabel()})`,
        gradient: "linear-gradient(90deg,#38bdf8,#22d3ee,#f59e0b)",
        left: "Calm",
        right: "Strong"
      },
      clouds: {
        title: "Cloud Coverage (%)",
        gradient: "linear-gradient(90deg,#0284c7,#475569,#1e293b)",
        left: "0% Clear",
        right: "100% Overcast"
      },
      radar: {
        title: "RainViewer Radar",
        gradient: "linear-gradient(90deg,#38bdf8,#22c55e,#eab308,#ef4444)",
        left: "Light",
        right: "Heavy"
      }
    };

    const cfg = configs[layer];
    if (!cfg) {
      legend.hidden = true;
      return;
    }

    legend.hidden = false;
    legend.innerHTML = `<strong>${esc(cfg.title)}</strong>
      <div class="legend-bar" style="background:${cfg.gradient}"></div>
      <div class="legend-labels"><span>${esc(cfg.left)}</span><span>${esc(cfg.right)}</span></div>`;
  }

  function renderActiveMapLayer() {
    if (!state.map) return;
    const layer = state.activeMapLayer;
    const radarRequest = ++state.radarRequest;
    renderMapLegend(layer);

    if (state.gridLayerGroup) state.gridLayerGroup.clearLayers();
    if (state.radarLayer) {
      state.map.removeLayer(state.radarLayer);
      state.radarLayer = null;
    }

    if (layer === "radar") {
      enableRadarLayer(radarRequest);
      return;
    }

    if (layer === "standard" || !state.gridData?.length) return;

    state.gridData.forEach(pt => {
      const c = pt.current;
      let html = "";
      if (layer === "temperature") {
        const valid = c.temperature_2m != null && Number.isFinite(Number(c.temperature_2m));
        const bg = valid ? tempColor(Number(c.temperature_2m)) : "#64748b";
        const value = valid ? `${fmt(convTemp(c.temperature_2m), 0)}°` : "--";
        html = `<div class="wx-grid-marker" style="background:${bg}">${value}</div>`;
      } else if (layer === "rainfall") {
        const valid = c.rain != null && Number.isFinite(Number(c.rain));
        const bg = valid ? rainColor(Number(c.rain)) : "#64748b";
        const dec = state.prefs.pressureUnit === "imperial" ? 2 : 1;
        const value = valid ? `${fmt(convRain(c.rain), dec)} ${rainUnitLabel()}` : "--";
        html = `<div class="wx-grid-marker" style="background:${bg}">${value}</div>`;
      } else if (layer === "clouds") {
        const valid = c.cloud_cover != null && Number.isFinite(Number(c.cloud_cover));
        const bg = valid ? cloudColor(Number(c.cloud_cover)) : "#64748b";
        html = `<div class="wx-grid-marker" style="background:${bg}">${valid ? `${fmt(c.cloud_cover, 0)}%` : "--"}</div>`;
      } else if (layer === "wind") {
        const validSpeed = c.wind_speed_10m != null && Number.isFinite(Number(c.wind_speed_10m));
        const validDirection = c.wind_direction_10m != null && Number.isFinite(Number(c.wind_direction_10m));
        // The glyph starts pointing south; rotating by the reported "from" bearing makes it point downwind.
        const rot = validDirection ? Number(c.wind_direction_10m) : 0;
        const arrow = validDirection ? `<span class="wx-arrow" style="transform:rotate(${rot}deg)">↓</span>` : "";
        const speed = validSpeed ? fmt(convWind(c.wind_speed_10m), 0) : "--";
        html = `<div class="wx-wind-marker">${arrow}${speed}</div>`;
      }

      const icon = L.divIcon({
        className: "",
        html,
        iconSize: [52, 24],
        iconAnchor: [26, 12]
      });

      const marker = L.marker([pt.lat, pt.lon], { icon });
      marker.bindTooltip(
        `${fmt(convTemp(c.temperature_2m))} ${tempUnitLabel()} · Rain ${fmt(convRain(c.rain), 1)} ${rainUnitLabel()} · Wind ${fmt(convWind(c.wind_speed_10m))} ${windUnitLabel()}`,
        { direction: "top" }
      );
      marker.addTo(state.gridLayerGroup);
    });
  }

  /* -------------------- Search & Geolocation -------------------- */
  let searchDebounce = null;

  // Accepts "12.97, 77.59" style input so the "coordinates" promise in the UI is true.
  function parseCoordinateQuery(query) {
    const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(query);
    if (!m) return null;
    const lat = Number(m[1]);
    const lon = Number(m[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat, lon };
  }

  function validCoordinates(latitude, longitude) {
    const lat = Number(latitude);
    const lon = Number(longitude);
    return Number.isFinite(lat) && Number.isFinite(lon) &&
      Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  }

  function beginLocationRequest() {
    if (state.locationController) state.locationController.abort();
    state.locationController = new AbortController();
    return {
      requestId: ++state.locationRequest,
      signal: state.locationController.signal
    };
  }

  function beginSearchRequest() {
    if (state.searchController) state.searchController.abort();
    state.searchController = new AbortController();
    return {
      requestId: ++state.searchRequest,
      signal: state.searchController.signal
    };
  }

  // Open-Meteo's geocoder matches the place NAME only, so "Chennai, India" or "Coimbatore Tamil Nadu"
  // returns nothing. Try the full text, then drop trailing words and use them to rank the matches.
  async function geocode(query, count = 10, signal) {
    const words = query.split(/[\s,]+/).filter(Boolean);
    const lookup = async name => {
      const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=${count}&language=en&format=json`;
      const data = await requestJson(url, { signal });
      return Array.isArray(data.results)
        ? data.results.filter(result => validCoordinates(result.latitude, result.longitude))
        : [];
    };
    const normalizePlaceName = value => String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    const rankResults = (results, terms, includeName) => {
      const requestedName = normalizePlaceName(terms.join(" "));
      return results
      .map((result, index) => {
        const fields = [result.admin1, result.admin2, result.country, result.country_code];
        if (includeName) fields.unshift(result.name);
        const haystack = fields.filter(Boolean).join(" ").toLowerCase();
        const score = terms.filter(term => term.length > 1 && haystack.includes(term.toLowerCase())).length;
        const resultName = normalizePlaceName(result.name);
        const nameScore = includeName && resultName === requestedName
          ? 2
          : includeName && resultName.startsWith(`${requestedName} `) ? 1 : 0;
        return { result, index, score, nameScore };
      })
      .sort((a, b) => b.nameScore - a.nameScore || b.score - a.score || a.index - b.index)
      .map(item => item.result);
    };

    const commaParts = query.split(",").map(part => part.trim()).filter(Boolean);
    if (commaParts.length > 1) {
      const cityResults = await lookup(commaParts[0]);
      if (cityResults.length) {
        const hints = commaParts.slice(1).join(" ").split(/\s+/);
        return rankResults(cityResults, hints, false);
      }
    }

    const fullResults = await lookup(query);
    if (fullResults.length) return rankResults(fullResults, words, true);

    const maxAttempts = Math.min(words.length, 4);
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const nameWords = words.slice(0, words.length - attempt);
      const hints = words.slice(words.length - attempt).map(w => w.toLowerCase());
      if (attempt === 0) continue;
      const results = await lookup(nameWords.join(" "));
      if (!results.length) continue;

      const score = r => {
        const haystack = [r.admin1, r.admin2, r.country, r.country_code].filter(Boolean).join(" ").toLowerCase();
        return hints.filter(h => haystack.includes(h)).length;
      };
      // Stable sort: best hint match first, otherwise keep the provider's relevance order
      return results
        .map((r, i) => ({ r, i, sc: score(r) }))
        .sort((a, b) => b.sc - a.sc || a.i - b.i)
        .map(x => x.r);
    }
    return [];
  }

  async function fetchSuggestions(query) {
    const box = document.getElementById("searchSuggestions");
    const trimmedQuery = query.trim();
    const requestId = ++state.suggestionRequest;
    if (state.suggestionController) {
      state.suggestionController.abort();
      state.suggestionController = null;
    }
    if (trimmedQuery.length < 2 || parseCoordinateQuery(trimmedQuery)) {
      box.hidden = true;
      document.getElementById("placeInput").setAttribute("aria-expanded", "false");
      box.innerHTML = "";
      return;
    }
    state.suggestionController = new AbortController();
    try {
      const results = (await geocode(trimmedQuery, 8, state.suggestionController.signal)).slice(0, 6);
      if (requestId !== state.suggestionRequest ||
          document.getElementById("placeInput").value.trim() !== trimmedQuery) return;
      const data = { results };
      if (!data.results.length) {
        box.textContent = "No matching places found. Try the city name, or paste coordinates like 11.01, 76.96.";
        box.hidden = false;
        document.getElementById("placeInput").setAttribute("aria-expanded", "true");
        return;
      }
      box.innerHTML = data.results.map((r, idx) => {
        const sub = [r.admin1, r.country].filter(Boolean).join(", ");
        return `<button type="button" class="suggestion-item" role="option" data-idx="${idx}">
          <span><strong>${esc(r.name)}</strong> <span class="suggestion-sub">${esc(sub)}</span></span>
          <span class="suggestion-sub">${fmt(r.latitude, 2)}, ${fmt(r.longitude, 2)}</span>
        </button>`;
      }).join("");
      box.hidden = false;
      document.getElementById("placeInput").setAttribute("aria-expanded", "true");

      box.querySelectorAll(".suggestion-item").forEach(btn => {
        btn.addEventListener("click", () => {
          const picked = data.results[Number(btn.dataset.idx)];
          state.suggestionRequest++;
          state.suggestedPlace = picked;
          box.hidden = true;
          document.getElementById("placeInput").setAttribute("aria-expanded", "false");
          document.getElementById("placeInput").value = picked.name;
          document.getElementById("placeInput").focus();
        });
      });
    } catch (error) {
      if (error?.name === "AbortError") return;
      if (requestId === state.suggestionRequest &&
          document.getElementById("placeInput").value.trim() === trimmedQuery) {
        box.textContent = `Suggestions unavailable: ${apiErrorMessage(error, "location service error")}`;
        box.hidden = false;
        document.getElementById("placeInput").setAttribute("aria-expanded", "true");
      }
    }
  }

  async function searchPlace(overrideQuery = null) {
    const input = document.getElementById("placeInput");
    const q = (overrideQuery ?? input.value).trim();
    clearTimeout(searchDebounce);
    state.suggestionRequest++;
    if (state.suggestionController) state.suggestionController.abort();
    document.getElementById("searchSuggestions").hidden = true;
    input.setAttribute("aria-expanded", "false");

    if (!q) {
      if (state.searchController) state.searchController.abort();
      state.searchController = null;
      state.searchRequest++;
      document.getElementById("placeInput").setAttribute("aria-expanded", "false");
      setStatus("Enter a city or place name first.", "error");
      return;
    }

    const { requestId, signal } = beginSearchRequest();
    const coords = parseCoordinateQuery(q);
    if (coords) {
      await loadByCoordinates(coords.lat, coords.lon, `Point (${fmt(coords.lat, 2)}, ${fmt(coords.lon, 2)})`);
      return;
    }

    if (state.suggestedPlace && state.suggestedPlace.name === q) {
      const picked = state.suggestedPlace;
      state.suggestedPlace = null;
      await selectPlace(picked, "", signal);
      return;
    }

    setStatus(`Searching "${q}" and loading atmospheric data...`, "normal", true);
    try {
      const results = await geocode(q, 10, signal);
      if (requestId !== state.searchRequest) return;
      if (!results.length) {
        throw new Error(`No location found for "${q}". Try the main city name (for example "Coimbatore"), check the spelling, or enter coordinates like 11.01, 76.96.`);
      }
      await selectPlace(results[0], "", signal);
    } catch (e) {
      if (requestId === state.searchRequest && e.name !== "AbortError") {
        setStatus(apiStateMessage(e, "No weather results could be loaded.", "Unable to search location."), "error", false);
      }
    }
  }

  async function loadByCoordinates(lat, lon, fallbackName = "Selected Coordinates", signal = state.searchController?.signal) {
    if (!validCoordinates(lat, lon)) {
      setStatus("Enter valid coordinates: latitude −90 to 90 and longitude −180 to 180.", "error");
      return;
    }
    setStatus(`Resolving coordinates (${fmt(lat, 3)}, ${fmt(lon, 3)})...`, "normal", true);
    try {
      let place = {
        latitude: lat,
        longitude: lon,
        name: fallbackName,
        admin1: "",
        country: "",
        country_code: ""
      };
      let placeLookupWarning = "";
      try {
        const url = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`;
        const info = await requestJson(url, { signal });
        const city = info.city || info.locality || info.principalSubdivision;
        if (city) {
          place = {
            latitude: lat,
            longitude: lon,
            name: city,
            admin1: info.principalSubdivision || "",
            country: info.countryName || "",
            country_code: info.countryCode || ""
          };
        } else {
          placeLookupWarning = "Place name unavailable; coordinates are shown";
        }
      } catch (error) {
        placeLookupWarning =
          `Place-name lookup unavailable: ${apiErrorMessage(error, "reverse-geocoding service error")}. ` +
          "Coordinates are shown.";
      }
      if (signal?.aborted) return;
      await selectPlace(place, placeLookupWarning, signal);
    } catch (e) {
      if (e.name !== "AbortError") {
        setStatus(apiStateMessage(e, "No coordinate weather could be loaded.", "Unable to load coordinate weather."), "error", false);
      }
    }
  }

  function useGPS() {
    if (!navigator.geolocation) {
      setStatus("Geolocation is not supported by this browser.", "error");
      return;
    }
    const { requestId, signal } = beginSearchRequest();
    setStatus("Requesting browser geolocation permission...", "normal", true);
    navigator.geolocation.getCurrentPosition(
      async pos => {
        if (requestId !== state.searchRequest) return;
        await loadByCoordinates(pos.coords.latitude, pos.coords.longitude, "My Current Location", signal);
      },
      err => {
        if (requestId === state.searchRequest) {
          const msg = err.code === 1
            ? "Location permission was denied."
            : "Current location could not be determined.";
          setStatus(msg, "error", false);
        }
      },
      { enableHighAccuracy: false, timeout: 10000 }
    );
  }

  function clearLocationWeather(message = "Weather data is not available yet.") {
    document.getElementById("dashLocation").textContent = state.name || "No location selected";
    document.getElementById("dashTimezone").textContent = `Timezone: ${state.timeZone}`;
    document.getElementById("dashCondition").textContent = message;
    document.getElementById("dashTempRange").textContent = "Today: -- / --";
    document.getElementById("dashComfort").textContent = "--";
    document.getElementById("dashHumidityWind").textContent = "Humidity -- · Wind --";
    document.getElementById("dashAqiSummary").textContent = "US AQI: --";
    document.getElementById("dailyForecastTitle").textContent = `${state.prefs.forecastDays}-Day Daily Forecast`;
    document.getElementById("exportForecastBtn").disabled = true;
    document.getElementById("generateReportBtn").disabled = true;
    document.getElementById("printReportBtn").disabled = true;
    document.getElementById("saveForecastPdfBtn").disabled = true;
    document.getElementById("forecastReportStatus").textContent = "";
    document.getElementById("forecastReportStatus").removeAttribute("aria-busy");
    document.getElementById("forecastReportStatus").classList.remove("is-error", "is-success");
    document.getElementById("weatherReportSection").hidden = true;
    document.getElementById("weatherReportContent").replaceChildren();
    document.getElementById("generateHistoryReportBtn").disabled = true;
    document.getElementById("printHistoryReportBtn").disabled = true;
    document.getElementById("saveHistoryPdfBtn").disabled = true;
    document.getElementById("historyReportStatus").textContent = "";
    document.getElementById("historyReportStatus").removeAttribute("aria-busy");
    document.getElementById("historyReportStatus").classList.remove("is-error", "is-success");
    document.getElementById("historyReportSection").hidden = true;
    document.getElementById("historyReportContent").replaceChildren();
    const uncertaintyNote = document.getElementById("forecastUncertaintyNote");
    if (uncertaintyNote) uncertaintyNote.textContent = "Model outlook; uncertainty increases with horizon";
    const infoNotes = document.getElementById("informationalNotes");
    if (infoNotes) infoNotes.textContent = message;
    document.getElementById("environmentUpdated").textContent = "Loading air-quality estimates for the selected location.";
    const airQualityStatus = document.getElementById("airQualityStatus");
    airQualityStatus.textContent = "Loading environmental and air-quality estimates...";
    airQualityStatus.classList.remove("is-error", "is-success");
    ["usAqi", "euAqi", "pm25", "pm10", "ozoneVal", "no2Val", "dustVal"]
      .forEach(id => { document.getElementById(id).textContent = "--"; });
    ["aqiCategory", "euAqiCategory"].forEach(id => {
      const category = document.getElementById(id);
      category.textContent = "Loading";
      category.className = "";
    });

    document.getElementById("currentIcon").textContent = "🌍";
    document.querySelector(".location-card")?.removeAttribute("data-sky");
    document.getElementById("currentTemp").innerHTML = `-- <span class="temp-unit">${tempUnitLabel()}</span>`;
    document.getElementById("currentDesc").textContent = message;
    document.getElementById("currentFeelsInline").textContent = "Feels like --";
    ["feels", "humidity", "wind", "windDirection", "pressure", "visibility", "cloud", "rainNow", "rainNowcast", "rainNowcastSub", "uvIndex",
      "dewPointSub", "windGustSub", "windCardinalSub", "pressureSub", "uvSub", "environmentUv",
      "environmentUvCat", "sunrise", "sunset", "daylightDuration", "goldenHour", "goldenHourSub", "moonPhase", "moonIllumination"]
      .forEach(id => { document.getElementById(id).textContent = "--"; });
    document.getElementById("windCompass")?.setAttribute("aria-label", "Wind compass unavailable");
    document.getElementById("windCompassArrow")?.style.setProperty("transform", "rotate(0deg)");
    document.getElementById("lastUpdated").textContent = "Current model time: --";
    document.getElementById("dashboardTimestamp").textContent = message;

    document.getElementById("hourlyStrip").innerHTML = `<div class="empty">${esc(message)}</div>`;
    document.getElementById("forecastGrid").innerHTML = `<div class="empty">${esc(message)}</div>`;
    document.getElementById("analysis").textContent = message;
    document.getElementById("hazardTimeline").textContent = message;
    ["heatRisk", "rainRisk", "windRisk", "humidityRisk", "uvRisk", "aqiRisk"]
      .forEach(id => setRiskBadge(id, "Unavailable"));
    document.getElementById("dashHazard").textContent = "Incomplete Data";

    ["tempAnalyticsChart", "humidityAnalyticsChart", "rainAnalyticsChart", "windAnalyticsChart",
      "pressureAnalyticsChart", "historyChart", "historyEnvChart", "trendChart"].forEach(id => {
      const key = {
        tempAnalyticsChart: "temp", humidityAnalyticsChart: "humidity", rainAnalyticsChart: "rain",
        windAnalyticsChart: "wind", pressureAnalyticsChart: "pressure", historyChart: "history",
        historyEnvChart: "historyEnv", trendChart: "trend"
      }[id];
      destroyChart(key);
      setChartFallback(id, message);
    });
    renderComparisons();
  }

  function showUnavailableWeather() {
    const message = "Weather data unavailable. Press Refresh to try again.";
    document.getElementById("dashCondition").textContent = message;
    document.getElementById("currentDesc").textContent = message;
    document.getElementById("dashboardTimestamp").textContent = message;
    document.getElementById("lastUpdated").textContent = "Current model time: --";
    document.getElementById("hourlyStrip").innerHTML = `<div class="empty">${esc(message)}</div>`;
    document.getElementById("forecastGrid").innerHTML = `<div class="empty">${esc(message)}</div>`;
    document.getElementById("analysis").textContent = message;
    document.getElementById("hazardTimeline").textContent = message;
    document.querySelectorAll("[data-chart-fallback]").forEach(fallback => {
      fallback.textContent = message;
    });
    renderComparisons();
  }

  async function selectPlace(p, placeLookupWarning = "", searchSignal) {
    if (searchSignal?.aborted) return;
    if (!validCoordinates(p.latitude, p.longitude)) {
      throw new Error("The location service returned invalid coordinates.");
    }
    const { requestId, signal } = beginLocationRequest();
    if (state.searchController) {
      state.searchController.abort();
      state.searchController = null;
    }
    if (requestId !== state.locationRequest) return;
    state.place = p;
    state.pendingPlace = p;
    state.lat = Number(p.latitude);
    state.lon = Number(p.longitude);
    state.elevation = p.elevation ?? null;
    state.name = [p.name, p.admin1, p.country].filter(Boolean).join(", ");
    state.forecast = null;
    state.forecastRetrievedAt = null;
    state.forecastValidation = null;
    state.current = null;
    state.forecastError = null;
    state.timeZone = p.timezone || "UTC";
    state.ensembleUncertainty = null;
    state.ensembleRetrievedAt = null;
    state.historicalBaselineRaw = null;
    state.historicalBaseline = null;
    state.baselineRetrievedAt = null;
    state.airQuality = null;
    state.airQualityRetrievedAt = null;
    state.gridData = null;
    state.lastHistoryResponse = null;
    state.lastTrendData = null;
    renderFavoriteControls();
    if (state.autoRefreshTimer) {
      clearInterval(state.autoRefreshTimer);
      state.autoRefreshTimer = null;
    }
    if (state.gridLayerGroup) state.gridLayerGroup.clearLayers();

    document.getElementById("dataOriginLabel").textContent = "LOADING DATA";
    document.getElementById("refreshBtn").disabled = true;
    document.getElementById("recenterMapBtn").disabled = false;
    document.getElementById("runTrendBtn").disabled = false;

    updateLocationHeader(p);
    updateMapCenter(p.latitude, p.longitude);
    clearLocationWeather("Loading weather data for this location...");
    renderActiveMapLayer();
    clearHistoryResults();
    clearMomentResult();
    clearTrendResults();

    initializeHistoryInputs(true);
    loadAirQuality(p.latitude, p.longitude, requestId, false, signal);
    loadEnsembleUncertainty(p.latitude, p.longitude, requestId, signal);
    loadHistoricalBaseline(p.latitude, p.longitude, p.timezone || state.timeZone, requestId, signal);
    loadRegionalGrid(p.latitude, p.longitude, requestId, signal);

    setStatus(`Loading forecast for ${state.name}...`, "normal", true);
    try {
      const forecast = await loadForecast(p.latitude, p.longitude, signal);
      if (requestId !== state.locationRequest) return;
      state.forecast = forecast;
      state.forecastRetrievedAt = forecast._weatherlyRetrievedAt;
      saveLastForecast({
        name: p.name,
        admin1: p.admin1 || "",
        country: p.country || "",
        latitude: p.latitude,
        longitude: p.longitude,
        timezone: forecast.timezone || p.timezone || state.timeZone
      }, forecast, state.forecastRetrievedAt);
      refreshDataFreshness();
      state.forecastValidation = forecast._weatherlyValidation;
      state.current = forecast.current;
      state.elevation = forecast.elevation ?? state.elevation;
      state.timeZone = forecast.timezone || p.timezone || state.timeZone;
      state.pendingPlace = null;
      if (state.historicalBaselineRaw) {
        state.historicalBaseline = WeatherValidation.computeHistoricalBaselineComparison(
          state.historicalBaselineRaw,
          state.current?.temperature_2m,
          state.forecast?.daily,
          state.timeZone
        );
      }
      updateLocationHeader(p);
      renderAllWeatherViews();
      initializeHistoryInputs(false);
      document.getElementById("refreshBtn").disabled = false;
      document.getElementById("dataOriginLabel").textContent = state.forecastValidation?.staleness?.isStale
        ? "STALE MODEL DATA"
        : "MODEL DATA";

      const lookupNote = placeLookupWarning ? ` ${placeLookupWarning}.` : "";
      setStatus(`Weather intelligence loaded for ${state.name}.${lookupNote}`, "success", false);
      scheduleAutoRefresh();
    } catch (error) {
      if (requestId === state.locationRequest && error.name !== "AbortError") {
        state.forecastError = error.message || "Weather service error.";
        state.pendingPlace = null;
        const lookupNote = placeLookupWarning ? ` ${placeLookupWarning}.` : "";
        document.getElementById("refreshBtn").disabled = false;
        document.getElementById("dataOriginLabel").textContent = "DATA UNAVAILABLE";
        const reason = error.message || "weather service error";
        const punctuation = /[.!?]$/.test(reason) ? "" : ".";
        setStatus(`Weather unavailable for ${state.name}: ${reason}${punctuation}${lookupNote} Air quality and map layers load independently; use Refresh to try again.`, "error", false);
        showUnavailableWeather();
      }
    }
  }

  function updateLocationHeader(p) {
    document.getElementById("placeName").textContent = state.name;
    document.getElementById("placeMeta").textContent = `${state.timeZone}${p.country_code ? ` · ${p.country_code}` : ""}`;
    document.getElementById("countryBadge").textContent = `Country: ${p.country || "--"}`;
    document.getElementById("adminBadge").textContent = `Region: ${p.admin1 || p.admin2 || "--"}`;
    document.getElementById("coordBadge").textContent = `Coords: ${fmt(p.latitude, 3)}, ${fmt(p.longitude, 3)}`;
    document.getElementById("elevBadge").textContent = `Elevation: ${state.elevation != null ? `${fmt(state.elevation, 0)} m` : "--"}`;
  }

  function samePlace(a, b) {
    return Math.abs(Number(a.latitude) - Number(b.latitude)) < 0.01 &&
      Math.abs(Number(a.longitude) - Number(b.longitude)) < 0.01;
  }

  function renderFavoriteControls() {
    const saveButton = document.getElementById("saveFavoriteBtn");
    const shareButton = document.getElementById("shareLocationBtn");
    const list = document.getElementById("savedLocations");
    if (!saveButton || !list) return;
    const existingIndex = state.place
      ? state.favorites.findIndex(place => samePlace(place, state.place))
      : -1;
    saveButton.disabled = !state.place;
    if (shareButton) shareButton.disabled = !state.place || state.lat == null || state.lon == null;
    saveButton.textContent = existingIndex >= 0 ? "★ Saved location" : "☆ Save location";
    saveButton.setAttribute("aria-pressed", String(existingIndex >= 0));
    list.innerHTML = state.favorites.length
      ? state.favorites.map((place, index) => {
        const label = [place.name, place.admin1, place.country].filter(Boolean).join(", ");
        return `<div class="saved-location">
          <button type="button" class="saved-location-open" data-favorite-index="${index}" title="Load ${esc(label)}">${esc(label)}</button>
          <button type="button" class="saved-location-remove" data-remove-favorite="${index}" aria-label="Remove ${esc(label)} from saved locations">×</button>
        </div>`;
      }).join("")
      : `<span class="source-note">No saved locations yet.</span>`;
    observeCardReveals(list);
  }

  function cityFromUrl() {
    const raw = new URL(window.location.href).searchParams.get("city");
    if (!raw) return null;
    const parts = raw.split(",");
    if (parts.length !== 2) return null;
    const lat = Number(parts[0]);
    const lon = Number(parts[1]);
    return validCoordinates(lat, lon) ? { lat, lon } : null;
  }

  async function shareCurrentLocation() {
    if (!state.place || state.lat == null || state.lon == null) return;
    const url = new URL(window.location.href);
    url.search = "";
    url.searchParams.set("city", `${Number(state.lat).toFixed(5)},${Number(state.lon).toFixed(5)}`);
    const status = document.getElementById("shareLocationStatus");
    try {
      if (navigator.share) {
        await navigator.share({ title: "The Weatherly location", text: state.name, url: url.toString() });
        if (status) status.textContent = "Location shared.";
        return;
      }
      await navigator.clipboard.writeText(url.toString());
      if (status) status.textContent = "Location link copied.";
    } catch (error) {
      if (error?.name !== "AbortError" && status) status.textContent = "Could not share automatically.";
    }
  }

  function toggleCurrentFavorite() {
    if (!state.place) return;
    const existingIndex = state.favorites.findIndex(place => samePlace(place, state.place));
    if (existingIndex >= 0) {
      state.favorites.splice(existingIndex, 1);
      if (!saveFavorites()) {
        state.favorites.splice(existingIndex, 0, state.place);
        renderFavoriteControls();
        return;
      }
      setStatus(`Removed ${state.name} from saved locations.`, "normal");
    } else {
      if (state.favorites.length >= 8) {
        setStatus("You can save up to eight locations. Remove one before adding another.", "error");
        return;
      }
      state.favorites.push({
        name: state.place.name,
        admin1: state.place.admin1 || "",
        country: state.place.country || "",
        country_code: state.place.country_code || "",
        latitude: Number(state.place.latitude),
        longitude: Number(state.place.longitude),
        timezone: state.timeZone,
        elevation: state.elevation
      });
      if (!saveFavorites()) {
        state.favorites.pop();
        renderFavoriteControls();
        return;
      }
      setStatus(`Saved ${state.name} in this browser.`, "success");
    }
    renderFavoriteControls();
  }

  function comparisonForecastUrl(place) {
    const params = new URLSearchParams({
      latitude: place.latitude,
      longitude: place.longitude,
      current: "temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m",
      hourly: "temperature_2m,apparent_temperature",
      forecast_days: "2",
      timezone: "auto",
      timeformat: "unixtime",
      ...WEATHER_API_UNITS
    });
    return `https://api.open-meteo.com/v1/forecast?${params}`;
  }

  async function fetchComparisonWeather(place, signal, forceRefresh = false) {
    const data = await requestJson(comparisonForecastUrl(place), { signal, forceRefresh });
    if (!data?.current || !Number.isFinite(Number(data.current.time)) ||
        !Number.isFinite(Number(data.current.temperature_2m)) ||
        !hasAlignedSeries(data.hourly, ["temperature_2m", "apparent_temperature"])) {
      throw new Error("The forecast service returned incomplete current conditions.");
    }
    return data;
  }

  function comparisonCard(place, current, timeZone, loading, error, index = null) {
    const label = [place.name, place.admin1, place.country].filter(Boolean).join(", ");
    const actions = index == null ? "" : `<button type="button" class="compare-remove" data-remove-comparison="${index}" aria-label="Remove ${esc(label)} from comparison">×</button>`;
    if (loading) {
      return `<article class="compare-card"><div class="compare-card-heading"><h4>${esc(label)}</h4>${actions}</div><p class="source-note">${esc(error || "Loading model conditions...")}</p></article>`;
    }
    if (!current) {
      return `<article class="compare-card"><div class="compare-card-heading"><h4>${esc(label)}</h4>${actions}</div><p class="source-note">${esc(error || "Weather data unavailable.")}</p></article>`;
    }
    const isDay = current.is_day != null ? Number(current.is_day) === 1 : isDaytime(current.time);
    const [condition, icon] = codeInfo(current.weather_code, isDay);
    return `<article class="compare-card">
      <div class="compare-card-heading"><h4>${esc(label)}</h4>${actions}</div>
      <div class="compare-temp">${icon} ${fmt(convTemp(current.temperature_2m))} ${tempUnitLabel()}</div>
      <div class="compare-condition">${esc(condition)} · feels ${fmt(convTemp(current.apparent_temperature))} ${tempUnitLabel()}</div>
      <div class="compare-metrics">Wind ${fmt(convWind(current.wind_speed_10m))} ${windUnitLabel()} · Rain ${fmt(convRain(current.precipitation), 1)} ${rainUnitLabel()} · Humidity ${fmt(current.relative_humidity_2m, 0)}%</div>
      <small class="source-note">Model snapshot: ${esc(formatLocationDateTime(current.time, timeZone))} (${esc(timeZone)})</small>
    </article>`;
  }

  function renderComparisons() {
    const grid = document.getElementById("compareGrid");
    if (!grid) return;
    const cards = [];
    if (state.place) {
      cards.push(comparisonCard(
        { name: state.name, latitude: state.lat, longitude: state.lon },
        state.current,
        state.timeZone,
        !state.current && !state.forecastError,
        state.forecastError
      ));
    }
    state.comparisons.forEach((entry, index) => {
      const current = entry.data?.current;
      cards.push(comparisonCard(entry.place, current, entry.data?.timezone || "local timezone", entry.loading, entry.error, index));
    });
    grid.innerHTML = cards.join("");
    observeCardReveals(grid);
    renderComparisonChart();
  }

  function renderComparisonChart() {
    const canvas = document.getElementById("comparisonChart");
    if (!canvas || typeof Chart === "undefined") return;
    const unit = document.getElementById("compareChartUnit");
    if (unit) unit.textContent = tempUnitLabel();
    if (state.charts.comparison) {
      state.charts.comparison.destroy();
      state.charts.comparison = null;
    }

    const series = [];
    const takeHourlySeries = (name, forecast, currentTime) => {
      if (!Array.isArray(forecast?.hourly?.time) || !Array.isArray(forecast.hourly.temperature_2m)) return;
      const times = forecast.hourly.time.map(Number);
      let start = times.findIndex(time => time >= Number(currentTime));
      if (start < 0) start = 0;
      const temps = [];
      for (let i = start; i < Math.min(start + 24, times.length); i++) {
        const value = Number(forecast.hourly.temperature_2m[i]);
        temps.push(forecast.hourly.temperature_2m[i] != null && Number.isFinite(value) ? value : null);
      }
      if (temps.length >= 8 &&
          temps.filter(value => value != null).length >= 8) {
        series.push({ name, temps, start });
      }
    };

    if (state.place && state.forecast && state.current) {
      takeHourlySeries(state.name || "Selected location", state.forecast, state.current.time);
    }
    state.comparisons.forEach(entry => {
      if (entry.data?.hourly) takeHourlySeries(entry.place.name || "Location", entry.data, entry.data.current?.time);
    });

    if (!series.length) {
      setChartFallback("comparisonChart", "Load at least one forecast to compare temperatures.");
      return;
    }

    const pointCount = Math.min(24, ...series.map(item => item.temps.length));
    const labels = Array.from({ length: pointCount }, (_, index) =>
      index === 0 ? "Now" : `+${index}h`
    );
    const colors = ["#38bdf8", "#22c55e", "#f59e0b", "#a78bfa"];
    const base = chartBase();
    clearChartFallback("comparisonChart");
    state.charts.comparison = new Chart(canvas, {
      type: "line",
      data: {
        labels,
        datasets: series.map((item, index) => ({
          label: item.name,
          data: item.temps.slice(0, pointCount).map(convTemp),
          borderColor: colors[index % colors.length],
          backgroundColor: `${colors[index % colors.length]}18`,
          borderWidth: 2,
          tension: 0.32,
          pointRadius: 0,
          pointHoverRadius: 4,
          fill: false,
          spanGaps: false
        }))
      },
      options: {
        ...base,
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          ...base.plugins,
          legend: {
            ...base.plugins.legend,
            display: true,
            position: "top"
          },
          tooltip: {
            ...base.plugins.tooltip,
            callbacks: {
              label: context =>
                `${context.dataset.label}: ${context.parsed.y == null ? "Unavailable" : `${fmt(context.parsed.y, 1)} ${tempUnitLabel()}`
                }`
            }
          }
        },
        scales: {
          ...base.scales,
          x: { ...base.scales.x, grid: { display: false }, ticks: { ...base.scales.x.ticks, maxTicksLimit: 9 } },
          y: {
            ...base.scales.y,
            title: { display: true, text: tempUnitLabel() }
          }
        }
      }
    });
  }

  async function refreshComparisonEntry(entry, forceRefresh = false) {
    if (entry.controller) entry.controller.abort();
    entry.controller = new AbortController();
    entry.loading = true;
    entry.error = "";
    renderComparisons();
    try {
      const data = await fetchComparisonWeather(entry.place, entry.controller.signal, forceRefresh);
      if (!state.comparisons.includes(entry)) return;
      entry.data = data;
    } catch (error) {
      if (!state.comparisons.includes(entry) || error.name === "AbortError") return;
      entry.error = error.message || "Weather data unavailable.";
    } finally {
      if (state.comparisons.includes(entry)) {
        entry.loading = false;
        renderComparisons();
      }
    }
  }

  async function addComparisonPlace() {
    const input = document.getElementById("compareInput");
    const button = document.getElementById("compareAddBtn");
    const status = document.getElementById("compareStatus");
    const query = input.value.trim();
    if (!query) {
      status.textContent = "Enter a city name to compare.";
      status.classList.add("is-error");
      return;
    }
    if (state.comparisons.length >= 3) {
      status.textContent = "Compare up to three additional locations at a time.";
      status.classList.add("is-error");
      return;
    }
    setButtonLoading(button, true, "Finding city...");
    status.classList.remove("is-error");
    status.textContent = `Finding ${query}...`;
    const controller = new AbortController();
    try {
      const matches = await geocode(query, 8, controller.signal);
      if (!matches.length) throw new Error(`No location found for "${query}".`);
      const place = matches[0];
      if ((state.place && samePlace(place, state.place)) ||
          state.comparisons.some(entry => samePlace(entry.place, place))) {
        throw new Error("That location is already in the comparison.");
      }
      const entry = { place, data: null, error: "", loading: true, controller: null };
      state.comparisons.push(entry);
      input.value = "";
      status.textContent = `Loading forecast for ${place.name}...`;
      renderComparisons();
      await refreshComparisonEntry(entry);
      if (entry.error) {
        status.textContent = `${entry.place.name}: ${entry.error}`;
        status.classList.add("is-error");
      } else {
        status.textContent = `${entry.place.name} added to the comparison.`;
      }
    } catch (error) {
      if (error.name !== "AbortError") {
        status.textContent = apiErrorMessage(error, "Unable to add this location.");
        status.classList.add("is-error");
      }
    } finally {
      setButtonLoading(button, false);
      if (state.comparisons.length >= 3) button.disabled = true;
    }
  }

  function updateMapCenter(lat, lon) {
    if (!state.map) return;
    state.map.setView([lat, lon], 8);
    if (state.marker) state.map.removeLayer(state.marker);
    state.marker = L.marker([lat, lon])
      .addTo(state.map)
      .bindPopup(`<b>${esc(state.name)}</b><br>${fmt(lat, 4)}, ${fmt(lon, 4)}`)
      .openPopup();
  }

  /* -------------------- API Fetchers -------------------- */
  async function loadForecast(latitude, longitude, signal, forceRefresh = false) {
    if (!validCoordinates(latitude, longitude)) {
      throw new Error("Latitude or longitude is outside the valid range.");
    }
    const params = new URLSearchParams({
      latitude,
      longitude,
      current: "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility",
      hourly: "temperature_2m,relative_humidity_2m,dew_point_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,pressure_msl,cloud_cover,visibility,wind_speed_10m,wind_direction_10m,wind_gusts_10m,uv_index",
      minutely_15: "precipitation,rain,weather_code",
      forecast_minutely_15: "96",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,daylight_duration,uv_index_max,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max",
      forecast_days: "16",
      timezone: "auto",
      timeformat: "unixtime",
      ...WEATHER_API_UNITS
    });
    const url = `https://api.open-meteo.com/v1/forecast?${params}`;
    const forecast = await requestJson(url, { signal, forceRefresh });
    const hourlyKeys = [
      "temperature_2m", "relative_humidity_2m", "dew_point_2m",
      "apparent_temperature", "precipitation_probability", "precipitation",
      "weather_code", "pressure_msl", "cloud_cover", "visibility",
      "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m", "uv_index"
    ];
    const dailyKeys = [
      "weather_code", "temperature_2m_max", "temperature_2m_min",
      "sunrise", "sunset", "daylight_duration", "uv_index_max",
      "precipitation_sum", "precipitation_probability_max",
      "wind_speed_10m_max", "wind_gusts_10m_max"
    ];
    if (!forecast || typeof forecast !== "object" ||
        !forecast.current || !Number.isFinite(Number(forecast.current.time)) ||
        !hasAlignedSeries(forecast.hourly, hourlyKeys) ||
        !hasAlignedSeries(forecast.daily, dailyKeys)) {
      responseCache.delete(url);
      throw new Error("The weather service returned an incomplete forecast. Please retry shortly.");
    }
    let validation;
    try {
      validation = WeatherValidation.validateForecastDataset(forecast, latitude, longitude);
      if (!validation.valid) {
        throw new Error(validation.errors[0] || "The weather provider returned invalid forecast data.");
      }
    } catch (error) {
      responseCache.delete(url);
      throw error;
    }
    return { ...forecast, _weatherlyRetrievedAt: responseRetrievedAt(url), _weatherlyValidation: validation };
  }

  async function loadEnsembleUncertainty(latitude, longitude, requestId, signal, forceRefresh = false) {
    const params = new URLSearchParams({
      latitude,
      longitude,
      hourly: "temperature_2m,precipitation,wind_speed_10m",
      models: "icon_seamless",
      forecast_days: "7",
      timezone: "auto",
      timeformat: "unixtime",
      ...WEATHER_API_UNITS
    });
    const url = `https://ensemble-api.open-meteo.com/v1/ensemble?${params}`;
    try {
      const data = await requestJson(url, { signal, forceRefresh });
      if (!data || typeof data !== "object" || !Array.isArray(data?.hourly?.time)) {
        throw new Error("The ensemble service returned no usable forecast members.");
      }
      validateProviderLocation(data, latitude, longitude);
      if (data?.hourly_units?.temperature_2m && data.hourly_units.temperature_2m !== "°C") {
        throw new Error("Ensemble API returned unexpected temperature units.");
      }
      if (requestId !== state.locationRequest) return;
      const startSec = state.current?.time ?? data.hourly?.time?.[0] ?? Math.floor(Date.now() / 1000);
      const uncertainty = WeatherValidation.computeEnsembleUncertainty(data, startSec, 24, 7);
      state.ensembleUncertainty = uncertainty;
      state.ensembleRetrievedAt = responseRetrievedAt(url);
      renderForecastUncertaintyNote();
      if (state.forecast) renderAlertsAndAnalysis();
    } catch (error) {
      if (requestId !== state.locationRequest || error.name === "AbortError") return;
      state.ensembleUncertainty = null;
      state.ensembleRetrievedAt = null;
      renderForecastUncertaintyNote();
      const el = document.getElementById("forecastUncertaintyNote");
      if (el) {
        el.textContent = `Ensemble spread unavailable: ${apiErrorMessage(error, "the provider returned no usable members")}.`;
      }
    }
  }

  async function loadHistoricalBaseline(latitude, longitude, timeZone, requestId, signal, forceRefresh = false) {
    const endYear = latestCompleteYear();
    const startYear = Math.max(1940, endYear - 4);
    const params = new URLSearchParams({
      latitude,
      longitude,
      start_date: `${startYear}-01-01`,
      end_date: `${endYear}-12-31`,
      daily: "temperature_2m_mean,temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max,relative_humidity_2m_mean",
      timezone: timeZone || "auto",
      models: "era5",
      timeformat: "unixtime",
      ...WEATHER_API_UNITS
    });
    const url = `https://archive-api.open-meteo.com/v1/archive?${params}`;
    try {
      const data = await requestJson(url, { signal, forceRefresh });
      validateProviderLocation(data, latitude, longitude);
      if (!hasAlignedSeries(data?.daily, ["temperature_2m_mean", "temperature_2m_max", "temperature_2m_min", "precipitation_sum", "wind_speed_10m_max", "relative_humidity_2m_mean"])) {
        throw new Error("Historical baseline archive returned an incomplete series.");
      }
      if (requestId !== state.locationRequest) return;
      state.historicalBaselineRaw = data;
      state.baselineRetrievedAt = responseRetrievedAt(url);
      if (state.forecast) {
        state.historicalBaseline = WeatherValidation.computeHistoricalBaselineComparison(
          data,
          state.current?.temperature_2m,
          state.forecast.daily,
          state.timeZone
        );
      }
    } catch (error) {
      if (requestId !== state.locationRequest || error.name === "AbortError") return;
      state.historicalBaselineRaw = null;
      state.historicalBaseline = null;
      state.baselineRetrievedAt = null;
      console.warn("Historical baseline unavailable:", apiErrorMessage(error, "archive service error"));
    }
  }

  async function loadAirQuality(latitude, longitude, requestId, background = false, signal, forceRefresh = false) {
    const status = document.getElementById("airQualityStatus");
    if (!background) {
      status.textContent = "Loading environmental & air-quality estimates...";
      status.classList.remove("is-error", "is-success");
      ["usAqi", "euAqi", "pm25", "pm10", "ozoneVal", "no2Val", "dustVal"].forEach(id => {
        document.getElementById(id).textContent = "--";
      });
      document.getElementById("aqiCategory").textContent = "Loading";
      document.getElementById("euAqiCategory").textContent = "Loading";
    }

    const params = new URLSearchParams({
      latitude,
      longitude,
      current: "us_aqi,european_aqi,pm2_5,pm10,ozone,nitrogen_dioxide,dust,uv_index",
      timezone: "auto",
      timeformat: "unixtime"
    });

    try {
      const url = `https://air-quality-api.open-meteo.com/v1/air-quality?${params}`;
      const data = await requestJson(url, { signal, forceRefresh });
      if (!data || typeof data !== "object" ||
          !data.current || !Number.isFinite(Number(data.current.time))) {
        responseCache.delete(url);
        throw new Error("The air-quality service returned incomplete current readings.");
      }
      try {
        WeatherValidation.validateAirQualityDataset(data, latitude, longitude);
      } catch (error) {
        responseCache.delete(url);
        throw error;
      }
      if (requestId !== state.locationRequest) return;

      state.airQuality = data;
      state.airQualityRetrievedAt = responseRetrievedAt(url);
      renderAirQuality();
    } catch (error) {
      if (requestId !== state.locationRequest) return;
      if (background && state.airQuality) return; // keep the last good reading on a failed background refresh
      state.airQuality = null;
      setApiStatus(
        status,
        apiStateMessage(error, "No air-quality readings are available.", "Air-quality data unavailable."),
        "error"
      );
      document.getElementById("aqiCategory").textContent = "Not available";
      document.getElementById("aqiCategory").className = "";
      document.getElementById("euAqiCategory").textContent = "Not available";
      document.getElementById("euAqiCategory").className = "";
      document.getElementById("dashAqiSummary").textContent = "US AQI: Unavailable";
      document.getElementById("environmentUpdated").textContent =
        "No air-quality reading is being shown. Provider may be temporarily unreachable.";
      renderTodaysAdvice();
      renderAlertsAndAnalysis();
    }
  }

  /* -------------------- Renderers -------------------- */
  function renderForecastUncertaintyNote() {
    const el = document.getElementById("forecastUncertaintyNote");
    if (!el) return;
    if (!state.ensembleUncertainty) {
      el.textContent = "Model outlook; uncertainty increases with horizon (ensemble spread unavailable)";
      return;
    }
    const u = state.ensembleUncertainty;
    const tUnit = tempUnitLabel();
    const s7 = u.meanTempSpread7dC != null ? WeatherReport.convTempDelta(u.meanTempSpread7dC, state.prefs) : null;
    el.textContent = s7 != null
      ? `Ensemble spread (${u.memberCount} members): ±${fmt(s7 / 2, 1)} ${tUnit} avg 7-day spread (${u.confidence7d})`
      : `Ensemble (${u.memberCount} members): ${u.confidence7d}`;
  }

  function adviceNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function adviceStatusCard(cards, card) {
    cards.push(card);
  }

  function renderTodaysAdvice() {
    const grid = document.getElementById("adviceGrid");
    const period = document.getElementById("advicePeriod");
    if (!grid || !period) return;

    if (!state.place || !state.forecast || !state.current) {
      period.textContent = "Select a location to view available forecast guidance.";
      grid.innerHTML = '<div class="advice-empty">Location-based guidance will appear here when forecast data is available.</div>';
      return;
    }

    const forecastRetrievedTime = adviceNumber(state.forecastRetrievedAt);
    const retrievedAgeMs = forecastRetrievedTime !== null ? Date.now() - forecastRetrievedTime : null;
    if (state.forecastValidation?.staleness?.isStale ||
        retrievedAgeMs === null || retrievedAgeMs < 0 || retrievedAgeMs > 3 * 60 * 60 * 1000) {
      period.textContent = "Next 12 hours · forecast update unavailable";
      grid.innerHTML = '<div class="advice-empty">Forecast guidance is unavailable because the latest model data is stale. Refresh to request a current forecast.</div>';
      return;
    }

    const hourly = state.forecast.hourly || {};
    const times = Array.isArray(hourly.time) ? hourly.time : [];
    const currentTime = adviceNumber(state.current.time);
    let startIndex = 0;
    if (times.length) {
      startIndex = times.findIndex(time => adviceNumber(time) >= currentTime);
      if (startIndex < 0) startIndex = 0;
    }
    const windowHours = times.slice(startIndex, startIndex + 12).length
      ? times.slice(startIndex, startIndex + 12).length
      : 0;
    if (!windowHours) {
      period.textContent = "Next 12 hours · forecast unavailable";
      grid.innerHTML = '<div class="advice-empty">Hourly forecast guidance is unavailable for this location.</div>';
      return;
    }

    period.textContent = `Next 12 hours · ${state.name || "Selected location"}`;
    const slice = (key) => Array.isArray(hourly[key])
      ? hourly[key].slice(startIndex, startIndex + 12).map(adviceNumber).filter(value => value !== null)
      : [];
    const maxValues = key => slice(key).length ? Math.max(...slice(key)) : null;
    const precipitationProbability = maxValues("precipitation_probability");
    const uv = maxValues("uv_index");
    const windSpeeds = slice("wind_speed_10m");
    const gusts = slice("wind_gusts_10m");
    const temperatures = slice("temperature_2m");
    const visibility = slice("visibility");
    const weatherCodes = Array.isArray(hourly.weather_code)
      ? hourly.weather_code.slice(startIndex, startIndex + 12).map(adviceNumber).filter(value => value !== null)
      : [];

    const cards = [];
    if (precipitationProbability !== null) {
      const probability = precipitationProbability;
      let status = "Good";
      let tone = "good";
      let title = "No umbrella needed";
      let detail = `${fmt(probability, 0)}% maximum precipitation probability in the next 12 hours.`;
      if (probability >= 30 && probability < 60) {
        status = "Heads-up"; tone = "heads-up"; title = "Keep an umbrella handy";
        detail = `${fmt(probability, 0)}% maximum precipitation probability in the next 12 hours.`;
      } else if (probability >= 60) {
        status = "Warning"; tone = "warning"; title = "Umbrella needed";
        detail = `${fmt(probability, 0)}% maximum precipitation probability in the next 12 hours.`;
      }
      adviceStatusCard(cards, { tone, status, icon: "☂️", title: "Rain", description: `${title}. ${detail}`, detail: "Next 12-hour precipitation probability" });
    }

    if (uv !== null) {
      let status = "Good";
      let tone = "good";
      let guidance = "Low UV exposure expected. Normal precautions are suitable.";
      if (uv >= 3 && uv < 6) {
        status = "Moderate"; tone = "moderate"; guidance = "Moderate UV: seek shade during midday and use sunscreen.";
      } else if (uv >= 6 && uv < 8) {
        status = "Heads-up"; tone = "heads-up"; guidance = "High UV: use SPF 30+ sunscreen, protective clothing and shade.";
      } else if (uv >= 8) {
        status = "Warning"; tone = "warning"; guidance = "Very high UV: reduce midday sun exposure and use strong protection.";
      }
      adviceStatusCard(cards, { tone, status, icon: "☀️", title: "UV", description: `${guidance} Peak index: ${fmt(uv, 1)}.`, detail: "Next 12-hour forecast maximum" });
    }

    const aq = adviceNumber(state.airQuality?.current?.us_aqi);
    if (aq !== null) {
      const aqRetrievedTime = adviceNumber(state.airQualityRetrievedAt);
      const aqAgeMs = aqRetrievedTime !== null ? Date.now() - aqRetrievedTime : null;
      if (aqAgeMs !== null && aqAgeMs >= 0 && aqAgeMs <= 3 * 60 * 60 * 1000) {
        let status = "Good";
        let tone = "good";
        let category = "Good";
        let guidance = "Air quality is satisfactory. Normal outdoor activity is generally suitable.";
        if (aq > 50 && aq <= 100) {
          status = "Moderate"; tone = "moderate"; category = "Moderate";
          guidance = "Sensitive people may consider reducing prolonged outdoor exertion.";
        } else if (aq > 100 && aq <= 150) {
          status = "Heads-up"; tone = "heads-up"; category = "Unhealthy for Sensitive Groups";
          guidance = "Sensitive groups should reduce prolonged or heavy outdoor activity.";
        } else if (aq > 150) {
          status = "Warning"; tone = "warning"; category = aq <= 200 ? "Unhealthy" : aq <= 300 ? "Very Unhealthy" : "Hazardous";
          guidance = "Consider reducing outdoor activity and follow local environmental guidance.";
        }
        adviceStatusCard(cards, { tone, status, icon: "🌬️", title: "Air Quality", description: `${guidance} US AQI ${fmt(aq, 0)} · ${category}.`, detail: "Open-Meteo US AQI · current model reading" });
      }
    }

    const temperature = adviceNumber(state.current.temperature_2m);
    const feels = adviceNumber(state.current.apparent_temperature);
    if (temperature !== null || feels !== null) {
      const representative = feels ?? temperature;
      let status = "Good";
      let tone = "good";
      let title = "Comfortable";
      let guidance = "Typical comfort conditions for most people.";
      if (representative < 10) {
        status = "Heads-up"; tone = "heads-up"; title = "Cold";
        guidance = "Wear warm layers and protect exposed skin.";
      } else if (representative >= 24 && representative < 30) {
        status = "Moderate"; tone = "moderate"; title = "Warm";
        guidance = "Stay hydrated and limit prolonged heat exposure.";
      } else if (representative >= 30 && representative < 35) {
        status = "Heads-up"; tone = "heads-up"; title = "Hot";
        guidance = "Take breaks, hydrate and seek shade during hot periods.";
      } else if (representative >= 35) {
        status = "Warning"; tone = "warning"; title = "Extreme heat";
        guidance = "Avoid strenuous outdoor activity and follow local heat guidance.";
      } else if (representative >= 10 && representative < 24) {
        title = "Comfortable";
      }
      const actualText = temperature !== null ? `${fmt(convTemp(temperature), 1)}${tempUnitLabel()}` : "Unavailable";
      const feelsText = feels !== null ? `${fmt(convTemp(feels), 1)}${tempUnitLabel()}` : "Unavailable";
      adviceStatusCard(cards, { tone, status, icon: "🌡️", title: "Temperature", description: `${title}. ${guidance}`, detail: `Actual ${actualText} · feels like ${feelsText}` });
    }

    if (windSpeeds.length) {
      const speed = Math.max(...windSpeeds);
      const gust = gusts.length ? Math.max(...gusts) : null;
      let status = "Good";
      let tone = "good";
      let title = "Calm";
      let guidance = "Light wind with normal outdoor conditions.";
      if (speed >= 10 && speed < 20) {
        title = "Light";
        guidance = "Light wind with generally normal outdoor conditions.";
      } else if (speed >= 20 && speed < 30) {
        status = "Moderate"; tone = "moderate"; title = "Light to moderate";
        guidance = "Secure loose items and be aware of gusty periods.";
      } else if (speed >= 30 && speed < 40) {
        status = "Heads-up"; tone = "heads-up"; title = "Strong";
        guidance = "Expect noticeable winds; avoid exposed areas if gusty.";
      } else if (speed >= 40) {
        status = "Warning"; tone = "warning"; title = "Very strong";
        guidance = "Limit exposed outdoor activity and secure vulnerable items.";
      }
      const gustText = gust !== null ? ` · gusts to ${fmt(convWind(gust), 1)} ${windUnitLabel()}` : "";
      adviceStatusCard(cards, { tone, status, icon: "💨", title: "Wind", description: `${title}. ${guidance}`, detail: `Peak ${fmt(convWind(speed), 1)} ${windUnitLabel()}${gustText} · next 12 hours` });
    }

    const thunderstorm = weatherCodes.some(code => code >= 95);
    if (thunderstorm) {
      adviceStatusCard(cards, { tone: "warning", status: "Warning", icon: "⛈️", title: "Thunderstorms", description: "Thunderstorm activity is in the forecast window.", detail: "Stay alert and follow local official guidance" });
    }
    if (visibility.length) {
      const minimumVisibility = Math.min(...visibility);
      if (minimumVisibility < 1000) {
        adviceStatusCard(cards, { tone: "warning", status: "Warning", icon: "🌫️", title: "Poor Visibility", description: `Visibility may fall to ${formatVisibility(minimumVisibility)} in the next 12 hours.`, detail: "Use caution while travelling" });
      }
    }
    if (temperatures.length && Math.max(...temperatures) >= 35) {
      adviceStatusCard(cards, { tone: "warning", status: "Warning", icon: "🔥", title: "Extreme Heat", description: "Forecast temperatures reach 35°C or above.", detail: "Next 12-hour forecast" });
    }

    grid.innerHTML = cards.map(card => `
      <article class="advice-card ${card.tone}">
        <div class="advice-card-head">
          <div class="advice-card-title"><span class="advice-icon" aria-hidden="true">${card.icon}</span><h4>${esc(card.title)}</h4></div>
          <span class="advice-status">${esc(card.status)}</span>
        </div>
        <p>${esc(card.description)}</p>
        <small>${esc(card.detail)}</small>
      </article>
    `).join("");
    observeCardReveals(grid);
  }

  function renderAllWeatherViews() {
    if (!state.forecast || !state.current) return;
    renderCurrent();
    renderHourlyForecastStrip();
    renderDailyForecast();
    renderForecastUncertaintyNote();
    renderAnalyticsCharts();
    renderAirQuality();
    renderTodaysAdvice();
    renderAlertsAndAnalysis();
    if (state.lastHistoryResponse) {
      renderHistory(state.lastHistoryResponse, state.lastHistoryType);
    }
    if (state.lastTrendData) {
      renderTrendChart();
    }
    const reportSection = document.getElementById("weatherReportSection");
    if (reportSection && !reportSection.hidden) {
      generateWeatherReport({ silent: true });
    }
    const histReportSection = document.getElementById("historyReportSection");
    if (histReportSection && !histReportSection.hidden && state.lastHistoryResponse) {
      generateHistoryReport({ silent: true });
    }
    renderActiveMapLayer();
    observeCardReveals(document.getElementById("mainContent"));
  }

  function renderRainNowcast() {
    const title = document.getElementById("rainNowcast");
    const detail = document.getElementById("rainNowcastSub");
    const m = state.forecast?.minutely_15;
    if (!title || !detail) return;
    if (!Array.isArray(m?.time) || (!Array.isArray(m.precipitation) && !Array.isArray(m.rain))) {
      title.textContent = "Unavailable";
      detail.textContent = "15-minute data not provided";
      return;
    }

    const currentTime = Number(state.forecast.current?.time);
    if (!Number.isFinite(currentTime)) {
      title.textContent = "Unavailable";
      detail.textContent = "Current model time unavailable";
      return;
    }

    let wetIndex = -1;
    const values = Array.isArray(m.precipitation) ? m.precipitation : m.rain;
    for (let i = 0; i < Math.min(m.time.length, 8); i++) {
      const stepTime = Number(m.time[i]);
      const amount = Number(values[i]);
      if (Number.isFinite(stepTime) && stepTime > currentTime &&
          stepTime <= currentTime + 2 * 3600 &&
          Number.isFinite(amount) && amount > 0.1) {
        wetIndex = i;
        break;
      }
    }

    if (wetIndex < 0) {
      const hasAnyData = m.time.slice(0, 8).some((time, i) =>
        Number.isFinite(Number(time)) && Number(m.time[i]) <= currentTime + 2 * 3600 &&
        values[i] != null);
      title.textContent = hasAnyData ? "No rain" : "Unavailable";
      detail.textContent = hasAnyData ? "Next 2 hours · 15-minute model" : "No usable 15-minute data";
      return;
    }

    const secondsUntilRain = Number(m.time[wetIndex]) - currentTime;
    const minutes = Math.max(15, Math.ceil(secondsUntilRain / 900) * 15);
    title.textContent = `Rain in ${minutes} min`;
    const amount = Number(values[wetIndex]);
    detail.textContent = Number.isFinite(amount)
      ? `Next 2 hours · ${fmt(convRain(amount), state.prefs.pressureUnit === "imperial" ? 2 : 1)} ${rainUnitLabel()} in interval`
      : "Next 2 hours · 15-minute model";
  }

  function renderGoldenHour(sunriseSeconds, sunsetSeconds) {
    const value = document.getElementById("goldenHour");
    const sub = document.getElementById("goldenHourSub");
    if (!value || !sub) return;
    if (!Number.isFinite(sunriseSeconds) || !Number.isFinite(sunsetSeconds) ||
        sunsetSeconds <= sunriseSeconds) {
      value.textContent = "Unavailable";
      sub.textContent = "Sun times unavailable";
      return;
    }
    const morningEnd = sunriseSeconds + 60 * 60;
    const eveningStart = sunsetSeconds - 60 * 60;
    value.textContent =
      `${formatLocationTime(sunriseSeconds, state.timeZone)}–${formatLocationTime(morningEnd, state.timeZone)}`;
    sub.textContent =
      `Evening ${formatLocationTime(eveningStart, state.timeZone)}–${formatLocationTime(sunsetSeconds, state.timeZone)} · estimated`;
  }

  function renderCurrent() {
    const c = state.current;
    const h = state.forecast.hourly;
    const d = state.forecast.daily;
    const isDay = c.is_day != null ? Number(c.is_day) === 1 : isDaytime(c.time);
    const [desc, icon] = codeInfo(c.weather_code, isDay);
    const hourIdx = findCurrentHourIndex(h, c.time);
    const comfort = comfortLabel(c.apparent_temperature);
    const uvIndex = h.uv_index?.[hourIdx];
    const dewPoint = h.dew_point_2m?.[hourIdx];
    const currentDate = formatLocationDate(c.time, state.timeZone);
    const dayIndex = Math.max(0, d.time.findIndex(time => formatLocationDate(time, state.timeZone) === currentDate));

    const tUnit = tempUnitLabel();
    const wUnit = windUnitLabel();
    const pUnit = pressureUnitLabel();
    const rUnit = rainUnitLabel();
    const rDec = state.prefs.pressureUnit === "imperial" ? 2 : 1;

    const skyCard = document.querySelector(".location-card");
    if (skyCard) skyCard.dataset.sky = skyKey(c.weather_code, isDay);
    document.getElementById("currentIcon").textContent = icon;
    document.getElementById("currentTemp").innerHTML = c.temperature_2m == null
      ? `Unavailable <span class="temp-unit"></span>`
      : `${fmt(convTemp(c.temperature_2m))} <span class="temp-unit">${tUnit}</span>`;
    document.getElementById("currentDesc").textContent = desc;
    document.getElementById("currentFeelsInline").textContent = c.apparent_temperature == null
      ? "Feels like: Data unavailable"
      : `Feels like ${fmt(convTemp(c.apparent_temperature))} ${tUnit}`;

    document.getElementById("feels").textContent = c.apparent_temperature == null ? "Data unavailable" : `${fmt(convTemp(c.apparent_temperature))} ${tUnit}`;
    document.getElementById("feelsSub").textContent = comfort === "--" ? "Apparent temperature" : `${comfort} · apparent temperature`;
    document.getElementById("humidity").textContent = c.relative_humidity_2m == null ? "Data unavailable" : `${fmt(c.relative_humidity_2m, 0)} %`;
    document.getElementById("dewPointSub").textContent = dewPoint != null ? `Dew point: ${fmt(convTemp(dewPoint))} ${tUnit}` : "Dew point: Data unavailable";
    document.getElementById("wind").textContent = c.wind_speed_10m == null ? "Data unavailable" : `${fmt(convWind(c.wind_speed_10m))} ${wUnit}`;
    document.getElementById("windGustSub").textContent = c.wind_gusts_10m != null ? `Gusts: ${fmt(convWind(c.wind_gusts_10m))} ${wUnit}` : "Gusts: Data unavailable";
    document.getElementById("windDirection").textContent = c.wind_direction_10m == null
      ? "Data unavailable"
      : `${compassDirection(c.wind_direction_10m)} (${fmt(c.wind_direction_10m, 0)}°)`;
    const compass = document.getElementById("windCompass");
    const compassArrow = document.getElementById("windCompassArrow");
    if (c.wind_direction_10m != null && Number.isFinite(Number(c.wind_direction_10m))) {
      const bearing = ((Number(c.wind_direction_10m) % 360) + 360) % 360;
      if (compassArrow) compassArrow.style.transform = `rotate(${bearing}deg)`;
      if (compass) compass.setAttribute(
        "aria-label",
        `Wind blowing from ${compassDirection(bearing)}, ${fmt(bearing, 0)} degrees`
      );
    } else {
      if (compassArrow) compassArrow.style.transform = "rotate(0deg)";
      if (compass) compass.setAttribute("aria-label", "Wind compass unavailable");
    }
    document.getElementById("windCardinalSub").textContent = c.wind_direction_10m == null
      ? "Compass bearing"
      : `Blowing from the ${compassDirection(c.wind_direction_10m)}`;
    document.getElementById("pressure").textContent = c.pressure_msl == null
      ? "Data unavailable"
      : `${fmt(convPressure(c.pressure_msl), state.prefs.pressureUnit === "imperial" ? 2 : 0)} ${pUnit}`;
    const tendency = pressureTendency(h, hourIdx);
    document.getElementById("pressureSub").textContent = tendency
      ? `${tendency.label} · ${tendency.per3h >= 0 ? "+" : "−"}${fmt(Math.abs(convPressure(tendency.per3h)), state.prefs.pressureUnit === "imperial" ? 3 : 1)} ${pUnit}/3h`
      : "Mean sea level";
    document.getElementById("visibility").textContent = formatVisibility(c.visibility ?? h.visibility?.[hourIdx]);
    document.getElementById("cloud").textContent = c.cloud_cover == null ? "Data unavailable" : `${fmt(c.cloud_cover, 0)} %`;
    document.getElementById("rainNow").textContent = c.precipitation == null ? "Data unavailable" : `${fmt(convRain(c.precipitation), rDec)} ${rUnit}`;
    renderRainNowcast();
    const effectiveUv = uvIndex ?? state.airQuality?.current?.uv_index ?? null;
    document.getElementById("uvIndex").textContent = effectiveUv == null ? "Data unavailable" : fmt(effectiveUv, 1);

    const uvCat = uvCategory(effectiveUv);
    document.getElementById("uvSub").textContent = uvCat === "Not available" ? "Solar exposure" : `${uvCat} UV`;
    document.getElementById("environmentUv").textContent = effectiveUv == null ? "--" : fmt(effectiveUv, 1);
    document.getElementById("environmentUvCat").textContent = uvCat === "Not available" ? "Solar exposure" : `${uvCat} solar exposure`;

    const sunUp = toSeconds(d.sunrise?.[dayIndex]);
    const sunDown = toSeconds(d.sunset?.[dayIndex]);
    const polar = sunUp == null || sunDown == null
      ? (Number(d.daylight_duration?.[dayIndex]) > 0 ? "Midnight sun" : Number(d.daylight_duration?.[dayIndex]) === 0 ? "Polar night" : "--")
      : null;
    document.getElementById("sunrise").textContent = polar ?? formatLocationTime(sunUp, state.timeZone);
    document.getElementById("sunset").textContent = polar ?? formatLocationTime(sunDown, state.timeZone);
    document.getElementById("daylightDuration").textContent = formatDurationSeconds(d.daylight_duration?.[dayIndex]);
    renderGoldenHour(sunUp, sunDown);
    const moon = getMoonPhase(c.time);
    document.getElementById("moonPhase").textContent = `${moon.icon} ${moon.name}`;
    document.getElementById("moonIllumination").textContent = `${moon.illumination}% illuminated`;

    const modelTimeStr = `${formatLocationDateTime(c.time, state.timeZone)} (${state.timeZone})`;
    document.getElementById("lastUpdated").textContent = `Model snapshot: ${modelTimeStr}`;
    document.getElementById("dashboardTimestamp").textContent = `Updated ${modelTimeStr}`;

    // Dashboard summary strip
    document.getElementById("dashLocation").textContent = state.name;
    document.getElementById("dashTimezone").textContent = `Timezone: ${state.timeZone}`;
    document.getElementById("dashCondition").textContent = `${icon} ${fmt(convTemp(c.temperature_2m))} ${tUnit} · ${desc}`;
    document.getElementById("dashTempRange").textContent =
      `Today: ${fmt(convTemp(d.temperature_2m_max?.[dayIndex]))} ${tUnit} / ${fmt(convTemp(d.temperature_2m_min?.[dayIndex]))} ${tUnit}`;
    document.getElementById("dashComfort").textContent = comfort === "--"
      ? "--"
      : `${comfort} · feels ${fmt(convTemp(c.apparent_temperature))} ${tUnit}`;
    document.getElementById("dashHumidityWind").textContent =
      `Humidity ${fmt(c.relative_humidity_2m, 0)}% · Wind ${fmt(convWind(c.wind_speed_10m))} ${wUnit}`;
    document.getElementById("exportForecastBtn").disabled = false;
    document.getElementById("generateReportBtn").disabled = false;
    document.getElementById("printReportBtn").disabled = true;
    document.getElementById("saveForecastPdfBtn").disabled = true;
    renderComparisons();
  }

  function renderHourlyForecastStrip() {
    const h = state.forecast.hourly;
    const strip = document.getElementById("hourlyStrip");
    const start = findCurrentHourIndex(h, state.current.time);
    const end = Math.min(h.time.length, start + 24);
    const tUnit = tempUnitLabel();
    const wUnit = windUnitLabel();

    const cards = [];
    for (let i = start; i < end; i++) {
      const [desc, icon] = codeInfo(h.weather_code[i], isDaytime(h.time[i]));
      const label = i === start ? "Now" : formatLocationTime(h.time[i], state.timeZone);
      const rainProb = h.precipitation_probability?.[i];
      cards.push(`<div class="hour-card${i === start ? " is-now" : ""}">
        <div class="hour-time">${label}</div>
        <div class="hour-icon" aria-hidden="true">${icon}</div>
        <div class="hour-temp">${fmt(convTemp(h.temperature_2m[i]), 0)}${tUnit}</div>
        <div class="hour-desc" title="${esc(desc)}">${esc(desc)}</div>
        <div class="hour-meta">
          🌧 ${rainProb != null ? `${fmt(rainProb, 0)}%` : "--"}<br>
          💨 ${fmt(convWind(h.wind_speed_10m[i]), 0)} ${wUnit}<br>
          💧 ${fmt(h.relative_humidity_2m?.[i], 0)}%
        </div>
      </div>`);
    }
    strip.innerHTML = cards.join("");
  }

  function renderDailyForecast() {
    const d = state.forecast.daily;
    const box = document.getElementById("forecastGrid");
    const daysCount = Math.min(state.prefs.forecastDays, d.time.length);
    document.getElementById("dailyForecastTitle").textContent = `${daysCount}-Day Daily Forecast`;
    box.classList.toggle("is-16day", daysCount > 7);

    const rUnit = rainUnitLabel();
    const rDec = state.prefs.pressureUnit === "imperial" ? 2 : 1;
    const wUnit = windUnitLabel();
    const tUnit = tempUnitLabel();

    const html = [];
    for (let i = 0; i < daysCount; i++) {
      const [desc, icon] = codeInfo(d.weather_code[i]);
      html.push(`<div class="day">
        <b>${i === 0 ? "Today" : formatForecastDate(d.time[i])}</b>
        <div class="icon" aria-hidden="true">${icon}</div>
        <div class="temp">${fmt(convTemp(d.temperature_2m_max[i]), 0)}° / ${fmt(convTemp(d.temperature_2m_min[i]), 0)}° ${tUnit}</div>
        <div class="day-desc">${esc(desc)}</div>
        <small>
          🌧 ${d.precipitation_probability_max?.[i] != null ? `${fmt(d.precipitation_probability_max[i], 0)}%` : "--"} prob<br>
          💧 ${fmt(convRain(d.precipitation_sum?.[i]), rDec)} ${rUnit}<br>
          💨 ${fmt(convWind(d.wind_speed_10m_max?.[i]), 0)} ${wUnit}<br>
          ☀ UV ${fmt(d.uv_index_max?.[i], 1)}
        </small>
      </div>`);
    }
    box.innerHTML = html.join("");
  }

  /* -------------------- Chart.js Analytics Suite -------------------- */
  function chartBase() {
    const styles = getComputedStyle(document.documentElement);
    const muted = styles.getPropertyValue("--muted").trim();
    const surface = styles.getPropertyValue("--surface-raised").trim();
    const text = styles.getPropertyValue("--text").trim();
    const line = styles.getPropertyValue("--line").trim();

    const compact = window.matchMedia("(max-width: 560px)").matches;
    return {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          position: "top",
          labels: {
            color: muted,
            boxWidth: compact ? 8 : 12,
            boxHeight: 8,
            padding: compact ? 8 : 12,
            usePointStyle: true,
            font: { size: compact ? 10 : 11 }
          }
        },
        tooltip: {
          backgroundColor: surface,
          titleColor: text,
          bodyColor: text,
          borderColor: line,
          borderWidth: 1,
          padding: 10,
          cornerRadius: 6,
          caretSize: 5,
          displayColors: true,
          titleFont: { size: 11, weight: "600" },
          bodyFont: { size: 11 }
        }
      },
      scales: {
        x: { ticks: { color: muted, maxTicksLimit: compact ? 5 : 8, maxRotation: 0, minRotation: 0, autoSkip: true, autoSkipPadding: 10, font: { size: compact ? 9 : 10 } }, grid: { display: false } },
        y: { ticks: { color: muted, font: { size: 10 } }, grid: { color: line } }
      }
    };
  }

  function destroyChart(key) {
    if (state.charts[key]) {
      state.charts[key].destroy();
      state.charts[key] = null;
    }
  }

  function setChartFallback(canvasId, message) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    canvas.hidden = true;
    let fallback = canvas.parentElement.querySelector(`[data-chart-fallback="${canvasId}"]`);
    if (!fallback) {
      fallback = document.createElement("div");
      fallback.className = "chart-unavailable";
      fallback.dataset.chartFallback = canvasId;
      canvas.parentElement.appendChild(fallback);
    }
    fallback.textContent = message;
  }

  function clearChartFallback(canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    canvas.hidden = false;
    canvas.parentElement.querySelector(`[data-chart-fallback="${canvasId}"]`)?.remove();
  }

  function chartsAvailable() {
    return typeof Chart !== "undefined";
  }

  function renderAnalyticsCharts() {
    if (!state.forecast?.hourly) return;
    if (!chartsAvailable()) {
      ["tempAnalyticsChart", "humidityAnalyticsChart", "rainAnalyticsChart", "windAnalyticsChart", "pressureAnalyticsChart"]
        .forEach(id => setChartFallback(id, "Charts are unavailable because Chart.js did not load. Weather data remains available."));
      return;
    }
    ["tempAnalyticsChart", "humidityAnalyticsChart", "rainAnalyticsChart", "windAnalyticsChart", "pressureAnalyticsChart"]
      .forEach(clearChartFallback);
    const h = state.forecast.hourly;
    const horizon = Number(document.getElementById("analyticsHorizon").value) || 72;
    const start = findCurrentHourIndex(h, state.current.time);
    const end = Math.min(h.time.length, start + horizon);
    const labels = h.time.slice(start, end).map(t => formatChartTimestamp(t, state.timeZone));

    const tUnit = tempUnitLabel();
    const wUnit = windUnitLabel();
    const rUnit = rainUnitLabel();
    const pUnit = pressureUnitLabel();

    document.getElementById("tempChartUnit").textContent = tUnit;
    const humidityUnitEl = document.getElementById("humidityChartUnit");
    if (humidityUnitEl) humidityUnitEl.textContent = `% / ${tUnit}`;
    document.getElementById("rainChartUnit").textContent = `${rUnit} / %`;
    document.getElementById("windChartUnit").textContent = wUnit;
    document.getElementById("pressureChartUnit").textContent = pUnit;

    const base = chartBase();
    const mutedColor = base.scales.y.ticks.color;

    // 1. Temperature & Feels-Like
    destroyChart("temp");
    state.charts.temp = new Chart(document.getElementById("tempAnalyticsChart"), {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: `Air Temp (${tUnit})`,
            data: h.temperature_2m.slice(start, end).map(convTemp),
            borderColor: "#38bdf8",
            backgroundColor: "rgba(56, 189, 248, 0.14)",
            fill: true,
            tension: 0.3,
            pointRadius: 0
          },
          {
            label: `Feels Like (${tUnit})`,
            data: h.apparent_temperature.slice(start, end).map(convTemp),
            borderColor: "#22d3ee",
            borderDash: [5, 4],
            fill: false,
            tension: 0.3,
            pointRadius: 0
          }
        ]
      },
      options: {
        ...base,
        scales: { ...base.scales, y: { ...base.scales.y, title: { display: true, text: tUnit, color: mutedColor } } }
      }
    });

    // 2. Humidity & Dew Point
    destroyChart("humidity");
    state.charts.humidity = new Chart(document.getElementById("humidityAnalyticsChart"), {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: "Relative Humidity (%)",
            data: (h.relative_humidity_2m || []).slice(start, end),
            borderColor: "#818cf8",
            backgroundColor: "rgba(129, 140, 248, 0.12)",
            fill: true,
            tension: 0.3,
            pointRadius: 0,
            yAxisID: "y"
          },
          {
            label: `Dew Point (${tUnit})`,
            data: (h.dew_point_2m || []).slice(start, end).map(convTemp),
            borderColor: "#34d399",
            tension: 0.3,
            pointRadius: 0,
            yAxisID: "y1"
          }
        ]
      },
      options: {
        ...base,
        scales: {
          ...base.scales,
          y: { ...base.scales.y, min: 0, max: 100, title: { display: true, text: "%", color: mutedColor } },
          y1: { position: "right", ticks: { color: mutedColor, font: { size: 10 } }, grid: { drawOnChartArea: false }, title: { display: true, text: tUnit, color: mutedColor } }
        }
      }
    });

    // 3. Rainfall & Rain Probability
    destroyChart("rain");
    state.charts.rain = new Chart(document.getElementById("rainAnalyticsChart"), {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: `Precipitation (${rUnit})`,
            data: (h.precipitation || []).slice(start, end).map(convRain),
            backgroundColor: "rgba(56, 189, 248, 0.58)",
            borderRadius: 3,
            yAxisID: "y"
          },
          {
            label: "Precipitation Probability (%)",
            data: (h.precipitation_probability || []).slice(start, end),
            type: "line",
            borderColor: "#fbbf24",
            tension: 0.25,
            pointRadius: 0,
            yAxisID: "y1"
          }
        ]
      },
      options: {
        ...base,
        scales: {
          ...base.scales,
          y: { ...base.scales.y, beginAtZero: true, title: { display: true, text: rUnit, color: mutedColor } },
          y1: { position: "right", min: 0, max: 100, ticks: { color: mutedColor, font: { size: 10 } }, grid: { drawOnChartArea: false }, title: { display: true, text: "%", color: mutedColor } }
        }
      }
    });

    // 4. Wind Speed & Gusts
    destroyChart("wind");
    state.charts.wind = new Chart(document.getElementById("windAnalyticsChart"), {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: `Wind Speed (${wUnit})`,
            data: (h.wind_speed_10m || []).slice(start, end).map(convWind),
            borderColor: "#22d3ee",
            backgroundColor: "rgba(34, 211, 238, 0.14)",
            fill: true,
            tension: 0.3,
            pointRadius: 0
          },
          {
            label: `Wind Gusts (${wUnit})`,
            data: (h.wind_gusts_10m || []).slice(start, end).map(convWind),
            borderColor: "#fb923c",
            borderDash: [4, 4],
            tension: 0.3,
            pointRadius: 0
          }
        ]
      },
      options: {
        ...base,
        scales: { ...base.scales, y: { ...base.scales.y, beginAtZero: true, title: { display: true, text: wUnit, color: mutedColor } } }
      }
    });

    // 5. Atmospheric Pressure
    destroyChart("pressure");
    state.charts.pressure = new Chart(document.getElementById("pressureAnalyticsChart"), {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: `Sea-Level Pressure (${pUnit})`,
            data: (h.pressure_msl || []).slice(start, end).map(convPressure),
            borderColor: "#a78bfa",
            backgroundColor: "rgba(167, 139, 250, 0.12)",
            fill: true,
            tension: 0.3,
            pointRadius: 0
          }
        ]
      },
      options: {
        ...base,
        scales: { ...base.scales, y: { ...base.scales.y, title: { display: true, text: pUnit, color: mutedColor } } }
      }
    });
  }

  function refreshAllChartsTheme() {
    if (state.forecast) renderAnalyticsCharts();
    if (state.lastHistoryResponse) renderHistory(state.lastHistoryResponse, state.lastHistoryType);
    if (state.lastTrendData) renderTrendChart();
  }

  /* -------------------- Environmental Monitoring -------------------- */
  function aqiInfo(aqi, scale = "us") {
    return scale === "eu"
      ? window.WeatherAqi.euAqi(aqi)
      : window.WeatherAqi.usAqi(aqi);
  }

  function renderAirQuality() {
    if (!state.airQuality) return;
    const data = state.airQuality;
    const c = data.current || {};
    const usCat = aqiInfo(c.us_aqi, "us");
    const euCat = aqiInfo(c.european_aqi, "eu");

    document.getElementById("usAqi").textContent = c.us_aqi == null ? "--" : fmt(c.us_aqi, 0);
    document.getElementById("aqiCategory").textContent = usCat.label;
    document.getElementById("aqiCategory").className = usCat.className;

    document.getElementById("euAqi").textContent = c.european_aqi == null ? "--" : fmt(c.european_aqi, 0);
    document.getElementById("euAqiCategory").textContent = euCat.label;
    document.getElementById("euAqiCategory").className = euCat.className;

    document.getElementById("pm25").textContent = c.pm2_5 == null ? "--" : fmt(c.pm2_5);
    document.getElementById("pm10").textContent = c.pm10 == null ? "--" : fmt(c.pm10);
    document.getElementById("ozoneVal").textContent = c.ozone == null ? "--" : fmt(c.ozone);
    document.getElementById("no2Val").textContent = c.nitrogen_dioxide == null ? "--" : fmt(c.nitrogen_dioxide);
    document.getElementById("dustVal").textContent = c.dust == null ? "--" : fmt(c.dust);
    if (!state.current && c.uv_index != null) {
      const uv = Number(c.uv_index);
      if (Number.isFinite(uv)) {
        const category = uvCategory(uv);
        document.getElementById("environmentUv").textContent = fmt(uv, 1);
        document.getElementById("environmentUvCat").textContent = `${category} solar exposure`;
      }
    }

    const status = document.getElementById("airQualityStatus");
    status.textContent = "Environmental & air-quality estimates loaded.";
    status.classList.remove("is-error");
    status.classList.add("is-success");

    document.getElementById("environmentUpdated").textContent =
      `Source: Open-Meteo Air Quality · Model time ${formatLocationDateTime(c.time, data.timezone || state.timeZone)} (${data.timezone || state.timeZone}). Model estimates, not regulatory station monitors.`;

    document.getElementById("dashAqiSummary").textContent =
      `US AQI: ${c.us_aqi != null ? `${fmt(c.us_aqi, 0)} (${usCat.label})` : "Unavailable"}`;
    renderTodaysAdvice();
    renderAlertsAndAnalysis();
  }

  /* -------------------- Alerts & Interpretation -------------------- */
  function setRiskBadge(id, level) {
    const el = document.getElementById(id);
    el.textContent = level;
    el.className = level === "High" || level === "Severe" ||
      level === "Unhealthy" || level === "Very Unhealthy" || level === "Hazardous"
      ? "bad"
      : level === "Moderate" || level === "Elevated" || level === "Unhealthy for Sensitive Groups"
        ? "warn"
        : level === "Low"
          ? "good"
          : "";
  }

  function renderAlertsAndAnalysis() {
    if (!state.current || !state.forecast) return;
    const c = state.current;
    const h = state.forecast.hourly;
    const hourIdx = findCurrentHourIndex(h, c.time);
    const uvValue = h.uv_index?.[hourIdx];
    const uv = uvValue == null || !Number.isFinite(Number(uvValue)) ? null : Number(uvValue);
    const aqi = state.airQuality?.current?.us_aqi ?? null;
    const available = value => value != null && Number.isFinite(Number(value));
    const temperature = available(c.temperature_2m) ? Number(c.temperature_2m) : null;
    const apparent = available(c.apparent_temperature) ? Number(c.apparent_temperature) : temperature;
    const hourlyPrecipitation = h.precipitation?.[hourIdx];
    const precipitation = available(c.precipitation)
      ? Number(c.precipitation)
      : available(hourlyPrecipitation) ? Number(hourlyPrecipitation) : null;
    const humidity = available(c.relative_humidity_2m) ? Number(c.relative_humidity_2m) : null;
    const dewRaw = h.dew_point_2m?.[hourIdx];
    const dewPoint = available(dewRaw) ? Number(dewRaw) : null;
    const windSpeed = available(c.wind_speed_10m) ? Number(c.wind_speed_10m) : null;
    const windGust = available(c.wind_gusts_10m) ? Number(c.wind_gusts_10m) : null;
    let nextProb = null; // highest rain chance in the next three hours
    for (let i = hourIdx; i < Math.min(h.time.length, hourIdx + 3); i++) {
      const prob = h.precipitation_probability?.[i];
      if (available(prob)) nextProb = Math.max(nextProb ?? 0, Number(prob));
    }

    // Thresholds use hourly precipitation intensity (WMO), sustained wind (Beaufort), and WHO UV bands.
    const thermal = apparent == null ? "Unavailable"
      : apparent >= 41 || apparent <= -20 ? "Severe"
        : apparent >= 32 || apparent <= -10 ? "Moderate" : "Low";
    const precipitationRisk = precipitation == null ? "Unavailable"
      : precipitation >= 10 ? "High"
        : precipitation >= 2.5 || (nextProb != null && nextProb >= 70) ? "Moderate" : "Low";
    const wind = windSpeed == null && windGust == null ? "Unavailable"
      : (windSpeed != null && windSpeed >= 62) || (windGust != null && windGust >= 75) ? "High"
        : (windSpeed != null && windSpeed >= 39) || (windGust != null && windGust >= 62) ? "Moderate" : "Low";
    const hum = dewPoint != null
      ? (dewPoint >= 24 ? "High" : dewPoint >= 20 ? "Moderate" : "Low")
      : humidity == null ? "Unavailable" : humidity >= 85 ? "High" : humidity >= 65 ? "Moderate" : "Low";
    const uvLevel = uv == null ? "Unavailable" : uv >= 11 ? "Severe" : uv >= 6 ? "High" : uv >= 3 ? "Moderate" : "Low";
    const aqiCategory = aqi == null ? null : aqiInfo(aqi, "us");
    const aqiLevel = aqi == null
      ? state.airQuality ? "Unavailable" : "Pending"
      : aqiCategory.severity;

    setRiskBadge("heatRisk", thermal);
    setRiskBadge("rainRisk", precipitationRisk);
    setRiskBadge("windRisk", wind);
    setRiskBadge("humidityRisk", hum);
    setRiskBadge("uvRisk", uvLevel);
    setRiskBadge("aqiRisk", aqiCategory?.label || aqiLevel);

    const umbrellaText = precipitation == null
      ? "Precipitation data unavailable."
      : precipitation >= 2.5 || (nextProb != null && nextProb >= 60)
        ? "Take an umbrella; rain or a high rain chance is indicated."
        : nextProb != null && nextProb >= 30
          ? "An umbrella may be useful if you are going out for a while."
          : "An umbrella is probably not needed right now.";
    const maskText = aqi == null
      ? "AQI data unavailable; do not infer exposure."
      : aqi >= 151
        ? "Consider a well-fitting N95/FFP2 mask for prolonged outdoor exposure."
        : aqi >= 101
          ? "Sensitive people may prefer a mask; consider reducing prolonged outdoor exertion."
          : "A mask is generally not needed for this AQI unless you are unusually sensitive.";
    const uvText = uv == null
      ? "UV data unavailable."
      : uv >= 8
        ? "Use SPF 30+ sunscreen, shade, and protective clothing; UV is very high."
        : uv >= 3
          ? "Use sunscreen and seek shade around midday."
          : "UV is low; basic eye/skin protection may still be sensible.";
    const clothingText = apparent == null
      ? "Temperature data unavailable."
      : apparent <= 5
        ? "Wear warm layers, a coat, and protection for cold or wind."
        : apparent <= 16
          ? "Wear a light jacket or layers."
          : apparent >= 30
            ? "Wear light, breathable clothing and stay hydrated."
            : "Light everyday clothing should be comfortable.";
    const adviceCards = document.getElementById("adviceCards");
    if (adviceCards) {
      adviceCards.innerHTML = [
        ["☂️", "Umbrella", umbrellaText],
        ["😷", "AQI mask", maskText],
        ["☀️", "UV protection", uvText],
        ["👕", "Clothing", clothingText]
      ].map(([icon, title, text]) =>
        `<div class="advice-card"><span aria-hidden="true">${icon}</span><div><strong>${esc(title)}</strong><p>${esc(text)}</p></div></div>`
      ).join("");
    }

    state.lastRiskDetails = [
      { label: "Thermal stress", level: thermal, evidence: apparent != null ? `Apparent temp ${fmt(convTemp(apparent))} ${tempUnitLabel()}` : "Data unavailable" },
      { label: "Precipitation", level: precipitationRisk, evidence: precipitation != null ? `Current ${fmt(convRain(precipitation), 1)} ${rainUnitLabel()}; 3h max prob ${nextProb != null ? `${fmt(nextProb, 0)}%` : "N/A"}` : "Data unavailable" },
      { label: "Wind / Gusts", level: wind, evidence: windSpeed != null || windGust != null ? `Wind ${fmt(convWind(windSpeed))} / gusts ${fmt(convWind(windGust))} ${windUnitLabel()}` : "Data unavailable" },
      { label: "Humidity", level: hum, evidence: dewPoint != null ? `Dew point ${fmt(convTemp(dewPoint))} ${tempUnitLabel()}` : humidity != null ? `Relative humidity ${fmt(humidity, 0)}%` : "Data unavailable" },
      { label: "UV exposure", level: uvLevel, evidence: uv != null ? `UV index ${fmt(uv, 1)}` : "Data unavailable" },
      { label: "Air quality", level: aqiLevel, evidence: aqi != null ? `US AQI ${fmt(aqi, 0)}` : "Data unavailable" }
    ];

    const riskLevels = [thermal, precipitationRisk, wind, hum, uvLevel, aqiLevel];
    const elevated = riskLevels.some(v => v === "High" || v === "Severe");
    const moderate = riskLevels.some(v => v === "Moderate");
    const incomplete = riskLevels.some(v => v === "Unavailable" || v === "Pending");
    document.getElementById("dashHazard").textContent = elevated
      ? "Elevated Signals"
      : moderate
        ? "Moderate Signals"
        : incomplete
          ? "Incomplete Data"
          : "Low Risk";

    const nowIsDay = c.is_day != null ? Number(c.is_day) === 1 : isDaytime(c.time);
    const [desc] = codeInfo(c.weather_code, nowIsDay);
    const tUnitLabel = tempUnitLabel();
    const parts = [
      `<b>${esc(desc)}</b> is indicated in the current model snapshot for ${esc(state.name)} at ${c.temperature_2m == null ? "Data unavailable" : `${fmt(convTemp(c.temperature_2m))} ${tUnitLabel}`} (feels like ${c.apparent_temperature == null ? "Data unavailable" : `${fmt(convTemp(c.apparent_temperature))} ${tUnitLabel}`}).`
    ];
    if (apparent != null && apparent >= 41) parts.push("The apparent temperature is in a dangerous heat-stress range; limit strenuous activity and take frequent shade and water breaks.");
    else if (apparent != null && apparent >= 32) parts.push("Hot apparent temperatures raise the risk of heat exhaustion during prolonged exertion.");
    else if (apparent != null && apparent <= -20) parts.push("Wind chill is in a range where exposed skin can freeze within minutes.");
    else if (apparent != null && apparent <= -10) parts.push("Very cold apparent temperatures call for insulated layers and covered skin.");
    else if (apparent != null && apparent <= 5) parts.push("Cold air calls for warm layers.");
    if (dewPoint != null && dewPoint >= 20) parts.push(`A dew point of ${fmt(convTemp(dewPoint))} ${tUnitLabel} makes the air feel ${dewPoint >= 24 ? "oppressive" : "muggy"}.`);
    else if (humidity != null && humidity >= 85 && (apparent == null || apparent < 32)) parts.push("Near-saturated air favours low cloud, mist or fog, especially around dawn.");
    if ((windSpeed != null && windSpeed >= 50) || (windGust != null && windGust >= 62)) parts.push("Strong winds may affect exposed routes, high-sided vehicles and outdoor activity.");
    if (precipitation != null && precipitation > 0) parts.push("Active precipitation is present in the current model time step.");
    else if (nextProb != null && nextProb >= 50) parts.push(`There is a ${fmt(nextProb, 0)}% chance of precipitation within the next three hours.`);
    if (uv != null && uv >= 11) parts.push("UV is extreme; avoid unprotected exposure and use strong sun protection.");
    else if (uv != null && uv >= 8) parts.push("UV is very high; skin can burn quickly without protection.");
    const tendency = pressureTendency(h, hourIdx);
    parts.push(`Sea-level pressure is ${c.pressure_msl == null ? "Data unavailable" : `${fmt(convPressure(c.pressure_msl), state.prefs.pressureUnit === "imperial" ? 2 : 0)} ${pressureUnitLabel()}`}${tendency ? ` (${tendency.label.toLowerCase()})` : ""}, with ${c.cloud_cover == null ? "Data unavailable" : `${fmt(c.cloud_cover, 0)}%`} cloud coverage.`);
    document.getElementById("analysis").innerHTML = parts.join(" ");

    // Scan the next 72 hours for notable API-derived forecast risk indicators (never coerce null to 0!)
    const hazards = [];
    const end = Math.min(h.time.length, hourIdx + 72);
    const seen = new Set();
    const addHazard = (key, tier, sev, title, detail) => {
      if (seen.has(key)) return;
      seen.add(key);
      hazards.push({ tier, sev, title, detail });
    };

    for (let i = hourIdx; i < end; i++) {
      const tLabel = formatChartTimestamp(h.time[i], state.timeZone);
      const code = available(h.weather_code?.[i]) ? Number(h.weather_code[i]) : null;
      const precip = available(h.precipitation?.[i]) ? Number(h.precipitation[i]) : null;
      const gust = available(h.wind_gusts_10m?.[i]) ? Number(h.wind_gusts_10m[i]) : null;
      const speed = available(h.wind_speed_10m?.[i]) ? Number(h.wind_speed_10m[i]) : null;
      const airTemp = available(h.temperature_2m?.[i]) ? Number(h.temperature_2m[i]) : null;
      const feels = available(h.apparent_temperature?.[i]) ? Number(h.apparent_temperature[i]) : null;
      const visibility = available(h.visibility?.[i]) ? Number(h.visibility[i]) : null;
      const hourlyUv = available(h.uv_index?.[i]) ? Number(h.uv_index[i]) : null;

      if (code != null && code >= 95) addHazard("storm", "api-risk", "severe", "Thunderstorm Signal", `${codeInfo(code)[0]} modeled around ${tLabel}`);
      if (code != null && (code === 56 || code === 57 || code === 66 || code === 67)) addHazard("ice", "api-risk", "severe", "Freezing Rain Signal", `${codeInfo(code)[0]} modeled around ${tLabel}; surfaces may ice over`);
      if (code != null && (code === 75 || code === 86)) addHazard("snow", "api-risk", "warn", "Heavy Snow Signal", `${codeInfo(code)[0]} modeled around ${tLabel}`);
      if (precip != null && precip >= 10) addHazard("rain", "api-risk", "warn", "Heavy Precipitation Window", `${fmt(convRain(precip), state.prefs.pressureUnit === "imperial" ? 2 : 1)} ${rainUnitLabel()}/h expected near ${tLabel}`);
      if ((gust != null && gust >= 75) || (speed != null && speed >= 62)) addHazard("wind", "api-risk", "severe", "Damaging Wind Signal", `Winds up to ${fmt(convWind(gust ?? speed), 0)} ${windUnitLabel()} near ${tLabel}`);
      else if ((gust != null && gust >= 62) || (speed != null && speed >= 39)) addHazard("wind", "api-risk", "warn", "Strong Wind Gusts", `Winds up to ${fmt(convWind(gust ?? speed), 0)} ${windUnitLabel()} near ${tLabel}`);
      if (feels != null && feels >= 41) addHazard("heat", "api-risk", "severe", "Dangerous Heat Signal", `Feels like ${fmt(convTemp(feels))} ${tempUnitLabel()} near ${tLabel}`);
      else if ((feels != null && feels >= 35) || (airTemp != null && airTemp >= 35)) addHazard("heat", "api-risk", "warn", "Heat Advisory Signal", `${fmt(convTemp(Math.max(feels ?? -Infinity, airTemp ?? -Infinity)))} ${tempUnitLabel()} apparent heat near ${tLabel}`);
      if ((feels != null && feels <= -20) || (airTemp != null && airTemp <= -15)) addHazard("cold", "api-risk", "severe", "Severe Cold Signal", `Feels like ${fmt(convTemp(feels ?? airTemp))} ${tempUnitLabel()} near ${tLabel}`);
      if (visibility != null && visibility < 1000) {
        addHazard("fog", "api-risk", "warn", "Low Visibility Signal", `Visibility near ${formatVisibility(visibility)} around ${tLabel}`);
      }
      if (hourlyUv != null && hourlyUv >= 8) {
        addHazard("info-uv", "informational", "info", "High UV Exposure Window", `UV index reaches ${fmt(hourlyUv, 1)} (${uvCategory(hourlyUv)}) near ${tLabel}; sun protection recommended.`);
      }
    }

    if (tendency && Math.abs(tendency.per3h) >= 3.6) {
      addHazard("info-press", "informational", "info", "Rapid Pressure Change", `Sea-level pressure is ${tendency.label.toLowerCase()} (${tendency.per3h >= 0 ? "+" : "−"}${fmt(Math.abs(convPressure(tendency.per3h)), state.prefs.pressureUnit === "imperial" ? 3 : 1)} ${pressureUnitLabel()}/3h), signaling shifting synoptic conditions.`);
    }
    if (state.forecastValidation?.staleness?.isStale) {
      addHazard("info-stale", "informational", "info", "Model Freshness Notice", state.forecastValidation.staleness.statusLabel);
    }
    if (state.ensembleUncertainty?.confidence24h === "High uncertainty") {
      addHazard("info-spread", "informational", "info", "Elevated Forecast Uncertainty", `Ensemble members show wide 24h temperature spread (${fmt(WeatherReport.convTempDelta(state.ensembleUncertainty.meanTempSpread24hC, state.prefs), 1)} ${tUnitLabel}); monitor updates closely.`);
    }
    if (aqi != null) {
      const category = aqiInfo(aqi, "us");
      if (aqi > 100) {
        const severity = category.severity === "Severe" ? "severe" : "warn";
        addHazard("aqi", "api-risk", severity, "Air Quality Signal", `US AQI modeled at ${fmt(aqi, 0)} (${category.label}); sensitive groups may experience effects.`);
      }
    }

    state.lastHazards = hazards;

    const apiRiskHazards = hazards.filter(hz => hz.tier === "api-risk");
    const infoHazards = hazards.filter(hz => hz.tier === "informational");

    const severeSignal = apiRiskHazards.find(hazard => hazard.sev === "severe");
    if (!severeSignal) {
      state.lastNotificationKey = null;
    } else if (state.prefs.notificationsEnabled && "Notification" in window &&
        Notification.permission === "granted") {
      const notificationKey = `${state.name}:${severeSignal.title}:${severeSignal.detail}`;
      if (notificationKey !== state.lastNotificationKey) {
        try {
          new Notification(`Weatherly model signal · ${severeSignal.title}`, {
            body: `${state.name}: ${severeSignal.detail}. Forecast-model signal, not an official warning.`,
            tag: `weatherly-${csvFilename(notificationKey)}`
          });
          state.lastNotificationKey = notificationKey;
        } catch (error) {
          console.error("Weather notification could not be displayed:", error);
          setStatus("The browser could not display a weather notification.", "error");
        }
      }
    }

    const timeline = document.getElementById("hazardTimeline");
    if (!apiRiskHazards.length) {
      timeline.innerHTML = `<div class="hazard-item clear">
        <span><strong>72-Hour Model Scan:</strong> No severe weather threshold signals detected.</span>
        <span class="hazard-pill">Clear</span>
      </div>`;
    } else {
      timeline.innerHTML = apiRiskHazards.map(hz => `<div class="hazard-item ${hz.sev}">
        <span><strong>${esc(hz.title)}:</strong> ${esc(hz.detail)}</span>
        <span class="hazard-pill">${hz.sev === "severe" ? "Elevated" : "Watch"}</span>
      </div>`).join("");
    }

    const infoContainer = document.getElementById("informationalNotes");
    if (infoContainer) {
      infoContainer.innerHTML = infoHazards.length
        ? infoHazards.map(hz => `<div class="hazard-item info">
            <span><strong>${esc(hz.title)}:</strong> ${esc(hz.detail)}</span>
            <span class="hazard-pill">Info</span>
          </div>`).join("")
        : `<div class="hazard-item clear">
            <span><strong>Informational Scan:</strong> No supplemental UV, pressure-swing, or uncertainty notices at this time.</span>
            <span class="hazard-pill">Normal</span>
          </div>`;
    }
  }

  /* -------------------- Historical Weather & Validation -------------------- */
  function addDays(date, days) {
    return WeatherValidation.addDays(date, days);
  }

  function dayNumber(date) {
    const [year, month, day] = date.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day)).getTime() / 86400000;
  }

  function locationDate(timestamp = Date.now()) {
    return WeatherValidation.locationDate(timestamp, state.timeZone);
  }

  function setFieldError(inputId, errorId, message) {
    const input = document.getElementById(inputId);
    const error = document.getElementById(errorId);
    input.setAttribute("aria-invalid", message ? "true" : "false");
    error.textContent = message;
  }

  function initializeHistoryInputs(resetValues = false) {
    const now = Date.now();
    const maxDate = WeatherValidation.getMaxDate(now, state.timeZone, ARCHIVE_LAG_DAYS);
    syncHistoryBounds(now, maxDate);
    if (resetValues) {
      document.getElementById("histStart").value = addDays(maxDate, -7);
      document.getElementById("histEnd").value = maxDate;
      document.getElementById("histMomentDate").value = addDays(maxDate, -1);
      document.getElementById("histMomentHour").value = "12";
      document.querySelectorAll(".moment-period-btn").forEach(button => {
        const active = button.dataset.period === "PM";
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
      });
    }
    syncMomentTimeControl();
    updateMomentTimeBounds(now);
    refreshHistoryValidation(false);
  }

  function syncHistoryBounds(now = Date.now(), maxDate = WeatherValidation.getMaxDate(now, state.timeZone, ARCHIVE_LAG_DAYS)) {
    MAX_DATE = maxDate;
    document.querySelectorAll('#history input[data-picker-input="date"], #history input[type="date"]').forEach(input => {
      input.min = MIN_DATE;
      input.max = maxDate;
    });
    document.getElementById("historyDateHelp").textContent = state.forecast
      ? `ERA5 available-date window: ${MIN_DATE} through ${maxDate}. The 5-day safety lag excludes dates whose provider data may not yet be published.`
      : "Select a location to enable historical archive queries.";
  }

  function updateMomentTimeBounds(now = Date.now()) {
    const date = document.getElementById("histMomentDate").value;
    const bounds = WeatherValidation.getTimeBounds(date, now, state.timeZone, ARCHIVE_LAG_DAYS);
  }

  function selectedMomentPeriod() {
    return document.querySelector(".moment-period-btn.active")?.dataset.period || "";
  }

  function syncMomentTimeControl() {
    const hour12 = Number(document.getElementById("histMomentHour")?.value);
    const period = selectedMomentPeriod();
    const hour24 = WeatherValidation.hour12To24(hour12, period);
    if (hour24 == null) return;
    document.getElementById("histMomentTime").value = `${String(hour24).padStart(2, "0")}:00`;
    const hour12Label = String(hour12).padStart(2, "0");
    document.getElementById("momentSelectionPreview").textContent =
      `Selected local time: ${hour12Label}:00 ${period} · ${document.getElementById("histMomentTime").value}`;
  }

  function localDateIso(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function parseLocalDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
    if (!match) return null;
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return date.getFullYear() === Number(match[1]) &&
      date.getMonth() === Number(match[2]) - 1 &&
      date.getDate() === Number(match[3]) ? date : null;
  }

  function dispatchPickerValue(input, value) {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function positionPopover(popover, anchor, maxWidth) {
    const width = Math.min(maxWidth, Math.max(240, window.innerWidth - 24));
    const rect = anchor.getBoundingClientRect();
    popover.style.width = `${width}px`;
    popover.hidden = false;
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    const availableBelow = window.innerHeight - rect.bottom;
    const height = popover.offsetHeight;
    const top = availableBelow >= height + 12 || rect.top < height + 12
      ? Math.min(rect.bottom + 8, window.innerHeight - height - 12)
      : rect.top - height - 8;
    popover.style.left = `${left}px`;
    popover.style.top = `${Math.max(12, top)}px`;
    popover.classList.remove("is-closing");
    requestAnimationFrame(() => popover.classList.add("is-open"));
  }

  function closeDateTimePicker(returnFocus = false) {
    if (!dateTimePicker || !dateTimePopover) return;
    const previous = dateTimePicker;
    dateTimePicker = null;
    previous.input.setAttribute("aria-expanded", "false");
    previous.trigger.setAttribute("aria-expanded", "false");
    dateTimePopover.classList.remove("is-open");
    dateTimePopover.classList.add("is-closing");
    clearTimeout(dateTimeCloseTimer);
    dateTimeCloseTimer = setTimeout(() => {
      if (!dateTimePicker) {
        dateTimePopover.hidden = true;
        dateTimePopover.classList.remove("is-closing");
      }
    }, 170);
    if (returnFocus) previous.trigger.focus();
  }

  function renderDateTimePopover() {
    if (!dateTimePicker || !dateTimePopover) return;
    const { input, kind, viewDate } = dateTimePicker;
    if (kind === "time") {
      const currentValue = input.value;
      const hours = Array.from({ length: 24 }, (_, hour) => {
        const value = `${String(hour).padStart(2, "0")}:00`;
        const disabled = (input.min && value < input.min) || (input.max && value > input.max);
        return `<button type="button" class="time-picker-option${value === currentValue ? " is-selected" : ""}" role="option" aria-selected="${value === currentValue}" data-picker-action="select-time" data-time="${value}"${disabled ? " disabled" : ""}>${value}</button>`;
      }).join("");
      dateTimePopover.setAttribute("aria-label", "Choose a local hour");
      dateTimePopover.innerHTML = `
        <div class="picker-popover-heading">
          <div><span class="picker-eyebrow">PAST WEATHER</span><h3>Select local hour</h3></div>
          <button type="button" class="picker-icon-button" data-picker-action="close" aria-label="Close time picker">×</button>
        </div>
        <div class="time-picker-options" role="listbox" aria-label="Available local hours">${hours}</div>
        <div class="picker-popover-footer"><span>Choose an hour ending in :00</span><button type="button" class="picker-text-button" data-picker-action="close">Done</button></div>`;
      return;
    }

    const year = viewDate.getFullYear();
    const month = viewDate.getMonth();
    const firstOfMonth = new Date(year, month, 1);
    const minDate = input.min || "";
    const maxDate = input.max || "";
    const today = WeatherValidation.locationDate(Date.now(), state.timeZone);
    const selectedValue = input.value;
    const weekdayFormatter = new Intl.DateTimeFormat(undefined, { weekday: "short" });
    const weekdays = Array.from({ length: 7 }, (_, index) =>
      `<span role="columnheader">${esc(weekdayFormatter.format(new Date(2024, 0, 7 + index)))}</span>`
    ).join("");
    const startOffset = firstOfMonth.getDay();
    const dayCells = Array.from({ length: 42 }, (_, index) => {
      const date = new Date(year, month, index - startOffset + 1);
      const value = localDateIso(date);
      const outside = date.getMonth() !== month;
      const disabled = (minDate && value < minDate) || (maxDate && value > maxDate);
      const selected = value === selectedValue;
      const isToday = value === today;
      return `<div class="calendar-cell" role="gridcell" aria-selected="${selected}"><button type="button" class="calendar-day${outside ? " is-outside" : ""}${selected ? " is-selected" : ""}${isToday ? " is-today" : ""}" aria-label="${esc(new Intl.DateTimeFormat(undefined, { dateStyle: "full" }).format(date))}" aria-pressed="${selected}" data-picker-action="select-date" data-date="${value}" data-day-index="${index}"${selected || (!selected && !outside && date.getDate() === 1) ? ' data-focus="true"' : ""}${disabled ? " disabled" : ""}>${date.getDate()}</button></div>`;
    });
    const days = Array.from({ length: 6 }, (_, row) =>
      `<div class="calendar-week-row" role="row">${dayCells.slice(row * 7, row * 7 + 7).join("")}</div>`
    ).join("");
    const previousMonth = new Date(year, month - 1, 1);
    const nextMonth = new Date(year, month + 1, 1);
    const previousEnd = localDateIso(new Date(year, month, 0));
    const nextStart = localDateIso(nextMonth);
    const previousDisabled = Boolean(minDate && previousEnd < minDate);
    const nextDisabled = Boolean(maxDate && nextStart > maxDate);
    dateTimePopover.setAttribute("aria-label", "Choose a date");
    dateTimePopover.innerHTML = `
      <div class="calendar-picker-heading">
        <button type="button" class="picker-icon-button" data-picker-action="previous-month" aria-label="Previous month"${previousDisabled ? " disabled" : ""}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10 3-5 5 5 5"/></svg></button>
        <h3 aria-live="polite">${esc(new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(firstOfMonth))}</h3>
        <button type="button" class="picker-icon-button" data-picker-action="next-month" aria-label="Next month"${nextDisabled ? " disabled" : ""}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg></button>
      </div>
      <div class="calendar-weekdays" role="row">${weekdays}</div>
      <div class="calendar-days" role="grid" aria-label="${esc(new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(firstOfMonth))}">${days}</div>
      <div class="picker-popover-footer"><button type="button" class="picker-text-button" data-picker-action="clear">Clear date</button><button type="button" class="picker-text-button" data-picker-action="close">Done</button></div>`;
  }

  function openDateTimePicker(input, trigger) {
    if (dateTimePicker?.input === input) {
      closeDateTimePicker(false);
      return;
    }
    closeDateTimePicker(false);
    closeCustomSelect(false);
    if (!dateTimePopover) {
      dateTimePopover = document.createElement("div");
      dateTimePopover.id = "atmosiqDateTimePopover";
      dateTimePopover.className = "datetime-picker-popover";
      dateTimePopover.hidden = true;
      dateTimePopover.setAttribute("role", "dialog");
      dateTimePopover.setAttribute("aria-modal", "false");
      document.body.appendChild(dateTimePopover);
      dateTimePopover.addEventListener("click", event => {
        const button = event.target.closest("[data-picker-action]");
        if (!button || !dateTimePicker || button.disabled) return;
        const { input, kind, viewDate } = dateTimePicker;
        switch (button.dataset.pickerAction) {
          case "previous-month":
            dateTimePicker.viewDate = new Date(viewDate.getFullYear(), viewDate.getMonth() - 1, 1);
            renderDateTimePopover();
            positionPopover(dateTimePopover, dateTimePicker.trigger, 344);
            break;
          case "next-month":
            dateTimePicker.viewDate = new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 1);
            renderDateTimePopover();
            positionPopover(dateTimePopover, dateTimePicker.trigger, 344);
            break;
          case "select-date":
            if (kind === "date") {
              dispatchPickerValue(input, button.dataset.date);
              closeDateTimePicker(true);
            }
            break;
          case "select-time":
            if (kind === "time") {
              dispatchPickerValue(input, button.dataset.time);
              closeDateTimePicker(true);
            }
            break;
          case "clear":
            dispatchPickerValue(input, "");
            closeDateTimePicker(true);
            break;
          case "close":
            closeDateTimePicker(true);
            break;
        }
      });
      dateTimePopover.addEventListener("keydown", event => {
        if (event.key === "Escape") {
          event.preventDefault();
          closeDateTimePicker(true);
          return;
        }
        const keys = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
        const step = keys[event.key];
        if (step == null || dateTimePicker?.kind !== "date") return;
        const dayButton = event.target.closest("[data-day-index]");
        if (!dayButton) return;
        event.preventDefault();
        const buttons = Array.from(dateTimePopover.querySelectorAll("[data-day-index]:not(:disabled)"));
        const currentIndex = buttons.indexOf(dayButton);
        const nextButton = buttons.find(button => Number(button.dataset.dayIndex) === Number(dayButton.dataset.dayIndex) + step);
        if (nextButton) {
          nextButton.focus();
        } else if (currentIndex >= 0) {
          const direction = step < 0 ? -1 : 1;
          dateTimePicker.viewDate = new Date(
            dateTimePicker.viewDate.getFullYear(),
            dateTimePicker.viewDate.getMonth() + direction,
            1
          );
          renderDateTimePopover();
          const nextDays = Array.from(dateTimePopover.querySelectorAll("[data-day-index]:not(:disabled)"));
          (direction < 0 ? nextDays[nextDays.length - 1] : nextDays[0])?.focus();
          positionPopover(dateTimePopover, dateTimePicker.trigger, 344);
        }
      });
    }

    const kind = input.dataset.pickerInput;
    const valueDate = kind === "date" ? parseLocalDate(input.value) : null;
    const now = new Date();
    dateTimePicker = {
      input,
      trigger,
      kind,
      viewDate: valueDate || new Date(now.getFullYear(), now.getMonth(), 1)
    };
    input.setAttribute("aria-expanded", "true");
    trigger.setAttribute("aria-expanded", "true");
    renderDateTimePopover();
    clearTimeout(dateTimeCloseTimer);
    positionPopover(dateTimePopover, trigger, 344);
    requestAnimationFrame(() => {
      const focusTarget = kind === "time"
        ? dateTimePopover.querySelector(".time-picker-option.is-selected:not(:disabled)") ||
          dateTimePopover.querySelector(".time-picker-option:not(:disabled)")
        : dateTimePopover.querySelector('[data-focus="true"]:not(:disabled)') ||
          dateTimePopover.querySelector('[data-picker-action="select-date"]:not(:disabled)') ||
          dateTimePopover.querySelector("[data-picker-action]:not(:disabled)");
      focusTarget?.focus();
      if (kind === "time") {
        const selected = dateTimePopover.querySelector(".time-picker-option.is-selected");
        if (selected) {
          const options = dateTimePopover.querySelector(".time-picker-options");
          options.scrollTop = selected.offsetTop - options.offsetTop;
        }
      }
    });
  }

  function setupDateTimePickers() {
    const fields = [
      ["histStart", "date", "Choose start date"],
      ["histEnd", "date", "Choose end date"],
      ["histMomentDate", "date", "Choose a specific past date"]
    ];
    fields.forEach(([id, kind, label]) => {
      const input = document.getElementById(id);
      input.type = "text";
      input.readOnly = true;
      input.inputMode = "none";
      input.dataset.pickerInput = kind;
      input.setAttribute("aria-haspopup", "dialog");
      input.setAttribute("aria-controls", "atmosiqDateTimePopover");
      input.setAttribute("aria-expanded", "false");
      input.setAttribute("aria-label", label);

      const field = document.createElement("div");
      field.className = "datetime-picker-field";
      input.parentNode.insertBefore(field, input);
      field.appendChild(input);

      const trigger = document.createElement("button");
      trigger.type = "button";
      trigger.className = "datetime-picker-trigger";
      trigger.setAttribute("aria-label", label);
      trigger.setAttribute("aria-haspopup", "dialog");
      trigger.setAttribute("aria-controls", "atmosiqDateTimePopover");
      trigger.setAttribute("aria-expanded", "false");
      trigger.innerHTML = kind === "date"
        ? '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="5" width="14" height="12" rx="2"/><path d="M6 3v4M14 3v4M3 9h14"/></svg>'
        : '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M10 6v4l3 2"/></svg>';
      field.appendChild(trigger);
      input.addEventListener("click", () => openDateTimePicker(input, trigger));
      input.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openDateTimePicker(input, trigger);
        }
      });
      trigger.addEventListener("click", () => openDateTimePicker(input, trigger));
    });

  }

  function syncCustomSelect(record) {
    const option = record.select.selectedOptions[0];
    record.valueElement.textContent = option ? option.textContent : "";
    record.trigger.disabled = record.select.disabled;
    record.trigger.setAttribute("aria-expanded", String(customSelect === record));
  }

  function syncCustomSelects() {
    customSelectRecords.forEach(syncCustomSelect);
  }

  function positionCustomSelectPopover() {
    if (customSelect && customSelectPopover && !customSelectPopover.hidden) {
      positionPopover(customSelectPopover, customSelect.trigger, 320);
    }
  }

  function closeCustomSelect(returnFocus = false) {
    if (!customSelect || !customSelectPopover) return;
    const previous = customSelect;
    customSelect = null;
    syncCustomSelect(previous);
    customSelectPopover.classList.remove("is-open");
    customSelectPopover.classList.add("is-closing");
    setTimeout(() => {
      if (!customSelect) {
        customSelectPopover.hidden = true;
        customSelectPopover.classList.remove("is-closing");
      }
    }, 170);
    if (returnFocus) previous.trigger.focus();
  }

  function openCustomSelect(record) {
    closeDateTimePicker(false);
    if (customSelect === record) {
      closeCustomSelect(false);
      return;
    }
    closeCustomSelect(false);
    if (!customSelectPopover) {
      customSelectPopover = document.createElement("div");
      customSelectPopover.id = "atmosiqSelectPopover";
      customSelectPopover.className = "premium-select-popover";
      customSelectPopover.hidden = true;
      customSelectPopover.setAttribute("role", "listbox");
      document.body.appendChild(customSelectPopover);
      customSelectPopover.addEventListener("click", event => {
        const option = event.target.closest("[data-option-index]");
        if (!option || !customSelect || option.disabled) return;
        const { select } = customSelect;
        const selectedOption = select.options[Number(option.dataset.optionIndex)];
        if (!selectedOption) return;
        select.value = selectedOption.value;
        select.dispatchEvent(new Event("input", { bubbles: true }));
        select.dispatchEvent(new Event("change", { bubbles: true }));
        syncCustomSelect(customSelect);
        closeCustomSelect(true);
      });
      customSelectPopover.addEventListener("keydown", event => {
        const options = Array.from(customSelectPopover.querySelectorAll("[data-option-index]:not(:disabled)"));
        const index = options.indexOf(event.target);
        let next = index;
        if (event.key === "ArrowDown") next = Math.min(options.length - 1, index + 1);
        else if (event.key === "ArrowUp") next = Math.max(0, index - 1);
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = options.length - 1;
        else if (event.key === "Escape") {
          event.preventDefault();
          closeCustomSelect(true);
          return;
        } else if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.target.click();
          return;
        } else {
          return;
        }
        event.preventDefault();
        options[next]?.focus();
      });
    }

    customSelect = record;
    const selectedIndex = record.select.selectedIndex;
    customSelectPopover.setAttribute("aria-label", record.labelText);
    customSelectPopover.innerHTML = Array.from(record.select.options, (option, index) =>
      `<button type="button" class="premium-select-option${index === selectedIndex ? " is-selected" : ""}" role="option" aria-selected="${index === selectedIndex}" data-option-index="${index}"${option.disabled ? " disabled" : ""} tabindex="${index === selectedIndex ? "0" : "-1"}">${esc(option.textContent)}</button>`
    ).join("");
    syncCustomSelect(record);
    positionPopover(customSelectPopover, record.trigger, 320);
    customSelectPopover.querySelector('[aria-selected="true"]:not(:disabled)')?.focus();
  }

  function setupPremiumSelects() {
    document.querySelectorAll("select").forEach(select => {
      const wrapper = document.createElement("div");
      wrapper.className = "premium-select";
      select.parentNode.insertBefore(wrapper, select);
      wrapper.appendChild(select);
      select.classList.add("premium-select-native");
      select.tabIndex = -1;
      select.setAttribute("aria-hidden", "true");

      const trigger = document.createElement("button");
      trigger.type = "button";
      trigger.className = "premium-select-trigger";
      trigger.id = `${select.id}PickerButton`;
      trigger.setAttribute("aria-haspopup", "listbox");
      trigger.setAttribute("aria-controls", "atmosiqSelectPopover");
      const label = Array.from(document.querySelectorAll("label[for]"))
        .find(item => item.htmlFor === select.id);
      const labelText = label?.textContent.trim() || select.getAttribute("aria-label") || "Choose an option";
      if (label) {
        if (!label.id) label.id = `${select.id}Label`;
        label.htmlFor = trigger.id;
        trigger.setAttribute("aria-labelledby", label.id);
      } else {
        trigger.setAttribute("aria-label", labelText);
      }
      trigger.innerHTML = '<span class="premium-select-value"></span><svg viewBox="0 0 12 8" aria-hidden="true"><path d="m1 1 5 5 5-5"/></svg>';
      wrapper.appendChild(trigger);

      const record = { select, trigger, valueElement: trigger.querySelector(".premium-select-value"), labelText };
      customSelectRecords.set(select.id, record);
      syncCustomSelect(record);
      trigger.addEventListener("click", () => openCustomSelect(record));
      select.addEventListener("change", () => syncCustomSelect(record));
    });

    document.addEventListener("pointerdown", event => {
      if (dateTimePicker &&
          !dateTimePicker.input.parentElement.contains(event.target) &&
          !dateTimePopover.contains(event.target)) {
        closeDateTimePicker(false);
      }
      if (customSelect &&
          !customSelect.trigger.parentElement.contains(event.target) &&
          !customSelectPopover.contains(event.target)) {
        closeCustomSelect(false);
      }
    });
    window.addEventListener("resize", positionCustomSelectPopover);
    window.addEventListener("resize", () => {
      if (dateTimePicker) positionPopover(dateTimePopover, dateTimePicker.trigger, 344);
    });
    document.addEventListener("scroll", positionCustomSelectPopover, true);
    document.addEventListener("scroll", () => {
      if (dateTimePicker) positionPopover(dateTimePopover, dateTimePicker.trigger, 344);
    }, true);
  }

  function refreshHistoryValidation(showErrors = true) {
    const now = Date.now();
    syncMomentTimeControl();
    syncHistoryBounds(now);
    updateMomentTimeBounds(now);

    const range = WeatherValidation.validateRange(
      document.getElementById("histStart").value,
      document.getElementById("histEnd").value,
      document.getElementById("histType").value,
      now,
      state.timeZone,
      ARCHIVE_LAG_DAYS
    );

    const momentDate = document.getElementById("histMomentDate").value;
    const momentTime = document.getElementById("histMomentTime").value;
    const moment = WeatherValidation.validateMoment(momentDate, momentTime, now, state.timeZone, ARCHIVE_LAG_DAYS);
    const parsedMomentDate = WeatherValidation.parseDate(momentDate);
    const rangeMomentDateError = WeatherValidation.dateError(momentDate, MAX_DATE);
    const momentDateError = !parsedMomentDate.valid
      ? (momentDate ? parsedMomentDate.error : "Choose a date.")
      : (!moment.valid && moment.error === rangeMomentDateError ? moment.error : "");
    const momentTimeError = momentDateError ? "" : moment.error;

    if (showErrors) {
      setFieldError("histStart", "histStartError", range.errors.start);
      setFieldError("histEnd", "histEndError", range.errors.end);
      setFieldError("histMomentDate", "histMomentDateError", momentDateError);
      setFieldError("histMomentHour", "histMomentTimeError", momentTimeError);
    }

    // Independent button enabling! Fixing the bug where invalid moment disabled range button & vice versa.
    document.getElementById("analyzePastButton").disabled = !range.valid || !state.forecast;
    document.getElementById("analyzeHourButton").disabled = !moment.valid || !state.forecast;
    document.getElementById("exportHistoryBtn").disabled = !state.lastHistoryResponse;
    document.getElementById("generateHistoryReportBtn").disabled = !range.valid || !state.forecast || state.historyReportBusy;
    const historyPrintDisabled =
      !state.lastHistoryResponse || document.getElementById("historyReportSection").hidden || state.historyReportBusy;
    document.getElementById("printHistoryReportBtn").disabled = historyPrintDisabled;
    document.getElementById("saveHistoryPdfBtn").disabled = historyPrintDisabled;
    return { rangeValid: range.valid, momentValid: moment.valid };
  }

  function clearHistoryResults() {
    state.historyRequest++;
    state.lastHistoryRange = null;
    state.historyRetrievedAt = null;
    const message = document.getElementById("historyMessage");
    message.textContent = "";
    message.classList.remove("is-error", "is-success");
    document.getElementById("exportHistoryBtn").disabled = true;
    document.getElementById("generateHistoryReportBtn").disabled = true;
    document.getElementById("printHistoryReportBtn").disabled = true;
    document.getElementById("saveHistoryPdfBtn").disabled = true;
    const sumEl = document.getElementById("historySummaryMetrics");
    sumEl.hidden = true;
    sumEl.innerHTML = "";
    const coverageStatus = document.getElementById("historyCoverageStatus");
    if (coverageStatus) coverageStatus.textContent = "";
    const tablesEl = document.getElementById("historyComparisonTables");
    if (tablesEl) {
      tablesEl.hidden = true;
      tablesEl.innerHTML = "";
    }
    const histReportSec = document.getElementById("historyReportSection");
    if (histReportSec) histReportSec.hidden = true;
    const histReportContent = document.getElementById("historyReportContent");
    if (histReportContent) histReportContent.replaceChildren();
    const reportStatus = document.getElementById("historyReportStatus");
    reportStatus.textContent = "";
    reportStatus.removeAttribute("aria-busy");
    reportStatus.classList.remove("is-error", "is-success");
    destroyChart("history");
    destroyChart("historyEnv");
    setChartFallback("historyChart", "No historical report loaded. Choose a date range and analyze it.");
    setChartFallback("historyEnvChart", "No historical wind & humidity trend loaded.");
    state.lastHistoryResponse = null;
  }

  function clearTrendResults() {
    state.trendRequest++;
    state.lastTrendData = null;
    state.trendRetrievedAt = null;
    const message = document.getElementById("trendMessage");
    message.textContent = "";
    message.classList.remove("is-error", "is-success");
    destroyChart("trend");
    setChartFallback("trendChart", "No climate trend loaded. Choose a year range and run the analysis.");
  }

  function clearMomentResult() {
    state.momentRequest++;
    document.getElementById("historyMoment").textContent = "Select a location, date, and hour to inspect a past weather moment.";
  }

  function onHistoryInputChange(e) {
    syncMomentTimeControl();
    updateMomentTimeBounds();
    const result = refreshHistoryValidation(true);
    const inputId = e && e.target ? e.target.id : "";
    const momentInputIds = ["histMomentDate", "histMomentHour", "histMomentTime", "momentPeriodAM", "momentPeriodPM"];
    const isRangeInput = ["histStart", "histEnd", "histType"].includes(inputId);
    const isMomentInput = momentInputIds.includes(inputId);
    if (isRangeInput) {
      clearHistoryResults();
      refreshHistoryValidation(false);
    }
    if (isMomentInput) {
      clearMomentResult();
      if (result.momentValid && state.lat != null && state.forecast) {
        clearTimeout(onHistoryInputChange.momentTimer);
        onHistoryInputChange.momentTimer = setTimeout(() => analyzeHistoricalMoment(), 300);
      }
    }
  }

  async function loadHistory() {
    const validation = refreshHistoryValidation(true);
    if (!validation.rangeValid) return false;
    if (state.lat == null || !state.forecast) {
      document.getElementById("historyMessage").textContent = "Select a location first.";
      return false;
    }

    const reqId = ++state.historyRequest;
    const btn = document.getElementById("analyzePastButton");
    const start = document.getElementById("histStart").value;
    const end = document.getElementById("histEnd").value;
    const type = document.getElementById("histType").value;
    const vars = type === "hourly"
      ? "temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_gusts_10m,wind_direction_10m,pressure_msl,weather_code"
      : "temperature_2m_mean,temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,relative_humidity_2m_mean,pressure_msl_mean";

    const msg = document.getElementById("historyMessage");
    msg.textContent = "Loading ERA5 historical reanalysis...";
    msg.classList.remove("is-error", "is-success");
    btn.disabled = true;

    try {
      const params = new URLSearchParams({
        latitude: state.lat,
        longitude: state.lon,
        start_date: start,
        end_date: end,
        timezone: state.forecast.timezone || "auto",
        models: "era5",
        timeformat: "unixtime",
        ...WEATHER_API_UNITS
      });
      params.set(type === "hourly" ? "hourly" : "daily", vars);
      const url = `https://archive-api.open-meteo.com/v1/archive?${params}`;
      const j = await requestJson(url, {
        signal: state.locationController?.signal
      });
      if (reqId !== state.historyRequest) return false;
      if (!j || typeof j !== "object") {
        responseCache.delete(url);
        throw new Error("The historical service returned an invalid response.");
      }
      const series = type === "hourly" ? j.hourly : j.daily;
      if (!Array.isArray(series?.time) || !series.time.length) {
        responseCache.delete(url);
        throw new Error("The historical service returned no timestamped observations.");
      }
      for (let i = 1; i < series.time.length; i++) {
        if (Number(series.time[i]) <= Number(series.time[i - 1])) {
          responseCache.delete(url);
          throw new Error("The historical service returned duplicate or non-monotonic timestamps.");
        }
      }
      const requestedKeys = vars.split(",");
      for (const key of requestedKeys) {
        if (Array.isArray(series[key]) && series[key].length !== series.time.length) {
          responseCache.delete(url);
          throw new Error(`The historical service returned an incomplete ${key} series.`);
        }
      }
      try {
        validateProviderLocation(j, state.lat, state.lon);
        const units = j[type === "hourly" ? "hourly_units" : "daily_units"] || {};
        const requiredUnits = type === "hourly"
          ? { temperature_2m: "°C", relative_humidity_2m: "%", precipitation: "mm", wind_speed_10m: "km/h", wind_gusts_10m: "km/h", pressure_msl: "hPa" }
          : { temperature_2m_mean: "°C", precipitation_sum: "mm", wind_speed_10m_max: "km/h", wind_gusts_10m_max: "km/h", relative_humidity_2m_mean: "%", pressure_msl_mean: "hPa" };
        const presentRequiredUnits = Object.fromEntries(
          Object.entries(requiredUnits).filter(([key]) => Object.prototype.hasOwnProperty.call(units, key))
        );
        validateUnits(units, presentRequiredUnits, "Historical archive");
        validateNumericRanges(series, type === "hourly"
          ? { temperature_2m: [-100, 70], relative_humidity_2m: [0, 100], precipitation: [0, 500], wind_speed_10m: [0, 400], wind_gusts_10m: [0, 500], wind_direction_10m: [0, 360], pressure_msl: [800, 1100] }
          : { temperature_2m_mean: [-100, 70], temperature_2m_min: [-100, 70], temperature_2m_max: [-100, 70], precipitation_sum: [0, 5000], wind_speed_10m_max: [0, 400], wind_gusts_10m_max: [0, 500], wind_direction_10m_dominant: [0, 360], relative_humidity_2m_mean: [0, 100], pressure_msl_mean: [800, 1100] },
        "Historical archive");
        if (type === "daily") {
          for (let i = 0; i < series.time.length; i++) {
            const mn = series.temperature_2m_min[i];
            const mx = series.temperature_2m_max[i];
            if (mn != null && mx != null && Number(mn) > Number(mx)) {
              throw new Error("Historical archive returned a daily minimum above its maximum.");
            }
          }
        }
      } catch (error) {
        responseCache.delete(url);
        throw error;
      }

      state.lastHistoryResponse = j;
      state.lastHistoryType = type;
      state.lastHistoryRange = { start, end };
      state.historyRetrievedAt = responseRetrievedAt(url);
      renderHistory(j, type);
      document.getElementById("exportHistoryBtn").disabled = false;
      document.getElementById("generateHistoryReportBtn").disabled = false;
      document.getElementById("printHistoryReportBtn").disabled = true;
      document.getElementById("saveHistoryPdfBtn").disabled = true;
      msg.textContent = `Historical ${type === "hourly" ? "hourly" : "daily"} reanalysis loaded for ${start} → ${end}.`;
      msg.classList.add("is-success");
      return true;
    } catch (e) {
      if (reqId === state.historyRequest) {
        const nearArchiveBoundary = end >= addDays(MAX_DATE, -2);
        const unavailableNearBoundary = /incomplete|unavailable|invalid response/i.test(e.message || "");
        msg.textContent = nearArchiveBoundary && unavailableNearBoundary
          ? `The ERA5 archive may not have published complete records through ${end} yet. The available-date boundary is ${MAX_DATE}; try an earlier end date or retry later. ${e.message || ""}`
          : apiStateMessage(e, "No historical records could be loaded.", "Unable to load historical weather.");
        msg.classList.add("is-error");
      }
      return false;
    } finally {
      refreshHistoryValidation(false);
    }
  }

  function renderHistory(j, type) {
    const obj = type === "hourly" ? j.hourly : j.daily;
    if (!obj?.time?.length) return;

    const timeZone = j.timezone || state.timeZone;
    const labels = obj.time.map(value => formatHistoryTimestamp(value, type, timeZone));
    const rawTemps = type === "hourly" ? obj.temperature_2m : obj.temperature_2m_mean;
    const rawRain = type === "hourly" ? obj.precipitation : obj.precipitation_sum;
    const rawWind = type === "hourly" ? obj.wind_speed_10m : obj.wind_speed_10m_max;
    const rawHum = type === "hourly" ? obj.relative_humidity_2m : obj.relative_humidity_2m_mean;
    const temps = rawTemps.map(convTemp);
    const rain = rawRain.map(convRain);
    const winds = (rawWind || []).map(convWind);
    const hums = (rawHum || []).map(v => (v == null || !Number.isFinite(Number(v)) ? null : Number(v)));

    const tUnit = tempUnitLabel();
    const rUnit = rainUnitLabel();
    const wUnit = windUnitLabel();
    const rDec = state.prefs.pressureUnit === "imperial" ? 2 : 1;

    const range = state.lastHistoryRange || {
      start: formatLocationDate(obj.time[0], timeZone),
      end: formatLocationDate(obj.time[obj.time.length - 1], timeZone)
    };
    const stats = WeatherReport.analyzeHistoricalRange(j, type, range, state.prefs, timeZone);

    const sumEl = document.getElementById("historySummaryMetrics");
    sumEl.hidden = false;
    sumEl.innerHTML = `
      <div class="history-kpi-box"><small>Period Mean Temp</small><strong>${stats.meanTempC == null ? "Data unavailable" : `${fmt(convTemp(stats.meanTempC))} ${tUnit}`}</strong></div>
      <div class="history-kpi-box"><small>Period Min / Max</small><strong>${stats.minTempC == null || stats.maxTempC == null ? "Data unavailable" : `${fmt(convTemp(stats.minTempC))} / ${fmt(convTemp(stats.maxTempC))} ${tUnit}`}</strong></div>
      <div class="history-kpi-box"><small>Total Precipitation</small><strong>${stats.totalRainMm == null ? "Data unavailable" : `${fmt(convRain(stats.totalRainMm), rDec)} ${rUnit}`}</strong></div>
      <div class="history-kpi-box"><small>Mean / Max Wind</small><strong>${stats.meanWindKmh == null ? "Data unavailable" : `${fmt(convWind(stats.meanWindKmh))} / ${fmt(convWind(stats.maxWindKmh))} ${wUnit}`}</strong></div>
      <div class="history-kpi-box"><small>Mean Humidity</small><strong>${stats.meanHumPct == null ? "Data unavailable" : `${fmt(stats.meanHumPct, 0)} %`}</strong></div>
      <div class="history-kpi-box"><small>Valid Temp Coverage</small><strong>${stats.validTempCount} / ${stats.totalRecords} ${type === "hourly" ? "hours" : "days"}</strong></div>
    `;

    const coverageStatus = document.getElementById("historyCoverageStatus");
    if (coverageStatus) {
      const tempCoverage = stats.coverage?.temperature;
      const unavailable = stats.unavailableVariables?.length
        ? stats.unavailableVariables.join(", ")
        : "None";
      const retrievedAt = Number.isFinite(Number(state.historyRetrievedAt))
        ? new Intl.DateTimeFormat(undefined, {
            dateStyle: "medium",
            timeStyle: "short"
          }).format(new Date(Number(state.historyRetrievedAt)))
        : "timestamp unavailable";
      coverageStatus.textContent =
        `ERA5 archive period retrieved: ${range.start} to ${range.end} (${timeZone}); dashboard retrieval: ${retrievedAt}. ` +
        `Temperature coverage: ${tempCoverage ? `${tempCoverage.valid}/${tempCoverage.total} observations (${fmt(tempCoverage.percent, 1)}%)` : "unavailable"}; ` +
        `missing observations: ${tempCoverage?.missing ?? 0}. ` +
        `Unavailable variables: ${esc(unavailable)}. ERA5 reanalysis can be published with approximately a 5-day delay.`;
    }

    const tablesEl = document.getElementById("historyComparisonTables");
    if (tablesEl) {
      const renderTbl = (headers, rows) => rows.length
        ? `<div class="report-table-wrap" tabindex="0" role="region" aria-label="Scrollable historical comparison table"><table class="report-table"><thead><tr>${headers.map(h => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
        : `<p class="report-unavailable">Data unavailable</p>`;
      tablesEl.hidden = false;
      const parseHistoryDate = value => new Date(`${value}T12:00:00Z`);
      const historyRangeDays = Math.max(
        1,
        Math.floor((parseHistoryDate(range.end) - parseHistoryDate(range.start)) / 86400000) + 1
      );
      const historyRangeMonths = new Set(
        [range.start.slice(0, 7), range.end.slice(0, 7)]
      ).size;
      const monthlyHeading = historyRangeDays < 28
        ? `Partial-Period Monthly Records (${historyRangeDays} selected dates)`
        : historyRangeMonths === 1
          ? "Monthly Records for Selected Period"
          : "Monthly Records in Selected Period";
      tablesEl.innerHTML = `
        <div>
          <h4>${esc(monthlyHeading)} (${esc(range.start)} → ${esc(range.end)})</h4>
          ${renderTbl(["Month", `Mean Temp (${tUnit})`, `Min / Max (${tUnit})`, `Total Precip (${rUnit})`, `Mean / Max Wind (${wUnit})`, "Mean Humidity", "Mean Wind Direction", `Mean Pressure (${pressureUnitLabel()})`], stats.monthlyRows)}
        </div>
        <div>
          <h4>Daily Comparison${stats.dailyRows.length > 31 ? " (first 31 days shown; export CSV for full series)" : ""}</h4>
          ${renderTbl(["Local Date", `Mean Temp (${tUnit})`, `Min / Max (${tUnit})`, `Precip (${rUnit})`, `Max Wind / Gust (${wUnit})`, "Mean Humidity", "Mean Wind Direction", `Mean Pressure (${pressureUnitLabel()})`], stats.dailyRows.slice(0, 31))}
        </div>`;
    }

    if (!chartsAvailable()) {
      setChartFallback("historyChart", "Historical summary metrics are available, but Chart.js did not load.");
      setChartFallback("historyEnvChart", "Historical wind & humidity metrics are available, but Chart.js did not load.");
    } else {
      clearChartFallback("historyChart");
      clearChartFallback("historyEnvChart");
      const base = chartBase();
      const mutedColor = base.scales.y.ticks.color;
      destroyChart("history");
      state.charts.history = new Chart(document.getElementById("historyChart"), {
        type: "line",
        data: {
          labels,
          datasets: [
            {
              label: `Temperature (${tUnit})`,
              data: temps,
              borderColor: "#38bdf8",
              backgroundColor: "rgba(56, 189, 248, 0.12)",
              fill: true,
              tension: 0.2,
              pointRadius: 0,
              yAxisID: "y"
            },
            {
              label: `Precipitation (${rUnit})`,
              data: rain,
              type: "bar",
              backgroundColor: "rgba(34, 211, 238, 0.45)",
              yAxisID: "y1"
            }
          ]
        },
        options: {
          ...base,
          scales: {
            ...base.scales,
            x: { ...base.scales.x, ticks: { ...base.scales.x.ticks, maxTicksLimit: window.matchMedia("(max-width: 560px)").matches ? 4 : 7 } },
            y: { ...base.scales.y, title: { display: true, text: tUnit, color: mutedColor } },
            y1: { position: "right", beginAtZero: true, ticks: { color: mutedColor, font: { size: 10 } }, grid: { drawOnChartArea: false }, title: { display: true, text: rUnit, color: mutedColor } }
          }
        }
      });

      destroyChart("historyEnv");
      state.charts.historyEnv = new Chart(document.getElementById("historyEnvChart"), {
        type: "line",
        data: {
          labels,
          datasets: [
            {
              label: `Wind Speed (${wUnit})`,
              data: winds,
              borderColor: "#22d3ee",
              backgroundColor: "rgba(34, 211, 238, 0.12)",
              fill: true,
              tension: 0.2,
              pointRadius: 0,
              yAxisID: "y"
            },
            {
              label: "Relative Humidity (%)",
              data: hums,
              borderColor: "#818cf8",
              tension: 0.2,
              pointRadius: 0,
              yAxisID: "y1"
            }
          ]
        },
        options: {
          ...base,
          scales: {
            ...base.scales,
            y: { ...base.scales.y, beginAtZero: true, title: { display: true, text: wUnit, color: mutedColor } },
            y1: { position: "right", min: 0, max: 100, ticks: { color: mutedColor, font: { size: 10 } }, grid: { drawOnChartArea: false }, title: { display: true, text: "%", color: mutedColor } }
          }
        }
      });
    }
  }

  async function analyzeHistoricalMoment() {
    const validation = refreshHistoryValidation(true);
    if (!validation.momentValid) return;

    const output = document.getElementById("historyMoment");
    if (state.lat == null || !state.forecast) {
      output.textContent = "Search and select a location first.";
      return;
    }

    const date = document.getElementById("histMomentDate").value;
    const time = document.getElementById("histMomentTime").value;
    const hour12 = Number(document.getElementById("histMomentHour").value);
    const period = selectedMomentPeriod();
    const hour24 = WeatherValidation.hour12To24(hour12, period);
    if (hour24 == null || `${String(hour24).padStart(2, "0")}:00` !== time) {
      output.textContent = "Choose a valid hour and AM/PM period.";
      return;
    }
    const today = locationDate();
    const target = `${date}T${time}`;
    const requestId = ++state.momentRequest;
    console.debug("[PastHour] selection", {
      date,
      hour12,
      period,
      hour24,
      timezone: state.forecast.timezone || state.timeZone,
      requestTimestamp: target
    });
    output.textContent = "Loading the selected historical hour...";

    try {
      const variables = "temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,wind_speed_10m,pressure_msl,cloud_cover,weather_code";
      const dateAge = dayNumber(date) - dayNumber(today);
      let historical, source;

      if (dateAge >= -92) {
        const params = new URLSearchParams({
          latitude: state.lat,
          longitude: state.lon,
          past_days: "92",
          forecast_days: "1",
          hourly: variables,
          timezone: state.forecast.timezone || "auto",
          timeformat: "unixtime",
          ...WEATHER_API_UNITS
        });
        const url = `https://api.open-meteo.com/v1/forecast?${params}`;
        const data = await requestJson(url, {
          signal: state.locationController?.signal
        });
        historical = data;
        source = "Open-Meteo recent model data (not station observations)";
      } else {
        const params = new URLSearchParams({
          latitude: state.lat,
          longitude: state.lon,
          start_date: date,
          end_date: date,
          hourly: variables,
          timezone: state.forecast.timezone || "auto",
          models: "era5",
          timeformat: "unixtime",
          ...WEATHER_API_UNITS
        });
        const url = `https://archive-api.open-meteo.com/v1/archive?${params}`;
        const data = await requestJson(url, {
          signal: state.locationController?.signal
        });
        historical = data;
        source = "ERA5 historical reanalysis (model-derived, not station observations)";
      }
      if (requestId !== state.momentRequest) return;
      if (!historical || typeof historical !== "object") {
        throw new Error("The historical service returned an invalid response.");
      }

      const h = historical.hourly;
      if (!hasAlignedSeries(h, [
        "temperature_2m", "relative_humidity_2m", "apparent_temperature",
        "precipitation", "wind_speed_10m", "pressure_msl", "cloud_cover", "weather_code"
      ])) {
        throw new Error("The historical service returned an incomplete hourly record.");
      }
      validateProviderLocation(historical, state.lat, state.lon);
      validateUnits(historical.hourly_units, {
        temperature_2m: "°C", relative_humidity_2m: "%",
        apparent_temperature: "°C", precipitation: "mm",
        wind_speed_10m: "km/h", pressure_msl: "hPa", cloud_cover: "%"
      }, "Historical hourly data");
      const historicalTimeZone = historical.timezone || state.timeZone;
      const matchingIndexes = [];
      h.time.forEach((value, index) => {
        if (locationDateTimeKey(value, historicalTimeZone) === target) matchingIndexes.push(index);
      });
      const index = matchingIndexes[0];
      if (index == null) throw new Error("No record exists for that selected local hour.");
      console.debug("[PastHour] response", {
        requestTimestamp: target,
        responseTimestamp: locationDateTimeKey(h.time[index], historicalTimeZone),
        temperature: h.temperature_2m?.[index],
        humidity: h.relative_humidity_2m?.[index],
        precipitation: h.precipitation?.[index],
        requestStatus: "completed"
      });

      const tUnit = tempUnitLabel();
      const rUnit = rainUnitLabel();
      const wUnit = windUnitLabel();
      const pUnit = pressureUnitLabel();
      const [description, icon] = codeInfo(h.weather_code?.[index]);
      const daylightNote = matchingIndexes.length > 1
        ? " This local hour occurs twice during a daylight-saving transition; the earlier occurrence is shown."
        : "";

      output.innerHTML = `<b>${icon} ${esc(state.name)} · ${date} ${time}</b>${esc(daylightNote)}<br>
        <span>${esc(description)} · ${source}</span><br><br>
        🌡️ Temperature: <b>${fmt(convTemp(h.temperature_2m?.[index]))} ${tUnit}</b> ·
        Feels like: <b>${fmt(convTemp(h.apparent_temperature?.[index]))} ${tUnit}</b><br>
        💧 Humidity: <b>${fmt(h.relative_humidity_2m?.[index], 0)} %</b> ·
        🌧️ Precipitation: <b>${fmt(convRain(h.precipitation?.[index]), state.prefs.pressureUnit === "imperial" ? 2 : 1)} ${rUnit}</b><br>
        💨 Wind: <b>${fmt(convWind(h.wind_speed_10m?.[index]))} ${wUnit}</b> ·
        📊 Pressure: <b>${fmt(convPressure(h.pressure_msl?.[index]), state.prefs.pressureUnit === "imperial" ? 2 : 0)} ${pUnit}</b> ·
        ☁️ Clouds: <b>${fmt(h.cloud_cover?.[index], 0)} %</b>`;
    } catch (error) {
      if (requestId === state.momentRequest) {
        console.debug("[PastHour] response", {
          requestTimestamp: target,
          requestStatus: "failed",
          error: error.message || String(error)
        });
        output.textContent = error.message || "Unable to load this historical hour.";
      }
    }
  }

  /* -------------------- Long-Term Climate Trend -------------------- */
  async function loadTrend() {
    if (state.lat == null) {
      document.getElementById("trendMessage").textContent = "Select a location first.";
      return;
    }

    const a = Number(document.getElementById("trendStart").value);
    const b = Number(document.getElementById("trendEnd").value);
    const metric = document.getElementById("trendMetric").value;
    const lastCompleteYear = latestCompleteYear();
    const msgEl = document.getElementById("trendMessage");

    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1940 || b < a || b > lastCompleteYear) {
      msgEl.textContent = `Choose a valid year range from 1940 through ${lastCompleteYear}.`;
      msgEl.classList.add("is-error");
      return;
    }

    const reqId = ++state.trendRequest;
    const btn = document.getElementById("runTrendBtn");
    setButtonLoading(btn, true, "Running trend...");
    msgEl.classList.remove("is-error");
    msgEl.textContent = `Loading multi-year ERA5 archive (${a}–${b}) and computing annual aggregates...`;

    const params = new URLSearchParams({
      latitude: state.lat,
      longitude: state.lon,
      start_date: `${a}-01-01`,
      end_date: `${b}-12-31`,
      daily: "temperature_2m_mean,temperature_2m_max,temperature_2m_min,precipitation_sum",
      timezone: "auto",
      models: "era5",
      timeformat: "unixtime",
      ...WEATHER_API_UNITS
    });
    const url = `https://archive-api.open-meteo.com/v1/archive?${params}`;
    try {
      const j = await requestJson(url, {
        signal: state.locationController?.signal
      });
      if (reqId !== state.trendRequest) return;

      const d = j.daily;
      if (!hasAlignedSeries(d, ["temperature_2m_mean", "temperature_2m_max", "temperature_2m_min", "precipitation_sum"])) {
        responseCache.delete(url);
        throw new Error("The archive returned incomplete daily data for this range.");
      }
      try {
        validateProviderLocation(j, state.lat, state.lon);
        validateUnits(j.daily_units, {
          temperature_2m_mean: "°C", temperature_2m_max: "°C", temperature_2m_min: "°C", precipitation_sum: "mm"
        }, "Climate archive");
        validateNumericRanges(d, {
          temperature_2m_mean: [-100, 70], temperature_2m_max: [-100, 70], temperature_2m_min: [-100, 70], precipitation_sum: [0, 5000]
        }, "Climate archive");
      } catch (error) {
        responseCache.delete(url);
        throw error;
      }
      const years = {};
      for (let i = 0; i < d.time.length; i++) {
        const y = formatLocationDate(d.time[i], j.timezone || state.timeZone).slice(0, 4);
        (years[y] ??= []).push({
          temperatureMean: d.temperature_2m_mean[i],
          temperatureMax: d.temperature_2m_max[i],
          temperatureMin: d.temperature_2m_min[i],
          precipitation: d.precipitation_sum[i]
        });
      }

      const labels = Array.from({ length: b - a + 1 }, (_, index) => String(a + index));
      const yearCoverage = {};
      const rawValues = labels.map(y => {
        const values = years[y] || [];
        const year = Number(y);
        const expectedDays = new Date(Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000;
        const key = metric === "temp_mean" ? "temperatureMean"
          : metric === "temp_max" ? "temperatureMax"
            : metric === "temp_min" ? "temperatureMin"
              : "precipitation";
        const arr = values.map(record => record[key]);
        const validCount = arr.filter(value => Number.isFinite(value)).length;
        yearCoverage[y] = {
          returnedCount: arr.length,
          validCount,
          expectedDays,
          complete: arr.length === expectedDays && validCount === expectedDays
        };
        if (!yearCoverage[y].complete) return null;
        return metric.startsWith("temp")
          ? arr.reduce((s, x) => s + x, 0) / expectedDays
          : arr.reduce((s, x) => s + x, 0);
      });

      if (!rawValues.some(Number.isFinite)) throw new Error("No usable annual values returned.");

      state.lastTrendData = { labels, rawValues, yearCoverage, metric, startYear: a, endYear: b };
      state.trendRetrievedAt = responseRetrievedAt(url);
      renderTrendChart();
    } catch (e) {
      if (reqId === state.trendRequest) {
        msgEl.textContent = apiStateMessage(e, "No climate-trend records could be computed.", "Unable to compute climate trend.");
        msgEl.classList.add("is-error");
      }
    } finally {
      setButtonLoading(btn, false);
      const startYear = Number(document.getElementById("trendStart").value);
      const endYear = Number(document.getElementById("trendEnd").value);
      btn.disabled = state.lat == null ||
        !Number.isInteger(startYear) ||
        !Number.isInteger(endYear) ||
        startYear < 1940 ||
        endYear < startYear ||
        endYear > latestCompleteYear();
    }
  }

  function renderTrendChart() {
    if (!state.lastTrendData) return;
    const { labels, rawValues, yearCoverage = {}, metric } = state.lastTrendData;
    const isTemperature = metric.startsWith("temp");
    const values = rawValues.map(v => (v == null ? null : isTemperature ? convTemp(v) : convRain(v)));
    const unit = isTemperature ? tempUnitLabel() : rainUnitLabel();
    const metricLabel = metric === "temp_mean" ? "Annual Mean Temperature"
      : metric === "temp_max" ? "Annual Maximum Temperature"
        : metric === "temp_min" ? "Annual Minimum Temperature"
          : "Annual Total Precipitation";
    const chartTitle = `${metricLabel} (${unit})`;
    if (!chartsAvailable()) {
      setChartFallback("trendChart", "Climate data is available, but Chart.js did not load.");
    } else {
      clearChartFallback("trendChart");
      const base = chartBase();
      const mutedColor = base.scales.y.ticks.color;

      destroyChart("trend");
      state.charts.trend = new Chart(document.getElementById("trendChart"), {
        type: "line",
        data: {
          labels,
          datasets: [
            {
              label: chartTitle,
              data: values,
              borderColor: "#34d399",
              backgroundColor: "rgba(52, 211, 153, 0.14)",
              fill: true,
              tension: 0.25,
              pointRadius: 3
            }
          ]
        },
        options: {
          ...base,
          scales: { ...base.scales, y: { ...base.scales.y, title: { display: true, text: unit, color: mutedColor } } }
        }
      });
    }

    const validPairs = labels.map((yr, idx) => ({ yr, val: values[idx] })).filter(p => Number.isFinite(p.val));
    const omittedYears = labels.length - validPairs.length;
    const incompleteYears = labels.filter(year => yearCoverage[year] && !yearCoverage[year].complete);
    const coverageText = incompleteYears.length
      ? ` Incomplete/unavailable years: ${incompleteYears.map(year => {
          const coverage = yearCoverage[year];
          return `${year} (${coverage.validCount}/${coverage.expectedDays} valid days)`;
        }).join(", ")}. These years are not included in the trend summary.`
      : ` Actual analyzed period: ${validPairs[0]?.yr || labels[0]}–${validPairs[validPairs.length - 1]?.yr || labels[labels.length - 1]}; all requested years with complete records are included.`;
    if (!validPairs.length) {
      document.getElementById("trendMessage").textContent =
        `No complete annual ${isTemperature ? "temperature" : "precipitation"} records are available for ${state.lastTrendData.startYear}–${state.lastTrendData.endYear}.${coverageText}`;
      setChartFallback("trendChart", "No complete annual records are available for the selected metric.");
      return;
    }
    const first = validPairs[0];
    const last = validPairs[validPairs.length - 1];
    if (validPairs.length < 2) {
      document.getElementById("trendMessage").textContent =
        `Actual analyzed period: ${first.yr}. Annual value: ${fmt(first.val, 2)} ${unit}. Select at least two complete years to compare a trend.${coverageText}`;
      return;
    }
    const delta = last.val - first.val;
    const mid = Math.floor(validPairs.length / 2);
    const half1Avg = validPairs.slice(0, Math.max(1, mid)).reduce((s, p) => s + p.val, 0) / Math.max(1, mid);
    const half2Avg = validPairs.slice(mid).reduce((s, p) => s + p.val, 0) / Math.max(1, validPairs.length - mid);
    const periodShift = half2Avg - half1Avg;

    document.getElementById("trendMessage").textContent =
      `Climate comparison (${first.yr}–${last.yr}): First vs last year delta ${delta >= 0 ? "+" : ""}${fmt(delta, 2)} ${unit} · ` +
      `Second-half vs first-half baseline shift ${periodShift >= 0 ? "+" : ""}${fmt(periodShift, 2)} ${unit}.` +
      (omittedYears ? ` ${omittedYears} year${omittedYears === 1 ? "" : "s"} with missing daily data omitted.` : "") +
      coverageText;
  }

  function reportValue(value, unit = "", decimals = 1) {
    if (value == null || !Number.isFinite(Number(value))) return "Data unavailable";
    return `${fmt(value, decimals)}${unit ? ` ${esc(unit)}` : ""}`;
  }

  function reportTimestamp(milliseconds) {
    return Number.isFinite(Number(milliseconds))
      ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(Number(milliseconds)))
      : "Data unavailable";
  }

  function reportTable(headers, rows, emptyMessage = "Data unavailable") {
    if (!rows.length) return `<p class="report-unavailable">${esc(emptyMessage)}</p>`;
    return `<div class="report-table-wrap"><table class="report-table">
      <thead><tr>${headers.map(header => `<th scope="col">${esc(header)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody>
    </table></div>`;
  }

  function captureChartImages(entries) {
    return entries.map(({ key, title, unit }) => {
      const chart = state.charts[key];
      const canvas = chart?.canvas;
      if (!canvas) return null;
      try {
        const exportCanvas = document.createElement("canvas");
        exportCanvas.width = canvas.width;
        exportCanvas.height = canvas.height;
        const ctx = exportCanvas.getContext("2d");
        if (!ctx) throw new Error("A 2D canvas context is unavailable.");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
        ctx.drawImage(canvas, 0, 0);
        return { title, unit, dataUrl: exportCanvas.toDataURL("image/png") };
      } catch (error) {
        throw new Error(`Could not prepare the "${title}" chart for the report: ${error.message}`);
      }
    }).filter(Boolean);
  }

  function generateWeatherReport(options = {}) {
    if (!state.forecast?.current || !state.forecast?.hourly || !state.forecast?.daily) {
      throw new Error("Load weather data for a location before generating a report.");
    }
    const now = Date.now();
    const chartImages = captureChartImages([
      { key: "temp", title: "Temperature & Feels-Like Trend", unit: tempUnitLabel() },
      { key: "rain", title: "Precipitation & Probability Analysis", unit: `${rainUnitLabel()} / %` },
      { key: "wind", title: "Wind Speed & Gust Analysis", unit: windUnitLabel() },
      { key: "humidity", title: "Humidity & Dew Point Trend", unit: `% / ${tempUnitLabel()}` },
      { key: "pressure", title: "Atmospheric Pressure Trend", unit: pressureUnitLabel() }
    ]);
    const reportHtml = WeatherReport.buildForecastReportHtml({
      locationName: state.name,
      lat: state.lat,
      lon: state.lon,
      timeZone: state.forecast.timezone || state.timeZone,
      forecast: state.forecast,
      forecastRetrievedAt: state.forecastRetrievedAt,
      airQuality: state.airQuality,
      airQualityRetrievedAt: state.airQualityRetrievedAt,
      ensembleUncertainty: state.ensembleUncertainty,
      ensembleRetrievedAt: state.ensembleRetrievedAt,
      historicalBaseline: state.historicalBaseline,
      baselineRetrievedAt: state.baselineRetrievedAt,
      lastHistoryResponse: state.lastHistoryResponse,
      lastHistoryType: state.lastHistoryType,
      lastHistoryRange: state.lastHistoryRange,
      historyRetrievedAt: state.historyRetrievedAt,
      prefs: state.prefs,
      riskLevels: state.lastRiskDetails,
      overallHazard: document.getElementById("dashHazard")?.textContent?.trim(),
      hazards: state.lastHazards,
      chartImages,
      nowMs: now
    });
    const reportSection = document.getElementById("weatherReportSection");
    document.getElementById("weatherReportContent").innerHTML = reportHtml;
    reportSection.hidden = false;
    document.getElementById("printReportBtn").disabled = false;
    document.getElementById("saveForecastPdfBtn").disabled = false;
    if (!options.silent) {
      reportSection.scrollIntoView({ behavior: "smooth", block: "start" });
      setStatus(`Evidence-based weather report generated for ${state.name}.`, "success", false);
    }
    return { generatedAt: now, html: reportHtml };
  }

  function printWeatherReport() {
    printGeneratedReport("weatherReportSection", "weatherReportContent", "printing-weather-report",
      `TheWeatherly_Weather_Report_${new Date().toISOString().slice(0, 10)}.pdf`);
  }

  function generateHistoryReport(options = {}) {
    if (!state.lastHistoryResponse || !state.lastHistoryRange) {
      throw new Error("Run a historical date range analysis before generating a historical report.");
    }
    const now = Date.now();
    const chartImages = captureChartImages([
      { key: "history", title: "Historical Temperature & Precipitation", unit: `${tempUnitLabel()} / ${rainUnitLabel()}` },
      { key: "historyEnv", title: "Historical Wind Speed & Relative Humidity", unit: `${windUnitLabel()} / %` }
    ]);
    const reportHtml = WeatherReport.buildHistoricalReportHtml({
      locationName: state.name,
      lat: state.lat,
      lon: state.lon,
      timeZone: state.timeZone,
      historyResponse: state.lastHistoryResponse,
      historyType: state.lastHistoryType,
      historyRange: state.lastHistoryRange,
      historyRetrievedAt: state.historyRetrievedAt,
      prefs: state.prefs,
      chartImages,
      nowMs: now
    });
    const section = document.getElementById("historyReportSection");
    document.getElementById("historyReportContent").innerHTML = reportHtml;
    section.hidden = false;
    document.getElementById("printHistoryReportBtn").disabled = false;
    document.getElementById("saveHistoryPdfBtn").disabled = false;
    if (!options.silent) {
      section.scrollIntoView({ behavior: "smooth", block: "start" });
      setStatus(`Historical weather report generated for ${state.name}.`, "success", false);
    }
    return { generatedAt: now, html: reportHtml };
  }

  function printHistoryReport() {
    printGeneratedReport("historyReportSection", "historyReportContent", "printing-history-report",
      `TheWeatherly_Historical_Weather_Report_${new Date().toISOString().slice(0, 10)}.pdf`);
  }

  function printGeneratedReport(sectionId, contentId, modeClass, filename) {
    const section = document.getElementById(sectionId);
    const content = document.getElementById(contentId);
    if (!section || section.hidden || !content?.textContent?.trim()) {
      throw new Error("Generate the report before printing or saving it as PDF.");
    }

    const previousTitle = document.title;
    let cleaned = false;
    const clearPrintMode = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove("printing-weather-report", "printing-history-report");
      document.title = previousTitle;
    };
    document.body.classList.remove("printing-weather-report", "printing-history-report");
    document.body.classList.add(modeClass);
    document.title = filename;
    window.addEventListener("afterprint", clearPrintMode, { once: true });
    window.setTimeout(clearPrintMode, 60000);
    window.print();
  }

  function setReportActionStatus(id, message, type) {
    const status = document.getElementById(id);
    status.textContent = message;
    status.setAttribute("aria-busy", String(type === "loading"));
    status.classList.toggle("is-error", type === "error");
    status.classList.toggle("is-success", type === "success");
  }

  async function handleGenerateWeatherReport() {
    if (state.forecastReportBusy) return;
    const button = document.getElementById("generateReportBtn");
    const printButton = document.getElementById("printReportBtn");
    const savePdfButton = document.getElementById("saveForecastPdfBtn");
    state.forecastReportBusy = true;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    printButton.disabled = true;
    savePdfButton.disabled = true;
    setReportActionStatus("forecastReportStatus", "Generating weather report...", "loading");
    await new Promise(resolve => requestAnimationFrame(resolve));
    try {
      generateWeatherReport();
      setReportActionStatus("forecastReportStatus", `Weather report ready for ${state.name}.`, "success");
    } catch (error) {
      const message = error.message || "An unexpected error prevented report generation.";
      setReportActionStatus("forecastReportStatus", `Report generation failed: ${message}`, "error");
      setStatus(`Weather report generation failed: ${message}`, "error");
    } finally {
      state.forecastReportBusy = false;
      button.removeAttribute("aria-busy");
      button.disabled = !state.forecast;
    }
  }

  async function handleGenerateHistoryReport() {
    if (state.historyReportBusy) return;
    const button = document.getElementById("generateHistoryReportBtn");
    const validation = refreshHistoryValidation(true);
    if (!validation.rangeValid) {
      setReportActionStatus("historyReportStatus", "Correct the selected historical date range first.", "error");
      return;
    }
    if (!state.forecast || state.lat == null || state.lon == null) {
      setReportActionStatus("historyReportStatus", "Select a location before generating a historical report.", "error");
      return;
    }

    state.historyReportBusy = true;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    document.getElementById("printHistoryReportBtn").disabled = true;
    document.getElementById("saveHistoryPdfBtn").disabled = true;
    const start = document.getElementById("histStart").value;
    const end = document.getElementById("histEnd").value;
    const type = document.getElementById("histType").value;
    setReportActionStatus("historyReportStatus", "Preparing historical ERA5 report...", "loading");
    await new Promise(resolve => requestAnimationFrame(resolve));
    try {
      const matchesSelection = state.lastHistoryResponse &&
        state.lastHistoryType === type &&
        state.lastHistoryRange?.start === start &&
        state.lastHistoryRange?.end === end;
      if (!matchesSelection) {
        setReportActionStatus("historyReportStatus", "Retrieving the selected ERA5 archive records...", "loading");
        const loaded = await loadHistory();
        if (!loaded) {
          const historyMessage = document.getElementById("historyMessage").textContent;
          throw new Error(historyMessage || "The historical archive request did not complete.");
        }
      }
      if (state.lastHistoryType !== type || state.lastHistoryRange?.start !== start ||
          state.lastHistoryRange?.end !== end) {
        throw new Error("The selected historical range changed before the report could be generated. Please retry.");
      }
      generateHistoryReport();
      setReportActionStatus("historyReportStatus", `Historical report ready for ${state.name} (${start} to ${end}).`, "success");
    } catch (error) {
      const message = error.message || "An unexpected error prevented historical report generation.";
      setReportActionStatus("historyReportStatus", `Historical report failed: ${message}`, "error");
      setStatus(`Historical report generation failed: ${message}`, "error");
    } finally {
      state.historyReportBusy = false;
      button.removeAttribute("aria-busy");
      refreshHistoryValidation(false);
    }
  }

  function handlePrintReport(print, statusId, buttonId, savePdf = false) {
    try {
      print();
      document.getElementById(buttonId).disabled = false;
      setReportActionStatus(
        statusId,
        savePdf
          ? "Print dialog opened. Choose Destination: Save as PDF to create the PDF."
          : "Print dialog opened.",
        "success"
      );
    } catch (error) {
      const message = error.message || "The browser could not open the print dialog.";
      setReportActionStatus(statusId, `Unable to print report: ${message}`, "error");
      setStatus(message, "error");
    }
  }

  function csvCell(value) {
    let text = String(value ?? "");
    if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }

  function downloadCsvRows(filename, allRows) {
    const csv = allRows.map(row => row.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.hidden = true;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportForecastCsv() {
    if (!state.forecast?.hourly || !state.forecast?.daily || !state.current) {
      throw new Error("Load a location forecast before exporting.");
    }
    const { rows } = WeatherReport.buildForecastCsvData({
      locationName: state.name,
      lat: state.lat,
      lon: state.lon,
      timeZone: state.forecast.timezone || state.timeZone,
      forecast: state.forecast,
      forecastRetrievedAt: state.forecastRetrievedAt,
      airQuality: state.airQuality,
      ensembleUncertainty: state.ensembleUncertainty,
      prefs: state.prefs,
      nowMs: Date.now()
    });
    downloadCsvRows(`${csvFilename(state.name)}-forecast-report.csv`, rows);
  }

  function exportHistoryCsv() {
    if (!state.lastHistoryResponse || !state.lastHistoryRange) {
      throw new Error("Run a historical analysis before exporting.");
    }
    const { rows } = WeatherReport.buildHistoryCsvData({
      locationName: state.name,
      lat: state.lat,
      lon: state.lon,
      timeZone: state.timeZone,
      historyResponse: state.lastHistoryResponse,
      historyType: state.lastHistoryType,
      historyRange: state.lastHistoryRange,
      historyRetrievedAt: state.historyRetrievedAt,
      prefs: state.prefs,
      nowMs: Date.now()
    });
    downloadCsvRows(`${csvFilename(state.name)}-history-${state.lastHistoryType}.csv`, rows);
  }

  function csvFilename(value) {
    return String(value || "weather-report").normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase() || "weather-report";
  }

  /* -------------------- Auto-Refresh & Settings Sync -------------------- */
  // Manual refresh clears stale reports; automatic refresh keeps the current view while updating data.
  async function refreshActivePlace(trigger = "manual") {
    if (!state.place || state.refreshing) return;
    const place = state.place;
    const request = trigger === "manual"
      ? beginLocationRequest()
      : { requestId: state.locationRequest, signal: state.locationController?.signal };
    const token = request.requestId;
    const refreshBtn = document.getElementById("refreshBtn");
    state.refreshing = true;
    refreshBtn.disabled = true;
    const signal = request.signal;
    if (trigger === "manual") {
      state.forecast = null;
      state.forecastRetrievedAt = null;
      state.forecastValidation = null;
      state.current = null;
      state.forecastError = null;
      state.ensembleUncertainty = null;
      state.ensembleRetrievedAt = null;
      state.historicalBaselineRaw = null;
      state.historicalBaseline = null;
      state.baselineRetrievedAt = null;
      state.airQuality = null;
      state.airQualityRetrievedAt = null;
      state.gridData = null;
      state.lastTrendData = null;
      state.gridRequest++;
      if (state.gridLayerGroup) state.gridLayerGroup.clearLayers();
      clearLocationWeather("Refreshing weather data...");
      clearHistoryResults();
      clearMomentResult();
      clearTrendResults();
      renderActiveMapLayer();
      document.getElementById("dataOriginLabel").textContent = "REFRESHING";
      setStatus(`Refreshing ${state.name}...`, "normal", true);
      loadAirQuality(place.latitude, place.longitude, token, false, signal, true);
      loadEnsembleUncertainty(place.latitude, place.longitude, token, signal, true);
      loadHistoricalBaseline(place.latitude, place.longitude, place.timezone || state.timeZone, token, signal, true);
      loadRegionalGrid(place.latitude, place.longitude, token, signal, true);
    }

    try {
      const forecast = await loadForecast(place.latitude, place.longitude, signal, true);
      if (token !== state.locationRequest || state.place !== place) return;

      state.forecast = forecast;
      state.forecastRetrievedAt = forecast._weatherlyRetrievedAt;
      saveLastForecast({
        name: state.name,
        admin1: state.place?.admin1 || "",
        country: state.place?.country || "",
        latitude: state.lat,
        longitude: state.lon,
        timezone: forecast.timezone || state.timeZone
      }, forecast, state.forecastRetrievedAt);
      refreshDataFreshness();
      state.forecastValidation = forecast._weatherlyValidation;
      state.current = forecast.current;
      state.forecastError = null;
      state.elevation = forecast.elevation ?? state.elevation;
      state.timeZone = forecast.timezone || state.timeZone;
      if (state.historicalBaselineRaw) {
        state.historicalBaseline = WeatherValidation.computeHistoricalBaselineComparison(
          state.historicalBaselineRaw,
          state.current?.temperature_2m,
          state.forecast.daily,
          state.timeZone
        );
      }

      updateLocationHeader(place);
      renderAllWeatherViews();
      initializeHistoryInputs(false); // roll the archive window forward without touching chosen dates
      if (trigger === "manual") {
        state.comparisons.forEach(entry => refreshComparisonEntry(entry, true));
      }
      if (trigger !== "manual") {
        loadAirQuality(place.latitude, place.longitude, token, true, signal);
        loadEnsembleUncertainty(place.latitude, place.longitude, token, signal);
        loadRegionalGrid(place.latitude, place.longitude, token, signal);
      }
      document.getElementById("dataOriginLabel").textContent = state.forecastValidation?.staleness?.isStale
        ? "STALE MODEL DATA"
        : "MODEL DATA";
      setStatus(`Weather data refreshed for ${state.name}.`, "success", false);
    } catch (error) {
      if (token === state.locationRequest && state.place === place && error.name !== "AbortError") {
        if (trigger === "manual") state.forecastError = error.message || "Weather service error.";
        document.getElementById("dataOriginLabel").textContent = state.forecast ? "STALE MODEL DATA" : "DATA UNAVAILABLE";
        if (trigger === "manual") showUnavailableWeather();
        const detail = trigger === "manual"
          ? "Previous reports were cleared; press Refresh to try again."
          : `Showing the previous data for ${state.name}.`;
        const reason = error.message || "weather service error";
        const punctuation = /[.!?]$/.test(reason) ? "" : ".";
        setStatus(`Refresh failed: ${reason}${punctuation} ${detail}`, "error", false);
      }
    } finally {
      state.refreshing = false;
      if (token === state.locationRequest && state.place) refreshBtn.disabled = false;
    }
  }

  function scheduleAutoRefresh() {
    if (state.autoRefreshTimer) {
      clearInterval(state.autoRefreshTimer);
      state.autoRefreshTimer = null;
    }
    const ms = Number(state.prefs.autoRefreshMs);
    if (ms > 0 && state.place) {
      state.autoRefreshTimer = setInterval(() => {
        if (document.hidden || !state.forecast || state.pendingPlace) return; // don't spend API calls on a background tab or pending location
        refreshActivePlace("auto");
      }, ms);
    }
  }

  function syncSettingsControls() {
    document.getElementById("unitTemp").value = state.prefs.tempUnit;
    document.getElementById("unitWind").value = state.prefs.windUnit;
    document.getElementById("unitPressure").value = state.prefs.pressureUnit;
    document.getElementById("languageSelect").value = state.prefs.language;
    document.getElementById("themeSelect").value = state.prefs.theme;
    document.getElementById("autoRefreshSelect").value = String(state.prefs.autoRefreshMs);
    document.getElementById("weatherNotifications").checked = state.prefs.notificationsEnabled;

    document.querySelectorAll(".seg-btn").forEach(btn => {
      btn.classList.toggle("active", Number(btn.dataset.days) === state.prefs.forecastDays);
    });
    syncCustomSelects();
  }

  /* -------------------- Navigation & Scroll-Spy -------------------- */
  function setupNavigation() {
    const nav = document.getElementById("primaryNav");
    const menuBtn = document.getElementById("mobileMenuToggle");
    const links = Array.from(nav.querySelectorAll("a"));
    const syncMobileNavAccessibility = () => {
      if (window.matchMedia("(max-width: 820px)").matches) {
        nav.setAttribute("aria-hidden", String(!nav.classList.contains("is-open")));
      } else {
        nav.removeAttribute("aria-hidden");
      }
    };
    syncMobileNavAccessibility();
    window.addEventListener("resize", syncMobileNavAccessibility);

    menuBtn.addEventListener("click", () => {
      const open = nav.classList.toggle("is-open");
      menuBtn.setAttribute("aria-expanded", String(open));
      if (window.matchMedia("(max-width: 820px)").matches) {
        nav.setAttribute("aria-hidden", String(!open));
      }
    });

    links.forEach(link => {
      link.addEventListener("click", () => {
        links.forEach(item => item.classList.remove("active"));
        link.classList.add("active");
        if (nav.classList.contains("is-open")) {
          nav.classList.remove("is-open");
          menuBtn.setAttribute("aria-expanded", "false");
          nav.setAttribute("aria-hidden", "true");
        }
      });
    });

    if ("IntersectionObserver" in window) {
      const sections = links
        .map(l => document.getElementById(l.dataset.section))
        .filter(Boolean);

      const observer = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            const id = entry.target.id;
            links.forEach(l => l.classList.toggle("active", l.dataset.section === id));
          }
        });
      }, { rootMargin: "-20% 0px -65% 0px", threshold: 0.01 });

      sections.forEach(sec => observer.observe(sec));
    }
  }

  /* -------------------- Initialization & Event Wiring -------------------- */
  function getRevealCards(root) {
    if (!root) return [];
    const cards = [];
    if (root.nodeType === 1 && root.matches(REVEAL_CARD_SELECTOR)) cards.push(root);
    if (root.querySelectorAll) cards.push(...root.querySelectorAll(REVEAL_CARD_SELECTOR));
    return cards;
  }

  function observeCardReveals(root) {
    if (!cardRevealObserver) return;
    getRevealCards(root).forEach(card => {
      if (card.classList.contains("is-revealed")) return;
      card.classList.add("reveal-card");
      const observer = card.matches(".hour-card") && hourlyRevealObserver
        ? hourlyRevealObserver
        : cardRevealObserver;
      observer.observe(card);
    });
  }

  function unobserveCardReveals(root) {
    if (!cardRevealObserver) return;
    getRevealCards(root).forEach(card => {
      cardRevealObserver.unobserve(card);
      if (hourlyRevealObserver) hourlyRevealObserver.unobserve(card);
    });
  }

  function setupCardReveals() {
    if (!("IntersectionObserver" in window)) return;
    const revealIntersectingCards = (entries, observer) => {
      entries.forEach(entry => {
        if (!entry.target.isConnected) {
          observer.unobserve(entry.target);
          return;
        }
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-revealed");
        observer.unobserve(entry.target);
      });
    };
    cardRevealObserver = new IntersectionObserver(entries => {
      revealIntersectingCards(entries, cardRevealObserver);
    }, {
      root: null,
      rootMargin: "0px 0px -24px 0px",
      threshold: 0.12
    });
    const hourlyStrip = document.getElementById("hourlyStrip");
    if (hourlyStrip) {
      hourlyRevealObserver = new IntersectionObserver(entries => {
        revealIntersectingCards(entries, hourlyRevealObserver);
      }, {
        root: hourlyStrip,
        rootMargin: "0px",
        threshold: 0.12
      });
    }

    observeCardReveals(document.getElementById("mainContent"));
    if ("MutationObserver" in window) {
      cardMutationObserver = new MutationObserver(records => {
        records.forEach(record => {
          record.addedNodes.forEach(node => observeCardReveals(node));
          record.removedNodes.forEach(node => unobserveCardReveals(node));
        });
      });
      cardMutationObserver.observe(document.getElementById("mainContent"), { childList: true, subtree: true });
    }
  }

  function bindEvents() {
    document.getElementById("searchBtn").addEventListener("click", () => searchPlace());
    document.getElementById("gpsBtn").addEventListener("click", useGPS);
    document.getElementById("refreshBtn").addEventListener("click", () => refreshActivePlace("manual"));
    document.getElementById("saveFavoriteBtn").addEventListener("click", toggleCurrentFavorite);
    document.getElementById("shareLocationBtn").addEventListener("click", shareCurrentLocation);
    document.getElementById("savedLocations").addEventListener("click", event => {
      const removeButton = event.target.closest("[data-remove-favorite]");
      if (removeButton) {
        const index = Number(removeButton.dataset.removeFavorite);
        const [removed] = state.favorites.splice(index, 1);
        if (removed && !saveFavorites()) state.favorites.splice(index, 0, removed);
        renderFavoriteControls();
        return;
      }
      const openButton = event.target.closest("[data-favorite-index]");
      if (openButton) {
        const place = state.favorites[Number(openButton.dataset.favoriteIndex)];
        if (place) selectPlace(place);
      }
    });
    document.getElementById("compareForm").addEventListener("submit", event => {
      event.preventDefault();
      addComparisonPlace();
    });
    document.getElementById("compareGrid").addEventListener("click", event => {
      const removeButton = event.target.closest("[data-remove-comparison]");
      if (!removeButton) return;
      const index = Number(removeButton.dataset.removeComparison);
      const [removed] = state.comparisons.splice(index, 1);
      if (removed?.controller) removed.controller.abort();
      renderComparisons();
    });
    document.getElementById("exportForecastBtn").addEventListener("click", () => {
      try {
        exportForecastCsv();
      } catch (error) {
        setStatus(error.message || "Forecast export failed.", "error");
      }
    });
    document.getElementById("generateReportBtn").addEventListener("click", handleGenerateWeatherReport);
    document.getElementById("printReportBtn").addEventListener("click", () => {
      handlePrintReport(printWeatherReport, "forecastReportStatus", "printReportBtn");
    });
    document.getElementById("saveForecastPdfBtn").addEventListener("click", () => {
      handlePrintReport(printWeatherReport, "forecastReportStatus", "saveForecastPdfBtn", true);
    });
    document.getElementById("exportHistoryBtn").addEventListener("click", () => {
      try {
        exportHistoryCsv();
      } catch (error) {
        setStatus(error.message || "Historical export failed.", "error");
      }
    });
    document.getElementById("generateHistoryReportBtn").addEventListener("click", handleGenerateHistoryReport);
    document.getElementById("printHistoryReportBtn").addEventListener("click", () => {
      handlePrintReport(printHistoryReport, "historyReportStatus", "printHistoryReportBtn");
    });
    document.getElementById("saveHistoryPdfBtn").addEventListener("click", () => {
      handlePrintReport(printHistoryReport, "historyReportStatus", "saveHistoryPdfBtn");
    });

    const hourlyStrip = document.getElementById("hourlyStrip");
    let hourlyDrag = null;
    hourlyStrip.addEventListener("pointerdown", event => {
      if (event.pointerType === "touch" || event.button !== 0) return;
      hourlyDrag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startScroll: hourlyStrip.scrollLeft
      };
      hourlyStrip.setPointerCapture(event.pointerId);
      hourlyStrip.classList.add("is-dragging");
    });
    hourlyStrip.addEventListener("pointermove", event => {
      if (!hourlyDrag || hourlyDrag.pointerId !== event.pointerId) return;
      hourlyStrip.scrollLeft = hourlyDrag.startScroll - (event.clientX - hourlyDrag.startX);
    });
    const stopHourlyDrag = event => {
      if (!hourlyDrag || hourlyDrag.pointerId !== event.pointerId) return;
      hourlyStrip.classList.remove("is-dragging");
      if (hourlyStrip.hasPointerCapture(event.pointerId)) hourlyStrip.releasePointerCapture(event.pointerId);
      hourlyDrag = null;
    };
    hourlyStrip.addEventListener("pointerup", stopHourlyDrag);
    hourlyStrip.addEventListener("pointercancel", stopHourlyDrag);
    hourlyStrip.addEventListener("dragstart", event => event.preventDefault());

    hourlyStrip.addEventListener("wheel", event => {
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault();
        hourlyStrip.scrollLeft += event.deltaY * 1.8;
      }
    }, { passive: false });

    const placeInput = document.getElementById("placeInput");
    placeInput.addEventListener("input", () => {
      state.suggestedPlace = null;
      const reportSection = document.getElementById("weatherReportSection");
      if (reportSection && !reportSection.hidden) {
        reportSection.hidden = true;
        document.getElementById("weatherReportContent").replaceChildren();
        document.getElementById("printReportBtn").disabled = true;
        document.getElementById("saveForecastPdfBtn").disabled = true;
      }
      if (state.searchController) {
        state.searchController.abort();
        state.searchController = null;
        state.searchRequest++;
      }
      if (state.suggestionController) {
        state.suggestionController.abort();
        state.suggestionController = null;
      }
      clearTimeout(searchDebounce);
      const query = placeInput.value;
      searchDebounce = setTimeout(() => {
        searchDebounce = null;
        fetchSuggestions(query);
      }, 320);
    });
    const suggestionBox = document.getElementById("searchSuggestions");
    placeInput.addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.preventDefault();
        searchPlace();
      } else if (e.key === "ArrowDown" && !suggestionBox.hidden) {
        const first = suggestionBox.querySelector(".suggestion-item");
        if (first) {
          e.preventDefault();
          first.focus();
        }
      } else if (e.key === "Escape") {
        suggestionBox.hidden = true;
        placeInput.setAttribute("aria-expanded", "false");
      }
    });
    suggestionBox.addEventListener("keydown", e => {
      const items = Array.from(suggestionBox.querySelectorAll(".suggestion-item"));
      const idx = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown" && idx >= 0) {
        e.preventDefault();
        items[Math.min(idx + 1, items.length - 1)].focus();
      } else if (e.key === "ArrowUp" && idx >= 0) {
        e.preventDefault();
        if (idx === 0) placeInput.focus();
        else items[idx - 1].focus();
      } else if (e.key === "Escape") {
        suggestionBox.hidden = true;
        placeInput.setAttribute("aria-expanded", "false");
        placeInput.focus();
      }
    });
    document.addEventListener("click", e => {
      if (!e.target.closest(".search-input-wrap")) {
        document.getElementById("searchSuggestions").hidden = true;
        document.getElementById("placeInput").setAttribute("aria-expanded", "false");
      }
    });

    // Map controls
    document.querySelectorAll(".layer-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".layer-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        state.activeMapLayer = btn.dataset.layer;
        renderActiveMapLayer();
      });
    });
    document.getElementById("recenterMapBtn").addEventListener("click", () => {
      if (state.lat != null && state.lon != null) updateMapCenter(state.lat, state.lon);
    });
    // Forecast horizon segmented buttons
    document.querySelectorAll(".seg-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".seg-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        state.prefs.forecastDays = Number(btn.dataset.days) || 7;
        savePrefs();
        if (state.forecast) renderDailyForecast();
      });
    });

    // Analytics horizon
    document.getElementById("analyticsHorizon").addEventListener("change", () => {
      if (state.forecast) renderAnalyticsCharts();
    });

    // History & Trend
    document.getElementById("analyzePastButton").addEventListener("click", loadHistory);
    document.getElementById("analyzeHourButton").addEventListener("click", analyzeHistoricalMoment);
    document.getElementById("runTrendBtn").addEventListener("click", loadTrend);
    document.getElementById("trendMetric").addEventListener("change", () => {
      destroyChart("trend");
      setChartFallback("trendChart", "Metric changed. Run climate trend to calculate the selected metric.");
      state.lastTrendData = null;
      const message = document.getElementById("trendMessage");
      message.textContent = "Metric changed. Run climate trend to calculate the selected data.";
      message.classList.remove("is-error");
    });

    document.querySelectorAll("#histStart,#histEnd,#histType,#histMomentDate,#histMomentHour").forEach(input => {
      input.addEventListener("input", onHistoryInputChange);
      input.addEventListener("change", onHistoryInputChange);
      input.addEventListener("blur", onHistoryInputChange);
    });
    document.querySelectorAll(".moment-period-btn").forEach(button => {
      button.addEventListener("click", () => {
        document.querySelectorAll(".moment-period-btn").forEach(candidate => {
          const active = candidate === button;
          candidate.classList.toggle("active", active);
          candidate.setAttribute("aria-pressed", String(active));
        });
        onHistoryInputChange({ target: button });
      });
    });

    // Settings
    document.getElementById("unitTemp").addEventListener("change", e => {
      state.prefs.tempUnit = e.target.value;
      savePrefs();
      renderAllWeatherViews();
    });
    document.getElementById("unitWind").addEventListener("change", e => {
      state.prefs.windUnit = e.target.value;
      savePrefs();
      renderAllWeatherViews();
    });
    document.getElementById("unitPressure").addEventListener("change", e => {
      state.prefs.pressureUnit = e.target.value;
      savePrefs();
      renderAllWeatherViews();
    });
    document.getElementById("languageSelect").addEventListener("change", e => {
      state.prefs.language = e.target.value;
      savePrefs();
      applyLanguage();
    });
    document.getElementById("themeSelect").addEventListener("change", e => {
      state.prefs.theme = e.target.value;
      savePrefs();
      applyTheme();
    });
    document.getElementById("autoRefreshSelect").addEventListener("change", e => {
      state.prefs.autoRefreshMs = Number(e.target.value) || 0;
      savePrefs();
      scheduleAutoRefresh();
    });
    document.getElementById("weatherNotifications").addEventListener("change", async event => {
      const checkbox = event.currentTarget;
      if (!checkbox.checked) {
        state.prefs.notificationsEnabled = false;
        state.lastNotificationKey = null;
        savePrefs();
        setStatus("Browser weather notifications are off.", "normal");
        return;
      }
      if (!("Notification" in window)) {
        checkbox.checked = false;
        setStatus("This browser does not support weather notifications.", "error");
        return;
      }
      if (!window.isSecureContext) {
        checkbox.checked = false;
        setStatus("Browser notifications require HTTPS or localhost; open this website from a secure address.", "error");
        return;
      }
      try {
        const permission = Notification.permission === "default"
          ? await Notification.requestPermission()
          : Notification.permission;
        if (permission !== "granted") {
          checkbox.checked = false;
          state.prefs.notificationsEnabled = false;
          savePrefs();
          setStatus("Notification permission was not granted; browser alerts remain off.", "error");
          return;
        }
        state.prefs.notificationsEnabled = true;
        savePrefs();
        setStatus("Model-based severe-signal notifications are enabled while this dashboard is open.", "success");
        try {
          new Notification("Weatherly notifications enabled", {
            body: "Severe model signals will notify you while this dashboard is open.",
            tag: "weatherly-notifications-enabled"
          });
        } catch (error) {
          console.warn("Notification permission granted but the test notification could not be shown.", error);
        }
        if (state.forecast) renderAlertsAndAnalysis();
      } catch (error) {
        checkbox.checked = false;
        state.prefs.notificationsEnabled = false;
        savePrefs();
        setStatus(`Could not enable browser notifications: ${error.message || "permission error"}`, "error");
      }
    });
    document.getElementById("resetSettingsBtn").addEventListener("click", () => {
      state.prefs = { ...DEFAULT_PREFS };
      savePrefs();
      syncSettingsControls();
      applyTheme();
      renderAllWeatherViews();
      scheduleAutoRefresh();
      setStatus("Preferences restored to defaults.", "success");
      window.location.reload();
    });

    window.addEventListener("resize", () => {
      if (state.map) state.map.invalidateSize();
    });
  }

  function bootstrap() {
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
      navigator.serviceWorker.register("./sw.js").catch(error => {
        console.warn("Weatherly service worker registration failed:", error);
      });
    }
    applyTheme();
    syncSettingsControls();
    applyLanguage();
    if (typeof L !== "undefined") {
      initMap();
    } else {
      ensureLeaflet().then(() => {
        initMap();
        if (state.lat != null && state.lon != null) {
          updateMapCenter(state.lat, state.lon);
        }
        renderActiveMapLayer();
      });
    }
    setupNavigation();
    setupCardReveals();
    bindEvents();
    setupHistoryTableScrolling();
    setupDateTimePickers();
    setupPremiumSelects();
    initializeHistoryInputs(true);
    renderFavoriteControls();

    const lastCompleteYear = latestCompleteYear();
    document.getElementById("trendStart").max = String(lastCompleteYear);
    document.getElementById("trendEnd").max = String(lastCompleteYear);
    document.getElementById("trendEnd").value = String(lastCompleteYear);

    document.getElementById("refreshBtn").disabled = true;
    document.getElementById("recenterMapBtn").disabled = true;
    document.getElementById("runTrendBtn").disabled = true;
    document.getElementById("placeInput").value = "";
    document.getElementById("dataOriginLabel").textContent = "WAITING FOR LOCATION";
    // Do not restore the previous location or weather report on startup. Shared
    // links are handled below, while a normal page visit starts with an empty
    // search and waiting state.
    setStatus("Search a location to load weather intelligence.", "normal", false);

    const sharedCity = cityFromUrl();
    if (sharedCity) {
      loadByCoordinates(
        sharedCity.lat,
        sharedCity.lon,
        `Shared location (${fmt(sharedCity.lat, 3)}, ${fmt(sharedCity.lon, 3)})`
      );
    }
    setInterval(refreshDataFreshness, 60000);
  }

  function setupHistoryTableScrolling() {
    let drag = null;

    document.addEventListener("pointerdown", event => {
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      const wrap = event.target.closest(".history-comparison-tables .report-table-wrap");
      if (!wrap || wrap.scrollWidth <= wrap.clientWidth) return;
      drag = { wrap, pointerId: event.pointerId, startX: event.clientX, startScrollLeft: wrap.scrollLeft };
      wrap.setPointerCapture(event.pointerId);
      wrap.classList.add("is-dragging");
    });

    document.addEventListener("pointermove", event => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      event.preventDefault();
      drag.wrap.scrollLeft = drag.startScrollLeft - (event.clientX - drag.startX);
    });

    const endDrag = event => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      drag.wrap.classList.remove("is-dragging");
      if (drag.wrap.hasPointerCapture(drag.pointerId)) drag.wrap.releasePointerCapture(drag.pointerId);
      drag = null;
    };
    document.addEventListener("pointerup", endDrag);
    document.addEventListener("pointercancel", endDrag);

    document.addEventListener("wheel", event => {
      const wrap = event.target.closest(".history-comparison-tables .report-table-wrap");
      if (!wrap || wrap.scrollWidth <= wrap.clientWidth) return;
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      wrap.scrollLeft += event.deltaY;
    }, { passive: false });
  }

  bootstrap();
})();