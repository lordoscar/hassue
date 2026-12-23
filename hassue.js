/*
 * Glass Home - iOS-style Home Assistant dashboard (Hue-like room cards, frosted glass).
 * Dashboard YAML:   strategy:\n  type: custom:glass-home
 * Resource:         /hacsfiles/hassue/hassue.js  (type: module)
 */

const vtUnderlying = (s) => s.attributes.vtherm_over_climate?.underlying_entities || s.attributes.specific_states?.underlying_entities || [];
const CONTROL_DOMAINS = ["light", "switch", "input_boolean", "media_player", "climate", "cover", "fan", "humidifier"];
const TOGGLE_DOMAINS = ["light", "switch", "input_boolean", "fan", "humidifier"];
const META_SENSOR_CLASSES = ["temperature", "humidity", "illuminance", "co2", "power", "energy", "pm25", "carbon_dioxide"];
const META_BINARY_CLASSES = ["motion", "occupancy", "presence", "door", "window", "opening", "garage_door", "moisture", "smoke", "gas"];
const DEFAULT_ICONS = {
  light: "mdi:lightbulb", switch: "mdi:toggle-switch", input_boolean: "mdi:toggle-switch", media_player: "mdi:speaker",
  climate: "mdi:thermostat", cover: "mdi:window-shutter", fan: "mdi:fan", lock: "mdi:lock", humidifier: "mdi:air-humidifier",
};
const WARM = [255, 184, 108];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const thumbPos = (p) => `calc(11px + ${p / 100} * (100% - 22px))`;
const fmtN = (v, d = 0) => (isNaN(v) ? "–" : Number(v).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }));
const domainOf = (id) => id.split(".")[0];

/* ---------- model: floors -> areas -> entities, built from registries ---------- */

// Washers and dryers (e.g. Samsung via SmartThings/localthings) expose ~40 entities each; group them by device into one appliance.
function findAppliances(entities, devices) {
  const devInfo = new Map(devices.map((d) => [d.id, d]));
  const byDev = new Map();
  for (const e of entities) {
    if (e.disabled_by || !e.device_id) continue;
    if (!byDev.has(e.device_id)) byDev.set(e.device_id, []);
    byDev.get(e.device_id).push(e);
  }
  const out = [];
  for (const [devId, list] of byDev) {
    const ms = list.find((e) => e.entity_id.startsWith("sensor.") && e.entity_id.endsWith("_machine_state"));
    if (!ms || !list.some((e) => /_progress_percent$|_completion_time$/.test(e.entity_id))) continue;
    const slug = ms.entity_id.slice(ms.entity_id.indexOf(".") + 1, -"machine_state".length);
    const ids = {};
    for (const e of list) {
      const n = e.entity_id.slice(e.entity_id.indexOf(".") + 1);
      if (n.startsWith(slug)) ids[n.slice(slug.length)] = e.entity_id;
    }
    const dev = devInfo.get(devId) || {};
    const kind = ids.dryer_type || ids.dry_level ? "dryer" : ids.spin_speed || ids.wash_temperature || ids.drum_clean_due_in ? "washer" : "appliance";
    out.push({ key: devId, kind, name: dev.name_by_user || dev.name || null, area: ms.area_id || dev.area_id || null, ids });
  }
  return out;
}

// Integrations whose switches are service settings (DNS filtering etc.), not things to control from a room.
const SERVICE_PLATFORMS = new Set(["adguard", "pi_hole"]);

export function buildModel({ floors, areas, devices, entities }) {
  const deviceArea = new Map(devices.map((d) => [d.id, d.area_id]));
  const byArea = new Map();
  const appliances = findAppliances(entities, devices);
  const applianceIds = new Set(appliances.flatMap((a) => Object.values(a.ids)));
  const home = { person: [], alarm_control_panel: [], weather: [], lock: [], media_player: [], samstream: [] };
  for (const e of entities) {
    if (e.disabled_by || e.hidden_by || e.entity_category) continue;
    if (applianceIds.has(e.entity_id) || SERVICE_PLATFORMS.has(e.platform)) continue;
    home[e.entity_id.split(".")[0]]?.push(e.entity_id);
    if (e.platform === "samstream" && e.entity_id.startsWith("media_player.")) home.samstream.push(e.entity_id);
    const area = e.area_id || (e.device_id && deviceArea.get(e.device_id));
    if (!area) continue;
    if (!byArea.has(area)) byArea.set(area, []);
    byArea.get(area).push({ id: e.entity_id, name: e.name || e.original_name || null });
  }
  const toRoom = (a) => ({ id: a.area_id, name: a.name, icon: a.icon || null, entities: (byArea.get(a.area_id) || []).map((e) => e.id), appliances: appliances.filter((x) => x.area === a.area_id) });
  const known = new Set(floors.map((f) => f.floor_id));
  const result = floors
    .slice()
    .sort((a, b) => (a.level ?? 0) - (b.level ?? 0) || a.name.localeCompare(b.name))
    .map((f) => ({
      id: f.floor_id, name: f.name, icon: f.icon || null,
      rooms: areas.filter((a) => a.floor_id === f.floor_id).sort((a, b) => a.name.localeCompare(b.name)).map(toRoom),
    }));
  const orphan = areas.filter((a) => !a.floor_id || !known.has(a.floor_id)).map(toRoom);
  if (orphan.length) result.push({ id: "_other", name: "Other", icon: null, rooms: orphan });
  const energy = {};
  for (const e of entities) {
    if (e.platform !== "tibber" || e.disabled_by || !e.unique_id || !e.entity_id.startsWith("sensor.")) continue;
    const m = e.unique_id.match(/_(month_cost|month_cons|peak_hour_time|peak_hour|rt_[A-Za-z0-9]+)$/);
    if (m) energy[m[1]] = e.entity_id;
    else if (/^[0-9a-f-]{36}$/.test(e.unique_id)) energy.price = e.entity_id;
  }
  return { floors: result, home, energy: energy.rt_accumulatedConsumption ? energy : null };
}

const WEATHER_ICONS = { "clear-night": "night", cloudy: "cloudy", fog: "fog", hail: "hail", lightning: "lightning", "lightning-rainy": "lightning-rainy", partlycloudy: "partly-cloudy", pouring: "pouring", rainy: "rainy", snowy: "snowy", "snowy-rainy": "snowy-rainy", sunny: "sunny", windy: "windy", "windy-variant": "windy-variant", exceptional: "alert-outline" };
const weatherIcon = (c) => `mdi:weather-${WEATHER_ICONS[c] || "partly-cloudy"}`;
const DETAIL_TITLES = { people: "People", alarm: "Alarm", locks: "Door locks", outside: "Weather", lights: "Lights", media: "Media", plugs: "Smart plugs", climate: "Climate", energy: "Energy" };
const TABS = [["home", "mdi:home", "Home"], ["lights", "mdi:lightbulb-group", "Lights"], ["media", "mdi:speaker", "Media"], ["energy", "mdi:lightning-bolt", "Energy"]];
const RESTORE_MS = 30 * 60 * 1000;
function ago(iso) {
  if (!iso) return "";
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.floor(m / 60)} h ago`;
  return `${Math.floor(m / 1440)} d ago`;
}
const when = (iso) => (iso ? `${ago(iso)} · ${new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : "");

/* ---------- colour helpers ---------- */

function kelvinToRGB(k) {
  const t = k / 100;
  const r = t <= 66 ? 255 : 329.7 * Math.pow(t - 60, -0.1332);
  const g = t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * Math.pow(t - 60, -0.0755);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
  return [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))));
}
function lightRGB(s) {
  const a = s.attributes;
  if (a.rgb_color) return a.rgb_color;
  if (a.color_temp_kelvin) return kelvinToRGB(a.color_temp_kelvin);
  return WARM;
}
function hsToRGB(h, sat) {
  const sv = sat / 100, k = (n) => (n + h / 60) % 6, f = (n) => 1 - sv * Math.max(0, Math.min(k(n), 4 - k(n), 1));
  return [f(5), f(3), f(1)].map((v) => Math.round(v * 255));
}
const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const darken = (c, f) => c.map((v) => Math.round(v * f));

function rgbToHue(c) {
  const [r, g, b] = c.map((v) => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d < 0.08) return -1;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
const mix = (c, t, f) => c.map((v, i) => Math.round(v + (t[i] - v) * f));

// Cluster lights into <=4 dominant hues, expose them as 4 animatable colour stops.
const OFF = [52, 54, 62];
function lightGradient(colors) {
  let cs;
  if (!colors.length) cs = [OFF];
  else {
    const buckets = new Map();
    for (const c of colors) {
      const h = rgbToHue(c);
      const k = h < 0 ? "w" : Math.round(h / 50) % 7;
      const b = buckets.get(k) || { sum: [0, 0, 0], n: 0, h: h < 0 ? 40 : k * 50 };
      c.forEach((v, i) => (b.sum[i] += v));
      b.n++;
      buckets.set(k, b);
    }
    cs = [...buckets.values()].sort((a, b) => b.n - a.n).slice(0, 4).sort((a, b) => a.h - b.h).map((b) => b.sum.map((v) => Math.round(v / b.n)));
    if (cs.length === 1) cs = [mix(cs[0], [255, 255, 255], 0.12), darken(cs[0], 0.6)];
  }
  if (cs.length === 1) cs = [cs[0], cs[0]];
  return [0, 1, 2, 3].map((i) => {
    const pos = (i / 3) * (cs.length - 1), lo = Math.floor(pos), hi = Math.min(cs.length - 1, lo + 1);
    return `--c${i + 1}:${rgb(mix(cs[lo], cs[hi], pos - lo))};`;
  }).join("");
}

const ROOM_ICONS = [
  [/kök|kitchen|pentry/i, "mdi:silverware-fork-knife"], [/sov|bed|gäst|guest/i, "mdi:bed"], [/vardag|living|loung|tv/i, "mdi:sofa"],
  [/bad|bath|dusch|shower|toa|wc/i, "mdi:shower"], [/hall|entr|tambur|ingång|korridor/i, "mdi:door"], [/kontor|office|arbet|study/i, "mdi:desk"],
  [/garage|garaget/i, "mdi:garage"], [/trädgård|garden|uteplats|altan|terrass|patio|balkong/i, "mdi:flower"], [/barn|kid|lek|nursery/i, "mdi:teddy-bear"],
  [/tvätt|laundry|förråd|storage|källare|basement/i, "mdi:washing-machine"], [/matsal|dining|mat/i, "mdi:silverware"], [/gym|hobby|verkstad|workshop/i, "mdi:tools"],
  [/uppfart|driveway|fram|entré|front/i, "mdi:home-import-outline"],
];
const roomIcon = (room) => room.icon || ROOM_ICONS.find(([re]) => re.test(room.name))?.[1] || "mdi:home-outline";

// Minimal DOM morph so existing nodes keep their identity and CSS transitions run.
function syncAttrs(o, n) {
  for (const { name, value } of [...n.attributes]) if (o.getAttribute(name) !== value) o.setAttribute(name, value);
  for (const { name } of [...o.attributes]) if (!n.hasAttribute(name)) o.removeAttribute(name);
  if (o.tagName === "INPUT" && o.value !== n.getAttribute("value")) o.value = n.getAttribute("value");
}
function morph(from, to) {
  const old = [...from.childNodes];
  const keyed = new Map(old.filter((x) => x.dataset?.key).map((x) => [x.dataset.key, x]));
  const loose = old.filter((x) => !x.dataset?.key);
  const next = [...to.childNodes];
  next.forEach((n, i) => {
    const key = n.dataset?.key;
    let o = key ? keyed.get(key) : loose.shift();
    if (o && (o.nodeName !== n.nodeName)) o = null;
    if (!o) { from.insertBefore(n, from.childNodes[i] || null); return; }
    if (from.childNodes[i] !== o) from.insertBefore(o, from.childNodes[i] || null);
    if (n.nodeType === 3) { if (o.data !== n.data) o.data = n.data; return; }
    syncAttrs(o, n);
    morph(o, n);
  });
  while (from.childNodes.length > next.length) from.removeChild(from.lastChild);
}

let propsDefined = false;
function defineProps() {
  if (propsDefined) return;
  propsDefined = true;
  const st = document.createElement("style");
  st.textContent = [1, 2, 3, 4].map((i) => `@property --c${i} { syntax:"<color>"; inherits:false; initial-value:rgb(52,54,62); }`).join("\n") + '\n@property --dk { syntax:"<number>"; inherits:false; initial-value:0; }\n@property --ov { syntax:"<number>"; inherits:false; initial-value:.55; }';
  document.head.append(st);
}

/* ---------- card ---------- */

const STYLE = `
:host { display:block; color:#fff; font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Helvetica Neue",Roboto,sans-serif; -webkit-font-smoothing:antialiased; }
* { box-sizing:border-box; -webkit-tap-highlight-color:transparent; }
.app { position:relative; min-height:100vh; min-height:100dvh; padding:max(16px,env(safe-area-inset-top)) 16px calc(32px + env(safe-area-inset-bottom)); background:linear-gradient(180deg,#26272d,#15161a 60%); overflow:hidden; overflow:clip; user-select:none; -webkit-user-select:none; -webkit-touch-callout:none; touch-action:manipulation; }
.app.tb { padding-bottom:calc(100px + env(safe-area-inset-bottom)); }
.inner { position:relative; z-index:1; max-width:720px; margin:0 auto; }
h1 { font-size:34px; font-weight:700; letter-spacing:.2px; margin:8px 0 14px; }
.glass { background:rgba(255,255,255,.09); border:1px solid rgba(255,255,255,.07); box-shadow:0 1px 2px rgba(0,0,0,.1), 0 3px 8px rgba(0,0,0,.08), inset 0 1px 0 rgba(255,255,255,.07); }
.menu.glass, .sheet.glass { backdrop-filter:blur(24px) saturate(160%); -webkit-backdrop-filter:blur(24px) saturate(160%); }
.tabs { display:flex; gap:6px; padding:4px; border-radius:14px; margin-bottom:18px; overflow-x:auto; scrollbar-width:none; }
.tabs button { flex:1 0 auto; border:0; background:transparent; color:rgba(255,255,255,.65); font:600 14px inherit; font-family:inherit; padding:8px 14px; border-radius:11px; cursor:pointer; white-space:nowrap; }
.tabs button.on { background:rgba(255,255,255,.2); color:#fff; box-shadow:0 2px 8px rgba(0,0,0,.25); }
.summary { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; margin-bottom:6px; }
.sumwrap { position:relative; margin-bottom:6px; }
.stile, .spill { cursor:pointer; }
.sumbtn { position:absolute; right:0; bottom:-4px; width:28px; height:28px; border:0; border-radius:50%; background:rgba(255,255,255,.12); color:#fff; display:flex; align-items:center; justify-content:center; padding:0; --mdc-icon-size:18px; cursor:pointer; }
.sumwrap:has(.pills) .sumbtn { top:0; bottom:auto; }
.pills { display:flex; flex-wrap:wrap; gap:8px; padding-right:36px; }
.spill { display:flex; align-items:center; gap:6px; border-radius:999px; padding:7px 12px 7px 9px; font-size:13px; font-weight:600; white-space:nowrap; --mdc-icon-size:18px; }
.spill.mute { opacity:.6; }
.spill.ok ha-icon { color:#34c759; }
.spill.alert { background:rgba(255,69,58,.3); }
.spill.alert ha-icon { color:#ff6961; }
.spill.warm ha-icon { color:#ff9f0a; }
.spill.blue ha-icon, .stile.blue ha-icon { color:#4da3ff; }
.spill.yellow ha-icon { color:#ffd978; }
.spill.lit { background:linear-gradient(100deg in oklab, var(--c1), var(--c2), var(--c3), var(--c4)); text-shadow:0 1px 3px rgba(0,0,0,.22); }
.sumwrap:has(.summary) .sumbtn { bottom:auto; top:-6px; }
.stile { border-radius:14px; padding:12px 14px; min-height:92px; display:flex; flex-direction:column; justify-content:flex-end; position:relative; --mdc-icon-size:24px; transition:background .6s, --c1 .8s ease, --c2 .8s ease, --c3 .8s ease, --c4 .8s ease; }
.stile ha-icon { position:absolute; top:12px; left:14px; opacity:.9; }
.stile .sv { font-size:19px; font-weight:700; line-height:1.15; }
.stile .sl { font-size:12px; opacity:.65; margin-top:2px; }
.stile.mute ha-icon { opacity:.5; }
.stile.ok ha-icon { color:#34c759; }
.stile.alert { background:rgba(255,69,58,.28); }
.stile.alert ha-icon { color:#ff6961; }
.stile.warm ha-icon { color:#ff9f0a; }
.stile.lit { background:linear-gradient(100deg in oklab, var(--c1), var(--c2), var(--c3), var(--c4)); text-shadow:0 1px 3px rgba(0,0,0,.22); }
.section { font-size:11px; font-weight:700; letter-spacing:1.6px; text-transform:uppercase; color:rgba(255,255,255,.5); margin:22px 4px 10px; }
.list { display:grid; grid-template-columns:repeat(auto-fill,minmax(300px,1fr)); gap:12px; }

.card { position:relative; border-radius:14px; padding:14px 16px 6px; overflow:hidden; cursor:pointer; transition:transform .15s; user-select:none; -webkit-user-select:none; }
.card:active:not(:has(.dim:active)) { transform:scale(.98); }
.card.glass { background:linear-gradient(100deg, var(--c1), var(--c2), var(--c3), var(--c4)); background:linear-gradient(100deg in oklab, var(--c1), var(--c2), var(--c3), var(--c4)); border:0; box-shadow:0 1px 2px rgba(0,0,0,.12), 0 4px 10px rgba(0,0,0,.1), inset 0 1px 0 rgba(255,255,255,.2), inset 0 -2px 4px rgba(0,0,0,.06);
  transition:--c1 .8s ease, --c2 .8s ease, --c3 .8s ease, --c4 .8s ease, transform .15s; }
.card.glass.dragging { transition:none; }
.card.lit { text-shadow:0 1px 3px rgba(0,0,0,.22); }
.card::before { content:""; position:absolute; inset:0; background:linear-gradient(180deg,rgba(255,255,255,.08),rgba(0,0,0,.14)); pointer-events:none; opacity:0; transition:opacity .6s; }
.card.lit::before { opacity:1; }
.card > * { position:relative; z-index:1; }
.card.rhead { position:sticky; top:0; z-index:5; margin:calc(-1 * max(16px, env(safe-area-inset-top))) -16px 16px; border-radius:0 0 8px 8px; padding:calc(max(16px, env(safe-area-inset-top)) + 4px) 20px 4px; }
.card.rhead.nodim { padding-bottom:26px; }
.card.rhead .name { font-size:22px; font-weight:700; }
.card.rhead .sub { display:none; }
.card.rhead .row { gap:12px; margin-bottom:6px; }
.card.rhead .dim { margin:0 -4px 6px; }
.rb { width:40px; height:40px; border-radius:50%; border:0; background:rgba(0,0,0,.22); color:#fff; display:flex; align-items:center; justify-content:center; flex:none; cursor:pointer; --mdc-icon-size:22px; padding:0; transition:background .3s, scale .2s; text-shadow:none; }
.rb:active { scale:.92; }
.rb.rpill { width:auto; border-radius:999px; padding:0 14px; gap:6px; font:inherit; font-size:15px; font-weight:600; --mdc-icon-size:18px; }
.sechead { display:flex; align-items:center; justify-content:space-between; }
.vtoggle { width:34px; height:28px; border:0; border-radius:9px; background:rgba(255,255,255,.1); color:#fff; display:flex; align-items:center; justify-content:center; cursor:pointer; padding:0; letter-spacing:0; --mdc-icon-size:18px; transition:background .3s, scale .2s; }
.vtoggle:active { scale:.92; }
.llist { display:block; }
.lgrid { display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:10px; }
.card.tcard { padding:12px; min-height:136px; display:flex; flex-direction:column; -webkit-touch-callout:none; }
.vshade, .vbar { position:absolute !important; left:0; right:0; opacity:0; pointer-events:none; }
.vshade { top:0; height:calc((1 - var(--vp, 1)) * 100%); background:rgba(25,20,30,.55); transition:opacity .25s; }
.vbar { left:10px; right:10px; top:calc((1 - var(--vp, 1)) * 100%); height:6px; margin-top:-3px; border-radius:3px; background:#fff; box-shadow:0 0 6px rgba(0,0,0,.35); transition:opacity .25s; }
.card.vdrag .vshade, .card.vdrag .vbar { opacity:1; }
.card.vdrag .switch { opacity:0; }
.card.tcard .switch { transition:background .2s, opacity .25s; }
.card.vdrag { transform:scale(1.03); }
.card.tcard .row { display:grid; grid-template-columns:1fr auto; grid-template-areas:"ico ico" "gr gr" "sw sw"; grid-template-rows:auto 1fr auto; gap:8px 4px; align-items:start; justify-items:center; text-align:center; flex:1; }
.card.tcard .ico { grid-area:ico; }
.card.tcard .switch { grid-area:sw; justify-self:center; align-self:end; width:40px; height:24px; border-radius:12px; }
.card.tcard .switch::after { width:20px; height:20px; }
.card.tcard .switch.on::after { transform:translateX(16px); }
.card.tcard .grow { grid-area:gr; min-width:0; align-self:center; position:relative; width:100%; }
.card.tcard .name { font-size:14px; line-height:1.2; overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; white-space:normal; overflow-wrap:break-word; hyphens:auto; -webkit-hyphens:auto; }
.card.tcard .sub { font-size:12px; position:absolute; left:0; right:0; top:100%; }
.card.tcard:not(.vdrag) .sub { visibility:hidden; }
.card.tcard.glass { background:linear-gradient(rgba(25,20,30,var(--dk)), rgba(25,20,30,var(--dk))), linear-gradient(100deg in oklab, var(--c1), var(--c2), var(--c3), var(--c4)); transition:--dk .5s ease, --c1 .8s ease, --c2 .8s ease, --c3 .8s ease, --c4 .8s ease, transform .15s; }
.card.tcard.lit { --dk:calc((1 - var(--p)) * .6); }
.card.nodim { padding-bottom:14px; }
.card .chev { --mdc-icon-size:26px; opacity:.5; margin-right:4px; flex:none; }
.dim { height:34px; margin:2px -4px 0; display:flex; align-items:center; touch-action:pan-y; }
.track b { touch-action:none; cursor:grab; }
.track b::before { content:""; position:absolute; inset:-12px; border-radius:50%; }
.track { position:relative; width:100%; height:6px; border-radius:3px; background:rgba(0,0,0,.28); box-shadow:inset 0 1px 2px rgba(0,0,0,.16), 0 1px 0 rgba(255,255,255,.1); }
.track i { transition:width .5s cubic-bezier(.2,.8,.2,1), opacity .4s; position:absolute; left:0; top:0; bottom:0; border-radius:3px; background:rgba(255,255,255,.5); }
.track b { transition:left .5s cubic-bezier(.2,.8,.2,1), opacity .4s; position:absolute; top:50%; width:22px; height:22px; margin:-11px 0 0 -11px; border-radius:50%; background:#fff; box-shadow:0 1px 1px rgba(0,0,0,.1), 0 2px 4px rgba(0,0,0,.14), inset 0 -2px 3px rgba(0,0,0,.05); }
.card:not(.lit) .track { background:rgba(255,255,255,.14); }
.card:not(.lit) .track b, .card:not(.lit) .track i { opacity:0; }
.shade, .bar { position:absolute !important; pointer-events:none; opacity:0; transition:opacity .25s ease; }
.card.dragging .shade { opacity:1; }
.bar { display:none; }
.shade { top:0; bottom:0; right:0; left:calc(var(--p) * (100% - 18px) + 12px); background:rgba(25,20,30,.55); }
.bar { top:8px; bottom:8px; width:6px; border-radius:3px; background:#fff; box-shadow:0 0 6px rgba(0,0,0,.35); left:calc(var(--p) * (100% - 18px) + 6px); }
.card .switch { transition:opacity .25s ease, background .3s; }
.card.dragging .switch { opacity:0; }
.track { transition:background .25s, box-shadow .25s; }
.track b { transition:left .5s cubic-bezier(.2,.8,.2,1), opacity .4s, width .3s cubic-bezier(.2,.8,.2,1), height .3s cubic-bezier(.2,.8,.2,1), margin .3s cubic-bezier(.2,.8,.2,1), border-radius .3s, transform .3s cubic-bezier(.2,.8,.2,1); }
.card.dragging .track { background:transparent; box-shadow:none; }
.card.dragging .track i { opacity:0; transition:opacity .2s; }
.card.dragging .track b { opacity:1; width:6px; height:calc(var(--ch) - 16px); margin:calc(var(--ch) / -2 + 8px) 0 0 -3px; border-radius:3px; transform:translateY(var(--dy)); box-shadow:0 0 6px rgba(0,0,0,.35); transition:width .3s cubic-bezier(.2,.8,.2,1), height .3s cubic-bezier(.2,.8,.2,1), margin .3s cubic-bezier(.2,.8,.2,1), border-radius .3s, transform .3s cubic-bezier(.2,.8,.2,1), opacity .3s; }
.card.dragging { transform:none; }
.sub { transition:opacity .15s; }
.sub.swap { opacity:0; }
.enter { animation:enter .35s cubic-bezier(.2,.8,.2,1); }
.enter-fwd { animation:slideFwd .38s cubic-bezier(.2,.8,.2,1); }
.enter-back { animation:slideBack .38s cubic-bezier(.2,.8,.2,1); }
@keyframes slideFwd { from { opacity:0; transform:translateX(32px); } to { opacity:1; transform:none; } }
@keyframes slideBack { from { opacity:0; transform:translateX(-32px); } to { opacity:1; transform:none; } }
.inner.swiping { transition:none; will-change:transform; }
.inner.settle { transition:transform .25s cubic-bezier(.2,.8,.2,1), opacity .25s; }
@keyframes enter { from { opacity:0; transform:translateY(8px); } to { opacity:1; transform:none; } }
.switch { transition:background .3s; }
.row { display:flex; align-items:center; gap:12px; }
.ico { width:30px; height:30px; display:flex; align-items:center; justify-content:center; --mdc-icon-size:26px; flex:none; }
.grow { flex:1; min-width:0; }
.name { font-size:15.5px; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.sub { font-size:12.5px; opacity:.78; margin-top:1px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }

.switch { width:46px; height:28px; border-radius:14px; background:rgba(120,120,128,.42); position:relative; border:0; padding:0; flex:none; cursor:pointer; transition:background .2s; }
.switch::after { content:""; position:absolute; top:2px; left:2px; width:24px; height:24px; border-radius:50%; background:#fff; box-shadow:0 2px 5px rgba(0,0,0,.35); transition:transform .3s cubic-bezier(.3,1.3,.5,1); }
.switch.on { background:rgba(255,255,255,.38); }
.glass .switch.on { background:#34c759; }
.lit .switch.on { background:rgba(0,0,0,.3); }
.switch.on::after { transform:translateX(18px); }

.slider { -webkit-appearance:none; appearance:none; width:100%; height:26px; border-radius:13px; margin:0; outline:none; display:block; cursor:pointer;
  background:linear-gradient(90deg,rgba(255,255,255,.88) var(--v,0%),rgba(255,255,255,.2) var(--v,0%)); box-shadow:inset 0 1px 2px rgba(0,0,0,.16), 0 1px 0 rgba(255,255,255,.07); }
.slider::-webkit-slider-thumb { -webkit-appearance:none; width:4px; height:16px; margin-right:6px; border-radius:2px; background:rgba(0,0,0,.4); }
.slider::-moz-range-thumb { width:4px; height:16px; border:0; border-radius:2px; background:rgba(0,0,0,.4); }
.slider.thin { height:20px; border-radius:10px; }

.fcards { display:flex; gap:10px; overflow-x:auto; scrollbar-width:none; scroll-snap-type:x proximity; scroll-padding:0 16px; overscroll-behavior-x:contain; -webkit-overflow-scrolling:touch; margin:20px -16px 0; padding:2px 16px 4px; }
.fcard { scroll-snap-align:start; flex:0 0 auto; min-width:84px; height:78px; border-radius:14px; color:#fff; font:600 13px inherit; font-family:inherit; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:6px; cursor:pointer; --mdc-icon-size:26px; opacity:.65; transition:opacity .3s, background .3s, transform .2s; padding:0 14px; }
.fcard.on { opacity:1; background:rgba(255,255,255,.24); border-color:rgba(255,255,255,.35); }
.fcard:active { transform:scale(.96); }
.kv { display:flex; justify-content:space-between; gap:12px; font-size:13px; padding:9px 0 0; margin-top:10px; border-top:1px solid rgba(255,255,255,.08); }
.kv span { opacity:.6; } .kv b { font-weight:500; text-align:right; }
.avatar { width:46px; height:46px; border-radius:50%; background:rgba(255,255,255,.14) center/cover; display:flex; align-items:center; justify-content:center; font-weight:700; font-size:18px; flex:none; border:2px solid transparent; }
.avatar.home { border-color:#34c759; }
.lnk { display:inline-flex; align-items:center; gap:4px; margin-top:10px; font-size:13px; color:#64b5ff; text-decoration:none; --mdc-icon-size:16px; }
.abtns { display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; }
.abtn { border:0; background:rgba(255,255,255,.16); color:#fff; height:40px; padding:0 14px; border-radius:20px; font:600 14px inherit; font-family:inherit; display:inline-flex; align-items:center; gap:6px; cursor:pointer; --mdc-icon-size:18px; transition:background .3s, opacity .3s; }
.abtn.on { background:rgba(255,255,255,.9); color:#111; }
.abtn[disabled] { opacity:.4; pointer-events:none; }
.alertbg { background:rgba(255,69,58,.2); }
.code { width:100%; box-sizing:border-box; margin-top:12px; height:40px; border-radius:12px; border:1px solid rgba(255,255,255,.14); background:rgba(0,0,0,.25); color:#fff; font:500 16px inherit; font-family:inherit; padding:0 12px; outline:none; letter-spacing:3px; }
.echart { padding:14px; }
.ecap { font-size:13px; opacity:.75; margin-bottom:10px; min-height:18px; }
.ebars { display:flex; align-items:flex-end; gap:2px; height:130px; }
.ebar { flex:1; height:100%; display:flex; flex-direction:column; align-items:center; cursor:pointer; min-width:0; }
.eb { flex:1; width:100%; position:relative; min-height:0; }
.eb i { display:block; position:absolute; left:0; right:0; bottom:0; border-radius:3px 3px 1px 1px; background:linear-gradient(180deg,#ffb86c,#ff7a45); opacity:.7; transition:height .5s cubic-bezier(.2,.8,.2,1), opacity .2s; }
.ebar.today i { opacity:1; } .ebar.sel i { opacity:1; box-shadow:0 0 0 1.5px #fff; }
.ebar.nodata { cursor:default; } .ebar.nodata .eb i { background:rgba(255,255,255,.1); height:3px !important; border-radius:2px; opacity:1; }
.ebar span { height:14px; font-size:9px; opacity:.55; margin-top:4px; white-space:nowrap; }
.apbar { height:5px; border-radius:3px; background:rgba(255,255,255,.14); margin-top:12px; overflow:hidden; } .apbar i { display:block; height:100%; border-radius:3px; background:linear-gradient(90deg,#64d2ff,#5e9bff); transition:width .6s; }
.apon .ico { color:#64d2ff; } .sub.warn { color:#ffb340; }
.whero { display:flex; align-items:center; gap:18px; --mdc-icon-size:64px; padding:18px; }
.wt { font-size:46px; font-weight:700; line-height:1; }
.wstats { border-radius:14px; display:grid; grid-template-columns:1fr 1fr; gap:14px 10px; padding:14px; margin-bottom:6px; }
.wstat { display:flex; align-items:center; gap:10px; --mdc-icon-size:22px; } .wstat b { display:block; font-size:15px; } .wstat span { font-size:12px; opacity:.6; }
.hours { border-radius:14px; display:flex; gap:4px; overflow-x:auto; scrollbar-width:none; padding:12px 8px; }
.hr { flex:0 0 58px; display:flex; flex-direction:column; align-items:center; gap:6px; font-size:12px; --mdc-icon-size:26px; } .hr b { font-size:15px; }
.days { border-radius:14px; padding:4px 14px; }
.day { display:flex; align-items:center; gap:8px; height:46px; --mdc-icon-size:24px; font-size:14px; }
.day + .day { border-top:1px solid rgba(255,255,255,.07); }
.dn { width:44px; font-weight:600; } .pp { width:34px; font-size:12px; color:#64b5ff; } .tl, .th { width:30px; text-align:right; } .tl { opacity:.6; }
.rng { position:relative; flex:1; height:5px; border-radius:3px; background:rgba(255,255,255,.14); } .rng i { position:absolute; top:0; bottom:0; border-radius:3px; background:linear-gradient(90deg,#64b5ff,#ffb347); }
.attr { font-size:11px; opacity:.4; text-align:center; margin:14px 0; }
.chips { display:flex; flex-wrap:wrap; gap:8px; margin:0 0 16px; }
.chip { display:flex; align-items:center; gap:5px; padding:6px 11px; border-radius:999px; font-size:13px; font-weight:500; --mdc-icon-size:16px; }
.chip.alert { background:rgba(255,159,10,.28); border-color:rgba(255,159,10,.5); }

.menubtn { position:absolute; z-index:6; top:max(16px,env(safe-area-inset-top)); right:16px; width:38px; height:38px; border-radius:50%; border:0; color:#fff; display:flex; align-items:center; justify-content:center; cursor:pointer; --mdc-icon-size:22px; padding:0; }
.app:not(.home) .menubtn { opacity:0; visibility:hidden; pointer-events:none; }
.menubtn { transition:opacity .25s, visibility 0s, scale .2s; }
.app:not(.home) .menubtn { transition:opacity .25s, visibility 0s .25s; }
.app:not(.home) .menu { display:none; }
.menu { position:absolute; z-index:7; top:calc(max(16px,env(safe-area-inset-top)) + 46px); right:16px; min-width:210px; border-radius:16px; padding:6px; background:rgba(44,45,52,.98) !important; opacity:0; visibility:hidden; transform:translateY(-6px) scale(.96); transform-origin:top right; transition:opacity .22s, transform .3s cubic-bezier(.2,.8,.2,1), visibility 0s .3s; }
.menu.open { opacity:1; visibility:visible; transform:none; transition:opacity .22s, transform .3s cubic-bezier(.2,.8,.2,1); }
.menu button { display:flex; align-items:center; gap:12px; width:100%; border:0; background:none; color:#fff; font:500 15px inherit; font-family:inherit; padding:12px; border-radius:11px; cursor:pointer; text-align:left; --mdc-icon-size:20px; transition:background .2s; }
.menu button:active { background:rgba(255,255,255,.14); }
.inner > h1 { padding-right:48px; }
.head { display:flex; align-items:center; gap:10px; margin:6px 0 10px; }
.back { width:38px; height:38px; border-radius:50%; border:0; color:#fff; font-size:22px; cursor:pointer; display:flex; align-items:center; justify-content:center; --mdc-icon-size:22px; flex:none; }
.head h1 { margin:0; font-size:30px; }

.dev { border-radius:14px; padding:12px 14px; margin-bottom:10px; }
.dev .slider { margin-top:10px; }
.dev .ico { cursor:pointer; }
.btns { display:flex; gap:8px; align-items:center; }
.radbtn { display:flex; justify-content:space-between; align-items:center; width:100%; margin-top:10px; padding:9px 0 0; border:0; border-top:1px solid rgba(255,255,255,.08); background:none; color:inherit; font:inherit; font-size:13px; opacity:.7; cursor:pointer; }
.radbtn ha-icon { --mdc-icon-size:18px; transition:transform .2s; }
.dev.open .radbtn ha-icon { transform:rotate(180deg); }
.rads { display:none; }
.dev.open .rads { display:block; }
.rad { display:flex; justify-content:space-between; gap:12px; padding:8px 0; font-size:14px; cursor:pointer; }
.rad b { font-weight:500; }
.ico.heating { color:#ff9f0a; }
.btn { border:0; background:rgba(255,255,255,.16); color:#fff; min-width:38px; height:38px; border-radius:19px; font:600 16px inherit; font-family:inherit; cursor:pointer; display:flex; align-items:center; justify-content:center; padding:0 10px; --mdc-icon-size:22px; }
.btn.big { background:#fff; color:#111; width:46px; height:46px; border-radius:50%; --mdc-icon-size:26px; }
.media { display:flex; gap:14px; align-items:center; }
.art { width:64px; height:64px; border-radius:12px; background:rgba(255,255,255,.12) center/cover; flex:none; display:flex; align-items:center; justify-content:center; --mdc-icon-size:30px; }
.mcard { position:relative; overflow:hidden; }
.mcard::before { content:""; position:absolute; inset:-30px; background:var(--art) center/cover; filter:blur(36px) saturate(1.5); opacity:0; transition:opacity .8s; pointer-events:none; }
.mcard.hasart::before { opacity:.38; }
.mcard > * { position:relative; }
.mcard.unav { opacity:.55; }
.mcard .vol { margin-top:10px; gap:8px; }
.mcard .vol ha-icon { --mdc-icon-size:18px; opacity:.7; }
.mstack { display:flex; flex-direction:column; gap:10px; margin-bottom:16px; }
.mstack > .mcard { margin-bottom:0; }
.mini { padding:0; }
.mini .mhead { padding:10px 12px; cursor:pointer; }
.mini .media { gap:12px; }
.mini .art { width:44px; height:44px; border-radius:10px; --mdc-icon-size:22px; }
.mini .name { font-size:15px; }
.btn.small { min-width:34px; height:34px; border-radius:17px; padding:0; }
.mchev { --mdc-icon-size:22px; opacity:.6; transition:rotate .4s cubic-bezier(.2,.8,.2,1); flex:none; }
.mini.open .mchev { rotate:180deg; }
.mx { display:grid; grid-template-rows:0fr; opacity:0; transition:grid-template-rows .45s cubic-bezier(.2,.8,.2,1), opacity .3s; }
.mx > div { overflow:hidden; min-height:0; padding:0 14px; }
.mini.open .mx { grid-template-rows:1fr; opacity:1; }
.mini.open .mx > div { padding-bottom:12px; }
.mini .mctl { margin-top:2px; }
.btn.dim0 { opacity:.6; }
.gchip { display:inline-flex; align-items:center; gap:6px; margin-top:12px; border:0; border-radius:999px; padding:6px 12px 6px 9px; background:rgba(255,255,255,.12); color:#fff; font:600 13px inherit; font-family:inherit; cursor:pointer; --mdc-icon-size:16px; max-width:100%; transition:background .3s, scale .2s; }
.gchip span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gchip.on { background:rgba(10,132,255,.32); }
.gchip:active { scale:.95; }
.gchip + .gchip { margin-left:8px; }
.rtop, .rrow { display:flex; justify-content:space-around; margin:8px 0 14px; }
.dpad { display:grid; grid-template-columns:repeat(3,72px); grid-auto-rows:72px; gap:8px; justify-content:center; margin:6px 0 14px; padding:8px; border-radius:50px; }
.rk { width:60px; height:60px; border:0; border-radius:50%; background:rgba(255,255,255,.12); color:#fff; display:flex; align-items:center; justify-content:center; cursor:pointer; --mdc-icon-size:28px; padding:0; transition:scale .15s, background .15s; }
.rk:active { scale:.9; background:rgba(255,255,255,.28); }
.dpad .rk { width:72px; height:72px; }
.dpad .rk.ok { background:rgba(255,255,255,.2); }
.app.light .rk { background:rgba(0,0,0,.07); color:#1c1c1e; }
.sheet.gs { max-height:80vh; overflow:auto; }
.grow2 { display:flex; align-items:center; gap:12px; width:100%; border:0; border-radius:14px; padding:12px; margin-bottom:6px; background:rgba(255,255,255,.07); color:#fff; font:500 15px inherit; font-family:inherit; text-align:left; cursor:pointer; --mdc-icon-size:22px; transition:background .3s, scale .2s; }
.grow2:active { scale:.97; }
.grow2.on { background:rgba(10,132,255,.28); }
.grow2 .gn { flex:none; }
.grow2 .gs { flex:1; min-width:0; opacity:.6; font-size:13px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gcheck { margin-left:auto; width:24px; height:24px; border-radius:50%; border:2px solid rgba(255,255,255,.3); display:flex; align-items:center; justify-content:center; flex:none; --mdc-icon-size:16px; transition:background .3s, border-color .3s; }
.gcheck ha-icon { opacity:0; scale:.5; transition:opacity .25s, scale .3s cubic-bezier(.2,.8,.2,1); }
.grow2.on .gcheck { background:#0a84ff; border-color:#0a84ff; }
.grow2.on .gcheck ha-icon { opacity:1; scale:1; }
.kok.leave { margin-top:10px; background:rgba(255,255,255,.12); color:#fff; }
.mctl { display:flex; justify-content:center; gap:18px; margin:12px 0 4px; align-items:center; }
.target { font-size:22px; font-weight:600; min-width:64px; text-align:center; }

.hbtn { margin-left:auto; }
.app.pk { background:radial-gradient(ellipse 90% 55% at 50% 38%, #46423b 0%, #1a1a1e 62%, #121316 100%); }
.pkwrap { display:flex; flex-direction:column; min-height:calc(100dvh - 40px); }
.pktop { display:flex; align-items:center; justify-content:space-between; margin:4px 0 6px; }
.pktop .t { font-size:15px; font-weight:600; opacity:.9; }
.pktop .back { background:rgba(255,255,255,.12); }
.wheelrow { display:flex; gap:12px; align-items:center; justify-content:center; flex:1; padding:8px 0 20px; }
.wheel { position:relative; flex:1; aspect-ratio:1; max-width:440px; }
.disc { position:absolute; inset:0; border-radius:50%; box-shadow:0 14px 40px rgba(0,0,0,.55); }
.disc.color { background:radial-gradient(circle closest-side, #fff, rgba(255,255,255,0)), conic-gradient(#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00); }
.bulb { position:absolute; width:0; height:0; touch-action:none; cursor:grab; user-select:none; -webkit-user-select:none;
  transition:left .5s cubic-bezier(.2,.8,.2,1), top .5s cubic-bezier(.2,.8,.2,1), opacity .35s, filter .35s; }
.bulb.drag { transition:none; z-index:6; }
.pin { position:absolute; left:-22px; top:-53px; width:44px; height:44px; border-radius:50% 50% 50% 0; transform:rotate(-45deg); background:var(--bc);
  box-shadow:0 4px 12px rgba(0,0,0,.4); display:flex; align-items:center; justify-content:center; transition:background .5s, transform .35s, box-shadow .3s, width .35s, height .35s, left .35s, top .35s, border-radius .35s; touch-action:none; }
.pin .in { transform:rotate(45deg); color:var(--ic,#fff); --mdc-icon-size:22px; font:700 18px/1 inherit; font-family:inherit; text-shadow:0 1px 3px rgba(0,0,0,.35); display:flex; }
.bulb.drag .pin { transform:rotate(-45deg) scale(1.12); transition:none; }
.bulb.sel .pin { box-shadow:0 0 0 3px #fff, 0 4px 14px rgba(0,0,0,.5); }
.bulb.sel { z-index:4; }
.bulb.off .pin { opacity:.85; }
.bulb.unsel { opacity:.6; }
.bulb.dot .pin { width:16px; height:16px; left:-8px; top:-8px; border-radius:50%; transform:none; border:2px solid rgba(255,255,255,.9); box-shadow:0 2px 6px rgba(0,0,0,.4); }
.bulb.dot .pin .in { display:none; }
.bulb.dot .pin::after { content:""; position:absolute; inset:-14px; border-radius:50%; }
.bulb.dot.drag .pin { transform:scale(1.4); }
.bulb.dis { opacity:.42; filter:saturate(.25); }
.bulb.dis.sel { opacity:.7; }
.vs { position:relative; flex:none; width:52px; height:min(300px,60vw); border-radius:26px; background:rgba(255,255,255,.14); box-shadow:inset 0 1px 3px rgba(0,0,0,.18), 0 1px 0 rgba(255,255,255,.06); overflow:hidden; touch-action:none; cursor:pointer; transition:opacity .3s, width .3s; }
.vs.hide { opacity:0; width:0; pointer-events:none; margin-left:-12px; }
.vs i { position:absolute; left:0; right:0; bottom:0; background:rgba(255,255,255,.92); transition:height .45s cubic-bezier(.2,.8,.2,1); }
.vs.drag i { transition:none; }
.vs ha-icon { position:absolute; bottom:14px; left:50%; margin-left:-12px; color:#333; --mdc-icon-size:24px; pointer-events:none; }
.pkbar { display:flex; align-items:center; gap:10px; margin-bottom:12px; }
.mbtn { width:38px; height:38px; border-radius:50%; border:3px solid rgba(255,255,255,.18); padding:0; cursor:pointer; transition:transform .25s, border-color .25s; }
.mbtn.on { border-color:#fff; transform:scale(1.12); }
.mbtn.c { background:conic-gradient(#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00); }
.mbtn.w { background:linear-gradient(180deg,#ffa23a,#fff3dc 55%,#bfe3ff); }
.pill { margin-left:auto; height:38px; padding:0 16px; border-radius:19px; border:0; background:rgba(255,255,255,.12); color:#fff; font:600 13px inherit; font-family:inherit; display:flex; align-items:center; gap:6px; cursor:pointer; --mdc-icon-size:20px; }
.pill.first { margin-left:auto; } .pill + .pill { margin-left:0; }
.tiles { display:flex; gap:8px; overflow-x:auto; scrollbar-width:none; padding:2px 0 6px; margin:0 -16px; padding-left:16px; padding-right:16px; }
.tile { flex:0 0 96px; height:112px; border-radius:12px; background:linear-gradient(rgba(28,28,30,var(--ov)),rgba(28,28,30,var(--ov))), linear-gradient(100deg in oklab, var(--c1), var(--c2), var(--c3), var(--c4)); border:2px solid transparent; padding:10px 8px 10px; display:flex; flex-direction:column; align-items:center; justify-content:space-between; text-align:center; cursor:pointer; --ov:.55; transition:--ov .6s ease, border-color .3s, --c1 .8s ease, --c2 .8s ease, --c3 .8s ease, --c4 .8s ease; --mdc-icon-size:24px; }
.tile.on { --ov:0; }
.tile { background-origin:border-box; }
.tile.sel { border-color:#f3e9c8; }
.tile .n { font-size:12px; line-height:1.2; max-height:30px; overflow:hidden; }
.tile .switch { width:44px; height:26px; border-radius:13px; }
.tile .switch::after { width:22px; height:22px; }
.tile .switch.on::after { transform:translateX(18px); }
@keyframes rise { from { opacity:0; transform:translateY(10px); } to { opacity:1; transform:none; } }
@keyframes sheetUp { from { transform:translateY(100%); } to { transform:none; } }
@keyframes fadeIn { from { opacity:0; } to { opacity:1; } }
.list > *, .summary > *, .pills > *, .fcards > *, .section, .dev, .wstats, .hours, .days { animation:rise .45s cubic-bezier(.2,.8,.2,1) backwards; }
.list > *:nth-child(2), .summary > *:nth-child(2), .pills > *:nth-child(2), .fcards > *:nth-child(2) { animation-delay:.04s; }
.list > *:nth-child(3), .summary > *:nth-child(3), .pills > *:nth-child(3), .fcards > *:nth-child(3) { animation-delay:.08s; }
.list > *:nth-child(n+4), .summary > *:nth-child(n+4), .pills > *:nth-child(n+4), .fcards > *:nth-child(n+4) { animation-delay:.12s; }
.stile:active, .spill:active, .fcard:active, .abtn:active, .btn:active, .back:active, .kkey:active, .chip[data-more]:active, .tabbar button:active { scale:.95; }
.chip[data-more] { transition:scale .2s cubic-bezier(.2,.8,.2,1); }
.stile, .spill, .fcard, .abtn, .btn, .back, .kkey { transition:scale .2s cubic-bezier(.2,.8,.2,1), background .3s, opacity .3s, border-color .3s, --c1 .8s ease, --c2 .8s ease, --c3 .8s ease, --c4 .8s ease; }
.sheetbg { position:fixed; inset:0; z-index:50; background:rgba(0,0,0,.5); backdrop-filter:blur(6px); -webkit-backdrop-filter:blur(6px); display:flex; align-items:flex-end; justify-content:center; animation:fadeIn .25s ease; }
.sheet { width:100%; max-width:420px; border-radius:24px 24px 0 0; background:rgba(40,41,48,.92); padding:22px 24px calc(24px + env(safe-area-inset-bottom)); animation:sheetUp .4s cubic-bezier(.2,.8,.2,1); box-sizing:border-box; }
.sheett { font-size:20px; font-weight:700; text-align:center; }
.dots { display:flex; justify-content:center; gap:14px; margin:18px 0 20px; min-height:14px; }
.dots i { width:13px; height:13px; border-radius:50%; border:1.5px solid rgba(255,255,255,.6); transition:background .2s, transform .2s; }
.dots i.f { background:#fff; transform:scale(1.1); }
.kgrid { display:grid; grid-template-columns:repeat(3,72px); gap:14px 22px; justify-content:center; }
.kkey { width:72px; height:72px; border-radius:50%; border:0; background:rgba(255,255,255,.14); color:#fff; font:500 28px inherit; font-family:inherit; cursor:pointer; display:flex; align-items:center; justify-content:center; --mdc-icon-size:24px; }
.kkey.fn { background:transparent; }
.kok { width:100%; margin-top:20px; height:48px; border:0; border-radius:24px; background:#fff; color:#111; font:600 16px inherit; font-family:inherit; cursor:pointer; transition:opacity .3s; }
.kok[disabled] { opacity:.35; pointer-events:none; }
.app.light { color:#1c1c1e; background:linear-gradient(180deg,#f6f6f9,#e6e7ec 60%); }
.skel.light { background:linear-gradient(180deg,#f6f6f9,#e6e7ec 60%); }
.app.light .glass:not(.lit) { background:rgba(255,255,255,.78); border-color:rgba(0,0,0,.05); box-shadow:0 1px 2px rgba(0,0,0,.06), 0 6px 16px rgba(0,0,0,.07), inset 0 1px 0 rgba(255,255,255,.9); }
.app.light .card.glass:not(.lit) { --c1:#fff; --c2:#fff; --c3:#fff; --c4:#fff; background:#fff; box-shadow:0 1px 2px rgba(0,0,0,.08), 0 8px 20px rgba(0,0,0,.08), inset 0 1px 0 #fff, inset 0 -2px 3px rgba(0,0,0,.03); }
.app.light .card.tcard.glass:not(.lit) { background:#fff; }
.app.light .card:not(.lit) .track { background:rgba(0,0,0,.08); box-shadow:inset 0 2px 3px rgba(0,0,0,.18), 0 1px 0 #fff; }
.app.light .section { color:rgba(0,0,0,.45); }
.app.light .stile.lit, .app.light .spill.lit, .app.light .card.lit, .app.light .card.lit .switch.on { color:#fff; }
.app.light .back, .app.light .menubtn, .app.light .vtoggle, .app.light .fcard, .app.light .menu button, .app.light .sumbtn, .app.light .tabs button.on, .app.light .abtn, .app.light .btn { color:#1c1c1e; }
.app.light .card.lit .rb, .app.light .card.lit .ico, .app.light .card.lit .name { color:#fff; }
.app.light .vtoggle, .app.light .sumbtn, .app.light .btn, .app.light .abtn { background:rgba(0,0,0,.07); }
.app.light .fcard.on { background:rgba(0,0,0,.1); border-color:rgba(0,0,0,.12); }
.app.light .spill.mute, .app.light .stile.mute { opacity:.7; }
.app.light .menu { background:rgba(250,250,252,.98) !important; color:#1c1c1e; }
.app.light .menu button:active { background:rgba(0,0,0,.08); }
.app.light .tabbar { background:linear-gradient(180deg,rgba(255,255,255,.7),rgba(255,255,255,.45)); border-color:rgba(255,255,255,.8); box-shadow:0 8px 24px rgba(0,0,0,.14), 0 1px 3px rgba(0,0,0,.08), inset 0 1px 0 #fff; }
.app.light .tbind { background:rgba(0,0,0,.08); box-shadow:inset 0 1px 2px rgba(0,0,0,.1); }
.app.light .tabbar button { color:rgba(0,0,0,.45); }
.app.light .tabbar button.on { color:#1c1c1e; }
.app.light .sheet { background:rgba(250,250,252,.97); color:#1c1c1e; }
.app.light .kkey { background:rgba(0,0,0,.07); color:#1c1c1e; }
.app.light .dots i { border-color:rgba(0,0,0,.5); }
.app.light .dots i.f { background:#1c1c1e; }
.app.light .kok { background:#1c1c1e; color:#fff; }
.app.light .art { background:rgba(0,0,0,.07) center/cover; }
.app.light .chip { color:#1c1c1e; }
@keyframes fadeOut { to { opacity:0; } }
@keyframes sheetDown { to { transform:translateY(100%); } }
.swapout { opacity:0; transform:scale(.97); transition:opacity .14s ease-in, transform .14s ease-in; }
.swapin > * { animation:rise .4s cubic-bezier(.2,.8,.2,1) backwards; animation-delay:calc(var(--i, 0) * 30ms); }
.sheetbg.out { animation:fadeOut .22s ease forwards; pointer-events:none; }
.sheetbg.out .sheet { animation:sheetDown .22s cubic-bezier(.4,0,1,1) forwards; }
.skel { padding:max(16px,env(safe-area-inset-top)) 16px 32px; min-height:100vh; background:linear-gradient(180deg,#26272d,#15161a 60%); }
.skel i { display:block; height:92px; border-radius:14px; margin-bottom:12px; background:linear-gradient(100deg,rgba(255,255,255,.05) 30%,rgba(255,255,255,.12) 50%,rgba(255,255,255,.05) 70%) 0 0/300% 100%; animation:shimmer 1.4s linear infinite; }
.skel i.t { width:40%; height:38px; margin:8px 0 20px; }
@keyframes shimmer { from { background-position:100% 0; } to { background-position:-100% 0; } }
.tabbar { position:fixed; left:50%; bottom:calc(10px + env(safe-area-inset-bottom)); z-index:8; width:min(calc(100% - 32px), 420px); translate:-50% 0; display:flex; padding:5px; border-radius:34px; background:linear-gradient(180deg,rgba(255,255,255,.16),rgba(255,255,255,.06)); backdrop-filter:blur(22px) saturate(190%) brightness(1.05); -webkit-backdrop-filter:blur(22px) saturate(190%) brightness(1.05); border:1px solid rgba(255,255,255,.16); box-shadow:0 8px 28px rgba(0,0,0,.28), 0 1px 3px rgba(0,0,0,.2), inset 0 1px 0 rgba(255,255,255,.35), inset 0 -1px 0 rgba(255,255,255,.08), inset 0 0 14px rgba(255,255,255,.06); transition:transform .4s cubic-bezier(.2,.8,.2,1), opacity .3s; }
.tabbar.hide { transform:translateY(160%); opacity:0; pointer-events:none; }
.tbind { position:absolute; top:5px; bottom:5px; left:0; width:0; border-radius:30px; background:linear-gradient(180deg,rgba(255,255,255,.26),rgba(255,255,255,.12)); box-shadow:inset 0 1px 0 rgba(255,255,255,.4), 0 2px 8px rgba(0,0,0,.18); transition:left .45s cubic-bezier(.3,1.3,.5,1), width .45s cubic-bezier(.3,1.3,.5,1); pointer-events:none; }
.tabbar button { position:relative; flex:1; border:0; background:none; color:rgba(255,255,255,.62); font:600 10px inherit; font-family:inherit; display:flex; flex-direction:column; align-items:center; gap:2px; padding:7px 0 6px; border-radius:30px; cursor:pointer; --mdc-icon-size:24px; transition:color .25s, scale .2s cubic-bezier(.2,.8,.2,1); }
.tabbar button.on { color:#fff; }
.tabbar button[hidden] { display:none; }
@media (prefers-reduced-motion:reduce) { * { animation-duration:.01ms !important; transition-duration:.01ms !important; } }
.empty { text-align:center; opacity:.6; padding:40px 0; }
`;

const MP = { PAUSE: 1, VOLUME_SET: 4, PREV: 16, NEXT: 32, TURN_ON: 128, TURN_OFF: 256, PLAY: 16384 };
const mpFeat = (s, f) => ((s.attributes.supported_features || 0) & f) === f;
const isTV = (s) => s.attributes.device_class === "tv";
const isGroupable = (s) => Array.isArray(s.attributes.group_members);
// A Sonos soundbar playing the TV's audio reports source "TV" (or an x-sonos-htastream stream).
const tvAudio = (s) => s.state === "playing" && (s.attributes.source === "TV" || /^x-sonos-htastream/.test(s.attributes.media_content_id || ""));
const MP_RANK = { playing: 4, paused: 3, on: 3, idle: 2, standby: 1, off: 1, unavailable: 0 };

const KIOSK_ROOT = ":host{--header-height:0px !important} .header, ha-top-app-bar-fixed{display:none !important} #view, .container{min-height:100vh !important;padding-top:0 !important;margin-top:0 !important}";
const KIOSK_MAIN = "ha-sidebar{display:none !important} :host, ha-drawer{--mdc-drawer-width:0px !important}";

class GlassHomeCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    defineProps();
    this.shadowRoot.innerHTML = `<style>${STYLE}</style><div class="skel"><i class="t"></i><i></i><i></i><i></i></div>`;
    this._floor = "all";
    this._room = null;
    this._dragging = false;
    this._refs = null;
    this.shadowRoot.addEventListener("click", (e) => this._click(e));
    this.shadowRoot.addEventListener("input", (e) => this._input(e));
    this.shadowRoot.addEventListener("change", (e) => this._change(e));
    this.shadowRoot.addEventListener("pointerdown", (e) => {
      if (e.target.classList?.contains("slider")) this._dragging = true;
      this._holdDown(e);
      const dim = e.target.closest?.("[data-dim] b") && e.target.closest("[data-dim]");
      if (dim) this._dimStart(e, dim);
      const bulb = e.target.closest?.("[data-unit]");
      if (bulb) this._bulbStart(e, bulb);
      const vs = e.target.closest?.("[data-vs]");
      if (vs) this._vsStart(e, vs);
    });
    this.shadowRoot.addEventListener("touchmove", (e) => {
      if (!this._hold?.active) return;
      if (e.cancelable) e.preventDefault();
      this._holdMove(e.touches[0]);
    }, { passive: false });
    const touchEnd = () => { if (this._hold?.active) this._holdEnd(); };
    this.shadowRoot.addEventListener("touchend", touchEnd);
    this.shadowRoot.addEventListener("touchcancel", touchEnd);
    this.shadowRoot.addEventListener("contextmenu", (e) => { if (e.target.closest?.("[data-hold]")) e.preventDefault(); });
    this.shadowRoot.addEventListener("pointermove", (e) => { this._holdMove(e); this._dimMove(e); this._bulbMove(e); this._vsMove(e); });
    this.shadowRoot.addEventListener("pointerup", (e) => { this._holdEnd(e); this._dimEnd(e); this._bulbEnd(e); this._vsEnd(e); });
    this.shadowRoot.addEventListener("pointercancel", (e) => { if (e.pointerType !== "touch") this._holdEnd(e, true); this._dimEnd(e, true); this._bulbEnd(e, true); this._vsEnd(e); });
    window.addEventListener("pointerup", () => setTimeout(() => { this._dragging = false; }, 150));
    this._initSwipeBack();
    window.addEventListener("pagehide", () => this._saveView());
    document.addEventListener("visibilitychange", () => { if (document.hidden) this._saveView(); });
    window.addEventListener("popstate", (e) => { this._detail = e.state?.glassDetail || null; this._keypad = null; this._grp = null; this._src = null; this._rem = null; this._room = e.state?.glassRoom || null; this._picker = !!e.state?.glassPicker; this._refs = null; this._render(); });
  }

  connectedCallback() { this._syncKiosk(); this._native(true); }
  disconnectedCallback() { this._applyKiosk(false); this._native(false); this._saveView(); }

  // Kills the browser rubber-band and pull-to-refresh on every ancestor scroller.
  _native(on) {
    const els = [document.documentElement, document.body];
    for (let n = this, r; (r = n.getRootNode?.()) && r.host; n = r.host) els.push(r.host);
    for (const el of els) {
      if (on) { el._hsOv = el.style.overscrollBehavior; el.style.overscrollBehavior = "none"; }
      else if (el._hsOv !== undefined) el.style.overscrollBehavior = el._hsOv;
    }
  }

  _scroller() {
    for (let n = this; n;) {
      n = n.parentNode instanceof ShadowRoot ? n.parentNode.host : n.parentElement || (n === document.documentElement ? null : n.parentNode);
      if (n && n.nodeType === 1 && n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) return n;
    }
    return document.scrollingElement;
  }

  _scrollTop(y) { const sc = this._scroller(); if (y == null) return sc ? sc.scrollTop : 0; sc?.scrollTo?.(0, y); window.scrollTo(0, y); }

  // Left-edge swipe goes back: the view follows the finger and either commits (history.back) or springs back.
  _initSwipeBack() {
    const root = this.shadowRoot;
    let sw = null;
    const inner = () => root.querySelector(".inner");
    root.addEventListener("touchstart", (e) => {
      const t = e.touches[0], app = root.querySelector(".app");
      sw = null;
      if (e.touches.length !== 1 || t.clientX > 22 || !app || app.classList.contains("home") || app.classList.contains("tabv") || this._keypad || this._grp || this._hold) return;
      sw = { x: t.clientX, y: t.clientY, dx: 0, on: false, t: Date.now() };
    }, { passive: true });
    root.addEventListener("touchmove", (e) => {
      if (!sw) return;
      const t = e.touches[0], dx = t.clientX - sw.x, dy = t.clientY - sw.y;
      if (!sw.on) {
        if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { sw = null; return; }
        if (dx < 10) return;
        sw.on = true;
        inner().classList.remove("settle");
        inner().classList.add("swiping");
      }
      if (e.cancelable) e.preventDefault();
      sw.dx = Math.max(0, dx);
      inner().style.transform = `translateX(${sw.dx}px)`;
      inner().style.opacity = 1 - Math.min(sw.dx / 400, 0.5);
    }, { passive: false });
    const end = () => {
      const s = sw;
      sw = null;
      if (!s?.on) return;
      const el = inner();
      el.classList.remove("swiping");
      el.classList.add("settle");
      if (s.dx > 90 || s.dx / Math.max(1, Date.now() - s.t) > 0.5) {
        el.style.transform = `translateX(${window.innerWidth}px)`;
        el.style.opacity = 0;
        setTimeout(() => history.back(), 180);
      } else {
        el.style.transform = "";
        el.style.opacity = "";
        setTimeout(() => el.classList.remove("settle"), 260);
      }
    };
    root.addEventListener("touchend", end);
    root.addEventListener("touchcancel", end);
  }

  _saveView() {
    if (!this._model || !this._rendered) return;
    localStorage.setItem("glass-home-last", JSON.stringify({ t: Date.now(), room: this._room, detail: this._detail, floor: this._floor, y: this._scrollTop() }));
  }

  // Reopening within RESTORE_MS lands on the same room/tab/scroll as before; a history entry is pushed so Back still goes home.
  _restoreView() {
    let v;
    try { v = JSON.parse(localStorage.getItem("glass-home-last") || "null"); } catch (e) { v = null; }
    const hs = history.state || {};
    if (hs.glassRoom && this._rooms().some((r) => r.id === hs.glassRoom)) { this._room = hs.glassRoom; this._picker = false; this._restoreY = v && v.room === hs.glassRoom ? v.y : 0; return; }
    if (hs.glassDetail && TABS.some((t) => t[0] === hs.glassDetail)) { this._detail = hs.glassDetail; if (hs.glassDetail === "energy") this._loadEnergy(); this._restoreY = v && v.detail === hs.glassDetail ? v.y : 0; return; }
    if (!v || Date.now() - v.t > RESTORE_MS) return;
    if (v.floor && this._model.floors.some((f) => f.id === v.floor)) this._floor = v.floor;
    if (v.room && this._rooms().some((r) => r.id === v.room)) { this._room = v.room; history.pushState({ glassRoom: v.room }, ""); }
    else if (v.detail && TABS.some((t) => t[0] === v.detail)) { this._detail = v.detail; if (v.detail === "energy") this._loadEnergy(); history.pushState({ glassDetail: v.detail }, ""); }
    else if (!v.y) return;
    this._restoreY = v.y || 0;
  }

  _lightView() { return localStorage.getItem("glass-home-lights-view") === "list" ? "list" : "grid"; }

  _kioskOn() { return localStorage.getItem("glass-home-kiosk") !== "0" && !/[?&]edit=1/.test(location.search); }
  _setKiosk(on) { localStorage.setItem("glass-home-kiosk", on ? "1" : "0"); this._syncKiosk(); }
  _syncKiosk() {
    const on = this._kioskOn();
    this._applyKiosk(on);
    const label = this.shadowRoot.querySelector("[data-kiosk] span");
    if (label) label.textContent = on ? "Show Home Assistant" : "Hide Home Assistant";
  }

  // Hides HA's own header and sidebar by injecting styles into their shadow roots (best effort, same idea as kiosk-mode).
  _applyKiosk(on) {
    const roots = [];
    for (let n = this, r; (r = n.getRootNode?.()) && r.host; n = r.host) if (r.host.localName === "hui-root") roots.push([r, KIOSK_ROOT]);
    const main = document.querySelector("home-assistant")?.shadowRoot?.querySelector("home-assistant-main")?.shadowRoot;
    if (main) roots.push([main, KIOSK_MAIN]);
    for (const [root, css] of roots) {
      let st = root.querySelector("#hassue-kiosk");
      if (!on) { st?.remove(); continue; }
      if (!st) { st = document.createElement("style"); st.id = "hassue-kiosk"; st.textContent = css; root.append(st); }
    }
  }

  setConfig(config) {
    this._config = config;
    this._model = config.model;
    this._refs = null;
  }
  getCardSize() { return 12; }

  set hass(hass) {
    this._raw = hass;
    if (hass.language && this.lang !== hass.language) this.lang = hass.language;
    this._applyOpt();
    this._render();
  }

  // Optimistic overlay: a value you just set is shown for a few seconds (or until HA reports it) so changes feel instant.
  _applyOpt() {
    const raw = this._raw, opt = this._opt || (this._opt = {});
    const now = Date.now();
    let live = false;
    for (const id of Object.keys(opt)) {
      const o = opt[id], real = raw.states[id];
      const done = !real || now > o.exp || (real.state === o.state && Object.entries(o.check).every(([k, v]) => {
        const r = k === "state" ? real.state : real.attributes[k];
        return typeof v === "number" ? Math.abs((r ?? 0) - v) <= (k === "volume_level" ? 0.02 : k === "brightness" ? 4 : 1) : r === v;
      }));
      if (done) delete opt[id]; else live = true;
    }
    if (!live) { this._hass = raw; return; }
    const states = { ...raw.states };
    for (const id of Object.keys(opt)) {
      const o = opt[id];
      states[id] = { ...raw.states[id], state: o.state, attributes: { ...raw.states[id].attributes, ...o.attrs } };
    }
    this._hass = { ...raw, states };
    clearTimeout(this._optTimer);
    this._optTimer = setTimeout(() => { this._applyOpt(); this._refs = null; this._render(); }, 3100);
  }

  _optimistic(d, s, data) {
    const ids = [].concat(data.entity_id || []);
    const on = d === "light" || d === "switch" || d === "fan" || d === "input_boolean";
    for (const id of ids) {
      const cur = this._hass.states[id];
      if (!cur) continue;
      let state = cur.state, attrs = {}, check = {};
      if (on && s === "turn_off") state = "off";
      else if (on && s === "turn_on") {
        state = "on";
        if (d === "light") {
          if (data.brightness_pct != null) attrs.brightness = Math.round(data.brightness_pct * 2.55);
          else if (data.brightness != null) attrs.brightness = data.brightness;
          if (attrs.brightness != null) check.brightness = attrs.brightness;
          for (const k of ["rgb_color", "hs_color", "xy_color", "color_temp_kelvin"]) if (data[k] != null) { attrs[k] = data[k]; attrs.color_mode = k === "color_temp_kelvin" ? "color_temp" : k.replace("_color", ""); }
        }
      } else if (d === "homeassistant" && s === "toggle" && ["light", "switch", "fan", "input_boolean"].includes(domainOf(id))) state = cur.state === "on" ? "off" : "on";
      else if (d === "media_player" && s === "volume_set") { attrs.volume_level = data.volume_level; check.volume_level = data.volume_level; }
      else if (d === "climate" && s === "set_temperature" && data.temperature != null) { attrs.temperature = data.temperature; check.temperature = data.temperature; }
      else if (d === "cover" && s === "set_cover_position") { attrs.current_position = data.position; check.current_position = data.position; }
      else continue;
      (this._opt || (this._opt = {}))[id] = { state, attrs, check, exp: Date.now() + 3000 };
    }
  }

  /* --- data helpers --- */
  _rooms() { return this._model.floors.flatMap((f) => f.rooms.map((r) => ({ ...r, floor: f.id }))); }
  _states(ids) { return ids.map((id) => this._hass.states[id]).filter(Boolean); }
  // Versatile Thermostat rooms: the VT card stands for its radiators, which are listed inside it instead.
  _vtUnder() {
    const out = new Set();
    for (const s of Object.values(this._hass.states)) if (s.entity_id.startsWith("climate.")) for (const u of vtUnderlying(s)) out.add(u);
    return out;
  }
  _controllable(room) { const under = this._vtUnder(); return this._states(room.entities.filter((id) => CONTROL_DOMAINS.includes(domainOf(id)) && !under.has(id))); }
  _lights(room) { return this._states(room.entities.filter((id) => domainOf(id) === "light")); }

  _render() {
    if (!this._hass || !this._model) return;
    if (!this._rendered && !this._restored) { this._restored = true; this._restoreView(); }
    const room = this._room && this._rooms().find((r) => r.id === this._room);
    const home = this._model.home || {};
    const watch = room ? [...room.entities, ...(home.media_player || []), ...(room.appliances || []).flatMap((a) => Object.values(a.ids))] : [...this._rooms().flatMap((r) => r.entities), ...Object.values(home).flat(), ...Object.values(this._model.energy || {})];
    const refs = watch.map((id) => this._hass.states[id]);
    refs.push(this._floor, this._detail, this._keypad && this._keypad.code, this._fcVer, this._room, this._picker, this._mode, this._sel, this._groupsVer, this._vsHide, this._grp, this._src, this._rem, this._lviewVer, this._pillVer, this._enVer, this._eSel, this._hass.themes?.darkMode);
    if (this._refs && refs.length === this._refs.length && refs.every((r, i) => r === this._refs[i])) return;
    if (this._dragging) return;
    this._refs = refs;
    const key = `${room ? room.id : this._detail ? "d:" + this._detail : "home"}|${this._picker ? "p" : ""}`;
    let inner = this.shadowRoot.querySelector(".inner");
    if (!inner) {
      this.shadowRoot.innerHTML = `<style>${STYLE}</style><div class="app"><button class="menubtn glass" data-menu aria-label="Menu"><ha-icon icon="mdi:dots-horizontal"></ha-icon></button><div class="menu glass" data-menupanel><button data-kiosk><ha-icon icon="mdi:home-assistant"></ha-icon><span></span></button><button data-reload><ha-icon icon="mdi:refresh"></ha-icon><span>Reload dashboard</span></button></div><div class="inner"></div><nav class="tabbar hide" data-tabbar><i class="tbind"></i>${TABS.filter(([k]) => this._hasTab(k)).map(([k, ic, l]) => `<button data-tab="${k}"><ha-icon icon="${ic}"></ha-icon><span>${l}</span></button>`).join("")}</nav></div>`;
      this._syncKiosk();
      inner = this.shadowRoot.querySelector(".inner");
    }
    const app = this.shadowRoot.querySelector(".app");
    app.classList.toggle("pk", !!(this._picker && room));
    const tabv = !room && TABS.some((t) => t[0] === this._detail && t[0] !== "home");
    const homev = !room && !this._detail;
    const depth = this._picker && room ? 2 : room || (this._detail && !tabv) ? 1 : 0;
    app.classList.toggle("home", homev);
    app.classList.toggle("tabv", tabv);
    app.classList.toggle("tb", homev || tabv);
    app.classList.toggle("light", this._hass.themes?.darkMode === false);
    const tbar = this.shadowRoot.querySelector("[data-tabbar]");
    tbar.classList.toggle("hide", !(homev || tabv));
    tbar.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.tab === (tabv ? this._detail : "home")));
    this._placeTab(tbar);
    if (!tbar._ro && window.ResizeObserver) { tbar._ro = new ResizeObserver(() => this._placeTab(tbar)); tbar._ro.observe(tbar); }
    if (!app.classList.contains("home")) this.shadowRoot.querySelector("[data-menupanel]").classList.remove("open");
    const html = this._picker && room ? this._pickerView(room) : room ? this._roomView(room) : this._detail ? this._detailView() : this._homeView();
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    if (key !== this._viewKey) {
      this._viewKey = key;
      inner.replaceChildren(tpl.content);
      inner.classList.remove("enter", "enter-fwd", "enter-back", "swiping", "settle");
      inner.style.transform = inner.style.opacity = "";
      void inner.offsetWidth;
      const prev = this._prevDepth;
      inner.classList.add(prev == null || prev === depth ? "enter" : depth > prev ? "enter-fwd" : "enter-back");
    } else morph(inner, tpl.content);
    this._prevDepth = depth;
    if (this._closing) this.shadowRoot.querySelector(".sheetbg")?.classList.add("out");
    this.shadowRoot.querySelectorAll(".slider").forEach((el) => el.style.setProperty("--v", `${el.value}%`));
    this._rendered = true;
    if (this._restoreY != null) { const y = this._restoreY; this._restoreY = null; requestAnimationFrame(() => { this._scrollTop(y); }); }
  }

  _placeTab(tbar) {
    const on = tbar.querySelector("button.on"), ind = tbar.querySelector(".tbind");
    if (!on || !on.offsetWidth) return;
    if (!tbar._ready) { ind.style.transition = "none"; tbar._ready = true; requestAnimationFrame(() => { ind.style.transition = ""; }); }
    ind.style.left = `${on.offsetLeft}px`;
    ind.style.width = `${on.offsetWidth}px`;
  }

  _hasTab(k) {
    const home = this._model.home || {};
    return k === "home" || (k === "lights" && this._rooms().some((r) => this._lights(r).length)) || (k === "media" && (home.media_player || []).length > 0) || (k === "energy" && !!this._model.energy);
  }

  // Fades the lights out, swaps grid/list, then staggers the new layout in.
  _switchLights(view) {
    const body = this.shadowRoot.querySelector("[data-key=lbody]");
    const swap = () => {
      localStorage.setItem("glass-home-lights-view", view);
      this._lviewVer = (this._lviewVer || 0) + 1;
      this._refs = null;
      this._render();
      const nb = this.shadowRoot.querySelector("[data-key=lbody]");
      if (!nb) return;
      [...nb.children].forEach((c, i) => c.style.setProperty("--i", Math.min(i, 12)));
      nb.classList.add("swapin");
      setTimeout(() => nb.classList.remove("swapin"), 700);
    };
    if (!body) return swap();
    body.classList.add("swapout");
    setTimeout(swap, 140);
  }

  _closeSheet(prop) {
    const bg = this.shadowRoot.querySelector(".sheetbg");
    const done = () => { this._closing = false; this[prop] = null; this._refs = null; this._render(); };
    if (!bg || this._closing) return done();
    this._closing = true;
    bg.classList.add("out");
    setTimeout(done, 220);
  }

  /* --- light group summary --- */
  _lightSummary(lights) {
    const on = lights.filter((l) => l.state === "on");
    const dimmable = lights.some((l) => (l.attributes.supported_color_modes || []).some((m) => m !== "onoff"));
    const bs = on.map((l) => (l.attributes.brightness ?? 255) / 2.55);
    const pct = bs.length ? Math.round(bs.reduce((a, b) => a + b, 0) / bs.length) : 0;
    return { on, dimmable, pct, gradient: lightGradient(on.map(lightRGB)) };
  }

  _dimCard({ icon, name, sub, sum, ids, nav = "", margin = "", key = "", lead = "", extra = "", cls = "" }) {
    const lit = sum.on.length > 0;
    const p = sum.pct;
    return `<div class="card glass ${cls} ${lit ? "lit" : ""} ${sum.dimmable && lit ? "" : "nodim"}" data-key="${esc(key)}" style="${sum.gradient}--p:${p / 100};${margin}" ${nav} ${cls.includes("tcard") && sum.dimmable ? `data-hold data-ids="${ids}" data-pct="${p}"` : ""}>
      <div class="shade"></div><div class="bar"></div>${cls.includes("tcard") ? '<div class="vshade"></div><div class="vbar"></div>' : ""}
      <div class="row">
        ${lead || `<div class="ico"><ha-icon icon="${esc(icon)}"></ha-icon></div>`}
        <div class="grow"><div class="name">${esc(name)}</div><div class="sub" data-sub="${esc(sub)}">${esc(sub)}</div></div>
        ${extra}<button class="switch ${lit ? "on" : ""}" data-act="lights" data-ids="${ids}" data-on="${lit ? 0 : 1}"></button>
      </div>
      ${sum.dimmable && lit && !cls.includes("tcard") ? `<div class="dim" data-dim data-ids="${ids}"><div class="track"><i style="width:${thumbPos(p)}"></i><b style="left:${thumbPos(p)}"></b></div></div>` : ""}
    </div>`;
  }

  _lightsSub(lights, sum) {
    if (!sum.on.length) return "All lights are off";
    return sum.on.length === lights.length ? "All lights are on" : `${sum.on.length} light${sum.on.length > 1 ? "s" : ""} on of ${lights.length}`;
  }

  _roomCard(room) {
    const lights = this._lights(room);
    if (lights.length) {
      const sum = this._lightSummary(lights);
      return this._dimCard({ icon: roomIcon(room), key: "r" + room.id, name: room.name, sub: this._lightsSub(lights, sum), sum, ids: lights.map((l) => l.entity_id).join(","), nav: `data-room="${esc(room.id)}"` });
    }
    const n = this._controllable(room).length;
    const meta = this._meta(room).slice(0, 3).map((m) => m.text).join(" · ");
    return `<div class="card glass nodim" data-key="r${esc(room.id)}" data-room="${esc(room.id)}"><div class="row"><div class="ico"><ha-icon icon="${esc(roomIcon(room))}"></ha-icon></div><div class="grow"><div class="name">${esc(room.name)}</div><div class="sub">${esc(meta || `${n} device${n === 1 ? "" : "s"}`)}</div></div><ha-icon class="chev" icon="mdi:chevron-right"></ha-icon></div></div>`;
  }

  _homeView() {
    const floors = this._model.floors.filter((f) => f.rooms.some((r) => this._controllable(r).length));
    if (this._floor !== "all" && !floors.some((f) => f.id === this._floor)) this._floor = "all";
    const sections = floors.filter((f) => this._floor === "all" || f.id === this._floor).map((f) => {
      const rooms = f.rooms.filter((r) => this._controllable(r).length).sort((a, b) => !!this._lights(b).length - !!this._lights(a).length);
      if (!rooms.length) return "";
      return `<div class="section">${esc(f.name)}</div><div class="list">${rooms.map((r) => this._roomCard(r)).join("")}</div>`;
    }).join("");
    return `<h1>Home</h1>
      ${this._summary()}
      ${this._nowPlaying()}
      ${this._floorCards(floors)}
      ${sections || '<div class="empty">No rooms with devices found.<br>Assign areas to floors and entities to areas.</div>'}${this._groupSheet()}`;
  }

  /* --- home summary tiles --- */
  _summary() {
    const home = this._model.home || {};
    const st = (ids) => this._states(ids || []).filter((s) => !["unavailable", "unknown"].includes(s.state));
    const tiles = [];
    const tile = (key, icon, title, sub, { style = "", cls = "" } = {}) => tiles.push({ key, icon, title, sub, style, cls });

    const people = st(home.person), here = people.filter((p) => p.state === "home");
    if (people.length) tile("people", "mdi:account-multiple", here.length ? here.map((p) => (p.attributes.friendly_name || "").split(" ")[0]).join(", ") : "Nobody home", `${here.length} of ${people.length} home`, { cls: here.length ? "blue" : "mute" });

    const alarm = st(home.alarm_control_panel)[0];
    if (alarm) {
      const m = { disarmed: ["Off", "mdi:shield-off-outline"], armed_away: ["On", "mdi:shield-lock"], armed_home: ["Skalskydd on", "mdi:shield-home"], armed_night: ["Night on", "mdi:shield-moon"], armed_vacation: ["Vacation on", "mdi:shield-airplane"], arming: ["Arming…", "mdi:shield-sync"], pending: ["Pending…", "mdi:shield-sync"], triggered: ["Triggered!", "mdi:shield-alert"] }[alarm.state] || [alarm.state, "mdi:shield"];
      tile("alarm", m[1], m[0], "Alarm", { cls: alarm.state === "triggered" ? "alert" : alarm.state === "disarmed" ? "mute" : "ok" });
    }

    const locks = st(home.lock);
    if (locks.length) {
      const open = locks.filter((l) => l.state !== "locked");
      tile("locks", open.length ? "mdi:lock-open-variant" : "mdi:lock", open.length ? `${open.length} unlocked` : "All locked", locks.length === 1 ? locks[0].attributes.friendly_name || "Door" : `${locks.length} door locks`, { cls: open.length ? "alert" : "ok" });
    }

    const w = st(home.weather)[0];
    if (w && w.attributes.temperature != null) {
      const unit = w.attributes.temperature_unit || this._hass.config?.unit_system?.temperature || "°C";
      tile("outside", weatherIcon(w.state), `${Math.round(w.attributes.temperature * 10) / 10}${unit}`, `Outside · ${w.state.replace(/-/g, " ")}`);
    }

    const en = this._energyNow();
    if (en) tile("energy", "mdi:flash", `${fmtN(en.kwh, 1)} kWh`, `${fmtN(en.cost, 0)} ${en.cur} today`);

    const rooms = this._rooms();
    const lights = rooms.flatMap((r) => this._lights(r));
    if (lights.length) {
      const sum = this._lightSummary(lights);
      tile("lights", "mdi:lightbulb-group", sum.on.length ? `${sum.on.length} on` : "All off", `Lights · ${lights.length} total`, { style: sum.gradient, cls: sum.on.length ? "lit" : "mute" });
    }

    const plugs = rooms.flatMap((r) => this._states(r.entities.filter((id) => domainOf(id) === "switch"))).filter((s) => s.attributes.device_class === "outlet" || /plug/.test(s.entity_id));
    if (plugs.length) {
      const on = plugs.filter((p) => p.state === "on").length;
      tile("plugs", "mdi:power-socket-eu", on ? `${on} on` : "All off", `Smart plugs · ${plugs.length} total`, { cls: on ? "blue" : "mute" });
    }

    const under = this._vtUnder();
    const climates = rooms.flatMap((r) => this._states(r.entities.filter((id) => domainOf(id) === "climate" && !under.has(id)))).filter((c) => !["unavailable", "unknown"].includes(c.state));
    if (climates.length) {
      const heating = climates.filter((c) => ["heating", "cooling"].includes(c.attributes.hvac_action)).length;
      const temps = climates.map((c) => c.attributes.current_temperature).filter((t) => t != null);
      const avg = temps.length ? Math.round((temps.reduce((a, b) => a + b, 0) / temps.length) * 10) / 10 : null;
      const unit = this._hass.config?.unit_system?.temperature || "°C";
      tile("climate", "mdi:thermostat", heating ? `${heating} active` : "All idle", `Climate${avg != null ? ` · avg ${avg}${unit}` : ""}`, { cls: heating ? "warm" : "" });
    }
    if (!tiles.length) return "";
    const open = this._summaryOpen();
    const body = open
      ? `<div class="summary">${tiles.map((t) => `<div class="stile glass ${t.cls}" data-key="${t.key}" data-detail="${t.key}" style="${t.style}"><ha-icon icon="${t.icon}"></ha-icon><div class="sv">${esc(t.title)}</div><div class="sl">${esc(t.sub)}</div></div>`).join("")}</div>`
      : `<div class="pills">${tiles.map((t) => t.key === "lights" ? `<div class="spill glass ${t.cls === "lit" ? "yellow" : ""}" data-key="${t.key}" data-detail="${t.key}"><ha-icon icon="${t.cls === "lit" ? "mdi:lightbulb-on" : "mdi:lightbulb-outline"}"></ha-icon><span>${esc(t.title)}</span></div>` : `<div class="spill glass ${t.cls}" data-key="${t.key}" data-detail="${t.key}" style="${t.style}"><ha-icon icon="${t.icon}"></ha-icon><span>${esc(t.title)}</span></div>`).join("")}</div>`;
    return `<div class="sumwrap" data-key="sumwrap">${body}<button class="sumbtn" data-key="sumbtn" aria-label="${open ? "Collapse" : "Expand"} summary"><ha-icon icon="mdi:chevron-${open ? "up" : "down"}"></ha-icon></button></div>`;
  }

  _summaryOpen() {
    if (this._sumOpen === undefined) this._sumOpen = localStorage.getItem("glass-home-summary") === "1";
    return this._sumOpen;
  }

  // The same TV often shows up through two integrations; keep the most alive entity per name.
  // Samsung TVs often appear twice (SmartThings-style Samstream and the Smart TV integration). Samstream wins when it is available.
  _dropDupTVs(list) {
    const best = {};
    const sams = new Set(this._model.home?.samstream || []);
    for (const s of list) {
      if (!isTV(s)) continue;
      const k = s.attributes.friendly_name || s.entity_id;
      const score = (sams.has(s.entity_id) && s.state !== "unavailable" ? 10000 : 0) + (MP_RANK[s.state] ?? 2) * 100 + Object.keys(s.attributes).length;
      if (!best[k] || score > best[k].score) best[k] = { score, id: s.entity_id };
    }
    return list.filter((s) => !isTV(s) || best[s.attributes.friendly_name || s.entity_id].id === s.entity_id);
  }

  _nowPlaying() {
    const list = this._dropDupTVs(this._states(this._model.home?.media_player || []));
    const roomOf = {};
    for (const r of this._rooms()) for (const e of r.entities) roomOf[e] = r;
    const audioRooms = new Set(list.filter(tvAudio).map((s) => roomOf[s.entity_id]?.id));
    const anyAudio = audioRooms.size > 0;
    const seen = new Set();
    const items = list.filter((s) => {
      if (isTV(s)) {
        if (s.state === "playing") return true;
        const live = ["on", "paused", "idle"].includes(s.state);
        const r = roomOf[s.entity_id];
        return live && (r ? audioRooms.has(r.id) : anyAudio);
      }
      if (s.state !== "playing" || tvAudio(s)) return false;
      const g = isGroupable(s) ? [...s.attributes.group_members].sort().join() : s.entity_id;
      if (seen.has(g)) return false;
      seen.add(g);
      return true;
    });
    if (!items.length) return "";
    return `<div class="section">Now playing</div><div class="list">${items.map((s) => this._mediaCard(s, roomOf[s.entity_id]?.name || "", true)).join("")}</div>`;
  }

  _mediaCard(s, label, np, mini = false) {
    const a = s.attributes, id = s.entity_id, st = s.state;
    const tv = isTV(s), audio = tvAudio(s), unavailable = st === "unavailable";
    const on = !["off", "standby", "unavailable"].includes(st);
    const playing = st === "playing";
    const names = (a.group_members || []).map((m) => this._hass.states[m]?.attributes.friendly_name || m);
    const grouped = names.length > 1;
    const title = audio ? "TV audio" : a.media_title || (tv ? (on ? a.app_name || a.source || "On" : "Off") : unavailable ? "Unavailable" : playing ? "Playing" : "Not playing");
    const sub = audio ? ["Playing from the TV", np ? label : ""].filter(Boolean).join(" · ") : [a.media_artist || a.media_series_title, tv && a.media_title ? a.app_name || a.source : !tv && !audio ? a.source : "", np ? label : ""].filter(Boolean).join(" · ") || (np ? "" : label);
    const art = a.entity_picture && !audio ? a.entity_picture : "";
    const icon = audio ? "mdi:television-speaker" : tv ? "mdi:television" : "mdi:speaker";
    const vs = this._volSource(s), va = vs.attributes;
    const vol = Math.round((va.volume_level ?? 0) * 100);
    const remote = tv && on ? this._remoteFor(s) : null;
    const tvBtns = tv && on && !unavailable ? `${(a.source_list || []).length ? `<button class="gchip" data-src="${id}"><ha-icon icon="mdi:apps"></ha-icon><span>Apps</span></button>` : ""}${remote ? `<button class="gchip" data-rem="${esc(remote)}" data-mp="${id}"><ha-icon icon="mdi:remote"></ha-icon><span>Remote</span></button>` : ""}` : "";
    const btn = (act, ic, cls = "") => `<button class="btn ${cls}" data-act="${act}" data-id="${id}"><ha-icon icon="mdi:${ic}"></ha-icon></button>`;
    const ctl = [
      mpFeat(s, MP.PREV) ? btn("mp_prev", "skip-previous") : "",
      mpFeat(s, MP.PAUSE) || mpFeat(s, MP.PLAY) ? btn("mp_pp", playing ? "pause" : "play", "big") : "",
      mpFeat(s, MP.NEXT) ? btn("mp_next", "skip-next") : "",
      tv && (mpFeat(s, MP.TURN_OFF) || mpFeat(s, MP.TURN_ON)) ? btn(on ? "mp_off" : "mp_on", "power", on ? "" : "dim0") : "",
    ].join("");
    const showCtl = !unavailable && (tv ? on : true);
    const chip = isGroupable(s) && !unavailable ? `<button class="gchip ${grouped ? "on" : ""}" data-grp="${id}"><ha-icon icon="mdi:${grouped ? "speaker-multiple" : "link-variant"}"></ha-icon><span>${grouped ? esc(names.join(" + ")) : "Group"}</span></button>` : "";
    const open = mini && this._mpOpen?.has(id);
    const head = `<div class="media"><div class="art" style="${art ? `background-image:url('${esc(art)}')` : ""}">${art ? "" : `<ha-icon icon="${icon}"></ha-icon>`}</div>
      <div class="grow"><div class="name">${esc(title)}</div><div class="sub">${esc(sub)}</div></div>${mini ? `${showCtl && mpFeat(s, MP.PAUSE | MP.PLAY) ? btn("mp_pp", playing ? "pause" : "play", "small") : ""}<ha-icon class="mchev" icon="mdi:chevron-down"></ha-icon>` : ""}</div>`;
    const body = `${chip}${tvBtns}${showCtl && ctl ? `<div class="mctl">${ctl}</div>` : ""}
      ${showCtl && va.volume_level != null ? `<div class="row vol"><ha-icon icon="mdi:volume-low"></ha-icon><input class="slider thin" type="range" min="0" max="100" value="${vol}" data-act="vol" data-id="${vs.entity_id}" style="--v:${vol}%;margin:0"><ha-icon icon="mdi:volume-high"></ha-icon></div>` : ""}`;
    return `<div class="dev glass mcard ${mini ? "mini" : ""} ${open ? "open" : ""} ${art && playing ? "hasart" : ""} ${unavailable ? "unav" : ""}" data-key="${np ? "np" : "mp"}${esc(id)}" style="${art ? `--art:url('${esc(art)}')` : ""}">
      ${mini ? `<div class="mhead" data-mpx="${id}">${head}</div><div class="mx"><div>${body}</div></div>` : head + body}</div>`;
  }

  // The TV when it is on, else a speaker that is playing, gets the full card; the rest collapse to expandable rows.
  _roomMedia(room) {
    const list = this._dropDupTVs(this._controllable(room).filter((s) => domainOf(s.entity_id) === "media_player"));
    if (!list.length) return "";
    const score = (s) => (isTV(s) ? (s.state === "playing" ? 5 : ["on", "paused"].includes(s.state) ? 4 : 0) : s.state === "playing" && !tvAudio(s) ? 3 : 0);
    const name = (s) => s.attributes.friendly_name || "";
    const sorted = [...list].sort((a, b) => score(b) - score(a) || (b.state === "playing") - (a.state === "playing") || name(a).localeCompare(name(b)));
    const primary = score(sorted[0]) > 0 ? sorted.shift() : null;
    return `<div class="mstack">${primary ? this._mediaCard(primary, this._label(primary, room), false) : ""}${sorted.map((s) => this._mediaCard(s, this._label(s, room), false, true)).join("")}</div>`;
  }

  // A TV whose audio plays through a Sonos in the same room is volume-controlled through that Sonos.
  _volSource(s) {
    if (!isTV(s)) return s;
    const room = this._rooms().find((r) => r.entities.includes(s.entity_id));
    const speaker = room && this._states(room.entities.filter((id) => domainOf(id) === "media_player")).find((x) => !isTV(x) && tvAudio(x) && x.attributes.volume_level != null);
    return speaker || s;
  }

  _remoteFor(s) {
    const all = this._rooms().flatMap((r) => r.entities.filter((id) => domainOf(id) === "remote").map((id) => [r, id]));
    const room = this._rooms().find((r) => r.entities.includes(s.entity_id));
    return (all.find(([r]) => r === room || r.id === room?.id) || (all.length === 1 && all[0]) || [])[1] || null;
  }

  _groupSheet() { return this._grpSheet() + this._srcSheet() + this._remSheet(); }

  _srcSheet() {
    const s = this._src && this._hass.states[this._src];
    if (!s) return "";
    const cur = s.attributes.source || s.attributes.app_name;
    const rows = (s.attributes.source_list || []).map((n) => `<button class="grow2 ${n === cur ? "on" : ""}" data-key="s${esc(n)}" data-pickapp="${esc(n)}"><span class="gn">${esc(n)}</span></button>`).join("");
    return `<div class="sheetbg" data-key="srcbg" data-sheetclose="_src"><div class="sheet gs" data-key="srcsheet"><div class="sheett">Apps &amp; inputs</div><div class="sub" style="text-align:center;margin-bottom:12px">${esc(s.attributes.friendly_name || "")}</div>${rows}</div></div>`;
  }

  _remSheet() {
    if (!this._rem) return "";
    const k = (key, icon, cls = "") => `<button class="rk ${cls}" data-rk="${key}"><ha-icon icon="mdi:${icon}"></ha-icon></button>`;
    return `<div class="sheetbg" data-key="rembg" data-sheetclose="_rem"><div class="sheet" data-key="remsheet">
      <div class="rtop">${k("KEY_POWER", "power")}${k("KEY_SOURCE", "import")}${k("KEY_MENU", "menu")}</div>
      <div class="dpad"><span></span>${k("KEY_UP", "chevron-up")}<span></span>${k("KEY_LEFT", "chevron-left")}${k("KEY_ENTER", "circle-medium", "ok")}${k("KEY_RIGHT", "chevron-right")}<span></span>${k("KEY_DOWN", "chevron-down")}<span></span></div>
      <div class="rrow">${k("KEY_RETURN", "arrow-u-left-top")}${k("KEY_HOME", "home")}${k("KEY_MUTE", "volume-off")}</div>
      <div class="rrow">${k("KEY_REWIND", "rewind")}${k("KEY_PLAY", "play")}${k("KEY_PAUSE", "pause")}${k("KEY_FF", "fast-forward")}</div>
    </div></div>`;
  }

  _grpSheet() {
    const id = this._grp, s = id && this._hass.states[id];
    if (!s) return "";
    const members = s.attributes.group_members || [id];
    const others = this._states(this._model.home?.media_player || []).filter((x) => x.entity_id !== id && isGroupable(x) && x.state !== "unavailable");
    const rows = others.map((x) => {
      const inG = members.includes(x.entity_id);
      return `<button class="grow2 ${inG ? "on" : ""}" data-key="g${esc(x.entity_id)}" data-gj="${esc(x.entity_id)}" data-in="${inG ? 1 : 0}"><ha-icon icon="mdi:speaker"></ha-icon><span class="gn">${esc(x.attributes.friendly_name || x.entity_id)}</span><span class="gs">${x.state === "playing" ? esc(x.attributes.media_title || "Playing") : ""}</span><i class="gcheck"><ha-icon icon="mdi:check"></ha-icon></i></button>`;
    }).join("");
    const leave = members.length > 1 ? `<button class="kok leave" data-gj="${esc(id)}" data-in="1" data-self="1">Leave group</button>` : "";
    return `<div class="sheetbg" data-key="grpbg" data-grpclose><div class="sheet gs" data-key="grpsheet"><div class="sheett">Group ${esc(s.attributes.friendly_name || "")}</div><div class="sub" style="text-align:center;margin-bottom:12px">Tap speakers to add or remove them</div>${rows || '<div class="empty">No other speakers.</div>'}${leave}</div></div>`;
  }

  _groupToggle(el) {
    const x = el.dataset.gj, s = this._hass.states[this._grp];
    if (!s) return;
    if (el.dataset.in === "1") this._call("media_player", "unjoin", { entity_id: x });
    else this._call("media_player", "join", { entity_id: (s.attributes.group_members || [this._grp])[0], group_members: [x] });
    if (el.dataset.self) { this._grp = null; this._refs = null; this._render(); }
  }

  _floorCards(floors) {
    if (floors.length < 2) return "";
    const card = (id, icon, name, i) => `<button class="fcard glass ${this._floor === id ? "on" : ""}" data-key="fc${esc(id)}" data-floor="${esc(id)}"><ha-icon icon="${esc(icon)}"></ha-icon><span>${esc(name)}</span></button>`;
    return `<div class="fcards">${card("all", "mdi:home", "All")}${floors.map((f) => card(f.id, f.icon || "mdi:home-floor-0", f.name)).join("")}</div>`;
  }

  /* --- detail views (opened from summary) --- */
  _openDetail(key, replace = false) {
    this._detail = key;
    this._eSel = null;
    if (key === "energy") this._loadEnergy();
    history[replace ? "replaceState" : "pushState"]({ glassDetail: key }, "");
    this._refs = null;
    this._render();
    this._scrollTop(0);
  }

  _detailView() {
    const home = this._model.home || {};
    const st = (ids) => this._states(ids || []).filter((x) => !["unavailable", "unknown"].includes(x.state));
    const rooms = this._rooms();
    let body = "";
    switch (this._detail) {
      case "people": body = st(home.person).map((p) => this._personCard(p)).join(""); break;
      case "alarm": body = st(home.alarm_control_panel).map((a) => this._alarmCard(a)).join(""); break;
      case "locks": body = st(home.lock).map((l) => this._lockCard(l)).join(""); break;
      case "outside": body = this._weatherView(st(home.weather)[0]); break;
      case "lights": body = this._lightsDetail(); break;
      case "energy": body = this._energyView(); break;
      case "media": body = this._nowPlaying() + rooms.map((r) => { const m = this._roomMedia(r); return m ? `<div class="section">${esc(r.name)}</div>${m}` : ""; }).join("") + this._groupSheet(); break;
      case "plugs":
      case "climate": {
        const dom = this._detail === "plugs" ? "switch" : "climate";
        const under = this._vtUnder();
        body = rooms.map((r) => {
          const list = this._states(r.entities.filter((id) => domainOf(id) === dom && !under.has(id))).filter((x) => dom === "climate" || x.attributes.device_class === "outlet" || /plug/.test(x.entity_id));
          return list.length ? `<div class="section">${esc(r.name)}</div>${list.map((x) => (dom === "climate" ? this._climateCard(x, r) : this._device(x, r))).join("")}` : "";
        }).join("");
        break;
      }
    }
    const back = TABS.some((t) => t[0] === this._detail) ? "" : '<button class="back glass" data-back><ha-icon icon="mdi:chevron-left"></ha-icon></button>';
    return `<div class="head">${back}<h1>${DETAIL_TITLES[this._detail] || ""}</h1></div>${body || '<div class="empty">Nothing here.</div>'}${this._keypadSheet()}`;
  }

  _climateCard(c, room) {
    const a = c.attributes, unit = this._hass.config?.unit_system?.temperature || "°C", step = a.target_temp_step || 0.5;
    const act = a.hvac_action && a.hvac_action !== "idle" ? a.hvac_action : c.state;
    return `<div class="dev glass ${this._clOpen?.has(c.entity_id) ? "open" : ""}" data-key="cl${esc(c.entity_id)}"><div class="row">
      <div class="ico ${this._climateIcon(c)[1]}" data-more="${c.entity_id}"><ha-icon icon="${this._climateIcon(c)[0]}"></ha-icon></div>
      <div class="grow"><div class="name">${esc(this._label(c, room))}</div><div class="sub">${esc(act)}</div></div>
      <div class="wt" style="font-size:26px">${a.current_temperature != null ? `${a.current_temperature}${unit}` : ""}</div></div>
      ${a.temperature != null ? `<div class="kv"><span>Target</span><div class="btns"><button class="btn" data-act="temp" data-id="${c.entity_id}" data-d="${-step}">−</button><div class="target">${a.temperature}${unit}</div><button class="btn" data-act="temp" data-id="${c.entity_id}" data-d="${step}">+</button></div></div>` : ""}${this._radiators(c)}</div>`;
  }

  _climateIcon(c) {
    if (c.state === "off") return ["mdi:radiator-off", ""];
    return c.attributes.hvac_action === "heating" ? ["mdi:radiator", "heating"] : ["mdi:radiator-disabled", ""];
  }

  _radiators(c) {
    const ids = vtUnderlying(c);
    if (!ids.length) return "";
    const unit = this._hass.config?.unit_system?.temperature || "°C";
    const rows = this._states(ids).map((r) => `<div class="rad" data-more="${esc(r.entity_id)}"><span>${esc(r.attributes.friendly_name || r.entity_id)}</span><b>${r.attributes.current_temperature != null ? `${r.attributes.current_temperature}${unit}` : esc(r.state)}</b></div>`).join("");
    return `<button class="radbtn" data-clx="${esc(c.entity_id)}"><span>${ids.length} radiator${ids.length > 1 ? "s" : ""}</span><ha-icon icon="mdi:chevron-down"></ha-icon></button><div class="rads">${rows}</div>`;
  }

  _personCard(p) {
    const a = p.attributes, name = a.friendly_name || p.entity_id;
    const home = p.state === "home";
    const place = home ? "Home" : p.state === "not_home" ? "Away" : p.state;
    const zone = this._hass.states[a.source]?.state;
    const since = home ? "Came home" : "Left home";
    const map = a.latitude != null && !home ? `<a class="lnk" href="https://www.openstreetmap.org/?mlat=${a.latitude}&mlon=${a.longitude}#map=16/${a.latitude}/${a.longitude}" target="_blank" rel="noopener"><ha-icon icon="mdi:map-marker"></ha-icon>View on map</a>` : "";
    return `<div class="dev glass" data-key="p${esc(p.entity_id)}"><div class="row">
      <div class="avatar ${home ? "home" : ""}" style="${a.entity_picture ? `background-image:url('${esc(a.entity_picture)}')` : ""}">${a.entity_picture ? "" : esc(name[0])}</div>
      <div class="grow"><div class="name">${esc(name)}</div><div class="sub">${esc(place)}${zone && zone !== p.state && zone !== "home" && zone !== "not_home" ? ` · ${esc(zone)}` : ""}</div></div></div>
      <div class="kv"><span>${since}</span><b>${esc(when(p.last_changed))}</b></div>${map}</div>`;
  }

  _alarmCard(a) {
    const at = a.attributes, f = at.supported_features || 0;
    const names = { disarmed: "Off", armed_away: "Armed (away)", armed_home: "Skalskydd on", armed_night: "Armed (night)", armed_vacation: "Armed (vacation)", arming: "Arming…", pending: "Pending…", triggered: "Triggered!" };
    const btn = (svc, icon, label, on) => `<button class="abtn ${on ? "on" : ""}" data-act="alarm" data-svc="${svc}" data-id="${a.entity_id}"><ha-icon icon="${icon}"></ha-icon>${label}</button>`;
    const acts = [
      a.state !== "disarmed" ? btn("alarm_disarm", "mdi:shield-off-outline", "Disarm") : "",
      f & 1 ? btn("alarm_arm_home", "mdi:shield-home", "Skalskydd", a.state === "armed_home") : "",
      f & 2 ? btn("alarm_arm_away", "mdi:shield-lock", "Arm away", a.state === "armed_away") : "",
      f & 4 ? btn("alarm_arm_night", "mdi:shield-moon", "Night", a.state === "armed_night") : "",
      f & 32 ? btn("alarm_arm_vacation", "mdi:shield-airplane", "Vacation", a.state === "armed_vacation") : "",
    ].join("");
    return `<div class="dev glass ${a.state === "triggered" ? "alertbg" : ""}" data-key="al${esc(a.entity_id)}"><div class="row">
      <div class="ico"><ha-icon icon="mdi:shield-home"></ha-icon></div>
      <div class="grow"><div class="name">${esc(names[a.state] || a.state)}</div><div class="sub">${esc(at.friendly_name || "Alarm")}</div></div></div>
      <div class="kv"><span>Changed</span><b>${esc(when(a.last_changed))}${at.changed_by ? ` · ${esc(at.changed_by)}` : ""}</b></div>
      <div class="abtns">${acts}</div></div>`;
  }

  _keypress(k) {
    const kp = this._keypad;
    if (!kp) return;
    if (k === "del") kp.code = kp.code.slice(0, -1);
    else if (k === "x") this._keypad = null;
    else if (k === "ok") {
      if (kp.code) this._call("alarm_control_panel", kp.svc, { entity_id: kp.id, code: kp.code });
      this._keypad = null;
    } else if (kp.code.length < 10) kp.code += k;
    this._refs = null;
    this._render();
  }

  _keypadSheet() {
    const kp = this._keypad;
    if (!kp) return "";
    const key = (k, label) => `<button class="kkey ${/\d/.test(k) ? "" : "fn"}" data-kp="${k}">${label ?? k}</button>`;
    return `<div class="sheetbg" data-key="kpbg" data-kpclose><div class="sheet" data-key="kpsheet">
      <div class="sheett">${esc(kp.label)}</div><div class="sub" style="text-align:center">Enter alarm code</div>
      <div class="dots">${Array.from({ length: Math.max(4, kp.code.length) }, (_, i) => `<i class="${i < kp.code.length ? "f" : ""}"></i>`).join("")}</div>
      <div class="kgrid">${"123456789".split("").map((k) => key(k)).join("")}${key("x", '<ha-icon icon="mdi:close"></ha-icon>')}${key("0")}${key("del", '<ha-icon icon="mdi:backspace-outline"></ha-icon>')}</div>
      <button class="kok" data-kp="ok" ${kp.code ? "" : "disabled"}>${esc(kp.label)}</button></div></div>`;
  }

  _lockCard(l) {
    const locked = l.state === "locked", at = l.attributes;
    const label = { locked: "Locked", unlocked: "Unlocked", locking: "Locking…", unlocking: "Unlocking…", jammed: "Jammed!", open: "Open" }[l.state] || l.state;
    return `<div class="dev glass ${locked ? "" : "alertbg"}" data-key="lk${esc(l.entity_id)}"><div class="row">
      <div class="ico"><ha-icon icon="mdi:${locked ? "lock" : "lock-open-variant"}" style="color:${locked ? "#34c759" : "#ff6961"}"></ha-icon></div>
      <div class="grow"><div class="name">${esc(at.friendly_name || l.entity_id)}</div><div class="sub">${label}</div></div>
      <button class="abtn on" data-act="lock" data-id="${l.entity_id}" data-locked="${locked ? 1 : 0}"><ha-icon icon="mdi:${locked ? "lock-open-variant" : "lock"}"></ha-icon>${locked ? "Unlock" : "Lock"}</button></div>
      <div class="kv"><span>Last change</span><b>${esc(when(l.last_changed))}${at.changed_by ? ` · ${esc(at.changed_by)}` : ""}</b></div>
      ${at.battery_level != null ? `<div class="kv"><span>Battery</span><b>${at.battery_level}%</b></div>` : ""}</div>`;
  }

  _lightsDetail() {
    const rows = this._model.floors.map((f) => {
      const lights = f.rooms.flatMap((r) => this._lights(r));
      if (!lights.length) return "";
      const on = lights.filter((l) => l.state === "on").length;
      return `<div class="dev glass" data-key="lf${esc(f.id)}"><div class="row"><div class="ico" style="color:${on ? "#ffd9a0" : "inherit"}"><ha-icon icon="${esc(f.icon || "mdi:home-floor-0")}"></ha-icon></div>
        <div class="grow"><div class="name">${esc(f.name)}</div><div class="sub">${on ? `${on} of ${lights.length} on` : "All off"}</div></div>
        <button class="switch ${on ? "on" : ""}" data-act="lights" data-ids="${lights.map((l) => l.entity_id).join(",")}" data-on="${on ? 0 : 1}"></button></div></div>`;
    }).join("");
    const all = this._rooms().flatMap((r) => this._lights(r));
    const n = all.filter((l) => l.state === "on").length;
    return `<div class="dev glass" data-key="lall"><div class="row"><div class="ico" style="color:${n ? "#ffd9a0" : "inherit"}"><ha-icon icon="mdi:lightbulb-group"></ha-icon></div>
      <div class="grow"><div class="name">All lights</div><div class="sub">${n ? `${n} of ${all.length} on` : "All off"}</div></div>
      <button class="abtn ${n ? "on" : ""}" data-act="lights" data-ids="${all.map((l) => l.entity_id).join(",")}" data-on="0" ${n ? "" : "disabled"}>Turn all off</button></div></div>
      <div class="section">Per floor</div>${rows}`;
  }

  _weatherView(w) {
    if (!w) return "";
    this._loadForecast(w.entity_id);
    const a = w.attributes, unit = a.temperature_unit || "°C";
    const fc = this._fc?.[w.entity_id] || {};
    const daily = fc.daily || [], hourly = (fc.hourly || []).slice(0, 24);
    const today = daily[0];
    const stat = (icon, label, v) => (v == null ? "" : `<div class="wstat"><ha-icon icon="${icon}"></ha-icon><div><b>${esc(v)}</b><span>${label}</span></div></div>`);
    const r1 = (v) => Math.round(v * 10) / 10;
    const hero = `<div class="dev glass whero" data-key="whero"><ha-icon icon="${weatherIcon(w.state)}"></ha-icon>
      <div><div class="wt">${r1(a.temperature)}${unit}</div><div class="sub">${esc(w.state.replace(/-/g, " "))}${today ? ` · H ${Math.round(today.temperature)}° L ${Math.round(today.templow ?? today.temperature)}°` : ""}</div></div></div>`;
    const stats = `<div class="wstats glass" data-key="wstats">${stat("mdi:water-percent", "Humidity", a.humidity != null ? `${a.humidity}%` : null)}${stat("mdi:weather-windy", "Wind", a.wind_speed != null ? `${r1(a.wind_speed)} ${a.wind_speed_unit || ""}` : null)}${stat("mdi:gauge", "Pressure", a.pressure != null ? `${Math.round(a.pressure)} ${a.pressure_unit || ""}` : null)}${stat("mdi:sun-wireless", "UV index", a.uv_index)}${stat("mdi:cloud-outline", "Clouds", a.cloud_coverage != null ? `${Math.round(a.cloud_coverage)}%` : null)}${stat("mdi:thermometer-water", "Dew point", a.dew_point != null ? `${r1(a.dew_point)}${unit}` : null)}</div>`;
    const hours = hourly.length ? `<div class="section">Next hours</div><div class="hours glass" data-key="hours">${hourly.map((h) => `<div class="hr"><span>${new Date(h.datetime).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span><ha-icon icon="${weatherIcon(h.condition)}"></ha-icon><b>${Math.round(h.temperature)}°</b></div>`).join("")}</div>` : "";
    const lo = Math.min(...daily.map((d) => d.templow ?? d.temperature)), hi = Math.max(...daily.map((d) => d.temperature));
    const days = daily.length ? `<div class="section">Forecast</div><div class="days glass" data-key="days">${daily.slice(0, 7).map((d, i) => {
      const l = d.templow ?? d.temperature, span = Math.max(1, hi - lo);
      return `<div class="day"><span class="dn">${i === 0 ? "Today" : new Date(d.datetime).toLocaleDateString(undefined, { weekday: "short" })}</span><ha-icon icon="${weatherIcon(d.condition)}"></ha-icon><span class="pp">${d.precipitation_probability != null ? `${d.precipitation_probability}%` : ""}</span><span class="tl">${Math.round(l)}°</span><div class="rng"><i style="left:${((l - lo) / span) * 100}%;width:${Math.max(6, ((d.temperature - l) / span) * 100)}%"></i></div><span class="th">${Math.round(d.temperature)}°</span></div>`;
    }).join("")}</div>` : "";
    return `${hero}${stats}${hours}${days}${a.attribution ? `<div class="attr">${esc(a.attribution)}</div>` : ""}`;
  }

  /* --- energy (Tibber) --- */
  _energyNow() {
    const e = this._model.energy;
    if (!e) return null;
    const num = (k) => { const s = e[k] && this._hass.states[e[k]]; return s && !["unavailable", "unknown"].includes(s.state) ? { v: +s.state, s } : null; };
    const kwh = num("rt_accumulatedConsumption"), cost = num("rt_accumulatedCost");
    if (!kwh) return null;
    return {
      kwh: kwh.v, cost: cost ? cost.v : NaN, cur: cost?.s.attributes.unit_of_measurement || "kr",
      power: num("rt_power")?.v, price: num("price")?.v, priceUnit: num("price")?.s.attributes.unit_of_measurement || "",
      avg: num("rt_averagePower")?.v, min: num("rt_minPower")?.v, max: num("rt_maxPower")?.v, est: num("rt_estimatedHourConsumption")?.v,
      mCost: num("month_cost")?.v, mKwh: num("month_cons")?.v, peak: num("peak_hour")?.v, peakTime: e.peak_hour_time && this._hass.states[e.peak_hour_time]?.state,
    };
  }

  async _loadEnergy() {
    const e = this._model.energy;
    if (!e || !this._hass.callWS) return;
    if (this._en && Date.now() - this._en.t < 300000) return;
    this._en = { ...(this._en || {}), t: Date.now() };
    const start = new Date(); start.setDate(1); start.setHours(0, 0, 0, 0);
    const ids = [e.rt_accumulatedConsumption, e.rt_accumulatedCost];
    try {
      const res = await this._hass.callWS({ type: "recorder/statistics_during_period", start_time: start.toISOString(), statistic_ids: ids, period: "day", types: ["change"] });
      const days = new Map();
      ids.forEach((id, i) => (res?.[id] || []).forEach((p) => {
        const d = new Date(typeof p.start === "number" ? p.start : Date.parse(p.start)).getDate();
        const o = days.get(d) || { d, kwh: 0, cost: 0 };
        o[i ? "cost" : "kwh"] = p.change || 0;
        days.set(d, o);
      }));
      this._en = { t: Date.now(), days: [...days.values()].sort((a, b) => a.d - b.d) };
    } catch { this._en = { t: Date.now(), days: [] }; }
    this._enVer = (this._enVer || 0) + 1;
    this._render();
  }

  _energyView() {
    const n = this._energyNow();
    if (!n) return "";
    const stat = (icon, label, v) => (v == null || v === "" ? "" : `<div class="wstat"><ha-icon icon="${icon}"></ha-icon><div><b>${esc(v)}</b><span>${label}</span></div></div>`);
    const pw = n.power == null ? null : n.power >= 1000 ? `${fmtN(n.power / 1000, 2)} kW` : `${fmtN(n.power)} W`;
    const hero = `<div class="dev glass whero" data-key="ehero"><ha-icon icon="mdi:flash"></ha-icon>
      <div><div class="wt">${pw ?? "–"}</div><div class="sub">Now${n.price != null ? ` · ${fmtN(n.price, 2)} ${esc(n.priceUnit)}` : ""}</div></div></div>`;
    const today = `<div class="section">Today</div><div class="wstats glass" data-key="etoday">${stat("mdi:lightning-bolt", "Usage", `${fmtN(n.kwh, 1)} kWh`)}${stat("mdi:cash", "Cost", `${fmtN(n.cost, 0)} ${n.cur}`)}${stat("mdi:chart-timeline-variant", "Average power", n.avg != null ? `${fmtN(n.avg)} W` : null)}${stat("mdi:clock-fast", "Est. this hour", n.est != null ? `${fmtN(n.est, 1)} kWh` : null)}${stat("mdi:arrow-up-bold", "Peak power", n.max != null ? `${fmtN(n.max)} W` : null)}${stat("mdi:arrow-down-bold", "Lowest power", n.min != null ? `${fmtN(n.min)} W` : null)}</div>`;

    const now = new Date(), dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(), dom = now.getDate();
    const days = (this._en?.days || []).map((d) => (d.d === dom ? { ...d, kwh: n.kwh, cost: isNaN(n.cost) ? d.cost : n.cost } : d));
    if (!days.some((d) => d.d === dom)) days.push({ d: dom, kwh: n.kwh, cost: isNaN(n.cost) ? 0 : n.cost });
    const max = Math.max(1, ...days.map((d) => d.kwh));
    const byDay = new Map(days.map((d) => [d.d, d]));
    const sel = this._eSel != null && byDay.get(this._eSel) ? byDay.get(this._eSel) : null;
    const month = now.toLocaleDateString(undefined, { month: "long" });
    const bars = Array.from({ length: dim }, (_, i) => {
      const d = byDay.get(i + 1);
      return `<div class="ebar ${d ? "" : "nodata"} ${i + 1 === dom ? "today" : ""} ${sel && sel.d === i + 1 ? "sel" : ""}" ${d ? `data-eday="${i + 1}"` : ""}><div class="eb"><i style="height:${d ? Math.max(3, (d.kwh / max) * 100) : 0}%"></i></div><span>${(i + 1) % 5 === 0 || i === 0 ? i + 1 : ""}</span></div>`;
    }).join("");
    const mKwh = n.mKwh ?? days.reduce((a, d) => a + d.kwh, 0), mCost = n.mCost ?? days.reduce((a, d) => a + d.cost, 0);
    const caption = sel ? `${new Date(now.getFullYear(), now.getMonth(), sel.d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" })} · ${fmtN(sel.kwh, 1)} kWh · ${fmtN(sel.cost, 0)} ${n.cur}` : `Tap a day for details`;
    const chart = `<div class="section">${esc(month)}</div><div class="dev glass echart" data-key="echart"><div class="ecap">${esc(caption)}</div><div class="ebars">${bars}</div></div>`;
    const top = days.length ? days.reduce((a, b) => (b.kwh > a.kwh ? b : a)) : null;
    const proj = dom ? (mCost / dom) * dim : null;
    const analysis = `<div class="wstats glass" data-key="emonth">${stat("mdi:cash-multiple", "Cost so far", `${fmtN(mCost, 0)} ${n.cur}`)}${stat("mdi:lightning-bolt", "Usage so far", `${fmtN(mKwh, 0)} kWh`)}${stat("mdi:calendar-end", "Projected cost", proj != null ? `${fmtN(proj, 0)} ${n.cur}` : null)}${stat("mdi:chart-bar", "Daily average", dom ? `${fmtN(mKwh / dom, 1)} kWh` : null)}${stat("mdi:trending-up", top ? `Highest day · ${top.d} ${now.toLocaleDateString(undefined, { month: "short" })}` : "Highest day", top ? `${fmtN(top.kwh, 1)} kWh` : null)}${stat("mdi:flash-alert", "Peak hour", n.peak != null ? `${fmtN(n.peak, 1)} kWh${n.peakTime && !isNaN(Date.parse(n.peakTime)) ? ` · ${new Date(n.peakTime).toLocaleDateString(undefined, { day: "numeric", month: "short" })} ${new Date(n.peakTime).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}` : ""}` : null)}</div>`;
    return hero + today + chart + analysis;
  }

  async _loadForecast(id) {
    if (!this._hass.callWS) return;
    this._fc = this._fc || {};
    const c = this._fc[id];
    if (c && Date.now() - c.t < 600000) return;
    this._fc[id] = { ...(c || {}), t: Date.now() };
    const get = async (type) => {
      try {
        const res = await this._hass.callWS({ type: "call_service", domain: "weather", service: "get_forecasts", service_data: { type }, target: { entity_id: id }, return_response: true });
        return res?.response?.[id]?.forecast || [];
      } catch { return []; }
    };
    const [daily, hourly] = await Promise.all([get("daily"), get("hourly")]);
    this._fc[id] = { t: Date.now(), daily, hourly };
    this._fcVer = (this._fcVer || 0) + 1;
    this._render();
  }

  /* --- room metadata (sensors) --- */
  _meta(room) {
    const out = [];
    for (const s of this._states(room.entities)) {
      const d = domainOf(s.entity_id);
      const dc = s.attributes.device_class;
      if (["unavailable", "unknown"].includes(s.state)) continue;
      if (d === "sensor" && META_SENSOR_CLASSES.includes(dc)) {
        const u = s.attributes.unit_of_measurement || "";
        const v = isNaN(+s.state) ? s.state : Math.round(+s.state * 10) / 10;
        const icon = { temperature: "mdi:thermometer", humidity: "mdi:water-percent", illuminance: "mdi:brightness-5", co2: "mdi:molecule-co2", carbon_dioxide: "mdi:molecule-co2", power: "mdi:flash", energy: "mdi:lightning-bolt", pm25: "mdi:blur" }[dc];
        out.push({ id: s.entity_id, dc, icon, text: `${v}${u === "°C" || u === "°F" || u === "%" ? "" : " "}${u}`, order: META_SENSOR_CLASSES.indexOf(dc) });
      } else if (d === "binary_sensor" && META_BINARY_CLASSES.includes(dc) && s.state === "on") {
        const label = { motion: "Motion", occupancy: "Occupied", presence: "Present", door: "Door open", window: "Window open", opening: "Open", garage_door: "Garage open", moisture: "Leak!", smoke: "Smoke!", gas: "Gas!", lock: "Unlocked" }[dc];
        const icon = { motion: "mdi:motion-sensor", occupancy: "mdi:account", presence: "mdi:account", door: "mdi:door-open", window: "mdi:window-open", opening: "mdi:window-open", garage_door: "mdi:garage-open", moisture: "mdi:water-alert", smoke: "mdi:smoke", gas: "mdi:gas-cylinder", lock: "mdi:lock-open" }[dc];
        out.push({ id: s.entity_id, icon, text: label, alert: ["moisture", "smoke", "gas", "door", "window", "opening", "garage_door"].includes(dc), order: 50 });
      }
    }
    return out.sort((a, b) => a.order - b.order);
  }

  // One header pill per sensor type; tap cycles. Room temperature comes from the Versatile Thermostat when there is one.
  _pill(room) {
    const unit = this._hass.config?.unit_system?.temperature || "°C";
    const vt = this._states(room.entities).find((x) => domainOf(x.entity_id) === "climate" && vtUnderlying(x).length && x.attributes.current_temperature != null);
    const seen = new Set(), list = [];
    for (const m of this._meta(room)) {
      if (!m.dc || seen.has(m.dc)) continue;
      seen.add(m.dc);
      list.push(m.dc === "temperature" && vt ? { ...m, id: vt.entity_id, text: `${vt.attributes.current_temperature}${unit}` } : m);
    }
    if (vt && !seen.has("temperature")) list.unshift({ id: vt.entity_id, icon: "mdi:thermometer", text: `${vt.attributes.current_temperature}${unit}` });
    if (!list.length) return "";
    const m = list[(this._pillIdx?.[room.id] || 0) % list.length];
    return `<button class="rb rpill" data-pill="${esc(room.id)}" aria-label="Room sensors"><ha-icon icon="${m.icon}"></ha-icon>${esc(m.text)}</button>`;
  }

  /* --- room view --- */
  _roomView(room) {
    const lights = this._lights(room);
    const sum = this._lightSummary(lights);
    const ids = lights.map((l) => l.entity_id).join(",");
    const lit = sum.on.length > 0;
    const pill = this._pill(room);
    const chips = this._meta(room).filter((m) => !m.dc).map((m) => `<div class="chip glass ${m.alert ? "alert" : ""}" data-more="${esc(m.id)}"><ha-icon icon="${m.icon}"></ha-icon>${esc(m.text)}</div>`).join("");
    const header = lights.length
      ? this._dimCard({ key: "rhead", cls: "rhead", name: room.name, sub: this._lightsSub(lights, sum), sum, ids,
        lead: '<button class="rb" data-back aria-label="Back"><ha-icon icon="mdi:chevron-left"></ha-icon></button>',
        extra: `${pill}<button class="rb" data-openpicker aria-label="Light colours"><ha-icon icon="mdi:palette"></ha-icon></button>` })
      : `<div class="head"><button class="back glass" data-back><ha-icon icon="mdi:chevron-left"></ha-icon></button><h1>${esc(room.name)}</h1>${pill ? `<span style="margin-left:auto;display:flex">${pill}</span>` : ""}</div>`;
    const GROUPS = [["Lights", ["light"]], ["Switches", ["switch", "input_boolean"]], ["Climate", ["climate", "humidifier"]], ["Shades", ["cover"]], ["Fans", ["fan"]]];
    const name = (s) => s.attributes.friendly_name || "";
    const devs = this._controllable(room).sort((a, b) => name(a).localeCompare(name(b)));
    const grid = this._lightView() === "grid";
    const seg = `<button class="vtoggle" data-key="lviewbtn" data-lview="${grid ? "list" : "grid"}" aria-label="Switch to ${grid ? "list" : "grid"} view"><ha-icon icon="mdi:${grid ? "view-agenda" : "view-grid"}"></ha-icon></button>`;
    const section = (title, body) => (body ? `<div class="section sechead" data-key="sec-${title}"><span>${title}</span>${title === "Lights" ? seg : ""}</div>${body}` : "");
    const groups = GROUPS.map(([title, domains]) => {
      const rows = devs.filter((s) => domains.includes(domainOf(s.entity_id))).map((s) => this._device(s, room)).join("");
      return section(title, title === "Lights" && rows ? `<div class="${grid ? "lgrid" : "llist"}" data-key="lbody">${rows}</div>` : rows);
    }).join("");
    const media = this._roomMedia(room);
    const appl = (room.appliances || []).map((a) => this._applianceCard(a)).join("");
    return `${header}
      ${chips ? `<div class="chips">${chips}</div>` : ""}${section("Media", media)}${groups}${section("Appliances", appl)}${groups || appl || media ? "" : '<div class="empty">No controllable devices in this room.</div>'}${this._groupSheet()}`;
  }

  _applianceCard(a) {
    const st = (k) => { const x = a.ids[k] && this._hass.states[a.ids[k]]; return x && !["unavailable", "unknown", "none"].includes(x.state) ? x : null; };
    const machine = st("machine_state");
    if (!machine) return `<div class="dev glass" style="opacity:.5" data-key="ap${esc(a.key)}"><div class="row"><div class="ico"><ha-icon icon="mdi:washing-machine-off"></ha-icon></div><div class="grow"><div class="name">${esc(a.name || "Appliance")}</div><div class="sub">Unavailable</div></div></div></div>`;
    const pretty = (v) => { const t = String(v).replace(/_/g, " "); return t[0].toUpperCase() + t.slice(1); };
    const running = st("running")?.state === "on" || ["run", "running"].includes(machine.state);
    const paused = machine.state === "pause" || machine.state === "paused";
    const phase = st("progress")?.state;
    const pct = st("progress_percent") ? +st("progress_percent").state : null;
    const fin = st("estimated_finish")?.state;
    let left = null;
    if (fin && !isNaN(Date.parse(fin))) left = Math.max(0, Math.round((Date.parse(fin) - Date.now()) / 60000));
    else if (st("completion_time") && +st("completion_time").state > 0) left = Math.round(+st("completion_time").state);
    const fmtLeft = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);
    const active = running || paused;
    const icon = a.kind === "dryer" ? "mdi:tumble-dryer" : "mdi:washing-machine";
    const sub = active
      ? [paused ? "Paused" : phase && !["idle", "none", "run"].includes(phase) ? pretty(phase) : "Running", left != null ? `${fmtLeft(left)} left` : null].filter(Boolean).join(" · ")
      : ["finish", "finished", "complete", "completed"].includes(phase) ? "Done" : "Idle";
    const warn = [["detergent_low", "Detergent low"], ["softener_low", "Softener low"]].filter(([k]) => st(k)?.state === "on").map(([, t]) => t);
    const btn = (k, ic, label) => (a.ids[k] ? `<button class="btn" data-act="press" data-id="${a.ids[k]}" aria-label="${label}"><ha-icon icon="${ic}"></ha-icon></button>` : "");
    const ctrls = active ? (paused ? btn("start", "mdi:play", "Resume") : btn("pause", "mdi:pause", "Pause")) + btn("stop", "mdi:stop", "Stop") : "";
    const wrinkle = a.ids.wrinkle_prevent && this._hass.states[a.ids.wrinkle_prevent];
    const bar = active && pct != null ? `<div class="apbar"><i style="width:${Math.max(2, Math.min(100, pct))}%"></i></div>` : "";
        return `<div class="dev glass ${active ? "apon" : ""}" data-key="ap${esc(a.key)}"><div class="row">
      <div class="ico" data-more="${a.ids.machine_state}"><ha-icon icon="${icon}"></ha-icon></div>
      <div class="grow"><div class="name">${esc(a.name || (a.kind === "dryer" ? "Tumble dryer" : a.kind === "washer" ? "Washing machine" : "Appliance"))}</div><div class="sub">${esc(sub)}</div>${warn.length ? `<div class="sub warn">${esc(warn.join(" · "))}</div>` : ""}</div>
      ${ctrls ? `<div class="btns">${ctrls}</div>` : ""}</div>${bar}
      ${wrinkle && wrinkle.state !== "unavailable" ? `<div class="kv"><span>Wrinkle prevent</span><button class="switch ${wrinkle.state === "on" ? "on" : ""}" data-act="toggle" data-id="${wrinkle.entity_id}"></button></div>` : ""}</div>`;
  }

  _label(s, room) {
    let n = s.attributes.friendly_name || s.entity_id;
    if (n.toLowerCase().startsWith(room.name.toLowerCase() + " ") && n.length > room.name.length + 1) n = n.slice(room.name.length + 1), n = n[0].toUpperCase() + n.slice(1);
    return n;
  }

  _device(s, room) {
    const id = s.entity_id;
    const d = domainOf(id);
    const a = s.attributes;
    const on = s.state === "on";
    const unavailable = s.state === "unavailable";
    const icon = a.icon || DEFAULT_ICONS[d];
    const name = esc(this._label(s, room));
    const head = (sub, ctrl, ic = icon, ic_cls = "") => `<div class="row"><div class="ico ${ic_cls}" data-more="${id}"><ha-icon icon="${ic}"></ha-icon></div><div class="grow"><div class="name">${name}</div><div class="sub">${esc(sub)}</div></div>${ctrl || ""}</div>`;
    const sw = (act = "toggle") => `<button class="switch ${on ? "on" : ""}" data-act="${act}" data-id="${id}"></button>`;
    if (unavailable) return `<div class="dev glass" style="opacity:.5">${head("Unavailable")}</div>`;

    if (d === "light") {
      const sum = this._lightSummary([s]);
      return this._dimCard({ icon, key: id, name: this._label(s, room), sub: on ? (sum.dimmable ? `${sum.pct}%` : "On") : "Off", sum, ids: id, cls: this._lightView() === "grid" ? "tcard" : "", margin: this._lightView() === "grid" ? "" : "margin-bottom:10px;", nav: `data-pick="${id}"` });
    }
    if (d === "media_player") return this._mediaCard(s, this._label(s, room), false);
    if (d === "climate") {
      const step = a.target_temp_step || 0.5;
      const unit = this._hass.config?.unit_system?.temperature || "°C";
      const [cic, ccls] = this._climateIcon(s);
      return `<div class="dev glass ${this._clOpen?.has(id) ? "open" : ""}">${head(`${s.state}${a.hvac_action ? " · " + a.hvac_action : ""}${a.current_temperature != null ? " · now " + a.current_temperature + unit : ""}`,
        a.temperature != null ? `<div class="btns"><button class="btn" data-act="temp" data-id="${id}" data-d="${-step}">−</button><div class="target">${a.temperature}${unit}</div><button class="btn" data-act="temp" data-id="${id}" data-d="${step}">+</button></div>` : "", cic, ccls)}${this._radiators(s)}</div>`;
    }
    if (d === "cover") {
      const pos = a.current_position;
      return `<div class="dev glass">${head(s.state + (pos != null ? ` · ${pos}%` : ""),
        `<div class="btns"><button class="btn" data-act="cover_open" data-id="${id}"><ha-icon icon="mdi:arrow-up"></ha-icon></button><button class="btn" data-act="cover_stop" data-id="${id}"><ha-icon icon="mdi:stop"></ha-icon></button><button class="btn" data-act="cover_close" data-id="${id}"><ha-icon icon="mdi:arrow-down"></ha-icon></button></div>`)}
        ${pos != null ? `<input class="slider thin" type="range" min="0" max="100" value="${pos}" data-act="cover_pos" data-id="${id}">` : ""}</div>`;
    }
    if (d === "lock") {
      const locked = s.state === "locked";
      return `<div class="dev glass">${head(s.state, `<button class="btn" data-act="lock" data-id="${id}" data-locked="${locked ? 1 : 0}"><ha-icon icon="mdi:${locked ? "lock" : "lock-open"}"></ha-icon></button>`)}</div>`;
    }
    if (d === "fan" || d === "humidifier") {
      const pct = a.percentage ?? a.humidity;
      return `<div class="dev glass ${on ? "" : ""}">${head(on ? (pct != null ? pct + "%" : "On") : "Off", sw())}${on && a.percentage != null ? `<input class="slider thin" type="range" min="1" max="100" value="${a.percentage}" data-act="fan_pct" data-id="${id}">` : ""}</div>`;
    }
    return `<div class="dev glass">${head(on ? "On" : "Off", sw())}</div>`;
  }

  /* --- colour / white picker --- */
  _loadGroups() {
    if (!this._groups) { try { this._groups = JSON.parse(localStorage.getItem("glass-home-groups") || "{}"); } catch { this._groups = {}; } }
    return this._groups;
  }
  _saveGroups() { localStorage.setItem("glass-home-groups", JSON.stringify(this._groups)); this._groupsVer = (this._groupsVer || 0) + 1; }
  _supports(l, mode) {
    const m = l.attributes.supported_color_modes || [];
    if (mode === "any") return true;
    return mode === "white" ? m.includes("color_temp") : m.some((x) => ["hs", "xy", "rgb", "rgbw", "rgbww"].includes(x));
  }
  // Brightness-only / on-off lights: no colour position, shown on both wheels.
  _fixed(l) { return !this._supports(l, "color") && !this._supports(l, "white"); }
  _units(room, mode) {
    const all = this._lights(room).filter((l) => this._supports(l, mode) || this._fixed(l));
    const ids = new Set(all.map((l) => l.entity_id));
    const groups = (this._loadGroups()[room.id] || []).map((g) => g.filter((i) => ids.has(i))).filter((g) => g.length);
    const grouped = new Set(groups.flat());
    return [...groups, ...all.filter((l) => !grouped.has(l.entity_id)).map((l) => [l.entity_id])].map((members) => ({ key: members.join("+"), members }));
  }
  _mode_() { return this._mode || "color"; }

  _lightMode(l) {
    if (l.state !== "on") return null;
    const m = l.attributes.color_mode;
    if (m === "color_temp") return "white";
    return ["hs", "xy", "rgb", "rgbw", "rgbww"].includes(m) ? "color" : null;
  }
  _unitDisabled(u, mode) {
    return u.members.some((i) => { const m = this._lightMode(this._hass.states[i]); return m && m !== mode; });
  }
  _estKelvin(a) {
    if (a.color_temp_kelvin) return a.color_temp_kelvin;
    const c = a.rgb_color;
    if (!c) return 3000;
    let best = 3000, bd = Infinity;
    for (let k = 2000; k <= 6500; k += 100) {
      const r = kelvinToRGB(k), d = (r[0] - c[0]) ** 2 + (r[1] - c[1]) ** 2 + (r[2] - c[2]) ** 2;
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }
  _estHS(a) {
    if (a.hs_color) return a.hs_color;
    const c = a.rgb_color;
    if (!c) return [0, 0];
    const h = rgbToHue(c);
    const mx = Math.max(...c), mn = Math.min(...c);
    return [h < 0 ? 0 : h, mx ? ((mx - mn) / mx) * 100 : 0];
  }

  _unitBase(u, mode) {
    const st = u.members.map((i) => this._hass.states[i]);
    const ref = st.find((l) => !this._fixed(l)) || st[0];
    const a = this._fixed(ref) ? {} : ref.attributes;
    if (mode === "white") {
      const f = this._fixed(ref) ? 0.4 : Math.max(0, Math.min(1, (this._estKelvin(a) - 2000) / 4500));
      return { x: 50, y: 6 + 88 * f };
    }
    const [h, sat] = this._fixed(ref) ? [0, 0] : this._estHS(a);
    const r = (sat / 100) * 0.86 * 50, th = (h * Math.PI) / 180;
    return { x: 50 + r * Math.sin(th), y: 50 - r * Math.cos(th) };
  }

  // Nudge overlapping pins apart for display only.
  _spread(pos, mode) {
    const min = mode === "white" ? 10 : 13;
    for (let it = 0; it < 30; it++) {
      for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) {
        let dx = pos[j].x - pos[i].x, dy = mode === "white" ? 0 : pos[j].y - pos[i].y;
        const d = Math.hypot(dx, dy);
        if (d >= min) continue;
        if (d < 0.01) { const t = i * 2.4 + j; dx = Math.cos(t); dy = mode === "white" ? 0 : Math.sin(t); if (mode === "white" && Math.abs(dx) < 0.05) dx = 1; }
        const n = Math.hypot(dx, dy) || 1, push = (min - d) / 2;
        pos[i].x -= (dx / n) * push; pos[j].x += (dx / n) * push;
        if (mode !== "white") { pos[i].y -= (dy / n) * push; pos[j].y += (dy / n) * push; }
      }
    }
    pos.forEach((q) => {
      q.y = Math.max(6, Math.min(94, q.y));
      const hw = mode === "white" ? Math.sqrt(Math.max(0, 2500 - (q.y - 50) ** 2)) * 0.85 : 42;
      q.x = mode === "white" ? Math.max(50 - hw, Math.min(50 + hw, q.x)) : Math.max(8, Math.min(92, q.x));
    });
    return pos;
  }

  _ic(c) {
    const [r, g, b] = (c.match(/[\d.]+/g) || [255, 255, 255]).map(Number);
    return 0.299 * r + 0.587 * g + 0.114 * b > 170 ? "rgba(30,30,34,.85)" : "#fff";
  }

  _unitColor(u, mode) {
    const on = u.members.map((i) => this._hass.states[i]).filter((l) => l.state === "on");
    if (!on.length) return rgb(OFF);
    const a = on[0].attributes;
    if (mode === "white" && a.color_temp_kelvin) return rgb(kelvinToRGB(a.color_temp_kelvin));
    return rgb(lightRGB(on[0]));
  }

  _selUnits(units) {
    const sel = (this._sel || []).filter((k) => units.some((u) => u.key === k));
    return sel.length ? units.filter((u) => sel.includes(u.key)) : units;
  }

  // Switch lights to the given wheel mode, keeping their apparent colour.
  _convert(unit, mode) {
    for (const id of unit.members) {
      const l = this._hass.states[id];
      if (l.state !== "on" || !this._supports(l, mode) || this._lightMode(l) === mode) continue;
      if (mode === "white") {
        const lo = l.attributes.min_color_temp_kelvin || 2000, hi = l.attributes.max_color_temp_kelvin || 6500;
        this._call("light", "turn_on", { entity_id: id, color_temp_kelvin: Math.max(lo, Math.min(hi, this._estKelvin(l.attributes))) });
      } else this._call("light", "turn_on", { entity_id: id, hs_color: this._estHS(l.attributes) });
    }
  }

  _pickerView(room) {
    const mode = this._mode_();
    const lightsAll = this._lights(room);
    const hasColor = lightsAll.some((l) => this._supports(l, "color")), hasWhite = lightsAll.some((l) => this._supports(l, "white"));
    const units = this._units(room, mode);
    const allUnits = this._units(room, "any");
    const explicit = (this._sel || []).some((k) => units.some((u) => u.key === k));
    const sel = this._selUnits(units);
    const pcts = sel.flatMap((u) => u.members).map((i) => this._hass.states[i]).filter((l) => l.state === "on").map((l) => (l.attributes.brightness ?? 255) / 2.55);
    const pct = pcts.length ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length) : 0;
    const pos = this._spread(units.map((u) => this._unitBase(u, mode)), mode);
    const bulbs = units.map((u, i) => {
      const selected = explicit && sel.includes(u);
      const dis = this._unitDisabled(u, mode);
      const off = u.members.every((m) => this._hass.states[m].state !== "on");
      return `<div class="bulb ${selected ? "sel" : ""} ${explicit && !selected ? "dot" : ""} ${!explicit ? "unsel" : ""} ${dis ? "dis" : ""} ${off ? "off" : ""}" data-key="${esc(u.key)}" data-unit="${esc(u.key)}" style="left:${pos[i].x}%;top:${pos[i].y}%;--bc:${this._unitColor(u, mode)};--ic:${this._ic(this._unitColor(u, mode))}"><div class="pin"><div class="in">${u.members.length > 1 ? u.members.length : '<ha-icon icon="mdi:lightbulb"></ha-icon>'}</div></div></div>`;
    }).join("");
    const kstops = [2000, 3000, 4000, 5000, 6500].map((k) => rgb(kelvinToRGB(k))).join(",");
    const tiles = allUnits.map((u) => {
      const sts = u.members.map((i) => this._hass.states[i]);
      const on = sts.some((l) => l.state === "on");
      const name = u.members.length > 1 ? `Group of ${u.members.length}` : esc(this._label(sts[0], room));
      const selected = (this._sel || []).includes(u.key);
      return `<div class="tile ${on ? "on" : ""} ${selected ? "sel" : ""}" data-key="${esc(u.key)}" data-tile="${esc(u.key)}" style="${lightGradient((on ? sts.filter((l) => l.state === "on") : sts).map(lightRGB))}"><ha-icon icon="mdi:${u.members.length > 1 ? "lightbulb-group" : "lightbulb"}"></ha-icon><div class="n">${name}</div>
        <button class="switch ${on ? "on" : ""}" data-act="lights" data-ids="${u.members.join(",")}" data-on="${on ? 0 : 1}"></button></div>`;
    }).join("");
    const group = explicit && sel[0].members.length > 1;
    return `<div class="pkwrap"><div class="pktop"><div class="t">${esc(room.name)}</div><button class="back" data-back><ha-icon icon="mdi:close"></ha-icon></button></div>
        <div class="wheelrow">
          <div class="wheel" data-wheel="${mode}"><div class="disc ${mode}" style="${mode === "white" ? `background:linear-gradient(180deg,${kstops})` : ""}"></div>${bulbs || '<div class="empty">No lights support this mode.</div>'}</div>
          <div class="vs ${this._vsHide ? "hide" : ""}" data-vs><i style="height:${pct}%"></i><ha-icon icon="mdi:brightness-5"></ha-icon></div>
        </div>
        <div class="pkbar">
          ${hasColor ? `<button class="mbtn c ${mode === "color" ? "on" : ""}" data-mode="color"></button>` : ""}${hasWhite ? `<button class="mbtn w ${mode === "white" ? "on" : ""}" data-mode="white"></button>` : ""}
          ${group ? `<button class="pill first" data-ungroup><ha-icon icon="mdi:link-off"></ha-icon>Ungroup</button>` : ""}
          <button class="pill ${group ? "" : "first"}" data-sun><ha-icon icon="mdi:brightness-5"></ha-icon></button>
        </div>
        <div class="tiles">${tiles}</div></div>`;
  }

  _openPicker(entityId) {
    const room = this._rooms().find((r) => r.id === this._room);
    if (!room) return;
    const hasColor = this._lights(room).some((l) => this._supports(l, "color")), hasWhite = this._lights(room).some((l) => this._supports(l, "white"));
    this._mode = hasColor || !hasWhite ? "color" : "white";
    this._sel = [];
    if (entityId) {
      const st = this._hass.states[entityId];
      if (st && this._supports(st, "color")) this._mode = "color";
      else if (st && this._supports(st, "white")) this._mode = "white";
      const u = this._units(room, this._mode).find((x) => x.members.includes(entityId));
      if (u) this._sel = [u.key];
    }
    history.pushState({ glassRoom: this._room, glassPicker: true }, "");
    this._picker = true;
    this._refs = null;
    this._render();
  }

  // Leading + trailing throttle per key: the newest value is always sent, never faster than every `ms`.
  _throttle(fn, ms = 200, key = "d") {
    const t = ((this._tt ||= {})[key] ||= { last: 0, timer: 0 });
    clearTimeout(t.timer);
    const wait = t.last + ms - Date.now();
    if (wait <= 0) { t.last = Date.now(); fn(); }
    else t.timer = setTimeout(() => { t.last = Date.now(); fn(); }, wait);
  }
  _cancelThrottle(key = "d") { clearTimeout(this._tt?.[key]?.timer); }


  _bulbStart(e, el) {
    const wheel = el.closest("[data-wheel]");
    const room = this._rooms().find((r) => r.id === this._room);
    const units = this._units(room, wheel.dataset.wheel);
    el.setPointerCapture(e.pointerId);
    this._bdrag = { el, wheel, room, units, fixed: units.find((u) => u.key === el.dataset.unit).members.every((i) => this._fixed(this._hass.states[i])), unit: units.find((u) => u.key === el.dataset.unit), mode: wheel.dataset.wheel, rect: wheel.getBoundingClientRect(), x0: e.clientX, y0: e.clientY, moved: false };
    this._dragging = true;
  }

  _bulbMove(e) {
    const d = this._bdrag;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return;
    if (!d.moved) { d.moved = true; d.el.classList.add("drag"); d.el.classList.remove("dis"); }
    const R = d.rect.width / 2;
    const dx = (e.clientX - d.rect.left - R) / R, dy = (e.clientY - d.rect.top - R) / R;
    const dist = Math.hypot(dx, dy);
    let left, top, call;
    if (d.fixed) {
      left = Math.max(8, Math.min(92, ((e.clientX - d.rect.left) / d.rect.width) * 100));
      top = Math.max(8, Math.min(94, ((e.clientY - d.rect.top) / d.rect.height) * 100));
      d.el.style.left = `${left}%`;
      d.el.style.top = `${top}%`;
      return;
    }
    if (d.mode === "color") {
      const hue = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
      const sat = Math.min(1, dist / 0.86);
      const r = sat * 0.86 * 50, th = (hue * Math.PI) / 180;
      left = 50 + r * Math.sin(th);
      top = 50 - r * Math.cos(th);
      d.val = { hs_color: [Math.round(hue * 10) / 10, Math.round(sat * 1000) / 10] };
      { const c = rgb(hsToRGB(hue, sat * 100)); d.el.style.setProperty("--bc", c); d.el.style.setProperty("--ic", this._ic(c)); }
    } else {
      const f = Math.max(0, Math.min(1, ((e.clientY - d.rect.top) / d.rect.height * 100 - 6) / 88));
      left = parseFloat(d.el.style.left);
      top = 6 + 88 * f;
      d.val = { color_temp_kelvin: Math.round(2000 + f * 4500) };
      { const c = rgb(kelvinToRGB(d.val.color_temp_kelvin)); d.el.style.setProperty("--bc", c); d.el.style.setProperty("--ic", this._ic(c)); }
    }
    d.el.style.left = `${left}%`;
    d.el.style.top = `${top}%`;
    const cap = d.unit.members.filter((i) => this._supports(this._hass.states[i], d.mode));
    this._throttle(() => this._call("light", "turn_on", { entity_id: cap, transition: 0.25, ...d.val }), 200, "bulb");
  }

  _bulbEnd(e, cancel) {
    const d = this._bdrag;
    if (!d) return;
    this._bdrag = null;
    d.el.classList.remove("drag");
    if (d.moved && !cancel) {
      if (!d.fixed) this._call("light", "turn_on", { entity_id: d.unit.members.filter((i) => this._supports(this._hass.states[i], d.mode)), ...d.val });
      this._sel = [d.unit.key];
      const me = d.el.getBoundingClientRect(), mx = me.left + me.width / 2, my = me.top + me.height / 2;
      const target = d.units.find((u) => {
        if (u === d.unit) return false;
        const b = d.wheel.querySelector(`[data-unit="${CSS.escape(u.key)}"]`).getBoundingClientRect();
        return Math.hypot(b.left + b.width / 2 - mx, b.top + b.height / 2 - my) < 30;
      });
      if (target) this._merge(d.room, d.unit, target);
    } else if (!d.moved && !cancel) {
      const was = (this._sel || []).length === 1 && this._sel[0] === d.unit.key;
      this._sel = was ? [] : [d.unit.key];
      if (!was) this._convert(d.unit, d.mode);
    }
    setTimeout(() => { this._dragging = false; this._refs = null; this._render(); }, d.moved ? 350 : 0);
    if (!d.moved) { this._dragging = false; this._refs = null; this._render(); }
  }

  _merge(room, a, b) {
    const ids = new Set([...a.members, ...b.members]);
    const g = this._loadGroups();
    g[room.id] = (g[room.id] || []).filter((grp) => !grp.some((i) => ids.has(i)));
    g[room.id].push([...b.members, ...a.members]);
    this._sel = [[...b.members, ...a.members].join("+")];
    this._saveGroups();
  }

  _ungroup() {
    const room = this._rooms().find((r) => r.id === this._room);
    const units = this._units(room, this._mode_());
    const sel = this._selUnits(units)[0];
    const g = this._loadGroups();
    g[room.id] = (g[room.id] || []).filter((grp) => !grp.some((i) => sel.members.includes(i)));
    this._sel = [];
    this._saveGroups();
    this._refs = null;
    this._render();
  }

  _vsMove(e, end) {
    const d = this._vdrag;
    if (!d) return;
    const v = Math.max(1, Math.min(100, Math.round((1 - (e.clientY - d.rect.top) / d.rect.height) * 100)));
    d.el.querySelector("i").style.height = `${v}%`;
    d.v = v;
    const send = () => this._call("light", "turn_on", { entity_id: d.ids, brightness_pct: v, transition: end ? 0.3 : 0.25 });
    if (end) { this._cancelThrottle("vs"); send(); } else this._throttle(send, 200, "vs");
  }

  _vsStart(e, el) {
    const room = this._rooms().find((r) => r.id === this._room);
    const ids = this._selUnits(this._units(room, this._mode_())).flatMap((u) => u.members);
    el.setPointerCapture(e.pointerId);
    this._vdrag = { el, ids, rect: el.getBoundingClientRect() };
    el.classList.add("drag");
    this._dragging = true;
    this._vsMove(e);
  }

  _vsEnd(e) {
    const d = this._vdrag;
    if (!d) return;
    this._vsMove(e, true);
    this._vdrag = null;
    d.el.classList.remove("drag");
    setTimeout(() => { this._dragging = false; this._refs = null; this._render(); }, 350);
  }

  /* --- events --- */
  _more(id) { this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: id }, bubbles: true, composed: true })); }
  _call(d, s, data) {
    this._optimistic(d, s, data);
    this._raw.callService(d, s, data);
    this._applyOpt();
    if (!this._dragging) { this._refs = null; this._render(); }
  }

  _click(e) {
    if (this._swallow) return;
    const menu = this.shadowRoot.querySelector("[data-menupanel]");
    if (e.target.closest?.("[data-menu]")) { menu.classList.toggle("open"); return; }
    if (e.target.closest?.("[data-kiosk]")) { menu.classList.remove("open"); this._setKiosk(!this._kioskOn()); return; }
    if (e.target.closest?.("[data-reload]")) { location.reload(); return; }
    menu?.classList.remove("open");
    const t = e.target;
    if (t.classList?.contains("slider") || t.closest("[data-dim]")) { e.stopPropagation(); return; }
    const more = t.closest("[data-more]");
    if (more) { e.stopPropagation(); this._more(more.dataset.more); return; }
    if (t.closest("[data-back]")) { history.back(); return; }
    if (t.closest("[data-unit]") || t.closest("[data-vs]") || t.closest("[data-wheel]")) return;
    const md = t.closest("[data-mode]");
    if (md) {
      const room = this._rooms().find((r) => r.id === this._room);
      this._mode = md.dataset.mode;
      for (const u of this._units(room, this._mode)) if ((this._sel || []).includes(u.key)) this._convert(u, this._mode);
      this._refs = null;
      this._render();
      return;
    }
    if (t.closest("[data-sun]")) { this._vsHide = !this._vsHide; this._refs = null; this._render(); return; }
    if (t.closest("[data-ungroup]")) { this._ungroup(); return; }
    const pw = t.closest("[data-power]");
    if (pw) {
      const room = this._rooms().find((r) => r.id === this._room);
      const ids = this._selUnits(this._units(room, this._mode_())).flatMap((u) => u.members);
      this._call("light", pw.dataset.power === "1" ? "turn_on" : "turn_off", { entity_id: ids });
      return;
    }
    if (t.closest("[data-openpicker]")) { this._openPicker(); return; }
    if (t.closest(".sumbtn")) {
      this._sumOpen = !this._summaryOpen();
      localStorage.setItem("glass-home-summary", this._sumOpen ? "1" : "0");
      this._refs = null;
      this._render();
      return;
    }
    const kp = t.closest("[data-kp]");
    if (kp) { this._keypress(kp.dataset.kp); return; }
    if (t.closest("[data-kpclose]") && !t.closest(".sheet")) { this._closeSheet("_keypad"); return; }
    const lv = t.closest("[data-lview]");
    if (lv) { this._switchLights(lv.dataset.lview); return; }
    const sc = t.closest("[data-sheetclose]");
    if (sc && !t.closest(".sheet")) { this._closeSheet(sc.dataset.sheetclose); return; }
    const src = t.closest("[data-src]");
    if (src) { this._src = src.dataset.src; this._refs = null; this._render(); return; }
    const pa = t.closest("[data-pickapp]");
    if (pa) { this._call("media_player", "select_source", { entity_id: this._src, source: pa.dataset.pickapp }); this._closeSheet("_src"); return; }
    const rem = t.closest("[data-rem]");
    if (rem) { this._rem = rem.dataset.rem; this._refs = null; this._render(); return; }
    const rk = t.closest("[data-rk]");
    if (rk) { this._raw.callService("remote", "send_command", { entity_id: this._rem, command: rk.dataset.rk }); return; }
    const gj = t.closest("[data-gj]");
    if (gj) { this._groupToggle(gj); return; }
    const gr = t.closest("[data-grp]");
    if (gr) { this._grp = gr.dataset.grp; this._refs = null; this._render(); return; }
    if (t.closest("[data-grpclose]") && !t.closest(".sheet")) { this._closeSheet("_grp"); return; }
    const ed = t.closest("[data-eday]");
    if (ed) { this._eSel = this._eSel === +ed.dataset.eday ? null : +ed.dataset.eday; this._enVer = (this._enVer || 0) + 1; this._render(); return; }
    const tab = t.closest("[data-tab]");
    if (tab) {
      const k = tab.dataset.tab;
      if (k === "home") { if (this._detail) history.back(); else this._scrollTop(0); }
      else if (this._detail === k) this._scrollTop(0);
      else this._openDetail(k, !!this._detail);
      return;
    }
    const dt = t.closest("[data-detail]");
    if (dt) { this._openDetail(dt.dataset.detail); return; }
    const fl = t.closest("[data-floor]");
    if (fl) { this._floor = fl.dataset.floor; this._refs = null; this._render(); return; }
    const act = t.closest("[data-act]");
    if (act && act.tagName !== "INPUT") { e.stopPropagation(); this._act(act); return; }
    const pl = t.closest("[data-pill]");
    if (pl) {
      const idx = (this._pillIdx ||= {});
      idx[pl.dataset.pill] = (idx[pl.dataset.pill] || 0) + 1;
      this._pillVer = (this._pillVer || 0) + 1;
      this._render();
      return;
    }
    const cx = t.closest("[data-clx]");
    if (cx) {
      const set = (this._clOpen ||= new Set());
      set.has(cx.dataset.clx) ? set.delete(cx.dataset.clx) : set.add(cx.dataset.clx);
      cx.closest(".dev").classList.toggle("open");
      return;
    }
    const mx = t.closest("[data-mpx]");
    if (mx) {
      const set = (this._mpOpen ||= new Set());
      set.has(mx.dataset.mpx) ? set.delete(mx.dataset.mpx) : set.add(mx.dataset.mpx);
      mx.closest(".mcard").classList.toggle("open");
      return;
    }
    const tile = t.closest("[data-tile]");
    if (tile) {
      const k = tile.dataset.tile;
      const room = this._rooms().find((r) => r.id === this._room);
      this._sel = (this._sel || []).length === 1 && this._sel[0] === k ? [] : [k];
      const u = this._units(room, this._mode_()).find((x) => x.key === k);
      if (u && this._sel.length) this._convert(u, this._mode_());
      this._refs = null;
      this._render();
      return;
    }
    const pick = t.closest("[data-pick]");
    if (pick) { this._openPicker(pick.dataset.pick); return; }
    const room = t.closest("[data-room]");
    if (room) {
      this._room = room.dataset.room;
      history.pushState({ glassRoom: this._room }, "");
      this._refs = null;
      this._render();
      this._scrollTop(0);
    }
  }

  _act(el) {
    const { act, id } = el.dataset;
    const ids = (el.dataset.ids || "").split(",").filter(Boolean);
    switch (act) {
      case "lights": this._call("light", el.dataset.on === "1" ? "turn_on" : "turn_off", { entity_id: ids }); break;
      case "alarm": {
        const a = this._hass.states[id];
        if (a?.attributes.code_format) {
          this._keypad = { id, svc: el.dataset.svc, label: el.textContent.trim(), code: "" };
          this._refs = null;
          this._render();
        } else this._call("alarm_control_panel", el.dataset.svc, { entity_id: id });
        break;
      }
      case "toggle": this._call("homeassistant", "toggle", { entity_id: id }); break;
      case "press": this._call("button", "press", { entity_id: id }); break;
      case "mp_on": this._call("media_player", "turn_on", { entity_id: id }); break;
      case "mp_off": this._call("media_player", "turn_off", { entity_id: id }); break;
      case "mp_pp": this._call("media_player", "media_play_pause", { entity_id: id }); break;
      case "mp_prev": this._call("media_player", "media_previous_track", { entity_id: id }); break;
      case "mp_next": this._call("media_player", "media_next_track", { entity_id: id }); break;
      case "cover_open": this._call("cover", "open_cover", { entity_id: id }); break;
      case "cover_close": this._call("cover", "close_cover", { entity_id: id }); break;
      case "cover_stop": this._call("cover", "stop_cover", { entity_id: id }); break;
      case "lock": this._call("lock", el.dataset.locked === "1" ? "unlock" : "lock", { entity_id: id }); break;
      case "temp": {
        const cur = this._hass.states[id].attributes.temperature;
        this._call("climate", "set_temperature", { entity_id: id, temperature: Math.round((cur + +el.dataset.d) * 10) / 10 });
        break;
      }
    }
  }

  // Only the thumb starts a dim, and only after a deliberate horizontal move, so scrolling past cards never dims.
  _dimStart(e, dim) {
    dim.setPointerCapture?.(e.pointerId);
    this._pend = { e, dim, x: e.clientX, y: e.clientY };
  }

  _dimBegin(e) {
    const { dim } = this._pend;
    this._pend = null;
    const card = dim.closest(".card");
    this._drag = { dim, card, rect: card.getBoundingClientRect(), ids: (dim.dataset.ids || "").split(",").filter(Boolean), sub: card.querySelector(".sub"), v: null };
    this._dragging = true;
    const cr = this._drag.rect, tr = dim.querySelector(".track").getBoundingClientRect();
    card.style.setProperty("--ch", `${cr.height}px`);
    card.style.setProperty("--dy", `${cr.top + cr.height / 2 - (tr.top + tr.height / 2)}px`);
    this._drag.tr = tr;
    // Relative drag: starts at the current level wherever the finger lands.
    this._drag.v0 = Math.max(1, Math.min(100, Math.round((parseFloat(card.style.getPropertyValue("--p")) || 0) * 100)));
    this._drag.x0 = e.clientX;
    card.classList.add("dragging");
    this._drag.swapping = true;
    this._swap(this._drag.sub, `${this._drag.v0}%`);
    setTimeout(() => { if (this._drag) this._drag.swapping = false; }, 160);
    this._dimMove(e);
  }

  _dimMove(e) {
    const pd = this._pend;
    if (pd) {
      if (Math.abs(e.clientY - pd.y) > 10 && Math.abs(e.clientY - pd.y) > Math.abs(e.clientX - pd.x)) { this._pend = null; return; }
      if (Math.abs(e.clientX - pd.x) < 8) return;
      this._dimBegin(e);
    }
    const d = this._drag;
    if (!d) return;
    const v = Math.max(1, Math.min(100, Math.round(d.v0 + ((e.clientX - d.x0) / (d.tr.width - 22)) * 100)));
    d.v = v;
    d.card.style.setProperty("--p", v / 100);
    d.dim.querySelector("i").style.width = thumbPos(v);
    d.dim.querySelector("b").style.left = thumbPos(v);
    d.card.querySelector(".shade").style.left = `${d.tr.left - d.rect.left + 11 + ((d.tr.width - 22) * v) / 100}px`;
    if (d.sub.textContent !== `${v}%` && !d.swapping) d.sub.textContent = `${v}%`;
    // One service call for all lights so they change together; the throttle keeps zigbee traffic low.
    this._throttle(() => this._call("light", "turn_on", { entity_id: d.ids, brightness_pct: v, transition: 0.25 }), 200, "dim");
  }

  // Press and hold a grid tile, then drag; the level follows the finger's height in the tile, like the horizontal slider.
  _holdDown(e) {
    const card = e.target.closest?.("[data-hold]");
    if (!card || e.target.closest(".switch")) return;
    this._holdCancel();
    this._hold = { card, x: e.clientX, y: e.clientY, id: e.pointerId, active: false, rect: card.getBoundingClientRect(), ids: card.dataset.ids.split(",").filter(Boolean), v0: +card.dataset.pct || 1 };
    this._hold.timer = setTimeout(() => this._holdActivate(), 180);
  }

  _holdActivate() {
    const h = this._hold;
    if (!h) return;
    h.active = true;
    h.sub = h.card.querySelector(".sub");
    h.v = Math.max(1, Math.min(100, Math.round(((h.rect.bottom - h.y) / h.rect.height) * 100)));
    this._dragging = true;
    this._lockScroll(h.card);
    try { h.card.setPointerCapture(h.id); } catch (_) { /* pointer already gone */ }
    navigator.vibrate?.(8);
    this._call("light", "turn_on", { entity_id: h.ids, brightness_pct: h.v, transition: 0.25 });
    h.card.style.setProperty("--vp", h.v / 100);
    h.card.classList.add("vdrag");
    this._swap(h.sub, `${h.v}%`);
  }

  // Stops the page scrolling under the finger once a hold is active (touch-action can't change mid-gesture).
  _lockScroll(from) {
    this._locked = [];
    let n = from;
    while (n) {
      n = n.parentNode instanceof ShadowRoot ? n.parentNode.host : n.parentElement || (n === document.documentElement ? null : n.parentNode);
      if (n && n.nodeType === 1 && n.scrollHeight > n.clientHeight + 1 && /auto|scroll|visible/.test(getComputedStyle(n).overflowY) || n === document.documentElement) {
        if (n) { this._locked.push([n, n.style.overflowY]); n.style.overflowY = "hidden"; }
      }
      if (!n || n === document.documentElement) break;
    }
  }

  _unlockScroll() {
    (this._locked || []).forEach(([n, v]) => { n.style.overflowY = v; });
    this._locked = [];
  }

  _holdMove(e) {
    const h = this._hold;
    if (!h) return;
    if (!h.active) {
      if (Math.hypot(e.clientX - h.x, e.clientY - h.y) > 8) this._holdCancel();
      return;
    }
    h.v = Math.max(1, Math.min(100, Math.round(((h.rect.bottom - e.clientY) / h.rect.height) * 100)));
    h.card.style.setProperty("--vp", h.v / 100);
    if (h.sub.textContent !== `${h.v}%` && !h.swapping) h.sub.textContent = `${h.v}%`;
    this._throttle(() => this._call("light", "turn_on", { entity_id: h.ids, brightness_pct: h.v, transition: 0.25 }), 200, "hold" + h.ids[0]);
  }

  _holdCancel() {
    if (this._hold) clearTimeout(this._hold.timer);
    if (this._hold && !this._hold.active) this._hold = null;
  }

  _holdEnd(e, cancel) {
    const h = this._hold;
    if (!h) return;
    clearTimeout(h.timer);
    this._hold = null;
    if (!h.active) return;
    this._unlockScroll();
    h.card.classList.remove("vdrag");
    this._swap(h.sub, h.card.querySelector(".sub").dataset.sub);
    this._cancelThrottle("hold" + h.ids[0]);
    if (!cancel) this._call("light", "turn_on", { entity_id: h.ids, brightness_pct: h.v, transition: 0.3 });
    this._swallow = true;
    setTimeout(() => { this._swallow = false; }, 400);
    setTimeout(() => { this._dragging = false; this._refs = null; this._render(); }, 800);
  }

  _swap(el, text) {
    el.classList.add("swap");
    setTimeout(() => { el.textContent = text; el.classList.remove("swap"); }, 150);
  }

  _dimEnd(e, cancel) {
    this._pend = null;
    const d = this._drag;
    if (!d) return;
    this._drag = null;
    d.card.classList.remove("dragging");
    d.card.querySelector(".shade").style.left = "";
    this._swap(d.sub, d.sub.dataset.sub);
    this._cancelThrottle("dim");
    if (!cancel && d.v != null) this._call("light", "turn_on", { entity_id: d.ids, brightness_pct: d.v, transition: 0.3 });
    setTimeout(() => { this._dragging = false; this._refs = null; this._render(); }, 800);
  }

  _input(e) {
    const t = e.target;
    if (t.classList?.contains("slider")) t.style.setProperty("--v", `${t.value}%`);
    if (t.dataset?.act === "vol") this._throttle(() => this._call("media_player", "volume_set", { entity_id: t.dataset.id, volume_level: +t.value / 100 }), 150, "vol" + t.dataset.id);
  }

  _change(e) {
    const t = e.target;
    if (!t.classList?.contains("slider")) return;
    const v = +t.value;
    const { act, id } = t.dataset;
    const ids = (t.dataset.ids || "").split(",").filter(Boolean);
    if (act === "dim") this._call("light", "turn_on", { entity_id: ids, brightness_pct: v });
    else if (act === "vol") this._call("media_player", "volume_set", { entity_id: id, volume_level: v / 100 });
    else if (act === "cover_pos") this._call("cover", "set_cover_position", { entity_id: id, position: v });
    else if (act === "fan_pct") this._call("fan", "set_percentage", { entity_id: id, percentage: v });
    this._dragging = false;
  }
}
customElements.define("glass-home-card", GlassHomeCard);

/* ---------- strategy ---------- */

class GlassHomeStrategy extends HTMLElement {
  static async generate(config, hass) {
    const [floors, areas, devices, entities] = await Promise.all([
      hass.callWS({ type: "config/floor_registry/list" }),
      hass.callWS({ type: "config/area_registry/list" }),
      hass.callWS({ type: "config/device_registry/list" }),
      hass.callWS({ type: "config/entity_registry/list" }),
    ]);
    return {
      title: config.title || "Home",
      views: [{ title: "Home", path: "home", panel: true, cards: [{ type: "custom:glass-home-card", model: buildModel({ floors, areas, devices, entities }) }] }],
    };
  }
}
customElements.define("ll-strategy-dashboard-glass-home", GlassHomeStrategy);
window.customStrategies = window.customStrategies || [];
window.customStrategies.push({
  type: "glass-home",
  strategyType: "dashboard",
  name: "Hassue",
  description: "Automatic iOS-style glass dashboard built from your floors, areas and devices.",
  documentationURL: "https://github.com/lordoscar/hassue",
});
window.customCards = window.customCards || [];
window.customCards.push({ type: "glass-home-card", name: "Glass Home", description: "iOS-style home overview" });
