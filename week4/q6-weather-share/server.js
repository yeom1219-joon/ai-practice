// ─────────────────────────────────────────────
// 오늘 뭐 입지? · 날씨 + 내 옷 추천 서버 (수업 날씨앱 업그레이드)
// - API 키를 브라우저에 노출하지 않도록 서버가 대신 OpenWeather를 호출한다
// - 응답은 index.html 이 쓰는 날씨 데이터 구조(current / hourly / daily / air)에 맞춰 변환한다
// - 로컬: node server.js  /  Vercel: module.exports = app
// ─────────────────────────────────────────────

// ── Module imports ───────────────────────────
const express = require('express');
const path = require('path');
const { recommend } = require('./closet');

// ── Env (.env 는 로컬 개발용, 없으면 환경변수만 사용) ──
try {
  process.loadEnvFile(path.join(__dirname, '.env'));
} catch (_) {
  /* .env 없음 → Vercel 등에서는 대시보드 환경변수를 사용 */
}

// ── App init & config ────────────────────────
const app = express();
const PORT = process.env.PORT || 3006;
const API_KEY = (process.env.OPENWEATHER_API_KEY || '').trim();
const OWM_BASE = 'https://api.openweathermap.org/data/2.5';
const CACHE_TTL_MS = 10 * 60 * 1000; // OpenWeather 갱신 주기에 맞춰 10분 캐시
const UPSTREAM_TIMEOUT_MS = 8000;

// ── In-memory data stores ────────────────────
const CITIES = [
  { id: 'yeongdeungpo', name: '영등포구', en: 'Yeongdeungpo', region: '서울특별시', lat: 37.5264, lon: 126.8962 },
  { id: 'seoul', name: '서울', en: 'Seoul', region: '서울특별시', lat: 37.5665, lon: 126.978 },
  { id: 'incheon', name: '인천', en: 'Incheon', region: '인천광역시', lat: 37.4563, lon: 126.7052 },
  { id: 'chuncheon', name: '춘천', en: 'Chuncheon', region: '강원특별자치도', lat: 37.8813, lon: 127.7298 },
  { id: 'gangneung', name: '강릉', en: 'Gangneung', region: '강원특별자치도', lat: 37.7519, lon: 128.8761 },
  { id: 'daejeon', name: '대전', en: 'Daejeon', region: '대전광역시', lat: 36.3504, lon: 127.3845 },
  { id: 'daegu', name: '대구', en: 'Daegu', region: '대구광역시', lat: 35.8714, lon: 128.6014 },
  { id: 'gwangju', name: '광주', en: 'Gwangju', region: '광주광역시', lat: 35.1595, lon: 126.8526 },
  { id: 'busan', name: '부산', en: 'Busan', region: '부산광역시', lat: 35.1796, lon: 129.0756 },
  { id: 'ulsan', name: '울산', en: 'Ulsan', region: '울산광역시', lat: 35.5384, lon: 129.3114 },
  { id: 'jeju', name: '제주', en: 'Jeju', region: '제주특별자치도', lat: 33.4996, lon: 126.5312 },
];
const CITY_MAP = new Map(CITIES.map((c) => [c.id, c]));

/** key → { expires, promise }  (동시 요청도 한 번만 호출되도록 Promise 자체를 캐시) */
const cache = new Map();

function cached(key, loader) {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.promise;
  const promise = loader().catch((err) => {
    cache.delete(key); // 실패한 결과는 캐시하지 않음
    throw err;
  });
  cache.set(key, { expires: Date.now() + CACHE_TTL_MS, promise });
  return promise;
}

// ── OpenWeather client ───────────────────────
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function owm(endpoint, params) {
  if (!API_KEY) {
    throw new HttpError(500, '서버에 OPENWEATHER_API_KEY 환경변수가 설정되지 않았어요.');
  }
  const url = new URL(`${OWM_BASE}/${endpoint}`);
  Object.entries({ ...params, appid: API_KEY }).forEach(([k, v]) => url.searchParams.set(k, String(v)));

  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  } catch (_) {
    throw new HttpError(504, '날씨 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
  if (res.status === 401) throw new HttpError(502, 'OpenWeather API 키가 유효하지 않거나 아직 활성화되지 않았어요.');
  if (res.status === 429) throw new HttpError(503, '날씨 요청이 너무 많아요. 잠시 후 다시 시도해 주세요.');
  if (!res.ok) throw new HttpError(502, `날씨 서버가 오류를 돌려줬어요. (${res.status})`);
  return res.json();
}

/**
 * 오늘 0시~24시 전체의 최고·최저 기온 (Open-Meteo, 키 필요 없음).
 * OpenWeather 무료 예보는 '지금 이후'만 줘서 저녁에 열면 낮 최고기온이 빠지기 때문에 따로 받는다.
 * 실패하면 null → OpenWeather 의 남은 시간 예보로 대신한다.
 */
async function fetchTodayRange(city) {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  Object.entries({
    latitude: city.lat, longitude: city.lon,
    daily: 'temperature_2m_max,temperature_2m_min', timezone: 'Asia/Seoul', forecast_days: 1,
  }).forEach(([k, v]) => url.searchParams.set(k, String(v)));
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { daily } = await res.json();
    const range = { max: daily.temperature_2m_max[0], min: daily.temperature_2m_min[0] };
    return Number.isFinite(range.max) && Number.isFinite(range.min) ? range : null;
  } catch (err) {
    console.error(`[today-range] ${err.message}`);
    return null;
  }
}

const geo = (city) => ({ lat: city.lat, lon: city.lon });
const fetchCurrent = (city) =>
  cached(`current:${city.id}`, () => owm('weather', { ...geo(city), units: 'metric', lang: 'kr' }));

// ── Converters (OpenWeather → 앱 데이터 구조) ──
const round1 = (v) => Math.round(v * 10) / 10;
const avg = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;

/** OpenWeather 날씨 코드 → 앱의 5가지 상태 (clear / partly / cloudy / rain / snow) */
function toCondition(weatherId) {
  if (weatherId >= 600 && weatherId < 700) return 'snow';
  if (weatherId >= 200 && weatherId < 600) return 'rain'; // 뇌우·이슬비·비
  if (weatherId >= 700 && weatherId < 800) return 'cloudy'; // 안개·박무·황사
  if (weatherId === 800) return 'clear';
  if (weatherId <= 802) return 'partly';
  return 'cloudy';
}

/** 이슬점 (Magnus 근사식) */
function dewPoint(temp, humidity) {
  const a = 17.27;
  const b = 237.7;
  const g = (a * temp) / (b + temp) + Math.log(Math.max(humidity, 1) / 100);
  return round1((b * g) / (a - g));
}

/** 유닉스 초 + 도시 시간대(초) → 현지 날짜·시각 */
function localParts(unixSec, tzSec) {
  const d = new Date((unixSec + tzSec) * 1000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes() };
}
const localDayKey = (unixSec, tzSec) => {
  const p = localParts(unixSec, tzSec);
  return `${p.y}-${p.m + 1}-${p.d}`;
};
const localMidnightIso = (unixSec, tzSec) => {
  const p = localParts(unixSec, tzSec);
  return new Date(Date.UTC(p.y, p.m, p.d) - tzSec * 1000).toISOString();
};
const toHM = (unixSec, tzSec) => {
  const p = localParts(unixSec, tzSec);
  return [p.h, p.min];
};

function pickDayCondition(items) {
  const wet = (cond) => items.some((i) => i.condition === cond && i.pop >= 0.3);
  if (wet('snow')) return 'snow';
  if (wet('rain')) return 'rain';
  const daytime = items.filter((i) => !i.isNight);
  const pool = daytime.length ? daytime : items;
  const counts = {};
  pool.forEach((i) => (counts[i.condition] = (counts[i.condition] || 0) + 1));
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}

const UMBRELLA_POP = 0.4; // 비·눈 확률이 40% 이상이면 우산을 챙기라고 한다

/** 지금 ~ 오늘 자정까지의 비·눈 (밤늦게는 남은 예보가 적으므로 적어도 다음 예보 2개는 본다) */
function buildUmbrella(curCondition, slots, todayKey, tz) {
  const wetName = (c) => (c === 'snow' ? '눈' : '비');
  if (curCondition === 'rain' || curCondition === 'snow') {
    return { needed: true, line: `지금 ${wetName(curCondition)}가 와요. 우산을 챙기세요.`.replace('눈가', '눈이') };
  }
  const today = slots.filter((s) => localDayKey(s.dt, tz) === todayKey);
  const upcoming = today.length >= 2 ? today : slots.slice(0, 2);
  const wet = upcoming.find((s) => s.pop >= UMBRELLA_POP);
  if (wet) {
    const day = localDayKey(wet.dt, tz) === todayKey ? '' : '내일 ';
    const what = wet.condition === 'snow' ? '눈이' : '비가';
    return {
      needed: true,
      line: `${day}${localParts(wet.dt, tz).h}시쯤 ${what} 올 수 있어요(${Math.round(wet.pop * 100)}%). 우산을 챙기세요.`,
    };
  }
  const maxPop = Math.round(Math.max(0, ...upcoming.map((s) => s.pop)) * 100);
  return {
    needed: false,
    line: maxPop >= 10
      ? `비나 눈이 올 확률이 낮아요(${maxPop}%). 우산은 두고 가도 돼요.`
      : '비나 눈 소식이 없어요. 우산은 두고 가도 돼요.',
  };
}

const PARKING_COLD = -5; // 이 기온보다 더 내려가면 차를 지하에 세우라고 한다

/** 지금 ~ 앞으로 24시간 중 가장 추운 때를 보고, 영하 5도 아래면 지하주차 안내 (아니면 null) */
function buildParking(curTemp, slots, todayKey, tz) {
  const advice = '차는 지상주차장에 두지 말고 지하주차장으로 내리세요.';
  const next = slots.slice(0, 8); // 3시간 간격 8개 = 24시간
  const coldest = next.reduce((a, b) => (b.temp < a.temp ? b : a), next[0]);
  if (coldest && coldest.temp < PARKING_COLD && coldest.temp < curTemp) {
    const day = localDayKey(coldest.dt, tz) === todayKey ? '오늘' : '내일';
    return { line: `${day} ${localParts(coldest.dt, tz).h}시쯤 ${Math.round(coldest.temp)}도까지 내려가요. ${advice}` };
  }
  if (curTemp < PARKING_COLD) return { line: `지금 ${Math.round(curTemp)}도예요. ${advice}` };
  return null;
}

async function buildWeather(city) {
  const [cur, forecast, air, airForecast, todayRange] = await Promise.all([
    fetchCurrent(city),
    owm('forecast', { ...geo(city), units: 'metric', lang: 'kr' }),
    owm('air_pollution', geo(city)),
    owm('air_pollution/forecast', geo(city)),
    fetchTodayRange(city),
  ]);

  const tz = cur.timezone;
  const sunrise = toHM(cur.sys.sunrise, tz);
  const sunset = toHM(cur.sys.sunset, tz);
  const curCondition = toCondition(cur.weather[0].id);
  const curIsNight = cur.dt < cur.sys.sunrise || cur.dt >= cur.sys.sunset;
  const curAir = air.list[0].components;

  // ── 현재 날씨 ──
  const current = {
    temp: cur.main.temp,
    feelsLike: cur.main.feels_like,
    condition: curCondition,
    description: cur.weather[0].description,
    isNight: curIsNight,
    humidity: cur.main.humidity,
    dewPoint: dewPoint(cur.main.temp, cur.main.humidity),
    windSpeed: round1(cur.wind.speed),
    windGust: cur.wind.gust != null ? round1(cur.wind.gust) : null,
    windDeg: cur.wind.deg ?? 0,
    uv: null, // 무료 2.5 API에는 자외선 지수가 없음
    visibility: round1((cur.visibility ?? 10000) / 1000),
    pressure: cur.main.pressure,
  };

  // ── 3시간 간격 예보를 공통 형태로 ──
  const slots = forecast.list.map((it) => ({
    dt: it.dt,
    temp: it.main.temp,
    tmin: it.main.temp_min,
    tmax: it.main.temp_max,
    condition: toCondition(it.weather[0].id),
    pop: it.pop || 0,
    precip: ((it.rain && it.rain['3h']) || 0) + ((it.snow && it.snow['3h']) || 0),
    humidity: it.main.humidity,
    windSpeed: it.wind.speed,
    windDeg: it.wind.deg ?? 0,
    pressure: it.main.pressure,
    visibility: it.visibility ?? 10000,
    isNight: it.sys.pod === 'n',
  }));

  // ── 시간별: 지금 + 이후 24시간(3시간 간격 8개) ──
  const hourly = [
    {
      time: new Date(cur.dt * 1000).toISOString(),
      hour: localParts(cur.dt, tz).h,
      temp: cur.main.temp,
      condition: curCondition,
      precipChance: Math.round((slots[0] ? slots[0].pop : 0) * 100),
      isNight: curIsNight,
    },
    ...slots.slice(0, 8).map((s) => ({
      time: new Date(s.dt * 1000).toISOString(),
      hour: localParts(s.dt, tz).h,
      temp: s.temp,
      condition: s.condition,
      precipChance: Math.round(s.pop * 100),
      isNight: s.isNight,
    })),
  ];

  // ── 일별: 현지 날짜로 묶어서 요약 ──
  const todayKey = localDayKey(cur.dt, tz);
  const groups = new Map([[todayKey, [{
    ...slots[0],
    dt: cur.dt,
    temp: cur.main.temp,
    tmin: cur.main.temp,
    tmax: cur.main.temp,
    condition: curCondition,
    pop: curCondition === 'rain' || curCondition === 'snow' ? 1 : 0,
    precip: 0,
    isNight: curIsNight,
  }]]]);
  slots.forEach((s) => {
    const key = localDayKey(s.dt, tz);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  });

  const airByDay = new Map();
  airForecast.list.forEach((a) => {
    const key = localDayKey(a.dt, tz);
    if (!airByDay.has(key)) airByDay.set(key, []);
    airByDay.get(key).push(a.components);
  });

  const days = [...groups.entries()]
    .filter(([key, items]) => key === todayKey || items.length >= 4) // 반나절 미만만 남은 마지막 날은 제외
    .map(([key, items]) => {
      const condition = pickDayCondition(items);
      const precipAmount = round1(items.reduce((s, i) => s + i.precip, 0));
      const noon = items.reduce((best, i) =>
        Math.abs(localParts(i.dt, tz).h - 12) < Math.abs(localParts(best.dt, tz).h - 12) ? i : best
      );
      const airDay = airByDay.get(key);
      return {
        date: localMidnightIso(items[0].dt, tz),
        condition,
        min: Math.min(...items.map((i) => i.tmin)),
        max: Math.max(...items.map((i) => i.tmax)),
        precipChance: Math.round(Math.max(...items.map((i) => i.pop)) * 100),
        precipAmount,
        precipUnit: 'mm',
        humidity: Math.round(avg(items.map((i) => i.humidity))),
        windSpeed: round1(Math.max(...items.map((i) => i.windSpeed))),
        windDeg: noon.windDeg,
        uvMax: null,
        pressure: Math.round(avg(items.map((i) => i.pressure))),
        visibility: round1(avg(items.map((i) => i.visibility)) / 1000),
        pm10: Math.round(airDay ? avg(airDay.map((c) => c.pm10)) : curAir.pm10),
        pm25: Math.round(airDay ? avg(airDay.map((c) => c.pm2_5)) : curAir.pm2_5),
        sunrise, // 무료 API는 오늘 값만 제공 → 며칠 사이 차이는 1~2분이라 그대로 사용
        sunset,
      };
    });

  // 오늘은 이미 지나간 시간까지 포함한 하루 전체의 최고·최저로 바꾼다
  if (todayRange) {
    days[0].min = Math.min(days[0].min, todayRange.min);
    days[0].max = Math.max(days[0].max, todayRange.max);
  }

  // 앞뒤 날 기온 (상세 창의 시간대별 기온 곡선용)
  const daily = days.map((d, i) => ({
    ...d,
    prevMax: (days[i - 1] || d).max,
    nextMin: (days[i + 1] || d).min,
  }));

  return {
    city: { id: city.id, name: city.name, en: city.en, region: city.region },
    source: 'OpenWeather',
    updatedAt: new Date(cur.dt * 1000).toISOString(), // 관측 시각
    current,
    umbrella: buildUmbrella(curCondition, slots, todayKey, tz),
    parking: buildParking(cur.main.temp, slots, todayKey, tz),
    todayRangeIsPartial: !todayRange, // true 면 최고·최저가 '남은 시간' 기준
    hourly,
    daily,
    air: { pm10: Math.round(curAir.pm10), pm25: Math.round(curAir.pm2_5) },
  };
}

// ── Middleware ───────────────────────────────
// express.static(__dirname) 는 쓰지 않는다: server.js·package.json 까지 공개되기 때문.
// 화면은 index.html 하나뿐이라 아래 SPA fallback 으로 충분하다.
app.use(express.json());
// 캐릭터 그림 폴더만 공개한다 (없는 그림은 index.html 대신 404)
app.use('/images', express.static(path.join(__dirname, 'images'), { maxAge: '1h', fallthrough: false }));

// ── API routes ───────────────────────────────

/** 지원 도시 목록 */
app.get('/api/cities', (_req, res) => {
  res.json({ success: true, data: CITIES });
});

/** 여러 도시의 현재 기온 요약 (즐겨찾기 칩용) — ?cities=seoul,busan,jeju */
app.get('/api/current', async (req, res, next) => {
  const ids = [...new Set(String(req.query.cities || '').split(',').map((s) => s.trim()).filter(Boolean))];
  if (ids.length === 0) {
    return res.status(400).json({ success: false, message: 'cities 쿼리가 필요해요. 예: ?cities=seoul,busan' });
  }
  const unknown = ids.filter((id) => !CITY_MAP.has(id));
  if (unknown.length) {
    return res.status(404).json({ success: false, message: `지원하지 않는 도시예요: ${unknown.join(', ')}` });
  }
  try {
    const data = await Promise.all(
      ids.map(async (id) => {
        const cur = await fetchCurrent(CITY_MAP.get(id));
        return {
          id,
          temp: cur.main.temp,
          condition: toCondition(cur.weather[0].id),
          isNight: cur.dt < cur.sys.sunrise || cur.dt >= cur.sys.sunset,
        };
      })
    );
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

/** 한 도시의 전체 날씨 (현재 + 시간별 + 일별 + 대기질) */
app.get('/api/weather/:cityId', async (req, res, next) => {
  const city = CITY_MAP.get(req.params.cityId);
  if (!city) {
    return res.status(404).json({ success: false, message: '해당 도시의 날씨 정보를 찾을 수 없어요.' });
  }
  try {
    const data = await cached(`weather:${city.id}`, () => buildWeather(city));
    // 옷 추천은 캐시하지 않는다: 내옷장.md 를 고치면 바로 반영되도록
    const outfit = await recommend(data.current.temp, data.current.feelsLike);
    res.json({ success: true, data: { ...data, outfit } });
  } catch (err) {
    next(err);
  }
});

/** 정의되지 않은 API 경로 */
app.all('/api/{*splat}', (_req, res) => {
  res.status(404).json({ success: false, message: 'API 경로를 찾을 수 없어요.' });
});

// ── SPA fallback (Express 5 문법) ─────────────
app.get('/{*splat}', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// ── Error handler ────────────────────────────
app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  console.error(`[error] ${status} ${err.message}`);
  res.status(status).json({
    success: false,
    message: err.status ? err.message : '서버 내부 오류가 발생했어요.',
  });
});

// ── Startup & export ─────────────────────────
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    if (!API_KEY) console.warn('⚠️  OPENWEATHER_API_KEY 가 없어요. week4/q6-weather-share/.env 를 확인하세요.');
  });
}
module.exports = app;
