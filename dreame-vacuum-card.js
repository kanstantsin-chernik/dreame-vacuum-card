/*
 * Open Dreame Vacuum Card — a Dreamehome-app style Lovelace card for the
 * Tasshack/dreame-vacuum integration (domain `dreame_vacuum`).
 *
 * Single ES module, no build step, no external imports.
 * Element: <open-dreame-vacuum-card>   Lovelace type: custom:open-dreame-vacuum-card
 * (The integration ships its own proprietary `dreame-vacuum-card`; a different
 * tag avoids a customElements name clash when both are loaded.)
 *
 * MIT licensed. Ideas (not code) from PiotrMachowski/lovelace-xiaomi-vacuum-map-card
 * (calibration-points affine mapping, room/zone/point modes) — see README.
 */

const VERSION = '1.1.7';
const TAG = 'open-dreame-vacuum-card';

/* ---------------------------------------------------------------- helpers */

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const pretty = (s) => {
  s = String(s ?? '');
  if (!s) return '';
  s = s.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const BAD = new Set(['unavailable', 'unknown', '', undefined, null]);
const isOk = (so) => !!so && !BAD.has(so.state);

const fmtMinutes = (m) => {
  m = Math.round(Number(m));
  if (!Number.isFinite(m)) return '';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
};

const fmtNum = (v, digits) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v ?? '');
  const d = digits ?? (Math.abs(n) >= 100 ? 0 : Math.abs(n) >= 10 ? 0 : 1);
  return n.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: 0 });
};

/** Solve the affine map vacuum->image from 3 calibration points. */
function buildTransform(points) {
  if (!Array.isArray(points) || points.length < 3) return null;
  const p = points.slice(0, 3);
  const [a, b, c] = p.map((q) => [Number(q?.vacuum?.x), Number(q?.vacuum?.y), Number(q?.map?.x), Number(q?.map?.y)]);
  if ([a, b, c].flat().some((n) => !Number.isFinite(n))) return null;
  const det = a[0] * (b[1] - c[1]) - a[1] * (b[0] - c[0]) + (b[0] * c[1] - c[0] * b[1]);
  if (Math.abs(det) < 1e-9) return null;
  // Solve [vx vy 1] * [k1 k2 k3]^T = m for each image axis (Cramer's rule).
  const solve = (m0, m1, m2) => {
    const k1 = (m0 * (b[1] - c[1]) - a[1] * (m1 - m2) + (m1 * c[1] - m2 * b[1])) / det;
    const k2 = (a[0] * (m1 - m2) - m0 * (b[0] - c[0]) + (b[0] * m2 - c[0] * m1)) / det;
    const k3 = (a[0] * (b[1] * m2 - c[1] * m1) - a[1] * (b[0] * m2 - c[0] * m1) + m0 * (b[0] * c[1] - c[0] * b[1])) / det;
    return [k1, k2, k3];
  };
  const X = solve(a[2], b[2], c[2]);
  const Y = solve(a[3], b[3], c[3]);
  const d2 = X[0] * Y[1] - X[1] * Y[0];
  if (Math.abs(d2) < 1e-12) return null;
  return {
    toMap: (vx, vy) => [X[0] * vx + X[1] * vy + X[2], Y[0] * vx + Y[1] * vy + Y[2]],
    toVac: (mx, my) => {
      const u = mx - X[2];
      const v = my - Y[2];
      return [(Y[1] * u - X[1] * v) / d2, (-Y[0] * u + X[0] * v) / d2];
    },
  };
}

/* ------------------------------------------------------- entity catalogue */

// Fine-tune controls shown on the Clean tab in Manual mode (collapsed).
const MANUAL_TUNE = ['select.suction_level', 'number.wetness_level', 'select.mop_pad_humidity', 'select.cleaning_route', 'switch.customized_cleaning'];

// Cleaning-row choices -> option per entity (Genius uses cleangenius_mode, Manual uses cleaning_mode).
const CLEAN_CHOICES = [
  ['vm', 'Vacuum & Mop', 'mdi:robot-vacuum', 'vacuum_and_mop', 'sweeping_and_mopping', 'Vac & Mop'],
  ['mav', 'Mop after Vacuum', 'mdi:water-sync', 'mop_after_vacuum', 'mopping_after_sweeping', 'Mop after'],
];

const STATION_STATUS = [
  ['sensor.self_wash_base_status', 'mdi:washing-machine'],
  ['sensor.auto_empty_status', 'mdi:delete-restore'],
  ['sensor.clean_water_tank_status', 'mdi:cup-water'],
  ['sensor.dirty_water_tank_status', 'mdi:bucket-outline'],
  ['sensor.dust_bag_status', 'mdi:shopping-outline'],
  ['sensor.detergent_status', 'mdi:bottle-tonic-outline'],
  ['sensor.mop_pad', 'mdi:square-rounded-outline'],
  ['sensor.hot_water_status', 'mdi:water-thermometer'],
  ['sensor.station_drainage_status', 'mdi:pipe-valve'],
  ['sensor.drainage_status', 'mdi:water-pump'],
  ['sensor.dust_collection', 'mdi:delete-variant'],
];

const STATION_ACTIONS = [
  ['button.self_clean', 'Wash mop', 'mdi:washing-machine', false],
  ['button.manual_drying', 'Dry mop', 'mdi:hair-dryer', false],
  ['button.start_auto_empty', 'Empty dustbin', 'mdi:delete-restore', false],
  ['button.base_station_cleaning', 'Clean base', 'mdi:spray-bottle', true],
  ['button.water_tank_draining', 'Drain water tank', 'mdi:water-minus', true],
  ['button.empty_water_tank', 'Empty water tank', 'mdi:cup-off-outline', true],
  ['button.base_station_self_repair', 'Base self-repair', 'mdi:wrench-cog', true],
];

const STATION_SETTINGS = [
  'select.auto_empty_mode',
  'switch.self_clean',
  'select.self_clean_frequency',
  'number.self_clean_area',
  'number.self_clean_time',
  'select.washing_mode',
  'select.water_temperature',
  'switch.auto_drying',
  'select.drying_time',
  'select.auto_rewashing',
  'switch.smart_mop_washing',
  'switch.auto_water_refilling',
  'switch.mop_washing_with_detergent',
  'switch.mopping_with_detergent',
  'switch.auto_mount_mop',
  'switch.hair_compression',
  'switch.pressurized_cleaning',
];

// [percent sensor, time-left sensor, reset button, icon]
const CONSUMABLES = [
  ['main_brush', 'main_brush_left', 'main_brush_time_left', 'reset_main_brush', 'mdi:brush'],
  ['side_brush', 'side_brush_left', 'side_brush_time_left', 'reset_side_brush', 'mdi:pinwheel-outline'],
  ['filter', 'filter_left', 'filter_time_left', 'reset_filter', 'mdi:air-filter'],
  ['mop_pad', 'mop_pad_left', 'mop_pad_time_left', 'reset_mop_pad', 'mdi:square-rounded'],
  ['sensor', 'sensor_dirty_left', 'sensor_dirty_time_left', 'reset_sensor', 'mdi:radar'],
  ['wheel', 'wheel_dirty_left', 'wheel_dirty_time_left', 'reset_wheel', 'mdi:tire'],
  ['silver_ion', 'silver_ion_left', 'silver_ion_time_left', 'reset_silver_ion', 'mdi:shimmer'],
  ['detergent', 'detergent_left', 'detergent_time_left', 'reset_detergent', 'mdi:bottle-tonic-outline'],
  ['squeegee', 'squeegee_left', 'squeegee_time_left', 'reset_squeegee', 'mdi:wiper'],
  ['tank_filter', 'tank_filter_left', 'tank_filter_time_left', 'reset_tank_filter', 'mdi:filter-outline'],
  ['dust_bag', 'dust_bag_left', 'dust_bag_time_left', 'reset_dust_bag', 'mdi:shopping-outline'],
  ['deodorizer', 'deodorizer_left', 'deodorizer_time_left', 'reset_deodorizer', 'mdi:scent'],
  ['scale_inhibitor', 'scale_inhibitor_left', 'scale_inhibitor_time_left', 'reset_scale_inhibitor', 'mdi:water-opacity'],
];

const SETTINGS_GROUPS = [
  ['Cleaning', 'mdi:broom', [
    'select.cleangenius', 'select.cleangenius_mode', 'select.cleaning_mode', 'select.suction_level',
    'number.wetness_level', 'select.mop_pad_humidity', 'select.cleaning_route', 'switch.customized_cleaning',
    'select.carpet_cleaning',
    'switch.resume_cleaning', 'switch.carpet_boost', 'switch.intensive_carpet_cleaning', 'switch.clean_carpets_first',
    'switch.lift_chassis_on_carpet', 'switch.side_brush_carpet_rotate', 'switch.side_reach', 'switch.mop_extend',
    'select.mop_extend_frequency', 'switch.gap_cleaning_extension', 'switch.mopping_under_furnitures',
    'switch.floor_direction_cleaning', 'switch.large_particles_boost', 'switch.max_suction_power',
    'select.low_lying_area_frequency', 'select.auto_recleaning', 'switch.obstacle_crossing',
    'switch.dynamic_obstacle_cleaning',
  ]],
  ['Obstacles & AI', 'mdi:eye-outline', [
    'switch.obstacle_avoidance', 'switch.ai_obstacle_detection', 'switch.ai_pet_detection',
    'switch.ai_furniture_detection', 'switch.ai_fluid_detection', 'switch.fuzzy_obstacle_detection',
    'switch.collision_avoidance', 'switch.stain_avoidance', 'switch.pet_focused_detection',
    'switch.intelligent_recognition', 'switch.ai_obstacle_picture', 'switch.ai_obstacle_image_upload',
    'switch.pet_picture', 'switch.fill_light', 'switch.camera_light_brightness_auto',
    'number.camera_light_brightness', 'switch.human_follow',
  ]],
  ['Do not disturb & sound', 'mdi:bell-sleep-outline', [
    'switch.dnd', 'time.dnd_start', 'time.dnd_end', 'switch.dnd_disable_resume_cleaning',
    'switch.dnd_disable_auto_empty', 'switch.dnd_reduce_volume', 'number.volume', 'switch.voice_assistant',
    'switch.streaming_voice_prompt', 'select.voice_assistant_language',
  ]],
  ['Device', 'mdi:robot-vacuum', [
    'switch.child_lock', 'select.battery_charge_level', 'switch.off_peak_charging', 'time.off_peak_charging_start',
    'time.off_peak_charging_end', 'switch.multi_floor_map', 'select.map_rotation', 'switch.ring_light_always_on',
    'select.auto_lds_coverage', 'switch.lds_state',
  ]],
];

const MAINT_BUTTONS = [
  ['button.start_fast_mapping', 'Fast mapping', 'mdi:map-plus', true],
  ['button.backup_saved_map', 'Back up map', 'mdi:content-save-outline', false],
  ['button.reload_shortcuts', 'Reload shortcuts', 'mdi:refresh', false],
];

const ROOM_SETTINGS = ['cleaning_mode', 'suction_level', 'mop_pad_humidity', 'wetness_level', 'cleaning_times', 'cleaning_route', 'order', 'floor_material', 'floor_material_direction', 'visibility'];

const TABS = [
  ['clean', 'Clean', 'mdi:robot-vacuum'],
  ['rooms', 'Rooms', 'mdi:floor-plan'],
  ['station', 'Base', 'mdi:home-import-outline'],
  ['care', 'Care', 'mdi:wrench-outline'],
  ['settings', 'Settings', 'mdi:cog-outline'],
  ['history', 'History', 'mdi:history'],
];

const MODES = [
  ['rooms', 'Rooms', 'mdi:floor-plan'],
  ['zone', 'Zone', 'mdi:selection-drag'],
  ['spot', 'Spot', 'mdi:target'],
  ['goto', 'Go to', 'mdi:map-marker-outline'],
];

const BAD_STATUS = /(not_installed|uninstalled|low_water|lack|no_water|full|error|fail|missing|abnormal|clogged|insufficient|exhausted|warning)/;

/* ------------------------------------------------------------------ card */

class OpenDreameVacuumCard extends HTMLElement {
  static getStubConfig(hass) {
    const states = hass?.states || {};
    const ents = hass?.entities || {};
    const vac =
      Object.keys(states).find((e) => e.startsWith('vacuum.') && ents[e]?.platform === 'dreame_vacuum') ||
      Object.keys(states).find((e) => e.startsWith('vacuum.')) ||
      'vacuum.dreame';
    return { entity: vac };
  }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._tab = 'clean';
    this._mode = 'rooms';
    this._rooms = [];         // selected segment ids, in tap order
    this._zones = [];         // [[x0,y0,x1,y1]] vacuum coords
    this._point = null;       // [x,y] vacuum coords (spot / goto)
    this._repeats = null;     // null = integration default
    this._snap = {};          // section -> Map(eid -> state object)
    this._pending = new Set();
    this._img = { w: 0, h: 0, src: '' };
  }

  setConfig(config) {
    if (!config || typeof config.entity !== 'string' || !config.entity.startsWith('vacuum.')) {
      throw new Error('open-dreame-vacuum-card: `entity` (a vacuum entity id) is required');
    }
    this._config = {
      confirm: true,
      show_map: true,
      tabs: TABS.map((t) => t[0]),
      ...config,
    };
    this._prefix = this._config.entity.split('.')[1];
    const tabs = this._config.tabs;
    this._tab = tabs.includes(this._config.default_tab) ? this._config.default_tab : tabs[0] || 'clean';
    this._built = false;
    this._snap = {};
    if (this._hass) this._update(true);
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (!this._config) return;
    this._update(first);
    if (this._waiters?.length) this._waiters = this._waiters.filter((w) => !w.check());
  }

  get hass() {
    return this._hass;
  }

  getCardSize() {
    return 12;
  }

  getGridOptions() {
    return { columns: 'full', min_columns: 6, rows: 'auto' };
  }

  /* -------------------------------------------------------- entity lookup */

  /** `key` is "domain.suffix", e.g. "sensor.battery_level". */
  _eid(key) {
    const ov = this._config.entities?.[key];
    if (ov) return ov;
    const [d, s] = key.split('.');
    const eid = `${d}.${this._prefix}_${s}`;
    if (this._hass.states[eid]) return eid;
    return this._byTk()?.[key] || eid;
  }

  /** Fallback: map translation_key -> entity id for the vacuum's device. */
  _byTk() {
    const ents = this._hass.entities;
    if (!ents) return null;
    if (this._tkCache && this._tkCache.ents === ents) return this._tkCache.map;
    const dev = ents[this._config.entity]?.device_id;
    const map = {};
    if (dev) {
      for (const [eid, e] of Object.entries(ents)) {
        if (e.device_id !== dev || !e.translation_key || /_room_\d+_/.test(eid)) continue;
        const key = `${eid.split('.')[0]}.${e.translation_key}`;
        if (!map[key]) map[key] = eid;
      }
    }
    this._tkCache = { ents, map };
    return map;
  }

  /** Tracked state getter by full entity id: records the dependency for the section being rendered. */
  _s(eid) {
    if (this._deps) this._deps.add(eid);
    return this._hass.states[eid];
  }

  _k(key) {
    // keyed lookup, tracked
    const eid = this._eid(key);
    if (this._deps) this._deps.add(eid);
    return this._hass.states[eid];
  }

  _devName() {
    if (this._config.name) return this._config.name;
    const n = (k) => this._hass.states[this._eid(k)]?.attributes?.friendly_name || '';
    const names = [n('sensor.battery_level'), n('sensor.status'), n('sensor.error')].filter(Boolean);
    if (names.length >= 2) {
      let p = names[0];
      for (const x of names) while (!x.startsWith(p)) p = p.slice(0, -1);
      p = p.trim();
      if (p.length > 2) return p;
    }
    const f = this._hass.states[this._config.entity]?.attributes?.friendly_name || 'Vacuum';
    const half = f.trim().split(/\s+/);
    const h = half.length / 2;
    if (half.length % 2 === 0 && half.slice(0, h).join(' ') === half.slice(h).join(' ')) return half.slice(0, h).join(' ');
    return f;
  }

  _label(so) {
    const f = so?.attributes?.friendly_name || so?.entity_id || '';
    const dn = this._devName();
    const out = f.startsWith(dn) ? f.slice(dn.length).trim() : f;
    return out || f;
  }

  _fmt(so, state) {
    if (!so) return '';
    const st = state ?? so.state;
    try {
      if (this._hass.formatEntityState) return this._hass.formatEntityState(so, st);
    } catch (e) {
      /* fall through */
    }
    const u = so.attributes?.unit_of_measurement;
    return pretty(st) + (u && state === undefined ? ` ${u}` : '');
  }

  _numUnit(so, digits) {
    if (!isOk(so)) return '';
    const u = so.attributes?.unit_of_measurement;
    if (so.attributes?.device_class === 'duration' && u === 'min') return fmtMinutes(so.state);
    return `${fmtNum(so.state, digits)}${u ? ` ${u}` : ''}`;
  }

  /* --------------------------------------------------------------- render */

  _update(force) {
    const h = this._hass;
    if (!h) return;
    if (!this._built) {
      this._build();
      force = true;
    }
    const sections = ['header', 'banner', 'map', 'controls', 'tab'];
    for (const s of sections) {
      if (force || this._changed(s)) this._render(s);
    }
  }

  _changed(section) {
    const snap = this._snap[section];
    if (!snap) return true;
    for (const [eid, so] of snap) if (this._hass.states[eid] !== so) return true;
    return false;
  }

  _render(section) {
    const el = this._el[section];
    if (!el) return;
    // Don't yank a <select>/<input> from under the user's finger; retry on blur.
    const active = this.shadowRoot.activeElement;
    if (active && el.contains(active) && active.matches('select, input')) {
      this._pending.add(section);
      return;
    }
    this._deps = new Set([this._config.entity]);
    try {
      if (section === 'header') el.innerHTML = this._header();
      else if (section === 'banner') el.innerHTML = this._banner();
      else if (section === 'map') this._renderMap();
      else if (section === 'controls') el.innerHTML = this._tab === 'clean' ? this._controls() : '';
      else if (section === 'tab') el.innerHTML = this._tab === 'clean' ? '' : this._tabContent();
    } catch (e) {
      console.error(`${TAG}: render ${section} failed`, e);
      el.innerHTML = `<div class="err">Render error: ${esc(e.message)}</div>`;
    }
    const snap = new Map();
    for (const eid of this._deps) snap.set(eid, this._hass.states[eid]);
    this._snap[section] = snap;
    this._deps = null;
  }

  _rerender(...sections) {
    for (const s of sections) this._render(s);
  }

  _build() {
    const root = this.shadowRoot;
    root.innerHTML = `
      <style>${STYLE}</style>
      <ha-card>
        <div class="hdr" id="header"></div>
        <div id="banner"></div>
        <nav class="tabs" role="tablist" id="tabs"></nav>
        <section id="pane-clean">
          <div id="map"></div>
          <div id="controls"></div>
        </section>
        <section id="tab"></section>
        <div class="toast" id="toast" role="status" aria-live="polite"></div>
        <div class="dlg-bg" id="dlg" hidden>
          <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlg-text">
            <div id="dlg-body"></div>
            <div class="dlg-btns" id="dlg-btns"></div>
          </div>
        </div>
      </ha-card>`;
    this._el = {
      header: root.getElementById('header'),
      banner: root.getElementById('banner'),
      map: root.getElementById('map'),
      controls: root.getElementById('controls'),
      tab: root.getElementById('tab'),
    };
    this._renderTabs();
    if (!this._listening) {
      root.addEventListener('click', (e) => this._onClick(e));
      root.addEventListener('change', (e) => this._onChange(e));
      root.addEventListener('focusout', () => {
        if (!this._pending.size) return;
        setTimeout(() => {
          const p = [...this._pending];
          this._pending.clear();
          this._rerender(...p);
        }, 0);
      });
      this._listening = true;
    }
    this._mapBuilt = false;
    this._built = true;
  }

  _renderTabs() {
    const tabs = this._config.tabs;
    const nav = this.shadowRoot.getElementById('tabs');
    nav.hidden = tabs.length < 2;
    nav.innerHTML = TABS.filter((t) => tabs.includes(t[0]))
      .map(
        ([id, label, icon]) => `
        <button class="tab ${this._tab === id ? 'on' : ''}" role="tab" aria-selected="${this._tab === id}"
          data-act="tab" data-tab="${id}" aria-label="${label}">
          <ha-icon icon="${icon}"></ha-icon><span>${label}</span>
        </button>`,
      )
      .join('');
    this.shadowRoot.getElementById('pane-clean').hidden = this._tab !== 'clean';
    this.shadowRoot.getElementById('tab').hidden = this._tab === 'clean';
  }

  /* ---------------------------------------------------------------- header */

  _header() {
    const vac = this._s(this._config.entity);
    if (!vac) return `<div class="err">Entity ${esc(this._config.entity)} not found</div>`;
    const a = vac.attributes || {};
    const bat = this._k('sensor.battery_level');
    const batLevel = Number(isOk(bat) ? bat.state : a.battery_level);
    const charging = this._k('binary_sensor.charging_state')?.state === 'on' || this._k('sensor.charging_status')?.state === 'charging';
    const stateSo = this._k('sensor.state');
    const statusSo = this._k('sensor.status');
    const task = this._k('sensor.task_status');
    const room = this._k('sensor.current_room');
    const area = this._k('sensor.cleaned_area');
    const time = this._k('sensor.cleaning_time');
    const prog = this._k('sensor.cleaning_progress');
    const dry = this._k('sensor.drying_progress');

    const main = isOk(stateSo) ? this._fmt(stateSo) : this._fmt(vac);
    const sub = [];
    if (isOk(statusSo) && this._fmt(statusSo) !== main) sub.push(this._fmt(statusSo));
    if (isOk(room) && (vac.state === 'cleaning' || vac.state === 'paused' || vac.state === 'returning')) sub.push(esc(room.state));
    if (isOk(task) && task.state !== 'completed') sub.push(this._fmt(task));
    const busy = ['cleaning', 'paused', 'returning'].includes(vac.state);
    const bi = Number.isFinite(batLevel)
      ? `mdi:battery${charging ? '-charging' : ''}${batLevel >= 95 ? '' : '-' + Math.max(10, Math.round(batLevel / 10) * 10)}`
      : 'mdi:battery-unknown';
    const stats = [];
    if (isOk(area)) stats.push(['mdi:texture-box', this._numUnit(area), 'Cleaned area']);
    if (isOk(time)) stats.push(['mdi:timer-outline', this._numUnit(time), 'Cleaning time']);
    if (isOk(prog)) stats.push(['mdi:progress-check', `${fmtNum(prog.state, 0)}%`, 'Progress']);
    if (isOk(dry)) stats.push(['mdi:hair-dryer', `${fmtNum(dry.state, 0)}%`, 'Drying']);
    const stateClass = vac.state === 'error' ? 'bad' : busy ? 'busy' : '';
    return `
      <div class="hdr-row">
        <div class="robot ${stateClass}"><ha-icon icon="${esc(a.icon || 'mdi:robot-vacuum')}"></ha-icon></div>
        <div class="hdr-text">
          <div class="name">${esc(this._devName())}</div>
          <div class="state ${stateClass}">${esc(main)}</div>
          ${sub.length ? `<div class="sub">${sub.map(esc).join(' · ')}</div>` : ''}
        </div>
        <div class="bat ${batLevel <= 20 ? 'low' : ''}" aria-label="Battery ${Number.isFinite(batLevel) ? batLevel : '?'}%">
          <ha-icon icon="${bi}"></ha-icon><span>${Number.isFinite(batLevel) ? batLevel + '%' : '–'}</span>
        </div>
      </div>
      ${stats.length ? `<div class="stats">${stats.map(([i, v, l]) => `<div class="stat" title="${l}" aria-label="${l} ${esc(v)}"><ha-icon icon="${i}"></ha-icon>${esc(v)}</div>`).join('')}</div>` : ''}`;
  }

  _banner() {
    const out = [];
    const err = this._k('sensor.error');
    const problem = this._k('binary_sensor.problem');
    const water = this._k('sensor.low_water_warning');
    const maint = this._k('binary_sensor.maintenance');
    const clear = this._k('button.clear_warning');
    if (isOk(err) && !['no_error', '0', 'none'].includes(err.state)) {
      out.push(['error', 'mdi:alert-circle', err.attributes?.description || this._fmt(err)]);
    } else if (problem?.state === 'on') {
      out.push(['error', 'mdi:alert-circle', pretty(problem.attributes?.type) || 'Problem detected']);
    }
    if (isOk(water) && water.state !== 'no_warning') out.push(['warn', 'mdi:water-alert', this._fmt(water)]);
    if (maint?.state === 'on') {
      const items = maint.attributes?.items;
      out.push(['warn', 'mdi:wrench-clock', `Maintenance due${Array.isArray(items) && items.length ? ': ' + items.map(pretty).join(', ') : ''}`]);
    }
    if (!out.length) return '';
    return out
      .map(
        ([k, i, t]) => `<div class="banner ${k}" role="alert"><ha-icon icon="${i}"></ha-icon><span>${esc(t)}</span>
        ${isOk(clear) && k !== 'error' ? `<button class="link" data-act="press" data-entity="${clear.entity_id}" aria-label="Clear warning">Clear</button>` : ''}</div>`,
      )
      .join('');
  }

  /* ------------------------------------------------------------------- map */

  _camId() {
    return this._config.map_camera || this._eid('camera.map');
  }

  _renderMap() {
    const el = this._el.map;
    if (!this._config.show_map) {
      el.innerHTML = '';
      return;
    }
    const cam = this._s(this._camId());
    this._k('select.selected_map');
    const a = cam?.attributes || {};
    this._tf = buildTransform(a.calibration_points);
    this._roomBoxes = this._tf && a.rooms && typeof a.rooms === 'object' ? a.rooms : null;
    if (!this._mapBuilt) {
      el.innerHTML = `
        <div class="modes" role="radiogroup" aria-label="Cleaning mode" id="modes"></div>
        <div class="mapbox" id="mapbox">
          <div class="maptools" id="maptools"></div>
          <div class="mapimg" id="mapimg">
            <img id="img" alt="Vacuum map" draggable="false">
            <svg id="ov" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none"></svg>
          </div>
          <div class="noimg" id="noimg" hidden>Map unavailable</div>
        </div>
        <div id="roomchips"></div>`;
      const img = el.querySelector('#img');
      img.addEventListener('load', () => {
        this._img.w = img.naturalWidth;
        this._img.h = img.naturalHeight;
        this._drawOverlay();
      });
      img.addEventListener('error', () => {
        if (this._img.src) el.querySelector('#noimg').hidden = false;
      });
      const ov = el.querySelector('#ov');
      ov.addEventListener('pointerdown', (e) => this._onPointerDown(e));
      ov.addEventListener('pointermove', (e) => this._onPointerMove(e));
      ov.addEventListener('pointerup', (e) => this._onPointerUp(e));
      ov.addEventListener('pointercancel', () => {
        this._drag = null;
        this._drawOverlay();
      });
      this._mapBuilt = true;
    }
    // image
    const pic = a.entity_picture;
    const img = el.querySelector('#img');
    el.querySelector('#noimg').hidden = !!pic;
    if (pic && pic !== this._img.src) {
      const url = this._hass.hassUrl ? this._hass.hassUrl(pic) : pic;
      this._img.src = pic;
      const pre = new Image();
      pre.onload = () => {
        if (this._img.src === pic) img.src = url;
      };
      pre.onerror = () => {
        if (this._img.src === pic) img.src = url;
      };
      pre.src = url;
    }
    el.querySelector('#mapimg').hidden = !pic;
    // map selector
    const sel = this._k('select.selected_map');
    const opts = sel?.attributes?.options || [];
    el.querySelector('#maptools').innerHTML =
      isOk(sel) && opts.length > 1
        ? `<select class="mapsel" data-entity="${sel.entity_id}" aria-label="Selected map">${opts
            .map((o) => `<option value="${esc(o)}" ${o === sel.state ? 'selected' : ''}>${esc(this._fmt(sel, o))}</option>`)
            .join('')}</select>`
        : '';
    // modes
    const avail = this._modes();
    if (!avail.includes(this._mode)) this._mode = avail[0] || 'rooms';
    el.querySelector('#modes').innerHTML = MODES.filter((m) => avail.includes(m[0]))
      .map(
        ([id, label, icon]) =>
          `<button class="mode ${this._mode === id ? 'on' : ''}" role="radio" aria-checked="${this._mode === id}" data-act="mode" data-mode="${id}"><ha-icon icon="${icon}"></ha-icon><span>${label}</span></button>`,
      )
      .join('');
    el.querySelector('#mapbox').className = `mapbox mode-${this._mode}`;
    el.querySelector('#roomchips').innerHTML = '';
    this._drawOverlay();
  }

  _modes() {
    const m = this._config.map_modes || MODES.map((x) => x[0]);
    return m.filter((id) => (['zone', 'spot', 'goto'].includes(id) ? !!this._tf && !!this._img.src : true));
  }

  /** Rooms of the currently selected map: [{id, name, icon}] */
  _roomList() {
    const vac = this._hass.states[this._config.entity];
    const rooms = vac?.attributes?.rooms;
    let list = null;
    if (rooms && typeof rooms === 'object') {
      const keys = Object.keys(rooms);
      const sel = this._hass.states[this._eid('select.selected_map')];
      const key = (isOk(sel) && keys.find((k) => k === sel.state || k.trim() === String(sel.state).trim())) || keys[0];
      if (key && Array.isArray(rooms[key])) list = rooms[key].map((r) => ({ id: Number(r.id), name: r.name, icon: r.icon }));
    }
    if (!list && this._roomBoxes) {
      list = Object.entries(this._roomBoxes).map(([id, r]) => ({ id: Number(id), name: r.name || `Room ${id}`, icon: r.icon }));
    }
    if (!list) {
      list = [];
      const re = new RegExp(`^select\\.${this._prefix}_room_(\\d+)_name$`);
      for (const eid of Object.keys(this._hass.states)) {
        const m = eid.match(re);
        if (m && isOk(this._hass.states[eid])) {
          list.push({ id: Number(m[1]), name: this._hass.states[eid].state, icon: this._hass.states[eid].attributes?.icon });
        }
      }
    }
    // Respect the robot's cleaning sequence for display order when known.
    const seq = vac?.attributes?.cleaning_sequence;
    if (Array.isArray(seq) && seq.length) {
      list.sort((x, y) => {
        const ix = seq.indexOf(x.id);
        const iy = seq.indexOf(y.id);
        return (ix < 0 ? 999 : ix) - (iy < 0 ? 999 : iy) || x.id - y.id;
      });
    }
    return list;
  }

  _roomChips() {
    const list = this._roomList();
    if (!list.length) return '<div class="muted">No rooms reported by the integration.</div>';
    return `<div class="chips">${list
      .map((r) => {
        const i = this._rooms.indexOf(r.id);
        return `<button class="chip ${i >= 0 ? 'on' : ''}" data-act="room" data-id="${r.id}" aria-pressed="${i >= 0}" aria-label="${esc(r.name)}">
          ${i >= 0 ? `<span class="ord">${i + 1}</span>` : `<ha-icon icon="${esc(r.icon || 'mdi:floor-plan')}"></ha-icon>`}${esc(r.name)}</button>`;
      })
      .join('')}</div>`;
  }

  _imgPoint(e) {
    const ov = this.shadowRoot.getElementById('ov');
    const r = ov.getBoundingClientRect();
    if (!r.width || !this._img.w) return null;
    return [((e.clientX - r.left) * this._img.w) / r.width, ((e.clientY - r.top) * this._img.h) / r.height];
  }

  _pxScale() {
    const ov = this.shadowRoot.getElementById('ov');
    const r = ov?.getBoundingClientRect();
    return r && r.width ? this._img.w / r.width : 1;
  }

  _onPointerDown(e) {
    if (!this._tf || !this._img.w) return;
    const p = this._imgPoint(e);
    if (!p) return;
    if (e.target.closest?.('[data-zone-del]')) return; // handled by click
    this._drag = { start: p, cur: p, id: e.pointerId, t: Date.now() };
    if (this._mode === 'zone') {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      e.preventDefault();
    }
  }

  _onPointerMove(e) {
    if (!this._drag || this._mode !== 'zone' || e.pointerId !== this._drag.id) return;
    this._drag.cur = this._imgPoint(e) || this._drag.cur;
    this._drawOverlay();
  }

  _onPointerUp(e) {
    const d = this._drag;
    this._drag = null;
    if (!d || e.pointerId !== d.id) return;
    const p = this._imgPoint(e) || d.cur;
    const moved = Math.hypot(p[0] - d.start[0], p[1] - d.start[1]) / this._pxScale();
    if (this._mode === 'zone') {
      if (moved >= 12) {
        if (this._zones.length >= 5) this._toast('Up to 5 zones');
        else {
          const corners = [
            [d.start[0], d.start[1]],
            [p[0], d.start[1]],
            [p[0], p[1]],
            [d.start[0], p[1]],
          ].map(([x, y]) => this._tf.toVac(x, y));
          const xs = corners.map((c) => c[0]);
          const ys = corners.map((c) => c[1]);
          this._zones.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map((n) => Math.round(n) || 0));
          this._haptic('light');
        }
      }
      this._drawOverlay();
      this._render('controls');
      return;
    }
    if (moved > 10) return; // a scroll/drag, not a tap
    const [vx, vy] = this._tf.toVac(p[0], p[1]);
    if (this._mode === 'rooms') {
      const id = this._hitRoom(vx, vy, p[0], p[1]);
      if (id != null) this._toggleRoom(id);
    } else if (this._mode === 'spot' || this._mode === 'goto') {
      this._point = [Math.round(vx) || 0, Math.round(vy) || 0];
      this._haptic('light');
      this._drawOverlay();
      this._render('controls');
    }
  }

  /**
   * Which room is at (vx, vy)? The integration only exposes room bounding boxes, and they overlap
   * (an L-shaped room's box covers its neighbours). When several boxes contain the tap, look at the
   * map image itself: take the dominant colour around the tap and pick the box that is filled most
   * with that colour (each room is painted in one colour). Falls back to the smallest box.
   */
  _hitRoom(vx, vy, mx, my) {
    if (!this._roomBoxes) return null;
    const cands = [];
    for (const [id, r] of Object.entries(this._roomBoxes)) {
      const x0 = Math.min(r.x0, r.x1);
      const x1 = Math.max(r.x0, r.x1);
      const y0 = Math.min(r.y0, r.y1);
      const y1 = Math.max(r.y0, r.y1);
      if (vx >= x0 && vx <= x1 && vy >= y0 && vy <= y1) cands.push({ id: Number(id), x0, y0, x1, y1, area: (x1 - x0) * (y1 - y0) });
    }
    if (!cands.length) return null;
    cands.sort((a, b) => a.area - b.area);
    if (cands.length === 1 || mx == null) return cands[0].id;
    try {
      const px = this._pixels();
      if (!px) return cands[0].id;
      const col = this._dominantColor(px, mx, my);
      if (!col) return cands[0].id;
      let best = null;
      for (const c of cands) {
        const score = this._colorShare(px, c, col);
        if (!best || score > best.score + 0.02) best = { id: c.id, score };
      }
      return best && best.score > 0.05 ? best.id : cands[0].id;
    } catch (e) {
      return cands[0].id; // canvas unavailable or tainted
    }
  }

  /** Map image pixels (lazily read, cached per image URL). */
  _pixels() {
    const img = this.shadowRoot.getElementById('img');
    if (!img || !img.complete || !img.naturalWidth) return null;
    if (this._px && this._px.src === img.src) return this._px;
    const cv = document.createElement('canvas');
    cv.width = img.naturalWidth;
    cv.height = img.naturalHeight;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    this._px = { src: img.src, w: cv.width, h: cv.height, d: ctx.getImageData(0, 0, cv.width, cv.height).data };
    return this._px;
  }

  /** Most common opaque, non-grey colour in a small patch around (mx, my). */
  _dominantColor(px, mx, my) {
    const counts = new Map();
    const R = Math.max(3, Math.round(px.w / 150));
    for (let y = Math.round(my) - R; y <= Math.round(my) + R; y++) {
      for (let x = Math.round(mx) - R; x <= Math.round(mx) + R; x++) {
        if (x < 0 || y < 0 || x >= px.w || y >= px.h) continue;
        const i = (y * px.w + x) * 4;
        const [r, g, b, a] = [px.d[i], px.d[i + 1], px.d[i + 2], px.d[i + 3]];
        if (a < 200 || Math.max(r, g, b) - Math.min(r, g, b) < 18) continue; // background, walls, grey
        const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        const e = counts.get(k) || { n: 0, r: 0, g: 0, b: 0 };
        e.n++;
        e.r += r;
        e.g += g;
        e.b += b;
        counts.set(k, e);
      }
    }
    let best = null;
    for (const e of counts.values()) if (!best || e.n > best.n) best = e;
    return best ? [best.r / best.n, best.g / best.n, best.b / best.n] : null;
  }

  /** Share of a room box's pixels (sampled) that have colour `col`. */
  _colorShare(px, box, col) {
    const pts = [[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]].map(([x, y]) => this._tf.toMap(x, y));
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const ax = Math.max(0, Math.floor(Math.min(...xs)));
    const bx = Math.min(px.w - 1, Math.ceil(Math.max(...xs)));
    const ay = Math.max(0, Math.floor(Math.min(...ys)));
    const by = Math.min(px.h - 1, Math.ceil(Math.max(...ys)));
    const step = Math.max(1, Math.floor(Math.min(bx - ax, by - ay) / 40));
    let hit = 0;
    let n = 0;
    for (let y = ay; y <= by; y += step) {
      for (let x = ax; x <= bx; x += step) {
        const i = (y * px.w + x) * 4;
        n++;
        if (px.d[i + 3] < 200) continue;
        const dr = px.d[i] - col[0];
        const dg = px.d[i + 1] - col[1];
        const db = px.d[i + 2] - col[2];
        if (dr * dr + dg * dg + db * db < 30 * 30) hit++;
      }
    }
    return n ? hit / n : 0;
  }


  _toggleRoom(id) {
    const i = this._rooms.indexOf(id);
    if (i >= 0) this._rooms.splice(i, 1);
    else this._rooms.push(id);
    this._haptic('selection');
    const chips = this.shadowRoot.getElementById('roomchips');
    if (chips) chips.innerHTML = '';
    this._drawOverlay();
    this._render('controls');
  }

  _poly(vacCorners) {
    return vacCorners
      .map(([x, y]) => this._tf.toMap(x, y))
      .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`)
      .join(' ');
  }

  _drawOverlay() {
    const ov = this.shadowRoot.getElementById('ov');
    if (!ov) return;
    if (!this._img.w || !this._tf) {
      ov.innerHTML = '';
      ov.removeAttribute('viewBox');
      return;
    }
    ov.setAttribute('viewBox', `0 0 ${this._img.w} ${this._img.h}`);
    const k = this._pxScale();
    const parts = [];
    if (this._mode === 'rooms' && this._roomBoxes) {
      this._rooms.forEach((id, i) => {
        const r = this._roomBoxes[id] || this._roomBoxes[String(id)];
        if (!r) return;
        parts.push(`<polygon class="sel" points="${this._poly([[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]])}" stroke-width="${2 * k}"/>`);
        const [cx, cy] = this._tf.toMap((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2);
        parts.push(`<circle class="badge" cx="${cx}" cy="${cy}" r="${11 * k}"/><text class="badge-t" x="${cx}" y="${cy}" font-size="${13 * k}">${i + 1}</text>`);
      });
    }
    if (this._mode === 'zone') {
      this._zones.forEach((z, i) => {
        const pts = [[z[0], z[1]], [z[2], z[1]], [z[2], z[3]], [z[0], z[3]]];
        parts.push(`<polygon class="zone" points="${this._poly(pts)}" stroke-width="${2 * k}"/>`);
        const corner = pts.map(([x, y]) => this._tf.toMap(x, y)).sort((a, b) => a[1] - b[1] || b[0] - a[0])[0];
        parts.push(`<g data-zone-del="${i}" role="button" aria-label="Remove zone ${i + 1}" class="zdel">
          <circle cx="${corner[0]}" cy="${corner[1]}" r="${13 * k}"/>
          <text x="${corner[0]}" y="${corner[1]}" font-size="${16 * k}">×</text></g>`);
      });
      if (this._drag) {
        const [x0, y0] = this._drag.start;
        const [x1, y1] = this._drag.cur;
        parts.push(`<rect class="zone draft" x="${Math.min(x0, x1)}" y="${Math.min(y0, y1)}" width="${Math.abs(x1 - x0)}" height="${Math.abs(y1 - y0)}" stroke-width="${2 * k}"/>`);
      }
    }
    if ((this._mode === 'spot' || this._mode === 'goto') && this._point) {
      const [x, y] = this._tf.toMap(...this._point);
      if (this._mode === 'spot') {
        // spot cleaning covers ~1.5 m x 1.5 m around the point
        const h = 750;
        parts.push(`<polygon class="zone" points="${this._poly([[this._point[0] - h, this._point[1] - h], [this._point[0] + h, this._point[1] - h], [this._point[0] + h, this._point[1] + h], [this._point[0] - h, this._point[1] + h]])}" stroke-width="${2 * k}"/>`);
      }
      parts.push(`<circle class="pin" cx="${x}" cy="${y}" r="${8 * k}" stroke-width="${3 * k}"/>`);
    }
    ov.innerHTML = parts.join('');
  }

  /* -------------------------------------------------------------- controls */

  _controls() {
    const vac = this._s(this._config.entity);
    if (!vac) return '';
    const a = vac.attributes || {};
    const paused = vac.state === 'paused' || a.paused === true || a.cleaning_paused === 1;
    const running = !paused && (a.running ?? vac.state === 'cleaning') && vac.state !== 'docked';
    const returning = vac.state === 'returning' || a.returning === true;
    const busy = running || paused || returning;

    // [action, label, icon, short label (card <= 380 px), medium label (card <= 440 px)]: see .pl/.pm/.ps in STYLE
    let primary;
    if (running) primary = ['pause', 'Pause', 'mdi:pause'];
    else if (paused) primary = ['resume', 'Resume', 'mdi:play'];
    else {
      const n = this._rooms.length;
      const z = this._zones.length;
      primary = {
        rooms: ['start', n ? `Start cleaning · ${n} room${n > 1 ? 's' : ''}` : 'Start cleaning', 'mdi:play', n ? `Start · ${n}` : 'Start', n ? `Start · ${n} room${n > 1 ? 's' : ''}` : ''],
        zone: ['start', z ? `Clean ${z} zone${z > 1 ? 's' : ''}` : 'Draw a zone', 'mdi:play', z ? `Clean · ${z}` : 'Draw zone'],
        spot: ['start', this._point ? 'Clean spot' : 'Pick a spot', 'mdi:target', this._point ? 'Clean' : 'Pick spot'],
        goto: ['start', this._point ? 'Go there' : 'Pick a point', 'mdi:map-marker-right', this._point ? 'Go' : 'Pick point'],
      }[this._mode];
    }
    const [, long, , short, medium] = primary;
    const plabel = short && short !== long
      ? `<span class="pl">${esc(long)}</span>${medium ? `<span class="pm">${esc(medium)}</span>` : ''}<span class="ps">${esc(short)}</span>`
      : `<span>${esc(long)}</span>`;
    const needs = !running && !paused && ((this._mode === 'zone' && !this._zones.length) || (['spot', 'goto'].includes(this._mode) && !this._point));
    const recl = this._k('button.start_recleaning');
    const showRepeats = !running && !paused && ['zone', 'spot'].includes(this._mode);

    const actions = `
      <div class="actions">
        <button class="primary${short && medium ? ' has-m' : ''}" data-act="${primary[0]}" ${needs ? 'disabled' : ''} aria-label="${esc(primary[1])}">
          <ha-icon icon="${primary[2]}"></ha-icon>${plabel}</button>
        <button class="round" data-act="stop" ${busy ? '' : 'disabled'} aria-label="Stop" title="Stop"><ha-icon icon="mdi:stop"></ha-icon></button>
        <button class="round" data-act="dock" ${vac.state === 'docked' ? 'disabled' : ''} aria-label="Return to dock" title="Dock"><ha-icon icon="mdi:home-import-outline"></ha-icon></button>
        <button class="round" data-act="locate" aria-label="Locate" title="Locate"><ha-icon icon="mdi:map-marker-question-outline"></ha-icon></button>
      </div>
      ${
        (this._mode === 'zone' && this._zones.length) || (this._mode === 'rooms' && this._rooms.length) || this._point
          ? `<div class="row-end"><button class="link" data-act="clear-sel">Clear selection</button></div>`
          : ''
      }
      ${showRepeats ? this._segmented('Passes', [null, 1, 2, 3].map((n) => [n, n == null ? 'Default' : `${n}×`]), this._repeats, 'repeat') : ''}
      ${isOk(recl) ? `<button class="wide" data-act="press" data-entity="${recl.entity_id}"><ha-icon icon="mdi:refresh"></ha-icon>Re-clean missed areas</button>` : ''}`;

    const sc = a.shortcuts && typeof a.shortcuts === 'object' ? Object.values(a.shortcuts).filter((s) => s && s.name) : [];
    const shortcuts = sc.length
      ? `<div class="group"><div class="gh"><ha-icon icon="mdi:star-outline"></ha-icon>Shortcuts</div><div class="chips">${sc
          .map((s) => `<button class="chip ${s.running ? 'on' : ''}" data-act="shortcut" data-id="${esc(s.id)}">${esc(s.name)}</button>`)
          .join('')}</div></div>`
      : '';
    return `${actions}${this._modeRows()}${shortcuts}`;
  }

  /* --------------------------------------------- Genius / Manual + cleaning */

  /** 'genius' | 'manual' | null, from the CleanGenius select. */
  _cleanMode() {
    const cg = this._k('select.cleangenius');
    if (!isOk(cg)) return null;
    return cg.state === 'off' ? 'manual' : 'genius';
  }

  /** 'vm' | 'mav' | null — current Cleaning-row choice for the active mode. */
  _cleanChoice(mode) {
    mode = mode || this._cleanMode();
    const so = mode === 'genius' ? this._k('select.cleangenius_mode') : this._k('select.cleaning_mode');
    if (!isOk(so)) return this._lastChoice || null;
    const c = CLEAN_CHOICES.find((x) => (mode === 'genius' ? x[3] : x[4]) === so.state);
    return c ? c[0] : null;
  }

  /** Target suction option and water value for Manual mode (config or one step above default). */
  _manualTargets() {
    const suc = this._hass.states[this._eid('select.suction_level')];
    const vac = this._hass.states[this._config.entity];
    const sopts = (suc?.attributes?.options || []).filter((o) => o !== 'unavailable');
    const levels = sopts.length ? sopts : (vac?.attributes?.suction_level_list || ['Quiet', 'Standard', 'Strong', 'Turbo']).map((o) => String(o).toLowerCase().replace(/\s+/g, '_'));
    let suction = this._config.manual_suction;
    if (!suction) {
      const i = levels.indexOf('standard');
      suction = levels[Math.min(levels.length - 1, (i >= 0 ? i : Math.floor((levels.length - 1) / 2)) + 1)] || 'strong';
    }
    const wet = this._hass.states[this._eid('number.wetness_level')];
    let water;
    let waterKind;
    if (wet) {
      waterKind = 'number';
      const mn = Number(wet.attributes?.min ?? 1);
      const mx = Number(wet.attributes?.max ?? 32);
      water = this._config.manual_water ?? Math.round(mn + (mx - mn) * 0.6);
    } else {
      waterKind = 'select';
      const hum = this._hass.states[this._eid('select.mop_pad_humidity')];
      const hopts = (hum?.attributes?.options || []).filter((o) => o !== 'unavailable');
      const list = hopts.length ? hopts : ['slightly_dry', 'moist', 'wet'];
      water = this._config.manual_water ?? list[Math.min(list.length - 1, Math.floor((list.length - 1) / 2) + 1)];
    }
    return { suction, water, waterKind };
  }

  _modeRows() {
    const cg = this._k('select.cleangenius');
    const mode = this._cleanMode();
    const choice = this._cleanChoice(mode);
    if (choice) this._lastChoice = choice;
    const busy = this._applying ? 'disabled' : '';
    const pill = (act, key, val, label, title, on) =>
      `<button class="mbtn ${on ? 'on' : ''}" role="radio" aria-checked="${on}" data-act="${act}" data-${key}="${val}" title="${esc(title)}" ${busy}>${esc(label)}</button>`;
    const segs = [];
    if (cg) {
      const cgTitle = isOk(cg) && cg.state !== 'off' ? `CleanGenius: ${this._fmt(cg)}` : 'CleanGenius deep cleaning';
      segs.push(`<div class="cseg" role="radiogroup" aria-label="Mode">${pill('cmode', 'mode', 'genius', 'Genius', cgTitle, mode === 'genius')}${pill(
        'cmode', 'mode', 'manual', 'Manual', 'Manual suction and water', mode === 'manual')}</div>`);
    }
    const target = mode === 'genius' ? this._k('select.cleangenius_mode') : this._k('select.cleaning_mode');
    if (target || cg) {
      segs.push(`<div class="cseg" role="radiogroup" aria-label="Cleaning">${CLEAN_CHOICES.map(([id, label, , , , short]) =>
        pill('cchoice', 'choice', id, short || label, label, choice === id)).join('')}</div>`);
    }
    if (!segs.length) return '';
    let info = '';
    if (mode === 'genius' && isOk(cg) && cg.state !== 'deep_cleaning') info = `<span>CleanGenius: ${esc(this._fmt(cg))} · tap Genius for deep</span>`;
    if (mode === 'manual') {
      const t = this._manualTargets();
      const suc = this._k('select.suction_level');
      const wet = this._k('number.wetness_level');
      const curS = isOk(suc) ? this._fmt(suc) : (suc ? this._fmt(suc, t.suction) : pretty(t.suction));
      const curW = isOk(wet) ? `water ${fmtNum(wet.state, 0)}` : t.waterKind === 'number' ? `water ${t.water}` : pretty(t.water);
      const body = MANUAL_TUNE.map((k) => this._control(k)).join('');
      info = `<span>${esc(curS)} suction · ${esc(curW)}</span>${body ? `<button class="link small" data-act="tune" aria-expanded="${!!this._tuneOpen}">${this._tuneOpen ? 'Hide fine-tune' : 'Fine-tune'}</button>` : ''}`;
      if (this._tuneOpen && body) info += `</div><div class="tune">${body}`;
    }
    if (this._applying) info = '<span>Applying…</span>';
    return `<div class="modes2"><div class="csegs">${segs.join('')}</div>${info ? `<div class="cinfo muted small">${info}</div>` : ''}</div>`;
  }

  /** Resolve once `eid` is available (and has `option` among its options, for selects), or after timeout. */
  _waitAvail(eid, option, timeout = 8000) {
    const ready = () => {
      const so = this._hass.states[eid];
      if (!isOk(so)) return false;
      if (option != null && Array.isArray(so.attributes?.options)) return so.attributes.options.includes(option);
      return true;
    };
    if (ready()) return Promise.resolve(true);
    return new Promise((resolve) => {
      const w = { check: () => ready() && (clearTimeout(w.t), resolve(true), true) };
      w.t = setTimeout(() => {
        this._waiters = (this._waiters || []).filter((x) => x !== w);
        resolve(false);
      }, timeout);
      (this._waiters = this._waiters || []).push(w);
    });
  }

  async _selectWhenReady(key, option) {
    const eid = this._eid(key);
    if (!this._hass.states[eid]) return true;
    if (this._hass.states[eid].state === option) return true;
    if (!(await this._waitAvail(eid, option))) {
      this._toast(`${this._label(this._hass.states[eid])} is not available right now`, true);
      return false;
    }
    if (this._hass.states[eid].state === option) return true;
    return this._call('select', 'select_option', { entity_id: eid, option });
  }

  async _apply(fn) {
    if (this._applying) return;
    this._applying = true;
    this._render('controls');
    try {
      await fn();
    } finally {
      this._applying = false;
      this._render('controls');
    }
  }

  _setCleanMode(target) {
    const choice = this._cleanChoice() || this._lastChoice;
    const c = CLEAN_CHOICES.find((x) => x[0] === choice);
    return this._apply(async () => {
      if (target === 'genius') {
        if (!(await this._selectWhenReady('select.cleangenius', 'deep_cleaning'))) return;
        if (c) await this._selectWhenReady('select.cleangenius_mode', c[3]);
        this._toast('Genius · deep cleaning');
      } else {
        const t = this._manualTargets();
        if (!(await this._selectWhenReady('select.cleangenius', 'off'))) return;
        if (c) await this._selectWhenReady('select.cleaning_mode', c[4]);
        await this._selectWhenReady('select.suction_level', t.suction);
        if (t.waterKind === 'number') {
          const eid = this._eid('number.wetness_level');
          if (await this._waitAvail(eid)) {
            if (Number(this._hass.states[eid].state) !== Number(t.water)) await this._call('number', 'set_value', { entity_id: eid, value: Number(t.water) });
          } else this._toast('Mop wetness is not available right now', true);
        } else {
          await this._selectWhenReady('select.mop_pad_humidity', t.water);
        }
        this._toast(`Manual · ${pretty(t.suction)} suction · ${t.waterKind === 'number' ? 'water ' + t.water : pretty(t.water)}`);
      }
    });
  }

  _setCleanChoice(id) {
    const c = CLEAN_CHOICES.find((x) => x[0] === id);
    if (!c) return Promise.resolve();
    this._lastChoice = id;
    const mode = this._cleanMode();
    return this._apply(async () => {
      if (mode === 'genius') await this._selectWhenReady('select.cleangenius_mode', c[3]);
      else await this._selectWhenReady('select.cleaning_mode', c[4]);
    });
  }

  /* ---------------------------------------------------------- where dialog */

  _whereDialog() {
    const list = this._roomList();
    let sel = this._rooms.filter((id) => list.some((r) => r.id === id));
    let repeats = this._repeats;
    const bg = this.shadowRoot.getElementById('dlg');
    const body = this.shadowRoot.getElementById('dlg-body');
    const btns = this.shadowRoot.getElementById('dlg-btns');
    bg.classList.add('sheet');
    const draw = () => {
      body.innerHTML = `<div class="dlg-title" id="dlg-text">Where to clean?</div>
        <button class="where-all ${sel.length ? '' : 'on'}" data-w="all" aria-pressed="${!sel.length}"><ha-icon icon="mdi:home-outline"></ha-icon><span>Whole home</span>${sel.length ? '' : '<ha-icon icon="mdi:check" class="chk"></ha-icon>'}</button>
        <div class="muted small where-h">or pick rooms (tap order = cleaning order)</div>
        <div class="where-rooms">${list
          .map((r) => {
            const i = sel.indexOf(r.id);
            return `<button class="wroom ${i >= 0 ? 'on' : ''}" data-w="room" data-id="${r.id}" aria-pressed="${i >= 0}">
              ${i >= 0 ? `<span class="ord">${i + 1}</span>` : `<ha-icon icon="${esc(r.icon || 'mdi:floor-plan')}"></ha-icon>`}<span>${esc(r.name)}</span></button>`;
          })
          .join('')}</div>
        ${sel.length ? this._segmented('Passes', [null, 1, 2, 3].map((n) => [n, n == null ? 'Default' : `${n}×`]), repeats, 'wrep') : ''}`;
      btns.innerHTML = `<button class="flat" data-w="cancel">Cancel</button>
        <button class="primary" data-w="start"><ha-icon icon="mdi:play"></ha-icon>${sel.length ? `Clean ${sel.length} room${sel.length > 1 ? 's' : ''}` : 'Clean whole home'}</button>`;
    };
    draw();
    bg.hidden = false;
    return new Promise((resolve) => {
      const done = (v) => {
        bg.hidden = true;
        bg.classList.remove('sheet');
        bg.onclick = null;
        resolve(v);
      };
      bg.onclick = (ev) => {
        if (ev.target === bg) return done(null);
        ev.stopPropagation();
        const rep = ev.target.closest?.('[data-act="wrep"]');
        if (rep) {
          repeats = rep.dataset.value === '' ? null : Number(rep.dataset.value);
          return draw();
        }
        const b = ev.target.closest?.('[data-w]');
        if (!b) return;
        const w = b.dataset.w;
        if (w === 'cancel') return done(null);
        if (w === 'start') return done({ rooms: [...sel], repeats });
        if (w === 'all') sel = [];
        if (w === 'room') {
          const id = Number(b.dataset.id);
          const i = sel.indexOf(id);
          if (i >= 0) sel.splice(i, 1);
          else sel.push(id);
          this._haptic('selection');
        }
        draw();
      };
      btns.querySelector('[data-w="start"]')?.focus();
    });
  }

  _actionBtn(key, label, icon, confirm) {
    const so = this._k(key);
    if (!so) return '';
    // Buttons that exist but are temporarily unavailable are shown disabled, not hidden,
    // so the layout doesn't jump while the base is busy.
    const ok = isOk(so) || so.state === 'unknown';
    if (key === 'button.manual_drying') {
      const vac = this._hass.states[this._config.entity];
      if (vac?.attributes?.drying) label = 'Stop drying';
    }
    return `<button class="act" data-act="press" data-entity="${so.entity_id}" ${confirm ? `data-confirm="${esc(label)}?"` : ''} ${ok ? '' : 'disabled'} aria-label="${esc(label)}">
      <ha-icon icon="${icon}"></ha-icon><span>${esc(label)}</span></button>`;
  }

  _segmented(label, options, current, act, entity) {
    return `<div class="ctl"><div class="cl">${esc(label)}</div><div class="seg" role="radiogroup" aria-label="${esc(label)}">${options
      .map(
        ([v, l]) =>
          `<button role="radio" aria-checked="${v === current}" class="${v === current ? 'on' : ''}" data-act="${act}" ${entity ? `data-entity="${entity}"` : ''} data-value="${esc(v ?? '')}">${esc(l)}</button>`,
      )
      .join('')}</div></div>`;
  }

  /** Render one select/switch/number/time entity as a compact control. Hidden if unavailable. */
  _control(key, labelOverride) {
    const so = this._hass.states[key] ? this._s(key) : this._k(key);
    if (!isOk(so) && !(so && so.state === 'unknown' && so.entity_id.startsWith('select.'))) return '';
    const dom = so.entity_id.split('.')[0];
    const label = labelOverride || this._label(so);
    const eid = so.entity_id;
    if (dom === 'switch' || dom === 'input_boolean') {
      const on = so.state === 'on';
      return `<label class="ctl sw"><span class="cl">${esc(label)}</span>
        <button class="toggle ${on ? 'on' : ''}" role="switch" aria-checked="${on}" aria-label="${esc(label)}" data-act="toggle" data-entity="${eid}"><span></span></button></label>`;
    }
    if (dom === 'select') {
      const opts = (so.attributes?.options || []).filter((o) => o !== 'unavailable');
      if (!opts.length) return '';
      const labels = opts.map((o) => this._fmt(so, o));
      const total = labels.join('').length;
      if (opts.length <= 4 && total <= 34) {
        return this._segmented(label, opts.map((o, i) => [o, labels[i]]), so.state, 'option', eid);
      }
      return `<label class="ctl"><span class="cl">${esc(label)}</span>
        <select data-entity="${eid}" aria-label="${esc(label)}">${so.state === 'unknown' ? '<option selected disabled>–</option>' : ''}${opts
          .map((o, i) => `<option value="${esc(o)}" ${o === so.state ? 'selected' : ''}>${esc(labels[i])}</option>`)
          .join('')}</select></label>`;
    }
    if (dom === 'number' || dom === 'input_number') {
      const at = so.attributes || {};
      const min = Number(at.min ?? 0);
      const max = Number(at.max ?? 100);
      const step = Number(at.step ?? 1);
      const u = at.unit_of_measurement ? ` ${at.unit_of_measurement}` : '';
      return `<label class="ctl num"><span class="cl">${esc(label)}</span>
        <span class="numrow"><input type="range" min="${min}" max="${max}" step="${step}" value="${esc(so.state)}" data-entity="${eid}" aria-label="${esc(label)}"
          oninput="this.nextElementSibling.textContent=this.value+'${esc(u)}'">
        <output>${esc(fmtNum(so.state, 2))}${esc(u)}</output></span></label>`;
    }
    if (dom === 'time') {
      return `<label class="ctl"><span class="cl">${esc(label)}</span>
        <input type="time" value="${esc(String(so.state).slice(0, 5))}" data-entity="${eid}" aria-label="${esc(label)}"></label>`;
    }
    if (dom === 'button') return this._actionBtn(key, label, so.attributes?.icon || 'mdi:gesture-tap-button', false);
    return `<div class="ctl"><span class="cl">${esc(label)}</span><span class="val">${esc(this._fmt(so))}</span></div>`;
  }

  /* ------------------------------------------------------------------ tabs */

  _tabContent() {
    switch (this._tab) {
      case 'rooms':
        return this._roomsTab();
      case 'station':
        return this._stationTab();
      case 'care':
        return this._careTab();
      case 'settings':
        return this._settingsTab();
      case 'history':
        return this._historyTab();
      default:
        return '';
    }
  }

  _roomsTab() {
    const rooms = this._roomList();
    const cust = this._k('switch.customized_cleaning');
    const cg = this._k('select.cleangenius');
    let head = '';
    if (isOk(cust)) head = this._control('switch.customized_cleaning', 'Customized room cleaning');
    else if (isOk(cg) && cg.state !== 'off') head = '<div class="muted small">Per-room suction, water and passes are available when CleanGenius is off and Customized cleaning is on.</div>';
    const body = rooms
      .map((r) => {
        const ctls = ROOM_SETTINGS.map((s) => {
          const dom = s === 'wetness_level' ? 'number' : 'select';
          const eid = `${dom}.${this._prefix}_room_${r.id}_${s}`;
          const so = this._s(eid);
          if (!so) return '';
          return this._control(eid, pretty(s.replace('floor_material_direction', 'floor_direction')));
        }).join('');
        return `<details class="room"><summary><ha-icon icon="${esc(r.icon || 'mdi:floor-plan')}"></ha-icon><span>${esc(r.name)}</span><span class="muted small">#${r.id}</span></summary>
          <div class="room-body">${ctls || '<div class="muted small">No adjustable settings right now.</div>'}</div></details>`;
      })
      .join('');
    return `<div class="group">${head}${body || '<div class="muted">No rooms found.</div>'}</div>`;
  }

  _stationTab() {
    const tiles = STATION_STATUS.map(([k, icon]) => {
      const so = this._k(k);
      if (!isOk(so)) return '';
      const bad = BAD_STATUS.test(so.state) && !['no_warning'].includes(so.state);
      return `<div class="tile ${bad ? 'bad' : ''}"><ha-icon icon="${icon}"></ha-icon><div><div class="tl">${esc(this._label(so).replace(/ status$/i, ''))}</div><div class="tv">${esc(this._fmt(so))}</div></div></div>`;
    }).join('');
    const dry = this._k('sensor.drying_progress');
    const dryLeft = this._k('sensor.drying_left');
    const dryBar = isOk(dry)
      ? `<div class="cons"><div class="cons-h"><ha-icon icon="mdi:hair-dryer"></ha-icon><span>Drying</span><span class="muted">${isOk(dryLeft) ? esc(this._numUnit(dryLeft)) + ' left · ' : ''}${fmtNum(dry.state, 0)}%</span></div><div class="bar"><i style="width:${Math.min(100, Number(dry.state) || 0)}%"></i></div></div>`
      : '';
    const actions = STATION_ACTIONS.map(([k, l, i, c]) => this._actionBtn(k, l, i, c)).filter(Boolean).join('');
    const settings = STATION_SETTINGS.map((k) => this._control(k)).join('');
    return `
      ${actions ? `<div class="group"><div class="gh"><ha-icon icon="mdi:gesture-tap"></ha-icon>Actions</div><div class="btngrid">${actions}</div></div>` : ''}
      <div class="group"><div class="gh"><ha-icon icon="mdi:information-outline"></ha-icon>Status</div>${dryBar}<div class="tiles">${tiles || '<div class="muted">No station sensors.</div>'}</div></div>
      ${settings ? `<div class="group"><div class="gh"><ha-icon icon="mdi:cog-outline"></ha-icon>Base settings</div>${settings}</div>` : ''}`;
  }

  _careTab() {
    const rows = CONSUMABLES.map(([id, pk, tk, rk, icon]) => {
      const p = this._k(`sensor.${pk}`);
      if (!isOk(p)) return '';
      const t = this._k(`sensor.${tk}`);
      const r = this._k(`button.${rk}`);
      const v = Math.max(0, Math.min(100, Number(p.state) || 0));
      const cls = v <= 10 ? 'bad' : v <= 25 ? 'warn' : 'ok';
      const name = this._label(p);
      return `<div class="cons ${cls}">
        <div class="cons-h"><ha-icon icon="${icon}"></ha-icon><span>${esc(name)}</span>
          <span class="muted">${isOk(t) ? esc(this._numUnit(t)) + ' left · ' : ''}<b>${fmtNum(v, 0)}%</b></span>
          ${r ? `<button class="mini" data-act="press" data-entity="${r.entity_id}" data-confirm="Reset ${esc(name)} to 100%?" ${isOk(r) || r.state === 'unknown' ? '' : 'disabled'} aria-label="Reset ${esc(name)}"><ha-icon icon="mdi:restore"></ha-icon></button>` : ''}
        </div>
        <div class="bar" role="progressbar" aria-valuenow="${v}" aria-valuemin="0" aria-valuemax="100" aria-label="${esc(name)}"><i style="width:${v}%"></i></div>
      </div>`;
    }).join('');
    const maint = this._k('binary_sensor.maintenance');
    return `<div class="group"><div class="gh"><ha-icon icon="mdi:wrench-outline"></ha-icon>Consumables</div>${rows || '<div class="muted">No consumable sensors.</div>'}
      ${maint?.state === 'on' ? `<div class="banner warn"><ha-icon icon="mdi:wrench-clock"></ha-icon><span>Maintenance due</span></div>` : ''}</div>`;
  }

  _settingsTab() {
    const used = new Set([...STATION_SETTINGS, 'select.selected_map']);
    SETTINGS_GROUPS.forEach((g) => g[2].forEach((k) => used.add(k)));
    const groups = SETTINGS_GROUPS.map(([title, icon, keys]) => {
      const body = keys.map((k) => this._control(k)).join('');
      return body ? `<details class="group sgroup" ${title === 'Cleaning' ? 'open' : ''}><summary class="gh"><ha-icon icon="${icon}"></ha-icon>${esc(title)}</summary>${body}</details>` : '';
    });
    // Anything else the integration exposes, so nothing is lost.
    const extra = [];
    const re = new RegExp(`^(switch|select|number|time)\\.${this._prefix}_(.+)$`);
    for (const eid of Object.keys(this._hass.states).sort()) {
      const m = eid.match(re);
      if (!m || /^room_\d+_/.test(m[2]) || used.has(`${m[1]}.${m[2]}`)) continue;
      const c = this._control(eid);
      if (c) extra.push(c);
    }
    if (extra.length) groups.push(`<details class="group sgroup"><summary class="gh"><ha-icon icon="mdi:dots-horizontal"></ha-icon>More</summary>${extra.join('')}</details>`);
    const maint = MAINT_BUTTONS.map(([k, l, i, c]) => this._actionBtn(k, l, i, c)).filter(Boolean).join('');
    if (maint) groups.push(`<div class="group"><div class="gh"><ha-icon icon="mdi:map-outline"></ha-icon>Map</div><div class="btngrid">${maint}</div></div>`);
    // Reloading the config entry is admin-only in Home Assistant, so non-admins don't see it.
    // It sits first so it is one tap away when the cloud connection gets stuck.
    if (this._hass.user?.is_admin) {
      const busy = !!this._reloading;
      const label = busy ? 'Reloading…' : 'Reload integration';
      groups.unshift(`<div class="group"><div class="gh"><ha-icon icon="mdi:wrench-cog"></ha-icon>Maintenance</div><div class="btngrid">
        <button class="act" data-act="reload-entry" ${busy ? 'disabled aria-busy="true"' : ''} aria-label="${label}"><ha-icon icon="mdi:reload"></ha-icon><span>${label}</span></button></div></div>`);
    }
    const fw = this._k('sensor.firmware_version');
    if (isOk(fw)) groups.push(`<div class="muted small center">Firmware ${esc(fw.state)} · card v${VERSION}</div>`);
    return groups.join('');
  }

  _historyTab() {
    const tile = (k, icon, label, fmt) => {
      const so = this._k(k);
      if (!isOk(so)) return '';
      return `<div class="tile"><ha-icon icon="${icon}"></ha-icon><div><div class="tl">${label}</div><div class="tv">${esc(fmt ? fmt(so) : this._numUnit(so))}</div></div></div>`;
    };
    const totals = [
      tile('sensor.cleaning_count', 'mdi:counter', 'Cleanings', (so) => fmtNum(so.state, 0)),
      tile('sensor.total_cleaned_area', 'mdi:texture-box', 'Total area', (so) => this._numUnit(so, 0)),
      tile('sensor.total_cleaning_time', 'mdi:timer-outline', 'Total time', (so) => fmtMinutes(so.state)),
      tile('sensor.first_cleaning_date', 'mdi:calendar-start', 'Since', (so) => new Date(so.state).toLocaleDateString()),
    ].join('');
    const hist = this._k('sensor.cleaning_history');
    const cam = this._s(this._camId());
    const pics = cam?.attributes?.cleaning_history_picture || {};
    const picByIdx = {};
    for (const [key, url] of Object.entries(pics)) {
      const m = String(key).match(/^(\d+):/);
      if (m) picByIdx[m[1]] = url;
    }
    const entries = Object.entries(hist?.attributes || {})
      .filter(([, v]) => v && typeof v === 'object' && 'timestamp' in v)
      .sort((x, y) => y[1].timestamp - x[1].timestamp);
    const limit = this._histAll ? entries.length : 10;
    const list = entries
      .slice(0, limit)
      .map(([, v], i) => {
        const d = new Date(v.timestamp * 1000);
        const pic = picByIdx[String(i + 1)];
        return `<div class="hist">
          <ha-icon icon="${v.completed ? 'mdi:check-circle-outline' : 'mdi:alert-circle-outline'}" class="${v.completed ? 'okc' : 'warnc'}"></ha-icon>
          <div class="hist-main"><div>${esc(d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))} ${esc(d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }))} · ${esc(v.status || '')}</div>
          <div class="muted small">${[v.cleaned_area, v.cleaning_time, v.cleanup_method].filter(Boolean).map(esc).join(' · ')}${v.blocked_rooms ? ' · some rooms blocked' : ''}</div></div>
          ${pic ? `<button class="mini" data-act="hist-map" data-url="${esc(pic)}" aria-label="Show map of this cleaning"><ha-icon icon="mdi:map-search-outline"></ha-icon></button>` : ''}
        </div>`;
      })
      .join('');
    const last = entries[0]?.[1];
    const lastHtml = last
      ? `<div class="last"><div class="muted small">Last cleaning</div><div class="lastv">${esc(new Date(last.timestamp * 1000).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}</div>
         <div class="muted">${[last.cleaned_area, last.cleaning_time, last.status].filter(Boolean).map(esc).join(' · ')}</div></div>`
      : '';
    return `<div class="group">${lastHtml}<div class="tiles">${totals}</div></div>
      ${list ? `<div class="group"><div class="gh"><ha-icon icon="mdi:history"></ha-icon>Recent cleanings</div>${list}
        ${entries.length > 10 ? `<div class="row-end"><button class="link" data-act="hist-all">${this._histAll ? 'Show fewer' : `Show all ${entries.length}`}</button></div>` : ''}</div>` : ''}`;
  }

  /* --------------------------------------------------------------- actions */

  _call(domain, service, data, okMsg) {
    this._haptic('light');
    return Promise.resolve()
      .then(() => this._hass.callService(domain, service, data))
      .then(() => {
        this._haptic('success');
        if (okMsg) this._toast(okMsg);
        return true;
      })
      .catch((err) => {
        this._haptic('failure');
        this._toast(`Failed: ${err?.message || err}`, true);
        return false;
      });
  }

  /** Reload the vacuum's config entry (fixes a stuck cloud connection). Admin only. */
  async _reloadEntry() {
    if (this._reloading) return;
    const ok = await this._dialog(
      `<div id="dlg-text">${esc("Reload the Dreame integration? The vacuum's entities will be unavailable for a few seconds.")}</div>`,
      [
        ['0', 'Not now', 'flat'],
        ['1', 'Reload', 'primary'],
      ],
    );
    if (!ok) return;
    this._reloading = true;
    this._render('tab');
    try {
      // Target the config entry by id; targeting it by entity is deprecated in Home Assistant.
      const entryId = this._entryId();
      await this._call('homeassistant', 'reload_config_entry', entryId ? { entry_id: entryId } : { entity_id: this._config.entity }, 'Integration reloaded');
    } finally {
      this._reloading = false;
      this._render('tab');
    }
  }

  /**
   * Config entry id of the vacuum, or null. `hass.entities` (the display registry) has no
   * config_entry_id, so it comes from the vacuum's device: `config_entry_id` (Home Assistant 2026.12+,
   * one entry per device), else the older `primary_config_entry`, else its only `config_entries` item.
   */
  _entryId() {
    const devId = this._hass.entities?.[this._config.entity]?.device_id;
    const dev = devId ? this._hass.devices?.[devId] : null;
    if (!dev) return null;
    if (typeof dev.config_entry_id === 'string' && dev.config_entry_id) return dev.config_entry_id;
    const entries = Array.isArray(dev.config_entries) ? dev.config_entries : [];
    if (dev.primary_config_entry && (!entries.length || entries.includes(dev.primary_config_entry))) return dev.primary_config_entry;
    return entries.length === 1 ? entries[0] : null;
  }

  _vacData(extra) {
    return { entity_id: this._config.entity, ...extra };
  }

  async _onClick(e) {
    const zdel = e.target.closest?.('[data-zone-del]');
    if (zdel) {
      this._zones.splice(Number(zdel.getAttribute('data-zone-del')), 1);
      this._drawOverlay();
      this._render('controls');
      return;
    }
    const btn = e.target.closest?.('[data-act]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.act;
    const eid = btn.dataset.entity;
    const confirmText = btn.dataset.confirm;
    if (confirmText && this._config.confirm && !(await this._confirm(confirmText))) return;
    switch (act) {
      case 'tab':
        this._tab = btn.dataset.tab;
        this._renderTabs();
        this._rerender('controls', 'tab', 'map');
        break;
      case 'mode':
        this._mode = btn.dataset.mode;
        this._point = null;
        this._haptic('selection');
        this._rerender('map', 'controls');
        break;
      case 'room':
        this._toggleRoom(Number(btn.dataset.id));
        break;
      case 'repeat':
        this._repeats = btn.dataset.value === '' ? null : Number(btn.dataset.value);
        this._render('controls');
        break;
      case 'clear-sel':
        this._rooms = [];
        this._zones = [];
        this._point = null;
        this._rerender('map', 'controls');
        break;
      case 'option':
        if (btn.classList.contains('on')) return;
        this._call('select', 'select_option', { entity_id: eid, option: btn.dataset.value });
        break;
      case 'toggle': {
        const on = this._hass.states[eid]?.state === 'on';
        this._call(eid.split('.')[0], on ? 'turn_off' : 'turn_on', { entity_id: eid });
        break;
      }
      case 'press':
        this._call('button', 'press', { entity_id: eid }, `${this._label(this._hass.states[eid])}: sent`);
        break;
      case 'reload-entry':
        this._reloadEntry();
        break;
      case 'start':
        this._start();
        break;
      case 'cmode':
        if (!btn.classList.contains('on') || (btn.dataset.mode === 'genius' && this._hass.states[this._eid('select.cleangenius')]?.state !== 'deep_cleaning'))
          this._setCleanMode(btn.dataset.mode);
        break;
      case 'tune':
        this._tuneOpen = !this._tuneOpen;
        this._render('controls');
        break;
      case 'cchoice':
        if (!btn.classList.contains('on')) this._setCleanChoice(btn.dataset.choice);
        break;
      case 'resume':
        this._call('vacuum', 'start', this._vacData(), 'Resuming');
        break;
      case 'pause':
        this._call('vacuum', 'pause', this._vacData(), 'Paused');
        break;
      case 'stop':
        this._call('vacuum', 'stop', this._vacData(), 'Stopped');
        break;
      case 'dock':
        this._call('vacuum', 'return_to_base', this._vacData(), 'Returning to dock');
        break;
      case 'locate':
        this._call('vacuum', 'locate', this._vacData(), 'Locating…');
        break;
      case 'shortcut':
        this._call('dreame_vacuum', 'vacuum_start_shortcut', this._vacData({ shortcut_id: Number(btn.dataset.id) }), 'Shortcut started');
        break;
      case 'hist-all':
        this._histAll = !this._histAll;
        this._render('tab');
        break;
      case 'hist-map':
        this._showImage(btn.dataset.url);
        break;
      default:
        break;
    }
  }

  _start() {
    const extra = this._repeats ? { repeats: this._repeats } : {};
    switch (this._mode) {
      case 'rooms':
        this._whereDialog().then((res) => {
          if (!res) return;
          this._rooms = res.rooms;
          this._repeats = res.repeats;
          this._drawOverlay();
          this._render('controls');
          if (!res.rooms.length) this._call('vacuum', 'start', this._vacData(), 'Cleaning the whole home');
          else
            this._call(
              'dreame_vacuum',
              'vacuum_clean_segment',
              this._vacData({ segments: [...res.rooms], ...(res.repeats ? { repeats: res.repeats } : {}) }),
              `Cleaning ${res.rooms.length} room${res.rooms.length > 1 ? 's' : ''}`,
            );
        });
        break;
      case 'zone':
        if (!this._zones.length) return;
        this._call('dreame_vacuum', 'vacuum_clean_zone', this._vacData({ zone: this._zones.map((z) => [...z]), ...extra }), 'Zone cleaning started');
        break;
      case 'spot':
        if (!this._point) return;
        this._call('dreame_vacuum', 'vacuum_clean_spot', this._vacData({ points: [[...this._point]], ...extra }), 'Spot cleaning started');
        break;
      case 'goto':
        if (!this._point) return;
        this._call('dreame_vacuum', 'vacuum_goto', this._vacData({ x: this._point[0], y: this._point[1] }), 'On the way');
        break;
      default:
        this._call('vacuum', 'start', this._vacData(), 'Cleaning started');
    }
  }

  _onChange(e) {
    const t = e.target;
    const eid = t.dataset?.entity;
    if (!eid) return;
    const dom = eid.split('.')[0];
    if (t.tagName === 'SELECT') this._call(dom, 'select_option', { entity_id: eid, option: t.value });
    else if (t.type === 'range') this._call(dom, 'set_value', { entity_id: eid, value: Number(t.value) });
    else if (t.type === 'time' && t.value) this._call('time', 'set_value', { entity_id: eid, time: `${t.value}:00` });
  }

  /* -------------------------------------------------------------- feedback */

  _haptic(kind) {
    this.dispatchEvent(new CustomEvent('haptic', { detail: kind, bubbles: true, composed: true }));
  }

  _toast(msg, bad) {
    const t = this.shadowRoot.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.className = `toast show ${bad ? 'bad' : ''}`;
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => (t.className = 'toast'), bad ? 4000 : 2200);
  }

  _dialog(bodyHtml, buttons) {
    const bg = this.shadowRoot.getElementById('dlg');
    this.shadowRoot.getElementById('dlg-body').innerHTML = bodyHtml;
    const box = this.shadowRoot.getElementById('dlg-btns');
    box.innerHTML = buttons.map(([v, l, cls]) => `<button class="${cls || ''}" data-v="${v}">${esc(l)}</button>`).join('');
    bg.hidden = false;
    return new Promise((resolve) => {
      const done = (v) => {
        bg.hidden = true;
        bg.onclick = null;
        resolve(v);
      };
      bg.onclick = (ev) => {
        if (ev.target === bg) done(false);
        const b = ev.target.closest?.('[data-v]');
        if (b) {
          ev.stopPropagation();
          done(b.dataset.v === '1');
        }
      };
      box.querySelector('[data-v="1"], [data-v="0"]')?.focus();
    });
  }

  _confirm(text) {
    return this._dialog(`<div id="dlg-text">${esc(text)}</div>`, [
      ['0', 'Cancel', 'flat'],
      ['1', 'Confirm', 'primary'],
    ]);
  }

  _showImage(url) {
    const src = this._hass.hassUrl ? this._hass.hassUrl(url) : url;
    return this._dialog(`<img class="histimg" src="${esc(src)}" alt="Cleaning map">`, [['0', 'Close', 'flat']]);
  }
}

/* ----------------------------------------------------------------- styles */

const STYLE = `
:host { display:block; container-type:inline-size; --odv-gap: 12px; --odv-r: var(--ha-card-border-radius, 12px);
  --odv-accent: var(--primary-color, #03a9f4); --odv-fg: var(--primary-text-color, #212121);
  --odv-muted: var(--secondary-text-color, #727272); --odv-div: var(--divider-color, rgba(0,0,0,.12));
  --odv-bg: var(--card-background-color, var(--ha-card-background, #fff));
  --odv-soft: color-mix(in srgb, var(--odv-fg) 6%, transparent);
  --odv-ok: var(--success-color, #43a047); --odv-warn: var(--warning-color, #ffa600); --odv-bad: var(--error-color, #db4437); }
ha-card { overflow:hidden; position:relative; padding-bottom:4px; color:var(--odv-fg); }
* { box-sizing:border-box; }
button { font:inherit; color:inherit; cursor:pointer; -webkit-tap-highlight-color:transparent; }
button:disabled { opacity:.4; cursor:default; }
button:focus-visible, select:focus-visible, input:focus-visible { outline:2px solid var(--odv-accent); outline-offset:2px; }
ha-icon { --mdc-icon-size:20px; display:inline-flex; flex:none; width:var(--mdc-icon-size); height:var(--mdc-icon-size); }
.muted { color:var(--odv-muted); } .small { font-size:12px; } .center { text-align:center; padding:8px; }
.err { color:var(--odv-bad); padding:12px; }

.hdr { padding:16px 16px 8px; }
.hdr-row { display:flex; align-items:center; gap:12px; }
.robot { width:44px; height:44px; border-radius:50%; display:grid; place-items:center; background:var(--odv-soft); color:var(--odv-muted); flex:none; }
.robot ha-icon { --mdc-icon-size:26px; }
.robot.busy { background:color-mix(in srgb, var(--odv-accent) 18%, transparent); color:var(--odv-accent); }
.robot.bad { background:color-mix(in srgb, var(--odv-bad) 18%, transparent); color:var(--odv-bad); }
.hdr-text { flex:1; min-width:0; }
.name { font-size:13px; color:var(--odv-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.state { font-size:20px; font-weight:500; line-height:1.25; }
.state.busy { color:var(--odv-accent); } .state.bad { color:var(--odv-bad); }
.sub { font-size:13px; color:var(--odv-muted); }
.bat { display:flex; align-items:center; gap:2px; font-weight:500; }
.bat.low { color:var(--odv-bad); }
.stats { display:flex; flex-wrap:wrap; gap:8px; margin-top:10px; }
.stat { display:flex; align-items:center; gap:4px; background:var(--odv-soft); border-radius:999px; padding:4px 10px; font-size:13px; }
.stat ha-icon { --mdc-icon-size:16px; color:var(--odv-muted); }

.banner { display:flex; align-items:center; gap:8px; margin:4px 16px 8px; padding:10px 12px; border-radius:10px; font-size:14px; }
.banner span { flex:1; }
.banner.error { background:color-mix(in srgb, var(--odv-bad) 14%, transparent); color:var(--odv-bad); }
.banner.warn { background:color-mix(in srgb, var(--odv-warn) 16%, transparent); color:color-mix(in srgb, var(--odv-warn) 70%, var(--odv-fg)); }
.link { background:none; border:none; color:var(--odv-accent); font-weight:500; padding:4px 6px; }

.tabs { display:flex; gap:4px; overflow-x:auto; padding:4px 12px 8px; scrollbar-width:none; border-bottom:1px solid var(--odv-div); }
.tabs::-webkit-scrollbar { display:none; }
.tab { flex:1 0 auto; min-width:56px; display:flex; flex-direction:column; align-items:center; gap:2px; background:none; border:none; border-radius:10px; padding:6px 8px; font-size:12px; color:var(--odv-muted); }
.tab span { white-space:nowrap; line-height:1.2; }
.tab.on { color:var(--odv-accent); background:color-mix(in srgb, var(--odv-accent) 12%, transparent); font-weight:500; }
/* narrow column (sections view, phones): all six tabs share the width instead of scrolling */
@container (max-width: 440px) {
  .tabs { gap:2px; padding:4px 6px 8px; }
  .tab { flex:1 1 0; min-width:0; padding:6px 2px; font-size:11px; }
}
@container (max-width: 340px) { .tab { font-size:10px; } .tab ha-icon { --mdc-icon-size:18px; } }

section { padding:12px 16px 4px; }
@container (max-width: 480px) { .mode ha-icon { display:none; } .mode { padding:8px 4px; } }
@container (min-width: 860px) {
  #pane-clean:not([hidden]) { display:grid; grid-template-columns:minmax(0, 3fr) minmax(320px, 2fr); gap:24px; align-items:start; }
  #pane-clean #controls .actions { margin-top:0; }
  #tab:not([hidden]) { columns:2 360px; column-gap:24px; }
  #tab .group, #tab details { break-inside:avoid; }
}
section[hidden] { display:none; }
.modes { display:flex; gap:6px; overflow-x:auto; scrollbar-width:none; margin-bottom:10px; }
.mode { flex:1 1 0; min-width:0; display:flex; align-items:center; justify-content:center; gap:4px; padding:8px 10px; border-radius:999px; border:1px solid var(--odv-div); background:none; font-size:13px; min-height:36px; }
.mode ha-icon { --mdc-icon-size:18px; }
.mode.on { background:var(--odv-accent); color:var(--text-primary-color, #fff); border-color:var(--odv-accent); }

.mapbox { position:relative; border-radius:var(--odv-r); background:var(--odv-soft); overflow:hidden; min-height:80px; }
.mapimg { position:relative; line-height:0; }
.mapimg[hidden] { display:none; }
.mapimg img { width:100%; height:auto; display:block; user-select:none; -webkit-user-select:none; -webkit-touch-callout:none; }
.mapimg svg { position:absolute; inset:0; width:100%; height:100%; touch-action:manipulation; }
.mapbox.mode-zone svg { touch-action:none; cursor:crosshair; }
.mapbox.mode-rooms svg, .mapbox.mode-spot svg, .mapbox.mode-goto svg { cursor:pointer; }
.mapbox.mode-all svg { pointer-events:none; }
.maptools { position:absolute; top:8px; right:8px; z-index:2; }
.mapsel { max-width:180px; }
.noimg { padding:40px 0; text-align:center; color:var(--odv-muted); }
/* Map overlays: tint with fill-opacity, not color-mix(). An SVG fill the browser can't parse falls back to
   opaque black, and older WebViews (Chrome < 111, e.g. wall tablets) have no color-mix(). */
svg .sel { fill:var(--odv-accent); fill-opacity:.35; stroke:var(--odv-accent); }
svg .badge { fill:var(--odv-accent); stroke:#fff; stroke-width:1.5; }
svg .badge-t { fill:#fff; text-anchor:middle; dominant-baseline:central; font-weight:700; font-family:sans-serif; pointer-events:none; }
svg .zone { fill:var(--odv-accent); fill-opacity:.22; stroke:var(--odv-accent); stroke-dasharray:6 4; }
svg .zone.draft { stroke-dasharray:none; }
svg .zdel circle { fill:var(--odv-bad); stroke:#fff; stroke-width:1.5; cursor:pointer; }
svg .zdel text { fill:#fff; text-anchor:middle; dominant-baseline:central; font-family:sans-serif; font-weight:700; pointer-events:none; }
svg .pin { fill:var(--odv-accent); stroke:#fff; }

.chips { display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; }
.chip { display:inline-flex; align-items:center; gap:6px; border:1px solid var(--odv-div); background:none; border-radius:999px; padding:6px 12px; font-size:13px; min-height:36px; }
.chip ha-icon { --mdc-icon-size:16px; color:var(--odv-muted); }
.chip.on { border-color:var(--odv-accent); background:color-mix(in srgb, var(--odv-accent) 14%, transparent); }
.ord { width:18px; height:18px; border-radius:50%; background:var(--odv-accent); color:var(--text-primary-color,#fff); font-size:11px; font-weight:700; display:grid; place-items:center; }

.actions { display:flex; gap:8px; margin:14px 0 6px; align-items:center; }
.primary { flex:1; min-width:0; display:flex; align-items:center; justify-content:center; gap:6px; min-height:48px; border:none; border-radius:999px; background:var(--odv-accent); color:var(--text-primary-color,#fff); font-weight:500; font-size:15px; line-height:1.2; white-space:nowrap; padding:0 16px; }
.primary > span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.primary > .pm, .primary > .ps { display:none; }
@container (max-width: 440px) {
  .actions .primary.has-m > .pl { display:none; }
  .actions .primary.has-m > .pm { display:inline; }
}
@container (max-width: 380px) {
  .actions .primary { padding:0 12px; }
  .actions .primary > .pl, .actions .primary.has-m > .pm { display:none; }
  .actions .primary > .ps { display:inline; }
}
.round { width:48px; height:48px; border-radius:50%; border:none; background:var(--odv-soft); display:grid; place-items:center; flex:none; }
.wide { width:100%; display:flex; align-items:center; justify-content:center; gap:6px; margin:6px 0; min-height:40px; border-radius:999px; border:1px solid var(--odv-div); background:none; }
.row-end { display:flex; justify-content:flex-end; }

.group { margin:10px 0 12px; }
.gh { display:flex; align-items:center; gap:8px; font-weight:500; font-size:14px; margin:6px 0; color:var(--odv-fg); }
.gh ha-icon { color:var(--odv-muted); --mdc-icon-size:18px; }
details.sgroup { border-top:1px solid var(--odv-div); padding-top:4px; }
details > summary { list-style:none; cursor:pointer; padding:8px 0; }
details > summary::-webkit-details-marker { display:none; }
details > summary::after { content:'›'; margin-left:auto; transition:transform .15s; color:var(--odv-muted); font-size:18px; }
details[open] > summary::after { transform:rotate(90deg); }

.ctl { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:8px 0; min-height:44px; border-bottom:1px solid color-mix(in srgb, var(--odv-div) 60%, transparent); flex-wrap:wrap; }
.ctl:last-child { border-bottom:none; }
.cl { font-size:14px; flex:1 1 120px; min-width:0; }
.val { color:var(--odv-muted); }
.seg { display:flex; background:var(--odv-soft); border-radius:999px; padding:3px; gap:2px; flex:0 1 auto; max-width:100%; overflow-x:auto; scrollbar-width:none; }
.seg button { border:none; background:none; border-radius:999px; padding:6px 10px; font-size:13px; white-space:nowrap; min-height:32px; }
.seg button.on { background:var(--odv-bg); color:var(--odv-accent); font-weight:500; box-shadow:0 1px 3px rgba(0,0,0,.18); }
select, input[type=time] { font:inherit; font-size:14px; color:var(--odv-fg); background:var(--odv-soft); border:1px solid var(--odv-div); border-radius:8px; padding:6px 8px; min-height:36px; max-width:60%; }
select option { background:var(--odv-bg); color:var(--odv-fg); }
.num .numrow { display:flex; align-items:center; gap:8px; flex:1 1 180px; }
.num input[type=range] { flex:1; accent-color:var(--odv-accent); min-height:32px; }
.num output { min-width:52px; text-align:right; font-size:13px; color:var(--odv-muted); }
.toggle { width:46px; height:28px; border-radius:999px; border:none; background:color-mix(in srgb, var(--odv-fg) 25%, transparent); position:relative; flex:none; padding:0; transition:background .15s; }
.toggle span { position:absolute; top:3px; left:3px; width:22px; height:22px; border-radius:50%; background:#fff; box-shadow:0 1px 2px rgba(0,0,0,.3); transition:left .15s; }
.toggle.on { background:var(--odv-accent); } .toggle.on span { left:21px; }

.btngrid { display:grid; grid-template-columns:repeat(auto-fill, minmax(96px, 1fr)); gap:8px; }
.act { display:flex; flex-direction:column; align-items:center; gap:6px; padding:12px 6px; border-radius:12px; border:none; background:var(--odv-soft); font-size:12px; text-align:center; min-height:72px; }
.act ha-icon { --mdc-icon-size:24px; color:var(--odv-accent); }
.tiles { display:grid; grid-template-columns:repeat(auto-fill, minmax(150px, 1fr)); gap:8px; }
.tile { display:flex; gap:10px; align-items:center; padding:10px; border-radius:12px; background:var(--odv-soft); }
.tile ha-icon { color:var(--odv-muted); }
.tile.bad { background:color-mix(in srgb, var(--odv-bad) 12%, transparent); } .tile.bad ha-icon, .tile.bad .tv { color:var(--odv-bad); }
.tl { font-size:12px; color:var(--odv-muted); } .tv { font-size:14px; font-weight:500; }

.cons { padding:8px 0; }
.cons-h { display:flex; align-items:center; gap:8px; font-size:14px; margin-bottom:6px; }
.cons-h > span:first-of-type { flex:1; }
.cons-h ha-icon { color:var(--odv-muted); }
.bar { height:8px; border-radius:999px; background:var(--odv-soft); overflow:hidden; }
.bar i { display:block; height:100%; border-radius:inherit; background:var(--odv-accent); }
.cons.ok .bar i { background:var(--odv-ok); } .cons.warn .bar i { background:var(--odv-warn); } .cons.bad .bar i { background:var(--odv-bad); }
.cons.bad b { color:var(--odv-bad); } .cons.warn b { color:var(--odv-warn); }
.mini { width:36px; height:36px; border:none; border-radius:50%; background:var(--odv-soft); display:grid; place-items:center; flex:none; }
.mini ha-icon { --mdc-icon-size:18px; color:var(--odv-fg); }

details.room { border-bottom:1px solid var(--odv-div); }
details.room summary { display:flex; align-items:center; gap:10px; font-size:14px; min-height:44px; }
details.room summary span:first-of-type { flex:1; }
.room-body { padding:0 0 8px 30px; }

.hist { display:flex; align-items:center; gap:10px; padding:8px 0; border-bottom:1px solid color-mix(in srgb, var(--odv-div) 60%, transparent); }
.hist-main { flex:1; min-width:0; font-size:14px; }
.okc { color:var(--odv-ok); } .warnc { color:var(--odv-warn); }
.last { padding:4px 0 12px; } .lastv { font-size:20px; font-weight:500; }

.toast { position:fixed; left:50%; bottom:24px; transform:translate(-50%, 20px); opacity:0; pointer-events:none; background:var(--odv-fg); color:var(--odv-bg); padding:8px 14px; border-radius:999px; font-size:13px; transition:opacity .2s, transform .2s; max-width:90%; z-index:5; text-align:center; }
.toast.show { opacity:.94; transform:translate(-50%, 0); }
.toast.bad { background:var(--odv-bad); color:#fff; }
.dlg-bg { position:fixed; inset:0; background:rgba(0,0,0,.45); display:flex; align-items:center; justify-content:center; z-index:6; padding:16px; }
.dlg-bg[hidden] { display:none; }
.dlg { background:var(--odv-bg); color:var(--odv-fg); border-radius:16px; padding:18px; max-width:420px; width:100%; box-shadow:0 8px 24px rgba(0,0,0,.3); }
.dlg-btns { display:flex; justify-content:flex-end; gap:8px; margin-top:16px; }
.dlg-btns button { border-radius:999px; padding:8px 16px; min-height:40px; border:none; }
.dlg-btns .flat { background:none; color:var(--odv-accent); }
.dlg-btns .primary { flex:none; min-height:40px; font-size:14px; }
.histimg { width:100%; height:auto; border-radius:8px; }
.dlg { max-height:calc(100vh - 32px); overflow-y:auto; }
@media (max-width: 600px) {
  .dlg-bg.sheet { align-items:flex-end; padding:0; }
  .dlg-bg.sheet .dlg { border-radius:20px 20px 0 0; max-width:none; padding:18px 16px calc(16px + env(safe-area-inset-bottom)); max-height:85vh; }
}
.dlg-title { font-size:18px; font-weight:500; margin-bottom:12px; }
.where-all { width:100%; display:flex; align-items:center; gap:10px; min-height:52px; padding:0 14px; border-radius:14px; border:1px solid var(--odv-div); background:none; font-size:15px; text-align:left; }
.where-all span { flex:1; }
.where-all.on { border-color:var(--odv-accent); background:color-mix(in srgb, var(--odv-accent) 14%, transparent); }
.where-all .chk { color:var(--odv-accent); }
.where-h { margin:12px 2px 8px; }
.where-rooms { display:grid; grid-template-columns:repeat(auto-fill, minmax(140px, 1fr)); gap:8px; }
.wroom { display:flex; align-items:center; gap:8px; min-height:48px; padding:0 12px; border-radius:12px; border:1px solid var(--odv-div); background:none; font-size:14px; text-align:left; }
.wroom ha-icon { color:var(--odv-muted); --mdc-icon-size:18px; }
.wroom.on { border-color:var(--odv-accent); background:color-mix(in srgb, var(--odv-accent) 14%, transparent); }
.dlg-btns .primary { display:flex; align-items:center; gap:6px; padding:0 18px; }
.modes2 { margin:4px 0 10px; }
.csegs { display:flex; flex-wrap:wrap; gap:8px; }
.cseg { display:flex; flex:1 1 150px; background:var(--odv-soft); border-radius:999px; padding:2px; gap:2px; }
.mbtn { flex:1 1 auto; min-width:0; min-height:32px; padding:0 8px; border:none; border-radius:999px; background:none; font-size:13px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.mbtn.on { background:var(--odv-bg); color:var(--odv-accent); font-weight:500; box-shadow:0 1px 3px rgba(0,0,0,.18); }
.cinfo { display:flex; align-items:center; gap:8px; margin:6px 4px 0; min-height:20px; }
.cinfo span { flex:1; }
.cinfo .link { padding:2px 4px; font-size:12px; }
.tune { margin-top:2px; }
`;

if (!customElements.get(TAG)) {
  customElements.define(TAG, OpenDreameVacuumCard);
}

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === TAG)) {
  window.customCards.push({
    type: TAG,
    name: 'Open Dreame Vacuum Card',
    description: 'Dreamehome-app style control for Tasshack dreame_vacuum robots: live map with room/zone/spot/go-to, station, consumables, settings, history.',
    preview: false,
    documentationURL: 'https://github.com/kanstantsin-chernik/dreame-vacuum-card',
  });
}

console.info(`%c OPEN-DREAME-VACUUM-CARD %c v${VERSION} `, 'background:#03a9f4;color:#fff;border-radius:3px 0 0 3px', 'background:#444;color:#fff;border-radius:0 3px 3px 0');

export { buildTransform, VERSION };
