#!/usr/bin/env node
import { readFileSync } from "node:fs";
import express, { type Request, type Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const API_TIMEOUT_MS = 10_000;
const PORT = Number(process.env.PORT) || 3000;
const TARGET_HOURS = Array.from({ length: 24 }, (_, h) => h);

const EXPOSURES = ["sheltered", "moderate", "open"] as const;
type Exposure = (typeof EXPOSURES)[number];

interface ExposureThresholds {
  waveFairM: number;
  waveCautionM: number;
  wavePoorM: number;
  swellPeriodS: number;
  swellMinWaveM: number;
}

const EXPOSURE_THRESHOLDS: Record<Exposure, ExposureThresholds> = {
  sheltered: {
    waveFairM: 0.5,
    waveCautionM: 1.0,
    wavePoorM: 1.5,
    swellPeriodS: 12,
    swellMinWaveM: 0.7,
  },
  moderate: {
    waveFairM: 0.5,
    waveCautionM: 1.0,
    wavePoorM: 1.5,
    swellPeriodS: 10,
    swellMinWaveM: 0.5,
  },
  open: {
    waveFairM: 0.4,
    waveCautionM: 0.8,
    wavePoorM: 1.2,
    swellPeriodS: 9,
    swellMinWaveM: 0.4,
  },
};

const SpotSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  area: z.string().min(1),
  exposure: z.enum(EXPOSURES).optional(),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  pc: z.number().int().min(1).max(47).nullable().optional(),
  hc: z.number().int().min(1).nullable().optional(),
});

const SpotListSchema = z.array(SpotSchema);

interface FishingSpot {
  id: string;
  name: string;
  area: string;
  exposure: Exposure;
  lat: number;
  lon: number;
  pc: number | null;
  hc: number | null;
}

function readSpotsJson(source: string | URL, label: string): FishingSpot[] {
  let raw: string;
  try {
    raw = readFileSync(source, "utf-8");
  } catch (error) {
    throw new Error(
      `スポット定義ファイル (${label}) の読み込みに失敗しました: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new Error(
      `スポット定義ファイル (${label}) の JSON パースに失敗しました: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  const result = SpotListSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `スポット定義ファイル (${label}) の形式が不正です: ${result.error.message}`
    );
  }

  return result.data.map((s) => ({
    id: s.id,
    name: s.name,
    area: s.area,
    exposure: s.exposure ?? "moderate",
    lat: s.lat,
    lon: s.lon,
    pc: s.pc ?? null,
    hc: s.hc ?? null,
  }));
}

function loadSpots(): {
  spots: Record<string, FishingSpot>;
  spotIds: [string, ...string[]];
  areas: [string, ...string[]];
} {
  const defaultSpotsUrl = new URL("../data/spots.json", import.meta.url);
  const customFile = process.env.SPOTS_FILE?.trim();
  const mode = process.env.SPOTS_MODE?.trim().toLowerCase() || "merge";

  if (mode !== "merge" && mode !== "replace") {
    throw new Error(
      `SPOTS_MODE は "merge" または "replace" を指定してください（指定値: ${mode}）`
    );
  }

  const spotMap = new Map<string, FishingSpot>();

  if (!customFile || mode === "merge") {
    for (const s of readSpotsJson(defaultSpotsUrl, "data/spots.json")) {
      spotMap.set(s.id, s);
    }
  }

  if (customFile) {
    for (const s of readSpotsJson(customFile, customFile)) {
      spotMap.set(s.id, s);
    }
  }

  if (spotMap.size === 0) {
    throw new Error("スポット定義が 0 件です。少なくとも 1 件以上必要です。");
  }

  const spots: Record<string, FishingSpot> = {};
  const areaSet = new Set<string>();
  for (const [id, s] of spotMap.entries()) {
    spots[id] = s;
    areaSet.add(s.area);
  }

  const spotIds = Object.keys(spots) as [string, ...string[]];
  const areas = Array.from(areaSet) as [string, ...string[]];

  return { spots, spotIds, areas };
}

const { spots: SPOTS, spotIds: SPOT_IDS, areas: AREAS } = loadSpots();
type SpotId = string;
type AreaName = string;

const DIRECTIONS_JA = [
  "北",
  "北北東",
  "北東",
  "東北東",
  "東",
  "東南東",
  "南東",
  "南南東",
  "南",
  "南南西",
  "南西",
  "西南西",
  "西",
  "西北西",
  "北西",
  "北北西",
] as const;

const WEATHER_CODE_MAP: Record<number, string> = {
  0: "快晴",
  1: "晴れ",
  2: "一部曇り",
  3: "曇り",
  45: "霧",
  48: "着氷性の霧",
  51: "弱い霧雨",
  53: "霧雨",
  55: "強い霧雨",
  56: "弱い着氷性霧雨",
  57: "強い着氷性霧雨",
  61: "小雨",
  63: "雨",
  65: "大雨",
  66: "弱い着氷性の雨",
  67: "強い着氷性の雨",
  71: "小雪",
  73: "雪",
  75: "大雪",
  77: "霧雪",
  80: "弱いにわか雨",
  81: "にわか雨",
  82: "激しいにわか雨",
  85: "弱いにわか雪",
  86: "強いにわか雪",
  95: "雷雨",
  96: "雹を伴う雷雨",
  99: "激しい雹を伴う雷雨",
};

interface OpenMeteoWeatherResponse {
  hourly?: {
    time?: string[];
    temperature_2m?: (number | null)[];
    precipitation_probability?: (number | null)[];
    weather_code?: (number | null)[];
    wind_speed_10m?: (number | null)[];
    wind_gusts_10m?: (number | null)[];
    wind_direction_10m?: (number | null)[];
    pressure_msl?: (number | null)[];
  };
}

interface OpenMeteoMarineResponse {
  hourly?: {
    time?: string[];
    wave_height?: (number | null)[];
    swell_wave_height?: (number | null)[];
    wave_period?: (number | null)[];
    swell_wave_period?: (number | null)[];
    sea_surface_temperature?: (number | null)[];
  };
}

interface TideEvent {
  time: string;
  cm: number;
}

interface Tide736Response {
  status?: number;
  message?: string;
  tide?: {
    port?: {
      harbor_namej?: string;
    };
    chart?: Record<
      string,
      {
        sun?: {
          rise?: string;
          set?: string;
        };
        moon?: {
          title?: string;
          age?: string;
          brightness?: string;
        };
        flood?: TideEvent[];
        edd?: TideEvent[];
        tide?: TideEvent[];
      }
    >;
  };
}

function getTodayJst(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function degreesToDirectionJa(deg: number | null | undefined): string | null {
  if (deg === null || deg === undefined || Number.isNaN(deg)) {
    return null;
  }
  const normalized = ((deg % 360) + 360) % 360;
  const index = Math.round(normalized / 22.5) % 16;
  return DIRECTIONS_JA[index];
}

function weatherCodeToJa(code: number | null | undefined): string | null {
  if (code === null || code === undefined) {
    return null;
  }
  return WEATHER_CODE_MAP[code] ?? `不明(${code})`;
}

function round1(value: number | null | undefined): number | null {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return null;
  }
  return Math.round(value * 10) / 10;
}

function evaluateComfort(params: {
  maxWindMs: number | null;
  maxGustMs: number | null;
  maxWaveM: number | null;
  maxPrecipPct: number | null;
  exposure?: Exposure;
}): { level: string; note: string } {
  const th = EXPOSURE_THRESHOLDS[params.exposure ?? "moderate"];
  const wind = params.maxWindMs ?? 0;
  const gust = params.maxGustMs ?? 0;
  const wave = params.maxWaveM ?? 0;
  const precip = params.maxPrecipPct ?? 0;

  if (wind >= 10 || gust >= 15 || wave >= th.wavePoorM) {
    return {
      level: "危険",
      note: "強風または高波のため釣行は控えることを推奨します。",
    };
  }
  if (wind >= 7 || gust >= 10 || wave >= th.waveCautionM || precip >= 70) {
    return {
      level: "注意",
      note: "風・波・雨の影響が出やすいコンディションです。",
    };
  }
  if (wind >= 4 || wave >= th.waveFairM || precip >= 40) {
    return {
      level: "普通",
      note: "やや風や雨の可能性がありますが釣行可能な目安です。",
    };
  }
  return {
    level: "良好",
    note: "比較的穏やかで釣りに向いたコンディションです。",
  };
}

const COMFORT_RANK: Record<string, number> = {
  良好: 0,
  普通: 1,
  注意: 2,
  危険: 3,
};

const MAX_COMPARE_SPOTS = 10;

function compareNullableAsc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

function compareConditionSummaries(
  a: {
    comfort: { level: string };
    max_wind_speed_ms: number | null;
    max_wave_height_m: number | null;
    max_precipitation_probability_pct: number | null;
  },
  b: {
    comfort: { level: string };
    max_wind_speed_ms: number | null;
    max_wave_height_m: number | null;
    max_precipitation_probability_pct: number | null;
  }
): number {
  const rankA = COMFORT_RANK[a.comfort.level] ?? 99;
  const rankB = COMFORT_RANK[b.comfort.level] ?? 99;
  if (rankA !== rankB) return rankA - rankB;

  const windCmp = compareNullableAsc(a.max_wind_speed_ms, b.max_wind_speed_ms);
  if (windCmp !== 0) return windCmp;

  const waveCmp = compareNullableAsc(a.max_wave_height_m, b.max_wave_height_m);
  if (waveCmp !== 0) return waveCmp;

  return compareNullableAsc(
    a.max_precipitation_probability_pct,
    b.max_precipitation_probability_pct
  );
}

function parseTimeToMinutes(timeStr: string | null | undefined): number | null {
  if (!timeStr) return null;
  const match = timeStr.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

interface TimeWindowDef {
  id: "late_night" | "morning" | "forenoon" | "afternoon" | "evening" | "night";
  label: string;
  start_hour: number;
  end_hour: number;
}

function buildTimeWindowDefs(tideInfo: ReturnType<typeof extractTideInfo>): {
  defs: TimeWindowDef[];
  basis: "sunrise_sunset" | "fixed";
} {
  const sunriseMin = parseTimeToMinutes(tideInfo?.sunrise);
  const sunsetMin = parseTimeToMinutes(tideInfo?.sunset);

  let morningStart = 4;
  let morningEnd = 8;
  let eveningStart = 16;
  let eveningEnd = 19;
  let basis: "sunrise_sunset" | "fixed" = "fixed";

  if (sunriseMin !== null && sunsetMin !== null) {
    const mStart = Math.max(0, Math.floor((sunriseMin - 60) / 60));
    const mEnd = Math.min(23, Math.ceil((sunriseMin + 60) / 60));
    const eStart = Math.max(0, Math.floor((sunsetMin - 60) / 60));
    const eEnd = Math.min(23, Math.ceil((sunsetMin + 60) / 60));

    if (mEnd < eStart) {
      morningStart = mStart;
      morningEnd = mEnd;
      eveningStart = eStart;
      eveningEnd = eEnd;
      basis = "sunrise_sunset";
    }
  }

  const raw: TimeWindowDef[] = [
    { id: "late_night", label: "深夜", start_hour: 0, end_hour: morningStart - 1 },
    { id: "morning", label: "朝マヅメ", start_hour: morningStart, end_hour: morningEnd },
    { id: "forenoon", label: "午前", start_hour: morningEnd + 1, end_hour: Math.min(11, eveningStart - 1) },
    { id: "afternoon", label: "午後", start_hour: Math.max(12, morningEnd + 1), end_hour: eveningStart - 1 },
    { id: "evening", label: "夕マヅメ", start_hour: eveningStart, end_hour: eveningEnd },
    { id: "night", label: "夜", start_hour: eveningEnd + 1, end_hour: 23 },
  ];

  return {
    defs: raw.filter((d) => d.start_hour <= d.end_hour),
    basis,
  };
}

function getEventsForWindow(
  tideInfo: ReturnType<typeof extractTideInfo>,
  startHour: number,
  endHour: number
): string[] {
  if (!tideInfo) return [];
  const candidates: { minutes: number; label: string }[] = [];

  const sunriseMin = parseTimeToMinutes(tideInfo.sunrise);
  if (sunriseMin !== null) {
    candidates.push({ minutes: sunriseMin, label: `日の出 ${tideInfo.sunrise}` });
  }
  const sunsetMin = parseTimeToMinutes(tideInfo.sunset);
  if (sunsetMin !== null) {
    candidates.push({ minutes: sunsetMin, label: `日の入り ${tideInfo.sunset}` });
  }
  for (const h of tideInfo.high_tides) {
    const mins = parseTimeToMinutes(h.time);
    if (mins !== null) {
      candidates.push({ minutes: mins, label: `満潮 ${h.time} (${h.cm}cm)` });
    }
  }
  for (const l of tideInfo.low_tides) {
    const mins = parseTimeToMinutes(l.time);
    if (mins !== null) {
      candidates.push({ minutes: mins, label: `干潮 ${l.time} (${l.cm}cm)` });
    }
  }

  return candidates
    .filter((c) => {
      const h = Math.floor(c.minutes / 60);
      return h >= startHour && h <= endHour;
    })
    .sort((a, b) => a.minutes - b.minutes)
    .map((c) => c.label);
}

function buildTimeWindows(
  timeline: ReturnType<typeof buildTimelineForDate>,
  tideInfo: ReturnType<typeof extractTideInfo>,
  exposure: Exposure = "moderate"
) {
  const { defs, basis } = buildTimeWindowDefs(tideInfo);

  const timeWindows = defs.map((def) => {
    const slice = timeline.filter((entry) => {
      const h = Number(entry.time.slice(0, 2));
      return h >= def.start_hour && h <= def.end_hour;
    });
    const summary = summarizeTimeline(slice, exposure);
    const events = getEventsForWindow(tideInfo, def.start_hour, def.end_hour);
    return {
      ...def,
      ...summary,
      events,
    };
  });

  let bestWindow: {
    id: TimeWindowDef["id"];
    label: string;
    start_hour: number;
    end_hour: number;
    comfort: { level: string; note: string };
    events: string[];
    reason: string;
  } | null = null;

  if (timeWindows.length > 0) {
    const sorted = [...timeWindows].sort(compareConditionSummaries);
    const best = sorted[0];
    const parts: string[] = [];
    if (best.max_wind_speed_ms !== null) {
      parts.push(`最大風速 ${best.max_wind_speed_ms}m/s`);
    }
    if (best.max_wave_height_m !== null) {
      parts.push(`最大波高 ${best.max_wave_height_m}m`);
    }
    if (best.max_precipitation_probability_pct !== null) {
      parts.push(`最大降水確率 ${best.max_precipitation_probability_pct}%`);
    }
    bestWindow = {
      id: best.id,
      label: best.label,
      start_hour: best.start_hour,
      end_hour: best.end_hour,
      comfort: best.comfort,
      events: best.events,
      reason:
        parts.length > 0
          ? `${parts.join("・")}で最も穏やかな時間帯です。`
          : "最も条件が良い時間帯です。",
    };
  }

  return { basis, time_windows: timeWindows, best_window: bestWindow };
}

const WEEKDAYS_JA = ["日", "月", "火", "水", "木", "金", "土"] as const;

function evaluatePressureTrend(diff: number | null): string | null {
  if (diff === null || Number.isNaN(diff)) {
    return null;
  }
  if (diff <= -3.0) return "急低下";
  if (diff <= -1.0) return "下降";
  if (diff >= 3.0) return "急上昇";
  if (diff >= 1.0) return "上昇";
  return "安定";
}

function shiftDateHourKey(
  dateStr: string,
  hour: number,
  deltaHours: number
): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, hour + deltaHours));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  const hh = String(dt.getUTCHours()).padStart(2, "0");
  return `${yy}-${mm}-${dd}T${hh}:00`;
}

function addDays(dateStr: string, offset: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offset));
  return dt.toISOString().slice(0, 10);
}

function getWeekdayJa(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return WEEKDAYS_JA[dt.getUTCDay()];
}

interface ResolvedSpot {
  id: string;
  name: string;
  area: AreaName | null;
  exposure: Exposure;
  lat: number;
  lon: number;
  pc: number | null;
  hc: number | null;
}

function resolveSpotParams(params: {
  spot?: SpotId;
  lat?: number;
  lon?: number;
  pc?: number;
  hc?: number;
}): ResolvedSpot | null {
  const preset = params.spot ? SPOTS[params.spot] : undefined;
  const lat = params.lat ?? preset?.lat;
  const lon = params.lon ?? preset?.lon;
  const pc = params.pc ?? preset?.pc ?? null;
  const hc = params.hc ?? preset?.hc ?? null;

  if (lat === undefined || lon === undefined) {
    return null;
  }

  return {
    id: preset?.id ?? "custom",
    name: preset?.name ?? `指定地点 (${lat}, ${lon})`,
    area: preset?.area ?? null,
    exposure: preset?.exposure ?? "moderate",
    lat,
    lon,
    pc,
    hc,
  };
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText} (${url})`);
  }
  return (await res.json()) as T;
}

async function fetchWeather(
  lat: number,
  lon: number,
  startDate: string,
  endDate: string = startDate
): Promise<OpenMeteoWeatherResponse> {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    hourly: [
      "temperature_2m",
      "precipitation_probability",
      "weather_code",
      "wind_speed_10m",
      "wind_gusts_10m",
      "wind_direction_10m",
      "pressure_msl",
    ].join(","),
    wind_speed_unit: "ms",
    timezone: "Asia/Tokyo",
    start_date: startDate,
    end_date: endDate,
  });
  return fetchJson<OpenMeteoWeatherResponse>(
    `https://api.open-meteo.com/v1/forecast?${params.toString()}`
  );
}

async function fetchMarine(
  lat: number,
  lon: number,
  startDate: string,
  endDate: string = startDate
): Promise<OpenMeteoMarineResponse> {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    hourly:
      "wave_height,swell_wave_height,wave_period,swell_wave_period,sea_surface_temperature",
    timezone: "Asia/Tokyo",
    start_date: startDate,
    end_date: endDate,
  });
  return fetchJson<OpenMeteoMarineResponse>(
    `https://marine-api.open-meteo.com/v1/marine?${params.toString()}`
  );
}

async function fetchTide(
  pc: number,
  hc: number,
  startDate: string,
  range: "day" | "week" = "day"
): Promise<Tide736Response> {
  const [yr, mn, dy] = startDate.split("-").map((v) => String(Number(v)));
  const params = new URLSearchParams({
    pc: String(pc),
    hc: String(hc),
    yr,
    mn,
    dy,
    rg: range,
  });
  const data = await fetchJson<Tide736Response>(
    `https://tide736.net/api/get_tide.php?${params.toString()}`
  );
  if (data.status !== 1) {
    throw new Error(`tide736 API error: ${data.message ?? "unknown error"}`);
  }
  return data;
}

async function fetchAllConditions(
  target: ResolvedSpot,
  startDate: string,
  endDate: string,
  tideRange: "day" | "week",
  options?: {
    includeTide?: boolean;
    tidePromiseCache?: Map<string, Promise<Tide736Response>>;
  }
): Promise<{
  weatherHourly: OpenMeteoWeatherResponse["hourly"];
  marineHourly: OpenMeteoMarineResponse["hourly"];
  tideData: Tide736Response | undefined;
  errors: Record<string, string>;
}> {
  const includeTide = options?.includeTide ?? true;

  let tidePromise: Promise<Tide736Response> | null = null;
  if (includeTide) {
    if (target.pc !== null && target.hc !== null) {
      const cacheKey = `${target.pc}:${target.hc}:${startDate}:${tideRange}`;
      const cached = options?.tidePromiseCache?.get(cacheKey);
      if (cached) {
        tidePromise = cached;
      } else {
        const p = fetchTide(target.pc, target.hc, startDate, tideRange);
        options?.tidePromiseCache?.set(cacheKey, p);
        tidePromise = p;
      }
    } else {
      tidePromise = Promise.reject(
        new Error("pc と hc が未指定のため潮汐データをスキップしました。")
      );
    }
  }

  const [weatherResult, marineResult, tideResult] = await Promise.allSettled([
    fetchWeather(target.lat, target.lon, startDate, endDate),
    fetchMarine(target.lat, target.lon, startDate, endDate),
    tidePromise ?? Promise.resolve(undefined),
  ]);

  const errors: Record<string, string> = {};

  const weatherHourly =
    weatherResult.status === "fulfilled"
      ? weatherResult.value.hourly
      : undefined;
  if (weatherResult.status === "rejected") {
    errors.weather =
      weatherResult.reason instanceof Error
        ? weatherResult.reason.message
        : String(weatherResult.reason);
  }

  const marineHourly =
    marineResult.status === "fulfilled"
      ? marineResult.value.hourly
      : undefined;
  if (marineResult.status === "rejected") {
    errors.marine =
      marineResult.reason instanceof Error
        ? marineResult.reason.message
        : String(marineResult.reason);
  }

  const tideData =
    includeTide && tideResult.status === "fulfilled"
      ? tideResult.value
      : undefined;
  if (includeTide && tideResult.status === "rejected") {
    errors.tide =
      tideResult.reason instanceof Error
        ? tideResult.reason.message
        : String(tideResult.reason);
  }

  return { weatherHourly, marineHourly, tideData, errors };
}

interface TideHourlyContext {
  byTime: Map<string, number>;
  threshold: number;
}

function buildTideHourlyContext(
  tideData: Tide736Response | undefined,
  date: string
): TideHourlyContext | null {
  const events = tideData?.tide?.chart?.[date]?.tide;
  if (!events || events.length === 0) {
    return null;
  }

  const byTime = new Map<string, number>();
  let minCm = Infinity;
  let maxCm = -Infinity;

  for (const e of events) {
    if (typeof e.cm === "number" && !Number.isNaN(e.cm)) {
      byTime.set(e.time, e.cm);
      if (e.cm < minCm) minCm = e.cm;
      if (e.cm > maxCm) maxCm = e.cm;
    }
  }

  if (byTime.size === 0 || !Number.isFinite(minCm) || !Number.isFinite(maxCm)) {
    return null;
  }

  const dayRangeCm = maxCm - minCm;
  const threshold = Math.max(2, dayRangeCm * 0.05);
  return { byTime, threshold };
}

function evaluateTideState(
  deltaCm: number | null,
  threshold: number
): string | null {
  if (deltaCm === null || Number.isNaN(deltaCm)) {
    return null;
  }
  if (deltaCm > threshold) return "上げ潮";
  if (deltaCm < -threshold) return "下げ潮";
  return "潮止まり";
}

function buildTimelineForDate(
  date: string,
  weatherHourly: OpenMeteoWeatherResponse["hourly"],
  marineHourly: OpenMeteoMarineResponse["hourly"],
  weatherIndexByTime: Map<string, number>,
  marineIndexByTime: Map<string, number>,
  tideContext: TideHourlyContext | null = null
) {
  return TARGET_HOURS.map((hour) => {
    const hh = String(hour).padStart(2, "0");
    const key = `${date}T${hh}:00`;
    const wIdx = weatherIndexByTime.get(key);
    const mIdx = marineIndexByTime.get(key);

    const weatherCode =
      wIdx !== undefined ? weatherHourly?.weather_code?.[wIdx] ?? null : null;
    const windDirectionDeg =
      wIdx !== undefined
        ? weatherHourly?.wind_direction_10m?.[wIdx] ?? null
        : null;
    const pressureRaw =
      wIdx !== undefined ? weatherHourly?.pressure_msl?.[wIdx] ?? null : null;
    const prevKey = shiftDateHourKey(date, hour, -3);
    const prevWIdx = weatherIndexByTime.get(prevKey);
    const prevPressureRaw =
      prevWIdx !== undefined
        ? weatherHourly?.pressure_msl?.[prevWIdx] ?? null
        : null;
    const pressureChange3h =
      pressureRaw !== null && prevPressureRaw !== null
        ? round1(pressureRaw - prevPressureRaw)
        : null;

    const nextHh = String(hour + 1).padStart(2, "0");
    const curTideRaw = tideContext?.byTime.get(`${hh}:00`) ?? null;
    const nextTideRaw = tideContext?.byTime.get(`${nextHh}:00`) ?? null;
    const tideDiffRaw =
      curTideRaw !== null && nextTideRaw !== null
        ? nextTideRaw - curTideRaw
        : null;

    return {
      time: `${hh}:00`,
      weather: weatherCodeToJa(weatherCode),
      temperature_c:
        wIdx !== undefined
          ? round1(weatherHourly?.temperature_2m?.[wIdx])
          : null,
      precipitation_probability_pct:
        wIdx !== undefined
          ? weatherHourly?.precipitation_probability?.[wIdx] ?? null
          : null,
      pressure_hpa: round1(pressureRaw),
      pressure_change_3h_hpa: pressureChange3h,
      pressure_trend_3h: evaluatePressureTrend(pressureChange3h),
      wind_speed_ms:
        wIdx !== undefined
          ? round1(weatherHourly?.wind_speed_10m?.[wIdx])
          : null,
      wind_gust_ms:
        wIdx !== undefined
          ? round1(weatherHourly?.wind_gusts_10m?.[wIdx])
          : null,
      wind_direction: degreesToDirectionJa(windDirectionDeg),
      wave_height_m:
        mIdx !== undefined
          ? round1(marineHourly?.wave_height?.[mIdx])
          : null,
      swell_wave_height_m:
        mIdx !== undefined
          ? round1(marineHourly?.swell_wave_height?.[mIdx])
          : null,
      wave_period_s:
        mIdx !== undefined
          ? round1(marineHourly?.wave_period?.[mIdx])
          : null,
      swell_wave_period_s:
        mIdx !== undefined
          ? round1(marineHourly?.swell_wave_period?.[mIdx])
          : null,
      sea_surface_temperature_c:
        mIdx !== undefined
          ? round1(marineHourly?.sea_surface_temperature?.[mIdx])
          : null,
      tide_cm: curTideRaw !== null ? Math.round(curTideRaw) : null,
      tide_change_1h_cm: tideDiffRaw !== null ? Math.round(tideDiffRaw) : null,
      tide_state:
        tideContext !== null
          ? evaluateTideState(tideDiffRaw, tideContext.threshold)
          : null,
    };
  });
}

function summarizeTimeline(
  timeline: ReturnType<typeof buildTimelineForDate>,
  exposure: Exposure = "moderate"
) {
  const tempValues = timeline
    .map((t) => t.temperature_c)
    .filter((v): v is number => v !== null);
  const pressureValues = timeline
    .map((t) => t.pressure_hpa)
    .filter((v): v is number => v !== null);
  const pressureChangeValues = timeline
    .map((t) => t.pressure_change_3h_hpa)
    .filter((v): v is number => v !== null);
  const windValues = timeline
    .map((t) => t.wind_speed_ms)
    .filter((v): v is number => v !== null);
  const gustValues = timeline
    .map((t) => t.wind_gust_ms)
    .filter((v): v is number => v !== null);
  const waveValues = timeline
    .map((t) => t.wave_height_m)
    .filter((v): v is number => v !== null);
  const wavePeriodValues = timeline
    .map((t) => t.wave_period_s)
    .filter((v): v is number => v !== null);
  const swellPeriodValues = timeline
    .map((t) => t.swell_wave_period_s)
    .filter((v): v is number => v !== null);
  const precipValues = timeline
    .map((t) => t.precipitation_probability_pct)
    .filter((v): v is number => v !== null);
  const sstValues = timeline
    .map((t) => t.sea_surface_temperature_c)
    .filter((v): v is number => v !== null);

  const tempMinC = tempValues.length > 0 ? Math.min(...tempValues) : null;
  const tempMaxC = tempValues.length > 0 ? Math.max(...tempValues) : null;
  const pressureMinHpa =
    pressureValues.length > 0 ? Math.min(...pressureValues) : null;
  const pressureMaxHpa =
    pressureValues.length > 0 ? Math.max(...pressureValues) : null;
  const minPressureChange3hHpa =
    pressureChangeValues.length > 0 ? Math.min(...pressureChangeValues) : null;
  const maxWindMs = windValues.length > 0 ? Math.max(...windValues) : null;
  const maxGustMs = gustValues.length > 0 ? Math.max(...gustValues) : null;
  const maxWaveM = waveValues.length > 0 ? Math.max(...waveValues) : null;
  const maxWavePeriodS =
    wavePeriodValues.length > 0 ? Math.max(...wavePeriodValues) : null;
  const maxSwellPeriodS =
    swellPeriodValues.length > 0 ? Math.max(...swellPeriodValues) : null;
  const maxPrecipPct =
    precipValues.length > 0 ? Math.max(...precipValues) : null;
  const avgSstC =
    sstValues.length > 0
      ? round1(sstValues.reduce((a, b) => a + b, 0) / sstValues.length)
      : null;

  const th = EXPOSURE_THRESHOLDS[exposure];
  const hasLongPeriod =
    (maxWavePeriodS ?? 0) >= th.swellPeriodS ||
    (maxSwellPeriodS ?? 0) >= th.swellPeriodS;
  const hasMeaningfulWave = (maxWaveM ?? 0) >= th.swellMinWaveM;
  const swellWarning = hasLongPeriod && hasMeaningfulWave;

  const baseComfort = evaluateComfort({
    maxWindMs,
    maxGustMs,
    maxWaveM,
    maxPrecipPct,
    exposure,
  });
  const comfort = swellWarning
    ? {
        ...baseComfort,
        note: `${baseComfort.note} 長周期のうねり（${th.swellPeriodS}秒以上）に注意してください。`,
      }
    : baseComfort;

  return {
    temp_min_c: tempMinC,
    temp_max_c: tempMaxC,
    pressure_min_hpa: pressureMinHpa,
    pressure_max_hpa: pressureMaxHpa,
    min_pressure_change_3h_hpa: minPressureChange3hHpa,
    max_wind_speed_ms: maxWindMs,
    max_wind_gust_ms: maxGustMs,
    max_wave_height_m: maxWaveM,
    max_wave_period_s: maxWavePeriodS,
    max_swell_wave_period_s: maxSwellPeriodS,
    swell_warning: swellWarning,
    max_precipitation_probability_pct: maxPrecipPct,
    avg_sea_surface_temperature_c: avgSstC,
    comfort,
  };
}

function extractTideInfo(
  tideData: Tide736Response | undefined,
  date: string
) {
  if (!tideData) {
    return null;
  }
  const dayData = tideData.tide?.chart?.[date];
  if (!dayData) {
    return null;
  }
  return {
    harbor_name: tideData.tide?.port?.harbor_namej ?? null,
    tide_name: dayData.moon?.title ?? null,
    moon_age: dayData.moon?.age ?? null,
    sunrise: dayData.sun?.rise ?? null,
    sunset: dayData.sun?.set ?? null,
    high_tides: (dayData.flood ?? []).map((e) => ({
      time: e.time,
      cm: Math.round(e.cm),
    })),
    low_tides: (dayData.edd ?? []).map((e) => ({
      time: e.time,
      cm: Math.round(e.cm),
    })),
  };
}

function createMcpServer(): McpServer {
  const server = new McpServer({
    name: "fishing-weather-mcp",
    version: "1.0.0",
  });

  server.tool(
    "list_fishing_spots",
    "内蔵されている関東（東京・千葉・神奈川・茨城）の主要海釣りスポットプリセット一覧を返します。area を指定すると該当エリアで絞り込めます。",
    {
      area: z
        .enum(AREAS)
        .optional()
        .describe(
          "絞り込みエリア（東京湾奥 / 千葉湾奥・内房 / 千葉外房 / 横浜・川崎 / 三浦・東京湾口 / 相模湾 / 茨城）"
        ),
    },
    async ({ area }) => {
      const allSpots = Object.values(SPOTS);
      const spots = area ? allSpots.filter((s) => s.area === area) : allSpots;
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ areas: AREAS, spots }, null, 2),
          },
        ],
      };
    }
  );

  server.tool(
    "get_fishing_condition",
    "指定した釣りスポット（または任意の座標）と日付の天気・風・波・水温・潮汐情報を取得します。",
    {
      spot: z
        .enum(SPOT_IDS)
        .optional()
        .describe("内蔵スポットID（list_fishing_spots で確認可能）"),
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "date は YYYY-MM-DD 形式で指定してください")
        .optional()
        .describe("取得対象日（YYYY-MM-DD、省略時は JST の今日）"),
      lat: z.number().min(-90).max(90).optional().describe("緯度（任意地点）"),
      lon: z.number().min(-180).max(180).optional().describe("経度（任意地点）"),
      pc: z.number().int().min(1).max(47).optional().describe("tide736 都道府県コード"),
      hc: z.number().int().min(1).optional().describe("tide736 港コード"),
    },
    async ({ spot, date, lat, lon, pc, hc }) => {
      const target = resolveSpotParams({ spot, lat, lon, pc, hc });
      if (!target) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "spot を指定するか、lat と lon の両方を指定してください。",
            },
          ],
        };
      }

      const targetDate = date ?? getTodayJst();
      const { weatherHourly, marineHourly, tideData, errors } =
        await fetchAllConditions(target, targetDate, targetDate, "day");

      const weatherIndexByTime = new Map<string, number>();
      weatherHourly?.time?.forEach((t, i) => weatherIndexByTime.set(t, i));

      const marineIndexByTime = new Map<string, number>();
      marineHourly?.time?.forEach((t, i) => marineIndexByTime.set(t, i));

      const tideContext = buildTideHourlyContext(tideData, targetDate);
      const timeline = buildTimelineForDate(
        targetDate,
        weatherHourly,
        marineHourly,
        weatherIndexByTime,
        marineIndexByTime,
        tideContext
      );
      const summary = summarizeTimeline(timeline, target.exposure);
      const tideInfo = extractTideInfo(tideData, targetDate);
      const windowAnalysis = buildTimeWindows(timeline, tideInfo, target.exposure);

      const payload = {
        spot: target,
        date: targetDate,
        timezone: "Asia/Tokyo",
        summary,
        time_window_basis: windowAnalysis.basis,
        best_window: windowAnalysis.best_window,
        time_windows: windowAnalysis.time_windows,
        tide: tideInfo,
        timeline,
        ...(Object.keys(errors).length > 0 ? { errors } : {}),
      };

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(payload, null, 2),
          },
        ],
      };
    }
  );

  server.tool(
    "get_fishing_forecast",
    "指定した釣りスポット（または任意の座標）の複数日（1〜7日）の日別コンディション予報を取得します。",
    {
      spot: z
        .enum(SPOT_IDS)
        .optional()
        .describe("内蔵スポットID（list_fishing_spots で確認可能）"),
      start_date: z
        .string()
        .regex(
          /^\d{4}-\d{2}-\d{2}$/,
          "start_date は YYYY-MM-DD 形式で指定してください"
        )
        .optional()
        .describe("開始日（YYYY-MM-DD、省略時は JST の今日）"),
      days: z
        .number()
        .int()
        .min(1)
        .max(7)
        .optional()
        .describe("取得日数（1〜7、デフォルト 7）"),
      lat: z.number().min(-90).max(90).optional().describe("緯度（任意地点）"),
      lon: z.number().min(-180).max(180).optional().describe("経度（任意地点）"),
      pc: z.number().int().min(1).max(47).optional().describe("tide736 都道府県コード"),
      hc: z.number().int().min(1).optional().describe("tide736 港コード"),
    },
    async ({ spot, start_date, days, lat, lon, pc, hc }) => {
      const target = resolveSpotParams({ spot, lat, lon, pc, hc });
      if (!target) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "spot を指定するか、lat と lon の両方を指定してください。",
            },
          ],
        };
      }

      const numDays = days ?? 7;
      const startDate = start_date ?? getTodayJst();
      const endDate = addDays(startDate, numDays - 1);

      const { weatherHourly, marineHourly, tideData, errors } =
        await fetchAllConditions(target, startDate, endDate, "week");

      const weatherIndexByTime = new Map<string, number>();
      weatherHourly?.time?.forEach((t, i) => weatherIndexByTime.set(t, i));

      const marineIndexByTime = new Map<string, number>();
      marineHourly?.time?.forEach((t, i) => marineIndexByTime.set(t, i));

      const daily = Array.from({ length: numDays }, (_, i) => {
        const d = addDays(startDate, i);
        const timeline = buildTimelineForDate(
          d,
          weatherHourly,
          marineHourly,
          weatherIndexByTime,
          marineIndexByTime
        );
        const summary = summarizeTimeline(timeline, target.exposure);
        return {
          date: d,
          weekday: getWeekdayJa(d),
          ...summary,
          tide: extractTideInfo(tideData, d),
        };
      });

      const payload = {
        spot: target,
        start_date: startDate,
        end_date: endDate,
        days: numDays,
        timezone: "Asia/Tokyo",
        daily,
        ...(Object.keys(errors).length > 0 ? { errors } : {}),
      };

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(payload, null, 2),
          },
        ],
      };
    }
  );

  server.tool(
    "compare_fishing_spots",
    "複数スポットまたは指定エリア内の全スポットのコンディションを取得し、釣りやすさ順にランキングして返します。",
    {
      spots: z
        .array(z.enum(SPOT_IDS))
        .optional()
        .describe("比較するプリセットスポットIDの配列（list_fishing_spots で確認可能）"),
      area: z
        .enum(AREAS)
        .optional()
        .describe("比較対象エリア（該当エリア内の全スポットを追加）"),
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "date は YYYY-MM-DD 形式で指定してください")
        .optional()
        .describe("取得対象日（YYYY-MM-DD、省略時は JST の今日）"),
      start_hour: z
        .number()
        .int()
        .min(0)
        .max(23)
        .optional()
        .describe("評価開始時刻（0〜23、デフォルト 0）"),
      end_hour: z
        .number()
        .int()
        .min(0)
        .max(23)
        .optional()
        .describe("評価終了時刻（0〜23、デフォルト 23）"),
      include_tide: z
        .boolean()
        .optional()
        .describe("潮汐情報を含めるか（デフォルト false、同じ港は重複取得しません）"),
    },
    async ({ spots, area, date, start_hour, end_hour, include_tide }) => {
      const startHour = start_hour ?? 0;
      const endHour = end_hour ?? 23;

      if (startHour > endHour) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "start_hour は end_hour 以下で指定してください。",
            },
          ],
        };
      }

      const idSet = new Set<SpotId>(spots ?? []);
      if (area) {
        for (const s of Object.values(SPOTS)) {
          if (s.area === area) {
            idSet.add(s.id);
          }
        }
      }

      const targetIds = Array.from(idSet);
      if (targetIds.length === 0) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "spots または area の少なくとも一方を指定してください。",
            },
          ],
        };
      }

      if (targetIds.length > MAX_COMPARE_SPOTS) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `一度に比較できるスポットは最大 ${MAX_COMPARE_SPOTS} 箇所です（指定数: ${targetIds.length}）。`,
            },
          ],
        };
      }

      const targetDate = date ?? getTodayJst();
      const includeTide = include_tide ?? false;
      const tidePromiseCache = new Map<string, Promise<Tide736Response>>();

      const results = await Promise.all(
        targetIds.map(async (id) => {
          const spotInfo = SPOTS[id];
          const { weatherHourly, marineHourly, tideData, errors } =
            await fetchAllConditions(spotInfo, targetDate, targetDate, "day", {
              includeTide,
              tidePromiseCache,
            });

          const weatherIndexByTime = new Map<string, number>();
          weatherHourly?.time?.forEach((t, i) => weatherIndexByTime.set(t, i));

          const marineIndexByTime = new Map<string, number>();
          marineHourly?.time?.forEach((t, i) => marineIndexByTime.set(t, i));

          const fullTimeline = buildTimelineForDate(
            targetDate,
            weatherHourly,
            marineHourly,
            weatherIndexByTime,
            marineIndexByTime
          );
          const filteredTimeline = fullTimeline.filter((entry) => {
            const h = Number(entry.time.slice(0, 2));
            return h >= startHour && h <= endHour;
          });
          const summary = summarizeTimeline(filteredTimeline, spotInfo.exposure);

          return {
            spot: spotInfo,
            ...summary,
            ...(includeTide ? { tide: extractTideInfo(tideData, targetDate) } : {}),
            ...(Object.keys(errors).length > 0 ? { errors } : {}),
          };
        })
      );

      results.sort(compareConditionSummaries);

      const ranking = results.map((item, idx) => ({
        rank: idx + 1,
        ...item,
      }));

      const payload = {
        date: targetDate,
        hours: { start_hour: startHour, end_hour: endHour },
        timezone: "Asia/Tokyo",
        count: ranking.length,
        ranking,
      };

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(payload, null, 2),
          },
        ],
      };
    }
  );

  return server;
}

async function startStdio(): Promise<void> {
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("fishing-weather-mcp running on stdio");
}

function startHttp(): void {
  const app = express();
  app.use(express.json());

  app.get("/health", (_req: Request, res: Response) => {
    res.json({ status: "ok", service: "fishing-weather-mcp" });
  });

  app.post("/mcp", async (req: Request, res: Response) => {
    const server = createMcpServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on("close", () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error("MCP request error:", error);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: "Internal server error",
          },
          id: null,
        });
      }
    }
  });

  app.listen(PORT, () => {
    console.error(`fishing-weather-mcp listening on http://localhost:${PORT}`);
  });
}

const useHttp =
  process.argv.includes("--http") ||
  process.env.TRANSPORT?.toLowerCase() === "http";

if (useHttp) {
  startHttp();
} else {
  startStdio().catch((error) => {
    console.error("Fatal error:", error);
    process.exit(1);
  });
}
